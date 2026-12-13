// Runs Sabaq's speech server on this computer and makes it reachable from your phone, for free:
//   1. starts the speech server (asr-server.js) unless one is already running on PORT,
//   2. opens a free Cloudflare quick tunnel to it (a public HTTPS address; no account needed),
//   3. once that address answers /health through Cloudflare, publishes it in asr-url.json on the Sabaq website
//      (git commit + push, from the main branch only), so https://hassaanth.github.io/sabaq/ finds the server by
//      itself. The address changes each time the tunnel starts; the website always reads the latest one, and uses
//      its in-browser model when the server isn't running.
//
//   cd server && node start-public.js            (CLOUDFLARED=path\to\cloudflared.exe if not on PATH)
// Keep it running while you recite; Ctrl+C stops everything.
//
// A permanent address instead of a quick tunnel (see the README, "A permanent address"): PUBLIC_URL=https://... and,
// for a Cloudflare named tunnel, TUNNEL_NAME=<name> (then `cloudflared tunnel run <name>` is started and kept running).
// With PUBLIC_URL set no quick tunnel is opened; the address is watched, and published once if asr-url.json differs.
//
// Alerts: NOTIFY_URL (and NOTIFY_FORMAT), see notify.js. Sent when the public address stops answering (3 checks in
// a row), when it answers again, when an address is published or could not be, and by the speech server itself.
//
// Other settings (the defaults are what the owner runs; tests change them):
//   REPO          the git repository to publish asr-url.json in (default: this one)
//   PUBLISH=0     never write, commit or push asr-url.json (only print the address)
//   HEALTH_TRIES  seconds to wait for a new address to answer /health before giving up on publishing it (60)
//   CHECK_SECS    seconds between checks of the public address (60)
//   HEALTH_VIA    tests only: check /health at this base address instead of the public one
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { notify } from './notify.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(process.env.REPO || path.join(HERE, '..'));
const PORT = +process.env.PORT || 8787;
const PUBLISH = process.env.PUBLISH !== '0';
const HEALTH_TRIES = +process.env.HEALTH_TRIES || 60;
const CHECK_MS = Math.round((+process.env.CHECK_SECS || 60) * 1000);
const HEALTH_VIA = (process.env.HEALTH_VIA || '').replace(/\/+$/, '');
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');
const TUNNEL_NAME = process.env.TUNNEL_NAME || '';
const children = [];
const stopAll = () => { for (const c of children) { try { c.kill(); } catch (e) { /* gone */ } } process.exit(0); };
process.on('SIGINT', stopAll); process.on('SIGTERM', stopAll);
const stamp = () => new Date().toISOString();
const sleep = ms => new Promise(r => setTimeout(r, ms));

// true only if base/health answers { ready: true } within 10 s
async function ready(base) {
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 10000);
  try { const r = await fetch(base + '/health', { signal: ctl.signal, cache: 'no-store' }); return r.ok && (await r.json()).ready === true; } catch (e) { return false; } finally { clearTimeout(tm); }
}
const healthy = () => ready(`http://localhost:${PORT}`);
const checkBase = url => HEALTH_VIA || url;

// (a .js stub can stand in for cloudflared in tests: it is run with node)
const runner = file => (/\.[cm]?js$/i.test(file) ? [process.execPath, [file]] : [file, []]);
let cloudflared = null;
function findCloudflared() {
  if (cloudflared) return cloudflared;
  const tries = [process.env.CLOUDFLARED, path.join(os.tmpdir(), 'sabaq-tunnel', 'cloudflared.exe'), 'cloudflared'].filter(Boolean);
  for (const t of tries) { const [cmd, pre] = runner(t); try { execFileSync(cmd, [...pre, '--version'], { stdio: 'ignore' }); return (cloudflared = t); } catch (e) { /* next */ } }
  throw new Error('cloudflared not found: install it, or set CLOUDFLARED to its path');
}
function startCloudflared(args) {
  const [cmd, pre] = runner(findCloudflared());
  const t = spawn(cmd, [...pre, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(t);
  return t;
}

// The address a quick tunnel prints in its "Your quick Tunnel has been created! Visit it at ...: <address>" box.
// Only text after that sentence counts: cloudflared's error lines name https://api.trycloudflare.com, which is
// Cloudflare's own service and not a tunnel.
function tunnelAddress(out) {
  const i = out.search(/tunnel has been created/i);
  if (i < 0) return null;
  const re = /https:\/\/([a-z0-9-]+)\.trycloudflare\.com/g;
  re.lastIndex = i;
  for (let m; (m = re.exec(out));) if (m[1] !== 'api') return m[0];
  return null;
}

function git(args) { return execFileSync('git', args, { cwd: REPO, stdio: 'pipe' }).toString().trim(); }
function publishedUrl() { try { return JSON.parse(fs.readFileSync(path.join(REPO, 'asr-url.json'), 'utf8')).url || null; } catch (e) { return null; } }
// The address on GitHub, as this repository last saw it (origin/main moves only with a push that went through)
function pushedUrl() { try { return JSON.parse(git(['show', 'origin/main:asr-url.json'])).url || null; } catch (e) { return null; } }
// Writes the address to asr-url.json, commits and pushes it. Only from the main branch (GitHub Pages serves main):
// on any other branch, nothing is written, committed or pushed. Returns true if it was published.
// "Already published" only once the address reached GitHub: one committed here whose push failed is pushed again.
function publish(url) {
  if (!PUBLISH) { console.log('Not publishing (PUBLISH=0). The address is', url); return false; }
  if (publishedUrl() === url && pushedUrl() === url) { console.log('Already published:', url); return true; }
  let branch = '';
  try { branch = git(['rev-parse', '--abbrev-ref', 'HEAD']); } catch (e) { /* not a repository */ }
  if (branch !== 'main') {
    console.error('Not publishing: ' + REPO + ' is on branch "' + (branch || '?') + '", and the website is published from main only. Switch it to main, or open ' + url + ' on the phone directly.');
    notify('not-published', 'The address was not published: the repository is not on branch main.');
    return false;
  }
  const file = path.join(REPO, 'asr-url.json');
  try {
    if (publishedUrl() !== url) fs.writeFileSync(file, JSON.stringify({ url, updated: new Date().toISOString() }, null, 2) + '\n');
    git(['add', 'asr-url.json']);
    try { git(['commit', '-m', 'Speech server address: ' + url, '--', 'asr-url.json']); } catch (e) { /* unchanged */ }
    git(['push', '-q', 'origin', 'HEAD']);
  } catch (e) {
    console.error('Could not publish the address:', e.message);
    notify('not-published', 'Publishing the address failed (git commit or push).');
    return false;
  }
  console.log('Published to the website (live in about a minute):', url);
  notify('published', 'New address: ' + url);
  return true;
}

// ---- watching the public address: every CHECK_SECS; 3 failures in a row = down (alert once, and `onDown` reopens the
// tunnel); the first success after that = back (alert). A success also publishes an address that did not answer
// in time when it was new.
let current = null, fails = 0, down = false, published = null, pending = null, onDown = null;
async function check() {
  if (!current) return;
  const url = current, ok = await ready(checkBase(url));
  if (url !== current) return; // (replaced meanwhile)
  if (ok) {
    fails = 0;
    if (down) { down = false; console.log(stamp(), 'the public address answers again:', url); notify('tunnel-back', 'The server answers again at ' + url); }
    if (pending === url) { pending = null; if (publish(url)) published = url; }
    return;
  }
  if (++fails < 3) return;
  fails = 0;
  if (!down) { down = true; console.error(stamp(), 'the public address stopped answering (3 checks in a row):', url); notify('tunnel-down', 'No answer from ' + url + ' in 3 checks in a row. Reopening.'); }
  if (onDown) onDown();
}
setInterval(check, CHECK_MS);

// A new address: wait until it answers /health with ready: true through Cloudflare, then publish it. If it never does,
// nothing is published (the phones keep the last address; the periodic check publishes it if it starts answering).
async function arrived(url) {
  current = url; fails = 0; pending = null;
  console.log('Public address:', url);
  for (let i = 0; i < HEALTH_TRIES; i++) {
    if (await ready(checkBase(url))) {
      if (current !== url) return;
      if (down) { down = false; notify('tunnel-back', 'The server answers again at ' + url); }
      if (publish(url)) published = url;
      console.log('\nOpen https://hassaanth.github.io/sabaq/ on your phone (or ' + url + ' directly).');
      return;
    }
    await sleep(1000);
    if (current !== url) return;
  }
  pending = url;
  console.error(stamp(), 'the new address did not answer /health in ' + HEALTH_TRIES + ' s: not publishing it.');
  notify('not-published', 'A new address did not answer in ' + HEALTH_TRIES + ' s, so it was not published.');
}

// ---- a quick tunnel (the default). A quick tunnel can stop answering after a while (its address stops resolving)
// without the process ending: after 3 failed checks, or if it exits, a new tunnel is opened.
let tunnel = null;
function openTunnel() {
  console.log('Opening the tunnel…');
  const t = tunnel = startCloudflared(['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`]);
  let out = '', done = false;
  const watch = buf => {
    if (done) return;
    out = (out + buf.toString()).slice(-8000);
    const url = tunnelAddress(out);
    if (url) { done = true; arrived(url); }
  };
  t.stdout.on('data', watch); t.stderr.on('data', watch);
  t.on('exit', code => {
    if (tunnel !== t) return; // (replaced on purpose)
    console.error('The tunnel stopped (' + code + '); opening a new one in 5 s.');
    tunnel = null; current = null; setTimeout(openTunnel, 5000);
  });
}
function reopenTunnel() { current = null; const t = tunnel; tunnel = null; try { t && t.kill(); } catch (e) { /* gone */ } openTunnel(); }

// ---- a permanent address (PUBLIC_URL): no quick tunnel. With TUNNEL_NAME, `cloudflared tunnel run <name>` is kept
// running (restarted if it exits, or after 3 failed checks).
let named = null;
function runNamed() {
  console.log('Starting the named tunnel', TUNNEL_NAME + '…');
  const t = named = startCloudflared(['tunnel', '--no-autoupdate', 'run', TUNNEL_NAME]);
  t.stdout.resume(); t.stderr.resume();
  t.on('exit', code => { if (named !== t) return; named = null; console.error('The named tunnel stopped (' + code + '); starting it again in 5 s.'); setTimeout(runNamed, 5000); });
}
function restartNamed() { const t = named; named = null; try { t && t.kill(); } catch (e) { /* gone */ } runNamed(); }

(async () => {
  if (!(await healthy())) {
    console.log('Starting the speech server…');
    const s = spawn(process.execPath, [path.join(HERE, 'asr-server.js')], { stdio: 'inherit', env: process.env });
    children.push(s);
    for (let i = 0; i < 120 && !(await healthy()); i++) await sleep(1000);
    if (!(await healthy())) throw new Error('the speech server did not start');
  } else console.log('Speech server already running on port', PORT);

  if (PUBLIC_URL) {
    console.log('Permanent address:', PUBLIC_URL);
    if (TUNNEL_NAME) { runNamed(); onDown = restartNamed; }
    published = publishedUrl() === PUBLIC_URL ? PUBLIC_URL : null;
    arrived(PUBLIC_URL);
  } else {
    onDown = reopenTunnel;
    openTunnel();
  }
})().catch(e => { console.error(e.message); stopAll(); });
