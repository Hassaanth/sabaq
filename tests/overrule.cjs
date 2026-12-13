// "I said it right" in one tap, on the simulated iPhone (tests/phone-page.cjs; the test servers by default).
// 1. Yaseen 36:79-81 with أمره for يخلق (36:81 word 9): stopped there. The reciter taps "I said it right" on the
//    status line: the status goes back to "Following you", the highlight is on the next word, the reciter carries on
//    to the end of 36:83, and the summary shows no mistake and one word marked right by the reciter. The status line
//    keeps the same height all along (390 x 844), the button included.
// 2. The same audio again, in the same browser profile (the correction is remembered on the phone): no stop, and
//    يخلق marked amber.
//   VERBOSE=1 the timelines   ASRLOG=1 what the speech server returned
const { openPhone, launch } = require('./phone-page.cjs');
const W = { s: 36, a: 82, w: [2, 2] };   // أمره, said in place of يخلق
const pre = [{ tap: true }, { pause: 1500 }, '36:79', { pause: 700 }, '36:80', { pause: 700 }, '36:81:1-8', W, '36:81:10'];
const post = [{ pause: 700 }, '36:82', { pause: 700 }, '36:83', { pause: 4000 }, { tap: true }];
// (every height the status line had, sampled as it changes)
const HEIGHTS = `window.__hs = new Set(); addEventListener('DOMContentLoaded', () => { const s = document.getElementById('status');
  const look = () => window.__hs.add(Math.round(s.getBoundingClientRect().height)); look();
  new MutationObserver(look).observe(s, { subtree: true, childList: true, characterData: true, attributes: true }); });`;
const stops = tl => { let n = 0, on = false; for (const l of tl) { if (/>>>/.test(l)) continue; const st = /^\S+ Stopped/.test(l); if (st && !on) n++; on = st || /^\S+ (Listen|Your turn)/.test(l); } return n; };

(async () => {
  const browser = await launch();
  const fails = [];
  const ok = (name, cond, info) => { console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond || info == null ? '' : '  -> ' + JSON.stringify(info))); if (!cond) fails.push(name); };
  const ph = await openPhone(browser, { open: 36, init: HEIGHTS });
  const { page } = ph;
  try {
    // ---- 1: stopped, then one tap
    // (the reciter waits through the stop and the qari, so every stopped status line is seen with the button: the
    // longest is "Your turn: say ... or the ayah (36:81), then carry on.")
    await page.evaluate(async s => { __sim.startRecording(); await __sim.run(s); }, [...pre, { until: 'Stopped', max: 9000 }, { until: 'Your turn', max: 15000 }]);
    const at = await page.evaluate(() => { const w = document.querySelector('.w.stopw'), b = document.getElementById('saidBtn');
      return { p: w ? +w.dataset.p : -1, word: w ? w.textContent : '', status: document.getElementById('statusText').textContent, btn: !!b && !b.hidden && b.getBoundingClientRect().height > 0 }; });
    ok('stopped at يخلق, with the "I said it right" button showing', /Your turn/.test(at.status) && /يَخْلُقَ/.test(at.word) && at.btn, at);
    await page.tap('#saidBtn');
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => { const c = document.querySelector('.w.cur'); return { status: document.getElementById('statusText').textContent, cur: c ? +c.dataset.p : -1, btn: !document.getElementById('saidBtn').hidden, stored: localStorage.getItem('sabaq.overruled') }; });
    ok('after the tap: "Following you", the highlight on the next word, the button gone', /Following you/.test(after.status) && after.cur === at.p + 1 && !after.btn, after);
    ok('the correction is remembered (sabaq.overruled)', !!after.stored && JSON.parse(after.stored).some(x => x[0] === at.p), after.stored);
    const r1 = await page.evaluate(async s => { await __sim.run(s); const r = __sim.report(); r.hs = [...window.__hs];
      r.asr = __asrLog.filter(x => x.kind !== 'partial' && x.kind !== 'track' && !/^locked|^  suspect/.test(x.text || '')).map(x => (x.at / 1000).toFixed(1) + ' ' + x.kind + ' ' + x.seg + ' ' + (x.text || '')); return r; }, ['36:81:10-14', ...post]);
    if (process.env.VERBOSE) console.log(r1.timeline.join('\n'));
    if (process.env.ASRLOG) console.log(r1.asr.join('\n'));
    console.log('  run 1: tally ' + r1.tally + '  marks ' + JSON.stringify(r1.marks) + '  status heights ' + JSON.stringify(r1.hs));
    ok('one stop only, and the status line kept one height (the button included)', stops(r1.timeline) === 1 && r1.hs.length === 1, { stops: stops(r1.timeline), hs: r1.hs });
    await page.tap('#finishBtn');
    await page.waitForTimeout(500);
    const sum = await page.evaluate(() => ({ mistakes: document.querySelectorAll('#sumBody .score b')[1].textContent, facts: document.querySelector('#sumBody .facts').textContent }));
    ok('the summary: no mistake, one word marked right by the reciter', sum.mistakes === '0' && /(^|\D)1 word you marked as said right/.test(sum.facts), sum);
    await ph.page.close();

    // ---- 2: the same audio again, same browser profile
    const page2 = await ph.ctx.newPage();
    page2.on('pageerror', e => ph.errs.push(e.message));
    const cdp = await ph.ctx.newCDPSession(page2);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: +(process.env.SLOW || 4) });
    await page2.goto(page.url(), { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page2.waitForTimeout(2500);
    const r2 = await page2.evaluate(async s => { __sim.startRecording(); await __sim.run(s); const r = __sim.report(); const w = [...document.querySelectorAll('.w.rc')].map(x => x.textContent);
      r.rc = w; r.asr = __asrLog.filter(x => x.kind !== 'partial' && x.kind !== 'track' && !/^locked|^  suspect/.test(x.text || '')).map(x => (x.at / 1000).toFixed(1) + ' ' + x.kind + ' ' + x.seg + ' ' + (x.text || '')); return r; }, [...pre, '36:81:11-14', ...post]);
    if (process.env.VERBOSE) console.log(r2.timeline.join('\n'));
    if (process.env.ASRLOG) console.log(r2.asr.join('\n'));
    console.log('  run 2: tally ' + r2.tally + '  marks ' + JSON.stringify(r2.marks) + '  amber ' + JSON.stringify(r2.rc));
    ok('the same audio again: no stop, يخلق marked amber, no mistake', stops(r2.timeline) === 0 && r2.rc.length === 1 && /يَخْلُقَ/.test(r2.rc[0]) && !r2.marks.wrong && !r2.marks.missed, { stops: stops(r2.timeline), rc: r2.rc, marks: r2.marks });
    ok('no page errors', !ph.errs.length, ph.errs.slice(0, 3));
  } finally { await ph.close(); await browser.close(); }
  console.log(fails.length ? 'FAIL ' + fails.length + ' check(s)' : 'PASS');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error('FAILED', e.stack || e.message); process.exit(1); });
