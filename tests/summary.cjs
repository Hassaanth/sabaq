// The lesson around the recitation (W5), driven by text through tests/fake-sr.js (Web Speech, android pattern), so
// it is exact and fast. Teacher mode, Yaseen.
// 1. 36:1-5 (12 words), Finish: no percentage ("Recite a little more for a score.").
// 2. On to 36:11 with one self-fix (الكلام for القول, 36:7, corrected at once), one word the qari gave (رقابهم for
//    أعناقهم, 36:8, after "Your turn") and one overrule (جدارا for سدا, 36:9, "I said it right"). The summary: 1 fixed
//    yourself, 1 needed help, 1 marked right by you, a percentage, 'Nearly there', and 'Practise these' with the two
//    words in the order of the text. 'Recite from here' puts the cursor at the ayah's start.
// 3. The drill on 36:8 (from the word dialog): 1 of 3 after a clean pass, 0 after a mistake, 3 of 3 after three clean
//    passes.
// 4. Reload: the history holds the two words (not the overruled one), with a faint dot on each.
// 5. The clock moved a day on (Date.now overridden in an init script): the 'Review due' chip. 36:7 recited clean:
//    القول moves on to 3 days.
// 6. localStorage blocked: the page still works and shows the summary.
// env: URL (default http://localhost:5175/index.html), CHROME, PW_DIR
const fs = require('fs'), path = require('path');
const { chromium } = require((process.env.PW_DIR || path.join(process.env.LOCALAPPDATA || '', 'sabaq-tools')) + '/node_modules/playwright');
const P = path.resolve(__dirname, '..');
const PAGE = (() => { const u = new URL(process.env.URL || 'http://localhost:5175/index.html'); u.searchParams.set('fakesr', 'android'); return u.href; })();
const FAKE = fs.readFileSync(path.join(P, 'tests/fake-sr.js'), 'utf8');
const DAY = 864e5;

const fails = [];
const ok = (name, cond, info) => { console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond || info == null ? '' : '  -> ' + JSON.stringify(info))); if (!cond) fails.push(name); };

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--autoplay-policy=no-user-gesture-required'] });
  const t0 = Date.now();
  try {
    // ------------------------------------------------------------ a lesson
    const ctx = await b.newContext({ viewport: { width: 1200, height: 900 } });
    await ctx.addInitScript({ content: FAKE + `;localStorage.setItem('sabaq.recognizer2', JSON.stringify('browser')); localStorage.setItem('sabaq.surah', 36);` });
    const page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(e.message));
    const status = () => page.evaluate(() => document.getElementById('statusText').textContent);
    const until = async (re, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (re.test(await status())) return true; await page.waitForTimeout(150); } return false; };
    const say = (words, pause = 900) => page.evaluate(([w, p]) => __say(w, { gap: 280, pause: p }), [words, pause]);
    const ayah = (s, a) => page.evaluate(([s, a]) => window.QURAN[s - 1].a[a - 1][1].split(' '), [s, a]);
    const sayAyah = async (s, a) => say(await ayah(s, a));
    const mic = async () => { await page.click('#micBtn'); await page.waitForTimeout(700); };
    const finish = async () => { await page.click('#finishBtn'); await page.waitForTimeout(400); };
    const close = async () => { await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close())); await page.waitForTimeout(150); };
    const sum = () => page.evaluate(() => ({
      nums: [...document.querySelectorAll('#sumBody .score b')].map(x => x.textContent),
      verdict: (document.querySelector('#sumBody .verdict') || {}).textContent || '', pct: !!document.querySelector('#sumBody .verdict .pct'),
      facts: (document.querySelector('#sumBody .facts') || {}).textContent || '',
      rows: [...document.querySelectorAll('#sumBody .prow')].map(r => +r.dataset.p),
      end: (document.querySelector('#sumBody .closing') || {}).textContent || '',
      tajweed: /Sabaq checks the words, not tajweed\./.test(document.getElementById('sumBody').textContent) }));
    const drill = () => page.evaluate(() => document.getElementById('drillChip').hidden ? '' : document.getElementById('drillText').textContent);
    const hist = () => page.evaluate(() => JSON.parse(localStorage.getItem('sabaq.history') || '{}'));

    await page.goto(PAGE, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1500);
    const pos = await page.evaluate(() => { const L = window.__sabaqLesson; return { qul: L.pos(36, 7) + 2, aanaq: L.pos(36, 8) + 3, sadd: L.pos(36, 9) + 4, a7: L.pos(36, 7), a8: L.pos(36, 8) }; });
    await mic();
    for (let a = 1; a <= 5; a++) await sayAyah(36, a);
    await page.waitForTimeout(800);
    await finish();
    let s = await sum();
    ok('under 30 judged words: no percentage, "Recite a little more for a score."', !s.pct && /Recite a little more for a score\./.test(s.verdict) && s.nums[0] === '12', s);
    await close(); await mic();

    await sayAyah(36, 6);
    await say(['لقد', 'حق', 'الكلام', 'على']);
    const st1 = await until(/Stop/, 6000);
    await say(['القول', 'على', 'أكثرهم', 'فهم', 'لا', 'يؤمنون']);
    await say(['إنا', 'جعلنا', 'في', 'رقابهم', 'أغلالا']);
    const st2 = await until(/Your turn/, 16000);
    await page.waitForTimeout(300);
    await say(['أعناقهم', 'أغلالا', 'فهي', 'إلى', 'الأذقان', 'فهم', 'مقمحون']);
    await say(['وجعلنا', 'من', 'بين', 'أيديهم', 'جدارا', 'ومن'], 200);
    const st3 = await until(/Stop/, 6000);
    await page.click('#saidBtn'); await page.waitForTimeout(300);
    await say(['ومن', 'خلفهم', 'سدا', 'فأغشيناهم', 'فهم', 'لا', 'يبصرون']);
    await sayAyah(36, 10); await sayAyah(36, 11);
    await page.waitForTimeout(1500);
    ok('stopped at the self-fix, the qari word and the overrule', st1 && st2 && st3, { st1, st2, st3 });
    if (process.env.VERBOSE) console.log(await page.evaluate(() => { const L = window.__sabaqLesson; const out = []; for (let p = L.pos(36, 6); p < L.pos(36, 10); p++) { const sp = document.querySelector('.w[data-p="' + p + '"]'); out.push(sp.textContent + ':' + sp.className.replace('w ', '')); } return out.join(' | ') + ' __dropped=' + window.__dropped; }));
    await finish();
    s = await sum();
    ok('three numbers: 1 fixed yourself, 1 needed help; 1 marked right by you as a side note', s.nums[1] === '1' && s.nums[2] === '1' && +s.nums[0] >= 55 && /(^|\D)1 word you marked as said right/.test(s.facts), s);
    ok('a percentage and the verdict "Nearly there"', s.pct && /Nearly there\. Go over these words, then recite it once more\./.test(s.verdict), s.verdict);
    ok('"Practise these": the two words in the order of the text', JSON.stringify(s.rows) === JSON.stringify([pos.qul, pos.aanaq]), { rows: s.rows, want: [pos.qul, pos.aanaq] });
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    const praise = await page.evaluate(() => window.__sabaqLesson.Lesson.praised.map(p => p - window.__sabaqLesson.pos(36, 1)));
    ok('praise while reciting: clean ayahs glow (36:1-6, 36:10-11), not those with a mark', JSON.stringify(praise) === '[0,2,5,8,11,18,56,68]', praise);
    ok('the honest line and a true, specific last line', s.tajweed && /on your own, and fixed 1 mistake yourself\./.test(s.end), s.end);
    await page.click(`#sumBody .prow[data-p="${pos.aanaq}"] .p-from`); await page.waitForTimeout(300);
    const c1 = await page.evaluate(() => ({ c: window.__sabaqLesson.c, open: !!document.querySelector('dialog[open]') }));
    ok('"Recite from here" puts the cursor at the ayah\'s start (36:8)', c1.c === pos.a8 && !c1.open, c1);

    // ------------------------------------------------------------ the drill
    await page.click(`.w[data-p="${pos.aanaq}"]`); await page.waitForTimeout(250);
    await page.click('#drillBtn'); await page.waitForTimeout(250);
    const d0 = await drill(), c2 = await page.evaluate(() => window.__sabaqLesson.c);
    ok('the drill starts at 0 of 3, the cursor at 36:8', /0 of 3/.test(d0) && c2 === pos.a8, { d0, c2 });
    await mic();
    const passes = [];
    await sayAyah(36, 8); await page.waitForTimeout(500); passes.push(await drill());
    await say(['إنا', 'جعلنا', 'في', 'رقابهم', 'أغلالا']); await until(/Stop/, 6000); passes.push(await drill());
    await until(/Your turn/, 16000); await page.waitForTimeout(300);
    for (let i = 0; i < 3; i++) { await sayAyah(36, 8); await page.waitForTimeout(500); passes.push(await drill()); }
    ok('the drill: 1 after a clean pass, 0 at a mistake, 3 of 3 after three clean passes', /1 of 3/.test(passes[0]) && /0 of 3/.test(passes[1]) && /3 of 3/.test(passes[4]), passes);
    await finish(); await close();
    const h1 = await hist();
    ok('the history: the two words, not the overruled one', !!h1[pos.qul] && !!h1[pos.aanaq] && !h1[pos.sadd] && Object.keys(h1).length === 2, h1);

    // ------------------------------------------------------------ reload
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1500);
    const r1 = await page.evaluate(() => ({ weak: [...document.querySelectorAll('.w[data-weak]')].map(x => +x.dataset.p), chip: !document.getElementById('dueChip').hidden, n: window.__sabaqLesson.History.map.size }));
    ok('reload: the history is there, a faint dot on each word, nothing due yet', r1.n === 2 && r1.weak.length === 2 && r1.weak.includes(pos.qul) && !r1.chip, r1);

    // ------------------------------------------------------------ a day later
    await ctx.addInitScript({ content: `{ const n = Date.now.bind(Date); Date.now = () => n() + ${DAY + 60000}; }` });
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1500);
    const chip = await page.evaluate(() => document.getElementById('dueChip').hidden ? '' : document.getElementById('dueGo').textContent);
    ok('a day later: "Review due: 2 weak spots in Yaseen"', chip === 'Review due: 2 weak spots in Yaseen', chip);
    await page.click('#dueGo'); await page.waitForTimeout(300);
    const dueRows = await page.evaluate(() => [...document.querySelectorAll('#sumBody .prow')].map(r => +r.dataset.p));
    ok('the chip opens the two words to practise', JSON.stringify(dueRows) === JSON.stringify([pos.qul, pos.aanaq]), dueRows);
    await page.click(`#sumBody .prow[data-p="${pos.qul}"] .p-from`); await page.waitForTimeout(300);
    await mic(); await sayAyah(36, 7); await page.waitForTimeout(1200);
    await finish();
    const h2 = await page.evaluate(q => { const H = window.__sabaqLesson.History, e = H.map.get(q); return { e, days: e ? (H.dueAt(e) - e[1]) / 864e5 : null, chip: document.getElementById('dueChip').hidden ? '' : document.getElementById('dueGo').textContent }; }, pos.qul);
    ok('a clean recitation moves the word on to 3 days', h2.e && h2.e[2] === 1 && h2.days === 3 && h2.chip === 'Review due: 1 weak spot in Yaseen', h2);

    // "I said it right" after Finish wrote the history: the word is taken back out of it, and loses its dot
    await close(); await mic();
    const bain = pos.a8 + (await ayah(36, 8)).length + 2;
    await sayAyah(36, 8);
    await say(['وجعلنا', 'من', 'الأرض', 'أيديهم']);
    const st4 = await until(/Stop/, 6000);
    await finish();
    const h3 = await hist();
    await close();
    await page.click(`.w[data-p="${bain}"]`); await page.waitForTimeout(250);
    await page.evaluate(() => [...document.querySelectorAll('dialog[open] button')].find(x => x.textContent === 'I said it right').click());
    await page.waitForTimeout(300); await close();
    const h4 = await hist(), dot4 = await page.evaluate(p => document.querySelector(`.w[data-p="${p}"]`).hasAttribute('data-weak'), bain);
    ok('a wrong word written by Finish, then "I said it right": out of the history, no dot', st4 && !!h3[bain] && !h4[bain] && !dot4 && !!h4[pos.qul], { st4, h3, h4, dot4, bain });
    ok('no page errors', !errs.length, errs);
    await ctx.close();

    // ------------------------------------------------------------ storage blocked
    const ctx2 = await b.newContext({ viewport: { width: 1200, height: 900 } });
    await ctx2.addInitScript({ content: FAKE + `;Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });` });
    const pg = await ctx2.newPage(); const errs2 = []; pg.on('pageerror', e => errs2.push(e.message));
    await pg.goto(PAGE, { waitUntil: 'domcontentloaded' }); await pg.waitForTimeout(1500);
    await pg.click('#micBtn'); await pg.waitForTimeout(700);
    for (const a of [1, 2]) { const w = await pg.evaluate(a => window.QURAN[66].a[a - 1][1].split(' '), a); await pg.evaluate(w => __say(w, { gap: 280, pause: 900 }), w); }
    await pg.waitForTimeout(1000);
    await pg.click('#finishBtn'); await pg.waitForTimeout(400);
    const bl = await pg.evaluate(() => ({ open: document.getElementById('sumDlg').open, nums: [...document.querySelectorAll('#sumBody .score b')].map(x => x.textContent), surah: document.getElementById('surahLabel').textContent }));
    ok('localStorage blocked: the page works and shows the summary', bl.open && +bl.nums[0] >= 15 && !errs2.length, { bl, errs2 });
    await ctx2.close();
  } catch (e) { fails.push('crashed: ' + e.message); console.log('  FAIL crashed: ' + e.stack); }
  await b.close();
  console.log((fails.length ? fails.length + ' FAILED' : 'all passed') + ' in ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s');
  process.exit(fails.length ? 1 : 0);
})();
