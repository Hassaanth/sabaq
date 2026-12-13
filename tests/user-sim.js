// Dev-only: a simulated person reciting into Sabaq (loaded by serve.js at /?fakemic=1&usersim=1).
// Real recitation (Mishary Alafasy, Quran.com) is cut at exact word boundaries and played into the app's real
// microphone path (tests/fake-mic.js), following a script of what the person says:
//   await __sim.run([ '67:1', {pause: 2000}, '67:2:1-4', '67:2', {s: 36, a: 83, w: [3, 4]}, '67:3:5' ])
//     '67:1'      the whole ayah          '67:2:1-4'  words 1-4 of 67:2       '67:3:5'  word 5 only
//     {pause: ms} silence (thinking, stuck, waiting for the qari)   {tap: true} tap the mic (stop / start)
//     {until: 'text', max: ms}  wait until the status line contains text (e.g. 'Your turn')
//       heard: true  ...or it already did while the last words were being said (a stop that came mid-phrase: the
//                    reciter heard it, finishes the phrase, and reacts at once instead of waiting in silence)
// It records what the app shows over time: status line, toasts, highlighted word, marks.
(function () {
  const timings = {};
  async function surah(s) {
    const key = s + '/' + (window.__simReciter || 7); if (timings[key]) return timings[key];
    const j = await fetch('https://api.qurancdn.com/api/qdc/audio/reciters/' + (window.__simReciter || 7) + '/audio_files?chapter=' + s + '&segments=true').then(r => r.json());
    const f = j.audio_files[0], ayahs = {}, spans = {};
    // by word number (a reciter may repeat words: Alafasy says 18:2 words 7-8 twice): first start, last end
    for (const v of f.verse_timings) {
      const words = [];
      for (const x of v.segments) { if (x.length < 3) continue; const i = x[0] - 1; if (!words[i]) words[i] = [x[1], x[2]]; else words[i][1] = Math.max(words[i][1], x[2]); }
      ayahs[+v.verse_key.split(':')[1]] = words;
      // (the ayah's own start and end: Quran.com's word timings have gaps for some reciters, e.g. Abdul Basit in 36:78,
      // 36:79 and 36:81 (seen 2026-12-01); a whole ayah, or a range from its first word or to its last, still plays exactly)
      spans[+v.verse_key.split(':')[1]] = [v.timestamp_from, v.timestamp_to];
    }
    return (timings[key] = { url: f.audio_url, ayahs, spans });
  }
  // where words w1..w2 of ayah a start and end in the recitation (ms), or an error naming the word without a timing
  function cut(t, s, a, w1, w2) {
    const segs = t.ayahs[a], n = window.QURAN[s - 1].a[a - 1][0].split(' ').length;
    const from = segs[w1 - 1] ? segs[w1 - 1][0] : w1 === 1 ? t.spans[a][0] : null;
    const to = segs[w2 - 1] ? segs[w2 - 1][1] : w2 === n ? t.spans[a][1] : null;
    if (from == null || to == null) throw new Error('no timing for ' + s + ':' + a + ' word ' + (from == null ? w1 : w2) + ' (reciter ' + (window.__simReciter || 7) + ')');
    return [from, to];
  }
  function parse(it) {
    if (typeof it !== 'string') return it;
    const [s, a, w] = it.split(':').map(String);
    if (!w) return { s: +s, a: +a };
    const [w1, w2] = w.split('-').map(Number);
    return { s: +s, a: +a, w: [w1, w2 || w1] };
  }
  const log = [];
  let rec = null, t0 = 0;
  function startRecording() {
    log.length = 0; t0 = performance.now();
    let last = '';
    rec = setInterval(() => {
      const st = document.getElementById('statusText').textContent.replace(/\s+/g, ' ').slice(0, 70);
      const toast = document.getElementById('toast'); const tt = toast.dataset.show === '1' ? toast.textContent.slice(0, 60) : '';
      const cur = document.querySelector('.w.cur');
      // (memorize mode: whether the stopped word's text can be seen)
      const sw = document.querySelector('#quran.memorize .w.stopw');
      const veil = sw ? (getComputedStyle(sw).color === 'rgba(0, 0, 0, 0)' ? '  {veiled}' : '  {shown}') : '';
      // (and a word only suspected, not recited yet: its text must not show either)
      const su = document.querySelector('#quran.memorize .w.s7');
      const sus = su && getComputedStyle(su).color !== 'rgba(0, 0, 0, 0)' ? '  {suspect shown}' : '';
      const line = st + (tt ? '  [' + tt + ']' : '') + (cur ? '  @' + cur.textContent : '') + veil + sus;
      if (line !== last) { last = line; log.push(((performance.now() - t0) / 1000).toFixed(1) + 's ' + line); }
    }, 100);
  }
  function note(text) { log.push(((performance.now() - t0) / 1000).toFixed(1) + 's >>> ' + text); }
  let lastEnd = null, sayFrom = 0;
  // what was said, and when (performance.now() of its first and last sample), for timing tests: __sim.said
  const said = [], marks0 = {};
  const toPerf = x => performance.now() + (x - window.__fakeCtx.currentTime) * 1000;
  //   {mute: true / false}  the phone pauses / gives back the microphone (tests/fake-mic.js)
  //   {mark: 'name'}        notes the time (performance.now()) in __sim.marks
  //   {net: 'stall'}        tells the test's network proxy (window.__net, tests/link-sess.cjs) to stall / drop / pass
  async function run(script, opts = {}) {
    if (!rec) startRecording();
    for (let raw of script) {
      const it = parse(raw);
      if (it.pause) { note('(silent ' + it.pause + ' ms)'); await __play([{ silence: it.pause }]); continue; }
      if (it.tap) { note('(taps the mic)'); window.__tapAt = performance.now(); document.getElementById('micBtn').click(); await new Promise(r => setTimeout(r, 300)); continue; }
      if (it.mute != null) { note(it.mute ? '(the phone pauses the microphone)' : '(the phone gives the microphone back)'); window.__micMute(it.mute); continue; }
      if (it.mark) { marks0[it.mark] = performance.now(); continue; }
      if (it.net) { note('(the network: ' + it.net + ')'); marks0['net-' + it.net] = performance.now(); await window.__net(it.net); continue; }
      if (it.until) {
        note('(waits for "' + it.until + '")');
        if (it.heard && log.slice(sayFrom).some(l => !/>>>/.test(l) && l.includes(it.until))) { note('(it came while the last words were said)'); continue; }
        const end = performance.now() + (it.max || 15000);
        while (performance.now() < end && !document.getElementById('statusText').textContent.includes(it.until)) await new Promise(r => setTimeout(r, 100));
        continue;
      }
      const t = await surah(it.s);
      const [w1, w2] = it.w || [1, window.QURAN[it.s - 1].a[it.a - 1][0].split(' ').length];
      const [from, to] = cut(t, it.s, it.a, w1, w2);
      note('says ' + it.s + ':' + it.a + (it.w ? ' words ' + w1 + '-' + w2 : '')); sayFrom = log.length;
      // a person who skips or swaps a word still finishes the word before it: a short natural gap at a jump
      const jump = lastEnd != null && Math.abs(from - lastEnd) > 40;
      await __play([...(jump ? [{ silence: 120 }] : []), { url: t.url, from, to, rate: it.rate || window.__simRate || 1 }]);
      const p = window.__played[window.__played.length - 1];
      said.push({ what: it.s + ':' + it.a + (it.w ? ':' + w1 + '-' + w2 : ''), at: toPerf(p.at), end: toPerf(p.end) });
      lastEnd = to;
    }
  }
  function marks() {
    const out = {};
    for (const w of document.querySelectorAll('.w')) {
      const m = /s(\d)/.exec(w.className), s = m ? +m[1] : 0;
      const k = w.classList.contains('fx') ? 'fixed' : ({ 2: 'check', 3: 'unclear', 4: 'wrong', 5: 'missed' })[s];
      if (k) (out[k] = out[k] || []).push(w.textContent);
    }
    return out;
  }
  function report() {
    clearInterval(rec); rec = null;
    // cues: every sound the app made (window.__sabaqCues), in seconds from the start; said: what was said, likewise
    const sec = x => +((x - t0) / 1000).toFixed(2);
    const cues = (window.__sabaqCues || []).filter(c => c.at >= t0).map(c => Object.assign({}, c, { t: sec(c.at), tEnd: c.end != null ? sec(c.end) : undefined }));
    return { tally: ['nOk', 'nCheck', 'nMiss'].map(id => document.getElementById(id).textContent).join('/'), marks: marks(), timeline: log.slice(),
      cues, said: said.map(x => ({ what: x.what, t: sec(x.at), tEnd: sec(x.end) })), help: document.querySelectorAll('.w.hlp').length };
  }
  // Highlight lag: recite ayahs straight through and measure, for every word, how long after it was said
  // (end of the word in the audio) the highlight moved past it. Timed on the audio clock.
  async function lag(s, a1, a2, rate = 1) {
    const t = await surah(s), ctx = window.__fakeCtx, passed = new Map(), arrived = new Map();
    // smoothness: how often the highlight jumps over words or goes back
    let prevCur = -1, jumps = 0, backs = 0, maxJump = 0;
    // (a long chapter (Al-Baqarah's file is 116 MB, too big to decode whole): only the part that is played is
    // fetched, with an HTTP range request; 40 kB a second covers any bitrate up to 320 kbps)
    if (s <= 9) { window.__simRange = window.__simRange || {}; window.__simRange[t.url] = Math.ceil((t.ayahs[a2][t.ayahs[a2].length - 1][1] / 1000 + 5) * 40000); }
    // (a DOM observer fires the moment the highlight moves; timers are throttled in a background tab)
    const seen = () => { const c = document.querySelector('.w.cur'); const p = c ? +c.dataset.p : -1;
      if (p >= 0 && prevCur >= 0 && p !== prevCur) { if (p - prevCur >= 2) jumps++; else if (p < prevCur) backs++; if (p > prevCur) maxJump = Math.max(maxJump, p - prevCur); }
      if (p >= 0) prevCur = p;
      for (let q = p; q >= 0 && !arrived.has(q); q--) arrived.set(q, ctx.currentTime);
      for (let q = p - 1; q >= 0 && !passed.has(q); q--) passed.set(q, ctx.currentTime); };
    const mo = new MutationObserver(seen); mo.observe(document.getElementById('quran'), { subtree: true, attributes: true, attributeFilter: ['class'] });
    const watch = Promise.resolve(); let on = true;
    const first = t.ayahs[a1][0][0], last = t.ayahs[a2][t.ayahs[a2].length - 1][1];
    window.__played = [];
    await __play([{ url: t.url, from: first, to: last, rate }, { silence: 6000 }]);
    on = false; await watch; mo.disconnect();
    const start = window.__played[0].at, base = M_pos(s, a1), lags = [], arr = [];
    let i = 0;
    for (let a = a1; a <= a2; a++) for (const [beg, end] of t.ayahs[a]) { const p = base + i++; const said = start + (end - first) / 1000 / rate; lags.push(passed.has(p) ? passed.get(p) - said : null);
      // (when the highlight reached the word, from when the reciter began it)
      arr.push(arrived.has(p) ? arrived.get(p) - (start + (beg - first) / 1000 / rate) : null); }
    const qq = (a, f) => { const ok = a.filter(x => x != null).sort((x, y) => x - y); return ok.length ? ok[Math.min(ok.length - 1, Math.floor(f * ok.length))].toFixed(2) + 's' : '-'; };
    const ok = lags.filter(x => x != null).sort((x, y) => x - y), q = f => ok.length ? ok[Math.min(ok.length - 1, Math.floor(f * ok.length))].toFixed(1) + 's' : '-';
    return { pace: (lags.length / ((last - first) / 1000 / rate)).toFixed(2) + ' words/s', words: lags.length, followed: ok.length, median: q(0.5), p90: q(0.9), max: q(0.999), lags: lags.map(x => x == null ? 'x' : x.toFixed(1)).join(' '),
      arriveMedian: qq(arr, 0.5), arriveP90: qq(arr, 0.9), arriveMax: qq(arr, 0.999), early: arr.filter(x => x != null && x < -0.15).length, jumps, backs, maxJump, arr: arr.map(x => x == null ? 'x' : x.toFixed(2)).join(' ') };
  }
  // position of a word in the whole Quran (first word of ayah a of surah s), from the page's own data
  function M_pos(s, a) { let p = 0; const Q = window.QURAN; for (let k = 0; k < s - 1; k++) for (const ay of Q[k].a) p += ay[0].split(' ').length; for (let k = 0; k < a - 1; k++) p += Q[s - 1].a[k][0].split(' ').length; return p; }
  window.__sim = { run, report, startRecording, surah, lag, said, marks: marks0 };
})();
