# Sabaq — Quran recitation tracker (demo)

Recite into the mic, from any surah and any ayah. Sabaq finds where you are, follows you word by word,
and only flags a mistake when the evidence says it is one.

## Use it on your phone

Open **https://hassaanth.github.io/sabaq/** in **Safari** (iPhone) or **Chrome** (Android), tap the mic, allow
the microphone, and recite.

**Speech recognition, picked automatically:**

* **Computer / Android (Chrome, Edge):** the browser's live recognition (Google's servers). It streams each word
  back at once, so the highlight follows you instantly.
* **iPhone / Safari: Sabaq's speech server** when one is available. This is how Tarteel works: their app streams
  your voice to their servers (NVIDIA Riva on GPUs), where the recognition runs. Sabaq's server (`server/`) runs
  Tarteel's open Quran model natively; the phone uploads each bit of audio once (about 32 KB/s) and gets the
  words back within about a second. See **Speech server** below.
* **Sabaq's own Quran model in the browser**, when there is no server (or it can't be reached): slower on a phone.
  Apple's recogniser (Siri) is not used unless chosen under the keyboard button › Speech recognition.
  The in-browser model: Sabaq records the
  microphone itself and runs Tarteel's open model trained on Quran recitation
  ([tarteel-ai/whisper-tiny-ar-quran](https://huggingface.co/tarteel-ai/whisper-tiny-ar-quran), Apache-2.0;
  ONNX build `Sharjeelbaig/whisper-tiny-ar-quran-onnx`) on the phone, in a background worker (`asr-worker.js`,
  Transformers.js). It downloads once (about 38 MB) and is then cached. Speech is cut into phrases where you
  pause; each phrase takes about 2 s to transcribe (live updates while you recite); nothing is sent to a server.

**Tracking while you recite.** The model re-reads what you have said so far every moment and locks in
words as soon as they are confirmed correct, so the highlight moves word by word, not phrase by phrase.
Anything that looks like a mistake waits for the phrase's final reading and a double-check (read again with
the end of the previous phrase as context), so a one-off garble never stops you. On a slower phone the app
measures its own speed and, if live re-reading would fall behind, reads each stretch once in chunks cut at
the gaps between words, so the delay stays constant. On the website the model uses several CPU threads
(`coi-sw.js`, a tiny service worker, adds the isolation headers GitHub Pages can't send). The speed on your
device is shown under the keyboard button › Speech recognition.

The mic button's ring follows your voice, so you can see you are being heard, and the status line says
when a phrase was heard and is still being read. The model starts downloading as soon as the page opens.
With the model, a result that would stop you is double-checked first: the same audio is transcribed again,
and Sabaq stops only if both readings show the mistake (the small model occasionally garbles a word once).

Choose manually under the keyboard button › Speech recognition. On real recitation by Mishary Alafasy (Al-Mulk
1–5, Al-Buruj 12–19) the model transcribed every word and Sabaq raised no false flags; it reports wrong and
missing words as heard instead of "autocorrecting" them, which teacher mode depends on.

Headphones help: the qari's correction then doesn't reach the mic, and iPhones can play sound quietly
through the earpiece while the mic is on. The screen is kept awake while listening.

## Speech server

`server/asr-server.js` serves the Sabaq website **and** the recognition (WebSocket at `/asr`) from one address:

```
cd server
npm install
npm start            # http://localhost:8787
```

The fast model's files (`server/models/pc/model.int8.onnx`, `tokens.txt`) are not in the repository (131 MB).
Build them once from NVIDIA's own checkpoint with `server/build-ctc-model.py` (its header has the four commands;
needs Python with `onnx onnxruntime numpy pyyaml`), or set `CTC_URL` to a folder that hosts both files. The
Docker image builds them itself. (The int8 export the server used to download, from OmarrGhorab/openbot-personal,
was deleted in November 2026; the rebuilt model reads 108 ayahs by 4 qaris word for word the same.)

**Models (chosen by measurement on Al-Mulk 1–10, Alafasy / Husary / Minshawi):**

| Model | Words right | Reading 1 s / 7 s of audio | Used for |
|---|---|---|---|
| NVIDIA Arabic FastConformer, CTC (`stt_ar_fastconformer_hybrid_large_pc_v1.0`, int8, sherpa-onnx) | 117 / 114 / 117 | **31 ms / 152 ms** | live readings and phrase readings |
| Tarteel's Whisper base Quran model | 117 / 117 / 117 | ~800 ms / ~1,500 ms | the double-check before a stop |

The FastConformer is the same model family Tarteel runs (NVIDIA NeMo); unlike Whisper, which always processes a
30-second window and writes text out piece by piece, it reads only the audio you said, in one pass. The
double-check uses a different kind of model, so a stop needs two independent readings to agree.

**Streaming.** While you recite, the phone streams its audio to the server every 80 ms; the server reads the
newest audio of the phrase whenever its fast model is free (about every 80–100 ms) and sends the words back, so
no reading waits in a queue going stale. Each live reading gets 0.6 s of faint room noise after the audio: an
offline model holds back the newest word at the very end of what it hears, and with a little "after" it writes it
out ~0.2 s sooner and makes up half as many words (measured on Al-Mulk 2–5). The highlight sits on the word being
said and moves on when the next word is heard starting, never sooner (a word the model already names may still be
going on, e.g. a long madd). Measured on Al-Mulk 1–5 at phone CPU speed (word end → highlight moves past it):

| Recitation pace | Typical lag | 90% of words within | Words followed |
|---|---|---|---|
| Alafasy, normal (0.8 words/s with pauses) | 0.4–0.5 s | 0.8 s | 60/60 |
| 1.6x faster (1.3 words/s) | 0.3–0.4 s | 0.6–0.7 s | 60/60 |
| 2.2x faster (1.7 words/s, hadr) | 0.4 s | 0.6–0.7 s | 60/60 in 6 of 8 runs |

Most of what is left is the model itself: it writes a word once most of it has been said (~0.25–0.4 s in).
Tried and measured: reading the model's raw per-frame probabilities (run directly with onnxruntime) to notice the
next expected word's start sooner, as reading-tutor and lyrics-following systems do. With this model it gained
0.03 s on average (Al-Mulk 1–5): its probabilities only rise once it commits to a word, so it was not adopted.
No streaming Arabic model usable for a paid app has less delay (the open ones look ~1 s ahead or are non-commercial).

**Between confirmations** the word being said fills in (right to left, karaoke style) at the reciter's own pace,
learnt from each step from one word to the next. It stops at 85% and waits (a long madd, a pause); the highlight
moves to the next word only once it is heard. The microphone is captured with an AudioWorklet (audio every ~21 ms,
nothing lost while the page is busy), with the older ScriptProcessor as the fallback.
At 2.5x and beyond the (time-stretched) test audio itself gets garbled. A double-check of a suspected mistake
(~2 s) no longer holds up following the words after it.
Credits: NVIDIA (CC-BY-4.0; encoder export by LukeJacob2023 on Hugging Face), Tarteel AI (Apache-2.0); the word
check follows Tilawa (yazinsai/tilawa, MIT).

A page served by the server finds it by itself (it answers `/health`). Any other page can be pointed at one with
`?asr=wss://host/asr` (remembered; `?asr=off` to stop). A phone needs HTTPS for the microphone, so the server must
be reached through HTTPS: a cloud host (`server/Dockerfile` runs as a free Hugging Face Docker Space, port 7860)
or a tunnel to a computer running it. `MODEL=…` picks another Quran Whisper ONNX model, `THREADS=…` the CPU
threads. If the connection drops mid-recitation (a tunnel hiccup, the server restarting, the phone changing
network), the phone reconnects (after 0.3, 1, 2 and 4 s) and re-sends the phrase in progress. Only after that does the
slower in-browser model take over, said on screen, and the phone tries the server again every 15 s and switches back.

### Server settings (environment variables)

| Variable | Default | What it does |
|---|---|---|
| `PORT` | 8787 | HTTP + WebSocket port |
| `THREADS` | half the cores, max 4 | CPU threads per model |
| `MAX_CONNS` | 24 | reciters connected at once; more are refused (the phone falls back) |
| `MAX_JOBS` | 6 | phrase readings + double-checks one reciter may have waiting |
| `ORIGINS` | (any) | comma list of sites allowed to connect, e.g. `https://hassaanth.github.io` |
| `PAD` | 0.6 | seconds of faint noise after each live reading (see Streaming) |
| `LOG_EVERY` | 60 | seconds between activity summaries in the log; 0 = off |
| `HF_CACHE` | system temp | where the models are downloaded (keep it on a persistent disk) |
| `CTC_DIR` / `CTC_URL` | `server/models/pc` / none | where the fast model's files are; a folder URL to download them from if missing |
| `RECORD` | off | `1`: keep the recordings that pages opened with `?record=1` send (in `server/recordings`, 500 MB at most) |

Reciters take turns on each model lane, so one person's long backlog can't hold up the others. Each connection
is checked every 20 s (a phone that vanished is let go within ~40 s). On SIGTERM/SIGINT the server stops taking
new reciters, tells the open ones (their phones reconnect by themselves), lets running readings finish, and exits.

`GET /health` reports: ready, models, connections, memory, uptime (s), backlog (`jobs` waiting and `oldestMs`, how
long the oldest has waited), and rolling timings per kind of reading
(`msMedian`/`msP90` = model time, `waitMedian`/`waitP90` = audio arrived → model started).

**`THREADS=6` on the 12-core PC (advice only; the default is unchanged).** Measured December 2026 on this PC while
two other speech servers and test browsers were running, 6 s of a real recitation, 9 readings per round, median ms
of four rounds each:

| | phrase reading (FastConformer) | double-check (Whisper) |
|---|---|---|
| default (8 live threads / 4) | 381, 339, 348, 363 | 1,689, 1,509, 1,653, 995 |
| `THREADS=6` (6 / 6) | 313, 126, 300, 299 | 1,993, 996, 1,971, 1,520 |

Phrase readings were about 50 ms faster with 6; the double-checks were no faster, and the rounds vary by up to 2x
because the PC was busy. Worth trying `THREADS=6` when the PC does nothing else; keep the default otherwise.

### Deploying the server permanently

The website stays on GitHub Pages; only the speech server needs a host that is always on, with HTTPS (the phone
needs it for the microphone) and WebSockets. Measured needs: about 1.3 GB of memory with both models loaded, and
CPU only (no GPU). See "Measured" below for how much CPU.

1. Build and run the container on the host (any Linux VM, or a container service):
   ```
   docker build -f server/Dockerfile -t sabaq .
   docker run -d --restart=always -p 8787:7860 -e THREADS=2 -e ORIGINS=https://hassaanth.github.io -v sabaq-models:/tmp/sabaq-hf-cache sabaq
   ```
   or without Docker: `cd server && npm install && PORT=8787 THREADS=2 node asr-server.js` under a process manager
   (systemd, pm2) that restarts it.
2. Put HTTPS in front (Caddy does it in one line: `your.domain { reverse_proxy localhost:8787 }`), or use the host's
   own HTTPS.
3. Point the website at it: set `"url": "https://your.domain"` in `asr-url.json` and push; every phone then finds
   the server by itself. (Or open the site once with `?asr=wss://your.domain/asr`.)
4. Check: `https://your.domain/health` shows `"ready": true`.

Options: a small always-on VM (2 vCPU / 4 GB, roughly $4–6 a month at Hetzner or similar), or Oracle Cloud's
Always-Free Arm VM (sherpa-onnx ships Linux arm64 builds). A free Hugging Face Docker Space also runs the Dockerfile,
but it sleeps when unused and wakes slowly, so the first recitation after a quiet spell falls back to the phone.

### A permanent address for the server on this PC

`node start-public.js` opens a free Cloudflare *quick* tunnel: no account, but a new address each time it restarts.
Each restart costs a reciter about 7 s of reconnect tries, then the slower phone model, and the website needs about
a minute to publish the new address. A permanent address keeps this PC's speed and removes all of that. Then run
`start-public.js` with `PUBLIC_URL` set: it opens no quick tunnel, watches `PUBLIC_URL/health` every minute, and
publishes the address in `asr-url.json` once, if it is not already there.

| Route | Cost and account | Limits | Run it with |
|---|---|---|---|
| Cloudflare named tunnel (recommended) | free Cloudflare account, plus a domain of your own (about $10 a year, needs a card) | none that matter here; about 40 minutes to set up | `PUBLIC_URL=https://sabaq.your.domain TUNNEL_NAME=sabaq node start-public.js` |
| Tailscale Funnel | free, no card | non-commercial use only; the address is `https://<pc-name>.<tailnet>.ts.net` | `PUBLIC_URL=https://<pc-name>.<tailnet>.ts.net node start-public.js` (with `tailscale funnel` running) |
| ngrok free domain | free ngrok account | 1 GB of traffic a month (about 9 hours of reciting at 16 kHz); one free static domain | `PUBLIC_URL=https://<name>.ngrok-free.app node start-public.js` (with `ngrok http` running) |
| Quick tunnel (today) | free, no account | new address on every restart | `node start-public.js` |

**Cloudflare named tunnel** (needs your Cloudflare account and a domain added to it):
1. Install `cloudflared` and log in once: `cloudflared tunnel login` (opens the browser; pick the domain).
2. `cloudflared tunnel create sabaq` (makes the tunnel and its credentials file in `%USERPROFILE%\.cloudflared`).
3. `cloudflared tunnel route dns sabaq sabaq.your.domain` (the address points at the tunnel).
4. Create `%USERPROFILE%\.cloudflared\config.yml`:
   ```
   tunnel: sabaq
   credentials-file: C:\Users\<you>\.cloudflared\<tunnel-id>.json
   ingress:
     - hostname: sabaq.your.domain
       service: http://localhost:8787
     - service: http_status:404
   ```
5. `cd server && set PUBLIC_URL=https://sabaq.your.domain&& set TUNNEL_NAME=sabaq&& node start-public.js`. It starts
   `cloudflared tunnel run sabaq` itself and restarts it if it exits or stops answering.

**Tailscale Funnel** (free Tailscale account; personal use only):
1. Install Tailscale on the PC and sign in. In the admin console, turn on HTTPS certificates and allow Funnel for
   this machine.
2. `tailscale funnel --bg 8787` (the PC's speech server, public at `https://<pc-name>.<tailnet>.ts.net`).
3. `cd server && set PUBLIC_URL=https://<pc-name>.<tailnet>.ts.net&& node start-public.js`.

**ngrok free domain** (free ngrok account; 1 GB a month):
1. Install ngrok, `ngrok config add-authtoken <your token>`, and claim the free static domain in the ngrok dashboard.
2. `ngrok http --url=<name>.ngrok-free.app 8787` (keep it running).
3. `cd server && set PUBLIC_URL=https://<name>.ngrok-free.app&& node start-public.js`.

`start-public.js` publishes only from the `main` branch (that is what the website serves); on any other branch it
writes and pushes nothing and says why. Its other settings: `PUBLISH=0` only prints the address, `REPO` is the
repository to publish in, `HEALTH_TRIES` (60) is how many seconds a new address gets to answer `/health` with
`ready: true` before it is not published, `CHECK_SECS` (60) is the time between checks of the public address.

### Alerts when something goes wrong

Off until you choose where they go. Set `NOTIFY_URL` before `node start-public.js` (the speech server it starts
uses the same setting). The simplest free choice: install the **ntfy** app on the phone, subscribe to a long topic
name nobody would guess, and use `NOTIFY_URL=https://ntfy.sh/<that-topic>`. Any webhook works too, with
`NOTIFY_FORMAT=json` (`{ "event", "text", "time" }`); the default is plain text with a `Title` header.

| Event | When |
|---|---|
| `tunnel-down` | the public address failed 3 checks in a row (a new tunnel is opened) |
| `tunnel-back` | it answers again (with its address) |
| `published` / `not-published` | a new address was published, or was not (it never answered, the branch is not `main`, or the push failed) |
| `model-failed` | a speech model did not load |
| `server-error` | the speech server stopped on an error |
| `phones-lost` | 3 phones reported losing the server within 5 minutes |
| `slow-queue` | the queue wait's 90th percentile was over 2 s for a minute |

At most one message per event every 10 minutes; each gives up after 5 s and never stops the server. Messages carry
the event, the time, counts and the public address only: never audio and never recited text.

### Measured (November 2026, Al-Mulk 1–5, phone CPU emulated at 4× slower, server on this PC)

Where the time goes for one live reading (`?debug=1` shows these on screen; median / 90th percentile, ms):

| Stage | 4 server threads | 2 server threads (≈ small cloud VM) |
|---|---|---|
| newest audio reaches the page → words back (round trip) | 150 / 300 | 162 / 355 |
| … of which the model | 110 / 250 | 123 / 303 |
| … of which waiting on the server | 17 / 66 | 26 / 72 |
| … of which network (local here; add your link's round trip) | 1 / 3 | 1 / 3 |
| words back → Quran position updated | 0 / 1 | 0 / 1 |
| words back → highlight drawn | 4 / 7 | 4 / 7 |
| **word ends → highlight moves past it** | **0.4–0.5 s / 0.8–0.9 s** | **0.4 s / 0.8 s** |

So the page itself adds under 10 ms; the rest is the model (it writes a word once most of it has been said) plus
the round trip. Server memory: about 1.0–1.3 GB. A phrase's full reading takes ~160 ms (p90 ~290 ms); a
double-check with Whisper ~1.7 s (p90 2.2 s), on its own lane so it never holds up the live highlight.

Fast recitation (2.2×, time-stretched Alafasy), runs without any false mark: at the start of this round 1 of 2
lag-test runs, and 0 of 2 lag runs + 0 of 1 session run just before the fix below; after it, 2 of 2 lag runs and
3 of 6 runs of the harder `fast22` session (`ONLY=fast22 node tests/sessions.cjs`: shorter breaths). Small samples:
2.2× is better, not solved. Normal speed: no false marks before or after.

#### Moving with the voice (smoothness)

What other follow-along systems do (Tarteel, Tilawa, voice teleprompters, children's read-along apps, karaoke, score
following in music) and what was measured here, on Al-Mulk 1–5, phone CPU emulated, timed from when the qari
*begins* each word:

- **Tried, measured, off by default (`?pace=1`): running ahead at the reciter's pace.** The readings' highlight
  reaches a word ~0.37 s after the reciter starts it. "Reading Ahead" (NLP4CALL 2026) moves on when the current word
  should be over at the reciter's pace (cut a read-along's delay from 264 to 87 ms). Here: pace in seconds per letter
  (median of the last 8 words; a madd sign counts 3), voiced time only, one word ahead at most, never past an ayah's
  end, and never past a word tajweed holds (a final long vowel or madd sign, tanween or iqlab/ikhfa marks, a doubled
  ن or م). Alafasy: median 0.36–0.44 s → 0.21–0.35 s. But Husary (slow) had 16–24 of 60 words lit more than
  0.15 s early (10 without it), some by 0.9 s, and the pace estimate wasn't steady enough to tell slow from normal.
- **Long breaths stay quick.** Live readings re-read the phrase from its start, so they slowed as a phrase grew (83 ms
  apart at its start, 365 ms 15 s in): a reciter who joins two ayahs in one breath saw the highlight fall behind. Past
  7 s, a live reading now covers the phrase's last 5 s (`LIVE_WIN`, `LIVE_FROM`); the page places it where it joins
  the words it already has. Rifai reciting ayahs 1–2 in one 20 s breath: a live reading every ~155 ms throughout. The
  phrase's final reading, which judges mistakes, still reads all of it.
- **Tried, measured, left off: frame-by-frame following** (`TRACK=1`, `server/ctc-score.js` `track`). The server
  lines the newest audio up with the expected words every 40 ms, as score followers and teleprompters do. Offline it
  reached words sooner than counting the words of a reading, but in the app it was no sooner than the highlight
  already is (that already moves the moment a reading shows the next word starting), so it would only cost CPU.
- Not adopted: a true streaming model. No complete streaming Arabic model of this kind was found (the published
  "streaming" exports are broken or mislabelled); Tilawa's streaming phoneme model is the candidate for later.

#### Keeping up with a fast reciter (hadr)

Above 1.3 words/s (measured from the highlight's own steps over the last 4 s), Sabaq changes four things.

- **Passes words sooner.** The word being said is passed as soon as the live reading has all its letters. It doesn't wait for the next word to be heard starting. An ayah's last word is the exception, because it is held long at any pace.
- **Keeps moving past a suspected word.** The highlight carries on past a word that is being double-checked; the word keeps its "checking" underline. It no longer waits until the phrase ends and the check is done. A confirmed mistake still stops there.
- **Doesn't stop on unclear audio.** If both readings miss a word but disagree about what was said there, the word is marked "not clearly heard" and nothing stops. A real slip sounds alike to both readings.
- **Never gets stuck after a stop.** At any pace, if the reciter is still reciting 2 s after a stop, the next words are followed (the word stays marked). Before, the app waited for them to pause, up to 15 s.

Two smaller changes:

- While a phrase is being double-checked, the next phrase is previewed on top of it.
- Audio goes to the server every 40 ms instead of every 80 ms.

Measured (Al-Mulk 1–5, lag median / p90 / max, words followed):

| Speed | Before | After |
|---|---|---|
| 1× | 0.4 / 0.8 / 1.7 s, 60/60 | unchanged by design (slower than 1.3 words/s) |
| 2× (1.6 words/s) | 0.4 / 0.8 / 1.4 s, 60/60 | 0.3 / 0.7–0.8 / 0.9–1.2 s, 60/60 (3 runs) |
| 2.5× (2 words/s) | stuck after a false stop: 48/60, rest lost | 0.5–0.6 / 2.4–2.9 / 3.3–5.0 s, 60/60 (2 runs) |
| 3× | 24/60 | 54–58/60 (the stretched audio is garbled for both models) |

`fast22` session: 2 of 2 runs clean (was 3 of 6), so the sample is small. At 2.5× one false stop is still common near 67:4–5; it now costs a few seconds instead of the rest of the recitation. Real fast recitation
sounds cleaner than time-stretched audio, but this was not tested with a real fast reciter. The phone now reports its
timings to the server log every 30 s (`phone timing:`), along with each stop (`phone stop:`) and each word let through as unclear
(`phone unclear:`), so a real session can be checked.
Disconnect test (server killed 14 s in): reconnected by itself, 60/60 words followed, no false marks.

### How a suspected mistake is checked

1. A live reading that sees a mistake only marks the word "checking" (dashed amber underline) and ends the phrase
   early, so the check comes at once. It never stops anyone by itself.
2. The phrase's full reading must show the mistake too.
3. **Word check** (the way Tilawa checks a mistake, `server/ctc-score.js`): the fast model gives a probability for
   every word piece every 80 ms. The server lines the *correct* words around the suspected one up with that audio
   and measures how much worse they fit than the model's own reading. Within 4: the model garbled them and the
   reciter was right; no stop, the words count as right. Worse by 12 or more: the reciter said something else; stop
   at once. In between, the steps below decide. One model run plus a few milliseconds (~0.3–0.5 s in all, instead
   of ~2 s for Whisper). Measured on 1,076 words recited by 4 qaris: correct words fit within 4 in 99.5%;
   a different word, a word 1–2 letters off, or a skipped word misses by 12 or more in 95–100%. An added word is
   mostly left to the steps below. Word gaps are ignored, so a join (wasl) or the Quran's own spelling (أمن for
   أم من) is no difference. Each decision is reported to the server log as `phone check`.

   **Calibration, December 2026** (`node tests/score-calib.cjs`, server on 8789): 2,442 correct words by 6 reciters
   (Al-Fatiha, Al-Haqqa 1–12, An-Nazi'at, 'Abasa; 402 of them in the long-madd ayahs 1:1–7, 69:1–3, 79:34–36,
   80:33–37), 642 planted substitutions (a word of the Quran unlike the right one) and 636 planted near misses (one
   consonant of the word changed, as in الجنوب for الجنود). Each cell: correct words called *slip* / substitutions
   called *fits* / substitutions called *slip* (caught by the check itself). The last row: near misses called *slip*.

   | FIT \ SLIP | 8 | 10 | 11 | **12** | 13 | 14 |
   |---|---|---|---|---|---|---|
   | 3, **4**, 5 or 6 (the same) | 1.31 / 0 / 100% | 0.74 / 0 / 99.84% | 0.61 / 0 / 99.84% | **0.57 / 0 / 99.69%** | 0.49 / 0 / 99.22% | 0.41 / 0 / 99.22% |
   | near misses caught | 99.53% | 98.90% | 98.90% | **98.11%** | 96.86% | 95.28% |

   No substitution and no near miss is called *fits* at any of these settings. FIT and SLIP stay at **4 and 12**.
   SLIP 13 or 14 would spare 2 or 4 of the 14 correct words called *slip*, but 8 or 18 more near misses (1.3 or 2.8
   points) and 3 more substitutions would then be left to the second reading, a model trained on the Quran's text
   that tends to write the right word. Of those 14 words, 3 are one bad cut of the audio (Alafasy 1:6,
   cost 44 and more) and 6 are الصاخة (80:33), one per reciter: the fast model writes it الصه, swallowing the held ا
   and the doubled خ. So the app no longer takes a *slip* from a reading that wrote the word with letters left out
   and none added: the second reading decides (`swallowed` in `wordCheck`). Two candidate scores were measured
   (`costX` in `server/ctc-score.js`): the cost per letter-frame (the CTC score normalised without blank frames,
   Bluche et al. 2020) at best calls 0.37% *slip* but catches 99.07% and only 65% of near misses;
   an entropy-based confidence (Laptev and Ginsburg 2022) hardly separates them (median 0.995 for correct words,
   0.992 for substitutions), and as a gate on *slip* (conf 0.5 or more) spares one word of 14 but leaves 2 more substitutions and 2 more
   near misses uncaught. Neither was adopted.
   Join rule added from the same test: the last word's final ه may go unsaid on a word with al- (a ta marbuta stopped
   on is a soft ه; al- rules out the pronoun ه, so علي for عليه is still a difference):
   الحاقة (69:1–2) is no longer called a slip, and no substitution changed.
   From `tests/sessions-madd.cjs` (Husary and Minshawi, 1:1–7, 69:1–3, 79:34–36, 80:33–37): going back to an
   earlier phrase now reaches 22 s of audio (Husary's 80:33–34 is 19 s; it was 14 s, so الصاخة written الصه was
   stopped without the second reading ever hearing it); a near word at a phrase's end only waits for the next phrase
   if the word after the stop was not heard before it (الحاقة ends both 69:2 and 69:3); and a word written with
   letters left out (الح for الحاقة) while the place was still being found is "not clearly heard", not a slip. The
   word check is then asked about the audio of those phrases (still on the phone, up to 22 s): if the right words fit
   it (they did, at 0.15 and 0.86, for Husary's الحاقة), the word was said and the mark goes (`recheck`).
4. A second, different model (Whisper) reads the audio again, with the end of the previous phrase in front. If
   Whisper loops (a repeated 3-word run) or returns nothing, the fast model re-reads with that context instead.
5. **The right audio:** if the suspected word was heard in an earlier phrase (fast recitation can cut a phrase
   right next to a word), the tracker goes back to where that phrase began (up to 3 phrases / 14 s), the second
   reading covers all of that audio, and those phrases are judged again from both readings.
6. A second reading that shows no mistake *and fits the Quran text* (no stray or unplaced words) clears it; a
   reading that merely avoids a stop is not enough. Otherwise each word where the two readings differ is decided
   by what fits the text, and the stop happens only if a mistake is left that both readings heard.
The "checking" mark disappears once this is decided.

## Run it locally

```
node serve.js
```
Open http://localhost:5173 in Chrome or Edge (they ship Arabic speech recognition). No mic? Use
"Watch the demo", or the keyboard button to type/paste Arabic words.

Test phone speech behaviour without a phone: http://localhost:5173/?fakesr=ios (or `=android`) loads
`tests/fake-sr.js`; then drive it from the console with `await __say([...words])` and `__endSession()`.

Test the Quran model end to end without a microphone: http://localhost:5173/?fakemic=1 loads `tests/fake-mic.js`,
which replaces the microphone with audio you schedule, e.g. real recitation cut at word boundaries:
`await __play([{ url: 'https://download.quranicaudio.com/qdc/mishari_al_afasy/murattal/85.mp3', from: 141835, to: 143895 }])`
(word timings: `api.qurancdn.com/api/qdc/audio/reciters/7/audio_files?chapter=85&segments=true`).
Set `window.__asrLog = []` first to log what the model heard.

**A simulated person reciting:** http://localhost:5173/?fakemic=1&usersim=1 also loads `tests/user-sim.js`, which
cuts real recitation at word boundaries (Quran.com timings) and plays a script of what someone says, with
pauses, restarts, skipped and wrong words, and taps on the mic, and records what the app shows:
`await __sim.run([{tap: true}, '67:1', {pause: 1200}, '67:2:1-5', {pause: 2500}, '67:2:6-11', '67:4:1-3', '67:4:5-10',
{until: 'Your turn'}, '67:4:4-10']); __sim.report()`.

`node tools/build-site.js` regenerates `index.html` (the GitHub Pages page) from `app.html`.

Tests:
```
node tests/engine.test.js     # 113 scenario tests, incl. teacher mode, moving on, fast joined words, "I said it right"
node tests/sessions.cjs       # realistic sessions through the real mic path (needs Playwright; see the file)
node tests/stress.test.js     # 60,000-word noisy-recitation simulation
node tests/overrule.cjs       # "I said it right" on the simulated iPhone, and the same audio again (remembered)
node tests/score-calib.cjs    # the word check's threshold table (2,442 correct words, 642 substitutions)
SESS="$PWD/tests/sessions-madd.cjs" node tests/run-sess.cjs   # long madds by slow reciters: no stop, no mark
node tests/start-public.test.js   # publishing the address: stub cloudflared, a temporary repository (no network)
node tests/notify.test.js         # the alerts: formats, one per event per 10 minutes, 5 s timeout, no recited text
node tests/fallback-line.cjs      # "Sabaq's fast server cannot be reached" and its Retry, on the simulated iPhone
```

### Testing on a real iPhone

1. Start the server and the tunnel on the computer: `cd server && node start-public.js` (it prints the public
   HTTPS address and publishes it in `asr-url.json`).
2. On the iPhone, in Safari, open that address with `?debug=1` (e.g. `https://xxxx.trycloudflare.com/?debug=1`).
   Allow the microphone. The corner box shows the timings, the capture path (`worklet` or `script`), the
   microphone's real sample rate, and whether the server or the phone's own model is reading.
3. Things to try: recite normally; recite fast; repeat a word and an ayah; pause 5 s; say a wrong word; skip a word;
   start mid-surah; lock the screen for a few seconds and come back (it should say to tap the mic if iOS took the
   microphone away); switch Wi-Fi off and on mid-ayah (it should say "Reconnecting…" and carry on).
4. If something looks wrong, a screenshot of the debug box plus what you recited is enough to trace it.
5. **Recording a session to replay it** (to find why something went wrong with a real voice): start the server
   with `RECORD=1`, open the site with `?record=1` (a red "Recording for testing" badge shows; `?record=0` ends it).
   What the microphone hears goes, in 5 s pieces of 16 kHz audio, only to that server, into `server/recordings`;
   the server log's `phone stop` lines then carry the recording's name and what was heard. Such a recording can be
   played back through the app's real microphone path in a test browser.

**If the computer sleeps,** the free tunnel's address dies; `start-public.js` opens a new one within ~3 minutes and
publishes it. A page that was open looks the new address up by itself (from the second reconnect try, and every
15 s while it uses the in-browser model) and switches back to the server. Keep the computer awake while reciting.

## Files

| File | What it is |
|---|---|
| `engine.js` | The tracking engine (no UI). Runs in the browser and in Node. |
| `app.html`, `app.js` | The app: mushaf view, mic, memorization mode, summary. |
| `quran-data.js` | Full Quran text, Tanzil (tanzil.net) Uthmani for display + simple script for matching. |
| `serve.js` | Tiny local server. |
| `tools/build-data.js` | Rebuilds `quran-data.js` from the alquran.cloud `quran-uthmani` and `quran-simple-clean` editions. |
| `audio/` | Bundled qari word recordings: Al-Fatiha, Al-Mulk and all of Juz ʿAmma (78–114). |
| `tools/build-audio.js` | Rebuilds `audio/` from Quran.com's word-by-word recitation (needs `lamejs` + `mpg123-decoder`). |

## Teacher mode (on by default)

For reciting from memory, eyes closed, hands free (no buttons to press). The moment a word is skipped,
changed, or said with a different letter (الجنوب for الجنود), Sabaq stops you on that word: it turns red and a
low two-note sound plays (plus a vibration on phones). Then:

1. **You get 3 seconds to find it yourself.** Say the word (or go back and restart the phrase) and a chime
   plays, the word gets a green ✓, and you carry on. An attempt still being heard when the 3 s end is waited for.
2. **If you stay silent, or say it wrong, a qari recites the correct word.**
3. **Then repeat the word, or the ayah from its start, and move on.** Say it wrong again and the qari
   corrects you again; after 3 wrong tries it lets you move on (the word stays marked for review).

**Mistakes stay on the page.** A word you were stopped on turns red. Once you put it right it turns green with a
red line under it and a ✓ ("mistake, then fixed"), so you can see afterwards where you slipped. A word the qari
had to give you that you then went past stays red ("needed help"); both are in the review list at the end.

A retry the recogniser hears slightly differently is accepted, as long as it isn't the same mistake again.

**"I said it right", in one tap.** While you are stopped, a small *I said it right* button sits at the end of the
status line (it never changes the line's height). Tap it when you know you said the word right: the stop ends, the
qari is cut off, the word counts as recited, and Sabaq follows you from the next word. The same button is in any
marked word's dialog. The summary counts these words ("word you marked as said right"), and each one is reported to
the server log as `overruled`, with what was heard and the word check's scores, so false stops can be studied.

Sabaq remembers the correction on this phone (`sabaq.overruled` in the browser's storage, at most 500): if the same
word is later heard **exactly the same way** again, it is not stopped but marked amber ("Said right before"), and
counted in the summary. Any other mistake at that word still stops you. *Forget this correction* in the word's dialog,
or *Forget my corrections* under the keyboard button (the settings), undoes it.

* Words you were already saying when the sound played do not set it off again; if you keep going anyway, it signals again after 5 words.
* Restarts never stop you. Spelling-only differences (داود / داوود) never stop you.
* A slip on the last word of an ayah is judged after a 1-second pause, so it is caught even if you stop there.
* While the qari speaks (and briefly after), the mic input is ignored so the qari's voice is not taken as yours. Headphones are still best.
* In teacher mode a small word the recogniser drops (e.g. كل, في) also stops you, because it can't tell a dropped word from a skipped one. Saying the word clears it.

Qari audio: bundled for the demo surahs (works everywhere, including the claude.ai page). Run locally, any
other word is fetched from Quran.com (audio.qurancdn.com). Audio © Quran.com; check their terms before shipping.
The toggle is the octagon button in the header.

## How the tracking avoids false mistakes

* **Restarts and repeats are free.** Going back to re-begin an ayah, or stuttering a word, is recognised and never counted.
* **It waits for proof.** A word is judged only after the next words confirm what happened. When two explanations fit equally (a phrase that appears twice in an ayah), it waits for more words instead of guessing.
* **Recogniser noise is not your fault.** Short words speech recognition tends to drop are marked "not clearly heard", not "skipped". Spelling differences (ذلك / ذالك) count as correct. Hesitation sounds are ignored.
* **Confidence levels.** Red = a different word or a skipped run of words. Amber "check" = close, worth a listen (heard text shown). Self-corrections clear the mistake.
* **Recite from anywhere.** A whole-Quran index locates you from a few words (590/600 random starting points exact in testing; the rest are passages that are word-for-word identical elsewhere, where it waits for more words).

## Limits of this demo

* Speech comes from the browser's general Arabic recognizer, which is not trained on tajweed recitation. The engine is built to tolerate that, but the production step is a Quran-tuned speech model (for example a Whisper model fine-tuned on recitation) running on a server or on-device.
* It checks *words*, not tajweed rules (madd, ghunnah, makharij). That needs an audio-level model.
* On a phone, the microphone needs HTTPS: host the four files on any HTTPS static host.
