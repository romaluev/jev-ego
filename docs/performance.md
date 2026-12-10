# Measurements

Each section names its ego-browser build, sample size, and whether a model was called. Medians are followed by (min–max). Wall times include the CLI client, HTTP to the daemon, and formatting unless a section says otherwise. Do not quote the upstream Chrome and Browser Harness 7.073 s Flights number as a jev-ego result.

## Current executor (no model calls)

Measured on one Mac with `--profile Default`, on the loopback fixtures and public pages. No TypeSafe or text-model call was made.

### `jev-ego check`

| Executor | ego-browser | Cases passed |
| --- | --- | ---: |
| Previous | 0.6.3.17 | 4 of 17 |
| Current | 0.6.4.31 | 22 of 22 |

The 4 of 17 is against the first version of the harness. Cases 18–22 were added later: a button that ignores untrusted events, a page that arrives late and parses slowly, a click whose navigation starts after a timer, and `WAIT` with and without new content. A failing `check` leaves its TaskSpace open and prints the `spaceId`; a passing one finishes it.

In the 22/22 run, most single-act cases took 40–70 ms, including the driver. The late page took 951 ms, bounded by the fixture's own 900 ms delay. With content scheduled 1.2 s after a click, the whole case, `goto` and click included, took 1.34 s, so `WAIT` returned soon after the content appeared. On a page that did not change, `WAIT` returned at its cap, 3.04 s.

### Clicks

Direct `POST /act` with `CLICK`, ego-browser 0.6.4.22, n=10 per side, interleaved, with the previous 50 ms quiet window:

| Click | ms |
| --- | ---: |
| Synthetic events in the guard evaluate | 64.4 (61.1–93.9) |
| Trusted `Input.dispatchMouseEvent` press and release | 71.7 (69.4–103.4) |

Press plus release alone took 2–7 ms (n=12). The click sends no `mouseMoved`: on 0.6.3.17 a move after the page sat idle took 548–986 ms. On 0.5.0.32, `Input.dispatchMouseEvent` hung for 12–15 s, which is why the old executor used synthetic events.

### Snapshot

Wikipedia main page snapshot evaluate, old and new alternating in one session, ego-browser 0.6.3.17: 7.4 ms before and 9.7 ms after, median. Rows offered went from 51 to 62. One `Runtime.evaluate` round trip is about 1 ms.

### Protocol calls

Counted from the daemon's `protocol_calls` on the hotel fixture.

- `probe` after `goto`: 3 calls (viewport, focus emulation, one `Runtime.evaluate`).
- `CLICK`: 4 calls (guard evaluate, press, release, settle-plus-snapshot evaluate).
- Native `SELECT`: 2 calls (guard evaluate, settle-plus-snapshot evaluate).
- `TYPE_TEXT`: 7 calls (guard evaluate, press, release, two key events for select-all, `Input.insertText`, settle-plus-snapshot evaluate).
- `observe` on an unchanged page: 1 call, the freshness evaluate, plus a snapshot only when the page changed.

`smoke` and `flights` call TypeSafe and the text model and have not been rerun on this executor. The numbers below are from the previous one.

## Historical: ego-browser 0.5.0.32, old executor

Chromium 152, Profile 4. Keys: TypeSafe Jev and OpenRouter `inception/mercury-2.5`. Timing starts after TaskSpace creation and initial navigation unless noted. Browser setup (`Emulation.setDeviceMetricsOverride`, `Emulation.setFocusEmulationEnabled`, `page.goto`) is outside the decision clock in a full agent run.

### Probes (no model)

Command: `jev-ego probe`. The count includes the two emulation calls plus one snapshot.

| Page | Actions | CDP calls after goto | spaceId |
| --- | ---: | ---: | ---: |
| https://example.com/ | 2 | 3 | 14 |
| Local hotel fixture (`?scenario=travel`) | 15 | 3 | 15 |

Raw traces: `artifacts/probe/example/probe.json`, `artifacts/probe/fixture/probe.json` (gitignored). The action counts predate the coverage work.

### Agent stepper on the hotel fixture (space 23)

`jev-ego serve`, then client commands against the loopback daemon. The client exited after `serve`, and later commands hit the same space.

| Command | Wall | Notes |
| --- | ---: | --- |
| `serve --url <fixture>` | 1.46 s | TaskSpace open, first table |
| `observe` | 0.109 s | Cached snapshot, no CDP at the time |
| `act TYPE_TEXT 4 "Lisbon"` | 0.169 s | Destination filled |
| `act SELECT 6:1` | 0.155 s | Category → Design |
| `act CLICK 5` | 0.266 s | Find stays |
| `goto https://example.com/` | 0.254 s | 1 link on the table |
| `goto <fixture>` | 0.250 s | Form reset |
| `suggest` | 0.986 s | 1 TypeSafe request, no click |
| `step` | 0.510 s | Jev clicked Free cancellation |
| `run --max-steps 8` | 1.241 s | DONE at `#casa-flora`, 23 CDP cumulative |
| `stop` | 0.122 s | Registry file removed |

`observe` no longer returns the cached table without a protocol call. It now checks freshness first (see Protocol calls above).

`spaces` still listed space 23 after the `serve` client exited. After `stop`, `jev-ego spaces` printed `No running spaces.` and `~/.jev-ego/spaces/*.json` was gone.

`suggest` directions (`op_conf=0.87`):

```
0.71  CLICK 7  Free cancellation · on
0.09  CLICK 8  View Casa Flora
0.05  CLICK 5  Find stays
0.05  BLOCKED
0.04  DONE
0.04  CLICK 4  Destination
0.01  WAIT
0.01  TYPE_TEXT 4  Destination
```

The row `Free cancellation · on` shows the checkbox's `value` attribute. Tables now print `checked` or `unchecked` instead.

The bounded `run` opened Casa Flora (`status=done`, `#casa-flora`). The page note still said `Destination anywhere` because `goto` had reset the form while session history kept earlier agent acts. That run is not a substitute for `smoke`.

### Google Flights (space 25)

Command: `jev-ego flights`, with the goal's date hardcoded to Sunday, September 20, 2026. The demo now computes a date 45 days ahead and has not been rerun since.

Wall 31.64 s. Decision clock 29.135 s. 11 browser actions, 15 TypeSafe decisions, 2 text-helper calls, 60 CDP. Independent verification passed: search URL, One way, Zürich, London, Sun Sep 20, year in the `tfs` param, and three Sunday 20 September flight options.

| Step | Operation | Target | Jev ms | Text ms |
| ---: | --- | --- | ---: | ---: |
| 1 | CLICK | Change ticket type | 1146 | |
| 2 | CLICK | One way | 1195 | |
| 3 | TYPE_TEXT | Where from? → Zurich | 742 | 1234 |
| 4 | CLICK | Zürich, Switzerland | 757 | |
| 5 | TYPE_TEXT | Where to? → London | 287 | 1147 |
| 6 | CLICK | London, United Kingdom | 362 | |
| 7 | CLICK | Open Departure | 317 | |
| 8 | CLICK | Sunday, September 20, 2026 | 348 | |
| 9 | CLICK | Done. Search… | 323 | |
| 10 | CLICK | Search | 318 | |
| 11 | WAIT | | 304 | |

TypeSafe then chose WAIT twice more and DONE (`conf=0.98`, 375 ms). Text helper: `inception/mercury-2.5`. Trace: `artifacts/flights/latest/state.json` (gitignored).
