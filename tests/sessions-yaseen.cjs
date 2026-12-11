// Yaseen 36:77-83 (where the real iPhone session was stopped 5 times)
const clean = r => ({ open: 36, rate: 1, reciter: r, script: [{ tap: true }, { pause: 1500 }, '36:77', { pause: 700 }, '36:78', { pause: 700 }, '36:79', { pause: 700 }, '36:80', { pause: 700 }, '36:81', { pause: 700 }, '36:82', { pause: 700 }, '36:83', { pause: 4000 }, { tap: true }],
  expect: r => !r.marks.wrong && !r.marks.missed && !r.marks.check && !r.timeline.some(l => /Stopped/.test(l)) });
const W = { s: 36, a: 82, w: [2, 2] };   // a wrong word (أمره) in place of يخلق (36:81 word 9)
const fixed = r => r.marks.fixed && r.marks.fixed.length === 1 && !r.marks.wrong && !r.marks.missed && +r.tally.split('/')[0] >= 40;
const pre = [{ tap: true }, { pause: 1500 }, '36:79', { pause: 700 }, '36:80', { pause: 700 }, '36:81:1-8', W, '36:81:10'];
const post = [{ pause: 700 }, '36:82', { pause: 700 }, '36:83', { pause: 4000 }, { tap: true }];
// how many times the reciter was stopped (the status line went to "Stopped" from anything but the same stop going on),
// and every word left marked
const stops = r => { let n = 0, on = false; for (const l of r.timeline) { if (/>>>/.test(l)) continue; const st = /^\S+ Stopped/.test(l); if (st && !on) n++; on = st || /^\S+ (Listen|Your turn)/.test(l); } return n; };
const marked = r => Object.values(r.marks).flat();
// 36:77-83 with no pause between the ayahs (only the short gap where one ayah's recording ends and the next begins)
const nopause = (reciter, rate = 1) => ({ open: 36, rate, reciter, script: [{ tap: true }, { pause: 1500 }, '36:77', '36:78', '36:79', '36:80', '36:81', '36:82', '36:83', { pause: 4000 }, { tap: true }],
  expect: r => stops(r) === 0 && !marked(r).length });
const slip = [{ tap: true }, { pause: 1500 }, '36:79', { pause: 700 }, '36:80', { pause: 700 }, '36:81:1-8', W, '36:81:10-14'];
module.exports = {
  'clean-alafasy': clean(7), 'clean-basit': clean(2), 'clean-sudais': clean(3), 'clean-husary': clean(6), 'clean-minshawi': clean(9), 'clean-shatri': clean(4),
  // corrects at once (within the 3 s), carries on
  // (and "Stopped" or "Your turn" never shows with the highlight two or more words past the stopped word: the correction
  // is taken as it is said)
  'fix-now': { open: 36, rate: 1, script: [...pre, { until: 'Stopped', max: 8000 }, { pause: 500 }, '36:81:9-14', ...post],
    expect: r => fixed(r) && !r.timeline.some(l => /^\S+ (Stopped|Your turn)/.test(l) && /  @/.test(l) && !/  @(يَخْلُقَ|مِثْلَهُم)$/.test(l)) },
  // corrects by reciting the ayah again from its start
  'fix-ayah': { open: 36, rate: 1, script: [...pre, { until: 'Stopped', max: 8000 }, { pause: 500 }, '36:81', ...post], expect: fixed },
  // waits for the qari, then says the word and carries on
  'fix-qari': { open: 36, rate: 1, script: [...pre, { until: 'Your turn', max: 15000 }, { pause: 400 }, '36:81:9-14', ...post], expect: fixed },
  // says the word alone, a breath, then carries on
  'fix-word': { open: 36, rate: 1, script: [...pre, { until: 'Stopped', max: 8000 }, { pause: 500 }, '36:81:9', { pause: 900 }, '36:81:10-14', ...post], expect: fixed },
  // corrects from the word before (a common way to get back in)
  'fix-back1': { open: 36, rate: 1, script: [...pre, { until: 'Stopped', max: 8000 }, { pause: 500 }, '36:81:8-14', ...post], expect: fixed },
  // the wrong word, then straight on to the end with no pause: one stop, at the word, and nothing else marked
  'slip-carry-on': { open: 36, rate: 1, script: [...slip, '36:82', '36:83', { pause: 4000 }, { tap: true }],
    expect: r => stops(r) === 1 && marked(r).length === 1 && marked(r)[0] === 'يَخْلُقَ' },
  // the wrong word and straight on, stopped there, then the word and on (words said on their way are not a try)
  // (the early stop comes while the words after the slip are still being said: the reciter, who heard it, reacts at
  // the end of them, rather than waiting 8 s in silence for a "Stopped" that has come and gone; that silence brought
  // the help for a pause, "Take your time", which no session may get unless it is about that)
  'slip-then-fix': { open: 36, rate: 1, script: [...slip, { until: 'Stopped', max: 8000, heard: true }, { pause: 500 }, '36:81:9-14', ...post], expect: fixed },
  // clean recitation with the shortest pauses: never stopped, nothing marked
  'nopause-alafasy': nopause(7), 'nopause-husary': nopause(6), 'nopause-fast': nopause(7, 1.5),
};
