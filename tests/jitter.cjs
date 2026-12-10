// The highlight on a shaky link (W6, audit F10): phone-perf through tests/net-proxy.cjs at +200 ms each way with
// 0-200 ms of jitter, RUNS times (default 6). Each run must keep the highlight moving (no jump of more than 3 words,
// that is no stretch of more than 2 words it never sat on) and keep the lag's p90 at or under 2.0 s.
// env: as phone-perf (ASR_URL or ASR, URL, PW_DIR, CHROME); RUNS; NET (default delay=200,jitter=200)
const { execFileSync } = require('child_process'), path = require('path');
const RUNS = +(process.env.RUNS || 6), NET = process.env.NET || 'delay=200,jitter=200';
let fails = 0;
for (let i = 1; i <= RUNS; i++) {
  let out = '';
  try { out = execFileSync(process.execPath, [path.join(__dirname, 'phone-perf.cjs')], { env: Object.assign({}, process.env, { NET }), encoding: 'utf8', timeout: 300000 }); }
  catch (e) { out = String(e.stdout || '') + String(e.message || ''); }
  const line = out.split('\n').find(l => l.startsWith('{'));
  if (!line) { fails++; console.log('run ' + i + ' FAIL: no result  ' + out.slice(-300)); continue; }
  const r = JSON.parse(line), p90 = parseFloat(r.lagP90), ok = r.maxJump <= 3 && p90 <= 2.0;
  if (!ok) fails++;
  console.log('run ' + i + (ok ? ' ok  ' : ' FAIL') + '  lag ' + r.lagMedian + ' / ' + r.lagP90 + ' / ' + r.lagMax + '  maxJump ' + r.maxJump + '  jumps ' + r.jumps + '  followed ' + r.followed + '  tally ' + r.tally);
}
console.log(fails ? fails + ' of ' + RUNS + ' runs FAILED' : 'all ' + RUNS + ' runs passed');
process.exit(fails ? 1 : 0);
