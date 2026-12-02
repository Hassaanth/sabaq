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

## After W1's app changes

See the W1 commit message for the same measurements after part B.
