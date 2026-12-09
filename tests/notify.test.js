// Run: node tests/notify.test.js   (no network; about 6 s)
// server/notify.js against a local fake alert endpoint (8790) and one that never answers (8791): both formats, at most
// one message per event every 10 minutes, the 5 s timeout, silent when NOTIFY_URL is unset, never throws, and no
// recited text in any body.
'use strict';
const http = require('http'), path = require('path');
const { pathToFileURL } = require('url');
const OK = 8790, HANG = 8791, NOBODY = 8794;
let pass = 0, fail = 0;
const ok = (cond, name, detail) => { if (cond) pass++; else fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail && !cond ? '  ' + detail : '')); };
const got = [];
const serve = (port, fn) => new Promise((res, rej) => { const s = http.createServer(fn); s.on('error', rej); s.listen(port, '127.0.0.1', () => res(s)); });
const ASCII = /^[\x20-\x7E\n]*$/;

(async () => {
  delete process.env.NOTIFY_URL; delete process.env.NOTIFY_FORMAT;
  const servers = [
    await serve(OK, (req, res) => { let b = ''; req.on('data', c => (b += c)); req.on('end', () => { got.push({ headers: req.headers, body: b }); res.writeHead(200); res.end('ok'); }); }),
    await serve(HANG, () => { /* never answers */ }),
  ];
  const { createNotifier, notify } = await import(pathToFileURL(path.join(__dirname, '..', 'server', 'notify.js')).href);
  const url = 'http://localhost:' + OK + '/sabaq-alerts';

  // off when NOTIFY_URL is unset (the module's own notify(), which reads the environment)
  ok((await notify('tunnel-down', 'test')) === false && got.length === 0 && createNotifier().on === false, 'NOTIFY_URL unset: nothing is sent');

  // plain text with a Title header
  got.length = 0;
  const t = createNotifier({ url });
  ok((await t.notify('tunnel-down', 'No answer from https://x.trycloudflare.com in 3 checks in a row.')) === true, 'text: delivered');
  const a = got[0] || { headers: {}, body: '' };
  ok(/^text\/plain/.test(a.headers['content-type'] || '') && /stopped answering/.test(a.headers.title || ''), 'text: plain text with a Title header', JSON.stringify(a.headers));
  ok(/No answer from https:\/\/x\.trycloudflare\.com/.test(a.body) && /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(a.body) && /\(tunnel-down\)/.test(a.body), 'text: the body has the text, the time and the event', a.body);

  // JSON
  got.length = 0;
  const j = createNotifier({ url, format: 'json' });
  await j.notify('phones-lost', '3 phones reported losing the server in 5 minutes.');
  let o = null; try { o = JSON.parse((got[0] || {}).body); } catch (e) { /* not JSON */ }
  ok(!!o && o.event === 'phones-lost' && /3 phones/.test(o.text) && !isNaN(Date.parse(o.time)) && /json/.test(got[0].headers['content-type']), 'json: { event, text, time }', got[0] && got[0].body);
  process.env.NOTIFY_FORMAT = 'json';
  got.length = 0; await createNotifier({ url }).notify('published', 'x'); delete process.env.NOTIFY_FORMAT;
  ok(got.length === 1 && /^\{/.test(got[0].body), 'NOTIFY_FORMAT=json gives a JSON body', got[0] && got[0].body);

  // at most once per event every 10 minutes (a fake clock)
  got.length = 0;
  let now = Date.parse('2026-12-09T10:00:00Z');
  const r = createNotifier({ url, now: () => now });
  const sent = [];
  sent.push(await r.notify('tunnel-down', 'a'));                 // 10:00   sent
  now += 60 * 1000; sent.push(await r.notify('tunnel-down', 'b')); // 10:01   held back
  sent.push(await r.notify('slow-queue', 'c'));                    // another event: sent
  now += 8 * 60 * 1000; sent.push(await r.notify('tunnel-down', 'd')); // 10:09 held back
  now += 60 * 1000; sent.push(await r.notify('tunnel-down', 'e')); // 10:10   sent
  ok(sent.join() === 'true,false,true,false,true' && got.length === 3, 'at most one message per event every 10 minutes', sent.join() + ' / ' + got.length);

  // the 5 s timeout, and never throwing
  const t0 = Date.now(); let threw = false, res;
  try { res = await createNotifier({ url: 'http://localhost:' + HANG + '/' }).notify('server-error', 'x'); } catch (e) { threw = true; }
  const ms = Date.now() - t0;
  ok(!threw && res === false && ms >= 4500 && ms < 7000, 'an endpoint that never answers: given up after 5 s, no throw', ms + ' ms');
  threw = false;
  try { res = await createNotifier({ url: 'http://localhost:' + NOBODY + '/' }).notify('server-error', 'x'); res = res === false && (await createNotifier({ url: 'not a url' }).notify('x', 'y')) === false; } catch (e) { threw = true; }
  ok(!threw && res === true, 'nobody listening, or a bad address: false, no throw');

  // no recited text: whatever a caller passes, only plain ASCII goes out (Arabic is removed), and it is short
  got.length = 0;
  const p = createNotifier({ url }), pj = createNotifier({ url, format: 'json' });
  const recited = 'heard بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ at 67:1';
  await p.notify('model-failed', recited); await pj.notify('model-failed', recited); await p.notify('ستop', 'x'.repeat(2000));
  ok(got.length === 3 && got.every(g => ASCII.test(g.body) && ASCII.test(g.headers.title || '') && g.body.length < 400), 'no recited (Arabic) text and nothing long in any body', JSON.stringify(got.map(g => g.body.slice(0, 80))));

  for (const s of servers) s.close();
  console.log(pass + '/' + (pass + fail) + ' passed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('FAILED', e.stack || e.message); process.exit(1); });
