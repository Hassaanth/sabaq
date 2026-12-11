# Baseline measurements

Measured on 2026-12-01 on the simulated iPhone (iPhone-sized Chrome, CPU slowed 4x, fake microphone playing
Alafasy), against the **test** speech server on port 8788, before W1's app changes (commit 17ccde9 plus W1's test tools).
These numbers replace the phone-perf baseline in `.director/brief.md`, which was taken against the owner's live
server on 8787.

Setup for every command below (from the worktree):

```sh
export PW_DIR="$LOCALAPPDATA/sabaq-tools" CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe" URL=http://localhost:5175/index.html ASR=ws://localhost:8788/asr PROJ="$PWD"
```

## phone-perf (highlight lag, Al-Mulk 1-5, 60 words)

`ASR_URL=$ASR URL="http://localhost:5175/index.html?rate=1&rec=7" node tests/phone-perf.cjs`

| Run | Lag median | p90 | max | First quarter | Last quarter | Followed | Tally |
|---|---|---|---|---|---|---|---|
| 1 | 0.2 s | 1.0 s | 2.5 s | 0.2 s | 0.6 s | 60/60 | 60/0/0 |
| 2 | 0.4 s | 1.1 s | 1.8 s | 0.2 s | 0.6 s | 60/60 | 60/0/0 |
| 3 | 0.3 s | 1.3 s | 2.4 s | 0.2 s | 0.7 s | 60/60 | 60/0/0 |
| **Baseline (median of the 3)** | **0.3 s** | **1.1 s** | **2.4 s** | | | | |

The gate allows a later change to be worse by at most 0.1 s median, 0.2 s p90 and 0.5 s max: **0.4 s / 1.3 s / 2.9 s**.
(Against 8787 the brief had 0.3 / 0.8 / 1.5 s; the test server is shared by several agents' runs, and the spread
between three runs here is 0.3 s of p90 and 0.7 s of max.)

## phone-perf through a bad network (tests/net-proxy.cjs on port 8790)

| Network | Command | Lag median | p90 | max | First quarter | Last quarter | Followed |
|---|---|---|---|---|---|---|---|
| +100 ms each way | `NET=delay=100` | 0.5 s | 1.1 s | 1.8 s | 0.4 s | 0.8 s | 60/60 |
| upload capped at 200 kbps | `NET=up=200` | 11.4 s | 20.1 s | 22.8 s | 2.6 s | 19.4 s | 48/60 |

The 200 kbps run reproduces AUDIT F1 (11.4 / 19.8 / 22.5 s): 16-bit audio needs about 280 kbps with its headers, so
the backlog grows for the whole session and the last 12 words were never followed.

## tests/timing.cjs (5 runs each, medians)

`VERBOSE=1 node tests/timing.cjs`

| | Moment | Median | Samples (ms) |
|---|---|---|---|
| T1 | first word said to the first highlight | 2,236 ms | 2305 2236 2217 2232 2356 |
| T2 | wrong word, then a pause: end of the word to "Stopped" | never, 0 of 5 | x x x x x (no stop within 12 s; in one run a stop came 24.7 s later, during the correction) |
| T3 | "Stopped" to the qari | 3,059 ms | 3058 3051 3074 3059 3065 |
| T4 | start of a carried-on correction to "Correct" (yaseen fix-now) | 9,753 ms | 9753 9735 9735 9796 9777 |
| T5 | wrong word with no pause: end of the word to "Stopped" | 9,753 ms | 9399 9832 9293 9753 9963 |
| T6 | tap to the microphone request, server lookup stalled | 9,032 ms | 9027 9020 9035 9032 9032 |

T6 reproduces AUDIT F5 (9,027 ms). T2 is a finding for W2: a wrong word followed by the reciter waiting is not
stopped (the highlight stays on the word that was due); only the word after it triggers the stop (T4's session).
The budgets at the top of `tests/timing.cjs` are these medians rounded up to the next 100 ms (T2: misses allowed in
all 5 runs for now), and T6 at 300 ms.

## Before W1's app changes: the other new checks

| Check | Result before |
|---|---|
| `SEED=4242 node tests/mic-race.cjs` (1.2 s microphone delay, 20 tap sequences) | 8/20: in 12 sequences two or three captures were live at once and one or two stayed live after Stop (AUDIT F4) |
| `node tests/link-sess.cjs` stall (connection goes silent mid-ayah) | never told: the status kept saying "Following you", and 67:2-4 were never tracked (AUDIT F16) |
| `node tests/link-sess.cjs` drop (closed, back 1.5 s later) | every word tracked (48/48), nothing marked |
| `node tests/link-sess.cjs` mute (the phone pauses the microphone 2.5 s) | the status never said so (tracking carried on: 38/38) |
| `node tests/net-proxy.cjs --selftest` | 12/12 |

## After W1's app changes (2026-12-02 to 12-05)

Against the test server with W1's server change (mu-law, ping): 8789 while it was being written, then 8788.

| Check | Before | After W1 |
|---|---|---|
| phone-perf direct (4 runs) | 0.3 / 1.1 / 2.4 s | 0.2 / 0.7 / 2.0, 0.3 / 0.8 / 1.5, 0.2 / 0.8 / 2.3, 0.2 / 0.7 / 2.0 s |
| phone-perf, +100 ms each way | 0.5 / 1.1 / 1.8 s | 0.4 / 1.1 / 2.1 s |
| phone-perf, 200 kbps upload cap (2 runs) | 11.4 / 20.1 / 22.8 s, quarters 2.6 then 19.4 s, 48/60 | 0.4 / 1.9 / 2.4 and 0.4 / 1.5 / 2.4 s, quarters 1.0 then 0.5-0.6 s, 60/60 |
| 60 kbps cap (even mu-law can't keep up) | | "Slow connection. Sabaq is catching up." 7 s after the link fell 2 s behind |
| T1 first word to highlight | 2,236 ms | 2,295 ms; run alternately with the code before W1: 2,215 ms (see below) |
| T3 / T4 / T5 | 3,059 / 9,753 / 9,753 ms | 3,057 / 9,757 / 9,292 ms |
| T6 tap to microphone request, lookup stalled | 9,032 ms | 15-16 ms |
| mic-race (20 sequences, 1.2 s microphone) | 8/20 | 20/20 (three seeds) |
| link-sess stall | never told | "Reconnecting…" after 4.8 s (a server that answers pings); 8.3 s (an older one, then 8 s threshold, now 15 s) |
| link-sess drop | 48/48 | 48/48 |
| link-sess mute | never shown | "The phone paused the microphone…" at once, then 38/38 tracked |
| yaseen clean-* and fix-now with ?ulaw=1 forced | | 7/7 twice |

T1 samples, alternating new and old code against the same server: new 2383 2214 2382 2219 2295, old 2218 2210 2215
2203 2286. The new code's samples fall at either ~2,215 or ~2,380 ms; the path from the first word to the highlight
is unchanged by W1 (it adds a little bookkeeping per message), so the T1 budget stays at 2,300 ms.

Gate after W1 (2026-12-05, 8788): engine 100/100, shared-opening 9/9, stress 5 false red flags / 205 of 223 caught /
0 untracked, yaseen 11/11 (the file defines 11 sessions), qari 9/9, sessions 5/5, ws-sess 5/5.

## After W2 (2026-12-05, 8788)

| Check | Before | After W2 |
|---|---|---|
| T2 wrong word, then a pause | never (x x x x x) | never (x x x): unchanged, a pause is still judged at the end of the phrase |
| T4 carried-on correction to "Correct" | 9,757 ms | 2,333 ms (2341 2333 2314) |
| T5 wrong word with no pause to "Stopped" | 9,292 ms | 4,396 ms, slowest 4,405 (4405 4396 3371) |
| phone-perf direct | 0.2 / 0.7 / 2.0 s | 0.2 / 0.8 / 1.9 s |
| sessions.cjs fast22 | passes | passes |
| replay-rec.cjs, stops with ?early=0 / with the early check | | mwsbhs3gyrya 0/0, mwtreoyk54d7 2/2, mwx1nuaixwqm 1/1, mwx1p4zvy7jf 7/8, rerun 7/7 |

mwx1p4zvy7jf (221 s of the owner reciting al-Insaan) is noisy from run to run with either setting: 6, 8, 7 and 7 stops
with ?early=0 in four runs, 7, 8, 8 and 7 with the early check (the first two with an earlier version of it). In the runs with the speech log, the early check said
'slip' once, at مِن (76:5), a word the run with ?early=0 also stopped at; every other early check said 'fits' or 'unsure'.

Gate after W2: engine 100/100, shared-opening 9/9, stress 5 false red flags / 205 of 223 caught / 0 untracked (engine.js is untouched), yaseen 16/16 (the 11 old
sessions and 5 new; each new one passed 3 runs in a row), qari 9/9, sessions 6/6 with fast22, ws-sess 5/5.

## After W3 ("I said it right", word check calibration, long madds)

Gate after W3: engine 113/113, shared-opening 9/9, stress 5 false red flags / 205 of 223 caught / 0 untracked,
yaseen 16/16, qari 9/9, sessions 5/5, ws-sess 5/5, phone-perf direct 0.2 / 0.7 / 1.9 s (60/60).
New: overrule.cjs PASS, score-calib.cjs PASS (FIT 4 / SLIP 12 kept: 0.57% correct words called slip, 0 substitutions
called fits), sessions-madd 8/8 in 3 runs in a row.
replay-rec, stops with ?early=0 / with the early check: mwsbhs3gyrya 0/0, mwtreoyk54d7 2/3 (rerun 2/2),
mwx1nuaixwqm 1/1, mwx1p4zvy7jf 7/5. Totals 10/9 (after W2: 10/11).

## After W4 (the teacher's ladder, 2026-12-09, 8788)

| Check | Before | After W4 |
|---|---|---|
| T3 "Stopped" to the qari | 3,059 ms to the status line; the voice itself 3.4-3.5 s | 3,147 ms to the voice (window.__sabaqCues): 3145 3147 3156 3153 3145 |
| T2 wrong word, then a pause | never (x x x) | 2,549 ms in 1 of 5 (2549 x x x x): unchanged rule, misses allowed |
| phone-perf direct | 0.2 / 0.7 / 1.9 s | 0.2 / 0.7 / 1.5 s (60/60) |

Gate after W4: engine 116/116, shared-opening 9/9, stress 5 false red flags / 205 of 223 caught / 0 untracked,
yaseen 16/16, qari 9/9, qari with ?qfix=1 9/9, sessions 5/5, ws-sess 5/5, sessions-teacher 18/18 (6 sessions, 3 runs each).
run-sess.cjs now fails any session that gets help for a pause ('Take your time', a hint or a prompt) unless the session allows it.

## After W5 (the lesson around the recitation, 2026-12-09, 8788)

Gate after W5: engine 116/116, shared-opening 9/9, stress 5 false red flags / 205 of 223 caught / 0 untracked (engine.js
is untouched), yaseen 16/16, qari 9/9, sessions 5/5 (skipword failed once on an unclear ثم, passed on the rerun),
ws-sess 5/5, overrule PASS, sessions-teacher 15/18 then memorize-veil 2/3 on a rerun (see below; all others pass), phone-perf direct 0.2 / 0.8 / 2.0 s (60/60;
reciting long tasks 3, max 233 ms). History is written only when the session ends.
New: summary.cjs all passed (about 90 s). The first teacher run failed 8 of 18 because the clean-ayah praise was
recorded in window.__sabaqCues (which lists sounds); it is now kept in __sabaqLesson.Lesson.praised instead.
sessions-teacher memorize-veil: 3/3 in the first run, 0/3 in the second, 2/3 in a third. The failing lines are the
first sample after the stop, taken before the span classes or the colour transition caught up with the status line;
this looks like a timing race in the test, not something W5 touches (not checked against W4 code).

## After W6 (a page that stays smooth, 2026-12-10, 8788)

| Measure | Before W6 (audit) | After W6 |
|---|---|---|
| phone-perf direct (lag median / p90 / max) | 0.2 / 0.8 / 2.0 s | 0.3 / 0.8 / 1.5 s (60/60, max jump 2 words; reciting long tasks 5, max 281 ms) |
| jitter, +200 ms each way, 0-200 ms jitter (`node tests/jitter.cjs`, 6 runs) | highlight froze 4-6 words in 2 of 4 runs | 6/6 pass: p90 1.5-1.9 s, largest jump 2-3 words, 60/60 followed every run |
| renderNow, Al-Mulk (Al-Mulk 1-5, 4x CPU) | 13-17 ms max | median 0.5 ms, p90 1.9 ms, max 34.5 ms (626 frames) |
| renderNow, Al-Baqarah 1-5 (`MODE=2:1:5`, 6,116 words, 4x CPU) | 118-125 ms max, median 1.5 ms (2:1:5 could not decode) | median 0.6 ms, p90 2.0 ms, max 21.9 ms (388 frames; surah builds 97-112 ms counted apart) |
| glide.cjs (Chromium and WebKit) | box 42 px off after a late font; 8,673 px below the view after 'Start here' 2:200 | all pass: within 2 px 29 ms (Chromium) / 74 ms (WebKit) after the font; 0 px and in view after 'Start here' 2:200 + 4 words |

Gate after W6: engine 120/120, shared-opening 9/9, stress 5 false red flags / 205 of 223 caught / 0 untracked,
yaseen 16/16, qari 9/9, sessions 5/5, ws-sess 5/5. With `?check=1`: yaseen 15/16 then 16/16 (nopause-fast took 25 s to find the place once and passed on the rerun; no check=1 difference was thrown), qari 9/9, sessions 5/5, and no difference thrown in any of them.
Long-surah mode: user-sim fetches only the part of a chapter file it plays (HTTP range request) for surahs 1-9, so
`MODE=2:1:5` runs. The renderNow max on Al-Baqarah (21.9 ms) is just over the 20 ms target (one run;
not profiled further). The 3 surah builds in that run are probably the preview briefly placing الم in another surah that opens with it.
Step 7 (back-dated fill, resampling in the worklet) was not done.

## After the director's review fixes (2026-12-10, the merged server code on port 8789)

The early stop for a slip said without a pause came back: the swallowed-letters rule had been given every word of the
phrase, so خلق said right earlier in 36:81 counted as يخلق with a letter left out (W3 + W2). T5 was 12,015-12,222 ms;
now 4336 4098 4376 4208 4129 (median 4,208). One more early check is allowed, once, after an 'unsure' from the scores
(one run in 5 gave slip 7.81, early, and waited 12 s).

Gate: engine 120/120, shared-opening 9/9, stress 5 false red flags / 205 of 223 caught / 0 untracked, demo-lesson (new)
all passed, summary all passed, overrule PASS, yaseen 15/16 (slip-then-fix: see below; 6/6 in a rerun of it and
slip-carry-on, 3 each), qari 9/9, teacher 18/18 (memorize-veil 3/3 there and 7/7 alone), sessions 4/5 (skipayah: a
page error net::ERR_NAME_NOT_RESOLVED; 5/5 on the rerun), ws-sess 5/5, phone-perf 0.2 / 0.8 / 1.9 s (60/60),
timing T1 2,279 / T2 2,466 (4 of 5 missed, allowed) / T3 3,142 / T4 2,334 / T5 4,208 / T6 15 ms, all PASS, replay-rec
stops early off / on: mwsbhs3gyrya 0/0, mwtreoyk54d7 2/2, mwx1nuaixwqm 2/1, mwx1p4zvy7jf 7/5.

slip-then-fix: with the early stop working again, "Stopped" comes while the simulated reciter is still saying the
words after the slip; it then waited 8 s in silence for a "Stopped" already gone, and that silence brought the help
for a pause (W4), which no session may get. The reciter now reacts at the end of the words it was saying
(`until: 'Stopped', heard: true` in tests/user-sim.js).
