// Yaseen 36:77-83 (where the real iPhone session was stopped 5 times)
const clean = r => ({ open: 36, rate: 1, reciter: r, script: [{ tap: true }, { pause: 1500 }, '36:77', { pause: 700 }, '36:78', { pause: 700 }, '36:79', { pause: 700 }, '36:80', { pause: 700 }, '36:81', { pause: 700 }, '36:82', { pause: 700 }, '36:83', { pause: 4000 }, { tap: true }],
  expect: r => !r.marks.wrong && !r.marks.missed && !r.marks.check && !r.timeline.some(l => /Stopped/.test(l)) });
const W = { s: 36, a: 82, w: [2, 2] };   // a wrong word (أمره) in place of يخلق (36:81 word 9)
const fixed = r => r.marks.fixed && r.marks.fixed.length === 1 && !r.marks.wrong && !r.marks.missed && +r.tally.split('/')[0] >= 40;
const pre = [{ tap: true }, { pause: 1500 }, '36:79', { pause: 700 }, '36:80', { pause: 700 }, '36:81:1-8', W, '36:81:10'];
const post = [{ pause: 700 }, '36:82', { pause: 700 }, '36:83', { pause: 4000 }, { tap: true }];
module.exports = {
  'clean-alafasy': clean(7), 'clean-basit': clean(2), 'clean-sudais': clean(3), 'clean-husary': clean(6), 'clean-minshawi': clean(9), 'clean-shatri': clean(4),
  // corrects at once (within the 3 s), carries on
  'fix-now': { open: 36, rate: 1, script: [...pre, { until: 'Stopped', max: 8000 }, { pause: 500 }, '36:81:9-14', ...post], expect: fixed },
  // corrects by reciting the ayah again from its start
  'fix-ayah': { open: 36, rate: 1, script: [...pre, { until: 'Stopped', max: 8000 }, { pause: 500 }, '36:81', ...post], expect: fixed },
  // waits for the qari, then says the word and carries on
  'fix-qari': { open: 36, rate: 1, script: [...pre, { until: 'Your turn', max: 15000 }, { pause: 400 }, '36:81:9-14', ...post], expect: fixed },
  // says the word alone, a breath, then carries on
  'fix-word': { open: 36, rate: 1, script: [...pre, { until: 'Stopped', max: 8000 }, { pause: 500 }, '36:81:9', { pause: 900 }, '36:81:10-14', ...post], expect: fixed },
  // corrects from the word before (a common way to get back in)
  'fix-back1': { open: 36, rate: 1, script: [...pre, { until: 'Stopped', max: 8000 }, { pause: 500 }, '36:81:8-14', ...post], expect: fixed },
};
