// How long the reciter waits, on the simulated iPhone (tests/phone-page.cjs), at the six moments that matter.
// Each session runs RUNS times (default 5); the medians are checked against the budgets below. Each later work item
// tightens its own budget here (and says so in tests/BASELINE.md).
//   ONLY=T1,T6  only some      RUNS=3       ASR_URL / ASR, URL: the test servers (defaults 8788 and 5175)
//   VERBOSE=1   every sample, and the status lines of a session that missed a moment
// Times are from the audio the simulated reciter played (its first or last sample) to the moment the page showed it.
const { openPhone, launch, median } = require('./phone-page.cjs');
const { startProxy } = require('./net-proxy.cjs');

// ms (median of the moments that came), and how many runs in 5 may miss the moment altogether. Each is the 2026-12-01
// measurement (tests/BASELINE.md) rounded up to the next 100 ms, except T6, which W1 set: it was 9,032 ms.
// T2 missed in all 5 runs on 2026-12-01 (a wrong word followed by a pause was not stopped within 12 s).
// T3 is W4's: from "Stopped" to the qari's voice itself (it was measured to the status line, 3,059 ms, while the
// audio came 3.4-3.5 s after the stop: the word was fetched only when the 3 s were over; it is now fetched at the stop).
// T4 and T5 are W2's (were 9,753 ms each): a correction after a stray first word locks in as it is said, and a slip
// followed by fluent reciting is stopped by the early word check. T5 also has a limit on its slowest run (max).
const BUDGETS = {
  T1: { budget: 2300, what: 'first word said to the first highlight' },
  T2: { budget: 3000, misses: 5, what: 'wrong word, then a pause: end of the word to "Stopped"' },
  T3: { budget: 3300, what: '"Stopped" to the qari voice (the audio starting, window.__sabaqCues)' },
  T4: { budget: 4000, what: 'start of a carried-on correction to "Correct" (yaseen fix-now)' },
  T5: { budget: 4500, max: 6000, what: 'wrong word with no pause: end of the word to "Stopped"' },
  T6: { budget: 300, what: 'tap to the microphone request, server lookup stalled' },
};

const W = { s: 36, a: 82, w: [2, 2] };   // a wrong word (أمره) in place of يخلق (36:81 word 9)
const pre = [{ tap: true }, { pause: 1500 }, '36:79', { pause: 700 }, '36:80', { pause: 700 }, '36:81:1-8', W];
const post = [{ pause: 700 }, '36:82', { pause: 700 }, '36:83', { pause: 3000 }, { tap: true }];
const firstAfter = (seen, t, f) => { const e = seen.find(x => x.at >= t && f(x)); return e ? e.at : null; };
const said = (r, what) => r.said.find(x => x.what === what);
const since = (t, t0) => (t == null || t0 == null ? null : t - t0);
const SESSIONS = {
  // T1: a clean start at the top of the open surah
  start: { keys: ['T1'], open: 67, script: [{ tap: true }, { pause: 2000 }, '67:1', { pause: 1500 }, { tap: true }],
    take: r => ({ T1: since(firstAfter(r.seen, r.said[0].at, x => x.cur != null), r.said[0].at) }) },
  // T2: wrong word, then a pause (the reciter waits up to 12 s for "Stopped"), then the word and on. A stop that never
  // came while the reciter waited is a miss (x).
  pause: { keys: ['T2'], open: 36, script: [...pre, { until: 'Stopped', max: 12000 }, { pause: 500 }, '36:81:9-14', ...post],
    take: r => { const w = said(r, '36:82:2-2'), c = said(r, '36:81:9-14'), st0 = firstAfter(r.seen, w.end, x => /Stopped/.test(x.status || '')), st = st0 != null && (!c || st0 < c.at) ? st0 : null;
      return { T2: since(st, w.end) }; } },
  // T4: the yaseen fix-now session (wrong word and the word after it, "Stopped", then the word and on): from the first
  // sample of the correction to "Correct"
  fixnow: { keys: ['T4'], open: 36, script: [...pre, '36:81:10', { until: 'Stopped', max: 8000 }, { pause: 500 }, '36:81:9-14', ...post],
    take: r => { const c = said(r, '36:81:9-14'); return { T4: c ? since(firstAfter(r.seen, c.at, x => /Correct/.test(x.toast || x.status || '')), c.at) : null }; } },
  // T3: wrong word and the word after it (the stop the yaseen sessions rely on), then the reciter waits for the qari
  qari: { keys: ['T3'], open: 36, script: [...pre, '36:81:10', { until: 'Your turn', max: 16000 }, { pause: 400 }, '36:81:9-14', ...post],
    take: r => { const w = said(r, '36:82:2-2'), st = firstAfter(r.seen, w.end, x => /Stopped/.test(x.status || '')), q = st && ((r.cues || []).find(c => c.what === 'qari' && c.at >= st) || {}).at;
      return { T3: q && q - st }; } },
  // T5: wrong word and straight on, no pause
  nopause: { keys: ['T5'], open: 36, script: [...pre, '36:81:10-14', '36:82:1-6', { pause: 4000 }, { until: 'Your turn', max: 12000 }, { pause: 400 }, '36:81:9-14', ...post],
    take: r => { const w = said(r, '36:82:2-2'), st = firstAfter(r.seen, w.end, x => /Stopped/.test(x.status || '')); return { T5: st && st - w.end }; } },
};

async function stalledStart(browser) {
  // T6: the page has no server saved and the address the site publishes never answers (a proxy that holds every
  // connection): how long after the tap is the microphone asked for?
  const proxy = await startProxy({ port: 8791, target: 'http://localhost:8788', mode: 'stall' });
  try {
    const ph = await openPhone(browser, { open: 67, asr: null, settle: 2500, route: async page => {
      await page.route('**/asr-url.json*', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ url: 'https://localhost:8791' }) }));
    } });
    const t = await ph.page.evaluate(async () => {
      window.__tapAt = performance.now(); document.getElementById('micBtn').click();
      const end = performance.now() + 15000;
      while (!window.__micCalls.length && performance.now() < end) await new Promise(r => setTimeout(r, 20));
      return window.__micCalls.length ? window.__micCalls[0] - window.__tapAt : null;
    });
    await ph.close();
    return { T6: t };
  } finally { await proxy.close(); }
}

(async () => {
  const only = (process.env.ONLY || '').split(',').filter(Boolean), runs = +(process.env.RUNS || 5);
  const want = k => !only.length || only.includes(k);
  const browser = await launch();
  const got = {}; for (const k of Object.keys(BUDGETS)) got[k] = [];
  const add = (o) => { for (const [k, v] of Object.entries(o)) if (want(k)) got[k].push(v == null || !isFinite(v) ? null : Math.round(v)); };
  for (let i = 0; i < runs; i++) {
    for (const [name, S] of Object.entries(SESSIONS)) {
      const ks = S.keys;
      if (!ks.some(want)) continue;
      const ph = await openPhone(browser, { open: S.open });
      let r;
      try {
        r = await ph.page.evaluate(async script => { await __sim.run(script); return { seen: window.__seen, said: __sim.said, cues: window.__sabaqCues, timeline: __sim.report().timeline,
          asr: (window.__asrLog || []).filter(x => x.kind !== 'partial' && x.kind !== 'track' && !/^locked/.test(x.text || '')).map(x => (x.at / 1000).toFixed(1) + ' ' + x.kind + ' ' + x.seg + ' ' + (x.text || '')) }; }, S.script);
        const o = S.take(r); add(o);
        if (process.env.VERBOSE) console.log('run ' + (i + 1) + ' ' + name + ' ' + JSON.stringify(o) + (ph.errs.length ? '  errors: ' + ph.errs.slice(0, 3).join(' | ') : ''));
        if (Object.values(o).some(v => v == null || !isFinite(v)) && process.env.VERBOSE) console.log(r.timeline.slice(0, 50).join('\n'));
        // (ASRLOG=1: the word checks and suspects of each run, to see why a stop came late)
        if (process.env.ASRLOG) console.log('run ' + (i + 1) + ' ' + name + ' ' + JSON.stringify(o) + '\n' + r.asr.filter(l => /word check|suspect|judge/.test(l)).join('\n'));
      } catch (e) { console.log('run ' + (i + 1) + ' ' + name + ' failed: ' + e.message); add(Object.fromEntries(ks.map(k => [k, null]))); }
      await ph.close();
    }
    if (want('T6')) { const o = await stalledStart(browser); add(o); if (process.env.VERBOSE) console.log('run ' + (i + 1) + ' stalled start ' + JSON.stringify(o)); }
  }
  await browser.close();
  let ok = true;
  const out = {};
  for (const [k, b] of Object.entries(BUDGETS)) {
    if (!want(k)) continue;
    // (the median of the moments that came; a moment that never came is a miss, allowed only as often as the budget says)
    const m = median(got[k]), miss = got[k].filter(x => x == null).length, allowed = (b.misses || 0) / 5;
    const top = Math.max(...got[k].filter(x => x != null));
    const pass = got[k].length > 0 && miss / got[k].length <= allowed + 1e-9 && (m == null ? allowed >= 1 : m <= b.budget) && (!b.max || m == null || top <= b.max);
    ok = ok && pass; out[k] = m; if (miss) out[k + 'missed'] = miss + '/' + got[k].length;
    console.log((pass ? 'PASS ' : 'FAIL ') + k + '  median ' + (m == null ? '-' : m + ' ms') + '  budget ' + b.budget + ' ms' + (b.max ? ', slowest at most ' + b.max + ' ms' : '') + (b.misses ? ', ' + b.misses + ' in 5 may miss' : '') + '  (' + b.what + ')  samples ' + got[k].map(x => (x == null ? 'x' : x)).join(' '));
  }
  console.log(JSON.stringify(out));
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error('FAILED', e.stack || e.message); process.exit(1); });
