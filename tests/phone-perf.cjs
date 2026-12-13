// Phone-like run in real Chromium: iPhone-size screen, CPU slowed 4x. Measures the page's own work while
// reciting (long tasks that block the screen), and the highlight lag, through the speech server.
//   ASR_URL (or ASR)  the speech server (default the test server, ws://localhost:8788/asr; never the owner's live server)
//   URL               the page (default http://localhost:5175/index.html); ?rec=5 another reciter, ?rate=1.3 faster
//   NET               a bad network in front of the server (tests/net-proxy.cjs on NET_PORT, default 8790), e.g.
//                     NET=delay=100 (ms each way), NET=up=200 (upload capped at 200 kbps), NET=delay=50,jitter=30
//   MODE              lag (default: Al-Mulk 1-5) or surah:from:to
const fs = require('fs'), path = require('path');
const P = process.env.PROJ || path.join(__dirname, '..');
const { chromium } = require((process.env.PW_DIR || path.join(process.env.LOCALAPPDATA || '', 'sabaq-tools')) + '/node_modules/playwright');
const { startProxy, parseNet, notLive } = require('./net-proxy.cjs');
(async () => {
  const mode = process.env.MODE || 'lag';
  const URL_ = process.env.URL || 'http://localhost:5175/index.html';
  let asr = process.env.ASR_URL || process.env.ASR || 'ws://localhost:8788/asr';
  notLive(asr);
  let proxy = null;
  if (process.env.NET) {
    proxy = await startProxy(Object.assign({ port: +(process.env.NET_PORT || 8790), target: asr.replace(/^ws/, 'http').replace(/\/asr$/, '') }, parseNet(process.env.NET)));
    asr = proxy.ws;
  }
  const q = new URL(URL_).searchParams, rec = +(q.get('rec') || process.env.REC || 7), rate = +(q.get('rate') || process.env.RATE || 1);
  const browser = await chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  await ctx.addInitScript({ content: fs.readFileSync(path.join(P, 'tests/fake-mic.js'), 'utf8') + '\n' + fs.readFileSync(path.join(P, 'tests/user-sim.js'), 'utf8') + `
    window.__long = []; try { new PerformanceObserver(l => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ type: 'longtask', buffered: true }); } catch (e) {}
    window.__simReciter = ${rec};
    localStorage.setItem('sabaq.recognizer2', JSON.stringify('model')); localStorage.setItem('sabaq.asrServer', JSON.stringify(${JSON.stringify(asr)}));` });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: +process.env.SLOW || 4 });
  await page.goto(URL_);
  await page.waitForTimeout(3000);
  const loadLong = await page.evaluate(() => { const l = window.__long.slice(); window.__long.length = 0; return l; });
  const res = await page.evaluate(async ([mode, rate]) => {
    document.getElementById('micBtn').click(); await new Promise(r => setTimeout(r, 2500));
    const r = mode === 'lag' ? await __sim.lag(67, 1, 5, rate) : await __sim.lag(+mode.split(':')[0], +mode.split(':')[1], +mode.split(':')[2], rate);
    r.tally = ['nOk', 'nCheck', 'nMiss'].map(id => document.getElementById(id).textContent).join('/');
    r.words = document.querySelectorAll('.w').length;
    // (how long each drawing of the page took (app.js renderNow, window.__renderMs), and the fill's timer ticks)
    const d = (window.__renderMs || []).slice().sort((x, y) => x - y);
    r.render = d.length ? { n: d.length, median: +d[d.length >> 1].toFixed(2), p90: +d[Math.floor(d.length * 0.9)].toFixed(2), max: +d[d.length - 1].toFixed(1), surahBuild: window.__buildMs } : null;
    return r;
  }, [mode, rate]);
  const long = await page.evaluate(() => window.__long);
  const sum = a => a.reduce((x, y) => x + y, 0);
  // (whether the lag grows: the median of the first and the last quarter of the words, in the order they were said)
  const lags = res.lags.split(' ').map(x => (x === 'x' ? null : +x)), n = lags.length, quarter = a => { const ok = a.filter(x => x != null).sort((x, y) => x - y); return ok.length ? ok[ok.length >> 1].toFixed(1) + 's' : '-'; };
  console.log(JSON.stringify({ surahWords: res.words, lagMedian: res.median, lagP90: res.p90, lagMax: res.max, firstQuarter: quarter(lags.slice(0, n >> 2)), lastQuarter: quarter(lags.slice(n - (n >> 2))),
    followed: res.followed + '/' + n, jumps: res.jumps, maxJump: res.maxJump, render: res.render, tally: res.tally, net: process.env.NET || 'direct',
    pageLoadLongTasks: loadLong.length + ' (' + sum(loadLong) + ' ms, max ' + Math.max(0, ...loadLong) + ')',
    recitingLongTasks: long.length + ' (' + sum(long) + ' ms total, max ' + Math.max(0, ...long) + ' ms)' }));
  if (process.env.LAGS) console.log(res.lags);
  await browser.close();
  if (proxy) await proxy.close();
})().catch(e => { console.error('FAILED', e.message); process.exit(1); });
