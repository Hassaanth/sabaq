// Realistic sessions through the real microphone path (fake mic + simulated reciter), each in a fresh page,
// iPhone-sized, CPU slowed (SLOW, default 4). Prints what the reciter would see: tally, marks, key moments.
const fs = require('fs'), path = require('path');
const { chromium } = require(process.env.PW_DIR + '/node_modules/playwright');
const SESSIONS = require(process.env.SESS);
(async () => {
  const P = process.env.PROJ, only = (process.env.ONLY || '').split(',').filter(Boolean);
  const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--autoplay-policy=no-user-gesture-required'] });
  let pass = 0, n = 0;
  for (const [name, S] of Object.entries(SESSIONS)) {
    if (only.length && !only.some(o => name.startsWith(o))) continue;
    const ctx = await browser.newContext({ colorScheme: process.env.DARK ? 'dark' : 'light', viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
    await ctx.addInitScript({ content: fs.readFileSync(path.join(P, 'tests/fake-mic.js'), 'utf8') + '\n' + fs.readFileSync(path.join(P, 'tests/user-sim.js'), 'utf8') + `
      window.__asrLog = []; window.__simRate = ${S.rate}; window.__simReciter = ${S.reciter || 7};
      localStorage.setItem('sabaq.recognizer2', JSON.stringify('model')); localStorage.setItem('sabaq.surah', ${S.open});
      localStorage.setItem('sabaq.asrServer', JSON.stringify(${JSON.stringify(process.env.ASR || 'ws://localhost:8787/asr')}));` });
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: +(process.env.SLOW || 4) });
    await page.goto(process.env.URL || 'http://localhost:8787/', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2500);
    const r = await page.evaluate(async script => { __sim.startRecording(); const t0 = performance.now(); await __sim.run(script); const rep = __sim.report(); rep.asr = __asrLog.filter(x => x.kind !== 'partial' && !/^locked|^  suspect/.test(x.text)).map(x => ((x.at - t0) / 1000).toFixed(1) + ' ' + x.kind + ' ' + x.seg + ' ' + (x.text || '')); return rep; }, S.script);
    if (process.env.SHOT) { await page.evaluate(() => { const w = document.querySelector('.w.fx') || document.querySelector('.w.s4'); if (w) w.scrollIntoView({ block: 'center' }); }); await page.waitForTimeout(400); await page.screenshot({ path: process.env.SHOT + '-' + name + '.png' }); }
    const ok = S.expect(r) && !errs.filter(e => !/404/.test(e)).length;
    n++; if (ok) pass++;
    console.log((ok ? 'PASS ' : 'FAIL ') + name + '  tally ' + r.tally + '  marks ' + JSON.stringify(r.marks));
    if (!ok || process.env.VERBOSE) console.log(r.timeline.filter(l => !/^\S+ Following you · Al-Mulk 67:\d+( · reading…)?  @/.test(l)).slice(0, 60).join('\n'));
    if (process.env.ASRLOG) console.log(r.asr.join(String.fromCharCode(10)));
    if (errs.length) console.log('  errors: ' + errs.slice(0, 4).join(' | '));
    await ctx.close();
  }
  console.log(pass + '/' + n + ' sessions passed');
  await browser.close();
})().catch(e => { console.error('FAILED', e.message); process.exit(1); });
