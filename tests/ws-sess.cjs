// Chrome on a computer (the browser's own recognition, faked: words typed in as Chrome's results would come)
const fs = require('fs'), path = require('path'); const { chromium } = require((process.env.PW_DIR || path.join(process.env.LOCALAPPDATA || '', 'sabaq-tools')) + '/node_modules/playwright');
const P = process.env.PROJ || path.join(__dirname, '..');
// (the test servers: ASR_URL or ASR, default 8788; URL, default 5175. Never the owner's live server)
const ASR = require('./net-proxy.cjs').notLive(process.env.ASR_URL || process.env.ASR || 'ws://localhost:8788/asr');
const PAGE = (() => { const u = new URL(process.env.URL || 'http://localhost:5175/index.html'); u.searchParams.set('fakesr', 'android'); return u.href; })();
const T = [
  { name: 'Mulk 67:1-2 with Furqan open', open: 25, steps: [['say', 67, 1], ['say', 67, 2]], ok: r => !r.stopped && r.surah === 'Al-Mulk' && !r.marks.wrong && !r.marks.missed },
  { name: 'Furqan 25:61 with Mulk open', open: 67, steps: [['say', 25, 61], ['say', 25, 62]], ok: r => !r.stopped && r.surah === 'Al-Furqaan' && !r.marks.wrong && !r.marks.missed },
  { name: 'mistake, qari, whole ayah again', open: 36, steps: [['say', 36, 79], ['say', 36, 80], ['words', ['اوليس', 'الذي', 'خلق', 'السماوات', 'والارض', 'بقادر', 'علي', 'ان', 'امره', 'مثلهم']], ['until', 'Your turn', 16000], ['say', 36, 81], ['say', 36, 82]], ok: r => r.marks.fixed && !r.marks.wrong && !r.marks.missed },
  { name: 'mistake, qari, the word then carry on', open: 36, steps: [['say', 36, 79], ['say', 36, 80], ['words', ['اوليس', 'الذي', 'خلق', 'السماوات', 'والارض', 'بقادر', 'علي', 'ان', 'امره', 'مثلهم']], ['until', 'Your turn', 16000], ['words', ['يخلق', 'مثلهم', 'بلي', 'وهو', 'الخلاق', 'العليم']], ['say', 36, 82]], ok: r => r.marks.fixed && !r.marks.wrong && !r.marks.missed },
  { name: 'mistake, corrected at once (word, then on)', open: 36, steps: [['say', 36, 80], ['words', ['اوليس', 'الذي', 'خلق', 'السماوات', 'والارض', 'بقادر', 'علي', 'ان', 'امره', 'مثلهم']], ['until', 'Stopped', 8000], ['words', ['يخلق', 'مثلهم', 'بلي', 'وهو', 'الخلاق', 'العليم']], ['say', 36, 82]], ok: r => r.marks.fixed && !r.marks.wrong && !r.marks.missed },
];
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--autoplay-policy=no-user-gesture-required'] }); let pass = 0;
  for (const t of T) {
    const ctx = await b.newContext({ viewport: { width: 1200, height: 900 } });
    await ctx.addInitScript({ content: fs.readFileSync(path.join(P, 'tests/fake-sr.js'), 'utf8') + `;localStorage.setItem('sabaq.recognizer2', JSON.stringify('browser')); localStorage.setItem('sabaq.surah', ${t.open}); localStorage.setItem('sabaq.asrServer', JSON.stringify(${JSON.stringify(ASR)}));` });
    const page = await ctx.newPage(); const errs = []; page.on('pageerror', e => errs.push(e.message));
    await page.goto(PAGE, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2000);
    await page.click('#micBtn'); await page.waitForTimeout(800);
    const log = [];
    for (const st of t.steps) {
      if (st[0] === 'until') { const t0 = Date.now(); while (Date.now() - t0 < st[2]) { const s = await page.evaluate(() => document.getElementById('statusText').textContent); if (s.includes(st[1])) break; await page.waitForTimeout(200); } log.push('status: ' + (await page.evaluate(() => document.getElementById('statusText').textContent))); await page.waitForTimeout(400); continue; }
      const words = st[0] === 'say' ? await page.evaluate(([s, a]) => window.QURAN[s - 1].a[a - 1][1].split(' '), [st[1], st[2]]) : st[1];
      await page.evaluate(w => __say(w, { gap: 330, pause: 900 }), words);
      log.push('said ' + (st[0] === 'say' ? st[1] + ':' + st[2] : words.join(' ')) + ' -> ' + (await page.evaluate(() => document.getElementById('statusText').textContent)).slice(0, 80));
    }
    await page.waitForTimeout(2500);
    const r = await page.evaluate(() => { const m = {}; for (const [cls, k] of [['s4', 'wrong'], ['s5', 'missed'], ['fx', 'fixed'], ['s2', 'check']]) { const w = [...document.querySelectorAll('.w.' + cls)].map(e => e.textContent); if (w.length) m[k] = w; } return { marks: m, surah: document.getElementById('surahLabel').textContent, stopped: /Stopped|Listen to the qari|Your turn/.test(document.getElementById('statusText').textContent) }; });
    const ok = t.ok(r) && !errs.length; if (ok) pass++;
    console.log((ok ? 'PASS ' : 'FAIL ') + t.name + '  ' + JSON.stringify(r)); if (!ok) console.log('   ' + log.join('\n   ') + (errs.length ? '\n   errors: ' + errs.join(' | ') : ''));
    await ctx.close();
  }
  console.log(pass + '/' + T.length + ' passed'); await b.close();
  if (pass !== T.length) process.exitCode = 1;   // (a queue that trusts exit codes must see a failed session)
})();
