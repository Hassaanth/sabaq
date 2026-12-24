// Recognition core for the phone: the small Quran model (quran-asr-tiny, Zipformer CTC, 30 letters, one frame every
// 40 ms) read with the expected words in hand. No dependencies: runs in Node and in a worker. The caller runs the
// model; everything here works on its log-probabilities `lp` (T frames of c.V values, row by row).
//
// A letter is a token; '▁' (c.SPACE) opens a word. "Excess" is always how much worse, in log-probability, a path is
// than the model's own best path over the same frames (>= 0; 0 = exactly what the model wrote).
//
// API FROZEN after the gate (tests/PHONE.md): fbank, rasm, codec, top, greedy, align, hybrid, cost, track. Checked by
// `node tests/phone-gate.mjs core` and `features`. Things to know:
//  - frames, not seconds, everywhere except track().at; `ends` / `end` is the frame of a word's last letter;
//  - greedy words and hybrid's 'heard' words are in the model's spelling (map them with spelling.json, then
//    E.tokenize); hybrid's 'exp' words carry `text` as given (the engine's key) and `pos`;
//  - hybrid's th is a number or {accept, skip = 1, lead = 2}; the gate's value is accept = 6 with 20 words from two
//    before the cursor. With no expected words it returns the greedy reading;
//  - align's cost does not include what leaving the words in the middle of a written word cost; cost() and track()
//    ignore word gaps. No threshold has been calibrated for align, cost or track.

export const FRAME = 0.04; // seconds per model frame

// ---- Kaldi filterbank as sherpa-onnx computes it: samples in [-1, 1], 25 / 10 ms, no dither, DC removed,
// pre-emphasis 0.97, Povey window, 512-point power spectrum, 80 mel bands 20-7600 Hz, natural log, no normalisation,
// frames centred on the hop with the edges mirrored (snip_edges = false)
const SR = 16000, NFFT = 512, HOP = 160, WIN = 400, NMEL = 80, HALF = NFFT / 2;
const mel = f => 1127 * Math.log(1 + f / 700);
const POVEY = Float64Array.from({ length: WIN }, (_, i) => Math.pow(0.5 - 0.5 * Math.cos(2 * Math.PI * i / (WIN - 1)), 0.85));
const BANDS = (() => {
  const lo = mel(20), d = (mel(SR / 2 - 400) - lo) / (NMEL + 1), out = [];
  for (let m = 0; m < NMEL; m++) {
    const l = lo + m * d, c = l + d, r = c + d; let from = -1; const w = [];
    for (let k = 0; k < HALF; k++) { const x = mel(k * SR / NFFT); if (x > l && x < r) { if (from < 0) from = k; w.push(x <= c ? (x - l) / d : (r - x) / d); } }
    out.push({ from: Math.max(0, from), w: Float64Array.from(w) });
  }
  return out;
})();
const REV = (() => { const r = new Uint16Array(NFFT); for (let i = 0; i < NFFT; i++) { let x = i, y = 0; for (let b = 1; b < NFFT; b <<= 1) { y = (y << 1) | (x & 1); x >>= 1; } r[i] = y; } return r; })();
const COS = new Float64Array(HALF), SIN = new Float64Array(HALF);
for (let i = 0; i < HALF; i++) { COS[i] = Math.cos(2 * Math.PI * i / NFFT); SIN[i] = -Math.sin(2 * Math.PI * i / NFFT); }
function fft(re, im) { // input already in bit-reversed order
  for (let size = 2; size <= NFFT; size <<= 1) {
    const half = size >> 1, step = NFFT / size;
    for (let s = 0; s < NFFT; s += size) for (let k = 0; k < half; k++) {
      const c = COS[k * step], d = SIN[k * step], a = s + k, b = a + half;
      const xr = re[b] * c - im[b] * d, xi = re[b] * d + im[b] * c;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
}
export function fbank(pcm) {
  const N = pcm.length, T = Math.floor((N + HOP / 2) / HOP), data = new Float32Array(T * NMEL);
  const fr = new Float64Array(WIN), re = new Float64Array(NFFT), im = new Float64Array(NFFT), pw = new Float64Array(HALF);
  for (let t = 0; t < T; t++) {
    const o = t * HOP + HOP / 2 - WIN / 2; let mean = 0;
    for (let i = 0; i < WIN; i++) { let s = o + i; while (s < 0 || s >= N) s = s < 0 ? -s - 1 : 2 * N - 1 - s; mean += fr[i] = pcm[s]; }
    mean /= WIN;
    for (let i = 0; i < WIN; i++) fr[i] -= mean;
    for (let i = WIN - 1; i > 0; i--) fr[i] -= 0.97 * fr[i - 1];
    fr[0] -= 0.97 * fr[0];
    for (let i = 0; i < NFFT; i++) { const j = REV[i]; re[i] = j < WIN ? fr[j] * POVEY[j] : 0; im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < HALF; k++) pw[k] = re[k] * re[k] + im[k] * im[k];
    for (let m = 0; m < NMEL; m++) { const b = BANDS[m]; let e = 0; for (let k = 0; k < b.w.length; k++) e += b.w[k] * pw[b.from + k]; data[t * NMEL + m] = Math.log(Math.max(e, 1.1920929e-7)); }
  }
  return { data, T };
}

// ---- letters
// A word of the Uthmani text (quran-data.js a[0], Mushaf.disp) as the model writes it.
export const rasm = w => String(w).replace(/آ/g, 'ءا').replace(/[أإٱ]/g, 'ا').replace(/ؤ/g, 'و')
  .replace(/[ئى]/g, 'ي').replace(/ة/g, 'ه').replace(/[^ء-غف-ي]/g, '');

export function codec(tokensTxt) {
  const id = {}, sym = [];
  for (const l of tokensTxt.split(/\r?\n/)) { const i = l.lastIndexOf(' '); if (i <= 0) continue; const n = +l.slice(i + 1); id[l.slice(0, i)] = n; sym[n] = l.slice(0, i); }
  return { V: sym.length, BLANK: id['<blk>'], SPACE: id['▁'], id, sym };
}
const ids = (c, w) => { const out = []; for (const ch of w) if (c.id[ch] !== undefined) out.push(c.id[ch]); return out; };

// the model's best token and its value at every frame
export function top(lp, T, c) {
  const arg = new Int16Array(T), max = new Float64Array(T);
  for (let t = 0; t < T; t++) { let b = 0, bv = -Infinity; const o = t * c.V; for (let v = 0; v < c.V; v++) if (lp[o + v] > bv) { bv = lp[o + v]; b = v; } arg[t] = b; max[t] = bv; }
  return { arg, max };
}
// the model's own words over frames [from, to)
function read(arg, c, from, to) {
  const words = [], ends = []; let prev = -1, cur = '', last = from;
  const push = () => { if (cur) { words.push(cur); ends.push(last); } cur = ''; };
  for (let t = from; t < to; t++) { const k = arg[t]; if (k !== c.BLANK && k !== prev) { if (k === c.SPACE) push(); else { cur += c.sym[k]; last = t; } } prev = k; }
  push();
  return { words, ends };
}
export function greedy(lp, T, c) { return read(top(lp, T, c).arg, c, 0, T); }

// ---- the expected words lined up with the audio
// Viterbi over: the model's own reading (free), and the expected words in order, each written '▁' + its letters.
//  forced: all the words, one after another, somewhere in the audio (free start and end).
//  otherwise: any of the words, in order, each worth `reward`; so a word is written where it costs less than that.
//    Passing over expected words costs `skip` each (the first `lead` are free: the window starts behind the cursor).
//    Leaving the expected words in the middle of a word the model wrote costs what a word gap there would cost.
function chain(lp, T, c, seqs, { forced = false, reward = 0, skip = 1, lead = 2 } = {}) {
  const W = seqs.length, { arg, max } = top(lp, T, c), V = c.V, NEG = -1e30;
  // states: 0..W = the model's own reading, with j words passed; then two per token (on it, blank after it)
  const at = [], tok = [], word = []; let S = W + 1;
  seqs.forEach((s, w) => { at.push(S); for (const k of [c.SPACE, ...s]) { tok.push(k); word.push(w); S += 2; } });
  const base = W + 1, last = w => (w + 1 < W ? at[w + 1] : S) - 2;
  const gap = new Uint8Array(T + 1); gap[T] = 1; // the model's next letter from here on opens a new word (or there is none)
  for (let t = T - 1; t >= 0; t--) gap[t] = arg[t] === c.BLANK ? gap[t + 1] : arg[t] === c.SPACE ? 1 : 0;
  let P = new Float64Array(S).fill(NEG), N = new Float64Array(S);
  P[0] = 0;
  const back = new Int16Array(T * S).fill(-1);
  const fin = new Float64Array(W), finS = new Int16Array(W);
  for (let t = 0; t < T; t++) {
    const o = t * V, G = max[t], cb = lp[o + c.BLANK] - G, cs = lp[o + c.SPACE] - G, bk = t * S;
    N.fill(NEG);
    const to = (s, v, from) => { if (v > N[s]) { N[s] = v; back[bk + s] = from; } };
    for (let w = 0; w < W; w++) { const e = last(w), f = P[e] >= P[e + 1] ? e : e + 1; fin[w] = P[f]; finS[w] = f; }
    // the model's own reading
    for (let j = 0; j <= W; j++) if (P[j] > NEG) to(j, P[j], j);
    for (let w = 0; w < W; w++) if (fin[w] > NEG && (!forced || w === W - 1)) to(w + 1, fin[w] + (gap[t] ? 0 : cs) + (forced ? 0 : reward), finS[w]);
    // a word begins
    for (let w = 0; w < W; w++) {
      const s = at[w];
      if (forced) { if (w === 0) to(s, P[0] + cs, 0); else if (finS[w - 1] !== last(w - 1) || tok[(last(w - 1) - base) / 2] !== c.SPACE) to(s, fin[w - 1] + cs, finS[w - 1]); continue; }
      for (let j = 0; j <= w; j++) {
        const passed = j === 0 ? Math.max(0, w - lead) : w - j, pen = cs - skip * passed;
        if (P[j] > NEG) to(s, P[j] + pen, j);
        if (j > 0 && fin[j - 1] > NEG) to(s, fin[j - 1] + pen + reward, finS[j - 1]);
      }
    }
    // inside the words
    for (let i = 0; i < tok.length; i++) {
      const s = base + 2 * i, k = lp[o + tok[i]] - G;
      if (P[s] > NEG) { to(s, P[s] + k, s); to(s + 1, P[s] + cb, s); }
      if (P[s + 1] > NEG) to(s + 1, P[s + 1] + cb, s + 1);
      if (i > 0 && word[i - 1] === word[i]) { if (P[s - 1] > NEG) to(s, P[s - 1] + k, s - 1); if (tok[i - 1] !== tok[i] && P[s - 2] > NEG) to(s, P[s - 2] + k, s - 2); }
    }
    [P, N] = [N, P];
  }
  // the end: the model's own reading, or a word just completed
  let s = -1, v = NEG;
  if (!forced) for (let j = 0; j <= W; j++) if (P[j] > v) { v = P[j]; s = j; }
  if (forced && P[W] > v) { v = P[W]; s = W; }
  for (let w = forced ? W - 1 : 0; w < W; w++) for (const e of [last(w), last(w) + 1]) { const x = P[e] + (forced ? 0 : reward); if (P[e] > NEG / 2 && x > v) { v = x; s = e; } }
  const spans = [];
  if (s < 0 || v <= NEG / 2) return { arg, spans, ok: false };
  for (let t = T - 1; t >= 0; t--) {
    if (s >= base) {
      const i = (s - base) >> 1, w = word[i], k = (s - base) & 1 ? c.BLANK : tok[i];
      if (!spans.length || spans[0].w !== w) spans.unshift({ w, from: t, to: t + 1, excess: 0, at: -1 });
      const x = spans[0]; x.from = t; x.excess += max[t] - lp[t * V + k];
      if (k !== c.BLANK && x.at < 0) x.at = t; // its last letter
    }
    s = back[t * S + s];
  }
  return { arg, spans, ok: true };
}

// The words (as rasm), all of them and in this order, somewhere in the audio: where each is and how badly it fits.
// cost 1e9: they cannot be fitted in (too little audio).
export function align(lp, T, c, words, opts = {}) {
  const seqs = words.map(w => ids(c, w)), r = seqs.length && T ? chain(lp, T, c, seqs, { ...opts, forced: true }) : { ok: false };
  if (!r.ok) return { cost: 1e9, perWord: [] };
  const perWord = r.spans.map(x => ({ from: x.from, to: x.to, excess: x.excess, frames: x.to - x.from }));
  return { cost: perWord.reduce((a, x) => a + x.excess, 0), perWord };
}

// The reading with the expected words in hand. expected: [{rasm, text, pos}] in order, `text` being what to write
// (the engine's key). An expected word whose excess is at most th.accept is written as that word (src 'exp'); the
// rest is written as the model heard it (src 'heard', in the model's spelling). th: {accept, skip, lead} or a number.
export function hybrid(lp, T, c, expected, th) {
  const o = typeof th === 'number' ? { accept: th } : th, exp = expected.filter(e => e.rasm), out = [];
  const r = exp.length && o.accept > 0 && T ? chain(lp, T, c, exp.map(e => ids(c, e.rasm)), { ...o, reward: o.accept }) : { arg: top(lp, T, c).arg, spans: [] };
  let t = 0;
  const heard = to => { const g = read(r.arg, c, t, to); g.words.forEach((w, i) => out.push({ text: w, pos: -1, src: 'heard', excess: 0, end: g.ends[i] })); };
  for (const x of r.spans) {
    if (x.excess > o.accept) continue; // (kept only to pay for a neighbour: leave it to the model)
    heard(x.from);
    out.push({ text: exp[x.w].text, pos: exp[x.w].pos, src: 'exp', excess: x.excess, end: x.at });
    t = x.to;
  }
  heard(T);
  return { words: out };
}

// ---- as server/ctc-score.js, for this model (word gaps ignored, no optional letters)
const flat = (c, words) => { const L = [], of = [], ws = []; words.forEach((w, k) => { ws.push(L.length); for (const x of ids(c, w)) { L.push(x); of.push(k); } }); of.push(words.length); ws.push(L.length); return { L, of, ws }; };

// How much worse the audio fits when `words` must be said somewhere in it, in this order.
export function cost(lp, T, c, words) {
  const { L } = flat(c, words), n = L.length, NEG = -1e30; if (!n) return 0;
  let B = new Float64Array(n + 1).fill(NEG), K = B.slice(), nB = B.slice(), nK = B.slice(), out = NEG;
  B[0] = 0;
  const { max } = top(lp, T, c);
  for (let t = 0; t < T; t++) {
    const o = t * c.V, e = Math.max(lp[o + c.BLANK], lp[o + c.SPACE]) - max[t];
    nK.fill(NEG);
    out = Math.max(out, B[n], K[n]);
    for (let i = 0; i <= n; i++) {
      nB[i] = Math.max(B[i], K[i]) + (i ? e : 0);
      if (i) nK[i] = Math.max(K[i], B[i - 1], i > 1 && L[i - 2] !== L[i - 1] ? K[i - 1] : NEG) + lp[o + L[i - 1]] - max[t];
    }
    [B, nB] = [nB, B]; [K, nK] = [nK, K];
  }
  out = Math.max(out, B[n], K[n]);
  return out <= NEG / 2 ? 1e9 : Math.max(0, -out);
}

// Following: which of the words the reciter is on at the last frame. words[0..anchor-1] were already heard. `lead` =
// what a frame before the words costs (half the server's 1.5: these frames are 40 ms, the server's 80).
export function track(lp, T, c, words, anchor = 1, lead = 0.75) {
  const { L, of, ws } = flat(c, words), n = L.length, NEG = -1e30; if (!n || !T) return null;
  let B = new Float64Array(n + 1).fill(NEG), K = B.slice(), nB = B.slice(), nK = B.slice();
  let Be = new Int32Array(n + 1).fill(-1), Ke = Be.slice(), nBe = Be.slice(), nKe = Be.slice(), free = 0;
  const { max } = top(lp, T, c);
  for (let t = 0; t < T; t++) {
    const o = t * c.V, e = Math.max(lp[o + c.BLANK], lp[o + c.SPACE]) - max[t];
    for (let k = 0; k <= 2 && k < words.length; k++) { const v = free - 3 * k; if (v > B[ws[k]]) { B[ws[k]] = v; Be[ws[k]] = -1; } }
    nB.fill(NEG); nK.fill(NEG);
    for (let i = 0; i <= n; i++) {
      const fk = K[i] > B[i], v = fk ? K[i] : B[i];
      if (v > NEG) { nB[i] = v + e; nBe[i] = fk ? Ke[i] : Be[i]; }
      if (!i) continue;
      const p = lp[o + L[i - 1]] - max[t];
      if (K[i] > NEG) { nK[i] = K[i] + p; nKe[i] = Ke[i]; }
      const j = i - 1, jk = K[j] > B[j] && !(j > 0 && L[j - 1] === L[i - 1]), u = (jk ? K[j] : B[j]) + p;
      if (u > nK[i] && u > NEG / 2) { nK[i] = u; nKe[i] = j === ws[of[j]] ? t : jk ? Ke[j] : Be[j]; }
    }
    free -= lead;
    [B, nB] = [nB, B]; [K, nK] = [nK, K]; [Be, nBe] = [nBe, Be]; [Ke, nKe] = [nKe, Ke];
  }
  let bi = -1, bs = NEG, be = -1;
  for (let i = 1; i <= n; i++) { const fk = K[i] > B[i], v = fk ? K[i] : B[i]; if (v > bs) { bs = v; bi = i; be = fk ? Ke[i] : Be[i]; } }
  if (bi < 0 || bs <= NEG / 2) return null;
  const done = of[bi - 1] + (bi === ws[of[bi - 1] + 1] ? 1 : 0), w = Math.min(words.length - 1, done), begun = bi > ws[w];
  return { w, begun, at: begun && be >= 0 ? +(be * FRAME).toFixed(2) : null, done, excess: +Math.max(0, -bs).toFixed(2), frames: T };
}
