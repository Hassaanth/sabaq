// Taps on the mic button in random order while the microphone is slow to answer (1.2 s, like a permission prompt):
// after the last Stop no microphone track may be left on, and there may never be two captures at once.
// 20 random sequences (N=), each in a fresh simulated iPhone page (tests/phone-page.cjs). SEED= repeats a run.
const { openPhone, launch } = require('./phone-page.cjs');

let seed = +(process.env.SEED || Date.now() % 100000);
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

(async () => {
  const N = +(process.env.N || 20), delay = +(process.env.MIC_DELAY || 1200), seed0 = seed;
  console.log('seed ' + seed0 + ', microphone delay ' + delay + ' ms');
  const browser = await launch();
  let pass = 0;
  for (let i = 0; i < N; i++) {
    // 2 to 6 taps, 40 ms to 1.6 s apart (fast double taps, taps while "starting", taps once listening)
    const taps = 2 + Math.floor(rnd() * 5), gaps = Array.from({ length: taps }, () => Math.round(40 + rnd() * rnd() * 1560));
    const ph = await openPhone(browser, { open: 67, micDelayMs: delay, settle: 1500 });
    const r = await ph.page.evaluate(async ([gaps, delay]) => {
      let most = 0; const live = () => { const n = window.__micLive(); if (n > most) most = n; };
      const timer = setInterval(live, 25);
      const btn = document.getElementById('micBtn');
      const states = [];
      for (const g of gaps) { btn.click(); states.push(btn.dataset.state); await new Promise(r => setTimeout(r, g)); }
      // (let any capture asked for come in, then Stop if the app is still on: that is the Stop that must end it all)
      await new Promise(r => setTimeout(r, delay + 400)); live();
      const before = btn.dataset.state, liveBefore = window.__micLive();
      if (btn.dataset.state !== 'idle') { btn.click(); states.push('stop'); }
      await new Promise(r => setTimeout(r, delay + 600)); live();
      clearInterval(timer);
      return { most, after: window.__micLive(), calls: window.__micCalls.length, states, before, liveBefore, end: btn.dataset.state };
    }, [gaps, delay]);
    // (on, it holds exactly one capture; after Stop, none)
    const ok = r.after === 0 && r.most <= 1 && r.end === 'idle' && (r.before === 'idle' || r.before === 'listening' ? r.liveBefore === (r.before === 'listening' ? 1 : 0) : true) && !ph.errs.length;
    if (ok) pass++;
    console.log((ok ? 'PASS ' : 'FAIL ') + 'sequence ' + (i + 1) + ': taps ' + taps + ' gaps ' + gaps.join(',') + ' ms; mic asked ' + r.calls + 'x; most live at once ' + r.most + '; before the last Stop ' + r.before + ' (' + r.liveBefore + ' live); after Stop ' + r.after + ' live' + (ph.errs.length ? '; errors: ' + ph.errs.slice(0, 2).join(' | ') : ''));
    await ph.close();
  }
  await browser.close();
  console.log(pass + '/' + N + ' sequences passed (seed ' + seed0 + ')');
  process.exit(pass === N ? 0 : 1);
})().catch(e => { console.error('FAILED', e.stack || e.message); process.exit(1); });
