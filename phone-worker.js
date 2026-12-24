// Sabaq's recognition on the phone itself: the small Quran model (models/phone) in WebAssembly, in a module worker, read
// with the expected words in hand (phone/ctc-core.js; what it can and cannot do: tests/PHONE.md). Speaks the speech
// server's protocol (server/asr-server.js) as plain messages. Nothing leaves the device.
//
// In:  {type:'load', slow?, threads?}      slow: each reading takes that many times longer (tests)
//      {type:'chunk', seg, audio, live, whole, cap, win:{base}, full}     more audio of the phrase being recited
//      {type:'run', id, kind, seg, audio | len, whole, cap, win, windows, at}   kind: partial, final, verify, verifyc, score
//        audio: read this; without it, the first `len` samples of the phrase's chunks. at: [from, to], where in the
//        Quran the score windows are. raw: 1 (tests): the features and log-probabilities come back too.
// Out: progress {file, loaded, total}; ready; error {code: simd | missing | network | damaged | memory | load, message};
//      result with the server's fields, plus parts {features, model, decoding} in ms and placed [{pos, at}]: the
//      expected words found (position in the Quran, seconds from the phrase's start).
// `win.base` is where the expected words begin (two before the cursor); below 0 = no place known: plain reading.
// partial and final are read with the expected words, verify and verifyc without. The scores of `score` and `track` have
// no calibrated limits for this model yet (ready.calibrated is false and there is no `th`): don't judge by them.
const SR = 16000, WINDOW = 20, FRAME = 0.04;
const LIVE_WIN = 5 * SR, LIVE_FROM = 7 * SR; // (as the server: once a phrase passes 7 s, its last 5 s are read live)
const PAD = Math.round(0.6 * SR), NOISE = new Float32Array(PAD); // (as the server: faint noise after a live reading)
{ let x = 12345; for (let i = 0; i < PAD; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; NOISE[i] = (x / 4294967296 - 0.5) * 0.003; } }
const now = () => performance.now(), sleep = ms => new Promise(r => setTimeout(r, ms));
const fail = (code, message) => Object.assign(new Error(message), { code });

let ort, C, E, M, codec, spelling, sess = null, loading = null, accept = 6, slow = 1, memory = null;
let keyRasm = null; // an engine key -> its letters as the model writes them (the commonest spelling)

// ---- loading
const SIMD = Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11);

// A file of the model or the runtime: from the phone's own store, or the network (then stored). Its size is checked
// each time, its fingerprint after a download.
async function file(store, dir, spec, used) {
  const url = new URL(spec.file + '?v=' + spec.sha256.slice(0, 12), dir).href, name = spec.file.split('/').pop(); used.push(url);
  try { const hit = store && await store.match(url); if (hit) { const b = new Uint8Array(await hit.arrayBuffer()); if (b.length === spec.bytes) return { b, cached: true }; await store.delete(url); } } catch (e) { /* read it again */ }
  let r; try { r = await fetch(url, { cache: 'no-store' }); } catch (e) { throw fail('network', 'could not download ' + name); }
  if (!r.ok) throw fail('missing', name + ': HTTP ' + r.status);
  let b = new Uint8Array(spec.bytes), n = 0, told = 0;
  try {
    if (r.body && r.body.getReader) {
      for (const rd = r.body.getReader(); ;) {
        const { done, value } = await rd.read(); if (done) break;
        if (n + value.length > b.length) throw fail('damaged', name + ' is longer than it should be');
        b.set(value, n); n += value.length;
        if (now() - told > 100) { told = now(); postMessage({ type: 'progress', file: name, loaded: n, total: spec.bytes }); }
      }
    } else { b = new Uint8Array(await r.arrayBuffer()); n = b.length; }
  } catch (e) { throw e.code ? e : fail('network', 'the download of ' + name + ' stopped'); }
  if (n !== spec.bytes) throw fail('damaged', name + ': ' + n + ' bytes instead of ' + spec.bytes);
  if (self.crypto && crypto.subtle) { const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join(''); if (h !== spec.sha256) throw fail('damaged', name + ' arrived damaged'); }
  postMessage({ type: 'progress', file: name, loaded: n, total: spec.bytes });
  let stored = false; try { if (store) { await store.put(url, new Response(b)); stored = true; } } catch (e) { /* no room: it still works, and downloads again next time */ }
  return { b, cached: false, stored };
}
async function load(m) {
  slow = m.slow > 1 ? m.slow : 1;
  const t0 = now();
  if (typeof WebAssembly !== 'object' || !WebAssembly.validate(SIMD)) throw fail('simd', 'no WebAssembly SIMD');
  const dir = new URL('models/phone/', import.meta.url).href, murl = dir + 'manifest.json';
  let store = null; try { store = await caches.open('sabaq-phone'); } catch (e) { /* private mode: nothing is kept */ }
  let r = null; try { r = await fetch(murl, { cache: 'no-cache' }); } catch (e) { /* offline */ }
  if (r && r.ok) { try { if (store) await store.put(murl, r.clone()); } catch (e) { /* no room */ } } else { const kept = store && await store.match(murl); if (!kept) throw r ? fail('missing', 'manifest.json: HTTP ' + r.status) : fail('network', 'could not download manifest.json'); r = kept; }
  const man = await r.json(), used = [murl]; accept = man.accept;
  const text = async () => {
    self.window = self; // (quran-data.js is written for a page)
    try { await Promise.all([import('./engine.js'), import('./quran-data.js')]); } catch (e) { throw fail('missing', 'engine.js or quran-data.js did not load'); } finally { delete self.window; }
    E = self.SabaqEngine; M = new E.Mushaf(self.QURAN); delete self.QURAN;
  };
  const code = async () => { try { [ort, C] = await Promise.all([import(new URL(man.runtime.script, dir).href), import('./phone/ctc-core.js')]); } catch (e) { throw fail('missing', 'the runtime or ctc-core.js did not load'); } };
  const [model, wasm, tokens, sp] = await Promise.all([file(store, dir, man.model, used), file(store, dir, man.runtime, used), file(store, dir, man.tokens, used), file(store, dir, man.spelling, used), text(), code()]);
  const str = x => new TextDecoder().decode(x.b); codec = C.codec(str(tokens)); spelling = JSON.parse(str(sp));
  const n = new Map(); for (let p = 0; p < M.N; p++) { const w = C.rasm(M.disp[p]), k = M.keys[p]; let q = n.get(k); if (!q) n.set(k, q = new Map()); q.set(w, (q.get(w) || 0) + 1); }
  keyRasm = new Map([...n].map(([k, q]) => [k, [...q].sort((a, b) => b[1] - a[1])[0][0]]));
  const fetchMs = now() - t0, t1 = now();
  // several threads only where the page is cross-origin isolated (never on an iPhone)
  const threads = !self.crossOriginIsolated ? 1 : m.threads || Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 4) - 2));
  ort.env.wasm.numThreads = threads; ort.env.wasm.wasmBinary = wasm.b.buffer; ort.env.logLevel = 'error';
  // (the runtime's memory, noted as it is made: Safari has no other way to tell how much is used)
  const Mem = WebAssembly.Memory; WebAssembly.Memory = function (d) { const x = new Mem(d); if (d.initial) memory = x; return x; };
  try { sess = await ort.InferenceSession.create(model.b, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }); }
  catch (e) { throw fail(/memory|allocat|RangeError/i.test(String(e)) ? 'memory' : 'load', String((e && e.message) || e)); }
  finally { WebAssembly.Memory = Mem; ort.env.wasm.wasmBinary = undefined; }
  const createMs = now() - t1, t2 = now();
  // (the first readings compile and make room: two of the longest live window, then the two that are told)
  const hiss = s => { const a = new Float32Array(s * SR + PAD); for (let i = 0; i < a.length; i++) a[i] = NOISE[i % PAD]; return a; };
  const timed = async s => { const t = now(); await logp(hiss(s)); return Math.round((now() - t) * slow); };
  await timed(5); const warm5 = await timed(5), warm = await timed(1);
  for (const k of store ? await store.keys().catch(() => []) : []) if (!used.includes(k.url)) store.delete(k).catch(() => {}); // (an older model)
  const big = [model, wasm];
  postMessage({ type: 'ready', engine: 'phone', device: 'wasm', threads, isolated: !!self.crossOriginIsolated, lanes: 2, stream: 3, score: 1, track: 1, calibrated: false,
    models: { live: 'tiny-ctc', final: 'tiny-ctc', verify: 'tiny-ctc', score: 'tiny-ctc' }, warm, warm5,
    load: { cached: big.every(x => x.cached), stored: big.every(x => x.cached || x.stored), bytes: man.model.bytes + man.runtime.bytes, fetchMs: Math.round(fetchMs), createMs: Math.round(createMs), warmMs: Math.round(now() - t2), totalMs: Math.round(now() - t0), revision: man.revision, runtime: man.runtime.version }, wasmMB: mb() });
}
const mb = () => { try { return memory ? Math.round(memory.buffer.byteLength / 1048576) : null; } catch (e) { return null; } };

// ---- one reading
async function logp(x) {
  const t0 = now(), f = C.fbank(x), t1 = now();
  const r = await sess.run({ x: new ort.Tensor('float32', f.data, [1, f.T, 80]), x_lens: new ort.Tensor('int64', BigInt64Array.of(BigInt(f.T)), [1]) });
  return { lp: r.log_probs.data, T: Number(r.log_probs_len.data[0]), feat: f.data, features: t1 - t0, model: now() - t1 };
}
const keysOf = w => E.tokenize(spelling[w] ?? w);
function expected(from, to) { const out = []; for (let p = Math.max(0, from); p < Math.min(M.N, to); p++) out.push({ rasm: C.rasm(M.disp[p]), text: M.keys[p], pos: p }); return out; }
// where in the Quran the words this reading may hold begin and end
function range(job) {
  const s = job.s, w = job.win || win;
  if (job.win || !s || s.from == null) return w ? [w.base, w.base + WINDOW] : null;
  let from = s.from;
  // (only the end of a long phrase: from two before the first word the reading before this one had there)
  if (job.skip) { const p = s.placed.find(x => x.at >= job.skip); from = Math.max(from, p ? p.pos - 2 : s.to - WINDOW - 8); }
  return [from, s.to];
}
// the letters of a run of keys: as written in the Quran at that place, if told where, else the commonest spelling
function letters(keys, at) {
  if (at) for (let p = Math.max(0, at[0]); p + keys.length <= Math.min(M.N, at[1] + 1); p++) if (keys.every((k, i) => M.keys[p + i] === k)) return keys.map((_, i) => C.rasm(M.disp[p + i]));
  return keys.map(k => keyRasm.get(k) || C.rasm(k));
}
async function read(job) {
  const t0 = now(), pad = job.pad || 0, secs = (job.audio.length - pad) / SR;
  const out = { type: 'result', id: job.id, kind: job.kind, seg: job.seg, text: '', gap: null, whole: job.whole, len: job.len != null ? job.len : job.audio.length - pad, skip: job.skip || undefined, wait: Math.round(t0 - job.rx), cap: job.cap, secs };
  const give = [];
  try {
    const l = await logp(job.audio), { lp, T } = l, t1 = now();
    if (job.kind === 'score') out.costs = job.windows.map(w => +C.cost(lp, T, codec, letters(w, job.at)).toFixed(2));
    else {
      const rg = job.kind === 'partial' || job.kind === 'final' ? range(job) : null;
      const ws = rg ? C.hybrid(lp, T, codec, expected(...rg), { accept }).words : (g => g.words.map((text, i) => ({ text, pos: -1, src: 'heard', end: g.ends[i] })))(C.greedy(lp, T, codec));
      out.text = ws.flatMap(w => (w.src === 'exp' ? [w.text] : keysOf(w.text))).join(' ');
      if (ws.length) out.gap = Math.max(0, +(secs - ws[ws.length - 1].end * FRAME).toFixed(2));
      if (rg) {
        out.placed = ws.filter(w => w.pos >= 0).map(w => ({ pos: w.pos, at: +((job.skip || 0) + Math.min(secs, w.end * FRAME)).toFixed(2) })); // (a word may be written in the padding)
        if (job.s && out.placed.length) job.s.placed = out.placed;
      }
      // following: the last 2 s of the same reading against the words expected next
      const w = job.win || win;
      if (job.kind === 'partial' && w) {
        const to = Math.min(T, Math.round((secs + 0.3) / FRAME)), from = Math.max(0, to - Math.round(2.3 / FRAME));
        const tr = C.track(lp.subarray(from * codec.V, to * codec.V), to - from, codec, expected(w.base, w.base + WINDOW).map(x => x.rasm), 0);
        if (tr) out.track = { base: w.base, w: tr.w, begun: tr.begun, excess: tr.excess };
      }
    }
    const r1 = x => +x.toFixed(1);
    out.parts = { features: r1(l.features), model: r1(l.model), decoding: r1(now() - t1) };
    if (job.raw) { out.raw = { lp: lp.slice(0, T * codec.V), T, feat: l.feat }; give.push(out.raw.lp.buffer, out.raw.feat.buffer); }
  } catch (e) { out.error = String((e && e.message) || e); }
  if (slow > 1) await sleep((now() - t0) * (slow - 1)); // dev only
  out.ms = Math.round(now() - t0); out.wasmMB = mb();
  postMessage(out, give);
  return now() - t0;
}

// ---- what to read next: phrases' final readings first, then checks, then the phrase being recited
const segs = new Map(), queue = []; // seg -> {parts, len, rx, cap, from, to, placed}
let live = null, win = null, busy = false, nextLive = 0, timer = 0;
const cut = (s, from, n, pad) => {
  const a = new Float32Array(n + pad); let o = 0, skip = from;
  for (const p of s.parts) { if (o >= n) break; if (skip >= p.length) { skip -= p.length; continue; } const q = p.subarray(skip, skip + n - o); skip = 0; a.set(q, o); o += q.length; }
  if (pad) a.set(NOISE, n); return a;
};
function liveJob() {
  const L = live, s = L && segs.get(L.seg);
  if (!s || s.len < SR / 2 || !(s.len - L.done >= 1280 || (L.whole && !L.doneWhole && s.len > L.done))) return null;
  const wait = nextLive - now();
  if (wait > 1) { clearTimeout(timer); timer = setTimeout(pump, wait); return null; }
  if (now() - s.rx > 2000) { L.done = s.len; return null; } // (the phone was asleep: the sound is old)
  const from = s.len > LIVE_FROM && !L.full ? Math.max(0, s.len - LIVE_WIN) : 0;
  L.full = false; L.done = s.len; L.doneWhole = L.whole;
  return { kind: 'partial', seg: L.seg, s, whole: L.whole, pad: PAD, audio: cut(s, from, s.len - from, PAD), rx: s.rx, cap: s.cap, len: s.len, skip: from / SR };
}
const RANK = { final: 0, score: 1, verify: 2, verifyc: 2, partial: 3 };
function pump() {
  if (!sess || busy) return;
  let i = -1; queue.forEach((j, k) => { if (i < 0 || RANK[j.kind] < RANK[queue[i].kind]) i = k; });
  const job = i >= 0 ? queue.splice(i, 1)[0] : liveJob();
  if (!job) return;
  busy = true;
  const began = now();
  // (a live reading begins at most every 120 ms, and leaves the worker free a third of the time)
  read(job).then(cost => { if (job.kind === 'partial') nextLive = began + Math.max(120, 1.5 * cost); busy = false; setTimeout(pump); });
}
const refuse = (m, error) => postMessage({ type: 'result', id: m.id, kind: m.kind, seg: m.seg, text: '', error });
function onChunk(m) {
  let s = segs.get(m.seg);
  if (!s) { s = { parts: [], len: 0, from: win ? win.base : null, to: win ? win.base + WINDOW : null, placed: [] }; segs.set(m.seg, s); while (segs.size > 8) segs.delete(segs.keys().next().value); }
  if (s.len > SR * 40) return;
  // (the expected words of a phrase: from where it began, or further back if the reciter went back, to 20 past the cursor)
  if (m.win && Number.isInteger(m.win.base)) {
    win = m.win.base >= 0 ? { base: m.win.base } : null;
    if (win) { s.from = s.len && s.from != null ? Math.min(s.from, win.base) : win.base; s.to = win.base + WINDOW; } else s.from = s.to = null;
  }
  s.parts.push(m.audio); s.len += m.audio.length; s.rx = now(); s.cap = m.cap;
  if (!m.live) return;
  if (!live || live.seg !== m.seg) { if (live && m.seg < live.seg) return; live = { seg: m.seg, done: 0, whole: false, doneWhole: false, full: false }; }
  live.whole = !!m.whole; if (m.full) live.full = true;
}
function onRun(m) {
  if (!(m.kind in RANK)) return refuse(m, 'unknown kind');
  if (m.kind === 'final' && live && live.seg <= m.seg) live = null;
  if (m.kind === 'score' && !(Array.isArray(m.windows) && m.windows.length && m.windows.length <= 8 && m.windows.every(w => Array.isArray(w) && w.length && w.length <= 8 && w.every(x => typeof x === 'string' && x.length <= 40)))) return refuse(m, 'no word check');
  const s = segs.get(m.seg), pad = m.kind === 'partial' ? PAD : 0;
  if (!m.audio && !s) return refuse(m, 'no audio');
  const src = m.audio ? { parts: [m.audio], len: m.audio.length } : s, n = Math.min(m.len || src.len, src.len);
  if (m.kind === 'partial') { const i = queue.findIndex(j => j.kind === 'partial'); if (i >= 0) postMessage({ type: 'result', id: queue[i].id, kind: 'partial', seg: queue.splice(i, 1)[0].seg, dropped: true }); }
  else if (queue.length >= 8) return refuse(m, 'busy');
  queue.push({ id: m.id, kind: m.kind, seg: m.seg, s, whole: m.whole, pad, audio: cut(src, 0, n, pad), rx: now(), cap: m.cap, windows: m.windows, at: m.at, win: m.win && m.win.base >= 0 ? m.win : null, raw: m.raw });
}
self.onmessage = e => {
  const m = e.data;
  if (m.type === 'load') {
    if (!loading) loading = load(m).then(pump, err => { loading = null; sess = null; postMessage({ type: 'error', code: err.code || 'load', message: String((err && err.message) || err) }); });
    return;
  }
  if (m.type === 'chunk') onChunk(m); else if (m.type === 'run') { if (!loading && !sess) return refuse(m, 'model not loaded'); onRun(m); }
  pump();
};
