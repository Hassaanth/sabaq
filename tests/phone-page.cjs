// The simulated iPhone that tests/timing.cjs, tests/mic-race.cjs and tests/link-sess.cjs open: an iPhone-sized Chrome,
// CPU slowed 4x (SLOW), the fake microphone and the simulated reciter (tests/fake-mic.js, tests/user-sim.js), and a
// watcher that notes the moment the status line, the toast and the highlight change (window.__seen).
// The test servers by default: ASR_URL (or ASR), default ws://localhost:8788/asr; URL, default 5175. Never the live one.
const fs = require('fs'), path = require('path');
const { notLive } = require('./net-proxy.cjs');
const PROJ = process.env.PROJ || path.join(__dirname, '..');
const ASR = notLive(process.env.ASR_URL || process.env.ASR || 'ws://localhost:8788/asr');
const PAGE = process.env.URL || 'http://localhost:5175/index.html';
const chromium = () => require((process.env.PW_DIR || path.join(process.env.LOCALAPPDATA || '', 'sabaq-tools')) + '/node_modules/playwright').chromium;
const launch = () => chromium().launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--autoplay-policy=no-user-gesture-required'] });
// (a failed request is forgiven only for the site icon and Quran.com's audio, which can 404 or time out now and then)
const forgiven = m => /favicon\.ico|^https:\/\/([a-z0-9-]+\.)*(quran\.com|qurancdn\.com|quranicaudio\.com)\//i.test((m.location() || {}).url || '');

const WATCH = `
  window.__seen = [];
  addEventListener('DOMContentLoaded', () => {
    const st = document.getElementById('statusText'), to = document.getElementById('toast'), q = document.getElementById('quran');
    let s0 = '', t0 = '', c0 = null;
    const look = () => {
      const s = st.textContent.replace(/\\s+/g, ' '), t = to.dataset.show === '1' ? to.textContent : '', c = document.querySelector('.w.cur'), p = c ? +c.dataset.p : null;
      const now = performance.now();
      if (s !== s0) { s0 = s; window.__seen.push({ at: now, status: s }); }
      if (t !== t0) { t0 = t; if (t) window.__seen.push({ at: now, toast: t }); }
      if (p !== c0) { c0 = p; window.__seen.push({ at: now, cur: p }); }
    };
    const mo = new MutationObserver(look);
    mo.observe(st, { subtree: true, childList: true, characterData: true });
    mo.observe(to, { subtree: true, childList: true, characterData: true, attributes: true });
    mo.observe(q, { subtree: true, attributes: true, attributeFilter: ['class'] });
  });`;

// opts: open (surah), rate, reciter, asr (address, or null to leave the page to look for one), query ('&ulaw=1'),
// micDelayMs, init (more page script), route (async (page) => ...: e.g. to answer asr-url.json)
async function openPhone(browser, o = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  const asr = o.asr === undefined ? ASR : o.asr;
  if (asr) notLive(asr);
  await ctx.addInitScript({ content: fs.readFileSync(path.join(PROJ, 'tests/fake-mic.js'), 'utf8') + '\n' + fs.readFileSync(path.join(PROJ, 'tests/user-sim.js'), 'utf8') + WATCH + `
    window.__asrLog = []; window.__simRate = ${o.rate || 1}; window.__simReciter = ${o.reciter || 7}; window.__micDelayMs = ${o.micDelayMs || 0};
    localStorage.setItem('sabaq.recognizer2', JSON.stringify('model')); localStorage.setItem('sabaq.surah', ${o.open || 67});
    ${asr ? `localStorage.setItem('sabaq.asrServer', JSON.stringify(${JSON.stringify(asr)}));` : `localStorage.removeItem('sabaq.asrServer');`}
    ${o.init || ''}` });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !forgiven(m)) errs.push(m.text()); });
  if (o.route) await o.route(page);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: +(process.env.SLOW || 4) });
  const u = new URL(PAGE); for (const [k, v] of new URLSearchParams(o.query || '')) u.searchParams.set(k, v);
  await page.goto(u.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(o.settle != null ? o.settle : 2500);
  return { ctx, page, errs, close: () => ctx.close() };
}

const median = a => { const s = a.filter(x => x != null && isFinite(x)).sort((x, y) => x - y); return s.length ? s[(s.length - 1) >> 1] : null; };

module.exports = { openPhone, launch, median, ASR, PAGE, PROJ };
