// The owner's own recitation, replayed: each server/recordings/*.pcm (16 kHz, 16-bit mono, saved by the speech server
// with RECORD=1; the recordings stay on this PC and are never committed) is played through the fake microphone of the
// simulated iPhone (tests/phone-page.cjs), once with the early word check off (?early=0) and once with it on (the
// default). Prints the tally, the marks and the stops of each, and fails if a recording is stopped more often with the
// early check on than off. Skips (passes) with a message when there are no recordings.
//   OPEN=36       the surah the page has open (the app finds the place itself; default 36)
//   ONLY=a,b      only the recordings whose names start so      VERBOSE=1  the status lines of each run   ASRLOG=1  the speech log
//   ASR_URL / ASR, URL: the test servers (defaults 8788 and 5175)
const fs = require('fs'), path = require('path');
const { openPhone, launch, PROJ, PAGE } = require('./phone-page.cjs');

const DIR = path.join(PROJ, 'server', 'recordings');
const OPEN = +(process.env.OPEN || 36);
// raw 16 kHz 16-bit mono PCM -> a WAV file the page can decode
function wav(pcm) {
  if (pcm.length % 2) pcm = pcm.subarray(0, pcm.length - 1);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
// how many times the reciter was stopped (as tests/sessions-yaseen.cjs counts them)
const stops = tl => { let n = 0, on = false; for (const l of tl) { if (/>>>/.test(l)) continue; const st = /^\S+ Stopped/.test(l); if (st && !on) n++; on = st || /^\S+ (Listen|Your turn)/.test(l); } return n; };

async function play(browser, name, body, early) {
  const url = new URL('/__rec/' + name + '.wav', PAGE).href;
  const ph = await openPhone(browser, { open: OPEN, query: early ? '' : 'early=0',
    route: async page => { await page.route('**/__rec/*.wav', r => r.fulfill({ status: 200, contentType: 'audio/wav', body })); } });
  try {
    const r = await ph.page.evaluate(async url => {
      __sim.startRecording();
      document.getElementById('micBtn').click();
      await new Promise(r => setTimeout(r, 1800));
      await __play([{ url }, { silence: 5000 }]);
      document.getElementById('micBtn').click();
      await new Promise(r => setTimeout(r, 1500));
      const rep = __sim.report();
      rep.asr = __asrLog.filter(x => x.kind !== 'partial' && x.kind !== 'track' && !/^locked|^  suspect/.test(x.text || '')).map(x => (x.at / 1000).toFixed(1) + ' ' + x.kind + ' ' + x.seg + ' ' + (x.text || ''));
      return rep;
    }, url);
    if (process.env.ASRLOG) console.log(r.asr.join('\n'));
    const where = (r.timeline.find(l => /Following you · /.test(l)) || '').replace(/^.*Following you · ([^@[]*?)\s*(\[|@|$).*$/, '$1');
    return { tally: r.tally, marks: r.marks, stops: stops(r.timeline), where, timeline: r.timeline, errs: ph.errs.slice(0, 3) };
  } finally { await ph.close(); }
}

(async () => {
  const only = (process.env.ONLY || '').split(',').filter(Boolean);
  const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter(f => f.endsWith('.pcm') && (!only.length || only.some(o => f.startsWith(o)))).sort() : [];
  if (!files.length) { console.log('SKIP no recordings in ' + DIR + ' (the speech server saves them with RECORD=1 from a page opened with ?record=1)'); return; }
  const browser = await launch();
  let ok = true;
  for (const f of files) {
    const name = f.replace(/\.pcm$/, ''), body = wav(fs.readFileSync(path.join(DIR, f)));
    const secs = ((body.length - 44) / 32000).toFixed(0);
    const res = {};
    for (const early of [false, true]) {
      const r = res[early ? 'on' : 'off'] = await play(browser, name, body, early);
      console.log('  ' + name + ' (' + secs + ' s) early ' + (early ? 'on ' : 'off') + '  stops ' + r.stops + '  tally ' + r.tally + '  marks ' + JSON.stringify(r.marks) + (r.where ? '  at ' + r.where : '') + (r.errs.length ? '  errors: ' + r.errs.join(' | ') : ''));
      if (process.env.VERBOSE) console.log(r.timeline.slice(0, 80).join('\n'));
    }
    const pass = res.on.stops <= res.off.stops;
    ok = ok && pass;
    console.log((pass ? 'PASS ' : 'FAIL ') + name + '  stops with the early check ' + res.on.stops + ', without ' + res.off.stops);
  }
  await browser.close();
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error('FAILED', e.stack || e.message); process.exit(1); });
