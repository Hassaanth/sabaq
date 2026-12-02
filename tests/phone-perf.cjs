// Phone-like run in real Chromium: iPhone-size screen, CPU slowed 4x. Measures the page's own work while
// reciting (long tasks that block the screen), and the highlight lag, through the speech server.
const fs = require('fs'), path = require('path');
const { chromium } = require(process.env.PW_DIR + '/node_modules/playwright');
(async () => {
  const P = process.env.PROJ, mode = process.env.MODE || 'lag';
  const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  await ctx.addInitScript({ content: fs.readFileSync(path.join(P, 'tests/fake-mic.js'), 'utf8') + '\n' + fs.readFileSync(path.join(P, 'tests/user-sim.js'), 'utf8') + `
    window.__long = []; try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true }); } catch (e) {}
    localStorage.setItem('sabaq.recognizer2', JSON.stringify('model')); localStorage.setItem('sabaq.asrServer', JSON.stringify('ws://localhost:8787/asr'));` });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: +process.env.SLOW || 4 });
  await page.goto(process.env.URL);
  await page.waitForTimeout(3000);
  const loadLong = await page.evaluate(() => { const l = window.__long.slice(); window.__long.length = 0; return l; });
  const res = await page.evaluate(async ([mode]) => {
    document.getElementById('micBtn').click(); await new Promise(r => setTimeout(r, 2500));
    const r = mode === 'lag' ? await __sim.lag(67, 1, 5) : await __sim.lag(+mode.split(':')[0], +mode.split(':')[1], +mode.split(':')[2]);
    r.tally = ['nOk', 'nCheck', 'nMiss'].map(id => document.getElementById(id).textContent).join('/');
    r.words = document.querySelectorAll('.w').length;
    return r;
  }, [mode]);
  const long = await page.evaluate(() => window.__long);
  const sum = a => a.reduce((x, y) => x + y, 0);
  console.log(JSON.stringify({ surahWords: res.words, lagMedian: res.median, lagP90: res.p90, lagMax: res.max, tally: res.tally,
    pageLoadLongTasks: loadLong.length + ' (' + sum(loadLong) + ' ms, max ' + Math.max(0, ...loadLong) + ')',
    recitingLongTasks: long.length + ' (' + sum(long) + ' ms total, max ' + Math.max(0, ...long) + ' ms)' }));
  await browser.close();
})().catch(e => { console.error('FAILED', e.message); process.exit(1); });
