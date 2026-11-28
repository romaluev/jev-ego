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
  const cache = window.__jevFast;
  if (cache && cache.unwatch) cache.unwatch();
  if (!action || !cache || typeof cache.acted !== "number") { finishRead(0); return; }
  const start = performance.now();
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
  const tick = () => {
    const now = performance.now();
    const ready = Math.max(start, cache.last, cache.due) + 50;
    if (now >= start + 800 || (now >= ready && (!autocomplete || now >= start + 200 || listed()))) {
      finishRead(0);
      return;
    }
    setTimeout(tick, Math.max(4, Math.min(now < ready ? ready - now : 10, start + 800 - now)));
  };
  tick();
})`;
