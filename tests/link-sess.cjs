// A connection that fails mid-session, and a microphone the phone takes away, on the simulated iPhone
// (tests/phone-page.cjs) with the network proxy (tests/net-proxy.cjs, port 8792) in front of the speech server.
//   stall  the connection goes silent mid-ayah: within 10 s the reciter is told (or the phone's model takes over)
//   drop   the connection closes mid-ayah and is back 1.5 s later: every word is still tracked, nothing marked
//   mute   the phone pauses the microphone for 2.5 s: the status says so, then tracking carries on
// ONLY=stall,drop  ASR_URL / ASR: the speech server behind the proxy (default 8788)  VERBOSE=1 the timelines
const { openPhone, launch, ASR } = require('./phone-page.cjs');
const { startProxy } = require('./net-proxy.cjs');

const HONEST = /Reconnecting|Can.t reach|Slow connection|speech model|on this phone/;
const words = (page, list) => page.evaluate(list => list.reduce((n, [s, a]) => n + window.QURAN[s - 1].a[a - 1][1].split(' ').length, 0), list);
const CHECKS = {
  // (it ends about 10 s after the stall, before the app would give up and fetch its 38 MB on-device model)
  stall: { script: [{ tap: true }, { pause: 1500 }, '67:1', { pause: 600 }, '67:2:1-5', { net: 'stall' }, '67:2:6-11', { pause: 1500 }, { tap: true }],
    judge: async (r) => {
      const s = r.marks['net-stall'], told = r.seen.find(x => x.at >= s && HONEST.test(x.status || x.toast || ''));
      const ms = told ? Math.round(told.at - s) : null;
      return { ok: ms != null && ms <= 10000, detail: told ? 'told after ' + ms + ' ms: "' + (told.status || told.toast).slice(0, 70) + '"' : 'never told' };
    } },
  drop: { script: [{ tap: true }, { pause: 1500 }, '67:1', { pause: 600 }, '67:2:1-5', { net: 'drop' }, { pause: 1500 }, { net: 'pass' }, '67:2:6-11', { pause: 600 }, '67:3', { pause: 600 }, '67:4', { pause: 4000 }, { tap: true }],
    judge: async (r, page) => {
      const n = await words(page, [[67, 1], [67, 2], [67, 3], [67, 4]]), got = +r.tally.split('/')[0];
      return { ok: got >= n && !r.m.wrong && !r.m.missed && !r.m.check, detail: 'tracked ' + got + '/' + n + ', marks ' + JSON.stringify(r.m) };
    } },
  mute: { script: [{ tap: true }, { pause: 1500 }, '67:1', { pause: 800 }, { mute: true }, { pause: 2500 }, { mute: false }, { pause: 700 }, '67:2', { pause: 600 }, '67:3', { pause: 3000 }, { tap: true }],
    judge: async (r, page) => {
      const n = await words(page, [[67, 1], [67, 2], [67, 3]]), got = +r.tally.split('/')[0];
      const t0 = r.marks.muted, t1 = r.marks.unmuted;
      const said = r.seen.find(x => x.at >= t0 && x.at <= t1 && /paused the microphone/.test(x.status || x.toast || ''));
      const after = [...r.seen].reverse().find(x => x.status != null && x.at <= t1 + 1500);
      const back = after && !/paused the microphone/.test(after.status);
      return { ok: !!said && back && got >= n && !r.m.wrong && !r.m.missed, detail: (said ? 'said "' + (said.status || said.toast).slice(0, 50) + '" after ' + Math.round(said.at - t0) + ' ms' : 'never said it was paused') + '; ' + (back ? 'back' : 'still paused') + '; tracked ' + got + '/' + n + ', marks ' + JSON.stringify(r.m) };
    } },
};
// (the moments the microphone was taken and given back, for the mute check)
CHECKS.mute.script = CHECKS.mute.script.flatMap(x => (x.mute === true ? [{ mark: 'muted' }, x] : x.mute === false ? [x, { mark: 'unmuted' }] : [x]));

(async () => {
  const only = (process.env.ONLY || '').split(',').filter(Boolean);
  const browser = await launch();
  const proxy = await startProxy({ port: 8792, target: ASR.replace(/^ws/, 'http').replace(/\/asr$/, '') });
  let pass = 0, n = 0;
  for (const [name, C] of Object.entries(CHECKS)) {
    if (only.length && !only.includes(name)) continue;
    proxy.set({ mode: 'pass' });
    const ph = await openPhone(browser, { open: 67, asr: proxy.ws, init: '' });
    await ph.page.exposeFunction('__net', mode => { proxy.set({ mode }); });
    let res;
    try {
      const r = await ph.page.evaluate(async script => { await __sim.run(script); const rep = __sim.report(); return { seen: window.__seen, marks: __sim.marks, tally: rep.tally, m: rep.marks, timeline: rep.timeline }; }, C.script);
      res = await C.judge(r, ph.page);
      // (Chrome itself logs each connection the proxy refuses or cuts: those are the point of the test)
      const errs = ph.errs.filter(e => !/WebSocket connection to 'ws:\/\/localhost:8792\//.test(e));
      if (errs.length) { res.ok = false; res.detail += '; errors: ' + errs.slice(0, 3).join(' | '); }
      if (!res.ok || process.env.VERBOSE) res.detail += '\n' + r.timeline.slice(0, 70).join('\n');
    } catch (e) { res = { ok: false, detail: 'failed: ' + e.message }; }
    n++; if (res.ok) pass++;
    console.log((res.ok ? 'PASS ' : 'FAIL ') + name + '  ' + res.detail);
    await ph.close();
  }
  await proxy.close(); await browser.close();
  console.log(pass + '/' + n + ' passed');
  process.exit(pass === n ? 0 : 1);
})().catch(e => { console.error('FAILED', e.stack || e.message); process.exit(1); });
