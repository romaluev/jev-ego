# Dynamic operation + target on ego lite

The input is a natural-language goal. Every page observation builds an indexed table of accessible elements and their current values. One node receives one index, even when it supports both clicking and typing.

One TypeSafe request asks which operation to perform and which target would be appropriate for each available operation. The executor consumes only the target head corresponding to the selected operation. This avoids serial operation-then-target calls and rejects targets incompatible with the operation. Dropdown targets include a code-owned option index.

TYPE_TEXT sends the goal, the selected field with its element index, visible page context, and recent actions to a small LLM. Its JSON must contain exactly one `text` key. A string is typed. `{"text": null}` means the goal does not supply the value, so nothing is typed and the run hands off with `missing_text`. A value can be reused after a stale decision only while the entire helper input is identical, and is discarded after a successful mutation.

## Runtime

`bin/jev-ego.mjs` runs on system Node: it loads `.env` and parses the command. One-shot commands (`run --url`, `flights`, `smoke`, `probe`, `check`) spawn `ego-browser nodejs` and pipe a bootstrap line plus the bundled `dist/jev-ego.mjs`. Agent commands (`serve`, `observe`, `act`, `suggest`, `step`, `goto`, `stop`) talk to a long-lived daemon.

`jev-ego serve` starts that daemon detached. Inside ego-browser, `src/server.ts` binds `127.0.0.1:0`, requires `X-Jev-Token` and Host `127.0.0.1`, and writes `~/.jev-ego/spaces/<spaceId>.json` `{ port, token, pid, url, goal, startedAt }`. A heartbeat timer keeps the event loop alive after the client exits. `stop` calls `task.finish`, deletes the registry file, and exits.

`Session` serializes commands (HTTP 409 if a step is already running). Jev-chosen and agent-chosen moves share `Agent.execute()` so freshness guards, history-before-observe, pending text, refusals, and the no-progress stop stay one path. `/step` returns `{ snapshot, decision, handoff, text }`. Its earlier `pending` and `reason` fields are gone, and so are the `FLIGHTS_GOAL` and `suggestFromState` exports. `rankDirections` multiplies `P(operation) * P(target|operation)` from the raw TypeSafe answers. `observe` checks freshness with one evaluate and re-reads the page when it changed since the cached table, or when a prior act still has no observation, so `observe` after a refused act, a failed post-act read, or an outside change returns a current table.

`act TYPE_TEXT` never calls the text helper; the agent supplies the string. `step` and `run` call the helper only when `TEXT_MODEL_API_KEY` is set. Without it they hand off with `missing_text`.

ego-browser's embedded Node starts with `cwd` `/`. Arguments therefore travel as `globalThis.__jevArgs`, and the bundle must not rely on relative filesystem imports. esbuild emits a single ESM file; Node builtins stay external.

The agent opens one TaskSpace on the requested profile (default `Profile 4`), prints `spaceId`, sets a 1120×780 viewport, and enables focus emulation so background animation frames keep running. Navigation uses `page.goto`. Success calls `task.finish({ keep: [] })`, or `keep: ["p1"]` with `--keep-open`. Errors and hand-offs leave the space open for inspection.

Browser-side identity uses a WeakMap of actual DOM nodes, as in the upstream snapshot. These IDs are not CDP backend node IDs. Geometry is always read again immediately before input.

## The element table

`src/browser-side/snapshot.ts` reads links, buttons, inputs, textareas, selects, `summary`, any `contenteditable` that is not `"false"`, and the ARIA widget roles. Native date, time, `datetime-local`, month, and week inputs are textboxes. A narrow second pass offers an element with `cursor: pointer` whose parent is not a pointer, that is in view, has a name, is not a control's `<label>`, and neither contains nor sits inside a control. That pass offers at most 40 elements.

A control is dropped when it is natively `:disabled`, inside `[inert]`, a password, file, or hidden input, or fails the hit test. `aria-disabled` does not drop it, because some sites mark working fields that way. An `aria-hidden` container does not drop a control that passes the hit test, but its text stays out of the page text. An unlabelled `<select>` is not named by its option text. Checkbox and radio rows show `checked` or `unchecked`.

One hit test, `cache.point`, decides both what the snapshot offers and where the executor clicks. For each of the element's first four client rects it tries the centre, then four points at 20% and 80% of the width or height. The first point where `elementFromPoint` lands inside the element wins. A checkbox or radio may also be hit through its `<label>`, which covers visually hidden inputs. A control with no such point is not offered. If the page covers it between snapshot and act, the act is refused, and the error names the covering element's role and text.

Rows that are new since the previous snapshot of the same document get a `*` in the printed table.

## Merged protocol calls

Upstream Python talks to a Browser Harness daemon. Each `Runtime.evaluate` is a separate process hop. jev-ego keeps a live `page.cdp` session and merges the hottest pairs:

1. **Guard + geometry.** `src/browser-side/guard.ts` checks semantic freshness and runs the hit test in one evaluation. Scroll and native `<select>` mutate in that same call. A native date or time input is set there through the prototype value setter with `input` and `change` events. A value the input rejects is restored and the act fails with an ISO-format hint. For `CLICK`, the guard returns the hit point and the executor sends `Input.dispatchMouseEvent` pressed and released, which is trusted input. It sends no `mouseMoved`, because on ego-browser 0.6.3.17 a move after idle took 548–986 ms. `TYPE_TEXT` focuses in the guard, presses at the point, selects all, and calls `Input.insertText`. A stale or covered target returns a status and no `Input.*` event is sent.
2. **Settle + observe.** `src/browser-side/settle.ts` waits for the page to settle, then runs the snapshot in the same awaited evaluation. A `MutationObserver` and `input` and `change` listeners are installed once per document. Before a mutation, the guard stamps the document and wraps `setTimeout` for 300 ms to record timers of 300 ms or less that the action starts. The page is settled once it has parsed, two animation frames have passed, and 20 ms have gone by since the last real DOM change and the latest recorded timer. A document without the guard's stamp is one the act navigated to, and gets up to 3 s to parse; otherwise the cap is 800 ms after parsing. A `domContentLoadedEventEnd` of 0 on an already-complete document (back-forward cache) counts as parsed, so that 800 ms cap applies instead of waiting out the 3 s load cap. An attribute rewritten with the same value is not a change, and a style write counts only when that element's style was last written more than 200 ms earlier. After typing into a combobox, settle also waits for a visible option, up to 200 ms. `WAIT` needs a real change or a navigation before it counts as settled, capped at 3 s. If navigation destroys the context mid-read, the read is repeated once; the act never is.

Hot-path evaluation uses `page.cdp("Runtime.evaluate", { returnByValue, awaitPromise })` so `exceptionDetails` can become `StalePage` or, for a native select whose change event may already have fired, `DropdownInterrupted`. A covered or hidden target raises `Refused`. Mutations are never retried.

Each executed action records an outcome from a probe taken before and after: `navigated` when the document or URL changed, `changed` when a real DOM change, an `input` or `change` event, or a scroll happened, and `unchanged` otherwise.

Fingerprints hash URL, visible text, actions without their rectangles, and scroll. Screenshots are excluded.

## Loop rules

`src/loop.ts` decides what Jev is offered and when the loop stops.

- An action already executed from the same page fingerprint is withheld from the next offer. `WAIT` is withheld after it ran twice on that fingerprint. A target the executor refused is withheld on that fingerprint.
- When every action on the state is withheld, nothing executes and the status becomes `handoff` with reason `exhausted`.
- If the observation after an act fails, `page_changed` stays null until the next observation fills it. The next `predict` or `observe` re-reads even if the cached page still looks fresh.
- Three consecutive non-`WAIT` actions that left the page unchanged stop the run as `blocked`.
- Certainty is `min(P(operation), P(target))`, or `P(operation)` for an operation without a target. Below the gate, nothing executes and the status becomes `handoff` with reason `low_confidence`. `DONE` and `BLOCKED` are gated too.

Every hand-off carries ranked directions over the actions still offered. An agent `act` returns the status to `ready`. A new page from `goto` or a refresh that sees a change also clears the hand-off. The daemon's gate defaults to 0.7, which `JEV_GATE` overrides at `serve` time. One-shot `run` defaults to 0. `step` and `run` take `--gate P` per call. A one-shot run that ends in a hand-off exits 1 and leaves the space open.

## Boundaries

Sixty browser actions and 120 decision requests bound a run. Up to 250 action candidates are retained; truncated candidates cannot be selected. Credentials remain in the environment of the launcher process. Tabs use the selected ego lite profile.

The policy is generic. Name resolution covers common labels, ARIA references, and text; it is not the browser's full accessibility algorithm. Shadow roots, frames, canvas, uploads, pop-up tabs, nested scrolling, JS dialogs, complex keyboard interactions, and network-driven updates that land after the quiet window can block progress. Independent checks, rather than the model's DONE choice, determine whether a demonstrated task succeeded.

These limits are known and open:

- A click whose handler navigates after a timer longer than 300 ms can return the old table. The next `observe` sees the new page.
- A trusted click lands on a point, not on a node. The guard checks the point and the press follows in a second protocol call. If the layout shifts between the two, the press can reach a different element. The old in-page click could not miss this way.
- Trusted clicks need ego-browser 0.6 or later. On 0.5.0.32 `Input.dispatchMouseEvent` hung for 12–15 s. Nothing checks the build at start.
- For up to 300 ms around each act the guard replaces `window.setTimeout` with a wrapper, and page code can see that.
- The table Jev sees now includes clickable `div` rows, checked state for checkboxes and radios, a short name for an unlabelled `<select>`, and withheld actions. These have not yet been evaluated against live Jev decisions.
- The 0.7 gate is TypeSafe's documented starting threshold for yes/no answers, applied here to Choice probabilities. It has not been tuned on recorded decisions.
