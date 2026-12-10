# jev-ego

TypeScript **browser agent** for [ego lite](https://lite.ego.app/) — [Jev Ultrafast](https://github.com/browser-use/jev-ultrafast)'s indexed action space, without Chrome, Playwright, or Browser Harness.

Give it one natural-language goal. A coding agent (or [TypeSafe Jev](https://docs.typesafe.ai/introduction)) picks `CLICK` / `TYPE_TEXT` / `SELECT` on a numbered element table. The whole loop — TypeSafe, the text helper, and CDP — runs inside one `ego-browser nodejs` process.

**Who it's for.** Every local agent and harness on this machine. Default browser is ego lite through `jev-ego`. Not a general web-automation SDK; uploads, tabs, dialogs, canvas, shadow DOM, and iframes stay on the [ego-browser](https://lite.ego.app/) skill.

The policy matches [browser-use/jev-ultrafast](https://github.com/browser-use/jev-ultrafast). The browser layer is ego lite. An agent can drive the page itself (`observe` / `act`) or ask Jev for ranked directions (`suggest` / `step`). When Jev is unsure, nothing executes and the agent gets the reason and the directions instead.

## The action space

Every observation produces a new element table:

```text
[1] button    Change ticket type · Round trip
[2] combobox  Where from?        · San Francisco
[3] combobox  Where to?          · empty
[4] textbox   Departure          · empty
```

The operations are `CLICK`, `TYPE_TEXT`, `SELECT`, `SCROLL_UP`, `SCROLL_DOWN`, `WAIT`, `DONE`, and `BLOCKED`. Only supported operations and targets are offered.

```text
                      one TypeSafe request
                     ┌───────────────────────────┐
page → element table → operation                 │
                     │ click_target              │
                     │ type_text_target          │
                     │ select_target, if present │
                     └─────────────┬─────────────┘
                         use the matching target
                                   │
                    CLICK [7] ─────┤──→ ego lite
                TYPE_TEXT [3] ─────┘
                          ↓
                   small LLM → text → ego lite
```

Target questions are speculative. If the operation is `CLICK`, only `click_target` can execute. Two decisions, **one network round trip**. Model output never becomes selectors, coordinates, or executable JavaScript.

## Why it moves

- **One process, one connection.** TypeSafe, the text helper, and CDP all run inside ego's Node runtime. There is no Python process and no Browser Harness hop.
- **One browser call per snapshot.** Visible controls, names, values, and text are read atomically. Post-input settling and the next snapshot share one `Runtime.evaluate`.
- **Guard, geometry, and hit test in one evaluate.** Freshness, visibility, and the hit point resolve together. Scroll, native `<select>`, and native date and time inputs mutate in that same call. `CLICK` then sends one trusted press and release with `Input.dispatchMouseEvent`. `TYPE_TEXT` presses the field and uses `Input.insertText`.
- **The table offers what a click can reach.** The snapshot and the executor share one hit test, so a covered control is not offered. A refused act names what covers the target.
- **No screenshots in the agent loop.** Jev consumes structured state.
- **Wait for quiet, not a fixed time.** After an action, settle waits until the page has parsed, two frames have passed, and 20 ms have gone by without real DOM changes or short timers the action started. It gives up after 800 ms on a page that never goes quiet, or 3 s while a new document loads. After typing into a combobox it also waits for visible suggestions, up to 200 ms. `WAIT` returns as soon as the page changes, capped at 3 s.

Agents should prefer the **stepper**: `serve` keeps one TaskSpace and page session in a loopback daemon so `observe` / `act` / `suggest` / `step` skip ego process startup. See [`skills/jev-ego/SKILL.md`](skills/jev-ego/SKILL.md).

Read the loop in [`src/agent.ts`](src/agent.ts) and the daemon in [`docs/design.md`](docs/design.md).

## Commands

| Command | What it does |
| --- | --- |
| `jev-ego serve --url URL` | Start the loopback daemon on one ego lite TaskSpace |
| `jev-ego observe` | Print the indexed accessibility table |
| `jev-ego act OP [TARGET] [TEXT]` | Agent-chosen `CLICK`, `TYPE_TEXT`, `SELECT`, scroll, or wait |
| `jev-ego suggest` | One TypeSafe request: ranked directions, no click |
| `jev-ego step [--gate P]` | One Jev decision; executes it or hands off |
| `jev-ego run --goal TEXT [--gate P]` | Bounded autopilot on the open space or a fresh URL; stops at a hand-off |
| `jev-ego check` | 22 real-browser cases on local fixtures, no model calls |
| `jev-ego flights` / `smoke` / `probe` | Google Flights demo, local hotel fixture, CDP-count probe |
| `jev-ego stop` | Finish the TaskSpace and remove the registry file |

## Requirements

- macOS with [ego lite](https://lite.ego.app/) installed and `ego-browser` on `PATH` (0.6 or later; clicks are trusted input, which hung on 0.5.0.32)
- Node 20+ and [pnpm](https://pnpm.io/)
- `TYPESAFE_API_KEY` for decisions
- `TEXT_MODEL_API_KEY` for Jev-chosen `TYPE_TEXT` (OpenAI-compatible; OpenRouter + `inception/mercury-2.5` in the example config). Without it, `step` and `run` hand off and you supply the text.

The default task-space profile is **Profile 4** (Agent). Do not sign into personal accounts from that profile. Override with `--profile` or `JEV_PROFILE_ID`.

## Try it

```bash
pnpm install
pnpm build
cp .env.example .env
# Add TYPESAFE_API_KEY and TEXT_MODEL_API_KEY.
```

Agent stepper (one space, many steps):

```bash
pnpm exec jev-ego serve --url https://en.wikipedia.org/wiki/Main_Page \
  --goal 'Find and open the Wikipedia article about Gödel’s incompleteness theorems.'
pnpm exec jev-ego observe
pnpm exec jev-ego suggest
pnpm exec jev-ego act CLICK 4
pnpm exec jev-ego step
pnpm exec jev-ego stop
```

### When Jev hands off

Jev's certainty is `min(P(operation), P(target))`. Below the gate, `step` and `run` execute nothing and set the status to `handoff`. The daemon's gate is 0.7 (`JEV_GATE` at `serve`, or `--gate P` per call). One-shot `run` defaults to 0. The 0.7 is TypeSafe's documented starting threshold for yes/no answers and has not been tuned here.

1. Run `jev-ego step`, or `jev-ego run --goal TEXT --max-steps K`.
2. If the status is `handoff`, read the `handoff` line and the ranked `directions` under the table.
3. Act on the reason:
   - For `low_confidence`, pick a direction or another observed target.
   - For `missing_text`, supply the value. The line prints the command, for example `jev-ego act TYPE_TEXT 4 "..."`.
   - For `exhausted`, every action on this page state was already tried or refused. Act on something else, or `goto`.
4. Run `jev-ego act OP TARGET [TEXT]`, or `goto` onto a new page. The status returns to `ready`.
5. Continue with `step` or `run`.

The loop never offers an action already executed from the same page state, allows `WAIT` twice per state, and withholds a target the executor refused on that state. Three actions in a row that leave the page unchanged stop the run as `blocked`. Each act prints its outcome (`navigated`, `changed`, or `unchanged`), and rows new since the previous table start with `*`.

One-shot autopilot:

```bash
pnpm exec jev-ego run \
  --url https://en.wikipedia.org/wiki/Main_Page \
  --goal 'Find and open the Wikipedia article about Gödel’s incompleteness theorems.'
```

Google Flights example (search only; it never selects or books). Independent checks confirm route, date, and visible options:

```bash
pnpm exec jev-ego flights
```

Local hotel fixture (starts a loopback server, then drives ego lite):

```bash
pnpm exec jev-ego smoke
```

Useful flags: `--keep-open`, `--trace DIR`, `--output DIR`, `--profile ID`.

`jev-ego probe [--url URL]` opens a page, takes one snapshot, and prints protocol-call counts. It does not call TypeSafe.

The same policy as a library, from an `ego-browser nodejs` script:

```ts
import { Agent } from "./src/agent.ts";
import { EgoBrowser } from "./src/browser.ts";

const browser = await EgoBrowser.open(url, "Profile 4");
const page = await browser.observe();
const agent = new Agent({ browser, page, goal });
for await (const state of agent.run()) {
  console.log(state.elapsed_ms, state.status);
}
await agent.close();
```

## Development

```bash
pnpm lint
pnpm test
pnpm build
pnpm exec jev-ego check
```

Tests are offline. `check` drives ego lite through 22 cases on `fixtures/coverage.html` and makes no model calls. Live `flights` and `smoke` commands make paid API calls and drive ego lite. Credentials stay in `.env`.

## Evidence and limits

A first snapshot after navigation is **3 CDP calls** (viewport, focus emulation, one `Runtime.evaluate`). One `CLICK` act is 4: the guard evaluate, a trusted press and release, and the settle-plus-snapshot evaluate.

`jev-ego check` passes 22 of 22 cases on ego-browser 0.6.4.31; most single acts there take 40–70 ms. The previous executor passed 4 of the first 17.

The `jev-ego flights` numbers (31.6 s wall, 11 actions, 15 TypeSafe decisions, verified route, date and results) are from ego-browser 0.5.0.32 and the older executor, and have not been rerun since. Details are in [`docs/performance.md`](docs/performance.md). Do not treat the upstream 7.1 s Chrome number as a jev-ego result.

A `DONE` choice still requires independent outcome verification. The DOM reader handles common HTML and ARIA controls, not the full accessible-name specification. Shadow roots, frames, canvas, uploads, pop-up tabs, nested scrolling, JS dialogs, arbitrary keyboard widgets, and network-driven updates that land after the quiet window remain outside this MVP.

## Related

- [browser-use/jev-ultrafast](https://github.com/browser-use/jev-ultrafast) — same policy, Chrome via Browser Harness
- [TypeSafe Jev](https://docs.typesafe.ai/introduction) — operation + target in one request
- [ego lite](https://lite.ego.app/) — the Chromium the agent actually drives

## License

MIT. Policy, snapshot, and question text are derived from [jev-ultrafast](https://github.com/browser-use/jev-ultrafast) (MIT, Browser Use).
