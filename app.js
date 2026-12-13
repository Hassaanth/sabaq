/* Sabaq app: UI, speech input, rendering. The tracking logic lives in engine.js. */
(() => {
  'use strict';
  const E = window.SabaqEngine;
  const M = new E.Mushaf(window.QURAN);
  const { PENDING, CORRECT, CLOSE, UNCLEAR, WRONG, MISSED } = E;
  const TENTATIVE = 6;
  const SUSPECT = 7; // a live reading suggests a mistake here; the double-check has not decided yet (never a stop by itself)

  // Timing marks for each live reading (?debug=1 shows them on screen; tests read window.__sabaqDiag):
  //  e2e   newest audio of the reading reached the page -> its words came back from the server
  //  wait  server: audio arrived -> model started on it;  ms  the model's own time
  //  net   e2e - wait - ms: the network both ways plus the phone's own queueing
  //  align words came back -> Quran position updated;  paint  words came back -> highlight drawn
  const Diag = { on: /[?&]debug=1/.test(location.search), rows: [], pending: null,
    add(r) { this.rows.push(r); if (this.rows.length > 300) this.rows.shift(); },
    med(k) { const a = this.rows.map(r => r[k]).filter(v => v != null).sort((x, y) => x - y); return a.length ? Math.round(a[a.length >> 1]) : null; },
    p90(k) { const a = this.rows.map(r => r[k]).filter(v => v != null).sort((x, y) => x - y); return a.length ? Math.round(a[Math.min(a.length - 1, Math.floor(a.length * 0.9))]) : null; },
    summary() { const o = { n: this.rows.length }; for (const k of ['e2e', 'wait', 'ms', 'net', 'align', 'paint']) o[k] = this.med(k) + '/' + this.p90(k); return o; } };
  window.__sabaqDiag = Diag;

  // Words whose last judgement came from the demo or typed words (Input.sim): never the reciter's own (see Lesson).
  // A mistake the reciter makes there later is theirs again; their own correct recitation leaves the word as it was.
  const simDone = new Set();
  function judged(p, st) {
    if (Input.sim) simDone.add(p);
    else if (st === WRONG || st === MISSED || st === CLOSE) simDone.delete(p);
  }
  let T = new E.Tracker(M); // committed state
  T.onMark = judged;
  let P = null;             // live preview (committed + words still being recognised)

  const $ = id => document.getElementById(id);
  const main = $('main'), quranEl = $('quran');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const AR = '٠١٢٣٤٥٦٧٨٩';
  const toAr = n => String(n).replace(/\d/g, d => AR[d]);

  const store = {
    get(k, d) { try { const v = localStorage.getItem('sabaq.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('sabaq.' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
  };
  // "I said it right", remembered on this phone ('sabaq.overruled'): [word position, what was heard there (normalised,
  // no spaces)], newest last, at most 500. The tracker lets the same word heard the same way again through as "not
  // clearly heard", shown amber, never a stop (engine.js _recall). Only that exact pair: any other mistake at the
  // word still stops. 'Forget my corrections' (in the settings) clears them all; a word's own dialog, that word's.
  const Overrules = {
    list: (() => { const v = store.get('overruled', []); return Array.isArray(v) ? v.filter(x => Array.isArray(x) && Number.isInteger(x[0]) && typeof x[1] === 'string' && x[1]).slice(-500) : []; })(),
    map: new Map(),
    build() { this.map.clear(); for (const [p, h] of this.list) { if (!this.map.has(p)) this.map.set(p, new Set()); this.map.get(p).add(h); } },
    add(p, heard) {
      const h = String(heard || '').replace(/ /g, ''); if (!h) return;
      this.list = this.list.filter(x => !(x[0] === p && x[1] === h)); this.list.push([p, h]);
      if (this.list.length > 500) this.list = this.list.slice(-500);
      this.save();
    },
    forget(p) { this.list = p == null ? [] : this.list.filter(x => x[0] !== p); this.save(); },
    has(p) { return this.map.has(p); },
    save() { store.set('overruled', this.list); this.build(); },
  };
  Overrules.build();
  T.trust = Overrules.map;
  // A new tracker (Start over, the demos): always with the corrections the reciter taught Sabaq ("I said it right")
  function newTracker(strict) { const t = new E.Tracker(M); t.strict = strict; t.trust = Overrules.map; t.onMark = judged; return t; }

  // Weak spots, remembered on this phone ('sabaq.history'): { word position: [times it needed work, the day of its
  // last mistake (ms), clean recitations since] }, at most 2,000 words, the most recent kept. Written only when a
  // session ends (Finish, Start over, leaving the page), never while reciting. Words the reciter said were right and
  // words not clearly heard never enter it. Spaced review (Cepeda et al. 2008): a word is due 1, 3, 7 and 21 days
  // after its last mistake, moving on with each clean recitation once it is due; after 4 it is learned and dropped.
  const DAY = 864e5, DUE_DAYS = [1, 3, 7, 21];
  const History = {
    map: (() => {
      const v = store.get('history', null), m = new Map();
      if (v && typeof v === 'object') for (const k of Object.keys(v)) { const p = +k, e = v[k]; if (Number.isInteger(p) && p >= 0 && p < M.N && Array.isArray(e) && e.length === 3 && e.every(Number.isFinite)) m.set(p, e); }
      return m;
    })(),
    dueAt(e) { return e[1] + DUE_DAYS[Math.min(e[2], 3)] * DAY; },
    isDue(p, now = Date.now()) { const e = this.map.get(p); return !!e && now >= this.dueAt(e); },
    save() {
      let a = [...this.map];
      if (a.length > 2000) { a.sort((x, y) => y[1][1] - x[1][1]); a = a.slice(0, 2000); this.map = new Map(a); }
      const o = {}; for (const [p, e] of a) o[p] = e;
      store.set('history', o);
    },
  };
  const weakDots = () => store.get('weakDots', true) !== false;

  // ---------------------------------------------------------------- rendering
  let shown = -1, spans = [], lastVis = null, curSpan = null, lastCursor = -2;

  // One soft highlight that glides from word to word (instead of a box blinking on each word in turn)
  const glide = document.createElement('span');
  glide.className = 'glide'; glide.setAttribute('aria-hidden', 'true');
  // The word being said fills in (right to left, as it is read) at the reciter's own pace, like karaoke captions,
  // so the page moves with the voice between the moments a word is confirmed. It never fills completely and never
  // moves on by itself: the next word is highlighted only once it is heard. It waits while the reciter is silent
  // or holds a long madd. Pace: seconds per letter, learnt from each step from one word to the next.
  const fill = document.createElement('span');
  fill.className = 'fill'; glide.append(fill);
  const pace = { perLetter: 0.12, p: -1, at: 0, dur: 0, startedAt: 0, frozen: false, w: 0 };
  const FILL_TO = 0.85;
  // (the fill is drawn by the compositor alone: transform: scaleX() from the right edge, never an animated width,
  // so it costs no layout or paint while it runs (web.dev: only transform and opacity skip both))
  const setFill = (f, secs) => {
    fill.style.transition = secs ? 'transform ' + Math.max(0.05, secs).toFixed(2) + 's cubic-bezier(.3,.6,.5,1)' : 'none';
    fill.style.transform = 'scaleX(' + f.toFixed(3) + ')';
  };
  // how far the fill has come right now (the running transition's value: no layout)
  const fillNow = () => { const m = /matrix\(([-\d.e]+)/.exec(getComputedStyle(fill).transform); return m ? +m[1] : 0; };
  function startFill(sp) {
    setFill(0); pace.frozen = false; pace.w = 0;
    if (!sp) { pace.p = -1; return; }
    const p = +sp.dataset.p, now = performance.now();
    if (pace.p >= 0 && p === pace.p + 1) {
      const dt = (now - pace.at) / 1000, L = Math.max(2, M.keys[pace.p].length);
      if (dt > 0.12 && dt < 3) pace.perLetter = Math.min(0.3, Math.max(0.035, 0.7 * pace.perLetter + 0.3 * dt / L));
    }
    pace.p = p; pace.at = now;
    pace.dur = Math.max(0.25, Math.max(2, M.keys[p].length) * pace.perLetter);
    runFill(0, pace.dur);
  }
  function runFill(from, secs) {
    setFill(from);
    // (the start value is committed before the transition is set: a style read, not a layout)
    void getComputedStyle(fill).transform;
    setFill(FILL_TO, secs);
    pace.startedAt = performance.now(); pace.from = from;
  }
  // silence (the reciter stopped, or is thinking): the fill waits where it is, and goes on when the voice does.
  // The timer runs only while Sabaq's microphone is on (fillTimer, from ModelMic.start and stop).
  let fillTick = 0;
  window.__fillTicks = 0;   // (for the tests: no ticks with the microphone off)
  function fillTimer(on) {
    if (on && !fillTick) fillTick = setInterval(fillWatch, 80);
    else if (!on && fillTick) { clearInterval(fillTick); fillTick = 0; }
  }
  function fillWatch() {
    window.__fillTicks++;
    if (!ModelMic.on) { fillTimer(false); return; }
    if (pace.p < 0 || Input.kind !== 'model') return;
    const quiet = !ModelMic.inSpeech || ModelMic.silence >= 200;
    if (quiet && !pace.frozen) {
      pace.w = Math.min(FILL_TO, fillNow());
      setFill(pace.w); pace.frozen = true;
    } else if (!quiet && pace.frozen) {
      pace.frozen = false;
      runFill(pace.w, pace.dur * (FILL_TO - pace.w) / FILL_TO);
    }
  }
  let glideAt = null, glideSpan = null;
  function moveGlide(sp) {
    if (sp !== glideSpan) startFill(sp);
    glideSpan = sp;
    if (!sp) { glide.style.opacity = '0'; glideAt = null; return; }
    const r = sp.getBoundingClientRect(), q = quranEl.getBoundingClientRect();
    const x = r.left - q.left, y = r.top - q.top, w = r.width, h = r.height;
    const jump = !glideAt || Math.abs(glideAt.y - y) > 4;   // a new line: appear there, don't slide across
    // (a new line: it fades in there, a soft change of line instead of a hard cut)
    if (jump) { glide.style.transition = 'none'; glide.style.opacity = glideAt ? '.25' : '0'; }
    glide.style.transform = 'translate(' + x + 'px,' + y + 'px)';
    glide.style.width = w + 'px'; glide.style.height = h + 'px';
    if (jump) { void glide.offsetWidth; glide.style.transition = ''; }
    glide.style.opacity = '1';
    glideAt = { y, x, w, h };
  }
  // The word moved under the highlight without the cursor moving: the Quran font arrived late (it is wider than
  // the fallback), a section above it was drawn for the first time (sections use content-visibility, so their
  // height is a guess until then), or the screen turned. The box is measured again and set there at once.
  let remeasureQueued = false;
  function remeasure() {
    if (remeasureQueued) return;
    remeasureQueued = true;
    requestAnimationFrame(() => {
      remeasureQueued = false;
      const sp = glideSpan; if (!sp || !sp.isConnected || !glideAt) return;
      const r = sp.getBoundingClientRect(), q = quranEl.getBoundingClientRect();
      const x = r.left - q.left, y = r.top - q.top;
      if (Math.abs(x - glideAt.x) < 0.5 && Math.abs(y - glideAt.y) < 0.5 && Math.abs(r.width - glideAt.w) < 0.5 && Math.abs(r.height - glideAt.h) < 0.5) return;
      glide.style.transition = 'none';
      glide.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      glide.style.width = r.width + 'px'; glide.style.height = r.height + 'px';
      void glide.offsetWidth; glide.style.transition = '';
      glideAt = { y, x, w: r.width, h: r.height };
      if (curSpan && Date.now() - userScrolledAt >= 3500) followCursor(true);
    });
  }
  if (document.fonts) {
    document.fonts.addEventListener('loadingdone', remeasure);
    document.fonts.ready.then(remeasure);
  }
  const sizeWatch = window.ResizeObserver ? new ResizeObserver(remeasure) : null;
  window.addEventListener('resize', () => { glideAt = null; glideSpan = null; render(false); });

  // Live recognisers revise their guesses as you speak and briefly drop a word they had. Progress already
  // shown is held for a moment, so words don't flick back to grey and the highlight doesn't step back,
  // unless you really went back (a restart) or a word was judged.
  const hold = { c: -1, tc: -1, until: 0 };
  // The tracker holds the newest word back until it hears the next one (to rule out a misheard word). For the
  // display only, a held word that clearly is the next word of the text counts as reached: the highlight then
  // keeps pace with the voice instead of trailing a word behind. Mistakes are still judged as before.
  function heldAhead(view) {
    if (view.c < 0 || T.stopped >= 0) return 0;
    let k = 0;
    while (view.qi + k < view.q.length && view.c + k < M.N && M.matchPair(view.q, view.qi + k, view.c + k).s >= 0.84) k++;
    return k;
  }
  // How fast the reciter is going: words the highlight moved on in the last 4 s
  const steps = [], stepAt = { c: -1 };
  function wordsPerSec() { const now = performance.now(); while (steps.length && now - steps[0] > 4000) steps.shift(); return steps.length / 4; }
  window.__sabaqPace = wordsPerSec;
  // Reciting fast (hadr), waiting for the next word to be heard starting puts the highlight a word behind the voice.
  // There, the word being said is passed as soon as the live reading has it in full (all its letters, as the text
  // has it), before the next word starts. At a slower pace a long madd can still be going on after the model has
  // named the word, so the highlight waits for the next word as before. (Display only: nothing is judged from it.)
  // word check (see judgeNow): the correct words fit within SCORE_FIT of the model's own reading: no mistake;
  // they miss by SCORE_SLIP or more: a mistake
  const SCORE_FIT = 4, SCORE_SLIP = 12;
  // (?early=0: no early word check on a phrase still being recited (see ModelMic.live), for comparisons)
  const EARLY = !/[?&]early=0/.test(location.search);
  // frame-by-frame following: trusted while the expected words fit the phrase's audio within this
  const TRACK_EXCESS = 20;
  const FAST_WPS = 1.3;
  function tailDone(c) {
    const t = ModelMic.tailNow;
    if (!t || c < 0 || c >= M.N || T.stopped >= 0 || Input.kind !== 'model' || !ModelMic.inSpeech || t.seg !== ModelMic.seg || performance.now() - t.at > 700) return false;
    // (at a slower pace, only once two live readings in a row have the word in full: not on its first sound)
    if (wordsPerSec() < FAST_WPS && !(t.n >= 2)) return false;
    // (and not on a word ending in a long vowel (madd) or marked with a madd sign: a madd is held after the model has
    // already written the whole word; at a fast pace madds are short)
    if (wordsPerSec() < FAST_WPS && (/[اويه]/.test(M.keys[c].slice(-2).replace(/ه$/, "")) || /[اوي]/.test(M.keys[c].slice(-2)) || /ٓ/.test(M.disp[c]))) return false;
    if (c + 1 >= M.N || M.ayahStart[c + 1]) return false; // (an ayah's last word is held long at any pace)
    const k = M.keys[c];
    return t.w === k || (t.w.length >= k.length && E.sim(t.w, k) >= 0.9);
  }
  // Keeping pace with the voice (as the best read-along apps do): the readings' highlight reaches a word ~0.35 s
  // after the reciter starts it (the model must hear the word first, then the audio travels and is read). When the
  // word on the highlight should be over at the reciter's own pace, and they are still reciting, the highlight goes
  // on to the next word without waiting for the reading: at most one word ahead of the readings, never during a
  // pause (the time counted is voiced time only), never past an ayah's end (held long), never while stopped. The
  // readings then confirm it. Pace: seconds per beat (a letter; a madd sign counts 3, a small alif 2), learnt from
  // how long the readings' highlight stays on each word (both ends lag the voice alike). Display only.
  const beats = p => { const d = M.disp[p] || ''; return Math.max(2, M.keys[p].length + 2 * (d.match(/ٓ/g) || []).length + (d.match(/ٰ/g) || []).length); };
  const ahead = { rc: -1, voiced: 0, last: 0, perBeat: 0.13, n: 0, pred: -1, timer: 0, paused: false };
  window.__sabaqPerBeat = () => +ahead.perBeat.toFixed(3);
  const PACE_LAG = 200; // ms: part of how far behind the voice the readings' highlight is (measured median ~0.37 s)
  // A word whose sound is held by the rules of tajweed, for a length no pace can tell: a long vowel at its end or a
  // madd sign (madd), tanween or the small iqlab/ikhfa marks, or a doubled ن or م (ghunnah). The highlight never runs
  // ahead past one of these: it waits for the reading there.
  const HELD = /[ًٓ-ٍۭۢ]|[نم]ّ|[اىوي][ٰۦۥ]?$/;
  const heldWord = p => { const d = (M.disp[p] || '').replace(/[َ-ِْ۟۠]/g, ''); return HELD.test(d) || /[اوي]$/.test(M.keys[p]); };
  // (off unless ?pace=1: measured, it cut Alafasy's delay a little but lit a slow reciter's words early too often)
  const PACE_OFF = !/[?&]pace=1/.test(location.search);
  const PACE_SLOW = +(new URLSearchParams(location.search).get("paceslow") || 0.25); // s per beat: slower than this, no running ahead
  function keepPace(c, free) {
    const now = performance.now(), dt = ahead.last ? Math.min(200, now - ahead.last) : 0; ahead.last = now;
    const voicing = Input.kind === 'model' && ModelMic.on && ModelMic.inSpeech && ModelMic.silence < 150;
    if (c !== ahead.rc) {
      // (a step of one word the readings made, with no pause in it: a measure of the pace)
      if (ahead.rc >= 0 && c === ahead.rc + 1 && !ahead.paused && ahead.voiced > 120 && ahead.voiced < 3000) {
        // (the median of the last 8 words, a held word (2.5 times the pace or more) left out)
        const s = ahead.voiced / 1000 / beats(ahead.rc);
        if (ahead.n < 3 || s < ahead.perBeat * 2.5) {
          (ahead.samples = ahead.samples || []).push(s); if (ahead.samples.length > 8) ahead.samples.shift();
          const o = ahead.samples.slice().sort((x, y) => x - y); ahead.perBeat = o[o.length >> 1]; ahead.n++;
        }
      }
      ahead.rc = c; ahead.voiced = 0; ahead.paused = false; ahead.pred = -1;
    } else if (voicing) ahead.voiced += dt;
    if (!voicing) ahead.paused = true;
    if (ahead.pred === c + 1) return c + 1; // (once ahead, it stays ahead until the readings catch up: never back)
    if (PACE_OFF || !free || ahead.n < 5 || T.stopped >= 0 || c < 0 || c + 1 >= M.N || M.ayahStart[c + 1] || ModelMic.suspectAt >= 0) return c;
    // (and not at a slow, measured pace: there a word lasts long next to the readings' delay, and a word lit a second
    // early (measured on Husary) jars more than a highlight a little behind)
    if (heldWord(c) || ahead.perBeat > PACE_SLOW) return c;
    const due = Math.max(150, ahead.perBeat * beats(c) * 1000 * 1.2 - PACE_LAG);
    if (voicing && ahead.voiced >= due) { ahead.pred = c + 1; return c + 1; }
    // (look again when it would be due)
    if (voicing && !ahead.timer) ahead.timer = setTimeout(() => { ahead.timer = 0; render(false); }, Math.max(30, due - ahead.voiced + 10));
    return c;
  }
  function shownCursor(view) {
    let c = view.c + heldAhead(view);
    const passed = tailDone(c);
    if (passed) c++;
    c = keepPace(c, !passed);
    // Frame-by-frame following (the server lines the audio up with the words expected next, as read-along apps and
    // voice teleprompters do): the reciter has begun the next word before the reading has it in full. The highlight
    // goes there at once, at most 2 words ahead of what the readings show, never while stopped or when the words
    // stopped fitting the audio. Display only: mistakes are judged from the readings as before.
    const tk = ModelMic.track;
    if (tk && T.strict !== null && T.stopped < 0 && view.c >= 0 && tk.seg === ModelMic.seg && ModelMic.inSpeech && performance.now() - tk.at < 1500 && tk.excess <= TRACK_EXCESS) {
      const tc = tk.base + (tk.begun ? tk.w : Math.max(0, tk.w - 1));
      if (tc > c && tc <= c + 2 && tc < M.N) c = tc;
    }
    const now = performance.now();
    if (c < hold.c && now < hold.until && T.c >= hold.tc && T.c <= hold.c && T.stopped < 0 && view.c >= 0) c = hold.c;
    else if (c !== hold.c) hold.until = now + 1200;
    hold.c = c; hold.tc = T.c;
    if (stepAt.c >= 0 && c > stepAt.c && c - stepAt.c <= 3) for (let i = stepAt.c; i < c; i++) steps.push(now);
    stepAt.c = c;
    return c;
  }

  function buildSurah(si) {
    const su = M.surahs[si];
    shown = si;
    $('surahAr').textContent = 'سُورَةُ ' + su.ar;
    $('surahMeta').textContent = `Surah ${su.n} · ${su.tr} · ${su.ayahs} ayahs`;
    $('surahLabel').textContent = su.en;
    $('bism').hidden = su.n === 1 || su.n === 9;
    quranEl.classList.toggle('big', su.end - su.start < 120);
    const frag = document.createDocumentFragment();
    spans = new Array(su.end - su.start);
    const dots = weakDots();
    const one = su.end - su.start <= 160;          // a short surah stays one flowing block
    let sec = null, inSec = 0;
    const newSec = () => { sec = document.createElement('div'); sec.className = 'sec'; frag.append(sec); inSec = 0; };
    newSec();
    for (let p = su.start; p < su.end; p++) {
      const sp = document.createElement('span');
      sp.className = 'w s0';
      sp.dataset.p = p;
      sp.textContent = M.disp[p];
      if (dots && History.map.has(p)) sp.dataset.weak = '';   // a weak spot from earlier sessions: a faint dot
      spans[p - su.start] = sp;
      sec.append(sp, ' '); inSec++;
      if (p + 1 === su.end || M.ayahStart[p + 1]) {
        const a = document.createElement('span');
        a.className = 'aya';
        a.textContent = '۝' + toAr(M.aOf[p]);
        a.setAttribute('aria-label', 'ayah ' + M.aOf[p]);
        sec.append(a, ' ');
        if (!one && inSec >= 70 && p + 1 < su.end) newSec();   // sections of whole ayahs, ~70+ words each
      }
    }
    glide.style.opacity = '0'; glideSpan = null;
    quranEl.replaceChildren(glide, frag);
    if (sizeWatch) { sizeWatch.disconnect(); for (const s of quranEl.children) if (s !== glide) sizeWatch.observe(s); }
    lastVis = new Int16Array(su.end - su.start).fill(-1); drawAll = true; band = [-1, -1];
    progBits = new Uint8Array(su.end - su.start); progN = -1;
    hold.c = -1;
    curSpan = null; lastCursor = -2;
    main.scrollTop = 0;
    store.set('surah', su.n);
    Qari.preload(su.n);
  }

  function visual(view, p, hc) {
    const s = view.state[p];
    let v;
    if (p === ModelMic.suspectAt && T.state[p] === PENDING && T.stopped !== p) v = SUSPECT;
    else if (s === PENDING && T.state[p] === PENDING && p < hc && p >= view.c) v = TENTATIVE; // held progress
    else if (view === T) v = s;
    else if (T.state[p] !== PENDING) v = T.state[p];
    else v = s === PENDING ? PENDING : TENTATIVE; // preview words are not settled: show progress, never a mistake
    // (tens: 1 fixed, 2 stopped here now, 4 needed the qari: a mistake that stays marked, 8 heard as when the reciter
    // said it was right before: amber)
    if ((v === CORRECT || v === TENTATIVE) && T.fixed.has(p)) v = CORRECT + 10;
    else if (T.flagged.has(p) && p !== T.stopped && (v === UNCLEAR || v === PENDING || v === TENTATIVE)) v = UNCLEAR + 40;
    else if (v === UNCLEAR && T.recalled.has(p)) v = UNCLEAR + 80;
    else if (v === CORRECT && T.prompted.has(p)) v = CORRECT + 40;
    if (p === T.stopped) v += 20;
    // (16: memorize mode, the stopped word stays veiled for the try, until the qari says it; 32, 64: stuck before this
    // word, its place pulses, then the hint)
    if (p === T.stopped && !Qari.unveiled.has(p) && quranEl.classList.contains('memorize')) v += 160;
    if (Stuck.step && p === Stuck.c && T.stopped < 0) v += Stuck.step >= 2 ? 640 : 320;
    // (128: the ayah being recited, a faint band)
    if (p >= band[0] && p < band[1]) v += 1280;
    return v;
  }
  function classFor(v) {
    const f = (v / 10) | 0;
    return 'w s' + (v % 10) + (f & 2 ? ' stopw' : f & 1 ? ' fx' : '') + (f & 4 ? ' hlp' : '') + (f & 8 ? ' rc' : '') + (f & 16 ? ' veil' : '') + (f & 32 ? ' cue' : '') + (f & 64 ? ' cue hint' : '') + (f & 128 ? ' ca' : '');
  }

  function anchorOf(view) {
    let c = view.c;
    if (c < 0) return -1;
    if (c >= M.N || (shown >= 0 && c === M.surahs[shown].end && view.state[c] === PENDING)) c--;
    return c;
  }

  // Updates arrive many times a second (live readings, previews, timers): they are drawn once per frame.
  let renderQueued = false, renderFollow = false;
  function render(follow = true) {
    renderFollow = renderFollow || follow;
    if (renderQueued) return;
    renderQueued = true;
    const go = () => { if (!renderQueued) return; renderQueued = false; const f = renderFollow; renderFollow = false; renderNow(f); };
    requestAnimationFrame(go);
    setTimeout(go, 120); // (a background tab gets no animation frames)
  }
  // Only the words that changed are drawn (a long surah has 6,000 words; a full pass took 120 ms on a slow phone):
  // the words the tracker touched (T.takeTouched), the words the preview touched (and, when the preview goes, the
  // words it had drawn), and the few that depend on more than a word's state: the suspect, the stopped word, the
  // stuck word, the held words before the cursor and the ayah band, before and after. Everything is drawn after
  // buildSurah, a reset or a change of mode (drawAll). ?check=1 compares the page with a full draw after every
  // frame and throws on a difference.
  const CHECK = /[?&]check=1\b/.test(location.search);
  window.__renderMs = []; window.__buildMs = [];   // (how long each drawing took, and each surah's build, for tests/phone-perf.cjs)
  let drawAll = true, drawnT = null, drawnView = null, drawnIsT = true, viewOwn = new Set(), drawnFew = [], band = [-1, -1];
  let progBits = null, progN = -1;
  function renderNow(follow) {
    const t0 = performance.now();
    if (shown >= 0) T.hint = [M.surahs[shown].start, M.surahs[shown].end]; // (finding your place prefers the open surah)
    const view = P || T, isT = view === T;
    const a = anchorOf(view);
    // (a new surah: its words are built first; that time is noted apart, in window.__buildMs, and the frame that
    // builds a surah is not counted as drawing)
    let built = 0;
    if (a >= 0 && M.sOf[a] !== shown) { const b0 = performance.now(); buildSurah(M.sOf[a]); built = performance.now() - b0; window.__buildMs.push(Math.round(built)); }
    const su = M.surahs[shown];
    const c = shownCursor(view);
    // which words to draw
    const tT = T.takeTouched();
    // (viewOwn: the words drawn from the preview, where it may differ from T; null: not known, so everything is
    // drawn until the view changes)
    let all = drawAll || !tT || (T !== drawnT && T !== drawnView) || !viewOwn;
    const dirty = all ? null : tT;
    if (view !== drawnView || isT !== drawnIsT) { if (!all) for (const p of viewOwn) dirty.add(p); viewOwn = new Set(); }
    if (!isT) {
      const tp = view.takeTouched();
      if (!tp) { all = true; viewOwn = null; }
      else if (viewOwn) for (const p of tp) { viewOwn.add(p); if (!all) dirty.add(p); }
    } else if (all) viewOwn = new Set();
    // the ayah being recited: a faint band, changed only when the ayah changes
    let b0 = -1, b1 = -1;
    if (c >= su.start && c < su.end && view.c >= 0) { b0 = c; while (b0 > su.start && !M.ayahStart[b0]) b0--; b1 = c + 1; while (b1 < su.end && !M.ayahStart[b1]) b1++; }
    const few = [ModelMic.suspectAt, T.stopped, Stuck.c, b0, b1];
    if (!all) {
      for (const p of drawnFew) if (p >= 0) dirty.add(p);
      for (let p = Math.max(su.start, drawnFew[5]); p < Math.min(su.end, drawnFew[6]); p++) dirty.add(p);   // held words, before
      for (const p of few) if (p >= 0) dirty.add(p);
      if (b0 !== band[0] || b1 !== band[1]) { for (let p = Math.max(su.start, band[0]); p < band[1]; p++) dirty.add(p); for (let p = b0; p < b1; p++) dirty.add(p); }
    }
    band = [b0, b1];
    const h0 = Math.max(su.start, view.c), h1 = Math.min(su.end, c);
    if (!all) for (let p = h0; p < h1; p++) dirty.add(p);
    few.push(h0, h1); drawnFew = few;
    // how far through the open surah (the line along the top of the dock): kept as words change
    if (all || progN < 0) { progN = 0; for (let p = su.start; p < su.end; p++) { const nz = T.state[p] !== PENDING ? 1 : 0; progBits[p - su.start] = nz; progN += nz; } }
    else for (const p of dirty) { const i = p - su.start; if (i < 0 || p >= su.end) continue; const nz = T.state[p] !== PENDING ? 1 : 0; if (nz !== progBits[i]) { progBits[i] = nz; progN += nz ? 1 : -1; } }
    const draw = p => { const i = p - su.start; if (i < 0 || p >= su.end) return; const v = visual(view, p, c); if (lastVis[i] !== v) { lastVis[i] = v; spans[i].className = classFor(v); } };
    if (all) for (let p = su.start; p < su.end; p++) draw(p); else for (const p of dirty) draw(p);
    drawAll = false; drawnT = T; drawnView = view; drawnIsT = isT;
    if (curSpan) curSpan.classList.remove('cur');
    curSpan = null;
    if (c >= su.start && c < su.end) { curSpan = spans[c - su.start]; curSpan.classList.add('cur'); }
    if (CHECK) for (let p = su.start; p < su.end; p++) {
      const v = visual(view, p, c), i = p - su.start, want = classFor(v) + (spans[i] === curSpan ? ' cur' : '');
      if (lastVis[i] !== v || spans[i].className !== want) {
        const e = 'check=1: word ' + p + ' (' + M.disp[p] + ') drawn "' + spans[i].className + '", a full draw gives "' + want + '"';
        (window.__checkFail = window.__checkFail || []).push(e);
        lastVis[i] = v; spans[i].className = want;
        throw new Error(e);
      }
    }
    const g = curSpan && !(T.strict && T.stopped >= 0) ? curSpan : null;
    if (g !== glideSpan || !glideAt) moveGlide(g);   // (measuring the page costs a layout: only when it moved)
    if (follow && curSpan && c !== lastCursor) followCursor();
    lastCursor = c;
    renderTally();
    renderStatus();
    if (Diag.pending) { const d = Diag.pending; Diag.pending = null; d.paint = performance.now() - d.rx; Diag.add(d); }
    const ms = performance.now() - t0; if (!built && window.__renderMs.length < 20000) window.__renderMs.push(ms);
  }

  let userScrolledAt = 0;
  ['wheel', 'touchmove', 'keydown'].forEach(ev => main.addEventListener(ev, () => { userScrolledAt = Date.now(); }, { passive: true }));
  // (the scrollbar dragged with the mouse, on a PC, is none of those: while a mouse button is held on the page, the
  // scrolling itself is the reader's. Without this, each section drawn above (remeasure) pulled the page back to the
  // word being recited. Chrome may send no mouseup after a scrollbar drag: the next move with no button held ends it)
  let mouseHeld = false;
  main.addEventListener('mousedown', () => { mouseHeld = true; }, { passive: true });
  addEventListener('mouseup', () => { mouseHeld = false; }, { passive: true, capture: true });
  addEventListener('mousemove', e => { if (mouseHeld && !e.buttons) mouseHeld = false; }, { passive: true });
  addEventListener('blur', () => { mouseHeld = false; });
  // 'Back to my place': the reader scrolled away and the word being recited is off the screen
  const backChip = $('backChip');
  backChip.addEventListener('click', () => { userScrolledAt = 0; backChip.hidden = true; if (curSpan) followCursor(); });
  let chipQueued = false;
  function checkChip() {
    if (chipQueued) return; chipQueued = true;
    requestAnimationFrame(() => {
      chipQueued = false;
      let off = false;
      if (curSpan && curSpan.isConnected && Date.now() - userScrolledAt < 60000) {
        const r = curSpan.getBoundingClientRect(), mr = main.getBoundingClientRect();
        off = r.bottom < mr.top || r.top > mr.bottom;
      }
      if (backChip.hidden === off) backChip.hidden = !off;
    });
  }
  main.addEventListener('scroll', () => { if (mouseHeld) userScrolledAt = Date.now(); if (Date.now() - userScrolledAt < 1000 || !backChip.hidden) checkChip(); }, { passive: true });
  // A new place (Start here): drawn at once, its section rendered for real before anything is measured (sections
  // use content-visibility: a section never drawn has a guessed height, and the word would be measured off by
  // thousands of pixels), then the page goes there and the highlight is set on it.
  function goTo() {
    renderQueued = false; renderNow(false);
    if (!curSpan) return;
    const sec = curSpan.parentElement; if (sec && sec.classList.contains('sec')) sec.style.contentVisibility = 'visible';
    userScrolledAt = 0; followCursor(true); glideAt = null; moveGlide(curSpan); remeasure();
  }
  function followCursor(now) {
    if (Date.now() - userScrolledAt < 3500) { checkChip(); return; }
    if (!backChip.hidden) backChip.hidden = true;
    const r = curSpan.getBoundingClientRect(), mr = main.getBoundingClientRect();
    // The line being recited stays a third of the way down: the page moves up one line at a time, as the reciter
    // reaches each new line (a steady roll, instead of a bigger jump every few lines)
    const y = r.top - mr.top, want = mr.height * 0.34;
    if (Math.abs(y - want) > Math.max(24, r.height * 0.6)) {
      const top = Math.max(0, Math.min(main.scrollHeight - main.clientHeight, main.scrollTop + y - want));
      if (Math.abs(top - main.scrollTop) > 2) main.scrollTo({ top, behavior: reduceMotion || now ? 'auto' : 'smooth' });
    }
  }

  // (the tracker keeps the counts as words change: no walk over the 77,433 words)
  function counts() {
    const k = T.kept;
    return { ok: k[CORRECT], close: k[CLOSE], unclear: k[UNCLEAR], wrong: k[WRONG], missed: k[MISSED] };
  }
  function renderTally() {
    const s = counts(), set = (id, v) => { const e = $(id); if (e.textContent !== String(v)) e.textContent = v; };
    set('nOk', s.ok + s.close + s.unclear);
    set('nCheck', s.close);
    set('nMiss', s.wrong + s.missed);
    // how far through the open surah: the thin line along the top of the dock (progN, kept by renderNow)
    if (shown >= 0 && progN >= 0) {
      const su = M.surahs[shown];
      const f = progN / Math.max(1, su.end - su.start);
      if (f !== renderTally.f) { renderTally.f = f; $('prog').style.transform = 'scaleX(' + f.toFixed(4) + ')'; }
    }
  }

  function where(p) { const w = M.where(p); return `${M.surahs[w.surah - 1].en} ${w.surah}:${w.ayah}`; }
  // The status line is drawn every frame, but written only when what it says changes (it was rewritten 34 times a
  // second: a style and layout pass each time on a phone)
  const statusOut = {
    el: null, tx: null, k: null,
    get dataset() { const s = this; return { set live(v) { const e = s.el || (s.el = $('status')); if (e.dataset.live !== v) e.dataset.live = v; } }; },
    set textContent(v) { if (this.k === v) return; this.k = v; (this.tx || (this.tx = $('statusText'))).textContent = v; },
    replaceChildren(...n) { const k = '\u0001' + n.map(x => x.nodeName + ':' + x.textContent).join('\u0002'); if (this.k === k) return; this.k = k; (this.tx || (this.tx = $('statusText'))).replaceChildren(...n); },
  };
  function renderStatus() {
    // (a drawing is on its way: it writes the status line too, in the same frame as the words. Written now, "Stopped"
    // could show before the word had its stop class, and in memorize mode before it was veiled)
    if (renderQueued) return;
    const view = P || T, st = statusOut, tx = statusOut;
    const live = Input.active();
    const locked = view.c >= 0;
    // (the mic button: 'wait' while Sabaq makes a sound, 'yourturn' while it listens for the reciter's try)
    const mb = $('micBtn'), sounding = Qari.speaking >= 0 || Date.now() < Qari.soundUntil;
    mb.classList.toggle('wait', live && sounding);
    mb.classList.toggle('yourturn', live && !sounding && T.strict && T.stopped >= 0);
    // (one tap, while stopped: the reciter knows they said it right)
    const said = $('saidBtn'), stoppedNow = T.strict && T.stopped >= 0;
    if (said.hidden === stoppedNow) said.hidden = !stoppedNow;
    if (stoppedNow) {
      st.dataset.live = 'stopped';
      const p = T.stopped;
      const w = document.createElement('bdi'); w.className = 'stopword'; w.lang = 'ar'; w.dir = 'rtl'; w.textContent = M.disp[p];
      const at = M.where(p);
      if (Qari.speaking === p) {
        tx.replaceChildren(document.createTextNode('Listen to the qari: '), w);
      } else if (Coach.waiting() && Coach.pos === p) {
        const n = Coach.secsLeft();
        tx.replaceChildren(document.createTextNode(n ? 'Stopped. Say the word yourself (' + n + ')' : 'Stopped. Listening to your try…'));
      } else {
        // (short enough for two lines beside the "I said it right" button on a phone: the line keeps its height)
        tx.replaceChildren(document.createTextNode('Your turn: say '), w, document.createTextNode(' or the ayah (' + at.surah + ':' + at.ayah + '), then carry on.'));
      }
      return;
    }
    // ("You can start reciting" only once the microphone is on: from then on, what is recited is kept until it is read)
    // (mic: Sabaq's own microphone is what is heard; not the demo or typed words, even once the microphone was used)
    const mic = live && Input.kind === 'model' && !Input.sim;
    if (mic && !ModelMic.on) { st.dataset.live = 'finding'; tx.textContent = 'Starting the microphone…'; return; }
    if (mic && ModelMic.paused) { st.dataset.live = 'finding'; tx.textContent = 'The phone paused the microphone. Sabaq carries on when it is back.'; return; }
    if (mic && !ModelMic.ready && (ModelMic.remote || ModelMic.finding)) {
      st.dataset.live = 'finding'; tx.textContent = ModelMic.retries ? 'Reconnecting to Sabaq\'s speech server… Keep reciting; nothing is lost.' : 'Connecting to Sabaq\'s speech server… You can start reciting.'; return;
    }
    if (mic && !ModelMic.ready) {
      st.dataset.live = 'finding';
      const pct = ModelMic.loadPct();
      tx.textContent = pct ? 'Getting the Quran speech model ready: ' + pct + '% (first time only, about 38 MB). You can start reciting.'
        : 'Getting the Quran speech model ready… You can start reciting.';
      return;
    }
    if (mic && ModelMic.remote && ModelMic.lagging) { st.dataset.live = 'finding'; tx.textContent = 'Slow connection. Sabaq is catching up.'; return; }
    // Sabaq's own model: say when a phrase was heard and is still being read (slower phones)
    const reading = mic && (ModelMic.finals.length > 0 || ModelMic.busyKind === 'final' || ModelMic.busyKind === 'verify');
    if (live && !locked) {
      st.dataset.live = 'finding';
      // (the words heard so far are shown while the place is being found: the reciter sees at once they are heard)
      const got = view.q.slice(-4).join(' ');
      if (got) { const w = document.createElement('bdi'); w.className = 'stopword'; w.lang = 'ar'; w.dir = 'rtl'; w.textContent = got; tx.replaceChildren(document.createTextNode('Finding your place. Heard: '), w); }
      else tx.textContent = reading ? 'Heard you. Working out what you recited…' : 'Listening. Start reciting and Sabaq will find where you are.';
      return;
    }
    if (live && Stuck.step && Stuck.c === T.c) {
      st.dataset.live = 'on';
      const w = document.createElement('bdi'); w.className = 'stopword'; w.lang = 'ar'; w.dir = 'rtl'; w.textContent = M.disp[Stuck.c];
      if (Stuck.step < 3) tx.textContent = Stuck.step === 1 ? 'Take your time.' : 'Take your time. Here is a hint.';
      else if (Qari.speaking === Stuck.c) tx.replaceChildren(document.createTextNode('Listen to the qari: '), w);
      else tx.replaceChildren(document.createTextNode('Now say '), w, document.createTextNode(' and carry on.'));
      return;
    }
    if (live) { st.dataset.live = 'on'; tx.textContent = 'Following you · ' + where(Math.min(view.c, M.N - 1)) + (reading ? ' · reading…' : ''); return; }
    st.dataset.live = 'off';
    if (!locked) {
      tx.replaceChildren(document.createTextNode('Tap the mic and recite from any surah. No mic? '), demoLink());
      return;
    }
    tx.textContent = (T.c >= M.N ? 'Finished the Quran' : 'Ready at ' + where(T.c)) + '. Tap the mic to continue, or tap any word to start there.';
  }
  function demoLink() {
    const b = document.createElement('button');
    b.className = 'link'; b.type = 'button'; b.textContent = 'Watch the demo';
    b.addEventListener('click', () => { audio(); playDemo(); });
    return b;
  }

  // ---------------------------------------------------------------- sounds (generated, no audio files)
  let actx = null;
  function audio() {
    try {
      if (!actx) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; actx = new C(); }
      if (actx.state !== 'running') actx.resume().catch(() => {});
      return actx;
    } catch (e) { return null; }
  }
  function tone(a, freq, at, dur, type, vol) {
    const o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, at);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(outNode(a));
    o.start(at); o.stop(at + dur + 0.02);
  }
  // ?qfix=1 (the owner's iPhone test, off by default): the qari and the cues go through a media stream into an audio
  // element, and the audio session is set to play-and-record before the microphone is asked for, so the qari is not
  // quiet or on the earpiece while the microphone is on (WebKit bug 218012).
  const QFIX = /[?&]qfix=1/.test(location.search);
  let qOut = null;
  function outNode(a) {
    if (!QFIX || !a.createMediaStreamDestination) return a.destination;
    if (!qOut) {
      qOut = a.createMediaStreamDestination();
      const el = new Audio(); el.srcObject = qOut.stream; el.setAttribute('playsinline', ''); el.play().catch(() => {});
      qOut.el = el;
    }
    if (qOut.el.paused) qOut.el.play().catch(() => {});
    return qOut;
  }
  function qfixSession() { if (QFIX && navigator.audioSession) { try { navigator.audioSession.type = 'play-and-record'; } catch (e) { /* not allowed */ } } }
  // Every sound Sabaq makes, with when (performance.now()): read by the tests (tests/sessions-teacher.cjs, timing.cjs)
  const cues = window.__sabaqCues = [];
  function cue(what, extra) { cues.push(Object.assign({ what, at: performance.now() }, extra)); if (cues.length > 200) cues.shift(); }
  // A low two-note "uh-uh": clearly a stop, without being harsh for a child.
  function soundStop() { const a = audio(); if (!a) return; cue('stop'); const t = a.currentTime + 0.01; tone(a, 311, t, 0.16, 'triangle', 0.35); tone(a, 233, t + 0.19, 0.3, 'triangle', 0.35); }
  // A bright rising "ding-ding" for a fixed word.
  function soundFixed() { const a = audio(); if (!a) return; const t = a.currentTime + 0.01; tone(a, 880, t, 0.18, 'sine', 0.25); tone(a, 1318.5, t + 0.12, 0.32, 'sine', 0.22); }
  // A short soft tick after the qari: "your turn".
  function soundTurn() { const a = audio(); if (!a) return; cue('turn'); Qari.soundUntil = Date.now() + 200; tone(a, 1046.5, a.currentTime + 0.01, 0.08, 'sine', 0.12); }
  // A soft low note: moving on after the third try.
  function soundSoft() { const a = audio(); if (!a) return; cue('soft'); tone(a, 392, a.currentTime + 0.01, 0.35, 'sine', 0.12); }
  // Two level notes, unlike any other: the qari could not be loaded (the word is shown instead).
  function soundNoQari() { const a = audio(); if (!a) return; cue('noqari'); Qari.soundUntil = Date.now() + 600; const t = a.currentTime + 0.01; tone(a, 587, t, 0.14, 'square', 0.08); tone(a, 587, t + 0.22, 0.14, 'square', 0.08); }

  // ---------------------------------------------------------------- the qari: word-by-word recitation
  // Bundled packs (audio/index.js + audio/sNNN.mp3) cover the demo surahs. Elsewhere it falls back to
  // Quran.com's word audio, which works when the app runs on its own site (not inside claude.ai).
  const pad3 = n => String(n).padStart(3, '0');
  const Qari = {
    packs: {}, cache: new Map(), speaking: -1, gateUntil: 0, soundUntil: 0, loading: new Map(),
    // (one fetch per word at a time: the stop fetches ahead, and the qari then waits for that same fetch)
    buffer(p) {
      if (this.cache.has(p)) return Promise.resolve(this.cache.get(p));
      if (!this.loading.has(p)) this.loading.set(p, this.load(p).finally(() => this.loading.delete(p)));
      return this.loading.get(p);
    },
    async load(p) {
      const a = audio(); if (!a) return null;
      const w = M.where(p), si = w.surah - 1, idx = p - M.surahs[si].start;
      const A = window.SABAQ_AUDIO;
      let bytes = null;
      if (A && A.files[w.surah]) {
        const off = A.words[w.surah][idx * 2], len = A.words[w.surah][idx * 2 + 1];
        if (off < 0) return null;
        if (!this.packs[w.surah]) this.packs[w.surah] = fetch(A.files[w.surah]).then(r => { if (!r.ok) throw new Error('pack ' + r.status); return r.arrayBuffer(); });
        try { bytes = (await this.packs[w.surah]).slice(off, off + len); } catch (e) { delete this.packs[w.surah]; }
      }
      if (!bytes) {
        const wordNo = p - M.ayahPos[si][w.ayah - 1] + 1;
        try {
          const r = await fetch(`https://audio.qurancdn.com/wbw/${pad3(w.surah)}_${pad3(w.ayah)}_${pad3(wordNo)}.mp3`);
          if (r.ok) bytes = await r.arrayBuffer();
        } catch (e) { /* offline, or blocked inside claude.ai */ }
      }
      if (!bytes) return null;
      try {
        const buf = await a.decodeAudioData(bytes);
        this.cache.set(p, buf);
        return buf;
      } catch (e) { return null; }
    },
    async play(p, delayMs = 0, opts = {}) { return this.playRange(p, p, delayMs, opts); },
    // Recite words p0..p1 back to back on the audio clock (the lead-in, then the word). While the qari speaks (and a
    // moment after), what the mic hears is ignored, so the qari's own voice through the speaker is not taken as the
    // reciter's. A word that cannot be loaded is tried again once after 500 ms; a lead-in that cannot be loaded gives
    // just the word; the word itself failing gives a distinct cue, and the word is shown instead (returns 'failed').
    //   opts.after: called once the qari has finished (the "your turn" tick)
    async playRange(p0, p1, delayMs = 0, opts = {}) {
      const a = audio();
      // ignore the mic from now, while the recording loads
      const before = this.gateUntil;
      this.gateUntil = Math.max(before, Date.now() + delayMs + 1500);
      // "Listen" from now until the qari has finished, so "Your turn" only shows once the reciter can speak
      this.speaking = p1; render(false);
      const epoch = this.epoch;
      const all = []; for (let p = p0; p <= p1; p++) all.push(p);
      let bufs = await Promise.all(all.map(p => this.buffer(p)));
      if (epoch !== this.epoch) return false; // (stopped while the recording loaded)
      if (bufs.some(b => !b) && p0 < p1) bufs = [bufs[bufs.length - 1]];
      if (!bufs[bufs.length - 1]) {
        this.gateUntil = Math.max(this.gateUntil, Date.now() + 1500);
        await new Promise(r => setTimeout(r, 500));
        if (epoch !== this.epoch) return false;
        bufs = [await this.buffer(p1)];
        if (epoch !== this.epoch) return false;
      }
      if (!bufs[0] || !a) {
        this.gateUntil = before; this.speaking = -1; this.unveiled.add(p1); render(false);
        soundNoQari(); toast('Could not load the qari. The word is shown.', 3500);
        return 'failed';
      }
      this.stopSources();
      let t = a.currentTime + delayMs / 1000, total = 0;
      const out = outNode(a), srcs = [];
      for (const buf of bufs) {
        const src = a.createBufferSource();
        src.buffer = buf; src.connect(out); src.start(t);
        t += buf.duration; total += buf.duration; srcs.push(src);
      }
      this.srcs = srcs;
      cue(bufs.length > 1 ? 'range' : 'qari', { p0: p1 - bufs.length + 1, p1, at: performance.now() + delayMs, end: performance.now() + delayMs + total * 1000 });
      const listenMs = delayMs + total * 1000 + 450;
      this.gateUntil = Date.now() + listenMs;
      // the word is shown (memorize mode) as the qari says it
      this.unveiled.add(p1); render(false);
      // "Your turn" appears exactly when the mic is listening again (timer-based, so it also works if the
      // browser keeps audio muted and never reports the end of playback)
      const done = () => { if (this.srcs === srcs) { this.srcs = []; this.speaking = -1; render(false); if (opts.after) opts.after(); } };
      setTimeout(done, listenMs + 20);
      return true;
    },
    srcs: [], unveiled: new Set(),
    stopSources() { for (const s of this.srcs) { try { s.stop(); } catch (e) { /* ended */ } } this.srcs = []; },
    // Stop at once (the reciter said they were right): the mic listens again now.
    epoch: 0,
    stop() {
      this.epoch++;
      this.stopSources();
      this.speaking = -1; this.gateUntil = Math.min(this.gateUntil, Date.now());
    },
    preload(surahNo) {
      const A = window.SABAQ_AUDIO;
      if (!A || !A.files[surahNo] || this.packs[surahNo]) return;
      this.packs[surahNo] = fetch(A.files[surahNo]).then(r => { if (!r.ok) throw new Error('pack ' + r.status); return r.arrayBuffer(); });
      this.packs[surahNo].catch(() => { delete this.packs[surahNo]; });
    },
    gated() { return Date.now() < this.gateUntil; },
    // browser recognition also ignores what it hears during the stop sound
    gatedAny() { return Date.now() < Math.max(this.gateUntil, this.soundUntil); },
    quiet() { return new Promise(res => { const tick = () => (this.gated() ? setTimeout(tick, 100) : res()); tick(); }); },
  };

  // ---------------------------------------------------------------- teacher mode: after a stop
  // The reciter first gets 3 seconds to find the word themselves. If they say it, it is ticked and they
  // carry on. If they don't (or say it wrong), the qari recites it, then a soft tick says "your turn"; they repeat the
  // word or the whole ayah and move on. Said wrong again after that, the qari recites the words leading up to it (from
  // the ayah's start, at most 4 words back) through the word: a reread recues the word. A third wrong try moves on
  // (the engine's rule). An attempt still being heard or transcribed when the 3 s end is waited for.
  // (the lead-in to word p: from the ayah's start, at most 4 words back)
  function leadStart(p) { let s = p; while (s > 0 && s > p - 4 && !M.ayahStart[s]) s--; return s; }
  const Coach = {
    pos: -1, played: false, until: 0, timer: 0, started: 0,
    stop(p, state, to) {
      if (p !== this.pos || T.stopped !== p) {
        this.pos = p; this.played = false; this.until = 0; Qari.unveiled.delete(p);
        // the word, and the words before it, are fetched now: the qari is heard as soon as the 3 s are over
        for (let q = leadStart(p); q <= p; q++) Qari.buffer(q);
      }
      if (this.until && Date.now() - this.started < 2500) return; // words still being said in the same breath, not a new try
      clearTimeout(this.timer);
      // a wrong try after the qari already said it: the qari rereads the words before it, through the word
      if (this.played) { this.until = 0; this.qari(true); return; }
      // a wrong try after the grace: correct at once
      if (this.until && Date.now() > this.started + 300) { this.until = 0; this.qari(); return; }
      this.started = Date.now(); this.until = Date.now() + 3000;
      // the stop sound is not the reciter (browser recognition; Sabaq's own mic cancels its echo, and
      // muting it here would cut the reciter's phrase in half)
      Qari.soundUntil = Date.now() + 650;
      // (went off into another surah before this one was finished: say where they went, and where they should be)
      toast(to != null ? 'Stop. You went into ' + where(to) + '. You were in ' + where(p) + '.'
        : state === MISSED ? 'Stop. A word was skipped. Can you say it?'
        : state === WRONG ? 'Stop. Try that word again.'
        : 'Stop. Almost. Say it again.', 3000);
      this.tick();
    },
    tick() {
      clearTimeout(this.timer);
      if (T.stopped !== this.pos || !T.strict) { this.until = 0; render(false); return; } // fixed, or moved on
      const busy = attemptInFlight();
      // Still reciting 2 s after the stop sounded: they may have carried on (a fast reciter who knows the word was
      // right, or a misheard word). If the words now heard are the ones after the stopped word, they are followed
      // (it stays marked for review), instead of waiting for them to pause for the qari. A try at the word itself
      // is still judged first; if they pause instead, the qari recites the word as before.
      if (busy && ModelMic.inSpeech && Date.now() - this.started > 2000) T.letContinue = true;
      // (never while the reciter is speaking: what the mic hears while the qari plays is thrown away, so the qari
      // would erase their correction; 15 s is only a limit for a reading that never comes back)
      if (Date.now() >= this.until && (!busy || (Date.now() > this.until + 15000 && !(ModelMic.on && ModelMic.inSpeech)))) { this.until = 0; this.qari(); return; }
      this.timer = setTimeout(() => this.tick(), 150);
      renderStatus();
    },
    // the qari says the word (lead: with the words before it); if it cannot be loaded, the word is shown instead and
    // the next wrong try is treated as the first
    qari(lead) {
      this.played = true;
      T.letContinue = true; // having heard the word, carrying on with the next words is allowed
      const pos = this.pos, after = () => { if (T.stopped === pos && T.strict) soundTurn(); };
      Lesson.helped.add(pos); // the qari gave this word: "Needed help" in the summary
      if (Lesson.drill && pos >= Lesson.drill.a0 && pos <= Lesson.drill.a1) Lesson.drillMiss();
      Qari.playRange(lead ? leadStart(pos) : pos, pos, 100, { after }).then(r => { if (r === 'failed' && this.pos === pos) this.played = false; });
    },
    waiting() { return this.until > 0 && T.stopped === this.pos; },
    secsLeft() { return Math.max(0, Math.ceil((this.until - Date.now()) / 1000)); },
    reset() { clearTimeout(this.timer); this.pos = -1; this.played = false; this.until = 0; },
  };

  // ---------------------------------------------------------------- teacher mode: stuck (a long pause, not stopped)
  // As a teacher waits, then helps (Project LISTEN; the tahfiz judges' 5 s): mid-ayah, after 3 s of silence the
  // status says "Take your time" and the next word's place pulses (no sound); at 5 s a hint (its first letter in
  // memorize mode) and the qari rereads the two words before it; at 8 s the qari says the word, which stays marked
  // "Needed help" (Tracker.prompt). At an ayah's start (a breath between ayahs): 6, 10 and 14 s. One pass per
  // silence. Silence is measured on the phone (voiced audio at the microphone), so a slow server cannot trigger it.
  // Never before the first word, at the end of a surah, while stopped, while the qari plays, while a reading is on
  // its way, or while reconnecting or behind. Sabaq's own microphone only; the setting "Help me when I pause".
  const Stuck = {
    step: 0, c: -1, from: 0,
    // (the setting is read from storage once, and kept when it is changed: not read 5 times a second)
    help: store.get('helpPause', true) !== false,
    enabled() { return T.strict && this.help; },
    clear() {
      if (!this.step) return;
      this.step = 0; render(false);
    },
    tick() {
      const now = performance.now(), c = T.c;
      // (the microphone first: with it off, nothing else is read, the stored setting least of all)
      const ok = Input.active() && Input.kind === 'model' && !Input.sim && ModelMic.on && ModelMic.ready && !ModelMic.paused && !ModelMic.lagging && !ModelMic.retries
        && !(ModelMic.worker && ModelMic.worker.behind && ModelMic.worker.behind() >= SLOW_SECS)
        && T.stopped < 0 && c > 0 && c < M.N && T.state[c - 1] !== PENDING && M.surahs[M.sOf[c]].start !== c && this.enabled();
      if (!ok) { this.from = now; this.c = c; this.clear(); return; }
      if (c !== this.c) { this.c = c; this.clear(); }
      const voice = ModelMic.voiceAt || 0;
      if (voice > this.from) { this.from = voice; this.clear(); }
      // (waits, without counting it as a new silence: the qari, a reading on its way, words shown ahead of the tracker, a
      // possible mistake being checked. Not attemptInFlight(): a streamed phrase can stay open through a pause, and the
      // silence is measured from the voice itself)
      const MM = ModelMic;
      if ((P && P.c !== c) || Feed.pending.length || T.qi < T.q.length || Qari.speaking >= 0 || Qari.gated() || MM.suspectAt >= 0
        || MM.busy || MM.finals.length || MM.pendingFinal.size || MM.judging != null || MM.verifyWait) return;
      const quiet = now - this.from, th = M.ayahStart[c] ? [6000, 10000, 14000] : [3000, 5000, 8000];
      if (this.step === 0 && quiet >= th[0]) {
        this.step = 1; cue('wait', { p: c });
        for (let q = Math.max(M.surahs[M.sOf[c]].start, c - 2); q <= c; q++) Qari.buffer(q);
        render(false);
      } else if (this.step === 1 && quiet >= th[1]) {
        this.step = 2; cue('hint', { p: c });
        const sp = spans[c - M.surahs[shown].start];
        if (sp && M.sOf[c] === shown) { const m = /^.[\u064B-\u065F\u0670\u06D6-\u06ED]*/.exec(M.disp[c]); sp.dataset.hint = m ? m[0] : ''; }
        const p0 = Math.max(M.surahs[M.sOf[c]].start, c - 2);
        if (p0 <= c - 1) Qari.playRange(p0, c - 1, 0);
        render(false);
      } else if (this.step === 2 && quiet >= th[2]) {
        this.step = 3; cue('prompt', { p: c });
        T.prompt(c); Lesson.helped.add(c);
        if (Lesson.drill && c >= Lesson.drill.a0 && c <= Lesson.drill.a1) Lesson.drillMiss();
        Qari.play(c, 0);
        render(false);
      }
    },
  };
  // the reciter is mid-attempt: words on screen not yet settled, or audio still being heard / transcribed
  function attemptInFlight() {
    if (P) return true;
    if (Feed.pending.length) return true;
    // (words heard and still being weighed: "أن يخلق" said at the stop waits for the word after it, or for the
    // short silence that ends the phrase. Their verdict is a moment away; the qari must not start over it)
    if (T.qi < T.q.length) return true;
    if (Input.kind === 'model' && ModelMic.on && (ModelMic.inSpeech || ModelMic.busy || ModelMic.finals.length)) return true;
    // (a phrase's final reading came back and is being judged, or its word check is on the way: the try is not
    // over. Missing this, the qari could start right as a correct try was being accepted)
    if (Input.kind === 'model' && ModelMic.on && (ModelMic.pendingFinal.size || ModelMic.judging != null || ModelMic.verifyWait)) return true;
    return false;
  }

  const canVibrate = () => !!navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive);

  // ---------------------------------------------------------------- toasts & events
  let toastTimer = 0, lastRestartToast = 0, veeredAt = -1;
  function toast(msg, ms = 2600) {
    const t = $('toast');
    t.textContent = msg; t.dataset.show = '1';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.dataset.show = '0'; }, ms);
  }
  function handleEvents() {
    for (const e of T.drainEvents()) {
      Lesson.event(e);
      if (e.type === 'restart' && Date.now() - lastRestartToast > 4000) { lastRestartToast = Date.now(); toast('Repeat noticed. Not counted as a mistake.'); }
      else if (e.type === 'locked') toast('Found you: ' + where(e.pos));
      else if (e.type === 'veered') { veeredAt = e.pos; if (canVibrate()) { try { navigator.vibrate(18); } catch (err) { /* not allowed */ } } }
      else if (e.type === 'relocated') {
        // (left a surah unfinished for another one: followed there, and the place they left is marked)
        if (veeredAt >= 0) toast('Moved to ' + where(e.pos) + '. You left ' + where(veeredAt) + ' unfinished: marked there.', 4500);
        else toast('Moved to ' + where(e.pos));
        veeredAt = -1;
      }
      else if (e.type === 'stop') {
        soundStop();
        if (canVibrate()) { try { navigator.vibrate([70, 50, 70]); } catch (err) { /* not allowed */ } }
        Coach.stop(e.pos, e.state, e.to);
        // (with how old the audio judged was, and the word check's costs, if one ran on this word: the owner's real
        // sessions can then be read from the server's log)
        const chk = ModelMic.checkOf(e.pos);
        report('stop', { word: M.disp[e.pos], at: where(e.pos), state: e.state, heardAs: T.heard.get(e.pos), wps: +wordsPerSec().toFixed(2), age: ModelMic.audioAge(), fit: chk && chk.fit, slip: chk && chk.slip, costs: chk && chk.costs, rec: Rec.on ? Rec.sid : undefined, heard: Rec.on ? (ModelMic.judgingText || '').slice(0, 120) : undefined });
      }
      else if (e.type === 'overruled') { toast(e.released && e.pos + 1 < M.N ? 'Marked as said right. Carry on from ' + M.disp[e.pos + 1] + '.' : 'Marked as said right.', 3000); }
      else if (e.type === 'swallowed') { if (Input.kind === 'model') ModelMic.recheck(e.pos); }
      else if (e.type === 'recalled') toast('Heard as when you said it was right before: not stopped. ' + M.disp[e.pos] + ' is marked amber.', 3200);
      else if (e.type === 'moveOn') {
        if (e.auto) soundSoft();
        toast((e.continued ? 'Carrying on. ' : e.auto ? 'Moving on after 3 tries. ' : 'Moving on. ') + M.disp[e.pos] + ' is marked for review.', 3200);
        Coach.reset(); render(false);
      }
      else if (e.type === 'selfCorrected') {
        if (T.strict && T.fixed.has(e.pos)) { soundFixed(); toast('Correct. Carry on.'); }
        else toast('You corrected yourself. Mistake cleared.');
      }
      else if (e.type === 'mistake' && !T.strict && canVibrate()) { try { navigator.vibrate(18); } catch (err) { /* not allowed */ } }
    }
    Lesson.progress();
  }

  // ---------------------------------------------------------------- words in
  // When teacher mode stops you mid-phrase (from the live words), the words already used are skipped
  // when that phrase settles, so they are not judged twice.
  let phraseSkip = 0, idleTimer = 0;
  // wholePhrase: the text is a complete phrase (Claude dictation), so nothing carries over to the next one.
  // fromModel: words from Sabaq's own model; the qari's voice was already kept out at the microphone
  function commit(text, wholePhrase, fromModel) {
    let words = E.tokenize(text);
    const k = Math.min(phraseSkip, words.length);
    if (Qari.gatedAny() && !fromModel) words = [];  // the qari was speaking: that is not the reciter
    else words = words.slice(k);
    phraseSkip = wholePhrase ? 0 : phraseSkip - k;
    P = null;
    if (words.length) { T.feed(words); handleEvents(); }
    render();
    // A word still being weighed when the reciter pauses (e.g. the last word of an ayah) is judged
    // after a short silence, so a slip at the end of an ayah is still caught.
    clearTimeout(idleTimer);
    // (stopped, and a whole phrase just ended: that was a try at the word, already followed by a pause. It is
    // judged sooner, so "Correct" comes right after the try)
    if (T.qi < T.q.length) idleTimer = setTimeout(() => { if (!P) { T.flush(); handleEvents(); render(); } }, wholePhrase && fromModel && T.stopped >= 0 ? 350 : 1100);
  }
  // The highlight sits on the word being said: the word after the last one heard in full. It moves on when the
  // next word is heard starting, never sooner: a word the model already names (it often names a word from its
  // first sound) may still be going on (a long madd), so the word being said (tail) only keeps the phrase open.
  // before: words of an earlier phrase still being judged (a double-check takes 1-3 s). The preview follows them
  // without stopping anywhere, so the highlight keeps moving with the reciter meanwhile; the judgement decides.
  function preview(text, fromModel, tail, before) {
    if (E.tokenize(text).length || tail) clearTimeout(idleTimer); // only real new speech postpones the end-of-phrase check
    if (Qari.gatedAny() && !fromModel) { phraseSkip = Math.max(phraseSkip, E.tokenize(text).length); return; }
    const words = E.tokenize(text).slice(phraseSkip);
    if (!words.length) { P = null; render(); return; }  // (render coalesces: cheap)
    P = T.clone();
    if (before) { P.strict = false; P.feed(E.tokenize(before)); }
    // (reciting fast: the highlight carries on past a suspected word, which shows as being checked, instead of
    // waiting on it until the phrase ends and the double-check is done; a confirmed mistake still stops there)
    if (fromModel && wordsPerSec() >= FAST_WPS) P.strict = false;
    P.feed(words);
    // (not on the model's live guesses: they are often garbled mid-phrase; its final result decides)
    if (T.strict && !fromModel && P.events.some(e => e.type === 'stop')) {
      // stop right now, on the live words, instead of waiting for the phrase to settle
      T = P; P = null; phraseSkip += words.length;
      handleEvents();
    }
    render();
  }
  function settle() { P = null; T.flush(); handleEvents(); render(); }
  // Two readings of the same phrase, word by word: aligned (edit distance), and where they differ, the word
  // (or absence of a word) that the tracker accepts without a mistake is kept, judged with the two words that
  // follow. Where neither fits, the first reading's word stays (a mistake both heard).
  function consensus(a, b) {
    const n = a.length, m = b.length, D = [];
    for (let i = 0; i <= n; i++) { D.push(new Float64Array(m + 1)); D[i][0] = i; }
    for (let j = 0; j <= m; j++) D[0][j] = j;
    for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
      const sub = a[i - 1] === b[j - 1] ? 0 : E.sim(a[i - 1], b[j - 1]) >= 0.5 ? 0.6 : 1.2;
      D[i][j] = Math.min(D[i - 1][j - 1] + sub, D[i - 1][j] + 1, D[i][j - 1] + 1);
    }
    const cols = [];
    for (let i = n, j = m; i > 0 || j > 0;) {
      if (i > 0 && j > 0 && D[i][j] === D[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : E.sim(a[i - 1], b[j - 1]) >= 0.5 ? 0.6 : 1.2)) { cols.push([a[i - 1], b[j - 1]]); i--; j--; }
      else if (i > 0 && (j === 0 || D[i][j] === D[i - 1][j] + 1)) { cols.push([a[i - 1], null]); i--; }
      else { cols.push([null, b[j - 1]]); j--; }
    }
    cols.reverse();
    const out = [];
    // (judged as the end of the phrase, which it is: a last word is then judged too)
    const fits = words => { const C = T.clone(); C.feed(words); C.flush(); return !C.events.some(e => e.type === 'stop' || e.type === 'mistake'); };
    for (let k = 0; k < cols.length; k++) {
      const [x, y] = cols[k];
      if (x === y) { out.push(x); continue; }
      const next = []; for (let q = k + 1; q < cols.length && next.length < 2; q++) { const w = cols[q][0] || cols[q][1]; if (w) next.push(w); }
      const opts = [x, y].filter((w, i, all) => all.indexOf(w) === i);   // first reading's word first
      let pick = x;
      for (const w of opts) { const cand = w ? [...out, w, ...next] : [...out, ...next]; if (fits(cand)) { pick = w; break; } }
      if (pick) out.push(pick);
    }
    return out;
  }

  // Where, in a reading of a phrase, the words already locked in (from earlier readings of it) end: the
  // position after the best match of their last words, near where counting would put it. -1: not found.
  // (wide: anywhere in the reading, for a second reading that starts with the end of the previous phrase)
  function alignAfter(words, locked, wide) {
    const n = locked.length; if (!n) return 0;
    let best = -1, bestScore = 0;
    for (let j = wide ? 1 : Math.max(1, n - 3); j <= (wide ? words.length : Math.min(words.length, n + 3)); j++) {
      // (the same word as the tracker sees it: a reading may spell it a little differently, زين / زينا)
      let sc = 0; for (let k = 1; k <= Math.min(3, n, j); k++) { const a = words[j - k], b = locked[n - k]; if (a === b || E.sim(a, b) >= 0.7) sc++; else break; }
      if (sc > bestScore || (sc && sc === bestScore && Math.abs(j - n) < Math.abs(best - n))) { best = j; bestScore = sc; }
    }
    return best;
  }

  // How many of these words can be locked in: feeding them changes nothing but marking words right (no
  // mistake, no stop, nothing unclear), counting only the words the tracker has already confirmed.
  function cleanFeed(words) {
    const C = T.clone();
    C.feed(words);
    // (an extra word the tracker set aside, or a repeat, is not simply right either: the final reading decides)
    // (stopped, going back to correct is what the reciter was asked to do: those words lock in as they come)
    if (T.stopped >= 0 && C.events.some(e => e.type === 'restart') && !C.events.some(e => e.type === 'stop' || e.type === 'mistake' || e.type === 'relocated') && C.stats.extras === T.stats.extras && C.lost.length <= T.lost.length)
      return Math.max(0, words.length - (C.q.length - C.qi));
    // (moving to the ayah that opens like this one, as its next words show (تبارك الذي: 25:1, 25:61, 67:1), is not a
    // mistake: those words lock in, and the opening words of the ayah left behind go back to unrecited)
    const opening = C.events.find(e => e.type === 'relocated' && e.opening);
    if (C.events.some(e => e.type === 'stop' || e.type === 'mistake' || (e.type === 'relocated' && !e.opening) || e.type === 'restart')) return 0;
    if (C.stats.extras > T.stats.extras) return 0;
    // (a word the tracker could not place, kept aside in case the reciter moved elsewhere, is not right either)
    if (C.lost.length > T.lost.length || (T.c >= 0 && C.c < T.c && !opening)) return 0;
    const a = T.state, b = C.state;
    // (carrying on after a stop marks the words between "not clearly heard": that is fine to lock in)
    const carried = C.events.some(e => e.type === 'moveOn' && e.continued);
    // (only the words the clone touched can differ: C.touched, a copy of the words T had touched and not yet drawn,
    // plus every word C marked since; C.all: too many to list, all are compared)
    const bad = p => b[p] !== a[p] && b[p] !== CORRECT && !(carried && b[p] === UNCLEAR) && !(opening && p >= opening.from && p < opening.from + 6);
    if (C.all) { for (let p = 0; p < b.length; p++) if (bad(p)) return 0; }
    else for (const p of C.touched) if (bad(p)) return 0;
    // locked words must have moved the cursor on by as many words
    const ok = Math.max(0, words.length - (C.q.length - C.qi));
    if (opening) return ok;
    return T.c >= 0 && C.c - T.c < ok ? Math.max(0, C.c - T.c) : ok;
  }

  // ---------------------------------------------------------------- speech input
  // 1) Claude dictation (when hosted on claude.ai)  2) the browser's own speech recognition  3) typing
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const Input = {
    dict: null, rec: null, kind: 'none', srRefused: false, state: 'idle', want: false, okOnce: false, lastError: null, restartTimer: 0, sim: null,
    active() { return this.state !== 'idle'; },
  };
  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && !wakeLock && 'wakeLock' in navigator && document.visibilityState === 'visible') {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      } else if (!on && wakeLock) { const w = wakeLock; wakeLock = null; await w.release(); }
    } catch (e) { /* not available: the screen may sleep */ }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Input.state !== 'idle') keepAwake(true); });
  function setMic(state) {
    keepAwake(state !== 'idle');
    Input.state = state;
    const b = $('micBtn');
    b.dataset.state = state;
    b.setAttribute('aria-label', state === 'idle' ? 'Start listening' : 'Stop listening');
    renderStatus();
  }

  if (SR) Input.kind = 'webspeech';
  (async () => {
    try {
      const d = window.claude && window.claude.use ? await window.claude.use('dictation') : null;
      if (!d) return;
      Input.dict = d; Input.kind = 'dictation';
      d.onFinal(({ text }) => commit(text, true));
      d.onPartial(({ text }) => preview(text));
      d.onState(({ state, reason }) => {
        if (state === 'idle') {
          setMic('idle'); settle();
          const msg = {
            not_granted: 'Microphone access is off for this page. Turn it on in the page\'s Permissions menu, or type instead.',
            unavailable: 'Arabic dictation is not available here. Use Chrome on a computer or Android, or type instead.',
            upstream_error: 'The microphone or speech service stopped. Tap the mic to try again.',
            rate_limited: 'Too many dictations at once. Try again in a moment.',
            time_limit: 'Listening stopped after an hour. Tap the mic to continue.',
          }[reason];
          if (msg) toast(msg, 5000);
        } else setMic(state === 'listening' ? 'listening' : 'starting');
      });
    } catch (e) { /* no dictation in this view */ }
  })();

  // (window.__fakeIOS is set only by the dev-only tests/fake-sr.js)
  const IS_IOS = !!window.__fakeIOS || /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const IS_SAFARI = /^((?!chrome|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent);
  // Inside claude.ai the page can't load the model (only Claude dictation is available there).
  const IN_CLAUDE = !!(window.claude && typeof window.claude.use === 'function');
  const MODEL_OK = !IN_CLAUDE && !!(window.Worker && window.WebAssembly && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

  // Which recogniser to use. "auto": the browser's own live recognition wherever it exists (Google's in
  // Chrome/Edge/Android, Apple's in Safari on iPhone and Mac): it streams each word back at once, which is
  // what makes tracking instant. Sabaq's own Quran model where there is none (Firefox), or where it is
  // refused (iPhone allows Apple's only while Siri is on): slower, but it works everywhere.
  function chooseKind() {
    if (Input.dict) return 'dictation';
    const pref = store.get('recognizer2', 'auto');
    if (pref === 'browser' && SR) return 'webspeech';
    if (pref === 'model' && MODEL_OK) return 'model';
    if (SR && !Input.srRefused && !(IS_IOS || IS_SAFARI)) return 'webspeech';
    return MODEL_OK ? 'model' : SR ? 'webspeech' : 'none';
  }
  // The browser's live recognition was refused: carry on with Sabaq's own model, in the same tap.
  function liveRefused(code, midway) {
    Input.srRefused = true; Input.want = false;
    if (!MODEL_OK) { toast('Speech recognition is not available here (' + code + ').', 6000); return false; }
    Input.kind = 'model';
    ModelMic.start();
    toast(IS_IOS || IS_SAFARI
      ? (midway ? 'Continuing with Sabaq\'s own speech model. ' : 'Using Sabaq\'s own speech model (a little slower). ')
        + 'For instant tracking like on a computer, turn on Siri (Settings › Siri), then reload.'
      : 'Using Sabaq\'s own speech model instead of the browser\'s (' + code + ').', 9000);
    const n = $('srNote'); if (n) n.hidden = false;
    return true;
  }

  function startListening() {
    if (Input.sim) stopSim();
    Input.kind = chooseKind();
    if (Input.kind === 'dictation') {
      setMic('starting');
      Input.dict.start({ language: 'ar' }).catch(err => {
        setMic('idle');
        const code = err && err.code;
        if (code === 'not_granted') toast('Microphone access was declined. You can type instead.', 5000);
        else if (code === 'unavailable') { toast('Arabic dictation is not available here. Try the demo or type instead.', 5000); }
        else if (code !== 'stopped' && code !== 'dismissed') toast('Could not start listening. Tap the mic to try again.', 4000);
      });
      return;
    }
    if (Input.kind === 'model') { ModelMic.start(); return; }
    if (Input.kind === 'webspeech') { startWebSpeech(); return; }
    if (IN_CLAUDE) { showSiteNote(); toast('The microphone is blocked inside Claude. Use the Sabaq website (link at the top).', 7000); return; }
    toast('This browser has no speech recognition. Use Chrome or Safari, or type instead.', 5000);
    openType();
  }
  function stopListening() {
    if (Input.sim) { stopSim(); return; }
    if (Input.kind === 'model') { ModelMic.stop(); return; }
    if (Input.kind === 'dictation' && Input.dict) { Input.dict.stop().catch(() => {}); return; }
    Input.want = false;
    clearTimeout(Input.restartTimer);
    if (Input.rec) { try { Input.rec.stop(); } catch (e) { /* already stopped */ } }
    else { setMic('idle'); settle(); }
  }

  // ---- turning a growing transcript into settled words (browser speech recognition)
  // Everything except the last two words is treated as settled (iPhone may never mark results final);
  // the last two stay live (previewed). A short silence settles them too and judges them.
  const Feed = {
    fed: 0, pending: [], timer: 0,
    reset() { this.fed = 0; this.pending = []; clearTimeout(this.timer); },
    ingest(words, allFinal) {
      const settled = allFinal ? words.length : Math.max(0, words.length - 2);
      if (words.length < this.fed) this.fed = words.length; // the transcript was revised shorter
      if (settled > this.fed) { commit(words.slice(this.fed, settled).join(' ')); this.fed = settled; }
      this.pending = words.slice(this.fed);
      preview(this.pending.join(' '));
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.settle(), 900);
    },
    settle() {
      clearTimeout(this.timer);
      if (this.pending.length) {
        const p = this.pending;
        this.fed += p.length; this.pending = [];
        commit(p.join(' '));
      }
      if (!P && T.qi < T.q.length) { T.flush(); handleEvents(); render(); }
    },
  };

  // ---- the browser's own speech recognition (Chrome, Edge, Android; Safari only if chosen)
  function makeRec() {
    const rec = new SR();
    rec.lang = 'ar-SA';
    rec.continuous = !IS_IOS;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onstart = () => { if (Input.kind === 'webspeech') setMic('listening'); };
    rec.onresult = e => {
      Input.okOnce = true;
      const parts = [];
      for (let i = 0; i < e.results.length; i++) {
        const t = e.results[i][0].transcript.trim();
        if (!t) continue;
        if (parts.length && t.startsWith(parts[parts.length - 1])) parts[parts.length - 1] = t; // Android repeats
        else parts.push(t);
      }
      const last = e.results[e.results.length - 1];
      Feed.ingest(E.tokenize(parts.join(' ')), !!(last && last.isFinal));
    };
    rec.onerror = e => {
      const code = e.error;
      if (code === 'no-speech' || code === 'aborted') return; // silence: onend restarts
      if (code === 'service-not-allowed' || code === 'not-allowed' || code === 'language-not-supported') {
        Input.want = false;
        if (IN_CLAUDE) { showSiteNote(); toast('The microphone is blocked inside Claude. Use the Sabaq website (link at the top).', 7000); return; }
        // refused (iPhone: Siri is off; or a restart without a tap was refused): the model takes over now
        if (code !== 'not-allowed' || !Input.okOnce) { if (liveRefused(code, Input.okOnce)) return; }
        if (Input.okOnce) {
          toast('Listening paused. Tap the mic to go on.', 5000);
        } else {
          toast((code === 'not-allowed' ? 'Microphone access was blocked' : 'Speech recognition is not available here') + ' (' + code + ').', 6000);
        }
      } else if (code === 'audio-capture') {
        toast('No microphone input. Another app may be using the microphone.', 5000);
      } else if (code === 'network') {
        toast('Speech recognition needs an internet connection.', 4000);
      } else {
        toast('Speech recognition error: ' + code + '. Tap the mic to try again.', 5000);
      }
    };
    rec.onend = () => {
      Feed.settle();
      Feed.reset();
      if (Input.kind === 'model') { Input.rec = null; return; }
      if (Input.want) {
        clearTimeout(Input.restartTimer);
        Input.restartTimer = setTimeout(restartWebSpeech, IS_IOS ? 150 : 0);
        return;
      }
      Input.rec = null; setMic('idle'); settle();
    };
    return rec;
  }
  function restartWebSpeech() {
    if (!Input.want) { Input.rec = null; setMic('idle'); settle(); return; }
    try { Input.rec.start(); return; } catch (e) { /* this one can't restart: use a fresh one */ }
    try { Input.rec = makeRec(); Input.rec.start(); }
    catch (e) {
      Input.want = false; Input.rec = null; setMic('idle'); settle();
      toast('Listening paused. Tap the mic to go on.', 4000);
    }
  }
  function startWebSpeech() {
    Input.want = true; Input.okOnce = false;
    Feed.reset();
    Input.rec = makeRec();
    setMic('starting');
    try { Input.rec.start(); }
    catch (err) { Input.want = false; Input.rec = null; setMic('idle'); toast('Could not start the microphone.', 4000); }
  }

  // ---- Sabaq's speech server: recognition on a server, the way Tarteel does it (and Google for Chrome).
  // Same messages as the in-browser worker. Each phrase's audio is uploaded once, as it grows (16-bit,
  // 32 KB/s); a reading then only names the phrase and how much of it to read.
  // How a connection that can't keep up is handled (a slow uplink, a congested tunnel). Its backlog is measured two
  // ways: what the browser still holds to send (ws.bufferedAmount; 16-bit audio is 32 kB a second), and how late the
  // server's live readings come back over the network (their round trip, less the server's own wait and model time).
  // 1.5 s behind: the optional updates stop and the audio goes as 8-bit mu-law (half the bytes; the telephone's
  // encoding), for the rest of the connection. 5 s behind for 2 s: the status line says so. Silent while an answer is
  // due: a ping after 2 s; nothing at all after 4.5 s (15 s for an older server that can't answer pings:
  // a busy one's queue was seen to keep it quiet for 8 s) and the connection is
  // treated as lost, so it reconnects or the phone's model takes over instead of waiting for ever. (Only what the
  // server answers counts: a reading asked for, or a streamed phrase long enough to be read live, 0.5 s; a cough's few
  // chunks are never answered. Open but no 'ready' within 12 s, time enough for a restarted server to load its models,
  // is lost too.)
  const SLOW_BYTES = 48000, SLOW_SECS = 1.5, LAG_SECS = 5, LAG_MS = 2000;
  const FORCE_ULAW = /[?&]ulaw=1/.test(location.search); // (tests: mu-law from the first byte, when the server reads it)
  function ulaw(v) {
    let s = v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767);
    const sign = s < 0 ? 0x80 : 0; if (s < 0) s = -s;
    if (s > 32635) s = 32635;
    s += 0x84;
    let exp = 7; for (let m = 0x4000; (s & m) === 0 && exp > 0; m >>= 1) exp--;
    return ~(sign | (exp << 4) | ((s >> (exp + 3)) & 0x0f)) & 0xff;
  }
  class RemoteASR {
    constructor(url, onFail, opts = {}) {
      this.onmessage = null; this.onLag = null; this.sent = new Map(); this.queue = []; this.open = false; this.ended = false;
      this.caps = {}; this.slow = false; this.lagging = false; this.behindSince = 0; this.waitFrom = 0; this.pinged = false; this.nets = []; this.netAt = 0; this.openAt = 0; this.queueAnswered = false;
      const ws = this.ws = new WebSocket(url); ws.binaryType = 'arraybuffer';
      const fail = (wasOpen) => { if (this.ended) return; this.ended = true; clearTimeout(timer); clearInterval(this.tick); onFail(wasOpen); };
      this.fail = fail;
      const timer = setTimeout(() => { if (!this.open) { try { ws.close(); } catch (e) { /* gone */ } fail(false); } }, opts.openMs || 5000);
      ws.onopen = () => {
        this.open = true; clearTimeout(timer); this.openAt = performance.now();
        if (this.queueAnswered) this.waitFrom = this.openAt;
        for (const b of this.queue.splice(0)) ws.send(b);
        this.tick = setInterval(() => this.watch(), 500);
      };
      ws.onmessage = e => {
        this.waitFrom = 0; this.pinged = false;
        if (typeof e.data !== 'string') return;
        let m; try { m = JSON.parse(e.data); } catch (err) { return; }
        if (m.type === 'pong') return;
        if (m.type === 'ready') this.caps = { ready: true, ulaw: Array.isArray(m.enc) && m.enc.includes('ulaw'), ping: !!m.ping };
        if (m.type === 'result' && m.kind === 'partial' && m.cap != null && !m.dropped) {
          const now = performance.now();
          this.nets.push(Math.max(0, now - m.cap - (m.wait || 0) - (m.ms || 0)) / 1000); if (this.nets.length > 3) this.nets.shift();
          this.netAt = now;
        }
        if (this.onmessage) { try { this.onmessage({ data: m }); } catch (err) { /* bad message */ } }
      };
      ws.onclose = () => fail(this.open);
    }
    // seconds of audio the connection is behind: the smallest of the last three live readings' network delays (so a
    // moment when this page was busy is not taken for a slow network), or what the browser still holds to send, when it
    // held more than 48 kB at the last check too (one big message, a whole phrase sent after a reconnection, leaves in
    // a moment on a good connection)
    behind() {
      const net = this.nets.length && performance.now() - this.netAt < 4000 ? Math.min(...this.nets) : 0;
      const buf = this.ws.bufferedAmount || 0;
      return Math.max(buf > SLOW_BYTES && this.bufHigh ? buf / 32000 : 0, net);
    }
    watch() {
      if (this.ended || !this.open) return;
      const now = performance.now(), b = this.behind();
      this.bufHigh = (this.ws.bufferedAmount || 0) > SLOW_BYTES;
      if (b >= SLOW_SECS && !this.slow) this.goSlow(b);
      if (b >= LAG_SECS) { if (!this.behindSince) this.behindSince = now; } else if (b < LAG_SECS * 0.6) this.behindSince = 0;
      const lagging = !!this.behindSince && now - this.behindSince >= LAG_MS;
      if (lagging !== this.lagging) { this.lagging = lagging; if (this.onLag) this.onLag(lagging); }
      let quiet = 0;
      if (this.waitFrom) {
        quiet = now - this.waitFrom;
        if (this.caps.ping && quiet >= 2000 && !this.pinged) { this.pinged = true; this.send({ t: 'ping' }); }
        if (quiet < (this.caps.ping ? 4500 : 15000)) quiet = 0;
      }
      if (!quiet && !this.caps.ready && now - this.openAt >= 12000) quiet = now - this.openAt;
      if (quiet) {
        if (window.__asrLog) window.__asrLog.push({ kind: 'link', seg: -1, at: now, text: 'no answer for ' + Math.round(quiet) + ' ms' + (this.caps.ready ? '' : ' (never ready)') + ': connection lost' }); // dev-only
        report('server-stalled', { quiet: Math.round(quiet), ping: !!this.caps.ping, ready: !!this.caps.ready });
        try { this.ws.close(); } catch (e) { /* gone */ }
        this.fail(true);
      }
    }
    goSlow(b) {
      this.slow = true;
      if (window.__asrLog) window.__asrLog.push({ kind: 'link', seg: -1, at: performance.now(), text: 'behind ' + b.toFixed(1) + ' s: less sent' + (this.caps.ulaw ? ', mu-law' : '') }); // dev-only
      report('link-slow', { behind: +b.toFixed(2), buffered: this.ws.bufferedAmount || 0, ulaw: !!this.caps.ulaw });
    }
    // answered: the server will answer this message (see watch)
    send(head, pcm, answered = true) {
      // (read before each send: still more than 48 kB waiting, as at the last check, means the link is behind)
      if (this.open && !this.slow && this.bufHigh && (this.ws.bufferedAmount || 0) > SLOW_BYTES) this.goSlow(this.ws.bufferedAmount / 32000);
      const n = pcm ? pcm.length : 0, mu = n > 0 && this.caps.ulaw && (this.slow || FORCE_ULAW);
      if (mu) head.enc = 'ulaw';
      let h = new TextEncoder().encode(JSON.stringify(head));
      if (h.length % 2) h = new TextEncoder().encode(JSON.stringify(head) + ' ');
      const buf = new ArrayBuffer(4 + h.length + n * (mu ? 1 : 2));
      new DataView(buf).setUint32(0, h.length, true);
      new Uint8Array(buf, 4, h.length).set(h);
      if (mu) { const o = new Uint8Array(buf, 4 + h.length, n); for (let i = 0; i < n; i++) o[i] = ulaw(pcm[i]); }
      else if (n) { const o = new Int16Array(buf, 4 + h.length, n); for (let i = 0; i < n; i++) { const v = pcm[i]; o[i] = v >= 1 ? 32767 : v <= -1 ? -32768 : v * 32767; } }
      if (this.open) { this.ws.send(buf); if (answered && !this.waitFrom) this.waitFrom = performance.now(); } else { this.queue.push(buf); if (answered) this.queueAnswered = true; }
    }
    postMessage(m) {
      if (m.type !== 'run') return; // the server has its own model
      if (m.kind === 'verify' || m.seg < 0) { this.send({ t: 'full', id: m.id, kind: m.kind, seg: m.seg, windows: m.windows }, m.audio); return; }
      const done = this.sent.get(m.seg) || 0;
      if (m.audio.length > done) { this.send({ t: 'chunk', seg: m.seg }, m.audio.subarray(done), false); this.sent.set(m.seg, m.audio.length); }
      while (this.sent.size > 8) this.sent.delete(this.sent.keys().next().value);
      this.send({ t: 'run', kind: m.kind, seg: m.seg, len: m.audio.length, whole: !!m.whole, cap: m.cap });
    }
    // streaming: more audio of the phrase being recited (the server reads it as it comes)
    sendChunk(seg, pcm, whole, cap, win, full) {
      // (the words expected next are optional: not sent while the connection is behind)
      const h = { t: 'chunk', seg, live: 1, whole: !!whole, cap }; if (win && !this.slow) h.win = win; if (full) h.full = 1;
      const total = (this.sent.get(seg) || 0) + pcm.length;
      this.send(h, pcm, total >= 8000); // (the server reads a phrase live from its first 0.5 s)
      this.sent.set(seg, total);
      while (this.sent.size > 8) this.sent.delete(this.sent.keys().next().value);
    }
    terminate() { this.ended = true; clearInterval(this.tick); try { this.ws.close(); } catch (e) { /* gone */ } }
  }
  // Where the speech server is: ?asr=wss://… (remembered; ?asr=off to stop), else the site's own server when
  // the page is served by one (it answers /health), else none (the model runs in the browser).
  let asrServer = null, reportTo = null, serverFixed = false;
  // A server announced on this site: a computer running Sabaq's server (server/start-public.js) publishes its
  // current public address in asr-url.json. That address changes whenever the computer's tunnel is renewed (after it
  // slept, for one), so it is looked up again whenever the server can't be reached, not only when the page opens.
  // Used only if the server answers. (A query that changes every time: GitHub Pages' cache could otherwise hand out
  // an address up to 10 minutes old.)
  // (the whole lookup, both requests, within `timeout`: a hung network must not hold anything up for longer)
  async function lookUpServer(timeout) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout);
    try {
      const a = await fetch('asr-url.json?t=' + Date.now(), { cache: 'no-store', signal: ctl.signal }).then(x => (x.ok ? x.json() : null)).catch(() => null);
      if (!a || !/^https:\/\//.test(a.url || '')) return null;
      const base = a.url.replace(/\/+$/, '');
      reportTo = base;
      const h = await fetch(base + '/health', { cache: 'no-store', mode: 'cors', signal: ctl.signal }).then(x => (x.ok ? x.json() : null)).catch(() => null);
      return h && h.ready ? base.replace(/^https/, 'wss') + '/asr' : null;
    } finally { clearTimeout(t); }
  }
  async function findServer() {
    try {
      const q = new URLSearchParams(location.search).get('asr');
      if (q) store.set('asrServer', q === 'off' ? '' : q);
      const saved = store.get('asrServer', null);
      if (saved !== null) { asrServer = saved || null; serverFixed = true; return; }
      if (IN_CLAUDE) { serverFixed = true; return; }
      const r = await fetch('health', { cache: 'no-store' }).catch(() => null);
      if (r && r.ok && /json/.test(r.headers.get('content-type') || '')) { asrServer = location.origin.replace(/^http/, 'ws') + location.pathname.replace(/[^/]*$/, '') + 'asr'; serverFixed = true; return; }
      // (a phone on a slow network can miss the first answer: one more try before settling for the slower in-browser
      // model, which then keeps looking: see probeForServer)
      const u = (await lookUpServer(5000)) || (await lookUpServer(7000));
      if (u) asrServer = u;
    } catch (e) { /* no server here */ }
  }
  const asrServerReady = findServer();

  // Short technical reports to the speech server's log (browser, microphone result, errors; never audio or words),
  // so a problem on someone's iPhone can be seen from the server. Off with ?report=off.
  const reportOff = /[?&]report=off/.test(location.search);
  function report(what, data) {
    if (reportOff) return;
    const base = asrServer ? asrServer.replace(/^ws/, 'http').replace(/\/asr$/, '') : reportTo || (location.protocol === 'https:' || location.hostname === 'localhost' ? location.origin + location.pathname.replace(/[^/]*$/, '') : null);
    if (!base) return;
    try {
      const body = JSON.stringify(Object.assign({ what, t: Math.round(performance.now()), ua: navigator.userAgent.slice(0, 160) }, data || {}));
      const url = base.replace(/\/+$/, '') + '/report';
      if (!(navigator.sendBeacon && navigator.sendBeacon(url, new Blob([body], { type: 'text/plain' })))) fetch(url, { method: 'POST', body, mode: 'cors', keepalive: true }).catch(() => {});
    } catch (e) { /* best effort */ }
  }
  // Recording for testing, only when asked for with ?record=1 (remembered; ?record=0 ends it): what the microphone
  // hears (16 kHz, as the speech model gets it) goes to the Sabaq speech server this page uses, in 5 s pieces, so a
  // session can be replayed through the app to find what went wrong. The server keeps it only if it was started with
  // RECORD=1. The screen says so while it records.
  const Rec = {
    on: (() => { const q = new URLSearchParams(location.search).get('record'); if (q === '1' || q === '0') store.set('record', q === '1'); return !!store.get('record', false); })(),
    sid: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), i: 0, t0: 0, parts: [], len: 0,
    add(f) {
      if (!this.on || !asrServer) return;
      if (!this.len) this.t0 = performance.now();
      const s = new Int16Array(f.length); for (let i = 0; i < f.length; i++) { const v = f[i]; s[i] = v >= 1 ? 32767 : v <= -1 ? -32768 : v * 32767; }
      this.parts.push(s); this.len += s.length;
      if (this.len >= 16000 * 5) this.flush();
    },
    flush() {
      if (!this.len || !asrServer) { this.parts = []; this.len = 0; return; }
      const a = new Int16Array(this.len); let o = 0; for (const p of this.parts) { a.set(p, o); o += p.length; }
      this.parts = []; this.len = 0;
      const base = asrServer.replace(/^ws/, 'http').replace(/\/asr$/, '');
      fetch(base + '/record?sid=' + this.sid + '&i=' + this.i++ + '&t=' + Math.round(this.t0), { method: 'POST', body: a.buffer, mode: 'cors', headers: { 'content-type': 'text/plain' } }).catch(() => {});
    },
  };
  if (Rec.on) {
    const b = document.createElement('div');
    b.textContent = '● Recording for testing (open with ?record=0 to stop)';
    b.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(6px + env(safe-area-inset-bottom,0px));z-index:50;font:600 11px/1.4 system-ui,sans-serif;padding:3px 9px;border-radius:9px;background:#b3261e;color:#fff;pointer-events:none;opacity:.85';
    document.body.appendChild(b);
  }
  window.addEventListener('error', e => report('error', { msg: String(e.message).slice(0, 200), at: (e.filename || '').split('/').pop() + ':' + e.lineno }));
  window.addEventListener('unhandledrejection', e => report('error', { msg: String(e.reason && (e.reason.message || e.reason)).slice(0, 200) }));
  asrServerReady.then(() => report('page', { server: asrServer, secure: window.isSecureContext, modelOk: MODEL_OK, ios: IS_IOS, kind: chooseKind(),
    worklet: typeof AudioWorkletNode === 'function', ctx: !!(window.AudioContext || window.webkitAudioContext), from: location.host }));

  // ---- Sabaq's own speech recognition: the microphone is recorded here, cut into phrases where the
  // reciter pauses, and each phrase is transcribed by Tarteel's Quran Whisper model in a worker.
  // While a phrase is still being recited, it is transcribed every ~1.2 s for live tracking.
  const SLOW_MS = +new URLSearchParams(location.search).get('slowms') || 5000; // (dev: ?slowms= tests the slow-device mode)
  const MIC = { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } };
  const ModelMic = {
    worker: null, ready: false, failed: false, files: {}, stream: null, src: null, node: null, sink: null,
    on: false, seg: 0, inSpeech: false, suspectAt: -1, inflightF: null, retries: 0, buf: [], len: 0, pre: [], preLen: 0, run: 0, silence: 0,
    floor: 0.004, busy: false, finals: [], partial: null, lastPartial: 0, rs: null, frame: [], frameLen: 0, ms: [],
    busyKind: '', slowCached: false, chunkCached: 7, busyP: false, unsent: [], unsentLen: 0, streamSeg: -1, inflightP: 0, srvStream: 0, lastLive: { seg: -1, len: 0 }, judging: null, busyF: false, lanes: 1, pendingFinal: new Set(), cutNow: false, earlyWait: null, costA: 1000, perSec: [], agree: { seg: -1, prev: [], done: 0, locked: [] }, judgedSeg: 0, threads: 1, chain: Promise.resolve(), audioOf: new Map(), verifyWait: null, frames: 0, level: 0, recent: [], voicedN: 0, ctx: null, nonzero: false, watch: 0, rebuilt: false,
    startId: 0, finding: 0, paused: false, pausedBy: { track: false, ctx: false }, lagging: false, lostAt: 0, lookedUp: false,

    loadPct() {
      let l = 0, t = 0;
      for (const k in this.files) { l += this.files[k].loaded; t += this.files[k].total; }
      return t ? Math.min(99, Math.round(l / t * 100)) : 0;
    },
    init(local, openMs) {
      if (this.worker) return;
      if (!local && asrServer) {
        this.remote = true;
        this.worker = new RemoteASR(asrServer, wasOpen => this.lost(wasOpen), { openMs });
        this.worker.onmessage = e => this.onMessage(e.data);
        this.worker.onLag = v => { this.lagging = v; renderStatus(); };
        return;
      }
      this.remote = false;
      // (said on screen, with Retry, unless no server is wanted: ?asr=off, or the claude.ai demo)
      if (!(serverFixed && !asrServer)) { this.showFallback(true); report('fallback', { server: asrServer }); }
      this.probeForServer();
      this.worker = new Worker('asr-worker.js', { type: 'module' });
      this.worker.onmessage = e => this.onMessage(e.data);
      this.worker.onerror = () => {
        // Under cross-origin isolation some browsers refuse the model's code (Safari): undo it and reload once
        let tried = false; try { tried = !!sessionStorage.getItem('sabaq-unisolate'); } catch (err) { tried = true; }
        if (self.crossOriginIsolated && navigator.serviceWorker && !tried) {
          try { sessionStorage.setItem('sabaq-unisolate', '1'); } catch (err) { /* fine */ }
          toast('Setting up the speech model for this browser…', 4000);
          navigator.serviceWorker.getRegistrations().then(rs => Promise.all(rs.map(r => r.unregister()))).finally(() => location.reload());
          return;
        }
        this.failed = true; toast('The speech model could not start in this browser. Try reloading the page.', 7000); this.stop();
      };
      const slowX = +(new URLSearchParams(location.search).get('asrslow') || 0);
      this.worker.postMessage({ type: 'load', slow: slowX > 1 ? slowX : 0 });
    },
    // The server connection dropped (a tunnel hiccup, the server restarting, the phone switching networks), or went
    // silent (see RemoteASR.watch). Reconnect first (the phrases heard meanwhile wait in the queue; the one in progress
    // is re-sent in full), each try given 2 s to open, the site asked once where the server is now; after 10 s in all
    // the slower model on the phone takes over, said on screen, and the server is tried again every 15 s.
    lost(wasOpen) {
      this.worker = null; this.ready = false; this.busy = false; this.busyKind = ''; this.busyP = this.busyF = false; this.inflightP = 0; this.lagging = false;
      this.streamSeg = -1; this.unsent = []; this.unsentLen = 0; this.lastLive = { seg: -1, len: 0 };
      if (this.verifyWait) { const w = this.verifyWait; this.verifyWait = null; w.f(null); }
      if (this.earlyWait) { const w = this.earlyWait; this.earlyWait = null; w.f(null); }
      if (this.reWait) { const w = this.reWait; this.reWait = null; w.f(null); }
      this.finals = this.finals.filter(j => j.seg >= 0); // (a check nobody waits for any more must not be sent later)
      if (this.inflightF && this.inflightF.seg >= 0) this.finals.unshift(this.inflightF);
      this.inflightF = null;
      const now = performance.now();
      if (!this.lostAt) { this.lostAt = now; this.lookedUp = false; }
      this.retries = (this.retries || 0) + 1;
      const left = 10000 - (now - this.lostAt);
      if (left > 400) {
        this.remote = true;
        if (this.retries === 1 && wasOpen) toast('Reconnecting to Sabaq\'s speech server…', 3000);
        clearTimeout(this.retryTimer);
        const wait = Math.min([300, 1000, 1500, 2000][Math.min(3, this.retries - 1)], left - 300);
        this.retryTimer = setTimeout(async () => {
          // (once, from the second try on: ask the site where the server is now, its address may have changed)
          if (!serverFixed && this.retries >= 2 && !this.lookedUp) {
            this.lookedUp = true;
            const t = Math.max(500, Math.min(2000, 10000 - (performance.now() - this.lostAt) - 500));
            const u = await lookUpServer(t); if (u) asrServer = u;
          }
          if (!this.worker && this.remote) this.init(false, Math.max(500, Math.min(2000, 10000 - (performance.now() - this.lostAt))));
        }, Math.max(0, wait));
        renderStatus(); return;
      }
      this.retries = 0; this.lostAt = 0; this.remote = false; this.pendingFinal.clear();
      report('server-lost', { server: asrServer });
      toast('Can\'t reach Sabaq\'s speech server. Using the slower model on this phone for now; Sabaq switches back when the server returns.', 7000);
      this.init(true); renderStatus();
    },
    // On the slower in-browser model: look for the speech server every 15 s (at its address, or at the one the site
    // publishes now) and switch to it between phrases.
    probeForServer() {
      clearInterval(this.probeTimer);
      if (serverFixed && !asrServer) return; // (?asr=off, or the claude.ai demo)
      this.probeTimer = setInterval(() => { if (this.remote) clearInterval(this.probeTimer); else this.tryServer(false); }, 15000);
    },
    // The line under the status while the phone's model reads instead of the server
    showFallback(on) { const n = $('fallbackNote'); if (n) n.hidden = !on; },
    // Retry: look for the server now. Mid-phrase too (the phrase is sent to the server again in full, as after a
    // reconnect), once the phone's model has finished the reading it is doing (up to 10 s).
    async retryNow() {
      const b = $('fallbackRetry');
      if (b) { b.disabled = true; b.textContent = 'Trying…'; }
      try {
        for (let i = 0; i < 33 && this.busy && !this.remote; i++) await new Promise(r => setTimeout(r, 300));
        if (!(await this.tryServer(true)) && !this.remote) toast('Sabaq\'s fast server still cannot be reached.', 3000);
      } finally { if (b) { b.disabled = false; b.textContent = 'Retry'; } }
    },
    // One look for the server (every 15 s between phrases, or now from Retry). True if it switched to the server.
    async tryServer(now) {
      if (this.remote || this.probing) return false;
      if (now ? this.busy : this.inSpeech || this.busy || this.finals.length) return false;   // (not in the middle of a phrase)
      this.probing = true;
      try {
        let u = null;
        if (asrServer) {
          const base = asrServer.replace(/^ws/, 'http').replace(/\/asr$/, ''), ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 5000);
          const h = await fetch(base + '/health', { cache: 'no-store', mode: 'cors', signal: ctl.signal }).then(x => (x.ok ? x.json() : null)).catch(() => null);
          clearTimeout(t); if (h && h.ready) u = asrServer;
        }
        if (!u && !serverFixed) u = await lookUpServer(5000);
        if (!u || this.remote || (now ? this.busy : this.inSpeech || this.busy || this.finals.length)) return false;
        asrServer = u;
        clearInterval(this.probeTimer);
        try { this.worker && this.worker.terminate(); } catch (e) { /* gone */ }
        this.worker = null; this.ready = false; this.busy = false; this.init();
        this.showFallback(false);
        toast('Connected to Sabaq\'s speech server.', 2500);
        report('server-back', { server: asrServer, retry: now ? 1 : undefined });
        return true;
      } finally { this.probing = false; }
    },
    onMessage(m) {
      if (m.type === 'bye') return; // the server is restarting: its closing connection starts the reconnect
      if (m.type === 'progress') {
        if (m.total) this.files[m.file] = { loaded: m.loaded, total: m.total };
        if (this.on) renderStatus();
      } else if (m.type === 'ready') {
        if (this.remote) this.showFallback(false);
        this.updateSpeed(); this.ready = true; this.retries = 0; this.lostAt = 0; this.threads = m.threads || 1; this.lanes = m.lanes || 1; this.srvStream = m.stream || 0; this.inflightP = 0; this.models = m.models || null; this.canScore = !!m.score; this.canTrack = !!m.track; this.winBase = -1; if (m.warm) this.costA = m.warm; renderStatus(); this.pump();
      } else if (m.type === 'error') {
        this.failed = true;
        toast('Could not download the speech model. Check the connection and tap the mic again.', 6000);
        this.worker.terminate(); this.worker = null; this.stop();
      } else if (m.type === 'result' && m.kind === 'track') {
        // where the server's frame-by-frame following puts the reciter in the expected words (its own lane: no
        // reading of ours was waiting for it)
        if (m.track && m.seg === this.seg) { this.track = { seg: m.seg, base: m.track.base, w: m.track.w, begun: m.track.begun, excess: m.track.excess, at: performance.now() }; render(false); }
        if (window.__asrLog) window.__asrLog.push({ kind: 'track', seg: m.seg, at: performance.now(), text: m.track ? 'base ' + m.track.base + ' w ' + m.track.w + (m.track.begun ? ' begun' : '') + ' excess ' + m.track.excess + ' ms ' + m.ms + ' (cursor ' + lastCursor + ')' : 'no track' }); // dev-only
      } else if (m.type === 'result') {
        if (this.twoLanes()) { if (m.kind === 'partial') { this.inflightP = Math.max(0, this.inflightP - 1); this.busyP = this.inflightP >= this.maxP(); } else { this.busyF = false; this.busyKind = ''; } this.busy = this.busyP || this.busyF; }
        else { this.busy = false; this.busyKind = ''; }
        if (m.ms && m.kind !== 'score') {
          this.ms.push(m.ms); if (this.ms.length > 8) this.ms.shift();
          // cost of a reading ~ a (fixed: the model always hears 30 s) + b per second of audio (writing it out)
          if (m.secs > 1.5) { this.perSec.push(Math.max(0, (m.ms - this.costA) / m.secs)); if (this.perSec.length > 6) this.perSec.shift(); }
        }
        // (a live reading the server replaced by a newer one; or one older than a reading already used)
        if (m.dropped) { this.pump(); return; }
        if (m.kind === 'partial' && m.len != null) {
          if (m.seg === this.lastLive.seg && m.len <= this.lastLive.len) { this.pump(); return; }
          this.lastLive = { seg: m.seg, len: m.len };
        }
        if (m.kind !== 'partial') this.inflightF = null;
        let d = null;
        if (m.kind === 'partial' && m.cap != null) { const rx = performance.now(); d = { seg: m.seg, rx, e2e: rx - m.cap, wait: m.wait, ms: m.ms, net: rx - m.cap - (m.wait || 0) - (m.ms || 0) }; }
        if (window.__asrLog) window.__asrLog.push({ kind: m.kind, seg: m.seg, ms: m.ms, secs: m.secs, at: performance.now(), text: m.text + (m.gap != null ? '  (gap ' + m.gap.toFixed(2) + ')' : '') }); // dev-only test log
        if (m.kind === 'final') this.chain = this.chain.then(() => this.judge(m.text, m.seg)).catch(() => {});
        // (a check's answer goes only to the check that asked: one given up on (timed out) is ignored when it comes)
        else if (m.kind === 'verify' || m.kind === 'verifyc' || m.kind === 'score') {
          // (the early word check on a phrase still being recited has its own slot: it never takes a phrase's answer)
          const ew = this.earlyWait, rw = this.reWait, w = this.verifyWait;
          if (ew && m.id != null && m.id === ew.id) { this.earlyWait = null; ew.f(m.error ? null : m.costs); }
          else if (rw && m.id != null && m.id === rw.id) { this.reWait = null; rw.f(m.error ? null : m.costs); }
          else if (w && (m.id == null || m.id === w.id)) { this.verifyWait = null; w.f(m.kind === 'score' ? (m.error ? null : m.costs) : m.text); }
        }
        else {
          const whole = m.whole != null ? !!m.whole : this.partialWhole, gap = m.gap;
          // (two lanes: the earlier phrase may not be judged yet, or is being double-checked; its words come
          // first, so this one only moves the highlight for now, at once, and locks nothing in)
          if ([...this.pendingFinal].some(x => x < m.seg) || (this.judging != null && this.judging < m.seg)) { if (!m.skip) this.peek(m.text, m.seg, whole, gap); }
          else this.chain = this.chain.then(() => { this.live(m.text, m.seg, whole, gap, m.skip, m.len); if (d) { d.align = performance.now() - d.rx; Diag.pending = d; render(false); } }).catch(() => {});
        }
        this.updateSpeed(); this.showSpeed();
        this.pump();
        if (!this.on && !this.busy && !this.finals.length) settle();
      }
    },
    // The microphone is asked for at once, inside the tap (where Safari is surest to allow it), while the speech server
    // is still being looked for: what is recited meanwhile is kept (each phrase waits in the queue lost() also uses) and
    // read as soon as the server answers. A tap while it starts cancels it: every await below checks that this start is
    // still the latest (startId, raised by start() and stop()), and a stale one stops the microphone it was given.
    async start() {
      const a = audio(); // inside the tap: lets the qari play later (iPhone)
      if (!a) { toast('Audio is not available in this browser.', 4000); return; }
      const id = ++this.startId;
      setMic('starting');
      let mic;
      qfixSession();
      try { mic = navigator.mediaDevices.getUserMedia(MIC); } catch (err) { mic = Promise.reject(err); }
      // (the server: connected to as soon as it is known, while the microphone starts, as before; until it answers,
      // the phrases wait, and the status says so)
      this.findServerForStart().then(() => { if (id === this.startId) { this.init(); renderStatus(); } });
      let stream;
      try { stream = await mic; }
      catch (err) {
        if (id !== this.startId) return;
        setMic('idle');
        report('mic-failed', { name: err && err.name, msg: String(err && err.message).slice(0, 160) });
        toast(IS_IOS ? 'Microphone blocked. Allow it for this site: Settings › Safari › Microphone, then reload.'
          : 'Microphone access was blocked. Allow it in the browser and try again.', 7000);
        return;
      }
      if (id !== this.startId) { stream.getTracks().forEach(t => t.stop()); return; } // (stopped, or started again, meanwhile)
      this.stream = stream;
      this.on = true; this.inSpeech = false; this.buf = []; this.len = 0; this.pre = []; this.preLen = 0; this.run = 0; this.silence = 0; fillTimer(true);
      this.frame = []; this.recent = []; this.frames = 0; this.level = 0; this.rebuilt = false; this.pausedBy = { track: false, ctx: false }; this.paused = false;
      this.watchTrack(stream);
      const ok = await this.connect(a, stream);
      if (!ok || id !== this.startId) { stream.getTracks().forEach(t => t.stop()); return; }
      setMic('listening');
      this.meter();
      clearInterval(this.diagTimer);
      this.diagTimer = setInterval(() => { if (!this.on) { clearInterval(this.diagTimer); return; } if (Diag.rows.length) report('timing', Object.assign(Diag.summary(), { wps: +wordsPerSec().toFixed(2), remote: !!this.remote })); }, 30000);
      setTimeout(() => report('mic', { capture: this.capture, rate: this.rate, ctx: this.ctx && this.ctx.state, frames: this.frames, level: +this.level.toFixed(4), remote: !!this.remote, ready: this.ready, server: asrServer }), 4000);
    },
    // where the speech server is, for a start: the page's own lookup (up to 4 s), or, if it found none (the server was
    // restarting, say), one more look (up to 5 s), switching to the server if it is back
    // (finding counts the lookups still running: a start, stopped and started again, can have two)
    async findServerForStart() {
      this.finding++;
      try {
        await Promise.race([asrServerReady, new Promise(r => setTimeout(r, 4000))]);
        if (!asrServer) { await Promise.race([findServer(), new Promise(r => setTimeout(r, 5000))]); if (asrServer && this.worker && !this.remote) { try { this.worker.terminate(); } catch (e) { /* gone */ } this.worker = null; this.ready = false; } }
      } finally { this.finding--; }
    },
    // The phone can take the microphone away for a while (a call, Siri, another app recording): its track is then
    // "muted", or the audio engine "interrupted". The status says so, and Sabaq carries on when it comes back.
    watchTrack(stream) {
      for (const t of stream.getAudioTracks()) {
        t.onended = () => { if (this.on && this.stream === stream) { toast('The microphone stopped.', 4000); this.stop(); } };
        t.onmute = () => { if (this.on && this.stream === stream) { this.setPaused('track', true); report('mic-muted', { visible: document.visibilityState }); } };
        t.onunmute = () => { if (this.stream === stream) this.setPaused('track', false); };
      }
    },
    setPaused(by, on) {
      this.pausedBy[by] = on;
      if (by === 'ctx' && !on && document.visibilityState === 'visible') this.checkMuted();
      const p = !!(this.pausedBy.track || this.pausedBy.ctx);
      if (p === this.paused) return;
      this.paused = p;
      if (p && this.inSpeech) this.endSegment(); // (the phrase heard so far is judged now, not glued to what comes after)
      if (!p) { this.frames = 0; clearTimeout(this.watch); this.watch = setTimeout(() => this.check(), 2000); }
      if (window.__asrLog) window.__asrLog.push({ kind: 'mic', seg: this.seg, at: performance.now(), text: (p ? 'paused by ' : 'back from ') + by }); // dev-only
      renderStatus();
    },
    // A new microphone track, when the phone has kept the old one muted for 3 s after Sabaq came back to the screen
    async newTrack() {
      const id = this.startId, old = this.stream;
      let s;
      try { s = await navigator.mediaDevices.getUserMedia(MIC); }
      catch (e) { if (id === this.startId && this.on) { toast('The microphone is still paused. Tap the mic to carry on.', 5000); this.stop(); } return; }
      if (id !== this.startId || !this.on || this.stream !== old) { s.getTracks().forEach(t => t.stop()); return; }
      if (this.inSpeech) this.endSegment();
      this.stream = s; this.watchTrack(s);
      if (old) old.getTracks().forEach(t => t.stop());
      this.pausedBy.track = false;
      report('mic-renewed', {});
      const ok = await this.connect(this.ctx && this.ctx.state !== 'closed' ? this.ctx : audio(), s);
      if (ok) this.setPaused('track', false);
    },
    // iPhone Safari pauses the microphone (and may close the connection) when the page goes to the background or
    // the screen locks. Going away: the phrase being heard is finished now (so it is judged, not glued to what
    // comes after). Coming back: the audio is resumed and checked; a microphone the system took away needs a tap,
    // and one it still keeps muted 3 s later is asked for again.
    onVisibility() {
      if (!this.on) return;
      if (document.visibilityState === 'hidden') { if (this.inSpeech) this.endSegment(); return; }
      const tr = this.stream && this.stream.getAudioTracks()[0];
      if (!tr || tr.readyState === 'ended') { toast('The microphone paused while Sabaq was in the background. Tap the mic to carry on.', 5000); this.stop(); return; }
      if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
      if (this.remote && !this.worker) this.init();
      this.frames = 0; this.rebuilt = false; clearTimeout(this.watch); this.watch = setTimeout(() => this.check(), 2000);
      this.checkMuted();
    },
    // (on screen, with the audio running, and the track still muted 3 s later: ask for a new one)
    checkMuted() {
      clearTimeout(this.muteTimer);
      const tr = this.stream && this.stream.getAudioTracks()[0];
      if (!tr || !tr.muted) return;
      this.muteTimer = setTimeout(() => { const t = this.stream && this.stream.getAudioTracks()[0]; if (this.on && t === tr && t.muted && document.visibilityState === 'visible') this.newTrack(); }, 3000);
    },
    // mic -> processor (kept running through a silent gain) -> 16 kHz frames. False if the microphone was stopped (or
    // replaced) meanwhile: nothing is connected then.
    async connect(a, stream = this.stream) {
      this.unhook(a); // (what the old microphone was connected to, except the audio engine it is connected to again)
      this.ctx = a;
      if (a.state !== 'running') { try { await a.resume(); } catch (e) { /* tried */ } }
      if (!this.on || this.stream !== stream) return false;
      a.onstatechange = () => {
        if (this.ctx !== a || a.state === 'closed') return;
        // (Safari: "interrupted" while the phone has the audio, e.g. a call; back to "running" when it is given back)
        if (this.on) this.setPaused('ctx', a.state === 'interrupted');
        if (this.on && a.state !== 'running') a.resume().catch(() => {});
      };
      this.src = a.createMediaStreamSource(stream);
      this.sink = a.createGain(); this.sink.gain.value = 0;
      // (the microphone runs at the device's rate, usually 48 kHz on iPhone, 44.1 or 48 kHz elsewhere, lower over
      // some Bluetooth headsets: it is converted to the 16 kHz the model was trained on. Above ~19 kHz, sound above
      // 7 kHz is first filtered out (a 4th-order low-pass), so "s"/"sh" hiss can't fold into the speech band)
      const fsIn = a.sampleRate, w = 2 * Math.PI * 7600 / fsIn, cw = Math.cos(w);
      const sec = Q => { const al = Math.sin(w) / (2 * Q), a0 = 1 + al; return { b0: (1 - cw) / 2 / a0, b1: (1 - cw) / a0, b2: (1 - cw) / 2 / a0, a1: -2 * cw / a0, a2: (1 - al) / a0 }; };
      this.rs = { ratio: fsIn / 16000, pos: 0, acc: 0, n: 0, last: 0, s1: 0, s2: 0, t1: 0, t2: 0,
        lp: fsIn > 19000 ? [sec(0.5412), sec(1.3066)] : null };   // (4th-order Butterworth: flat to ~6 kHz)
      this.rate = fsIn;
      this.nonzero = false; this.frames = 0;
      // An AudioWorklet hands the audio over every ~21 ms on the audio thread (nothing is lost while the page is
      // busy); the older ScriptProcessor only every ~85 ms. The older one stays as the fallback.
      this.node = null;
      if (!this.noWorklet && a.audioWorklet && typeof AudioWorkletNode === 'function') {
        try {
          if (!a.__sabaqCap) {
            const code = 'class C extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(1024);this.n=0}process(i){const c=i[0]&&i[0][0];if(c){for(let k=0;k<c.length;k++){this.b[this.n++]=c[k];if(this.n===1024){this.port.postMessage(this.b,[this.b.buffer]);this.b=new Float32Array(1024);this.n=0}}}return true}}registerProcessor("sabaq-cap",C);';
            const url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
            await a.audioWorklet.addModule(url); URL.revokeObjectURL(url); a.__sabaqCap = true;
          }
          if (!this.on || this.stream !== stream) return false; // (stopped while the capture code loaded)
          this.node = new AudioWorkletNode(a, 'sabaq-cap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
          this.node.port.onmessage = e => this.onAudio(e.data);
          this.capture = 'worklet';
        } catch (e) { this.node = null; }
      }
      if (!this.on || this.stream !== stream || !this.src) return false;
      if (!this.node) {
        this.node = a.createScriptProcessor(4096, 1, 1); // (2048 drops audio on a busy slow phone)
        this.node.onaudioprocess = e => this.onAudio(e.inputBuffer.getChannelData(0));
        this.capture = 'script';
      }
      this.src.connect(this.node); this.node.connect(this.sink); this.sink.connect(a.destination);
      // iPhone: the audio engine can come up "interrupted" or deliver only silence once the mic switches it
      // to recording. If no real sound arrives within 2 s, rebuild the path once in a fresh audio context
      // (allowed without a tap while the microphone is in use).
      clearTimeout(this.watch);
      this.watch = setTimeout(() => this.check(), 2000);
      return true;
    },
    async check() {
      if (!this.on) return;
      // audio is flowing (a silent room can be true digital silence with noise suppression on)
      if (this.frames > 0 && this.ctx.state === 'running') return;
      report('mic-silent', { capture: this.capture, ctx: this.ctx && this.ctx.state, frames: this.frames, rebuilt: this.rebuilt });
      if (this.rebuilt) { toast('The microphone is not sending sound. Close other apps using it, then tap the mic again.', 6000); return; }
      this.rebuilt = true;
      this.noWorklet = true; // (the rebuild uses the older, proven capture path)
      this.unhook();
      const C = window.AudioContext || window.webkitAudioContext;
      let fresh = null; try { fresh = new C(); } catch (e) { /* none */ }
      if (fresh) await this.connect(fresh);
    },
    unhook(keep) {
      try { if (this.node) { this.node.onaudioprocess = null; if (this.node.port) this.node.port.onmessage = null; this.node.disconnect(); } if (this.src) this.src.disconnect(); if (this.sink) this.sink.disconnect(); } catch (e) { /* gone */ }
      if (this.ctx && this.ctx !== actx && this.ctx !== keep && this.ctx.state !== 'closed') { const c = this.ctx; c.onstatechange = null; c.close().catch(() => {}); }
      this.src = this.node = this.sink = null;
    },
    // the mic button's ring follows the voice, so the reciter can see they are being heard
    meter() {
      const b = $('micBtn');
      const tick = () => {
        if (!this.on) { b.style.removeProperty('--lvl'); return; }
        const v = Math.min(1, Math.max(0, Math.log10(Math.max(this.level, 1e-4) / Math.max(this.floor * 2, 0.002)) / 1.2));
        b.style.setProperty('--lvl', v.toFixed(2));
        b.dataset.hear = this.inSpeech ? '1' : '0';
        this.level *= 0.8;
        setTimeout(tick, 60);
      };
      tick();
    },
    stop() {
      this.startId++; // (a start still waiting for the microphone is cancelled: it stops what it is given)
      if (this.inSpeech) this.endSegment();
      Rec.flush();
      this.on = false; this.paused = false; this.pausedBy = { track: false, ctx: false }; fillTimer(false);
      clearTimeout(this.watch); clearTimeout(this.muteTimer);
      this.unhook();
      $('micBtn').dataset.hear = '0';
      if (this.stream) this.stream.getTracks().forEach(t => t.stop());
      this.stream = this.src = this.node = this.sink = null;
      setMic('idle');
      if (!this.busy && !this.finals.length) settle();
    },
    // resample to 16 kHz (averaging the input samples that fall in each output sample) in 20 ms frames
    onAudio(input) {
      if (!this.on) return;
      if (!this.nonzero) for (let i = 0; i < input.length; i += 64) if (input[i] !== 0) { this.nonzero = true; break; }
      const rs = this.rs, f = rs.lp;
      const out = v => { this.frame.push(v); if (this.frame.length === 320) { this.onFrame(Float32Array.from(this.frame)); this.frame = []; } };
      for (let i = 0; i < input.length; i++) {
        let x = input[i];
        if (f) {
          const g = f[0], h = f[1];
          let y = g.b0 * x + rs.s1; rs.s1 = g.b1 * x - g.a1 * y + rs.s2; rs.s2 = g.b2 * x - g.a2 * y; x = y;
          y = h.b0 * x + rs.t1; rs.t1 = h.b1 * x - h.a1 * y + rs.t2; rs.t2 = h.b2 * x - h.a2 * y; x = y;
        }
        if (rs.ratio < 1) { // (fewer than 16000 samples a second: fill in between them)
          while (rs.pos < 1) { out(rs.last + (x - rs.last) * rs.pos); rs.pos += rs.ratio; }
          rs.pos -= 1; rs.last = x; continue;
        }
        rs.acc += x; rs.n++;
        rs.pos += 1;
        if (rs.pos >= rs.ratio) { rs.pos -= rs.ratio; out(rs.acc / rs.n); rs.acc = 0; rs.n = 0; }
      }
    },
    // voice activity: a phrase starts on 60 ms of sound above the noise floor and ends after 650 ms of quiet
    onFrame(f) {
      Rec.add(f);
      if (Qari.gated()) {
        // the qari is speaking: drop what the mic hears (and forget words of the dropped phrase already used)
        if (this.inSpeech || this.len) phraseSkip = 0;
        this.inSpeech = false; this.buf = []; this.len = 0; this.pre = []; this.preLen = 0; this.run = 0; this.partial = null;
        this.unsent = []; this.unsentLen = 0;
        return;
      }
      let e = 0; for (let i = 0; i < f.length; i++) e += f[i] * f[i];
      const rms = Math.sqrt(e / f.length);
      this.frames++; this.level = Math.max(rms, this.level * 0.85);
      // Noise floor = the quietest moment of the last ~3 s, so a fan, an air conditioner or a noisy room
      // raises it (the old floor only learned from quiet frames and could get stuck "always speaking").
      this.recent.push(rms); if (this.recent.length > 150) this.recent.shift();
      // (frozen while a phrase is heard: the gaps between words are not the room, and a raised floor would
      // cut off soft word endings; it may still go down)
      if (this.frames % 10 === 0) {
        let mn = Infinity; for (const v of this.recent) if (v < mn) mn = v;
        if (!this.inSpeech || mn < this.floor) this.floor = Math.max(0.0008, mn);
      }
      const thr = Math.max(0.006, this.floor * 3);
      const voiced = rms > thr;
      if (voiced && !Qari.gated()) this.voiceAt = performance.now();
      if (!this.inSpeech) {
        this.pre.push(f); this.preLen += f.length;
        while (this.preLen > 16000 * 0.35) this.preLen -= this.pre.shift().length;
        this.run = voiced ? this.run + 1 : 0;
        if (this.run >= 3) {
          if (window.__asrLog) window.__asrLog.push({ kind: "vad", seg: this.seg + 1, at: performance.now(), text: "speech start (" + this.capture + "), pre " + (this.preLen / 16000).toFixed(2) + "s, ctx " + (this.ctx && this.ctx.baseLatency) + " out " + (this.ctx && this.ctx.outputLatency) }); // dev-only
          this.inSpeech = true; this.seg++; this.silence = 0; this.voicedN = this.run; this.lastPartialLen = 0;
          this.buf = this.pre; this.len = this.preLen; this.pre = []; this.preLen = 0;
          this.lastPartial = performance.now();
          // (a phrase is streamed from its first sample, or not at all: the server must have it whole)
          this.streamSeg = this.streaming() ? this.seg : -1;
          if (this.streamSeg >= 0) { this.unsent = this.buf.slice(); this.unsentLen = this.len; }
        }
        return;
      }
      this.buf.push(f); this.len += f.length;
      if (voiced) this.voicedN++;
      this.silence = voiced ? 0 : this.silence + 20;
      // streaming to the server: every 40 ms of audio (the server reads it whenever its model is free)
      if (this.streamSeg === this.seg && this.streaming()) {
        this.unsent.push(f); this.unsentLen += f.length;
        if (this.unsentLen >= 640 && this.silence < 650) {
          const out = new Float32Array(this.unsentLen); let o = 0;
          for (const b of this.unsent) { out.set(b, o); o += b.length; }
          this.unsent = []; this.unsentLen = 0;
          // (with the phrase's first piece: the words expected from where the phrase began, so the server can follow
          // the reciter through them frame by frame)
          // (the words expected next, from two before the highlight, whenever the highlight moved: the server follows
          // the reciter through them frame by frame)
          let win = null;
          const wb = this.canTrack && T.c >= 0 && lastCursor >= 0 && lastCursor < M.N && T.stopped < 0 ? Math.max(0, lastCursor - 2) : -1;
          if (wb >= 0 && (wb !== this.winBase || this.winSeg !== this.seg)) { this.winBase = wb; this.winSeg = this.seg; win = { base: wb, words: M.keys.slice(wb, wb + 20) }; }
          const full = this.wantFull === this.seg; if (full) this.wantFull = -1;
          this.worker.sendChunk(this.seg, out, this.silence >= 100, Math.round(performance.now()), win, full);
        }
      }
      if (this.silence >= 650) { this.endSegment(); return; }
      // (streaming to the server: after 7 s only at a real pause, 300 ms: at fast recitation a 160 ms gap can fall
      // between two words of one breath, leaving a word alone in a sliver of audio that both models mishear)
      // A long phrase is cut sooner (the small model drops the last words of long phrases): after 7 s at a
      // short pause between words (160 ms, longer than the stops inside a word), after 14 s at a 100 ms
      // pause (never inside a fading word ending), and at 25 s regardless.
      // (an early cut waits for the next short gap between words: cutting inside a word garbles it, and both
      // readings would then hear the same garble. It never cuts without a gap: a word split by the cut was taken for a
      // mistake. A reciter who carries on with no gap is stopped by the early word check instead (see live))
      const cutGap = this.cutNow && this.silence >= 160;
      if (cutGap || (this.len >= 16000 * this.chunkSecs() && this.silence >= (this.streaming() ? 300 : 160)) || (this.len >= 16000 * 14 && this.silence >= 100) || this.len >= 16000 * 25) {
        this.cutNow = false;
        this.endSegment(); this.inSpeech = true; this.seg++; this.silence = 0; this.lastPartial = performance.now(); this.lastPartialLen = 0;
        this.streamSeg = this.streaming() ? this.seg : -1;
        // 12 s without a pause may be room noise, not recitation: let the floor learn the last 3 s
        let mn = Infinity; for (const v of this.recent) if (v < mn) mn = v; this.floor = Math.max(0.0008, mn);
        return;
      }
      // live reading of the phrase so far, whenever the model is free (on a slow phone that is back to back);
      // not in a long pause that may be the end of the phrase, so the final reading never waits behind one.
      // The best moment is the short pause between two words (the last word is then complete): read there too.
      const fast = this.remote && this.srvStream >= 2;
      const due = this.silence < 200 && performance.now() - this.lastPartial > (fast ? 80 : this.remote ? (this.costA < 150 ? 120 : 200) : 500);
      const gap = this.silence >= 100 && this.silence < 300;
      if (!(this.streamSeg === this.seg && this.streaming()) && (this.twoLanes() ? !this.busyP : (!this.busy && !this.finals.length)) && !this.slowDevice() && (due || gap) && this.len > (this.lastPartialLen || 0) + (fast ? 1280 : 3200) && this.len > 16000 * (fast ? 0.5 : this.remote ? 0.6 : 1.2)) {
        this.lastPartial = performance.now(); this.lastPartialLen = this.len;
        // (if the audio so far ends in a short pause, its last word is complete: the reading keeps it)
        this.partial = { kind: 'partial', seg: this.seg, audio: this.join(), whole: this.silence >= 100, cap: Math.round(performance.now()) };
        this.pump();
      }
    },
    join() {
      const out = new Float32Array(this.len); let o = 0;
      for (const b of this.buf) { out.set(b, o); o += b.length; }
      return out;
    },
    endSegment() {
      // keep the whole phrase, including the quiet end: soft final syllables (a fading madd) live there
      const audioSeg = this.join();
      const voicedN = this.voicedN; this.voicedN = 0;
      this.unsent = []; this.unsentLen = 0;
      this.inSpeech = false; this.buf = []; this.len = 0; this.silence = 0; this.partial = null;
      // a click, a cough or a door is not a phrase: at least 0.2 s of clear sound
      if (audioSeg.length > 16000 * 0.25 && voicedN >= 10) {
        this.audioOf.set(this.seg, audioSeg); if (this.audioOf.size > 6) this.audioOf.delete(this.audioOf.keys().next().value);
        (this.endAt = this.endAt || new Map()).set(this.seg, performance.now()); if (this.endAt.size > 6) this.endAt.delete(this.endAt.keys().next().value);
        this.pendingFinal.add(this.seg);
        this.finals.push({ kind: 'final', seg: this.seg, audio: audioSeg.slice() }); this.pump();
      }
    },
    // A live reading of the phrase so far (re-read every moment while the reciter is speaking). Its last word
    // is dropped (the audio may end mid-word). Words that are simply the right words are locked in (tracked
    // for good) at once: nothing to judge, so no risk of a false mistake. Anything that looks wrong waits for
    // the phrase's final reading and its double-check (two live readings of the same audio often share a
    // garbled word, so their agreeing proves nothing). The rest is shown as a preview.
    // skip: the reading covers only the end of a long phrase (the server reads its last 6 s): it is placed where it
    // joins the words already locked in (at least two of them found in it), or not used
    // len: how much of the phrase's audio the reading heard (samples), for the early word check
    // A 5 s window that cannot be joined to the words locked in (a slow, jittery link: the readings in between came
    // late or not at all) still keeps the highlight moving, as a preview only, when at least 3 of its words in a row
    // match the words expected next, at one place only within the next 12. Nothing locks in from it (the whole
    // reading asked for meanwhile decides, as before), and it never moves the highlight back.
    loosePreview(words) {
      if (T.c < 0 || T.stopped >= 0 || T.c >= M.N || words.length < 3) return;
      const same = (a, b) => a === b || E.sim(a, b) >= 0.7;
      const places = new Map();   // (where the window sits on the text, T.c + k - i: its longest run of matches)
      for (let k = 0; k < 12 && T.c + k < M.N; k++) for (let i = 0; i < words.length; i++) {
        let m = 0; while (i + m < words.length && T.c + k + m < M.N && same(words[i + m], M.keys[T.c + k + m])) m++;
        if (m >= 3) { const d = T.c + k - i, e = T.c + k + m; if (!places.has(d) || places.get(d) < e) places.set(d, e); }
      }
      if (places.size !== 1) return;
      const end = Math.min(M.N, [...places.values()][0]), view = P || T;
      if (end <= view.c || end - T.c > 14) return;
      const Q = T.clone(); Q.strict = false; Q.feed(M.keys.slice(T.c, end));
      if (Q.c <= view.c || Q.events.some(e => e.type === 'stop' || e.type === 'mistake')) return;
      if (window.__asrLog) window.__asrLog.push({ kind: 'live', seg: this.seg, at: performance.now(), text: 'unjoined window: preview to ' + Q.c + ' (was ' + view.c + ')' }); // dev-only
      P = Q; render();
    },
    live(text, seg, whole, gap, skip, len) {
      if (seg <= this.judgedSeg) return;
      const all = E.tokenize(text), tail = whole ? null : all[all.length - 1] || null;
      let words = whole ? all : all.slice(0, -1);
      const A = this.agree.seg === seg ? this.agree : (this.agree = { seg, prev: [], done: 0, locked: [], fulls: 0 });
      let joinAt = -1;
      if (skip) {
        // where the last two words of `base` are in this reading, or -1. Words can repeat within 5 s (a refrain, as in
        // ar-Rahman): with `here`, the place after which the reading goes on with the word you are at wins.
        const same = (a, b) => a === b || E.sim(a, b) >= 0.7;
        const ends = (base, here) => {
          const n = base.length; if (n < 2) return -1;
          let last = -1;
          for (let j = words.length; j >= 2; j--) {
            if (!same(words[j - 1], base[n - 1]) || !same(words[j - 2], base[n - 2])) continue;
            if (!here) return j;
            if (last < 0) last = j;
            if (j < words.length && T.c >= 0 && T.c < M.N && same(words[j], M.keys[T.c])) return j;
          }
          return last;
        };
        joinAt = ends(A.locked, true);
        if (joinAt < 0) {
          // (the words locked in are not in these 5 s (a long pause inside the phrase), or too few are locked in (the
          // place not found yet, or a move the final reading will judge): the last whole reading of the phrase,
          // joined to these words, gives the phrase so far)
          const B = A.prev;
          for (let i = B.length; i >= Math.max(2, B.length - 4); i--) { const j = ends(B.slice(0, i), false); if (j >= 0) { words = B.slice(0, i).concat(words.slice(j)); skip = 0; break; } }
          // (not even that: the server is asked to read the whole phrase once, not again until that reading came back)
          if (skip) { const key = A.locked.length + '/' + A.fulls; if (A.askedFull !== key) { A.askedFull = key; this.wantFull = seg; } this.loosePreview(words); return; }
          A.prev = words;
        }
      } else { A.prev = words; A.fulls++; }
      this.tailNow = tail ? { seg, w: tail, at: performance.now(), n: this.tailNow && this.tailNow.seg === seg && this.tailNow.w === tail ? this.tailNow.n + 1 : 1 } : null;
      // Readings of the same phrase don't always start alike (one may add or drop a garbled first word), so
      // where the locked-in words end is found by matching them, never by counting.
      const start0 = skip ? joinAt : alignAfter(words, A.locked);
      const start = start0 >= 0 ? start0 : Math.min(A.locked.length, words.length); // (not found: by position)
      let n = start;
      // (only words the tracker has confirmed: the last word or two still wait for what follows them, and
      // locking those in could lock in a garbled word before it is judged)
      // (before your place is found, one try: each try searches the whole Quran, and nothing locks in until then)
      for (let j = words.length; j > n; j--) { const ok = cleanFeed(words.slice(start, j)); if (ok > 0) { n = start + ok; break; } if (T.c < 0) break; }
      if (window.__asrLog) window.__asrLog.push({ kind: 'live', seg, at: performance.now(), text: 'locked ' + start + '->' + n + ' of ' + words.length + ' | T.c=' + T.c + ' q=' + T.q.length + ' qi=' + T.qi }); // dev-only
      if (n > start) {
        const fresh = words.slice(start, n); A.locked.push(...fresh); A.done = A.locked.length; P = null; T.feed(fresh);
        if (window.__asrLog) window.__asrLog.push({ kind: 'live', seg, at: performance.now(), text: '  fed [' + fresh.join(' ') + '] -> c=' + T.c + ' events ' + T.events.map(e => e.type + '@' + e.pos + (e.to != null ? '->' + e.to : '')).join(',') }); // dev-only
        handleEvents();
      }
      // Stopped, and the live readings of the try begin with a stray short word ("لن يخلق مثلهم ...": the end of the
      // stop sound, a breath): nothing locked in, so "Correct" waited for the end of the phrase while the highlight
      // moved on. Without up to 2 strays of at most 3 letters, the try begins with the stopped word and goes on with
      // the right next word (heard in full, or the word being said now): when two live readings in a row show that,
      // the words lock in (the strays as heard; only the try is fed). A one-word try ("يخلق" alone) is judged as before.
      let fixAt = -1;
      if (n === start && T.strict && T.stopped >= 0 && T.stopped + 1 < M.N && seg === this.seg) {
        const p = T.stopped, rest = words.slice(start), same = (a, b) => !!a && (a === b || E.sim(a, b) >= 0.84);
        for (let d = 1; d <= 2 && d < rest.length && rest[d - 1].length <= 3; d++) {
          const kept = rest.slice(d);
          if (!same(kept[0], M.keys[p]) || !same(kept.length > 1 ? kept[1] : tail, M.keys[p + 1])) continue;
          const ok = cleanFeed(kept);
          if (ok <= 0) continue;
          fixAt = p;
          if (A.fixAt === p) {
            const fresh = kept.slice(0, ok); A.locked.push(...rest.slice(0, d), ...fresh); A.done = A.locked.length; P = null; n = start + d + ok; fixAt = -1;
            T.feed(fresh);
            if (window.__asrLog) window.__asrLog.push({ kind: 'live', seg, at: performance.now(), text: '  try after ' + d + ' stray word(s) [' + rest.slice(0, d).join(' ') + ']: fed [' + fresh.join(' ') + '] -> c=' + T.c + ' events ' + T.events.map(e => e.type + '@' + e.pos).join(',') }); // dev-only
            handleEvents();
          }
          break;
        }
      }
      A.fixAt = fixAt;
      // A mistake shown by a live reading (and confirmed by the words after it): don't wait for the reciter to
      // pause; end the phrase now, so its final reading and double-check (and the stop) come at once. The
      // double-check still decides: a garble in one reading never stops anyone.
      if (T.strict && T.c >= 0 && seg === this.seg && this.inSpeech && words.length > n) {
        const stopAt = ws => { const C = T.clone(); C.feed(ws); const st = C.events.find(e => e.type === 'stop'); return st ? st.pos : -1; };
        const rest = words.slice(n);
        let at = stopAt(rest);
        // (a word split in two right after the mistake, e.g. بمصابيح heard as "ذب مصابيح", hides it: allow one stray word)
        for (let i = 1; i <= 2 && at < 0 && rest.length >= 3; i++) at = stopAt(rest.filter((_, k) => k !== i));
        if (at >= 0 && A.cutFor !== at) { A.cutFor = at; this.cutNow = true; }
        if (window.__asrLog) window.__asrLog.push({ kind: 'live', seg, at: performance.now(), text: '  suspect ' + (at >= 0 ? M.disp[at] : '-') + ' (before: ' + (A.suspect >= 0 ? M.disp[A.suspect] : '-') + ') rest=[' + rest.join(' ') + ']' + (this.cutNow ? ' CUT' : '') }); // dev-only
        A.suspect = at;
        // Gone off into another surah: three or more words in a row that are found there, and not here. That is not
        // one misheard word, so it does not wait for the phrase to end and a second reading: when three live
        // readings in a row show it, the reciter is stopped now, at the word where they left.
        const veer = at >= 0 ? (() => { const C = T.clone(); C.feed(rest); return C.events.find(e => e.type === 'stop' && e.to != null && e.pos === at); })() : null;
        A.veerN = veer ? (A.veerAt === at ? A.veerN + 1 : 1) : 0; A.veerAt = veer ? at : -1;
        if (veer && A.veerN >= 3) {
          A.locked.push(...rest); A.done = A.locked.length; A.veerN = 0; this.cutNow = false; this.suspectAt = -1; P = null;
          T.feed(rest);
          if (window.__asrLog) window.__asrLog.push({ kind: 'live', seg, at: performance.now(), text: '  veer: stopped at ' + M.disp[at] + ' on [' + rest.join(' ') + ']' }); // dev-only
          handleEvents(); render();
          return;
        }
        // A slip followed by fluent reciting has no gap to cut at, and was stopped only at the reciter's next pause (9 s
        // later). When the same suspect has shown in 3 live readings in a row, over 480 ms at least (evidence that
        // persists, Tilawa's rule), and the stop is decided without the reading's last word (the reciter has passed the
        // word), one word check is sent for it on the phrase's audio so far. Only a 'slip' (the evidence the end of the
        // phrase accepts too), with the newest reading still showing that suspect, stops the reciter now (earlyCheck).
        const now = performance.now();
        A.sus = at < 0 ? null : A.sus && A.sus.at === at ? { at, n: A.sus.n + 1, t0: A.sus.t0 } : { at, n: 1, t0: now };
        A.rest = rest;
        // (one more check, once, when the first said 'unsure' and a second more of the phrase has been heard: see earlyCheck)
        const heardLen = len > 0 && len <= this.len ? len : this.len;
        if (EARLY && A.sus && A.sus.n >= 3 && now - A.sus.t0 >= 480 && (A.earlyFor !== at || (A.earlyAgain > 0 && heardLen >= A.earlyAgain)) && !veer && T.stopped < 0 && this.remote && this.canScore
          && !this.lagging && !(this.worker && this.worker.behind && this.worker.behind() >= SLOW_SECS) && stopAt(rest.slice(0, -1)) === at
          // (not for a near word, "Not quite right" (يحيي for يحييها): the model's usual garble, and a reciter's accent;
          // Shatri's correct يحييها was stopped early in 2 runs of 3. A near word waits for the end of the phrase)
          && (() => { const C = T.clone(); C.feed(rest); const st = C.events.find(e => e.type === 'stop' && e.pos === at); return !!st && st.state !== CLOSE; })()) {
          if (A.earlyFor === at) A.earlyAgain = -1;
          A.earlyFor = at;
          this.earlyCheck(A, seg, at, words.slice(), this.join().subarray(0, heardLen)).catch(() => {});
        }
        if (this.suspectAt !== at) { this.suspectAt = at; render(false); }
      } else { A.sus = null; A.rest = null; }
      if (seg === this.seg && this.inSpeech && (words.length > n || tail)) preview(words.slice(n).join(' '), true, tail);
      else { P = null; render(); }
    },
    // The early word check (see live): the phrase so far, judged as judgeNow judges a phrase's end. On a 'slip', if the
    // reciter is still in that phrase and its newest live reading still shows the suspect, its words up to those that
    // decide the stop lock in and are fed, as the veer rule does (the stop comes now; the final reading then judges only
    // the words after them). 'Fits' or 'unsure' changes nothing: the end of the phrase decides, as before.
    // (the audio ends inside a word being said, where the model, without what follows, is unsure of every letter: the
    // correct words could line up there almost for free, and the check said 'unsure' to a clear slip in 5 of 6 tries.
    // A fluent reciter leaves no 100 ms gap to wait for (none in 4 s), so 0.3 s of the room's own quiet (the end of the
    // phrase before, which ended in a pause) ends the audio: digital silence would change how the model hears it all.
    // And only the audio the reading heard is checked: what came since is the start of a word, which can look like
    // the right one (الخ... of الخلاق after a slip on يخلق gave 'unsure' in 3 of 4))
    // (the 'swallowed letters' rule looks only at the words not yet matched, from the suspect on: خلق said right
    // earlier in the ayah (أوليس الذي خلق) read as يخلق with a letter left out, and turned a clear slip (22.45) into
    // 'unsure', so the stop waited for the end of the phrase again, about 12 s)
    async earlyCheck(A, seg, at, heard, audio) {
      // (the words of the rest the tracker takes before reaching the suspect: fed one more at a time, while the cursor
      // has not passed it and nothing stops, the words it has dealt with, not those it still holds, are matched earlier)
      const open = A.rest || [];
      let from = 0;
      for (let i = 1; i <= open.length; i++) {
        const C = T.clone(); C.feed(open.slice(0, i));
        if (C.c > at || C.c < 0 || C.events.some(e => e.type === 'stop')) break;
        from = Math.max(from, i - (C.q.length - C.qi));
      }
      const fresh = open.slice(from);
      const prev = this.audioOf.get(seg - 1), padded = new Float32Array(audio.length + 4800); padded.set(audio, 0);
      if (prev && prev.length >= 4800) padded.set(prev.subarray(prev.length - 4800), audio.length);
      const wc = await this.wordCheck(at, padded, prev, heard, 'earlyWait', fresh);
      const go = !!wc && wc.decided === 'slip' && this.agree === A && A.sus && A.sus.at === at && A.rest && A.rest.length > 0
        && seg === this.seg && this.inSpeech && seg > this.judgedSeg && T.strict && T.stopped < 0;
      if (window.__asrLog) window.__asrLog.push({ kind: 'live', seg, at: performance.now(), text: '  early word check at ' + M.disp[at] + ': ' + (wc ? 'fit ' + wc.fit + ' slip ' + wc.slip + ' -> ' + wc.decided + (wc.swallowed ? ', written with letters left out in [' + fresh.join(' ') + ']' : '') + ' (' + wc.ms + ' ms)' : 'no answer') + (go ? ': stopped on [' + A.rest.join(' ') + ']' : '') }); // dev-only
      if (wc) report('check', { word: M.disp[at], at: where(at), fit: wc.fit, slip: wc.slip, decided: wc.decided, ms: wc.ms, early: true, wps: +wordsPerSec().toFixed(2) });
      // ('unsure' from the scores themselves, not the swallowed-letters rule: the check came early, with the word after the
      // slip only half in the audio (slip 7.81 where the other runs gave 17-22, tests/timing.cjs T5, 1 run in 5), and the
      // stop waited for the end of the phrase, 12 s. One more check is allowed, once a second more has been heard)
      if (wc && wc.decided === 'unsure' && !wc.swallowed && !A.earlyAgain && this.agree === A) A.earlyAgain = audio.length + 16000;
      if (!go) return;
      // (only the words that decide the stop lock in: the end of a live reading can be garbled ("امره مثلهم بس بسم الله
      // الرحمن" was seen), and the phrase's final reading then judges what was said after them, as words on their way)
      const stopsAt = ws => { const C = T.clone(); C.feed(ws); return C.events.some(e => e.type === 'stop' && e.pos === at); };
      let k = 1; while (k < A.rest.length && !stopsAt(A.rest.slice(0, k))) k++;
      const rest = A.rest.slice(0, k);
      A.locked.push(...rest); A.done = A.locked.length; A.rest = null; A.sus = null; this.cutNow = false; this.suspectAt = -1; P = null;
      T.feed(rest);
      handleEvents(); render();
    },
    // A live reading shown without locking anything in (an earlier phrase is still being judged)
    peek(text, seg, whole, gap) {
      if (seg !== this.seg || !this.inSpeech) return;
      const all = E.tokenize(text), words = whole ? all : all.slice(0, -1);
      this.tailNow = !whole && all.length ? { seg, w: all[all.length - 1], at: performance.now(), n: this.tailNow && this.tailNow.seg === seg && this.tailNow.w === all[all.length - 1] ? this.tailNow.n + 1 : 1 } : null;
      // (the phrase before this one is still being judged, or its final reading is on its way: its words so far)
      const A = this.agree;
      const before = this.judging != null && this.judgingText ? this.judgingText : A.seg < seg && A.prev.length ? this.unlocked(A.prev.join(' '), A.seg) : null;
      if (all.length) preview(words.join(' '), true, whole ? null : all[all.length - 1], before);
    },
    // the words of a final reading that were not already locked in from live readings
    unlocked(text, seg, wide) {
      const w = E.tokenize(text);
      const A = this.agree;
      if (A.seg !== seg || !A.locked.length) return w.join(' ');
      // (wide: only where the locked words' last 2+ are found, else as before)
      let at = alignAfter(w, A.locked, false);
      if (wide) { const W = alignAfter(w, A.locked, true); if (W >= 0 && (at < 0 || W > at)) { const k = Math.min(2, A.locked.length); let sc = 0; for (let i = 1; i <= k; i++) if (w[W - i] && (w[W - i] === A.locked[A.locked.length - i] || E.sim(w[W - i], A.locked[A.locked.length - i]) >= 0.7)) sc++; if (sc === k) at = W; } }
      return w.slice(at >= 0 ? at : Math.min(A.locked.length, w.length)).join(' ');
    },
    // ms to read L seconds of audio on this device
    cost(L) { const b = this.perSec.length ? this.perSec.slice().sort((x, y) => x - y)[this.perSec.length >> 1] : 110; return this.costA + b * L; },
    // Fast device: re-read the phrase every moment (smooth live tracking). Slow device (most phones): that
    // would fall further and further behind, so each stretch of audio is read once, in chunks cut at the
    // gaps between words, long enough that the device keeps up (the delay then stays the same).
    // (live re-reading keeps up while reading 7 s of audio takes under ~70% of those 7 s)
    slowDevice() { return this.slowCached; },
    updateSpeed() { this.slowCached = this.cost(7) > SLOW_MS; this.chunkCached = this.computeChunk(); },
    chunkSecs() { return this.chunkCached || 7; },
    computeChunk() {
      if (!this.slowCached) return 7;
      const b = this.perSec.length ? this.perSec.slice().sort((x, y) => x - y)[this.perSec.length >> 1] / 1000 : 0.11;
      const L = (this.costA / 1000) / Math.max(0.15, 0.75 - b);   // a + b*L <= 0.75*L
      return Math.min(7, Math.max(2.5, L));
    },
    showSpeed() {
      const el = $('asrSpeed'); if (!el || !this.ms.length) return;
      const avg = this.ms.reduce((a, b) => a + b, 0) / this.ms.length;
      el.textContent = (this.remote ? 'Sabaq speech server: ' : 'Speech model on this device: ') + (avg / 1000).toFixed(1) + ' s per reading' + (this.remote ? '' : this.threads > 1 ? ' (' + this.threads + ' threads)' : ' (1 thread)')
        + (this.slowDevice() ? '; reading in ' + this.chunkSecs().toFixed(1) + ' s chunks to keep up' : '; live reading') + ' (7 s of recitation: ' + (this.cost(7) / 1000).toFixed(1) + ' s).';
    },
    // A phrase's words, in order. In teacher mode, a result that would stop the reciter is checked first:
    // the same audio is transcribed again, shifted by half a second of silence. The small model sometimes
    // garbles a word once (تفاوت -> "تفاق"); a real slip (الجنوب) is heard the same way both times.
    // Only when both readings show the mistake does Sabaq stop.
    // The word check at word p (see judgeNow), on a phrase's audio (prev: the phrase before, for context), heard: the
    // words a reading made of it (fresh: those of them not matched to earlier places, for the swallowed-letters rule;
    // all of them if not given). Null if the server gave no answer.
    // (runs of 3 with the word, to say it fits; both runs of 2 missing, to say it is a slip. A phrase of only one
    // or two words (a reciter who pauses after بلى) has no neighbours to check: there the word alone decides. In a
    // longer phrase the word alone could fit by chance somewhere else (يخلق in "خلق السماوات"), so it is not used)
    async wordCheck(p, audio, prev, heard, slot, fresh = heard) {
      const R = [[p - 2, p], [p - 1, p + 1], [p - 1, p], [p, p + 1], [p, p]].map(([a, b]) => [Math.max(0, a), Math.min(M.N - 1, b)]);
      const t0 = performance.now();
      const costs = await this.verify(audio, prev ? prev.subarray(Math.max(0, prev.length - 24000)) : null, 'score', R.map(([a, b]) => M.keys.slice(a, b + 1)), slot);
      if (!costs || costs.length !== 5) return null;
      const short = heard.length <= 2;
      const fit = Math.min(costs[0], costs[1], short ? costs[4] : Infinity), slip = Math.min(costs[2], costs[3], short ? costs[4] : Infinity), ms = Math.round(performance.now() - t0);
      // (a slip only where this phrase's reading heard a neighbour of the word: then the word belongs in this audio.
      // Otherwise it may have been said in an earlier phrase (a cough between, a long madd): the checks after it in
      // judgeNow, which can go back to earlier phrases, decide)
      const near = x => x >= 0 && x < M.N && heard.some(w => E.sim(w, M.keys[x]) >= 0.84);
      const anchored = short || near(p - 1) || near(p + 1);
      // (the reading wrote the word with letters left out and none added: الصه for الصاخه after a 6-count madd and a
      // doubled letter, الحاق for الحاقه stopped on. The fast model swallowed held letters, so its alignment cannot
      // fit the word either: that is no proof of a slip, and the second reading decides. Seen for all 6 reciters in
      // tests/score-calib.cjs and in tests/sessions-madd.cjs. Also when an earlier phrase wrote it so (the words still
      // waiting in the tracker): the word is then not in this audio at all, and the going back below decides)
      const swallowed = this.swallowedAt(p, fresh);
      const wc = { costs, R, fit, slip, ms, swallowed, decided: fit <= SCORE_FIT ? 'fits' : slip >= SCORE_SLIP && anchored && !swallowed ? 'slip' : 'unsure' };
      this.lastCheck = { p, at: performance.now(), fit, slip, costs };
      return wc;
    },
    // word p is written, in these heard words or the ones still waiting in the tracker, with letters left out and
    // none added (at least 3 kept)
    swallowedAt(p, heard) {
      const key = M.keys[p], within = w => { let i = 0; for (const ch of key) if (ch === w[i]) i++; return i === w.length; };
      return heard.concat(T.q.slice(T.qi)).some(w => w.length >= 3 && w.length < key.length && E.sim(w, key) >= 0.5 && within(w));
    },
    // A word the fast model wrote with letters left out while the place was still being found (engine.js 'swallowed':
    // الح for الحاقة, held for six counts) is "not clearly heard". The audio of the last phrases is still here, so the
    // word check is asked whether the right words fit it (up to 3 phrases and 22 s, as going back does). They fit:
    // the word was said, and the mark goes. Anything else: it stays "not clearly heard".
    // (its own slot, 'reWait': it never takes a phrase's answer or the early check's)
    async recheck(p) {
      if (!this.on || !this.remote || !this.canScore || this.reWait) return;
      const segs = [...this.audioOf.values()].slice(-3); let n = segs.reduce((s, a) => s + a.length, 0);
      while (segs.length > 1 && n > 16000 * 22) n -= segs.shift().length;
      if (!segs.length || n > 16000 * 22) return;
      const audio = new Float32Array(n); let o = 0; for (const a of segs) { audio.set(a, o); o += a.length; }
      const heard = T.heard.get(p);
      // (several phrases: never the word alone, which could fit by chance somewhere else; see wordCheck)
      const wc = await this.wordCheck(p, audio, null, ['', '', ''], 'reWait');
      const fits = !!wc && wc.fit <= SCORE_FIT && T.state[p] === UNCLEAR && T.heard.get(p) === heard && T.stopped !== p;
      if (window.__asrLog) window.__asrLog.push({ kind: 'judge', seg: this.seg, at: performance.now(), text: 'word check again at ' + M.disp[p] + ' (written ' + heard + ', ' + (n / 16000).toFixed(1) + ' s): ' + (wc ? 'fit ' + wc.fit + ' slip ' + wc.slip : 'no answer') + (fits ? ' -> said' : ' -> stays not clearly heard') }); // dev-only
      if (wc) report('check', { word: M.disp[p], at: where(p), fit: wc.fit, slip: wc.slip, decided: fits ? 'said' : 'unclear', again: 1, ms: wc.ms });
      if (fits) { T.setState(p, CORRECT); T.heard.delete(p); render(false); }
    },
    // the last word check, if it was on word p and recent (for the server log: see report('stop'), report('overruled'))
    checkOf(p) { const c = this.lastCheck; return c && c.p === p && performance.now() - c.at < 30000 ? c : null; },
    // how old (s) the audio being judged is: from the end of the phrase being judged, or the link's lag while the
    // reciter is still speaking (a live reading)
    audioAge() {
      if (!this.on) return undefined;
      const now = performance.now(), end = this.endAt && this.judging != null ? this.endAt.get(this.judging) : null;
      if (end != null) return +((now - end) / 1000).toFixed(2);
      if (this.inSpeech) return +((this.worker && this.worker.behind ? this.worker.behind() : 0) || 0).toFixed(2);
      const last = this.endAt && this.endAt.size ? [...this.endAt.values()].pop() : null;
      return last != null ? +((now - last) / 1000).toFixed(2) : undefined;
    },
    async judge(text, seg) {
      this.judging = seg;
      this.snapCur = null;
      if (T.stopped >= 0) this.snaps = [];
      try { await this.judgeNow(text, seg); } finally { this.judging = null; this.judgingText = null; if (this.snapCur) { (this.snaps = this.snaps || []).push(this.snapCur); if (this.snaps.length > 3) this.snaps.shift(); } if (this.suspectAt >= 0) { this.suspectAt = -1; render(false); } }
    },
    async judgeNow(text, seg) {
      this.judgedSeg = Math.max(this.judgedSeg, seg);
      this.pendingFinal.delete(seg);
      const full = E.tokenize(text);
      text = this.unlocked(text, seg);
      this.judgingText = text;
      // (what the tracker was before this phrase's judged words, to go back to if the next phrase needs it)
      this.snapCur = { seg, T: T.clone(), text, locked: this.agree.seg === seg ? this.agree.locked.slice() : [] };
      // (nothing new: still arm the end-of-phrase check, which judges a slip on the ayah's last word)
      if (!text.trim()) { commit('', true, true); return; }
      const stopsWith = t => { const C = T.clone(); const n0 = C.events.length; C.feed(E.tokenize(t)); C.flush(); return C.events.slice(n0).find(e => e.type === 'stop') || null; };
      const audioSeg = this.audioOf.get(seg);
      if (window.__asrLog) { const st0 = stopsWith(text); window.__asrLog.push({ kind: 'judge', seg, at: performance.now(), text: 'rest=[' + text + '] done=' + this.agree.done + ' prev=[' + this.agree.prev.join(' ') + '] T.c=' + (T.c >= 0 ? M.disp[T.c] : '-') + ' pendingQ=' + T.q.slice(T.qi).join(' ') + (st0 ? ' STOP@' + M.disp[st0.pos] + ' st=' + st0.state : '') }); } // dev-only
      const st1 = T.strict && audioSeg ? stopsWith(text) : null;
      if (!st1) { commit(text, true, true); return; }
      // (gone off into another surah: several words in a row found there. No single word to double-check: stop now)
      if (st1.to != null) {
        commit(text, true, true);
        if (!P) { clearTimeout(idleTimer); T.flush(); handleEvents(); render(); }
        return;
      }
      // On the speech server, live readings come from a different (faster) model than this final reading: if one
      // of them already flagged this very word, two independent models agree. Stop now, without a third reading.
      if (this.remote && this.models && this.models.live !== this.models.final && this.agree.seg === seg && this.agree.cutFor === st1.pos) {
        commit(text, true, true);
        if (!P) { clearTimeout(idleTimer); T.flush(); handleEvents(); render(); }
        return;
      }
      // the second reading also hears the end of the previous phrase: a different context makes the model
      // decode afresh (a garble caused by how the audio was cut, or by a fast join, is then not repeated)
      const prev = this.audioOf.get(seg - 1);
      // Word check (the way Tilawa checks a mistake): the fast model's own scores for this audio say how well the
      // CORRECT words fit it, next to what it wrote. The words around the suspected one must be found in the audio
      // in order. They fit about as well as its own reading: it garbled them, the reciter was right; no stop. They
      // fit far worse: the reciter said something else; stop now. In between: the second model reads it (below).
      // (measured on 1076 words by 4 qaris: correct words fit within 4 in 99.5%; a wrong, skipped or near-miss word
      // misses by 12 or more in 95-100%; see server/ctc-score.js)
      if (this.remote && this.canScore && audioSeg && st1.pos >= 0 && st1.pos < M.N) {
        const p = st1.pos, wc = await this.wordCheck(p, audioSeg, prev, full);
        if (wc) {
          const { costs, R, fit, slip, decided, ms } = wc;
          if (window.__asrLog) window.__asrLog.push({ kind: 'judge', seg, at: performance.now(), text: 'word check at ' + M.disp[p] + ': fit ' + fit + ' slip ' + slip + ' -> ' + decided + ' (' + ms + ' ms)' }); // dev-only
          report('check', { word: M.disp[p], at: where(p), fit, slip, decided, ms, wps: +wordsPerSec().toFixed(2) });
          if (decided === 'slip') {
            commit(text, true, true);
            if (!P) { clearTimeout(idleTimer); T.flush(); handleEvents(); render(); }
            return;
          }
          if (decided === 'fits') {
            const strict = T.strict; T.strict = false;
            try { commit(text, true, true); T.flush(); } finally { T.strict = strict; }
            // (the words of the run that fit were said: whatever the reading made of them)
            const [a, b] = costs[0] === fit ? R[0] : costs[1] === fit ? R[1] : R[4];
            // (only from the suspected word on: an earlier word keeps the verdict it already had)
            for (let x = Math.max(a, p); x <= b; x++) if (T.state[x] !== CORRECT && T.state[x] !== PENDING) T._mark(x, CORRECT);
            handleEvents(); render();
            return;
          }
        }
      }
      // (Whisper can get stuck repeating a phrase, or time out: a broken second reading confirms nothing. Then the
      // fast model reads the same audio again, with the end of the previous phrase in front: a different decoding)
      // (a repeated run of 3+ words, e.g. "اليك البصوخاس ان ينقضني اليك البصوخاس ان", is Whisper looping too)
      const broken = t => { const w = E.tokenize(t || ''); if (!w.length || (w.length > 6 && new Set(w).size <= w.length / 3)) return true;
        const seen = new Set(); for (let i = 0; i + 3 <= w.length; i++) { const g = w.slice(i, i + 3).join(' '); if (seen.has(g)) return true; seen.add(g); } return false; };
      const read2 = async (audio, ctx) => {
        let a = await this.verify(audio, ctx);
        if (broken(a) && this.remote && this.models && this.models.verify && this.models.verify !== this.models.live) {
          if (window.__asrLog) window.__asrLog.push({ kind: 'judge', seg, at: performance.now(), text: 'second reading broken, reading again with the fast model' }); // dev-only
          a = await this.verify(audio, ctx, 'verifyc');
        }
        if (window.__asrLog) window.__asrLog.push({ kind: 'verify', seg, text: a, at: performance.now() }); // dev-only test log
        return a;
      };
      // (the second reading of this phrase alone, without the words of its context or the ones already locked in)
      const readAlone = async () => {
        const alt = await read2(audioSeg, prev ? prev.subarray(Math.max(0, prev.length - 24000)) : null);
        // drop the words of that context: the second reading starts where this phrase's first word is found
        let altW = alt ? E.tokenize(alt) : [];
        if (prev && full.length) { const i = altW.indexOf(full[0]); if (i > 0 && i <= 6) altW = altW.slice(i); }
        return altW.length ? this.unlocked(altW.join(' '), seg, !!prev) : '';
      };
      // (a reading with no stop, mistake, move or extra word in it)
      const fitsAll = t => { const C = T.clone(); const n0 = C.events.length; C.feed(E.tokenize(t)); C.flush(); return !C.events.slice(n0).some(e => /^(stop|mistake|relocated)$/.test(e.type)) && C.stats.extras === T.stats.extras && C.lost.length <= T.lost.length; };
      // A breath in the middle of a word cuts the phrase there: its last word is then only part of the right one
      // ("حيم" for عليم, finished in the next phrase). A near word at the very end of a phrase is not judged now: it
      // waits for what comes next. If the reciter carries on, the next phrase has the word; if they stay quiet, the
      // end-of-phrase check judges it after a short silence, as before.
      { const last = full[full.length - 1];
        if (st1.state === CLOSE && last && T.stopped < 0 && E.sim(last, M.keys[st1.pos]) >= 0.5 && E.sim(last, M.keys[st1.pos]) < 0.84 && !full.slice(0, -1).some(w => E.sim(w, M.keys[st1.pos]) >= 0.5)
          // (and the word after the stop was not heard before the last word: then the stop is an earlier word with the
          // same letters (الحاقة in 69:2, the last word of 69:3 the same), not this phrase's end)
          && !(st1.pos + 1 < M.N && full.slice(0, -1).some(w => E.sim(w, M.keys[st1.pos + 1]) >= 0.84))) {
          // (written with letters left out and none added (الصه for الصاخة, a long madd): the fast model swallowed
          // held letters, and a reciter who then pauses at the ayah's end would be stopped by the end-of-phrase check
          // on that one reading. The second model reads the phrase now: if it hears no mistake, there is none. If it
          // does, nothing changes: the word still waits for the next phrase)
          if (this.swallowedAt(st1.pos, full)) {
            const a2 = await readAlone();
            if (a2 && E.tokenize(a2).length >= E.tokenize(text).length - 1 && fitsAll(a2)) {
              if (window.__asrLog) window.__asrLog.push({ kind: 'judge', seg, at: performance.now(), text: 'second reading clean: [' + a2 + ']' }); // dev-only
              commit(a2, true, true); return;
            }
          }
          if (window.__asrLog) window.__asrLog.push({ kind: 'judge', seg, at: performance.now(), text: 'near word at the end of the phrase (' + last + ' for ' + M.disp[st1.pos] + '): waiting for the next phrase' }); // dev-only
          commit(text, true, true);
          return;
        } }
      let altRest = null;
      // The suspected word may belong to the PREVIOUS phrase: fast recitation cuts phrases between any two words, so
      // a word can end up alone in a 0.3 s phrase and be misheard there, and the tracker only judges a word once it
      // hears the words after it, which arrive in this phrase. Checking only this phrase's audio would then confirm
      // nothing. So the tracker goes back to where the previous phrase began (nothing was shown as a mistake since),
      // the double-check reads both phrases' audio together, and both phrases are judged again from both readings.
      // (the latest earlier phrase that began before the suspected word (the word at the cursor when a phrase began may
      // have been said at the end of the phrase before it), up to 3 phrases and 22 s back (a slow reciter's long
      // madds: Husary's 80:33-34 is 19 s); a phrase in between may have been only a breath or a cough)
      const snaps = this.snaps || [];
      let k = snaps.length - 1;
      while (k >= 0 && !(snaps[k].T.c <= st1.pos)) k--;
      const S = k >= 0 ? snaps[k] : null;
      let span = null;
      if (S && S.T.c > 0 && T.stopped < 0) {
        span = [];
        for (let g = S.from != null ? S.from : S.seg; g <= seg; g++) { const a = this.audioOf.get(g); if (a) span.push(a); else if (g === S.seg || g === seg) { span = null; break; } }
        if (span && span.reduce((n, a) => n + a.length, 0) > 16000 * 22) span = null;
      }
      if (span) {
        clearTimeout(idleTimer);
        const both = new Float32Array(span.reduce((n, a) => n + a.length, 0)); let o = 0; for (const a of span) { both.set(a, o); o += a.length; }
        const pp = this.audioOf.get((S.from != null ? S.from : S.seg) - 1);
        const alt2 = await read2(both, pp ? pp.subarray(Math.max(0, pp.length - 24000)) : null);
        let w2 = E.tokenize(alt2 || '');
        // (that reading also has the words already tracked before the previous phrase's judged part, and maybe the
        // context's: it is cut after the Quran's own words just before that point)
        let at = alignAfter(w2, M.keys.slice(Math.max(0, S.T.c - 3), S.T.c), true);
        // (or where the words that come next start: Whisper sometimes leaves out the first word of what it hears)
        for (let i = 0; at < 0 && i < Math.min(3, w2.length); i++) for (let d = 0; d < 3 && S.T.c + d < M.N; d++) if (E.sim(w2[i], M.keys[S.T.c + d]) >= (d ? 0.84 : 0.7)) { at = i; break; }
        if (at >= 0 && !broken(alt2)) {
          const strict = T.strict;
          T = S.T.clone(); T.strict = strict; P = null;
          const said = [...E.tokenize(S.text)];
          for (const q of snaps.slice(k + 1)) said.push(...q.locked, ...E.tokenize(q.text));
          text = [...said, ...this.snapCur.locked, ...E.tokenize(text)].join(' ');
          altRest = w2.slice(at).join(' ');
          // (these phrases are now one: going back again later starts where they began)
          this.snapCur = { seg, from: S.from != null ? S.from : S.seg, T: S.T.clone(), text, locked: [] };
          if (window.__asrLog) window.__asrLog.push({ kind: 'judge', seg, at: performance.now(), text: 'went back ' + (seg - S.seg) + ' phrase(s): first [' + text + '] second [' + altRest + ']' }); // dev-only
        }
      }
      if (altRest == null) altRest = await readAlone();
      // The second reading, by a different model, hears no mistake at all (and as many words): the first reading was
      // garbled as a whole (fast recitation can turn "وهو حسير ولقد زينا" into "بسم الله الرحمن الرحيم"), and
      // mending it word by word would keep its garbage. No stop: a stop needs both readings to hear the mistake.
      const altN = E.tokenize(altRest).length;
      { const w = E.tokenize(altRest);
        if (w.length > 2 && T.c >= 0 && !fitsAll(altRest) && !(E.sim(w[0], M.keys[T.c]) >= 0.5) && fitsAll(w.slice(1).join(' '))) altRest = w.slice(1).join(' '); }
      if (altN && altN >= E.tokenize(text).length - 1 && fitsAll(altRest)) {
        if (window.__asrLog) window.__asrLog.push({ kind: 'judge', seg, at: performance.now(), text: 'second reading clean: [' + altRest + ']' }); // dev-only
        commit(altRest, true, true); return;
      }
      // Consensus of the two readings: wherever they differ, keep the word that fits the text. A mistake
      // is then left only where both readings heard it (a real slip); a word garbled in one reading only
      // (each reading tends to garble a different word) is not one.
      const merged = altRest.trim() ? consensus(E.tokenize(text), E.tokenize(altRest)).join(' ') : text;
      if (window.__asrLog) window.__asrLog.push({ kind: 'judge', seg, at: performance.now(), text: 'consensus=[' + merged + ']' }); // dev-only
      const stM = stopsWith(merged);
      if (!stM) { commit(merged, true, true); return; }
      // Both readings can miss a word yet disagree about what was said there (one hears nothing, the other another
      // word; or two unrelated words): that word's audio is unclear, not a slip. A real slip sounds the same to both:
      // a skipped word is missing from both, a wrong word is heard alike. Then no stop: the word is marked "not
      // clearly heard" (not counted as a mistake) and the reciter is followed on. (A phone mic, a reciter's own
      // voice and joined words (idgham, a dropped hamzat al-wasl) garble words at any pace, not only when fast.)
      if (altRest.trim()) {
        const at = t => { const C = T.clone(); C.feed(E.tokenize(t)); C.flush(); const st = C.events.find(e => e.type === 'stop');
          return !st || st.pos > stM.pos ? 'ok' : st.pos < stM.pos ? null : C.heard.has(stM.pos) ? C.heard.get(stM.pos).replace(/ /g, '') : ''; };
        const h1 = at(text), h2 = at(altRest);
        const alike = (h1 === '' && h2 === '') || (h1 && h2 && h1 !== 'ok' && h2 !== 'ok' && E.sim(h1, h2) >= 0.6);
        // (one reading clearly heard a different word of the Quran there, e.g. أمره for يخلق; the other ran it into the
        // word before: that is a slip, not unclear audio)
        const realWord = h => !!h && h !== 'ok' && h.length >= 3 && M.keySet.has(h) && E.sim(h, M.keys[stM.pos]) < 0.5;
        if (realWord(h1) || realWord(h2)) { /* a real other word: stop as before */ } else
        if (h1 != null && h2 != null && !alike) {
          if (window.__asrLog) window.__asrLog.push({ kind: 'judge', seg, at: performance.now(), text: 'readings disagree at ' + M.disp[stM.pos] + ' [' + h1 + '] [' + h2 + ']: not clearly heard, no stop' }); // dev-only
          report('unclear', { word: M.disp[stM.pos], at: where(stM.pos), h1, h2, wps: +wordsPerSec().toFixed(2) });
          const strict = T.strict; T.strict = false;
          try { commit(merged, true, true); T.flush(); } finally { T.strict = strict; }
          if (T.state[stM.pos] !== CORRECT) T._mark(stM.pos, UNCLEAR);
          handleEvents(); render();
          return;
        }
      }
      // both readings show the mistake: stop now (the reciter has paused; no need to wait for more words)
      commit(merged, true, true);
      if (!P) { clearTimeout(idleTimer); T.flush(); handleEvents(); render(); }
    },
    // (slot 'earlyWait': the early word check (see live), which may run while a phrase's own check waits)
    verify(audioSeg, before, kind = 'verify', windows, slot = 'verifyWait') {
      return new Promise(res => {
        // (Whisper gets half a second of silence in front when there is no context; the word check gets the audio as
        // it is: the fast model never hears digital silence, and its scores were measured on plain recitation)
        const lead = before ? before.length : kind === 'score' ? 0 : 8000, tail = kind === 'score' ? 0 : 4800;
        const pad = new Float32Array(lead + audioSeg.length + tail);
        if (before) pad.set(before, 0);
        pad.set(audioSeg, lead);
        const id = this.jobId = (this.jobId || 0) + 1;
        const timer = setTimeout(() => { if (this[slot] && this[slot].id === id) this[slot] = null; this.finals = this.finals.filter(j => j.id !== id); res(null); }, slot === 'verifyWait' ? 25000 : 5000);
        const done = t => { clearTimeout(timer); res(t); };
        this[slot] = { id, f: done };
        this.finals.unshift({ kind, seg: -1, id, audio: pad, windows }); // before any later phrase
        this.pump();
      });
    },
    twoLanes() { return !!(this.remote && this.lanes >= 2); },
    streaming() { return !!(this.remote && this.ready && this.srvStream >= 3 && this.worker && this.worker.sendChunk); },
    maxP() { return this.srvStream >= 2 ? 2 : 1; },
    pump() {
      if (!this.ready || !this.worker) return;
      if (this.twoLanes()) {
        // the server reads a final reading and a live reading side by side
        if (!this.busyF && this.finals.length) {
          const job = this.finals.shift(); this.busyF = true; this.busyKind = job.kind; this.inflightF = job; renderStatus();
          this.worker.postMessage({ type: 'run', id: job.id, kind: job.kind, seg: job.seg, audio: job.audio, windows: job.windows });
        }
        if (!this.busyP && this.partial) {
          const job = this.partial; this.partial = null; this.partialWhole = !!job.whole;
          this.inflightP++; this.busyP = this.inflightP >= this.maxP();
          this.worker.postMessage({ type: 'run', kind: job.kind, seg: job.seg, audio: job.audio, whole: job.whole, cap: job.cap });
        }
        this.busy = this.busyF || this.busyP;
        return;
      }
      if (this.busy) return;
      const job = this.finals.shift() || this.partial;
      if (!job) return; // (nothing to read: neither waiting is a job, and null === null must not read one)
      if (job === this.partial) { this.partial = null; this.partialWhole = !!job.whole; }
      this.busy = true; this.busyKind = job.kind;
      if (job.kind !== 'partial') { renderStatus(); if (this.remote) this.inflightF = job; }
      this.worker.postMessage({ type: 'run', id: job.id, kind: job.kind, seg: job.seg, audio: job.audio, windows: job.windows }, [job.audio.buffer]);
    },
  };

  document.addEventListener('visibilitychange', () => ModelMic.onVisibility());
  window.addEventListener('pagehide', () => { if (ModelMic.on) ModelMic.stop(); });

  // ?debug=1: the timing marks on screen, once a second
  if (Diag.on) {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;left:8px;bottom:calc(8px + env(safe-area-inset-bottom,0px));z-index:99;font:11px/1.35 ui-monospace,monospace;background:var(--paper,#fff);color:var(--ink,#000);opacity:.88;padding:4px 6px;border-radius:6px;pointer-events:none;white-space:pre';
    document.body.append(box);
    setInterval(() => { const s = Diag.summary(); box.textContent = 'live readings ' + s.n + ' (median/p90 ms)\nround trip ' + s.e2e + '  model ' + s.ms + '\nserver wait ' + s.wait + '  net ' + s.net + '\nalign ' + s.align + '  drawn ' + s.paint + '\npace ' + wordsPerSec().toFixed(1) + ' words/s' + (wordsPerSec() >= FAST_WPS ? ' (fast)' : '') + '\nmic ' + (ModelMic.capture || '-') + ' ' + (ModelMic.rate || '-') + ' Hz' + (ModelMic.remote ? ' · server' : ' · on phone'); }, 1000);
  }

  // Inside claude.ai, phones (and browsers without Claude dictation) can't use the microphone: say where it works.
  function showSiteNote() { if (IN_CLAUDE) $('siteNote').hidden = false; }
  if (IN_CLAUDE && (IS_IOS || /Android/i.test(navigator.userAgent))) showSiteNote();
  if (IN_CLAUDE) setTimeout(() => { if (!Input.dict) showSiteNote(); }, 11000); // claude.use answers within 10 s

  // On the website, start downloading the speech model right away where it will be used (cached after once)
  if (!IN_CLAUDE && chooseKind() === 'model') asrServerReady.then(() => setTimeout(() => ModelMic.init(), 300));

  // recogniser choice (type dialog)
  setInterval(() => Stuck.tick(), 200);
  { const w = $('weakChk'); if (w) { w.checked = weakDots(); w.addEventListener('change', () => { store.set('weakDots', w.checked); if (shown >= 0) { buildSurah(shown); render(false); } }); } }
  { const h = $('helpChk'); if (h) { h.checked = Stuck.help; h.addEventListener('change', () => { store.set('helpPause', h.checked); Stuck.help = h.checked; Stuck.clear(); }); } }
  function syncRecSel() { const s = $('recSel'); if (s) s.value = store.get('recognizer2', 'auto'); }
  $('recSel').addEventListener('change', e => { store.set('recognizer2', e.target.value); toast('Speech recognition: ' + e.target.selectedOptions[0].textContent); });
  if (!MODEL_OK) $('recSel').querySelector('option[value="model"]').disabled = true;
  syncRecSel();

  // ---------------------------------------------------------------- simulated recitation
  // phrases: arrays of words; each word is "heard" in turn, a phrase settles at its end, like real speech.
  // items: arrays of words, or {w: [...], pause: ms} to pause after the phrase (e.g. to react to a stop)
  function playPhrases(items, gap = 260) {
    if (Input.state !== 'idle' && !Input.sim) stopListening();
    stopSim();
    Lesson.write();   // (what the reciter recited is written now: from here on, the words judged are simulated ones)
    const token = {};
    Input.sim = token;
    setMic('listening');
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    (async () => {
      for (const it of items) {
        const ph = Array.isArray(it) ? it : it.w;
        for (let i = 1; i <= ph.length; i++) {
          await sleep(gap);
          if (Input.sim !== token) return;
          if (i < ph.length) preview(ph.slice(0, i).join(' '));
          else commit(ph.join(' '));
        }
        if (it.pause) { await sleep(it.pause); if (Input.sim !== token) return; }
        // wait while the reciter stays silent (3 s), the qari says the word, and the mic opens again
        if (it.afterQari && T.strict) {
          for (let w = 0; w < 25 && T.stopped < 0 && Input.sim === token; w++) await sleep(100); // a slip at the end of an ayah is judged after a pause
          while (T.stopped >= 0 && !Coach.played && Input.sim === token) await sleep(100);
          await sleep(300); await Qari.quiet(); await sleep(250); if (Input.sim !== token) return;
        }
      }
      if (Input.sim === token) stopSim();
    })();
  }
  function stopSim() {
    if (!Input.sim) return;
    settle();   // (the last words are judged here, still as simulated ones: see simDone)
    Input.sim = null;
    setMic('idle');
  }
  function clean(s, a) { return window.QURAN[s - 1].a[a - 1][1].replace(/_/g, ' ').split(' '); }
  function playBuruj() {
    closeAll();
    Lesson.reset();   // (the reciter's own lesson so far is written first; nothing of the demo ever is: see Lesson.simDone)
    T = newTracker(teachBtn.getAttribute('aria-pressed') === 'true'); P = null; phraseSkip = 0; Coach.reset();
    lastVis && lastVis.fill(-1); drawAll = true;
    const a = n => clean(85, n);
    const slip = a(17).slice(); slip[slip.length - 1] = 'الجنوب';   // جنوب instead of جنود
    playPhrases([a(12), a(13), a(14), a(15), a(16), { w: slip, afterQari: true }, ['الجنود'], a(18), a(19)]);
    toast('Al-Buruj: listen for the qari after "الجنوب"', 3200);
  }
  function playDemo() {
    closeAll();
    Lesson.reset();   // (the reciter's own lesson so far is written first; nothing of the demo ever is: see Lesson.simDone)
    T = newTracker(teachBtn.getAttribute('aria-pressed') === 'true'); P = null; phraseSkip = 0; Coach.reset();
    lastVis && lastVis.fill(-1); drawAll = true;
    const a1 = clean(67, 1), a2 = clean(67, 2), a3 = clean(67, 3), a4 = clean(67, 4), a5 = clean(67, 5);
    const k = a1.indexOf('كل');
    const skip = a1.filter((w, i) => i !== k);                               // "...wa huwa 'ala shay'in qadir": kulli skipped
    const slip = a3.slice(); slip[slip.length - 1] = 'قطور';                 // close to فطور: a "check", not a stop
    const wrong = a4.slice(); wrong[wrong.length - 1] = 'عليم';              // a different word: a stop
    playPhrases([
      ['أعوذ', 'بالله', 'من', 'الشيطان', 'الرجيم'],
      ['بسم', 'الله', 'الرحمن', 'الرحيم'],
      { w: skip, pause: 1700 },                                                // stopped: finds the word within 3 s, no qari
      a1.slice(k - 2),                                                         // goes back: "wa huwa 'ala kulli shay'in qadir"
      a2.slice(0, 4),                                                          // stops mid-ayah...
      a2,                                                                      // ...and restarts it: forgiven
      ...(T.strict ? [a3.slice(0, 8), a3.slice(8)] : [slip.slice(0, 8), slip.slice(8)]), // (outside teacher mode: a "check")
      { w: wrong, afterQari: true },                                           // a different word, then silence: the qari says it
      a4.slice(-2),                                                            // repeats "wa huwa hasir" and carries on
      a5.slice(0, 6),
    ]);
    toast('Demo: a student reciting Al-Mulk from memory', 3200);
  }

  // ---------------------------------------------------------------- dialogs
  function closeAll() { document.querySelectorAll('dialog[open]').forEach(d => d.close()); }
  document.querySelectorAll('dialog').forEach(d => {
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
  });
  function openType() { closeAll(); syncForget(); $('typeDlg').showModal(); }
  // 'Forget my corrections': the words marked "I said it right" that this phone remembers (see Overrules)
  function syncForget() {
    const n = Overrules.list.length;
    $('forgetNote').textContent = n ? n + (n === 1 ? ' word you said was right is' : ' words you said were right are') + ' remembered on this phone: heard the same way again, Sabaq marks them amber instead of stopping you.'
      : 'Nothing remembered. When you tap "I said it right", Sabaq remembers it on this phone.';
    $('forgetBtn').disabled = !n;
  }
  $('forgetBtn').addEventListener('click', () => { Overrules.forget(); syncForget(); toast('Your corrections are forgotten.'); });

  // surah picker
  function buildSurahList(filter) {
    const f = (filter || '').trim().toLowerCase();
    const list = $('surahList');
    const frag = document.createDocumentFragment();
    if (!f) {
      const any = document.createElement('button');
      any.type = 'button'; any.className = 'srow anywhere';
      any.innerHTML = '<span class="n">∞</span><span class="nm"><b>Recite from anywhere</b><small>Start reciting any surah, from any ayah. Sabaq finds you.</small></span>';
      any.addEventListener('click', () => { T.unlock(); P = null; closeAll(); render(false); toast('Start reciting anywhere'); });
      frag.append(any);
    }
    const fnorm = E.norm(f);
    for (const su of M.surahs) {
      if (f && !(String(su.n) === f || su.en.toLowerCase().includes(f) || su.tr.toLowerCase().includes(f) || (fnorm && E.norm(su.ar).includes(fnorm)))) continue;
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'srow';
      if (su.n - 1 === shown) b.setAttribute('aria-current', 'true');
      b.innerHTML = `<span class="n">${su.n}</span><span class="nm"><b></b><small></small></span><span class="ar" lang="ar"></span>`;
      b.querySelector('b').textContent = su.en;
      b.querySelector('small').textContent = `${su.tr} · ${su.ayahs} ayahs`;
      b.querySelector('.ar').textContent = su.ar;
      b.addEventListener('click', () => {
        closeAll();
        T.setPosition(su.start); P = null;
        buildSurah(su.n - 1); render(false);
        toast('Starting at ayah 1. Tap any word to start from it.');
      });
      frag.append(b);
    }
    list.replaceChildren(frag);
  }
  $('surahBtn').addEventListener('click', () => {
    closeAll(); $('surahSearch').value = ''; buildSurahList('');
    $('surahDlg').showModal();
    const cur = $('surahList').querySelector('[aria-current="true"]');
    if (cur) cur.scrollIntoView({ block: 'center' });
  });
  $('surahSearch').addEventListener('input', e => buildSurahList(e.target.value));

  // word detail
  const STATE_INFO = {
    [PENDING]: ['Not recited yet', '', 'Tap "Start here" to begin reciting from this word.'],
    [CORRECT]: ['Recited', 'ok', 'Recited correctly.'],
    [CLOSE]: ['Check', 'check', 'What was heard is close to this word, so it is not counted as a mistake. It may be a pronunciation slip or the recognizer. Worth a listen.'],
    [UNCLEAR]: ['Not clearly heard', '', 'The recognizer did not catch this word. Speech recognition often drops short words, so it is not counted as a mistake.'],
    [WRONG]: ['Wrong word', 'miss', 'A different word was said here.'],
    [MISSED]: ['Skipped', 'miss', 'This word was skipped.'],
  };
  const RECALLED_INFO = ['Said right before', 'check', 'Sabaq heard the same thing here as when you tapped "I said it right" before, so it did not stop you. If it was a mistake after all, forget the correction.'];
  // "I said it right" (the word's dialog, or the status line while stopped): word p counts as recited, and stopped
  // there, the reciter is followed from the next word. What was heard is remembered (see Overrules).
  function overruleWord(p) {
    const heard = T.heard.get(p) || '', st = T.state[p], wasStopped = T.stopped === p, chk = ModelMic.checkOf(p);
    T.overrule(p);
    if (heard) Overrules.add(p, heard);
    Lesson.unwrite(p);   // (a mistake already written to the history is taken back out)
    // (only the stopped word ends the stop: another word, from its dialog during a stop, leaves the countdown and the qari)
    if (wasStopped) { Coach.reset(); Qari.stop(); P = null; }
    handleEvents(); render(false);
    report('overruled', { word: M.disp[p], at: where(p), heardAs: heard || undefined, state: st, stopped: wasStopped, fit: chk && chk.fit, slip: chk && chk.slip, costs: chk && chk.costs, wps: +wordsPerSec().toFixed(2) });
  }
  $('saidBtn').addEventListener('click', () => { if (T.stopped >= 0) overruleWord(T.stopped); });
  $('fallbackRetry').addEventListener('click', () => ModelMic.retryNow());
  function openWord(p) {
    const st = T.state[p], w = M.where(p);
    const info = st === CORRECT && T.fixed.has(p) ? ['Fixed', 'ok', 'A mistake here (missed or wrong at first), then recited correctly.']
      : st === CORRECT && T.overruled.has(p) ? ['You said it right', 'ok', 'You told Sabaq this word was right. If the same thing is heard here again, Sabaq marks it amber instead of stopping you.']
      : st === UNCLEAR && T.recalled.has(p) ? RECALLED_INFO
      : T.flagged.has(p) && st !== CORRECT && st !== WRONG && st !== MISSED ? ['Needed help', 'miss', 'You were stopped on this word and the qari recited it for you.'] : STATE_INFO[st];
    $('wordDlgTitle').textContent = `${M.surahs[w.surah - 1].en} · ayah ${w.ayah}`;
    const body = $('wordBody');
    body.replaceChildren();
    const big = document.createElement('div'); big.className = 'word-big'; big.lang = 'ar'; big.textContent = M.disp[p];
    const pill = document.createElement('span'); pill.className = 'pill ' + info[1]; pill.textContent = info[0];
    const hint = document.createElement('p'); hint.className = 'hint'; hint.textContent = info[2];
    body.append(big, pill);
    const heard = T.heard.get(p);
    if (heard && st !== CORRECT && st !== PENDING) {
      const h = document.createElement('p'); h.className = 'hint';
      h.append('Heard: ');
      const hs = document.createElement('span'); hs.className = 'heard'; hs.lang = 'ar'; hs.dir = 'rtl'; hs.textContent = heard;
      h.append(hs);
      body.append(h);
    }
    body.append(hint);
    const foot = $('wordFoot');
    foot.replaceChildren();
    if (st === CLOSE || st === WRONG || st === MISSED || st === UNCLEAR) {
      const ok = document.createElement('button'); ok.className = 'btn'; ok.type = 'button'; ok.textContent = 'I said it right';
      ok.addEventListener('click', () => { closeAll(); overruleWord(p); });
      foot.append(ok);
    }
    if (Overrules.has(p)) {
      const fg = document.createElement('button'); fg.className = 'btn'; fg.type = 'button'; fg.textContent = 'Forget this correction';
      fg.addEventListener('click', () => { Overrules.forget(p); closeAll(); toast('Forgotten: Sabaq will judge this word as usual.'); });
      foot.append(fg);
    }
    const hear = document.createElement('button'); hear.className = 'btn'; hear.type = 'button'; hear.textContent = 'Listen';
    hear.addEventListener('click', () => { audio(); Qari.play(p); });
    foot.append(hear);
    const drill = document.createElement('button'); drill.className = 'btn'; drill.type = 'button'; drill.id = 'drillBtn'; drill.textContent = 'Practise this ayah, 3 clean times';
    drill.addEventListener('click', () => Lesson.startDrill(p));
    foot.append(drill);
    const go = document.createElement('button'); go.className = 'btn primary'; go.type = 'button'; go.textContent = 'Start here';
    go.addEventListener('click', () => { T.setPosition(p); P = null; phraseSkip = 0; closeAll(); goTo(); toast('Recite from ' + where(p)); });
    foot.append(go);
    closeAll();
    $('wordDlg').showModal();
  }
  quranEl.addEventListener('click', e => {
    const sp = e.target.closest('.w');
    if (sp) openWord(+sp.dataset.p);
  });

  // ---------------------------------------------------------------- the lesson around the recitation
  // (Read Along's report, Reading Coach's five words, Project LISTEN's sparing praise, the tahfiz circle's "more than
  // 3 mistakes: not memorised yet")
  //  - this session's words, sorted: on your own, fixed yourself, needed help (the qari gave it, or still a mistake);
  //    'not clearly heard' and 'marked right by you' are side notes
  //  - while reciting: an ayah recited clean on your own gets a brief glow on its marker (compositor only), the word
  //    'Excellent' at most once in 5 such ayahs, and one line when a surah is completed
  //  - the drill: one ayah, 3 clean times. The count goes up when the cursor reaches the ayah's end with no new mark,
  //    and goes back to 0 at a mistake. The reciter goes back to its start themselves (the engine's restart)
  //  - the history (see History) is written when the session ends
  const ayahStartOf = p => { let s = p; while (s > 0 && !M.ayahStart[s]) s--; return s; };
  const ayahEndOf = p => { let e = p; while (e + 1 < M.N && !M.ayahStart[e + 1]) e++; return e; };
  const refOf = p => { const w = M.where(p); return w.surah + ':' + w.ayah; };
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const Lesson = {
    helped: new Set(),               // words the qari gave this session (after a stop, or stuck)
    saved: new Map(), cleaned: new Set(), // already written to the history this session (saved: what it held before)
    c: -1, cleanAyahs: 0, done: new Set(), drill: null, dueOff: false, praised: [],
    // Words judged while the demo or typed words were playing (Input.sim): never written to the history (weak spots,
    // review reminders), never in the practise list. The summary still shows them.
    // (and the qari's help at a stop the demo or typed words made: that word stays in simDone)
    simDone,
    // (real: only the reciter's own words, without those of a demo or typed words)
    sort(real) {
      const s = { own: [], fixed: [], help: [], unclear: [], said: [] }, st = T.state;
      for (let p = 0; p < st.length; p++) {
        const v = st[p];
        if (v === PENDING || (real && this.simDone.has(p))) continue;
        if (T.overruled.has(p) && v === CORRECT) s.said.push(p);
        else if (v === UNCLEAR) s.unclear.push(p);
        else if (this.helped.has(p) || T.prompted.has(p) || v === WRONG || v === MISSED || (T.flagged.has(p) && v !== CORRECT)) s.help.push(p);
        else if (T.fixed.has(p) || T.flagged.has(p)) s.fixed.push(p);
        else s.own.push(p);
      }
      return s;
    },
    // the session's mistakes and clean recitations of due words, into the history (each word once a session)
    write() {
      const s = this.sort(true), now = Date.now(); let changed = false;
      for (const p of [...s.fixed, ...s.help]) {
        if (this.saved.has(p)) continue;
        this.saved.set(p, History.map.get(p));
        const e = History.map.get(p); History.map.delete(p);
        History.map.set(p, [(e ? e[0] : 0) + 1, now, 0]); changed = true;
      }
      for (const p of s.own) {
        if (this.cleaned.has(p) || T.state[p] !== CORRECT || !History.isDue(p, now)) continue;
        this.cleaned.add(p);
        const e = History.map.get(p);
        if (e[2] + 1 >= 4) History.map.delete(p); else History.map.set(p, [e[0], e[1], e[2] + 1]);
        changed = true;
      }
      if (changed) this.stored();
    },
    stored() {   // (the history saved, the weak-spot dots and the review chip brought up to date)
      History.save();
      if (shown >= 0 && weakDots()) { const su = M.surahs[shown]; for (let p = su.start; p < su.end; p++) { const sp = spans[p - su.start]; if (History.map.has(p)) sp.dataset.weak = ''; else delete sp.dataset.weak; } }
      this.showDue();
    },
    // "I said it right" on a word this session already wrote as a mistake (Finish, or the page hidden): the history
    // gets back what it held for the word before
    unwrite(p) {
      if (!this.saved.has(p)) return;
      const e = this.saved.get(p); this.saved.delete(p);
      if (e) History.map.set(p, e); else History.map.delete(p);
      this.stored();
    },
    reset() {
      this.write();
      this.helped.clear(); this.saved.clear(); this.cleaned.clear(); this.done.clear(); this.simDone.clear();
      this.c = -1; this.cleanAyahs = 0; this.endDrill();
    },
    // up to 5 words to practise: this session's, in the order of the text, then weak spots from earlier sessions
    // (due first, the open surah first, then the most often missed)
    practise(n = 5) {
      const s = this.sort(true), out = [...s.fixed, ...s.help].sort((a, b) => a - b).slice(0, n), have = new Set(out);
      if (out.length < n) {
        const now = Date.now(), key = p => (History.isDue(p, now) ? 2 : 0) + (M.sOf[p] === shown ? 1 : 0);
        const h = [...History.map.keys()].filter(p => !have.has(p) && !T.overruled.has(p)).sort((a, b) => key(b) - key(a) || History.map.get(b)[0] - History.map.get(a)[0] || History.map.get(b)[1] - History.map.get(a)[1]);
        out.push(...h.slice(0, n - out.length));
      }
      return out;
    },
    event(e) {
      const d = this.drill;
      if (e.type === 'restart') { this.c = e.to; if (d && e.to <= d.a0 && e.from > d.a0) d.dirty = false; }   // back to the start: a new pass
      else if (e.type === 'relocated' || e.type === 'locked') this.c = e.pos;   // (found there: an ayah is clean only if all of it was recited)
      else if (d && (e.type === 'stop' || e.type === 'mistake') && e.pos >= d.a0 && e.pos <= d.a1) this.drillMiss();
    },
    progress() {
      const c = T.c, prev = this.c;
      this.c = c;
      if (c < 0 || prev < 0 || c <= prev || c - prev > 60) return;   // (went back, or found somewhere else: nothing recited)
      for (let p = prev; p < c; p++) if (p + 1 === M.N || M.ayahStart[p + 1]) this.ayahDone(p);
    },
    ayahDone(e) {
      const a0 = ayahStartOf(e), d = this.drill;
      if (d && e === d.a1) {
        if (d.dirty) d.n = 0; else d.n++;
        d.dirty = false;
        this.showDrill();
        if (d.n >= 3) { soundFixed(); clearTimeout(d.timer); d.timer = setTimeout(() => { if (this.drill === d) this.endDrill(); }, 6000); }
      }
      let clean = true;
      for (let p = a0; p <= e && clean; p++) clean = T.state[p] === CORRECT && !T.fixed.has(p) && !T.flagged.has(p) && !this.helped.has(p) && !T.overruled.has(p);
      if (clean) {
        this.cleanAyahs++;
        this.praised.push(e); if (this.praised.length > 200) this.praised.shift();   // (for the tests; not a sound, so not in __sabaqCues)
        if (M.sOf[e] === shown) {
          const sp = spans[e - M.surahs[shown].start], mk = sp && sp.nextSibling && sp.nextSibling.nextSibling;
          if (mk && mk.classList && mk.classList.contains('aya') && !mk.classList.contains('glow')) { mk.classList.add('glow'); setTimeout(() => mk.classList.remove('glow'), 1300); }
        }
        if (this.cleanAyahs % 5 === 0 && !d) toast('Excellent.', 1800);
      }
      const su = M.surahs[M.sOf[e]];
      if (e + 1 === su.end && !this.done.has(su.n) && T.state[su.start] !== PENDING) { this.done.add(su.n); toast('You have completed Surah ' + su.en + '.', 3500); }
    },
    // ---- the drill
    startDrill(p) {
      const a0 = ayahStartOf(p), a1 = ayahEndOf(p);
      this.endDrill();
      this.drill = { a0, a1, n: 0, dirty: false, timer: 0 };
      this.reciteFrom(a0, true);
      this.showDrill();
      toast('Recite ' + refOf(a0) + ' 3 times without a mistake. Go back to its start yourself each time.', 4200);
    },
    drillMiss() { const d = this.drill; if (!d || d.n >= 3) return; d.n = 0; d.dirty = true; this.showDrill(); },
    showDrill() {
      const d = this.drill, el = $('drillChip');
      if (!d) { el.hidden = true; return; }
      $('drillText').textContent = d.n >= 3 ? 'Excellent: 3 of 3 clean. ' + refOf(d.a0) + ' is yours.' : 'Practise ' + refOf(d.a0) + ': ' + d.n + ' of 3 clean';
      el.hidden = false;
    },
    endDrill() { if (this.drill) clearTimeout(this.drill.timer); this.drill = null; $('drillChip').hidden = true; },
    // the cursor to the start of p's ayah
    reciteFrom(p, quiet) {
      const a0 = ayahStartOf(p);
      closeAll();
      Coach.reset(); Qari.stop();
      if (M.sOf[a0] !== shown) buildSurah(M.sOf[a0]);
      T.setPosition(a0); P = null; phraseSkip = 0; this.c = a0;
      render(false);
      const sp = spans[a0 - M.surahs[shown].start]; if (sp) sp.scrollIntoView({ block: 'center' });
      if (!quiet) toast('Recite from ' + where(a0));
    },
    // ---- review due: one chip, dismissible
    showDue() {
      const el = $('dueChip'), now = Date.now(), by = new Map();
      for (const p of History.map.keys()) if (History.isDue(p, now)) by.set(M.sOf[p], (by.get(M.sOf[p]) || 0) + 1);
      if (this.dueOff || !by.size) { el.hidden = true; return; }
      const si = by.has(shown) ? shown : [...by].sort((a, b) => b[1] - a[1])[0][0], n = by.get(si);
      this.dueSurah = si;
      $('dueGo').textContent = 'Review due: ' + plural(n, 'weak spot', 'weak spots') + ' in ' + M.surahs[si].en;
      el.hidden = false;
    },
  };
  window.__sabaqLesson = { get c() { return T.c; }, pos: (s, a) => M.pos(s, a), Lesson, History };

  // a list of words to practise, each with: hear the word, hear it in the phrase, recite from here, and the drill
  function practiseList(list, why) {
    const box = document.createElement('div'); box.className = 'plist';
    for (const p of list) {
      const row = document.createElement('div'); row.className = 'prow'; row.dataset.p = p;
      const head = document.createElement('div'); head.className = 'phead';
      const ref = document.createElement('span'); ref.className = 'ref'; ref.textContent = refOf(p);
      const wd = document.createElement('span'); wd.className = 'wd'; wd.lang = 'ar'; wd.textContent = M.disp[p];
      const note = document.createElement('small'); note.textContent = why(p);
      head.append(ref, note, wd);
      const acts = document.createElement('div'); acts.className = 'pacts';
      const act = (cls, label, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn sm ' + cls; b.textContent = label; b.addEventListener('click', fn); acts.append(b); };
      act('p-word', 'Hear the word', () => { audio(); Qari.play(p); });
      act('p-phrase', 'Hear it in the phrase', () => { audio(); Qari.playRange(Math.max(M.surahs[M.sOf[p]].start, p - 4), p); });
      act('p-from', 'Recite from here', () => Lesson.reciteFrom(p));
      act('p-drill', 'Practise this ayah, 3 clean times', () => Lesson.startDrill(p));
      row.append(head, acts);
      box.append(row);
    }
    return box;
  }
  const histWhy = p => { const e = History.map.get(p); return e ? 'needed work ' + plural(e[0], 'time', 'times') + (History.isDue(p) ? ', due for review' : '') : ''; };
  $('dueGo').addEventListener('click', () => {
    const si = Lesson.dueSurah, su = M.surahs[si], now = Date.now();
    const list = [...History.map.keys()].filter(p => p >= su.start && p < su.end && History.isDue(p, now)).sort((a, b) => a - b).slice(0, 5);
    $('sumDlgTitle').textContent = 'Review due';
    const body = $('sumBody'); body.replaceChildren();
    const h = document.createElement('p'); h.className = 'hint'; h.textContent = 'Words you needed help with before. Listen, then recite each ayah once more.';
    body.append(h, practiseList(list, histWhy));
    closeAll(); $('sumDlg').showModal();
  });
  $('dueX').addEventListener('click', () => { Lesson.dueOff = true; Lesson.showDue(); });
  $('drillX').addEventListener('click', () => Lesson.endDrill());
  addEventListener('pagehide', () => Lesson.write());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') Lesson.write(); });

  // summary
  function openSummary() {
    Lesson.write();   // (the session ends here: its weak spots are remembered)
    $('sumDlgTitle').textContent = 'Session summary';
    const s = Lesson.sort();
    const judged = s.own.length + s.fixed.length + s.help.length;
    const body = $('sumBody');
    body.replaceChildren();
    if (!judged && !s.unclear.length && !s.said.length) {
      const p = document.createElement('p'); p.className = 'hint';
      p.textContent = 'Nothing recited yet. Tap the mic and start reciting, or watch the demo.';
      body.append(p);
    } else {
      const score = document.createElement('div'); score.className = 'score';
      score.innerHTML = '<div><b></b><small>on your own</small></div><div><b></b><small>fixed yourself</small></div><div><b></b><small>needed help</small></div>';
      const bs = score.querySelectorAll('b');
      bs[0].textContent = s.own.length; bs[1].textContent = s.fixed.length; bs[2].textContent = s.help.length;
      // a verdict only from enough reciting (30 judged words); no help needed, 1 to 3, more than 3 (not memorised yet)
      const verdict = document.createElement('p'); verdict.className = 'verdict';
      if (judged < 30) verdict.textContent = 'Recite a little more for a score.';
      else {
        const pct = document.createElement('b'); pct.className = 'pct'; pct.textContent = Math.round(s.own.length / judged * 100) + '% on your own. ';
        const n = s.help.length;
        verdict.append(pct, n === 0 ? 'Solid. Ready for the next part.' : n <= 3 ? 'Nearly there. Go over these words, then recite it once more.' : 'Not memorised yet. Listen to the ayahs below and try again.');
      }
      const facts = document.createElement('div'); facts.className = 'facts';
      const fact = (n, label) => { const sp = document.createElement('span'); const b = document.createElement('b'); b.textContent = n; sp.append(b, ' ' + label); facts.append(sp); };
      if (T.stats.restarts) fact(T.stats.restarts, T.stats.restarts === 1 ? 'repeat or restart, not counted against you' : 'repeats or restarts, not counted against you');
      if (s.unclear.length) fact(s.unclear.length, s.unclear.length === 1 ? 'word not clearly heard, not counted' : 'words not clearly heard, not counted');
      if (s.said.length) fact(s.said.length, s.said.length === 1 ? 'word you marked as said right' : 'words you marked as said right');
      const recalled = [...T.recalled].filter(p => T.state[p] === UNCLEAR).length;
      if (recalled) fact(recalled, recalled === 1 ? 'word heard as when you said it was right before (amber), not stopped' : 'words heard as when you said they were right before (amber), not stopped');
      body.append(score, verdict, facts);
      const pl = Lesson.practise();
      if (pl.length) {
        const lab = document.createElement('div'); lab.className = 'section-label'; lab.textContent = 'Practise these';
        const mine = new Set([...s.fixed, ...s.help]);
        body.append(lab, practiseList(pl, p => mine.has(p) ? (s.fixed.includes(p) ? 'fixed yourself' : 'needed help') : histWhy(p)));
      }
      const rows = [];
      for (let p = 0; p < T.state.length; p++) if (T.state[p] === WRONG || T.state[p] === MISSED || T.state[p] === CLOSE || (T.flagged.has(p) && T.state[p] !== CORRECT) || T.prompted.has(p) || (T.state[p] === UNCLEAR && T.recalled.has(p))) rows.push(p);
      if (rows.length) {
        const lab = document.createElement('div'); lab.className = 'section-label'; lab.textContent = 'Every marked word';
        const list = document.createElement('div'); list.className = 'mlist';
        for (const p of rows.slice(0, 60)) {
          const w = M.where(p), st = T.state[p], info = T.prompted.has(p) && st === CORRECT ? ['Needed help', 'miss'] : T.flagged.has(p) && st !== WRONG && st !== MISSED && st !== CLOSE ? ['Needed help', 'miss'] : st === UNCLEAR && T.recalled.has(p) ? RECALLED_INFO : STATE_INFO[st];
          const b = document.createElement('button'); b.type = 'button'; b.className = 'mrow';
          b.innerHTML = '<span class="ref"></span><span class="wd" lang="ar"></span><span class="pill"></span>';
          b.querySelector('.ref').textContent = w.surah + ':' + w.ayah;
          const wd = b.querySelector('.wd'); wd.textContent = M.disp[p];
          const heard = T.heard.get(p);
          if (heard) { const sm = document.createElement('small'); sm.textContent = 'heard ' + heard; wd.append(sm); }
          const pill = b.querySelector('.pill'); pill.className = 'pill ' + info[1]; pill.textContent = info[0];
          b.addEventListener('click', () => { closeAll(); if (M.sOf[p] !== shown) buildSurah(M.sOf[p]); render(false); spans[p - M.surahs[shown].start].scrollIntoView({ block: 'center' }); openWord(p); });
          list.append(b);
        }
        body.append(lab, list);
      }
      const honest = document.createElement('p'); honest.className = 'hint'; honest.textContent = 'Sabaq checks the words, not tajweed.';
      // (the last word: something true and specific)
      const end = document.createElement('p'); end.className = 'closing';
      const o = s.own.length, f = s.fixed.length;
      end.textContent = o && f ? 'You recited ' + plural(o, 'word', 'words') + ' on your own, and fixed ' + plural(f, 'mistake', 'mistakes') + ' yourself.'
        : o ? 'You recited ' + plural(o, 'word', 'words') + ' on your own.'
        : f ? 'You fixed ' + plural(f, 'mistake', 'mistakes') + ' yourself.'
        : 'You recited ' + plural(judged + s.said.length + s.unclear.length, 'word', 'words') + ' today. Listen, then try again.';
      body.append(honest, end);
    }
    closeAll();
    $('sumDlg').showModal();
  }
  $('resetBtn').addEventListener('click', () => {
    Lesson.reset();
    const at = T.c;
    const strict = T.strict;
    T = newTracker(strict); P = null; phraseSkip = 0; Coach.reset();
    if (at >= 0 && shown >= 0) T.setPosition(M.surahs[shown].start);
    closeAll(); render(false); main.scrollTop = 0;
    toast('Cleared. Ready to start again.');
  });

  // ---------------------------------------------------------------- controls
  $('micBtn').addEventListener('click', () => { if (Input.state === 'idle') startListening(); else stopListening(); audio(); });
  $('finishBtn').addEventListener('click', () => {
    if (Input.state !== 'idle') stopListening();
    settle();
    openSummary();
  });
  $('typeBtn').addEventListener('click', openType);
  $('demoBtn').addEventListener('click', () => { audio(); playDemo(); });
  $('burujBtn').addEventListener('click', () => { audio(); playBuruj(); });
  $('simGo').addEventListener('click', () => {
    const words = $('simText').value.trim().split(/\s+/).filter(Boolean);
    if (!words.length) { $('simText').focus(); return; }
    closeAll();
    const phrases = [];
    for (let i = 0; i < words.length; i += 5) phrases.push(words.slice(i, i + 5));
    playPhrases(phrases, 220);
  });
  const teachBtn = $('teachBtn');
  function setTeacher(on) {
    teachBtn.setAttribute('aria-pressed', String(on));
    T.strict = on;
    if (!on) T.stopped = -1;
    store.set('teacher', on);
    drawAll = true; if (shown >= 0) render(false);
  }
  teachBtn.addEventListener('click', () => {
    audio();
    const on = teachBtn.getAttribute('aria-pressed') !== 'true';
    setTeacher(on);
    toast(on ? 'Teacher mode: Sabaq stops you with a sound at each mistake' : 'Teacher mode off: mistakes are marked, you keep going', 3200);
  });
  const memBtn = $('memBtn');
  function setMemorize(on) {
    memBtn.setAttribute('aria-pressed', String(on));
    quranEl.classList.toggle('memorize', on);
    store.set('memorize', on);
    drawAll = true; if (shown >= 0) render(false);
  }
  memBtn.addEventListener('click', () => {
    const on = memBtn.getAttribute('aria-pressed') !== 'true';
    setMemorize(on);
    toast(on ? 'Memorization mode: words appear as you recite them' : 'Showing the full text');
  });
  document.addEventListener('keydown', e => {
    if (e.code !== 'Space' || e.repeat || document.querySelector('dialog[open]')) return;
    if (e.target.closest && e.target.closest('input, textarea, button')) return;
    e.preventDefault();
    if (Input.state === 'idle') startListening(); else stopListening();
  });

  // iPhone: when the keyboard opens (keyboard dictation), fit the app into the space above it
  if (window.visualViewport) {
    const vv = window.visualViewport;
    const fit = () => {
      const covered = window.innerHeight - vv.height > 120;
      if (covered) { document.documentElement.style.setProperty('--app-h', vv.height + 'px'); window.scrollTo(0, 0); }
      else document.documentElement.style.removeProperty('--app-h');
    };
    vv.addEventListener('resize', fit);
  }

  // ---------------------------------------------------------------- start
  const startSurah = Math.min(114, Math.max(1, +store.get('surah', 67) || 67));
  setMemorize(!!store.get('memorize', false));
  setTeacher(store.get('teacher', true) !== false);
  buildSurah(startSurah - 1);
  render(false);
  Lesson.showDue();
})();
