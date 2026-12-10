export const GUARD_FN = `(payload) => {
  const action = payload.action;
  const expected = payload.expected;
  const cache = window.__jevFast;
  if (!cache) return { status: "stale" };
  const isFresh = () => {
    if (action.kind === "click" || action.kind === "select") {
      if (typeof action.node !== "number") return false;
      const current = [cache.pageKey(), cache.guard(cache.nodes.get(action.node))];
      return JSON.stringify(current) === JSON.stringify([expected.pageKey, expected.guards[String(action.node)]]);
    }
    let state;
    try { state = __JEV_READ_STATE__; } catch { return false; }
    return JSON.stringify(state && state.marker) === JSON.stringify(expected.marker);
  };
  if (!isFresh()) return { status: "stale" };
  if (action.kind === "wait") {
    cache.acted = performance.now();
    return { status: "ok", before: cache.probe() };
  }
  const watch = () => {
    if (cache.unwatch) cache.unwatch();
    const schedule = window.setTimeout;
    const wrapped = function (handler, delay, ...rest) {
      const ms = Number(delay) || 0;
      if (ms > 0 && ms <= 300) cache.due = Math.max(cache.due, performance.now() + ms);
      return schedule(handler, delay, ...rest);
    };
    const restore = () => {
      if (window.setTimeout === wrapped) window.setTimeout = schedule;
      if (cache.unwatch === restore) cache.unwatch = null;
    };
    cache.unwatch = restore;
    cache.acted = performance.now();
    cache.due = 0;
    schedule(restore, 300);
    window.setTimeout = wrapped;
    return cache.probe();
  };
  if (action.kind === "scroll") {
    const before = watch();
    window.scrollBy(0, action.delta || 0);
    return { status: "ok", before };
  }
  if (typeof action.node !== "number") return { status: "stale" };
  const e = cache.nodes.get(action.node);
  if (!e || !e.isConnected || e.matches(":disabled")) return { status: "blocked" };
  if (action.kind === "fill" && (e.readOnly || e.getAttribute("aria-readonly") === "true")) {
    return { status: "blocked" };
  }
  const at = cache.point(e);
  if (!at || !at.target) return { status: "blocked", cover: at ? cache.describe(at.cover) : null };
  if (action.kind === "select") {
    if (e.tagName !== "SELECT" || !Array.from(e.options).some((o) => o.value === action.value &&
        !o.disabled && !o.closest("optgroup[disabled]"))) {
      return { status: "blocked" };
    }
    const before = watch();
    e.value = action.value;
    e.dispatchEvent(new Event("input", { bubbles: true }));
    e.dispatchEvent(new Event("change", { bubbles: true }));
    return { status: "ok", before };
  }
  if (action.kind === "fill" && cache.dated(e)) {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    const old = e.value;
    set.call(e, payload.text);
    if (e.value !== payload.text) {
      set.call(e, old);
      return { status: "invalid" };
    }
    const before = watch();
    e.dispatchEvent(new Event("input", { bubbles: true }));
    e.dispatchEvent(new Event("change", { bubbles: true }));
    return { status: "ok", typed: true, before };
  }
  const before = watch();
  if (action.kind === "fill") e.focus({ preventScroll: true });
  return { status: "ok", x: at.x, y: at.y, before };
}`;
