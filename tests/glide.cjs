// The highlight stays on the word (W6), in Chromium (Chrome) and in Playwright's WebKit build (layout only: text is
// fed through tests/fake-sr.js, Web Speech, android pattern; no audio). Every page runs with ?check=1 (the page
// compares its partial drawing with a full draw after every frame and throws on a difference).
// 1. The Quran font held back 12 s (fonts.gstatic.com): within 300 ms of the font arriving, the box is within 2 px
//    of the word it is on.
// 2. Al-Baqarah, 'Start here' on 2:200 (far below the top: sections never drawn have a guessed height), then 4 words
//    said: the word being said is on the screen, and the box within 2 px of it.
// 3. The status line keeps its height through the states it goes through; and with the microphone off, the fill's
//    timer never runs.
// 4. Screenshots of the fill at three fixed states (right to left), into SHOTS (default: the system temp folder).
// env: URL (default http://localhost:5175/index.html), CHROME, PW_DIR, ONLY=chromium|webkit, HOLD (ms, default 12000)
const fs = require('fs'), path = require('path'), os = require('os');
const pw = require((process.env.PW_DIR || path.join(process.env.LOCALAPPDATA || '', 'sabaq-tools')) + '/node_modules/playwright');
const P = path.resolve(__dirname, '..');
const PAGE = (() => { const u = new URL(process.env.URL || 'http://localhost:5175/index.html'); u.searchParams.set('fakesr', 'android'); u.searchParams.set('check', '1'); return u.href; })();
const FAKE = fs.readFileSync(path.join(P, 'tests/fake-sr.js'), 'utf8');
const HOLD = +(process.env.HOLD || 12000), SHOTS = process.env.SHOTS || os.tmpdir();
// (in the page: every frame, how far the box is from the word it is on (px, the largest of the four edges), and when
// the Quran font arrived)
const WATCH = `
  window.__gl = []; window.__fontAt = 0;
  if (document.fonts) document.fonts.addEventListener('loadingdone', e => { if ([...(e.fontfaces || [])].some(f => /Amiri Quran/.test(f.family))) window.__fontAt = performance.now(); });
  // (WebKit sends no 'loadingdone' for it here, and its fonts.check() says true while the font is still loading:
  // the font counts as arrived at the first frame all its faces are 'loaded', after one was not)
  let sawMissing = false;
  const look = () => {
    if (!window.__fontAt && document.fonts) {
      const fs = [...document.fonts].filter(f => /Amiri Quran/.test(f.family));
      if (!fs.length || fs.some(f => f.status !== 'loaded')) sawMissing = true; else if (sawMissing) window.__fontAt = performance.now();
    }
    const g = document.querySelector('.glide'), c = document.querySelector('.w.cur');
    if (g && c && getComputedStyle(g).opacity === '1') {
      const a = g.getBoundingClientRect(), b = c.getBoundingClientRect();
      window.__gl.push([performance.now(), Math.max(Math.abs(a.left - b.left), Math.abs(a.top - b.top), Math.abs(a.right - b.right), Math.abs(a.bottom - b.bottom))]);
      if (window.__gl.length > 4000) window.__gl.splice(0, 1000);
    }
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);`;

const fails = [];
const ok = (name, cond, info) => { console.log((cond ? '  ok   ' : '  FAIL ') + name + (info == null ? '' : '  -> ' + JSON.stringify(info))); if (!cond) fails.push(name); };

async function run(kind) {
  console.log(kind);
  const b = kind === 'webkit' ? await pw.webkit.launch() : await pw.chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  try {
    const open = async (surah, hold) => {
      const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
      await ctx.addInitScript({ content: FAKE + WATCH + `;localStorage.setItem('sabaq.recognizer2', JSON.stringify('browser')); localStorage.setItem('sabaq.surah', ${surah}); localStorage.setItem('sabaq.teacher', 'false');` });
      if (hold) await ctx.route(/fonts\.gstatic\.com/, async r => { await new Promise(x => setTimeout(x, hold)); await r.continue().catch(() => {}); });
      const page = await ctx.newPage(), errs = [];
      page.on('pageerror', e => errs.push(e.message));
      await page.goto(PAGE, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1200);
      return { ctx, page, errs };
    };
    const say = (page, words) => page.evaluate(w => __say(w, { gap: 300, pause: 700 }), words);
    const words = (page, s, a, n) => page.evaluate(([s, a, n]) => window.QURAN[s - 1].a[a - 1][1].split(' ').slice(0, n), [s, a, n]);
    const statusH = page => page.evaluate(() => Math.round(document.getElementById('status').getBoundingClientRect().height));

    // ------------------------------------------------------------ 1. the font arrives late
    {
      const { ctx, page, errs } = await open(67, HOLD);
      const heights = [await statusH(page)];
      const ticks0 = await page.evaluate(() => window.__fillTicks);
      await page.waitForTimeout(1500);
      ok('microphone off: the fill\'s timer does not run', (await page.evaluate(() => window.__fillTicks)) === ticks0 && ticks0 === 0, ticks0);
      await page.click('#micBtn'); await page.waitForTimeout(600); heights.push(await statusH(page));
      await say(page, await words(page, 67, 1, 5)); await page.waitForTimeout(500); heights.push(await statusH(page));
      const before = await page.evaluate(() => ({ font: window.__fontAt, cur: (document.querySelector('.w.cur') || {}).textContent }));
      // wait for the font
      const t = Date.now(); while (Date.now() - t < HOLD + 8000 && !(await page.evaluate(() => window.__fontAt))) await page.waitForTimeout(200);
      await page.waitForTimeout(800);
      const r = await page.evaluate(() => {
        const F = window.__fontAt, after = window.__gl.filter(x => x[0] >= F);
        // the first frame from which the box stays within 2 px
        let settled = null; for (let i = after.length - 1; i >= 0; i--) { if (after[i][1] > 2) break; settled = after[i][0]; }
        const worst = Math.max(0, ...after.filter(x => x[0] < F + 300).map(x => x[1]));
        return { fontAt: Math.round(F), settledMs: settled == null ? null : Math.round(settled - F), worstFirst300: +worst.toFixed(1), frames: after.length, last: after.length ? +after[after.length - 1][1].toFixed(1) : null };
      });
      ok('font held back ' + HOLD / 1000 + ' s: the box is within 2 px of the word within 300 ms of the font arriving', !!r.fontAt && r.settledMs != null && r.settledMs <= 300 && before.font === 0, Object.assign(r, { cur: before.cur }));
      // the status line keeps its height (idle, listening, following, and with the microphone off again)
      await page.click('#micBtn'); await page.waitForTimeout(500); heights.push(await statusH(page));
      const ticks1 = await page.evaluate(() => window.__fillTicks); await page.waitForTimeout(1000);
      ok('the status line keeps its height', heights.every(h => h === heights[0]), heights);
      ok('microphone off again: no timer ticks from the fill', (await page.evaluate(() => window.__fillTicks)) === ticks1, ticks1);
      ok('?check=1: no difference from a full draw (font page)', !errs.some(e => /check=1/.test(e)), errs.slice(0, 2));
      // 4. the fill, right to left, at three fixed states
      for (const f of [0.25, 0.55, 0.85]) {
        const box = await page.evaluate(f => { const fl = document.querySelector('.glide .fill'), g = document.querySelector('.glide'); fl.style.transition = 'none'; fl.style.transform = 'scaleX(' + f + ')'; g.style.opacity = '1'; const r = g.getBoundingClientRect(); return { x: r.left - 6, y: r.top - 6, width: r.width + 12, height: r.height + 12 }; }, f);
        await page.screenshot({ path: path.join(SHOTS, 'glide-' + kind + '-' + f + '.png'), clip: box });
      }
      await ctx.close();
    }

    // ------------------------------------------------------------ 2. Start here, far down a long surah
    {
      const { ctx, page, errs } = await open(2, 0);
      await page.waitForTimeout(800);
      const p = await page.evaluate(() => window.__sabaqLesson.pos(2, 200));
      await page.evaluate(p => document.querySelector('.w[data-p="' + p + '"]').click(), p);
      await page.waitForTimeout(400);
      await page.evaluate(() => [...document.querySelectorAll('dialog[open] button')].find(x => x.textContent === 'Start here').click());
      await page.waitForTimeout(600);
      await page.click('#micBtn'); await page.waitForTimeout(600);
      await say(page, await words(page, 2, 200, 4));
      await page.waitForTimeout(1200);
      const r = await page.evaluate(p => {
        const c = document.querySelector('.w.cur'), g = document.querySelector('.glide'), m = document.getElementById('main').getBoundingClientRect();
        if (!c) return { cur: null };
        const a = g.getBoundingClientRect(), w = c.getBoundingClientRect();
        return { at: +c.dataset.p - p, inView: w.top >= m.top && w.bottom <= m.bottom, off: +Math.max(Math.abs(a.left - w.left), Math.abs(a.top - w.top), Math.abs(a.right - w.right), Math.abs(a.bottom - w.bottom)).toFixed(1), wordTop: Math.round(w.top - m.top) };
      }, p);
      ok("'Start here' at 2:200, then 4 words: the word being said is on the screen", r.at === 4 && r.inView, r);
      ok('...and the box is within 2 px of it', r.off != null && r.off <= 2, r);
      ok('?check=1: no difference from a full draw (Al-Baqarah)', !errs.some(e => /check=1/.test(e)), errs.slice(0, 2));
      await ctx.close();
    }
  } finally { await b.close(); }
}

(async () => {
  for (const k of ['chromium', 'webkit']) if (!process.env.ONLY || process.env.ONLY === k) await run(k);
  console.log(fails.length ? '\n' + fails.length + ' FAILED' : '\nall passed');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error('FAILED', e.message); process.exit(1); });
