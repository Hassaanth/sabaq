// Run: node tests/start-public.test.js   (no network; about 40 s)
// server/start-public.js against a temporary git repository with a local bare remote, a stub cloudflared (a small
// node script), a fake local speech server (8790), a fake /health for the public address (8791) and a fake alert
// endpoint (8793). It never touches this repository or the real asr-url.json.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn, execFileSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'server', 'start-public.js');
const LOCAL = 8790, PUBLIC = 8791, ALERTS = 8793;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (cond, name, detail) => { if (cond) pass++; else fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail && !cond ? '  ' + detail : '')); };

// ---- fakes
const state = { publicReady: true };
const alerts = [];
function serve(port, fn) { return new Promise((res, rej) => { const s = http.createServer(fn); s.on('error', rej); s.listen(port, '127.0.0.1', () => res(s)); }); }
const json = (res, o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };

// the stub cloudflared: STUB_MODE=error prints cloudflared's error line (naming api.trycloudflare.com) and exits;
// otherwise it prints the quick-tunnel box with a new address each launch. Every launch is logged with its arguments.
const STUB = `
const fs = require('fs');
if (process.argv.includes('--version')) { console.log('cloudflared version 2099.1.0 (stub)'); process.exit(0); }
const log = process.env.STUB_LOG, n = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\\n').filter(Boolean).length + 1 : 1;
fs.appendFileSync(log, JSON.stringify(process.argv.slice(2)) + '\\n');
const parent = process.ppid;
setInterval(() => { try { process.kill(parent, 0); } catch (e) { process.exit(0); } }, 300);
setTimeout(() => process.exit(0), 60000);
if (process.argv.includes('run')) { console.error('INF Starting tunnel tunnelID=stub'); }
else if (process.env.STUB_MODE === 'error') {
  console.error('2026-12-09T10:00:00Z ERR Error unmarshaling QuickTunnel response: error="invalid character" status_code="500 Internal Server Error"');
  console.error('failed to unmarshal quick Tunnel: Post "https://api.trycloudflare.com/tunnel": dial tcp: lookup api.trycloudflare.com: no such host');
  setTimeout(() => process.exit(1), 200);
} else {
  console.error('2026-12-09T10:00:00Z INF Requesting new quick Tunnel on trycloudflare.com...');
  console.error('2026-12-09T10:00:01Z INF +--------------------------------------------------------------------------------------------+');
  console.error('2026-12-09T10:00:01Z INF |  Your quick Tunnel has been created! Visit it at (it may take some time to be reachable):  |');
  console.error('2026-12-09T10:00:01Z INF |  https://stub-tunnel-' + n + '.trycloudflare.com                                              |');
  console.error('2026-12-09T10:00:01Z INF +--------------------------------------------------------------------------------------------+');
}`;

function makeRepo(dir, branch) {
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'pipe' }).toString().trim();
  fs.mkdirSync(dir, { recursive: true });
  const bare = path.join(dir, 'remote.git'), work = path.join(dir, 'site');
  git(dir, 'init', '-q', '--bare', '-b', 'main', bare);
  git(dir, 'init', '-q', '-b', 'main', work);
  git(work, 'config', 'user.name', 'Test'); git(work, 'config', 'user.email', 'test@example.invalid');
  fs.writeFileSync(path.join(work, 'asr-url.json'), JSON.stringify({ url: 'https://old-address.trycloudflare.com', updated: '2026-01-01T00:00:00.000Z' }, null, 2) + '\n');
  git(work, 'add', '.'); git(work, 'commit', '-q', '-m', 'start');
  git(work, 'remote', 'add', 'origin', bare); git(work, 'push', '-q', 'origin', 'main');
  if (branch) git(work, 'checkout', '-q', '-b', branch);
  return { work, bare, git: (...a) => git(work, ...a), head: () => git(work, 'rev-parse', 'HEAD'), remoteHead: () => git(bare, 'rev-parse', 'main'),
    url: () => JSON.parse(fs.readFileSync(path.join(work, 'asr-url.json'), 'utf8')).url, dirty: () => git(work, 'status', '--porcelain') };
}

function run(env) {
  const out = [];
  const p = spawn(process.execPath, [SCRIPT], { env: Object.assign({}, process.env, { PORT: String(LOCAL), HEALTH_VIA: 'http://localhost:' + PUBLIC, NOTIFY_URL: 'http://localhost:' + ALERTS + '/', NOTIFY_FORMAT: '', PUBLIC_URL: '', TUNNEL_NAME: '', PUBLISH: '' }, env), stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', d => out.push(d.toString())); p.stderr.on('data', d => out.push(d.toString()));
  return { p, out: () => out.join(''), stop: () => new Promise(r => { if (p.exitCode != null) return r(); p.once('exit', r); p.kill(); }) };
}
async function until(f, ms) { const end = Date.now() + ms; while (Date.now() < end) { if (f()) return true; await sleep(100); } return !!f(); }

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sabaq-start-public-'));
  const stub = path.join(tmp, 'cloudflared-stub.cjs'); fs.writeFileSync(stub, STUB);
  const servers = [
    await serve(LOCAL, (req, res) => json(res, { ready: true })),
    await serve(PUBLIC, (req, res) => (state.publicReady ? json(res, { ready: true }) : (res.writeHead(502), res.end('bad gateway')))),
    await serve(ALERTS, (req, res) => { let b = ''; req.on('data', c => (b += c)); req.on('end', () => { alerts.push({ title: req.headers.title || '', body: b, at: Date.now() }); res.writeHead(200); res.end('ok'); }); }),
  ];
  const launches = log => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  const events = () => alerts.map(a => (/\((\S+)\)\s*$/.exec(a.body) || [])[1]);
  let k = 0;
  const scenario = async (name, o, body) => {
    const dir = path.join(tmp, 'case' + (++k)), repo = makeRepo(dir, o.branch), log = path.join(dir, 'stub.log');
    alerts.length = 0; state.publicReady = o.ready !== false;
    if (o.setup) o.setup(repo);
    const h0 = repo.head(), r0 = repo.remoteHead();
    const r = run(Object.assign({ REPO: repo.work, CLOUDFLARED: stub, STUB_LOG: log, HEALTH_TRIES: '3', CHECK_SECS: '60' }, o.env || {}));
    try { await body({ repo, h0, r0, r, log: () => launches(log) }); } catch (e) { ok(false, name, e.stack); }
    await r.stop();
    if (process.env.VERBOSE) console.log(r.out());
  };

  await scenario('error line', { env: { STUB_MODE: 'error' } }, async ({ repo, h0, r0, r, log }) => {
    await until(() => log().length >= 1, 5000); await sleep(3000);
    ok(repo.url() === 'https://old-address.trycloudflare.com' && repo.head() === h0 && repo.remoteHead() === r0, 'cloudflared\'s error line (api.trycloudflare.com) publishes nothing', r.out());
    ok(!/Public address/.test(r.out()),'the error line is not taken as an address', r.out());
  });

  await scenario('down at start', { ready: false }, async ({ repo, h0, r0, r }) => {
    await until(() => alerts.length >= 1, 9000); await sleep(1500);
    ok(repo.url() === 'https://old-address.trycloudflare.com' && repo.head() === h0 && repo.remoteHead() === r0 && !repo.dirty(), 'an address whose /health is down publishes nothing', r.out());
    ok(alerts.length === 1 && events()[0] === 'not-published', 'and sends one notification', JSON.stringify(alerts));
  });

  await scenario('up', {}, async ({ repo, h0, r0, r }) => {
    await until(() => repo.remoteHead() !== r0, 9000);
    ok(repo.url() === 'https://stub-tunnel-1.trycloudflare.com', '/health up: asr-url.json has the new address', repo.url());
    ok(repo.head() !== h0 && repo.remoteHead() === repo.head(), 'the bare remote received the commit', r.out());
    await until(() => alerts.length >= 1, 3000);
    ok(events().join() === 'published', 'one "published" alert', JSON.stringify(alerts));
  });

  await scenario('not main', { branch: 'feature' }, async ({ repo, h0, r0, r }) => {
    await until(() => /Not publishing/.test(r.out()), 9000); await sleep(500);
    ok(repo.head() === h0 && repo.remoteHead() === r0 && repo.url() === 'https://old-address.trycloudflare.com' && !repo.dirty(), 'a branch other than main: no file change, no commit, no push', r.out());
    ok(/branch "feature"/.test(r.out()), 'and it says why', r.out());
  });

  await scenario('goes down', { env: { CHECK_SECS: '0.3' } }, async ({ repo, r0, r, log }) => {
    await until(() => repo.remoteHead() !== r0, 9000);
    state.publicReady = false;
    await until(() => log().length >= 2, 6000); await sleep(3000); // (the new tunnel fails too: no second 'down')
    const down = events().filter(e => e === 'tunnel-down').length;
    ok(down === 1, 'three failed checks send "down" once', JSON.stringify(events()));
    ok(log().length >= 2 && log().every(a => a.includes('--url')), 'and reopen the tunnel', JSON.stringify(log()));
    state.publicReady = true;
    await until(() => events().includes('tunnel-back'), 6000);
    const back = alerts.find(a => /\(tunnel-back\)/.test(a.body));
    ok(!!back && /https:\/\/stub-tunnel-\d+\.trycloudflare\.com/.test(back.body), 'back: an alert with the address', JSON.stringify(alerts));
  });

  await scenario('permanent', { env: { PUBLIC_URL: 'https://sabaq.example.test/', TUNNEL_NAME: 'sabaq' } }, async ({ repo, r0, r, log }) => {
    await until(() => repo.remoteHead() !== r0, 9000);
    const l = log();
    ok(l.length === 1 && l[0].join(' ') === 'tunnel --no-autoupdate run sabaq', 'PUBLIC_URL: no quick tunnel; the named tunnel is run', JSON.stringify(l));
    ok(repo.url() === 'https://sabaq.example.test' && repo.remoteHead() === repo.head(), 'and the permanent address is published', repo.url());
  });

  await scenario('permanent, already published', { env: { PUBLIC_URL: 'https://old-address.trycloudflare.com' } }, async ({ repo, h0, r0, r, log }) => {
    await until(() => /Already published/.test(r.out()), 9000);
    ok(log().length === 0 && repo.head() === h0 && repo.remoteHead() === r0, 'the same address again: no tunnel started (none named), no commit', r.out());
  });

  // committed on the PC, but the push failed (GitHub down, sign-in expired): the next start pushes it
  const NEW = 'https://new-address.trycloudflare.com';
  await scenario('permanent, committed but not pushed', { env: { PUBLIC_URL: NEW }, setup: repo => {
    fs.writeFileSync(path.join(repo.work, 'asr-url.json'), JSON.stringify({ url: NEW, updated: '2026-02-01T00:00:00.000Z' }, null, 2) + '\n');
    repo.git('commit', '-q', '-m', 'unpushed', '--', 'asr-url.json');
  } }, async ({ repo, h0, r0, r, log }) => {
    await until(() => repo.remoteHead() !== r0 || /Already published|Could not publish/.test(r.out()), 9000);
    ok(!/Already published/.test(r.out()) && repo.remoteHead() === h0 && repo.head() === h0, 'the address committed but never pushed: pushed now, no new commit', r.out());
    ok(repo.git('show', 'main:asr-url.json') === repo.git('--git-dir=' + repo.bare, 'show', 'main:asr-url.json'), 'and the remote has the new address', r.out());
  });

  for (const s of servers) s.close();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* a stub may still hold a file for a moment */ }
  console.log(pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FAILED', e.stack || e.message); process.exit(1); });
