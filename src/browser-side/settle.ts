import { WATCH } from "./snapshot.js";

// Milliseconds. The page is settled once two frames have passed, it is parsed, and neither a real DOM
// change nor a short timer the act started has happened for QUIET. WAIT first needs a change. Each wait
// stops at its cap.
const QUIET = 20;
const ACT_CAP = 800;
const LOAD_CAP = 3000;
const WAIT_CAP = 3000;

export const SETTLE_FN = `(action) => new Promise((resolve) => {
  const read = () => {
    try { return __JEV_READ_STATE__; } catch { return null; }
  };
  const finishRead = (attempts) => {
    const state = read();
    if (state) { resolve(state); return; }
    if (attempts >= 9) { resolve(null); return; }
    setTimeout(() => finishRead(attempts + 1), 20);
  };
  if (!action) { finishRead(0); return; }
  const cache = ${WATCH};
  if (cache.unwatch) cache.unwatch();
  const start = performance.now();
  // The guard stamps the document it acted on; an unstamped one replaced it by navigating.
  const moved = typeof cache.acted !== "number";
  const parsedAt = () => {
    const nav = performance.getEntriesByType("navigation")[0];
    if (!nav) return start;
    // 0 means DCL has not fired, or a back-forward cache restore (already complete).
    if (nav.domContentLoadedEventEnd) return nav.domContentLoadedEventEnd;
    return document.readyState === "loading" ? 0 : start;
  };
  const field = cache.nodes.get(action.node);
  const autocomplete = action.kind === "fill" && field && field.getAttribute("role") === "combobox";
  const listed = () => {
    const ids = ((field.getAttribute("aria-controls") || field.getAttribute("aria-owns")) || "")
      .split(/\\s+/).filter(Boolean);
    const roots = ids.length ? ids.map((id) => document.getElementById(id)).filter(Boolean) : [document];
    return roots.flatMap((root) => Array.from(root.querySelectorAll('[role="option"]'))).some((e) => {
      const r = e.getBoundingClientRect();
      return r.width && r.height && r.bottom > 0 && r.top < innerHeight &&
        e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    });
  };
  let frames = 0;
  const frame = () => { if (++frames < 2) requestAnimationFrame(frame); };
  requestAnimationFrame(frame);
  const tick = () => {
    const now = performance.now();
    const parsed = parsedAt();
    // Parsing a new document may take LOAD_CAP. Once parsed, a page that never goes quiet costs ACT_CAP.
    const cap = action.kind === "wait" ? start + ${WAIT_CAP} :
      parsed ? Math.min(start + ${LOAD_CAP}, Math.max(start, parsed) + ${ACT_CAP}) : start + ${LOAD_CAP};
    const ready = Math.max(cache.last, cache.due) + ${QUIET};
    const settled = frames >= 2 && parsed && now >= ready &&
      (action.kind !== "wait" || moved || cache.last > cache.acted) &&
      (!autocomplete || now >= start + 200 || listed());
    if (settled || now >= cap) {
      finishRead(0);
      return;
    }
    setTimeout(tick, Math.max(4, Math.min(now < ready ? ready - now : 10, cap - now)));
  };
  tick();
})`;
