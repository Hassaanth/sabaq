// A bad network between the phone and Sabaq's speech server, for tests. It sits in front of a speech server and
// passes its HTTP (/health, /report) and its WebSocket (/asr) through, with:
//   delay (ms each way, or delayUp / delayDown), jitter (ms, random extra; message order is always kept),
//   upKbps (an upload cap: what the phone sends goes out at that rate, in order, and when more than ~64 kB is waiting
//   the phone's own connection is held back, as a slow uplink does), downKbps (the same for answers),
//   mode 'pass' | 'stall' (connections are accepted and never answered; open ones go silent both ways) |
//   'drop' (every open connection is closed now, and new ones are closed as they come).
// As a module:
//   const { startProxy } = require('./net-proxy.cjs');
//   const p = await startProxy({ port: 8790, target: 'http://localhost:8788', delay: 100 });
//   p.set({ mode: 'stall' }); ... p.set({ mode: 'pass' }); p.stats(); await p.close();
// From the command line (then type pass / stall / drop / delay 100 / up 200 / jitter 30 and Enter to change it live):
//   node tests/net-proxy.cjs --port 8790 --target http://localhost:8788 --delay 100 --jitter 20 --up-kbps 200
// Its own test (a small echo server on 8794, the proxy on 8793):
//   node tests/net-proxy.cjs --selftest
// Ports 8790-8794 only: the live server's port, 8788 and 5175 belong to the coordinator.
'use strict';
const http = require('http'), net = require('net'), path = require('path');
const { WebSocketServer, WebSocket } = require(path.join(__dirname, '..', 'server', 'node_modules', 'ws'));

const PORTS = [8790, 8791, 8792, 8793, 8794];
const BOTTLENECK = 64 * 1024; // bytes waiting at the cap before the phone's connection is held back
// The owner's live speech server (the one their iPhone uses through the tunnel): no test may use it. Every test runner
// calls notLive(address) on the server it is about to use.
const LIVE_PORT = 8787;
function notLive(url) {
  let port = null; try { port = +new URL(String(url)).port; } catch (e) { /* not an address */ }
  if (port === LIVE_PORT) throw new Error('port ' + LIVE_PORT + ' is the owner\'s live speech server: use the test server (8788) or your own (8789)');
  return url;
}

function startProxy(o = {}) {
  const port = +o.port || 8790;
  if (!PORTS.includes(port)) throw new Error('net-proxy: port ' + port + ' is not allowed (8790-8794 only)');
  const target = new URL(notLive(o.target || 'http://localhost:8788'));
  const S = { delayUp: 0, delayDown: 0, jitter: 0, upKbps: 0, downKbps: 0, mode: 'pass' };
  const st = { up: 0, down: 0, wsOpened: 0, httpReqs: 0, held: 0, dropped: 0 };
  const log = o.log || (() => {});
  const conns = new Set();      // open WebSocket pairs
  const held = new Set();       // sockets accepted and never answered (stall)
  const pending = new Set();    // HTTP requests left hanging (stall)
  const timers = new Set();
  const later = (ms, f) => { const t = setTimeout(() => { timers.delete(t); f(); }, Math.max(0, ms)); timers.add(t); return t; };
  const jit = () => (S.jitter ? Math.random() * S.jitter : 0);

  function set(n = {}) {
    if (n.delay != null) S.delayUp = S.delayDown = +n.delay;
    for (const k of ['delayUp', 'delayDown', 'jitter', 'upKbps', 'downKbps']) if (n[k] != null) S[k] = +n[k];
    if (n.mode && n.mode !== S.mode) {
      S.mode = n.mode;
      log('mode ' + S.mode);
      if (S.mode === 'drop') { for (const c of [...conns]) c.kill(); for (const s of held) s.destroy(); held.clear(); for (const r of pending) r.socket.destroy(); pending.clear(); }
      if (S.mode === 'pass') { for (const s of held) s.destroy(); held.clear(); for (const r of pending) r.socket.destroy(); pending.clear(); }
    }
    return Object.assign({}, S);
  }
  set(o);

  // One direction of a WebSocket pair: each message leaves at (cap) + delay + jitter, never before the one before it
  // (one queue and one timer per direction, so the order can't be changed by how timers round)
  function lane(dir) {
    let free = 0, last = 0, queued = 0, timer = null;
    const q = [];
    const run = () => {
      timer = null;
      const now = Date.now();
      while (q.length && q[0].t <= now) { const it = q.shift(); queued -= it.bytes; it.deliver(); if (it.onDrain) it.onDrain(queued); }
      if (q.length) { timer = later(q[0].t - Date.now(), run); }
    };
    return {
      get queued() { return queued; },
      push(bytes, deliver, onDrain) {
        const now = Date.now(), kbps = dir === 'up' ? S.upKbps : S.downKbps;
        let t = now;
        if (kbps > 0) { const start = Math.max(now, free); free = start + bytes * 8 / kbps; t = free; }
        t = Math.max(last, t + (dir === 'up' ? S.delayUp : S.delayDown) + jit());
        last = t; queued += bytes;
        q.push({ t, bytes, deliver, onDrain });
        if (!timer) timer = later(q[0].t - now, run);
      },
    };
  }

  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 64 * 1024 * 1024 });
  wss.on('connection', (client, req) => {
    st.wsOpened++;
    const up = lane('up'), down = lane('down'), early = [];
    const server = new WebSocket(target.origin.replace(/^http/, 'ws') + req.url, { perMessageDeflate: false, headers: req.headers.origin ? { origin: req.headers.origin } : {} });
    let paused = false, dead = false;
    const pair = {
      kill() { if (dead) return; dead = true; conns.delete(pair); try { client.terminate(); } catch (e) { /* gone */ } try { server.terminate(); } catch (e) { /* gone */ } },
    };
    conns.add(pair);
    server.on('open', () => { for (const [d, b] of early.splice(0)) server.send(d, { binary: b }); });
    client.on('message', (data, isBinary) => {
      if (S.mode !== 'pass') { st.dropped++; return; }
      const n = data.length || 0; st.up += n;
      up.push(n, () => {
        if (dead || S.mode !== 'pass') return;
        if (server.readyState === WebSocket.OPEN) server.send(data, { binary: isBinary }); else if (server.readyState === WebSocket.CONNECTING) early.push([data, isBinary]);
      }, q => { if (paused && q < BOTTLENECK / 2) { paused = false; client.resume(); } });
      if (S.upKbps > 0 && !paused && up.queued > BOTTLENECK) { paused = true; client.pause(); }
    });
    server.on('message', (data, isBinary) => {
      if (S.mode !== 'pass') { st.dropped++; return; }
      const n = data.length || 0; st.down += n;
      down.push(n, () => { if (!dead && S.mode === 'pass' && client.readyState === WebSocket.OPEN) client.send(data, { binary: isBinary }); });
    });
    const closeBoth = (who) => () => { if (dead) return; later(who === 'server' ? S.delayDown : S.delayUp, () => pair.kill()); };
    client.on('close', closeBoth('client')); server.on('close', closeBoth('server'));
    client.on('error', () => pair.kill()); server.on('error', () => pair.kill());
  });

  const web = http.createServer((req, res) => {
    st.httpReqs++;
    if (S.mode === 'stall') { pending.add(req); req.on('close', () => pending.delete(req)); return; }
    if (S.mode === 'drop') { req.socket.destroy(); return; }
    const body = [];
    req.on('data', c => body.push(c));
    req.on('end', () => later(S.delayUp + jit(), () => {
      const fwd = http.request({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: Object.assign({}, req.headers, { host: target.host }) }, r => {
        const parts = []; r.on('data', c => parts.push(c));
        r.on('end', () => later(S.delayDown + jit(), () => { if (S.mode === 'stall') { pending.add(req); return; } if (S.mode === 'drop') { req.socket.destroy(); return; } res.writeHead(r.statusCode, r.headers); res.end(Buffer.concat(parts)); }));
      });
      fwd.on('error', () => { try { res.writeHead(502); res.end(); } catch (e) { /* gone */ } });
      fwd.end(Buffer.concat(body));
    }));
  });
  web.on('upgrade', (req, sock, head) => {
    if (S.mode === 'stall') { held.add(sock); sock.on('error', () => {}); sock.on('close', () => held.delete(sock)); return; }
    if (S.mode === 'drop') { sock.destroy(); return; }
    wss.handleUpgrade(req, sock, head, ws => wss.emit('connection', ws, req));
  });
  web.on('clientError', (e, sock) => { try { sock.destroy(); } catch (x) { /* gone */ } });
  // (the front door: a stalled proxy holds even a connection it can't parse, e.g. an https request, unanswered)
  const front = net.createServer(sock => {
    sock.on('error', () => {});
    if (S.mode === 'stall') { st.held++; held.add(sock); sock.on('close', () => held.delete(sock)); return; }
    if (S.mode === 'drop') { sock.destroy(); return; }
    web.emit('connection', sock);
  });
  return new Promise((resolve, reject) => {
    front.once('error', reject);
    front.listen(port, () => {
      log('net-proxy on ' + port + ' -> ' + target.origin + ' ' + JSON.stringify(S));
      resolve({
        port, url: 'http://localhost:' + port, ws: 'ws://localhost:' + port + '/asr', set,
        get mode() { return S.mode; },
        stats: () => Object.assign({ open: conns.size, held: held.size }, st),
        close: () => new Promise(r => {
          for (const t of timers) clearTimeout(t); timers.clear();
          for (const c of [...conns]) c.kill(); for (const s of held) s.destroy(); for (const q of pending) q.socket.destroy();
          front.close(() => r()); setTimeout(r, 500);
        }),
      });
    });
  });
}

// "delay=100,jitter=20,up=200,mode=stall" (the NET setting of phone-perf and the timing tests) -> options
function parseNet(s) {
  const o = {};
  for (const kv of String(s || '').split(',').map(x => x.trim()).filter(Boolean)) {
    const [k, v] = kv.split('=');
    const key = { delay: 'delay', up: 'upKbps', down: 'downKbps', upkbps: 'upKbps', downkbps: 'downKbps', jitter: 'jitter', updelay: 'delayUp', downdelay: 'delayDown', mode: 'mode' }[k.toLowerCase()];
    if (!key) throw new Error('net-proxy: unknown setting ' + k);
    o[key] = key === 'mode' ? v : +v;
  }
  return o;
}

module.exports = { startProxy, parseNet, notLive, PORTS };

// ---- its own test: a small echo server, the proxy in front of it, each setting checked
async function selftest() {
  const results = [];
  const check = (name, ok, detail) => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  (' + detail + ')' : '')); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const echo = http.createServer((req, res) => { if (req.url.startsWith('/health')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ready":true}'); } else { res.writeHead(404); res.end(); } });
  const ews = new WebSocketServer({ server: echo, path: '/asr' });
  ews.on('connection', ws => ws.on('message', (d, bin) => { if (bin) ws.send(JSON.stringify({ n: d.readUInt32LE(0), len: d.length, t: Date.now() })); }));
  await new Promise(r => echo.listen(8794, r));
  const p = await startProxy({ port: 8793, target: 'http://localhost:8794' });
  const open = () => new Promise((res, rej) => { const ws = new WebSocket('ws://localhost:8793/asr'); ws.once('open', () => res(ws)); ws.once('error', rej); });
  const msg = (n, size = 64) => { const b = Buffer.alloc(size); b.writeUInt32LE(n, 0); return b; };
  const rtts = async (ws, count, size, gap = 0, wait = 15000) => {
    const sent = new Map(), got = [];
    const done = new Promise(r => ws.on('message', d => { const j = JSON.parse(d); got.push({ n: j.n, rtt: Date.now() - sent.get(j.n) }); if (got.length === count) r(); }));
    for (let i = 0; i < count; i++) { sent.set(i, Date.now()); ws.send(msg(i, size)); if (gap) await sleep(gap); }
    await Promise.race([done, sleep(wait)]);
    return got;
  };
  const med = a => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
  const fetchMs = async (ms) => { const t = Date.now(), ctl = new AbortController(), to = setTimeout(() => ctl.abort(), ms); try { const r = await fetch('http://localhost:8793/health', { signal: ctl.signal }); await r.text(); return { ok: r.ok, ms: Date.now() - t }; } catch (e) { return { ok: false, ms: Date.now() - t }; } finally { clearTimeout(to); } };
  try {
    // pass-through
    let ws = await open(); let g = await rtts(ws, 10, 64);
    check('pass-through: every message answered, in order', g.length === 10 && g.every((x, i) => x.n === i), 'median ' + med(g.map(x => x.rtt)) + ' ms');
    // delay
    p.set({ delay: 100 }); g = await rtts(ws, 10, 64, 20);
    const dm = med(g.map(x => x.rtt));
    check('delay 100 ms each way: round trip about 200 ms', dm >= 190 && dm <= 260, 'median ' + dm + ' ms');
    let h = await fetchMs(3000);
    check('delay on HTTP: /health about 200 ms', h.ok && h.ms >= 190 && h.ms <= 400, h.ms + ' ms');
    // jitter: order kept, spread visible
    p.set({ delay: 50, jitter: 80 }); g = await rtts(ws, 40, 64, 5);
    const r = g.map(x => x.rtt);
    check('jitter 80 ms: order kept and round trips spread', g.length === 40 && g.every((x, i) => x.n === i) && Math.max(...r) - Math.min(...r) >= 40 && Math.min(...r) >= 95, 'min ' + Math.min(...r) + ' max ' + Math.max(...r) + ' ms');
    // upload cap: 100 kB at 400 kbps = 2 s, in order
    p.set({ delay: 0, jitter: 0, upKbps: 400 }); const t0 = Date.now(); g = await rtts(ws, 100, 1000);
    const took = Date.now() - t0;
    check('upload cap 400 kbps: 100 kB takes about 2 s, in order', g.length === 100 && g.every((x, i) => x.n === i) && took >= 1800 && took <= 2600, took + ' ms');
    p.set({ upKbps: 0 }); ws.close();
    // stall: an open connection goes silent, a new request and a new connection hang
    ws = await open(); p.set({ mode: 'stall' });
    g = await rtts(ws, 3, 64, 0, 1000);
    check('stall: an open connection gets no answers', g.length === 0);
    h = await fetchMs(1200);
    check('stall: a new HTTP request hangs', !h.ok && h.ms >= 1100, h.ms + ' ms');
    const hung = await Promise.race([open().then(() => 'opened', () => 'failed'), sleep(1200).then(() => 'hanging')]);
    check('stall: a new WebSocket never opens', hung === 'hanging', hung);
    // drop: open connections close at once, new ones fail at once; then back
    p.set({ mode: 'pass' }); await sleep(100); ws.terminate(); ws = await open();
    const closed = new Promise(r => ws.once('close', () => r(Date.now())));
    const td = Date.now(); p.set({ mode: 'drop' });
    const tc = await Promise.race([closed, sleep(2000).then(() => null)]);
    check('drop: an open connection closes at once', tc != null && tc - td < 500, tc ? (tc - td) + ' ms' : 'still open');
    const nw = await Promise.race([open().then(() => 'opened', () => 'failed'), sleep(1500).then(() => 'hanging')]);
    check('drop: a new connection fails at once', nw === 'failed', nw);
    p.set({ mode: 'pass' }); ws = await open(); g = await rtts(ws, 5, 64);
    check('back to pass: a new connection works', g.length === 5);
    ws.close();
    // the port rule
    let refused = false; try { startProxy({ port: 8788 }); } catch (e) { refused = true; }
    check('ports other than 8790-8794 are refused', refused);
  } finally { await p.close(); echo.close(); ews.close(); }
  const n = results.filter(Boolean).length;
  console.log(n + '/' + results.length + ' passed');
  process.exit(n === results.length ? 0 : 1);
}

if (require.main === module) {
  const a = process.argv.slice(2);
  if (a.includes('--selftest')) selftest().catch(e => { console.error('FAILED', e.stack || e.message); process.exit(1); });
  else {
    const get = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
    const o = { port: +get('port', 8790), target: get('target', 'http://localhost:8788'), mode: get('mode', 'pass'), jitter: +get('jitter', 0), upKbps: +get('up-kbps', 0), downKbps: +get('down-kbps', 0), log: m => console.log(new Date().toISOString().slice(11, 19), m) };
    if (get('delay')) o.delay = +get('delay');
    if (get('up-delay')) o.delayUp = +get('up-delay');
    if (get('down-delay')) o.delayDown = +get('down-delay');
    startProxy(o).then(p => {
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', line => {
        for (const l of line.split(/\r?\n/).map(x => x.trim()).filter(Boolean)) {
          const [cmd, v] = l.split(/\s+/);
          if (['pass', 'stall', 'drop'].includes(cmd)) p.set({ mode: cmd });
          else if (cmd === 'delay') p.set({ delay: +v }); else if (cmd === 'up') p.set({ upKbps: +v }); else if (cmd === 'jitter') p.set({ jitter: +v });
          else if (cmd === 'stats') console.log(JSON.stringify(p.stats()));
          console.log('now ' + JSON.stringify(p.set({})));
        }
      });
      const bye = () => p.close().then(() => process.exit(0));
      process.on('SIGINT', bye); process.on('SIGTERM', bye);
    }).catch(e => { console.error('FAILED', e.message); process.exit(1); });
  }
}
