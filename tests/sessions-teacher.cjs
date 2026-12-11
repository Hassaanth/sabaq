// The teacher's ladder (W4), through the real microphone path (tests/user-sim.js), driven by tests/run-sess.cjs:
//   SESS="$PWD/tests/sessions-teacher.cjs" node tests/run-sess.cjs      (REPEAT=1 runs each session once; default 3)
// Stuck (a long pause, not stopped): 'Take your time' and a pulse at 3 s (no sound), a hint and the two words before
// at 5 s, the qari says the word at 8 s ('Needed help'); at an ayah's start 6, 10 and 14 s. After a stop: the qari,
// then on a second wrong try the lead-in through the word; the qari not loading; memorize mode's veiled word.
const W = { s: 36, a: 82, w: [2, 2] };   // a wrong word (أمره) in place of يخلق (36:81 word 9)
const start = [{ tap: true }, { pause: 1500 }, '36:79', { pause: 700 }, '36:80', { pause: 700 }];
const pre = [...start, '36:81:1-8', W, '36:81:10'];
const post = [{ pause: 700 }, '36:82', { pause: 700 }, '36:83', { pause: 3000 }, { tap: true }];
const ok = r => +r.tally.split('/')[0];
const clean = r => !r.marks.wrong && !r.marks.missed && !r.timeline.some(l => /Stop/.test(l));
const sounds = r => r.cues.filter(c => c.what !== 'wait');
const one = (r, what) => { const c = r.cues.filter(x => x.what === what); return c.length === 1 ? c[0] : null; };
const endOf = (r, what) => (r.said.find(x => x.what === what) || {}).tEnd;
const fixed = r => r.marks.fixed && r.marks.fixed.length === 1 && !r.marks.wrong && !r.marks.missed && ok(r) >= 40;
const near = (t, at, lo, hi) => t != null && at != null && t - at >= lo && t - at <= hi;
const why = (r, s) => { if (!s) console.log('  (' + JSON.stringify({ cues: r.cues.map(c => c.what + '@' + c.t), said: r.said.map(x => x.what + '@' + x.t + '-' + x.tEnd), help: r.help }) + ')'); return s; };
const S = {
  // 9 s of silence mid-ayah, then on: cue near 3 s, the two words before near 5 s, the word near 8 s
  'stuck-mid': { allowHelp: true, open: 36, rate: 1, script: [...start, '36:81:1-8', { pause: 9000 }, '36:81:9-14', ...post],
    expect: r => { const e = endOf(r, '36:81:1-8'), w = one(r, 'wait'), h = one(r, 'hint'), p = one(r, 'prompt'), rg = one(r, 'range');
      return why(r, !!(w && h && p && rg) && near(w.t, e, 2.5, 4.2) && near(h.t, e, 4.5, 6.2) && near(p.t, e, 7.5, 9.2) && rg.p1 - rg.p0 === 1
        && r.timeline.some(l => /Take your time/.test(l)) && r.help === 1 && clean(r) && ok(r) >= 40); } },
  // 4 s of silence mid-ayah: the quiet cue only (no sound, no mark)
  'stuck-recovers': { allowHelp: true, open: 36, rate: 1, script: [...start, '36:81:1-8', { pause: 4000 }, '36:81:9-14', ...post],
    expect: r => why(r, !!one(r, 'wait') && !sounds(r).length && r.timeline.some(l => /Take your time/.test(l)) && r.help === 0 && clean(r) && ok(r) >= 40) },
  // a 5.5 s breath at an ayah's end: nothing at all
  'breath-at-ayah-end': { open: 36, rate: 1, script: [{ tap: true }, { pause: 1500 }, '36:79', { pause: 700 }, '36:80', { pause: 5500 }, '36:81', ...post],
    expect: r => why(r, !r.cues.length && !r.timeline.some(l => /Take your time/.test(l)) && r.help === 0 && clean(r) && ok(r) >= 40) },
  // stopped, the qari says the word, said wrong again (the ayah again up to it, the same wrong word, the word after it): the lead-in (36:81 words 5-9) plays, and nothing is taken from
  // the mic while it plays (the highlight stays on the stopped word, nothing is "Correct")
  'second-fail-range': { open: 36, rate: 1, script: [...pre, { until: 'Your turn', max: 15000 }, { pause: 400 }, '36:81:1-8', W, '36:81:10', { pause: 1500 }, { until: 'Your turn', max: 15000 }, { pause: 400 }, '36:81', ...post],
    expect: r => { const rg = one(r, 'range'); if (!rg) return why(r, false);
      // (what the screen showed while it played: the line already showing when it began, and every change until it ended)
      const lines = r.timeline.filter(l => !/>>>/.test(l)), k = lines.findIndex(l => parseFloat(l) >= rg.t);
      const during = lines.filter((l, i) => (i === (k < 0 ? lines.length : k) - 1 || parseFloat(l) >= rg.t) && parseFloat(l) <= rg.tEnd + 0.4);
      return why(r, rg.p1 - rg.p0 === 4 && during.length > 0 && during.every(l => !/Correct|Following/.test(l)) && !!one(r, 'qari') && fixed(r)); } },
  // Quran.com's word audio blocked: a distinct cue and the word shown within 4.5 s of the stop; the session ends fixed
  'qari-blocked': { open: 36, rate: 1, block: '**/audio.qurancdn.com/wbw/**', script: [...pre, { until: 'Your turn', max: 15000 }, { pause: 400 }, '36:81', ...post],
    expect: r => { const st = r.cues.find(c => c.what === 'stop'), f = r.cues.find(c => c.what === 'noqari');
      return why(r, !!(st && f) && f.t - st.t <= 4.5 && r.timeline.some(l => /Could not load the qari/.test(l)) && fixed(r)); } },
  // memorize mode: the stopped word stays veiled during the 3 s try, and is shown once the qari says it
  'memorize-veil': { open: 36, rate: 1, store: { memorize: true }, script: [...pre, { until: 'Your turn', max: 15000 }, { pause: 400 }, '36:81', ...post],
    expect: r => { const tr = r.timeline.filter(l => /Say the word yourself/.test(l)), after = r.timeline.filter(l => /Listen to the qari|Your turn/.test(l));
      return why(r, tr.length > 0 && tr.every(l => /\{veiled\}/.test(l)) && after.some(l => /\{shown\}/.test(l)) && !r.timeline.some(l => /\{suspect shown\}/.test(l)) && fixed(r)); } },
};
const n = +(process.env.REPEAT || 3);
module.exports = {};
for (const [k, v] of Object.entries(S)) for (let i = 1; i <= n; i++) module.exports[n > 1 ? k + '#' + i : k] = v;
