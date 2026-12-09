// Long madds, slowly: clean recitation by the two slowest reciters (Husary 6, Minshawi 9) of the ayahs where a vowel
// is held longest: Al-Fatiha 1:1-7, Al-Haqqa 69:1-3, An-Nazi'at 79:34-36 and 'Abasa 80:33-37. Never stopped, nothing
// marked. Run: SESS="$PWD/tests/sessions-madd.cjs" node tests/run-sess.cjs
const stops = r => { let n = 0, on = false; for (const l of r.timeline) { if (/>>>/.test(l)) continue; const st = /^\S+ Stopped/.test(l); if (st && !on) n++; on = st || /^\S+ (Listen|Your turn)/.test(l); } return n; };
const marked = r => Object.values(r.marks).flat();
const clean = (open, s, a1, a2, reciter) => {
  const script = [{ tap: true }, { pause: 1500 }];
  for (let a = a1; a <= a2; a++) script.push(s + ':' + a, { pause: 700 });
  script.push({ pause: 3300 }, { tap: true });
  return { open, rate: 1, reciter, script, expect: r => stops(r) === 0 && !marked(r).length };
};
module.exports = {};
for (const [r, who] of [[6, 'husary'], [9, 'minshawi']]) {
  module.exports['madd-fatiha-' + who] = clean(1, 1, 1, 7, r);
  module.exports['madd-haqqa-' + who] = clean(69, 69, 1, 3, r);
  module.exports['madd-naziat-' + who] = clean(79, 79, 34, 36, r);
  module.exports['madd-abasa-' + who] = clean(80, 80, 33, 37, r);
}
