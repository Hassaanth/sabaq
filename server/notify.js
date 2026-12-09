// Tells the owner when Sabaq's server has a problem, through a service of their choosing. Off unless NOTIFY_URL is set.
//   NOTIFY_URL     where to POST, e.g. https://ntfy.sh/<a-long-private-topic> (free, no account: install the ntfy app
//                  on the phone and subscribe to the same topic), or any webhook that takes a POST
//   NOTIFY_FORMAT  'text' (default: plain-text body with a Title header, as ntfy reads it) or 'json'
//                  ({ event, text, time } as JSON, for a webhook)
// notify(event, text) sends at most one message per event every 10 minutes, gives up after 5 s, and never throws.
// Messages carry the event's name, the time and counts or the server's public address only: never audio and never
// recited text (anything that is not plain ASCII is removed, so Arabic words can't slip through).
const EVERY_MS = 10 * 60 * 1000, TIMEOUT_MS = 5000, MAX_TEXT = 300;

const TITLES = {
  'tunnel-down': 'Sabaq: the public address stopped answering',
  'tunnel-back': 'Sabaq: the public address answers again',
  'published': 'Sabaq: new server address published',
  'not-published': 'Sabaq: the server address was not published',
  'model-failed': 'Sabaq: a speech model failed to load',
  'server-error': 'Sabaq: the speech server stopped on an error',
  'phones-lost': 'Sabaq: phones cannot reach the server',
  'slow-queue': 'Sabaq: the speech server is falling behind',
};

// (plain ASCII only, one paragraph, short)
const clean = s => String(s == null ? '' : s).replace(/[^\x20-\x7E\n]/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, MAX_TEXT);

export function createNotifier(o = {}) {
  const url = o.url !== undefined ? o.url : process.env.NOTIFY_URL || '';
  const format = (o.format || process.env.NOTIFY_FORMAT || 'text').toLowerCase() === 'json' ? 'json' : 'text';
  const every = o.every != null ? o.every : EVERY_MS, timeout = o.timeout != null ? o.timeout : TIMEOUT_MS;
  const now = o.now || (() => Date.now());
  const last = new Map();
  // resolves to true if the message was delivered, false if it was not sent (off, too soon) or failed
  async function notify(event, text) {
    try {
      if (!url) return false;
      event = clean(event).replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'event';
      const t = now();
      if (last.has(event) && t - last.get(event) < every) return false;
      last.set(event, t);
      const time = new Date(t).toISOString(), title = TITLES[event] || 'Sabaq: ' + event, body = clean(text);
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeout);
      try {
        const r = await fetch(url, format === 'json'
          ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event, text: body, time }), signal: ctl.signal }
          : { method: 'POST', headers: { 'content-type': 'text/plain; charset=utf-8', Title: title, Tags: 'warning' }, body: (body ? body + '\n' : '') + time + ' (' + event + ')', signal: ctl.signal });
        try { await r.arrayBuffer(); } catch (e) { /* the answer doesn't matter */ }
        return r.ok;
      } finally { clearTimeout(timer); }
    } catch (e) { return false; }
  }
  return { notify, on: !!url };
}

let shared = null;
export function notify(event, text) {
  if (!shared) shared = createNotifier();
  return shared.notify(event, text);
}
