// The demos and typed words stay out of the reciter's own record, and a few things around a stop (director review of
// director-plan). Driven by text through tests/fake-sr.js (Web Speech, android pattern), teacher mode, desktop size.
// 1. A real lesson first (36:7 القول said as الكلام, then fixed), then the Al-Buruj demo watched to its end, then a
//    reload: the history holds القول only, nothing from the demo (its slip on الجنود was written there before).
// 2. The demo again, "I said it right" at its stop; the demo once more: no stop, الجنود amber (the demo's tracker
//    uses the corrections the reciter taught, as Start over's does).
// 3. Typed words with a mistake (85:3), then a reload: the history still holds القول only. Typed words ending on a
//    wrong word (85:4, judged as they end), then a reload: still القول only. Typed words stopped at 85:3, then the
//    reciter's own microphone and the same mistake there: theirs is remembered.
// 4. A stop with its 3 s countdown; "I said it right" on another word (an earlier wrong word, from its dialog): the
//    countdown goes on and the qari still says the stopped word.
// 5. PC: "Start here" at 2:200, then the scrollbar dragged upward with the mouse: the page stays where it is dragged
//    (each section drawn above pulled it back to the word being recited).
// 6. Simulated iPhone (Sabaq's own microphone, tests/phone-page.cjs): 36:79 recited, the mic off, then the demo: its
//    status line says "Following you", never "Starting the microphone…" (no microphone is involved).
// env: PART=1,4,5,6 (1 is parts 1-3), URL, ASR (part 6: the speech server, default the test server on 8788) (default http://localhost:5175/index.html), CHROME, PW_DIR
const fs = require('fs'), path = require('path');
const { chromium } = require((process.env.PW_DIR || path.join(process.env.LOCALAPPDATA || '', 'sabaq-tools')) + '/node_modules/playwright');
const P = path.resolve(__dirname, '..');
const PAGE = (() => { const u = new URL(process.env.URL || 'http://localhost:5175/index.html'); u.searchParams.set('fakesr', 'android'); return u.href; })();
const FAKE = fs.readFileSync(path.join(P, 'tests/fake-sr.js'), 'utf8');

const fails = [];
const want = n => !process.env.PART || process.env.PART.split(',').includes(String(n));   // PART=1,4,5: only some parts (1 is 1-3)
const ok = (name, cond, info) => { console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond || info == null ? '' : '  -> ' + JSON.stringify(info))); if (!cond) fails.push(name); };

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--autoplay-policy=no-user-gesture-required'] });
  const t0 = Date.now();
  const open = async (surah, teacher, br = b) => {
    const ctx = await br.newContext({ viewport: { width: 1200, height: 900 } });
    await ctx.addInitScript({ content: FAKE + `;localStorage.setItem('sabaq.recognizer2', JSON.stringify('browser')); localStorage.setItem('sabaq.surah', ${surah}); localStorage.setItem('sabaq.teacher', '${teacher}');` });
    const page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(e.message));
    await page.goto(PAGE, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1500);
    return { ctx, page, errs };
  };
  try {
    // ------------------------------------------------------------ 1-3: the demos and typed words
    if (want(1)) {
      const { ctx, page, errs } = await open(36, true);
      const status = () => page.evaluate(() => document.getElementById('statusText').textContent);
      const until = async (re, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (re.test(await status())) return true; await page.waitForTimeout(150); } return false; };
      const say = (words, pause = 900) => page.evaluate(([w, p]) => __say(w, { gap: 280, pause: p }), [words, pause]);
      const sayAyah = async (s, a) => say(await page.evaluate(([s, a]) => window.QURAN[s - 1].a[a - 1][1].split(' '), [s, a]));
      const hist = () => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('sabaq.history') || '{}')).map(Number));
      // (a demo, from start to end: whether it ever stopped, and the amber words at the end)
      const demo = async (onStop) => {
        await page.evaluate(() => { window.__stopSeen = 0; window.__rcSeen = new Set();
          // (every class a word takes, however briefly: the amber mark lasts until the demo says الجنود again)
          window.__stopWatch = new MutationObserver(ms => { for (const m of ms) { const e = m.target; if (!e.classList || !e.classList.contains('w')) continue; if (e.classList.contains('stopw')) window.__stopSeen++; if (e.classList.contains('rc')) window.__rcSeen.add(+e.dataset.p); } });
          window.__stopWatch.observe(document.getElementById('quran'), { subtree: true, attributes: true, attributeFilter: ['class'] }); document.getElementById('burujBtn').click(); });
        const t = Date.now(); let tapped = false;
        await page.waitForTimeout(1000);
        while (Date.now() - t < 60000) {
          const s = await page.evaluate(() => ({ stop: !!document.querySelector('.w.stopw'), off: document.getElementById('status').dataset.live === 'off' }));
          if (s.stop && onStop && !tapped) { tapped = true; await page.waitForTimeout(400); await page.click('#saidBtn'); }
          if (s.off) break;
          await page.waitForTimeout(150);
        }
        return page.evaluate(() => { window.__stopWatch.disconnect(); return { stops: window.__stopSeen, rc: [...window.__rcSeen], off: document.getElementById('status').dataset.live === 'off' }; });
      };
      const pos = await page.evaluate(() => { const L = window.__sabaqLesson; return { qul: L.pos(36, 7) + 2, b0: L.pos(85, 1), b1: L.pos(86, 1), junud: L.pos(85, 18) - 1 }; });
      await page.click('#micBtn'); await page.waitForTimeout(700);
      for (let a = 1; a <= 6; a++) await sayAyah(36, a);
      await say(['لقد', 'حق', 'الكلام', 'على']);
      const st = await until(/Stop/, 6000);
      await say(['القول', 'على', 'أكثرهم', 'فهم', 'لا', 'يؤمنون']);
      await page.waitForTimeout(800);
      await page.click('#micBtn'); await page.waitForTimeout(500);
      ok('a real lesson: stopped at الكلام, then fixed', st, await status());

      const d1 = await demo(false);
      ok('the Al-Buruj demo plays to its end, with its stop', d1.off && d1.stops > 0, d1);
      await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1500);
      const h1 = await hist();
      ok('after the demo and a reload: the history holds the real mistake (القول), nothing from the demo', h1.includes(pos.qul) && !h1.some(p => p >= pos.b0 && p < pos.b1), { h1, qul: pos.qul, demo: [pos.b0, pos.b1] });

      const d2 = await demo(true);
      const taught = await page.evaluate(() => JSON.parse(localStorage.getItem('sabaq.overruled') || '[]'));
      ok('the demo again, "I said it right" at its stop: the correction is remembered', d2.off && taught.some(x => x[0] >= pos.b0 && x[0] < pos.b1), { d2, taught });
      const d3 = await demo(false);
      ok('the demo once more: no stop, الجنود shown amber (the correction is used)', d3.off && d3.stops === 0 && d3.rc.length === 1 && d3.rc[0] === pos.junud, { d3, junud: pos.junud });

      await page.evaluate(() => { document.getElementById('simText').value = 'والسماء ذات البروج واليوم الموعود وشاهد ومشهود قتل أصحاب الأخدود'.replace('ومشهود', 'ومشهور'); document.getElementById('simGo').click(); });
      await page.waitForTimeout(1000);
      for (let i = 0; i < 80 && await page.evaluate(() => document.getElementById('status').dataset.live !== 'off'); i++) await page.waitForTimeout(150);
      const typedMarks = await page.evaluate(() => document.querySelectorAll('.w.s4, .w.s5, .w.stopw, .w.hlp').length);
      await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1500);
      const h2 = await hist();
      ok('typed words with a mistake, then a reload: the history still holds القول only', typedMarks > 0 && h2.length === 1 && h2[0] === pos.qul, { typedMarks, h2 });

      // typed words ending on a wrong word (الجنود for الأخدود): that last word is judged as they end, still theirs
      const B4 = 'والسماء ذات البروج واليوم الموعود وشاهد ومشهود قتل أصحاب الأخدود';
      const typed = async text => {
        await page.evaluate(t => { document.getElementById('simText').value = t; document.getElementById('simGo').click(); }, text);
        await page.waitForTimeout(1000);
        for (let i = 0; i < 80 && await page.evaluate(() => document.getElementById('status').dataset.live !== 'off'); i++) await page.waitForTimeout(150);
      };
      const ukh = await page.evaluate(() => window.__sabaqLesson.pos(85, 5) - 1), mashhud = await page.evaluate(() => window.__sabaqLesson.pos(85, 3) + 1);
      await typed(B4.replace('الأخدود', 'الجنود'));
      const endMark = await page.evaluate(p => document.querySelector(`.w[data-p="${p}"]`).className, ukh);
      await page.waitForTimeout(4000);   // (the qari says the word after the stop: not the reciter's help either)
      await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1500);
      const h3 = await hist();
      ok('typed words ending on a wrong word (الجنود for الأخدود), then a reload: the history still holds القول only', /s4|s5|stopw/.test(endMark) && h3.length === 1 && h3[0] === pos.qul, { endMark, h3, ukh });

      // typed words stopped at ومشهور; then the reciter's own microphone, and the same mistake made by the reciter:
      // theirs is remembered, though typed words judged the word before
      await typed(B4.replace('ومشهود', 'ومشهور'));
      await page.click('#micBtn'); await page.waitForTimeout(700);
      await say(['ومشهور']);
      await page.waitForTimeout(600);
      await say(['ومشهود', 'قتل', 'أصحاب', 'الأخدود']);
      await page.waitForTimeout(800);
      await page.click('#micBtn'); await page.waitForTimeout(500);
      await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1500);
      const h4 = await hist();
      ok('typed words stopped at ومشهور, then the reciter says ومشهور there too: their mistake is remembered (and only it)', h4.includes(mashhud) && h4.length === 2 && h4.includes(pos.qul), { h4, mashhud });
      ok('no page errors (1-3)', !errs.length, errs);
      await ctx.close();
    }

    // ------------------------------------------------------------ 4: "I said it right" on another word during a stop
    if (want(4)) {
      const { ctx, page, errs } = await open(36, false);
      const status = () => page.evaluate(() => document.getElementById('statusText').textContent);
      const until = async (re, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (re.test(await status())) return true; await page.waitForTimeout(100); } return false; };
      const say = (words, pause = 900) => page.evaluate(([w, p]) => __say(w, { gap: 280, pause: p }), [words, pause]);
      const sayAyah = async (s, a) => say(await page.evaluate(([s, a]) => window.QURAN[s - 1].a[a - 1][1].split(' '), [s, a]));
      await page.click('#micBtn'); await page.waitForTimeout(700);
      for (let a = 1; a <= 5; a++) await sayAyah(36, a);
      const a6 = await page.evaluate(() => window.QURAN[35].a[5][1].split(' ')); a6[1] = 'رجالا';   // a different word: marked wrong, no stop
      await say(a6);
      await page.waitForTimeout(800);
      const wrong = await page.evaluate(() => { const w = document.querySelector('.w.s4'); return w ? +w.dataset.p : -1; });
      await page.click('#teachBtn'); await page.waitForTimeout(300);
      await say(['لقد', 'حق', 'الكلام', 'على'], 0);
      const counting = await until(/Say the word yourself \(/, 6000);
      const stopped = await page.evaluate(() => { const w = document.querySelector('.w.stopw'); return w ? +w.dataset.p : -1; });
      const cues0 = await page.evaluate(() => window.__sabaqCues.length);
      await page.click(`.w[data-p="${wrong}"]`); await page.waitForTimeout(200);
      await page.evaluate(() => [...document.querySelectorAll('#wordDlg button')].find(x => x.textContent === 'I said it right').click());
      await page.waitForTimeout(150);
      const after = await page.evaluate(() => ({ status: document.getElementById('statusText').textContent, stop: (document.querySelector('.w.stopw') || {}).dataset }));
      const t = Date.now(); let qari = null;
      while (Date.now() - t < 8000 && !qari) { qari = await page.evaluate(n => window.__sabaqCues.slice(n).find(c => /qari|range|noqari/.test(c.what)) || null, cues0); if (!qari) await page.waitForTimeout(150); }
      ok('stopped at القول with its countdown, a wrong word earlier', counting && wrong >= 0 && stopped >= 0 && stopped !== wrong, { counting, wrong, stopped });
      ok('"I said it right" on the earlier word: the countdown goes on, and the qari says the stopped word', /Say the word yourself|Listening to your try/.test(after.status) && !!after.stop && !!qari && qari.p1 === stopped, { after: after.status, qari });
      ok('no page errors (4)', !errs.length, errs);
      await ctx.close();
    }

    // ------------------------------------------------------------ 5: PC, the scrollbar dragged after "Start here"
    if (want(5)) {
      // (headless Chrome hides scrollbars unless told not to)
      const b2 = await chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ignoreDefaultArgs: ['--hide-scrollbars'] });
      const { ctx, page, errs } = await open(2, false, b2);
      const p = await page.evaluate(() => window.__sabaqLesson.pos(2, 200));
      await page.evaluate(p => document.querySelector(`.w[data-p="${p}"]`).scrollIntoView({ block: 'center' }), p);
      await page.waitForTimeout(300);
      await page.click(`.w[data-p="${p}"]`); await page.waitForTimeout(200);
      await page.evaluate(() => [...document.querySelectorAll('#wordDlg button')].find(x => x.textContent === 'Start here').click());
      await page.waitForTimeout(4500);   // (past the 3.5 s after the last wheel, touch or key)
      const g = await page.evaluate(() => { const m = document.getElementById('main'), r = m.getBoundingClientRect(), sb = m.offsetWidth - m.clientWidth, rtl = getComputedStyle(m).direction === 'rtl';
        return { top: m.scrollTop, h: m.scrollHeight, ch: m.clientHeight, x: rtl ? r.left + sb / 2 : r.right - sb / 2, y0: r.top, y1: r.bottom, sb }; });
      // (the thumb's place on the track, from the scroll position)
      const thumbY = g.y0 + (g.y1 - g.y0) * (g.top + g.ch / 2) / g.h;
      await page.mouse.move(g.x, thumbY); await page.mouse.down();
      const seen = [];
      for (let i = 1; i <= 25; i++) { await page.mouse.move(g.x, thumbY - i * 6); await page.waitForTimeout(80); seen.push(await page.evaluate(() => Math.round(document.getElementById('main').scrollTop))); }
      await page.waitForTimeout(600); seen.push(await page.evaluate(() => Math.round(document.getElementById('main').scrollTop)));
      await page.mouse.up();
      await page.waitForTimeout(800); const end = await page.evaluate(() => Math.round(document.getElementById('main').scrollTop));
      // (dragged upward, the page only goes up: the largest step back down is a pull back to the word)
      const moved = g.top - Math.min(...seen), back = Math.max(0, ...seen.map((v, i) => v - (i ? seen[i - 1] : g.top)));
      ok('the scrollbar dragged up moves the page up (the drag reached the scrollbar)', g.sb > 0 && moved > 2000, { start: g.top, sb: g.sb, seen });
      ok('...and the page stays where it was dragged (no pull back to the word being recited)', back < 400 && Math.abs(end - seen[seen.length - 1]) < 400, { start: g.top, back, seen, end });
      ok('no page errors (5)', !errs.length, errs);
      await ctx.close(); await b2.close();
    }
    if (want(6)) {
      const { openPhone, launch } = require('./phone-page.cjs');
      const b3 = await launch();
      const ph = await openPhone(b3, { open: 36 });
      const { page } = ph;
      await page.evaluate(async () => { __sim.startRecording(); await __sim.run([{ tap: true }, { pause: 1500 }, '36:79', { pause: 2500 }, { tap: true }]); });
      await page.waitForTimeout(1000);
      const used = await page.evaluate(() => document.getElementById('micBtn').dataset.state);
      const n0 = await page.evaluate(() => window.__seen.length);
      await page.evaluate(() => document.getElementById('demoBtn').click());
      await page.waitForTimeout(9000);
      const lines = await page.evaluate(n => window.__seen.slice(n).filter(x => x.status).map(x => x.status), n0);
      ok('the demo after Sabaq\'s own microphone: "Following you", never "Starting the microphone…"', used === 'idle' && lines.some(l => /Following you/.test(l)) && !lines.some(l => /Starting the microphone|speech server|speech model/.test(l)), { used, lines: lines.slice(0, 12) });
      ok('no page errors (6)', !ph.errs.length, ph.errs.slice(0, 3));
      await ph.close(); await b3.close();
    }
  } catch (e) { fails.push('crashed: ' + e.message); console.log('  FAIL crashed: ' + e.stack); }
  await b.close();
  console.log((fails.length ? fails.length + ' FAILED' : 'all passed') + ' in ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s');
  process.exit(fails.length ? 1 : 0);
})();
