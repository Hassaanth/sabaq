// Word check calibration: how often the word check (app.js wordCheck, server/ctc-score.js) calls a CORRECT word a
// 'slip' (a false stop) and a WRONG word 'fits' (a missed mistake), for FIT 3-6 and SLIP 8-14.
//  - Correct words: real recitation by 6 reciters (Quran.com's surah audio and word timings, fetched and decoded in
//    a browser page and sent to the speech server from there, as the browser tests do; nothing is saved to disk):
//    Al-Fatiha, Al-Haqqa 1-12, An-Nazi'at and 'Abasa, so the long madds of 1:1-7, 69:1-3, 79:34-36 and 80:33-37 are in.
//    Each ayah is one phrase, with the 1.5 s before it as context, exactly as judgeNow sends a phrase.
//  - Substitutions: the same audio, with the expected word replaced by a word of the Quran unlike it (sim < 0.5, the
//    generator of tests/stress.test.js): the reciter said the real word where the page expected another.
//  - Near misses: the same, with ONE consonant of the expected word changed (الجنوب for الجنود): the slip the
//    tracker calls CLOSE. These decide how high SLIP can go: they cost less than a different word does.
//  Each word gets the app's windows: fit = min([p-2..p], [p-1..p+1]), slip = min([p-1..p], [p..p+1]) (and [p..p]
//  in a phrase of one or two words). The anchoring rule (a neighbour heard by the reading) is taken as met, so the
//  share of correct words called 'slip' is if anything too high.
// With a server that answers {extra: 1} (server/ctc-score.js costX: run `cd server && PORT=8789 node asr-server.js`
// and ASR=ws://localhost:8789/asr), two candidate scores are compared too: the no-blank normalised cost (nb) and an
// entropy-based confidence (conf, as a gate on 'slip'). A candidate, or other thresholds, is recommended only if it
// calls fewer correct words 'slip', calls no more substitutions 'fits', and catches (calls 'slip') at most 1 point
// fewer substitutions and clears (calls 'fits') at most 1 point fewer correct words. The same holds for near misses.
// Exits 1 if the thresholds in app.js are worse than 4 and 12 on either error rate.
//   ASR_URL / ASR (default the test server 8788)   RECITERS=2,3,4,6,7,9   SUB=1 (share of eligible words planted)
const fs = require('fs'), path = require('path');
const E = require('../engine.js');
const { launch } = require('./phone-page.cjs');
const { notLive } = require('./net-proxy.cjs');
const PROJ = process.env.PROJ || path.join(__dirname, '..');
const win = {}; new Function('window', fs.readFileSync(path.join(PROJ, 'quran-data.js'), 'utf8'))(win);
const M = new E.Mushaf(win.QURAN);
const ASR = notLive(process.env.ASR_URL || process.env.ASR || 'ws://localhost:8788/asr');
const RECITERS = (process.env.RECITERS || '2,3,4,6,7,9').split(',').map(Number);
const PASSAGES = [[1, 1, 7], [69, 1, 12], [79, 1, 46], [80, 1, 42]];
const MADD = [[1, 1, 7], [69, 1, 3], [79, 34, 36], [80, 33, 37]];
const src = fs.readFileSync(path.join(PROJ, 'app.js'), 'utf8');
const SHIP = (m => m ? { F: +m[1], S: +m[2] } : null)(/SCORE_FIT = ([\d.]+), SCORE_SLIP = ([\d.]+)/.exec(src));

// the stress test's generator of a different word (tests/stress.test.js)
let seed = 12345;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = a => a[Math.floor(rnd() * a.length)];
const vocab = [...new Set(M.keys.filter(k => k.length >= 4))];
const SUB = +(process.env.SUB || 1);
// a near miss: the word with ONE consonant changed (الجنوب for الجنود), which the tracker calls a slip (CLOSE). Its
// own random sequence, so the substitutions above stay the same from run to run
let seed2 = 777;
const rnd2 = () => (seed2 = (seed2 * 1103515245 + 12345) % 2147483648) / 2147483648;
const CONS = 'بتثجحخدذرزسشصضطظعغفقكلمن';
function nearOf(k) {
  const from = /^[وفبك]?ال/.exec(k) ? /^[وفبك]?ال/.exec(k)[0].length : 0, at = [];
  for (let i = from; i < k.length; i++) if (CONS.includes(k[i])) at.push(i);
  for (let tries = 0; tries < 20 && at.length; tries++) {
    const i = at[Math.floor(rnd2() * at.length)], c = CONS[Math.floor(rnd2() * CONS.length)];
    if (c === k[i] || c === k[i - 1] || c === k[i + 1]) continue;
    const x = k.slice(0, i) + c + k.slice(i + 1), sv = E.sim(x, k);
    if (sv >= 0.6 && sv < 1) return x;
  }
  return null;
}

// the windows for word p (keys: the expected text, with any substitution in it)
function windows(keys, p, short) {
  const R = [[p - 2, p], [p - 1, p + 1], [p - 1, p], [p, p + 1]]; if (short) R.push([p, p]);
  return R.map(([a, b]) => keys.slice(Math.max(0, a), Math.min(M.N - 1, b) + 1));
}
function itemsFor(s, a1, a2) {
  const ayahs = [];
  for (let a = a1; a <= a2; a++) {
    const p0 = M.pos(s, a), n = (a < M.surahs[s - 1].ayahs ? M.pos(s, a + 1) : M.surahs[s - 1].end) - p0, short = n <= 2;
    const items = [];
    for (let i = 0; i < n; i++) {
      const p = p0 + i;
      items.push({ kind: 'ok', p, i, short, madd: MADD.some(([ms, x, y]) => ms === s && a >= x && a <= y), w: windows(M.keys, p, short) });
      if (i > 0 && i < n - 1 && M.keys[p].length >= 4 && rnd() < SUB) {
        let x; do { x = pick(vocab); } while (E.sim(x, M.keys[p]) >= 0.5);
        const k2 = M.keys.slice(); k2[p] = x;
        items.push({ kind: 'sub', p, i, short, x, w: windows(k2, p, short) });
        const y = nearOf(M.keys[p]);
        if (y) { const k3 = M.keys.slice(); k3[p] = y; items.push({ kind: 'near', p, i, short, x: y, w: windows(k3, p, short) }); }
      }
    }
    // (up to 8 windows a request: two words' windows on the same audio)
    const reqs = []; let cur = [];
    for (const it of items) { if (cur.reduce((n, j) => n + j.w.length, 0) + it.w.length > 8) { reqs.push(cur); cur = []; } cur.push(it); }
    if (cur.length) reqs.push(cur);
    ayahs.push({ a, n, reqs });
  }
  return ayahs;
}

// in the page: decode the surah at 16 kHz, cut each ayah (and the 1.5 s before it), ask the server to score
const PAGE_RUN = async ({ s, reciter, ayahs, asr }) => {
  const j = await fetch('https://api.qurancdn.com/api/qdc/audio/reciters/' + reciter + '/audio_files?chapter=' + s + '&segments=true').then(r => r.json());
  const f = j.audio_files[0], span = {}, words = {};
  for (const v of f.verse_timings) { const a = +v.verse_key.split(':')[1]; span[a] = [v.timestamp_from, v.timestamp_to]; words[a] = (v.segments || []).filter(x => x.length >= 3).length; }
  const bytes = await fetch(f.audio_url).then(r => r.arrayBuffer());
  const buf = await new OfflineAudioContext(1, 16000, 16000).decodeAudioData(bytes);
  const pcm = buf.getChannelData(0);
  const ws = new WebSocket(asr); ws.binaryType = 'arraybuffer';
  const waits = new Map(); let id = 0, extra = false;
  await new Promise((res, rej) => { ws.onmessage = e => { const m = JSON.parse(e.data); if (m.type === 'ready') res(); else if (m.type === 'result' && waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); } }; ws.onerror = () => rej(new Error('no speech server at ' + asr)); });
  const send = (head, audio) => new Promise(res => {
    head.id = ++id; waits.set(head.id, res);
    let h = new TextEncoder().encode(JSON.stringify(head)); if (h.length % 2) h = new TextEncoder().encode(JSON.stringify(head) + ' ');
    const out = new ArrayBuffer(4 + h.length + audio.length * 2); new DataView(out).setUint32(0, h.length, true); new Uint8Array(out, 4, h.length).set(h);
    const i16 = new Int16Array(out, 4 + h.length); for (let i = 0; i < audio.length; i++) i16[i] = Math.max(-32768, Math.min(32767, Math.round(audio[i] * 32767)));
    ws.send(out);
  });
  const out = [], jobs = [];
  for (const A of ayahs) {
    if (!span[A.a]) { out.push({ a: A.a, skip: 'no timing' }); continue; }
    const [t0, t1] = span[A.a], from = Math.floor(t0 * 16), to = Math.min(pcm.length, Math.ceil(t1 * 16)), lead = Math.max(0, from - 24000);
    const audio = pcm.slice(lead, to);
    for (let r = 0; r < A.reqs.length; r++) jobs.push({ a: A.a, r, audio, windows: A.reqs[r] });
  }
  // (two requests on their way at a time: the server's word-check lane is never idle)
  let next = 0;
  const worker = async () => { while (next < jobs.length) { const jb = jobs[next++]; const m = await send({ t: 'full', kind: 'score', seg: -1, windows: jb.windows, extra: 1 }, jb.audio); if (m.extra) extra = true; out.push({ a: jb.a, r: jb.r, costs: m.costs || null, extra: m.extra || null, error: m.error || null, secs: jb.audio.length / 16000 }); } };
  await Promise.all([worker(), worker()]);
  ws.close();
  return { out, extra };
};

const pct = (n, d) => d ? (100 * n / d).toFixed(2) + '%' : '-';
(async () => {
  if (!SHIP) { console.log('FAIL SCORE_FIT / SCORE_SLIP not found in app.js'); process.exit(1); }
  const browser = await launch();
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  // (the app's own page, left idle: Chrome lets only a page served from this computer reach the speech server on it;
  // a page answered by the test itself (page.route) does not count, and the site's other files are downloads)
  await page.goto(process.env.URL || 'http://localhost:5175/index.html', { waitUntil: 'domcontentloaded' });
  const res = []; let extra = false, errors = 0; const t0 = Date.now();
  for (const reciter of RECITERS) for (const [s, a1, a2] of PASSAGES) {
    const ayahs = itemsFor(s, a1, a2);
    let r;
    for (let tries = 0; tries < 2 && !r; tries++) { try { r = await page.evaluate(PAGE_RUN, { s, reciter, ayahs: ayahs.map(A => ({ a: A.a, reqs: A.reqs.map(q => q.flatMap(it => it.w)) })), asr: ASR }); } catch (e) { console.log('  retry ' + reciter + ' ' + s + ': ' + e.message.slice(0, 120)); } }
    if (!r) { console.log('  skipped reciter ' + reciter + ' surah ' + s); continue; }
    extra = extra || r.extra;
    for (const o of r.out) {
      if (o.skip || !o.costs) { if (o.error) errors++; continue; }
      const A = ayahs.find(x => x.a === o.a), req = A.reqs[o.r]; let k = 0;
      for (const it of req) { const n = it.w.length; res.push({ reciter, s, a: o.a, p: it.p, kind: it.kind, short: it.short, madd: it.madd, costs: o.costs.slice(k, k + n), extra: o.extra ? o.extra.slice(k, k + n) : null }); k += n; }
    }
    console.log('  reciter ' + reciter + ' surah ' + s + ': ' + res.length + ' words scored so far (' + Math.round((Date.now() - t0) / 1000) + ' s)');
  }
  await browser.close();
  const ok = res.filter(x => x.kind === 'ok'), sub = res.filter(x => x.kind === 'sub'), near = res.filter(x => x.kind === 'near');
  const reciters = new Set(ok.map(x => x.reciter)).size;
  const fs_ = x => { const c = x.costs; return { fit: Math.min(c[0], c[1], x.short ? c[4] : Infinity), slip: Math.min(c[2], c[3], x.short ? c[4] : Infinity) }; };
  for (const x of res) Object.assign(x, fs_(x));
  console.log('\n' + ok.length + ' correct words (' + ok.filter(x => x.madd).length + ' in the madd ayahs) and ' + sub.length + ' substitutions, ' + near.length + ' near misses (one consonant changed), ' + reciters + ' reciters' + (errors ? ', ' + errors + ' requests failed' : ''));
  // decided as wordCheck decides: fits first, then slip
  const rate = (L, F, S, gate) => {
    let cs = 0, cf = 0, sf = 0, ss = 0, cOk = 0, cSub = 0, nf = 0, ns = 0, cNear = 0;
    for (const x of L) { const fits = x.fit <= F, slip = !fits && x.slip >= S && (!gate || gate(x));
      if (x.kind === 'ok') { cOk++; if (slip) cs++; if (fits) cf++; } else if (x.kind === 'near') { cNear++; if (fits) nf++; if (slip) ns++; } else { cSub++; if (fits) sf++; if (slip) ss++; } }
    return { cs: cs / Math.max(1, cOk), sf: sf / Math.max(1, cSub), ss: ss / Math.max(1, cSub), csN: cs, sfN: sf, ssN: ss, cf: cf / Math.max(1, cOk), nfN: nf, nsN: ns, nf: nf / Math.max(1, cNear), ns: ns / Math.max(1, cNear) };
  };
  const FITS = [3, 4, 5, 6], SLIPS = [8, 9, 10, 11, 12, 13, 14];
  console.log('\nRaw cost (shipped: FIT ' + SHIP.F + ', SLIP ' + SHIP.S + '). Each cell: correct words called slip / substitutions called fits / substitutions called slip');
  console.log('FIT\\SLIP ' + SLIPS.map(s => String(s).padEnd(24)).join(''));
  for (const F of FITS) console.log(String(F).padEnd(9) + SLIPS.map(S => { const r = rate(res, F, S); return (pct(r.csN, ok.length) + ' / ' + pct(r.sfN, sub.length) + ' / ' + pct(r.ssN, sub.length)).padEnd(24); }).join(''));
  console.log('Near misses (one consonant changed), FIT ' + SHIP.F + ': called fits / called slip, by SLIP');
  console.log('         ' + SLIPS.map(S => { const r = rate(res, SHIP.F, S); return (pct(r.nfN, near.length) + ' / ' + pct(r.nsN, near.length)).padEnd(24); }).join(''));
  const madd = res.filter(x => x.kind === 'ok' && x.madd), rm = rate(madd, SHIP.F, SHIP.S);
  console.log('madd ayahs only, at the shipped setting: ' + rm.csN + ' of ' + madd.length + ' correct words called slip (' + pct(rm.csN, madd.length) + ')');
  console.log('correct words called slip at the shipped setting (reciter, ayah, word, fit, slip): ' + ok.filter(x => x.fit > SHIP.F && x.slip >= SHIP.S).map(x => x.reciter + ' ' + x.s + ':' + x.a + ' ' + M.keys[x.p] + ' ' + x.fit + '/' + x.slip).join(', '));
  const base = rate(res, 4, 12), ship = rate(res, SHIP.F, SHIP.S);
  // a candidate is better if: fewer correct words called slip, no more substitutions called fits, and at most 1 point
  // fewer substitutions caught and correct words cleared at once ('fits': no second reading needed)
  // (and the same for near misses, where the candidate was asked about them: no more called fits, at most 1 point fewer caught)
  const better = r => r.csN < ship.csN && r.sfN <= ship.sfN && r.ss >= ship.ss - 0.01 && r.cf >= ship.cf - 0.01 && (r.nfN == null || (r.nfN <= ship.nfN && r.ns >= ship.ns - 0.01));
  const found = [];
  for (const F of FITS) for (const S of SLIPS) { const r = rate(res, F, S); if (better(r)) found.push({ what: 'raw FIT ' + F + ' SLIP ' + S, r }); }
  if (extra && res.every(x => x.extra)) {
    // sanity: the candidate alignment is the shipped one
    const off = res.filter(x => x.extra.some((e, i) => Math.abs(e.c - x.costs[i]) > 0.05)).length;
    console.log('\nCandidates (server answered {extra}; ' + off + ' words where costX and cost differ by more than 0.05)');
    const nb = res.map(x => ({ kind: x.kind, fit: Math.min(x.extra[0].nb, x.extra[1].nb, x.short ? x.extra[4].nb : Infinity), slip: Math.min(x.extra[2].nb, x.extra[3].nb, x.short ? x.extra[4].nb : Infinity) }));
    let bestNb = null;
    for (let F = 0.02; F <= 1.0001; F += 0.02) for (let S = 0.1; S <= 4.0001; S += 0.05) { const r = rate(nb, F, S); if (r.sfN <= ship.sfN && r.ss >= ship.ss - 0.01 && r.cf >= ship.cf - 0.01 && (!bestNb || r.csN < bestNb.r.csN || (r.csN === bestNb.r.csN && r.ss > bestNb.r.ss))) bestNb = { F: +F.toFixed(2), S: +S.toFixed(2), r }; }
    console.log('  no-blank normalised cost: best setting with no more subs called fits and <= 1 point fewer caught or cleared: ' + (bestNb ? 'FIT ' + bestNb.F + ' SLIP ' + bestNb.S + ': ' + pct(bestNb.r.csN, ok.length) + ' / ' + pct(bestNb.r.sfN, sub.length) + ' / ' + pct(bestNb.r.ssN, sub.length) + ', near misses caught ' + pct(bestNb.r.nsN, near.length) + ', correct words called fits ' + (100 * bestNb.r.cf).toFixed(1) + '%' : 'none'));
    if (bestNb && better(bestNb.r)) found.push({ what: 'nb FIT ' + bestNb.F + ' SLIP ' + bestNb.S, r: bestNb.r });
    // the confidence of the window that gave the slip value, as a gate on 'slip'
    const confOf = x => { const i = x.costs[2] <= x.costs[3] ? 2 : 3; return x.extra[i].conf; };
    const cOk = ok.map(confOf).sort((a, b) => a - b), cSub = sub.map(confOf).sort((a, b) => a - b), q = (a, f) => a.length ? a[Math.floor(f * (a.length - 1))].toFixed(3) : '-';
    console.log('  entropy confidence of the slip window: correct words median ' + q(cOk, 0.5) + ' (10% ' + q(cOk, 0.1) + '), substitutions median ' + q(cSub, 0.5) + ' (10% ' + q(cSub, 0.1) + ')');
    const fsOk = ok.filter(x => x.fit > SHIP.F && x.slip >= SHIP.S).map(confOf).map(v => v.toFixed(2));
    console.log('  conf of the correct words called slip at the shipped setting: ' + (fsOk.join(' ') || 'none'));
    for (const C of [0.2, 0.3, 0.4, 0.5, 0.6, 0.7]) { const r = rate(res, SHIP.F, SHIP.S, x => confOf(x) >= C); console.log('  slip only if conf >= ' + C + ': ' + pct(r.csN, ok.length) + ' / ' + pct(r.sfN, sub.length) + ' / ' + pct(r.ssN, sub.length) + ', near misses caught ' + pct(r.nsN, near.length)); if (better(r)) found.push({ what: 'raw ' + SHIP.F + '/' + SHIP.S + ' with conf >= ' + C, r }); }
  } else console.log('\n(no candidate scores: the server does not answer {extra}; run the changed server on PORT=8789)');
  console.log('\nshipped FIT ' + SHIP.F + ' SLIP ' + SHIP.S + ': ' + pct(ship.csN, ok.length) + ' correct words called slip, ' + pct(ship.sfN, sub.length) + ' substitutions called fits, ' + pct(ship.ssN, sub.length) + ' caught, ' + pct(ship.nfN, near.length) + ' near misses called fits and ' + pct(ship.nsN, near.length) + ' caught, ' + (100 * ship.cf).toFixed(1) + '% of correct words called fits (cleared at once)');
  // (the rule: fewer correct words called slip; no more substitutions or near misses called fits; at most 1 point fewer of
  // either caught, or of correct words cleared at once. A gain of one or two words in 2,442 is inside the noise of the
  // sample: see the README for what was decided)
  console.log(found.length ? 'meets the rule for a change: ' + found.map(f => f.what + ' (' + (ship.csN - f.r.csN) + ' fewer correct words called slip of ' + ship.csN + '; ' + pct(f.r.csN, ok.length) + ' / ' + pct(f.r.sfN, sub.length) + ' / ' + pct(f.r.ssN, sub.length) + ', near misses caught ' + pct(f.r.nsN, near.length) + ')').join('; ') : 'nothing does better than the shipped setting on both error rates: keep it');
  const fails = [];
  if (ok.length < 2000) fails.push('only ' + ok.length + ' correct words (want 2,000)');
  if (sub.length < 500) fails.push('only ' + sub.length + ' substitutions (want 500)');
  if (reciters < 6) fails.push('only ' + reciters + ' reciters (want 6)');
  if (ship.csN > base.csN || ship.sfN > base.sfN || ship.nfN > base.nfN) fails.push('the shipped thresholds are worse than 4 and 12');
  console.log(fails.length ? 'FAIL ' + fails.join('; ') : 'PASS the shipped thresholds are no worse than 4 and 12 on both error rates');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error('FAILED', e.stack || e.message); process.exit(1); });
