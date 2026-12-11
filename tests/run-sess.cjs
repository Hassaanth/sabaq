// Realistic sessions through the real microphone path (fake mic + simulated reciter), each in a fresh page,
// iPhone-sized, CPU slowed (SLOW, default 4). Prints what the reciter would see: tally, marks, key moments.
//   ASR_URL (or ASR) the speech server (default the test server, 8788; never the owner's live server); URL the page;
//   ONLY=prefix,prefix  VERBOSE=1 the timeline  ASRLOG=1 what the server returned (ASRFULL=1 with the locked/suspect lines)
const fs = require('fs'), path = require('path');
const { chromium } = require((process.env.PW_DIR || path.join(process.env.LOCALAPPDATA || '', 'sabaq-tools')) + '/node_modules/playwright');
const { notLive } = require('./net-proxy.cjs');
const SESSIONS = require(process.env.SESS);
const ASR = process.env.ASR_URL || process.env.ASR || 'ws://localhost:8788/asr';
// (a failed request is forgiven only for the site icon and Quran.com's audio, which can 404 or time out now and then)
const forgiven = m => /favicon\.ico|^https:\/\/([a-z0-9-]+\.)*(quran\.com|qurancdn\.com|quranicaudio\.com)\//i.test((m.location() || {}).url || '');
(async () => {
  const P = process.env.PROJ || path.join(__dirname, '..'), only = (process.env.ONLY || '').split(',').filter(Boolean);
  notLive(ASR);
  const browser = await chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--autoplay-policy=no-user-gesture-required'] });
  let pass = 0, n = 0;
  for (const [name, S] of Object.entries(SESSIONS)) {
    if (only.length && !only.some(o => name.startsWith(o))) continue;
    const ctx = await browser.newContext({ colorScheme: process.env.DARK ? 'dark' : 'light', viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
    await ctx.addInitScript({ content: fs.readFileSync(path.join(P, 'tests/fake-mic.js'), 'utf8') + '\n' + fs.readFileSync(path.join(P, 'tests/user-sim.js'), 'utf8') + `
      window.__asrLog = []; window.__simRate = ${S.rate}; window.__simReciter = ${S.reciter || 7};
      localStorage.setItem('sabaq.recognizer2', JSON.stringify('model')); localStorage.setItem('sabaq.surah', ${S.open});
      localStorage.setItem('sabaq.asrServer', JSON.stringify(${JSON.stringify(ASR)}));
      for (const [k, v] of Object.entries(${JSON.stringify(S.store || {})})) localStorage.setItem('sabaq.' + k, JSON.stringify(v));` });
    const page = await ctx.newPage();
    // (S.block: requests that fail, e.g. Quran.com's word audio, to test the qari not loading)
    if (S.block) await page.route(S.block, rt => rt.abort());
    const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !forgiven(m)) errs.push(m.text()); });
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: +(process.env.SLOW || 4) });
    await page.goto((process.env.URL || 'http://localhost:5175/index.html') + (S.query ? ((process.env.URL || '').includes('?') ? '&' : '?') + S.query : ''), { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2500);
    const r = await page.evaluate(async ([script, full]) => { __sim.startRecording(); const t0 = performance.now(); await __sim.run(script); const rep = __sim.report(); rep.asr = __asrLog.filter(x => x.kind !== 'partial' && (full || !/^locked|^  suspect/.test(x.text))).map(x => ((x.at - t0) / 1000).toFixed(1) + ' ' + x.kind + ' ' + x.seg + ' ' + (x.text || '')); return rep; }, [S.script, !!process.env.ASRFULL]);
    if (process.env.SHOT) { await page.evaluate(() => { const w = document.querySelector('.w.fx') || document.querySelector('.w.s4'); if (w) w.scrollIntoView({ block: 'center' }); }); await page.waitForTimeout(400); await page.screenshot({ path: process.env.SHOT + '-' + name + '.png' }); }
    // (no session may get help for a pause unless it is about that: no 'Take your time', no hint, no prompt)
    const helped = !S.allowHelp && ((r.cues || []).some(c => /^(wait|hint|prompt)$/.test(c.what)) || r.timeline.some(l => /Take your time/.test(l)));
    if (helped) console.log('  help for a pause was given: ' + JSON.stringify((r.cues || []).filter(c => /^(wait|hint|prompt)$/.test(c.what)).map(c => c.what + '@' + c.t)));
    const ok = S.expect(r) && !errs.length && !helped;
    n++; if (ok) pass++;
    console.log((ok ? 'PASS ' : 'FAIL ') + name + '  tally ' + r.tally + '  marks ' + JSON.stringify(r.marks));
    if (!ok || process.env.VERBOSE) console.log(r.timeline.filter(l => !/^\S+ Following you · Al-Mulk 67:\d+( · reading…)?  @/.test(l)).slice(0, 60).join('\n'));
    if (process.env.ASRLOG || process.env.ASRFULL) console.log(r.asr.join(String.fromCharCode(10)));
    if (errs.length) console.log('  errors: ' + errs.slice(0, 4).join(' | '));
    await ctx.close();
  }
  console.log(pass + '/' + n + ' sessions passed');
  await browser.close();
  if (pass !== n) process.exitCode = 1;   // (a queue that trusts exit codes must see a failed session)
})().catch(e => { console.error('FAILED', e.message); process.exit(1); });
