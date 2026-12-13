// The line that says the phone's own model took over, and its Retry, on the simulated iPhone (tests/phone-page.cjs)
// with the network proxy (tests/net-proxy.cjs, port 8792) in front of the speech server:
//   the connection stalls between ayahs and the reciter carries on: once the app gives up on the server (about
//   15 s), the line and Retry show;
//   the network is back and Retry is tapped: the app connects to the server again and the line goes away.
// ASR_URL / ASR: the speech server behind the proxy (default 8788); URL: the page. VERBOSE=1 the timeline.
// e.g. a speech server of your own on 8790 (it serves the page too):
//   ASR=ws://localhost:8790/asr URL=http://localhost:8790/index.html node tests/fallback-line.cjs
const { openPhone, launch, ASR } = require('./phone-page.cjs');
const { startProxy } = require('./net-proxy.cjs');

(async () => {
  const browser = await launch();
  const proxy = await startProxy({ port: 8792, target: ASR.replace(/^ws/, 'http').replace(/\/asr$/, '') });
  const ph = await openPhone(browser, { open: 67, asr: proxy.ws });
  await ph.page.exposeFunction('__net', mode => { proxy.set({ mode }); });
  const note = () => ph.page.evaluate(() => { const n = document.getElementById('fallbackNote'), b = document.getElementById('fallbackRetry'); return { shown: !n.hidden && n.offsetHeight > 0, text: n.textContent, retry: !!b && b.offsetHeight > 0 }; });
  let pass = 0, n = 0;
  const ok = (c, name, detail) => { n++; if (c) pass++; console.log((c ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); };
  try {
    const before = await note();
    ok(!before.shown, 'hidden while the server answers');
    const r = await ph.page.evaluate(async () => { await __sim.run([{ tap: true }, { pause: 1500 }, '67:1', { pause: 600 }, { net: 'stall' }, { mark: 'stall' }, '67:2', { pause: 15000 }]); return { marks: __sim.marks, seen: window.__seen, timeline: __sim.report().timeline }; });
    const a = await note();
    ok(a.shown && a.retry && /fast server cannot be reached\. Using the slower model on this phone\./.test(a.text), 'the stall: the line and Retry show', JSON.stringify(a));
    if (process.env.VERBOSE) console.log(r.timeline.slice(0, 60).join('\n'));
    proxy.set({ mode: 'pass' });
    const t0 = Date.now();
    await ph.page.click('#fallbackRetry');
    let b = a;
    while (Date.now() - t0 < 12000) { b = await note(); if (!b.shown) break; await ph.page.waitForTimeout(200); }
    const seen = await ph.page.evaluate(() => window.__seen);
    const back = seen.some(x => /Connected to Sabaq.s speech server/.test(x.toast || ''));
    ok(!b.shown && back, 'Retry with the network back: connected again, the line gone', 'after ' + (Date.now() - t0) + ' ms');
    // (Chrome logs each connection and request the stalled proxy held and then cut: those are the point of the test)
    const errs = ph.errs.filter(e => !/WebSocket connection to 'ws:\/\/localhost:8792\/|localhost:8792\/health|ERR_EMPTY_RESPONSE|ERR_CONNECTION_RESET/.test(e));
    ok(!errs.length, 'no page errors', errs.slice(0, 3).join(' | '));
  } catch (e) { ok(false, 'ran', e.stack || e.message); }
  await ph.close(); await proxy.close(); await browser.close();
  console.log(pass + '/' + n + ' passed');
  process.exit(pass === n ? 0 : 1);
})().catch(e => { console.error('FAILED', e.stack || e.message); process.exit(1); });
