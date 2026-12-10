import { expect, test, vi } from "vitest";

import { actWithCdp, EgoBrowser, fingerprint, observeWithCdp, StalePage } from "../src/browser.js";
import { SETTLE_FN } from "../src/browser-side/settle.js";
import { page } from "./helpers.js";

test("observation is one atomic browser read", async () => {
  const current = page();
  const cdp = vi.fn().mockResolvedValue({ result: { value: current } });
  const actual = await observeWithCdp(cdp, { screenshot: false });
  expect(actual.actions).toEqual(current.actions);
  expect(cdp).toHaveBeenCalledTimes(1);
  expect(cdp.mock.calls[0]?.[0]).toBe("Runtime.evaluate");
});

test("executor rejects a stale page before browser input", async () => {
  const cdp = vi.fn().mockResolvedValue({ result: { value: { status: "stale" } } });
  await expect(actWithCdp(cdp, page().actions[0]!, page(), "book")).rejects.toBeInstanceOf(StalePage);
  expect(cdp).toHaveBeenCalledTimes(1);
  expect(cdp.mock.calls[0]?.[0]).toBe("Runtime.evaluate");
});

test.each([{ exceptionDetails: {} }, { result: {} }])(
  "interrupted dropdown mutation cannot be retried as stale (%s)",
  async (response) => {
    const payload = "exceptionDetails" in response ? { exceptionDetails: { text: "Execution context destroyed" } } : response;
    const cdp = vi.fn().mockResolvedValue(payload);
    await expect(
      actWithCdp(cdp, { id: "e1", kind: "select", node: 1, value: "Design", label: "Category → Design" }, page()),
    ).rejects.toThrow(/Dropdown execution/);
    expect(cdp).toHaveBeenCalledTimes(1);
  },
);

const press = (x: number, y: number) => [
  ["Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 }],
  ["Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 }],
];

test("CLICK is trusted mouse input at the point the guard hit-tested", async () => {
  const cdp = vi.fn().mockResolvedValue({ result: { value: { status: "ok", x: 10, y: 20 } } });
  await expect(actWithCdp(cdp, { id: "e3", kind: "click", node: 20, label: "Go" }, page())).resolves.toEqual({
    executed: "e3",
  });
  expect(cdp.mock.calls.map((call) => call[0])).toEqual(["Runtime.evaluate", ...press(10, 20).map(([method]) => method)]);
  expect(cdp.mock.calls.slice(1)).toEqual(press(10, 20));
});

test("scroll mutates inside the guard evaluate with no input events", async () => {
  const cdp = vi.fn().mockResolvedValue({ result: { value: { status: "ok" } } });
  await expect(actWithCdp(cdp, { id: "scroll_down", kind: "scroll", label: "Scroll down", delta: 560 }, page())).resolves.toEqual({
    executed: "scroll_down",
  });
  expect(cdp.mock.calls.map((call) => call[0])).toEqual(["Runtime.evaluate"]);
});

test("TYPE_TEXT presses the field, selects its text, then inserts", async () => {
  const cdp = vi.fn().mockResolvedValue({ result: { value: { status: "ok", x: 10, y: 20 } } });
  await expect(actWithCdp(cdp, { id: "e1", kind: "fill", node: 10, label: "Search" }, page(), "Lisbon")).resolves.toEqual({
    executed: "e1",
  });
  expect(cdp.mock.calls.slice(1, 3)).toEqual(press(10, 20));
  expect(cdp.mock.calls.map((call) => call[0])).toEqual([
    "Runtime.evaluate",
    "Input.dispatchMouseEvent",
    "Input.dispatchMouseEvent",
    "Input.dispatchKeyEvent",
    "Input.dispatchKeyEvent",
    "Input.insertText",
  ]);
  expect(cdp.mock.calls.at(-1)?.[1]).toEqual({ text: "Lisbon" });
});

test("fingerprint tracks values and identity, not screenshots", () => {
  const current = page();
  const other = structuredClone(current);
  other.screenshot = "changed";
  expect(fingerprint(current)).toBe(fingerprint(other));
  const moved = other.actions[0];
  if (moved) {
    moved.node = 99;
  }
  expect(fingerprint(current)).not.toBe(fingerprint(other));
});

test("fingerprint ignores element geometry", () => {
  const current = page();
  const moved = structuredClone(current);
  moved.actions.forEach((action, index) => {
    action.rect = { x: index, y: index * 2.5, w: 10, h: 10 };
  });
  expect(fingerprint(moved)).toBe(fingerprint(current));
});

test("an executed action returns the page probe from before the mutation", async () => {
  const before = { url: "https://example.test/", doc: 1, changes: 3, scroll: 0 };
  const cdp = vi.fn().mockResolvedValue({ result: { value: { status: "ok", x: 1, y: 2, before } } });
  await expect(actWithCdp(cdp, { id: "e3", kind: "click", node: 20, label: "Go" }, page())).resolves.toEqual({
    executed: "e3",
    before,
  });
});

test("a covered target is refused with the cover's name and no input", async () => {
  const cdp = vi.fn().mockResolvedValue({ result: { value: { status: "blocked", cover: 'div "Cookie notice"' } } });
  const refused = actWithCdp(cdp, { id: "e3", kind: "click", node: 20, label: "Go" }, page());
  await expect(refused).rejects.toBeInstanceOf(StalePage);
  await expect(refused).rejects.toThrow('div "Cookie notice"');
  expect(cdp).toHaveBeenCalledTimes(1);
});

test("a native date value set in the guard sends no key events", async () => {
  const cdp = vi.fn().mockResolvedValue({ result: { value: { status: "ok", typed: true } } });
  await actWithCdp(cdp, { id: "e1", kind: "fill", node: 10, label: "Check-in" }, page(), "2026-12-24");
  expect(cdp.mock.calls.map((call) => call[0])).toEqual(["Runtime.evaluate"]);
});

test("an invalid native date value fails without typing", async () => {
  const cdp = vi.fn().mockResolvedValue({ result: { value: { status: "invalid" } } });
  await expect(
    actWithCdp(cdp, { id: "e1", kind: "fill", node: 10, label: "Check-in" }, page(), "Dec 24"),
  ).rejects.toThrow(/ISO/);
  expect(cdp).toHaveBeenCalledTimes(1);
});

test("TYPE_TEXT without a value touches nothing", async () => {
  const cdp = vi.fn();
  await expect(actWithCdp(cdp, { id: "e1", kind: "fill", node: 10, label: "Search" }, page())).rejects.toThrow(
    /nothing typed/,
  );
  expect(cdp).not.toHaveBeenCalled();
});

const go = { id: "e3", kind: "click", node: 20, label: "Go" } as const;
const navigated = () => new Error("Inspected target navigated or closed");

test("a read cut short by a navigation is read again on the new document", async () => {
  const next = { ...page(), url: "https://example.test/next" };
  const cdp = vi.fn().mockRejectedValueOnce(navigated()).mockResolvedValueOnce({ result: { value: next } });
  await expect(observeWithCdp(cdp, { afterInput: go })).resolves.toMatchObject({ url: "https://example.test/next" });
  expect(cdp).toHaveBeenCalledTimes(2);
  expect(cdp.mock.calls[1]).toEqual(cdp.mock.calls[0]);
});

test("a read that fails for another reason, or navigates twice, is not read again", async () => {
  const dialog = vi.fn().mockRejectedValue(new Error("a JavaScript alert dialog opened"));
  await expect(observeWithCdp(dialog, { afterInput: go })).rejects.toThrow(/alert/);
  expect(dialog).toHaveBeenCalledTimes(1);
  const twice = vi.fn().mockRejectedValue(navigated());
  await expect(observeWithCdp(twice, { afterInput: go })).rejects.toThrow(/navigated/);
  expect(twice).toHaveBeenCalledTimes(2);
});

test("a click cut short by a navigation is never pressed again", async () => {
  const cdp = vi
    .fn()
    .mockResolvedValueOnce({ result: { value: { status: "ok", x: 1, y: 2 } } })
    .mockRejectedValueOnce(navigated());
  await expect(actWithCdp(cdp, go, page())).rejects.toThrow(/navigated/);
  expect(cdp.mock.calls.map((call) => call[0])).toEqual(["Runtime.evaluate", "Input.dispatchMouseEvent"]);
});

test("settle treats a restored document with unloaded timing as parsed", () => {
  expect(SETTLE_FN).toContain('document.readyState === "loading" ? 0 : start');
});

test("WAIT sends only the freshness guard and does not sleep in Node", async () => {
  const before = { url: "https://example.test/", doc: 1, changes: 3, scroll: 0 };
  const cdp = vi.fn().mockResolvedValue({ result: { value: { status: "ok", before } } });
  vi.useFakeTimers();
  try {
    await expect(actWithCdp(cdp, { id: "wait", kind: "wait", label: "Wait" }, page())).resolves.toEqual({
      executed: "wait",
      before,
    });
  } finally {
    vi.useRealTimers();
  }
  expect(cdp.mock.calls.map((call) => call[0])).toEqual(["Runtime.evaluate"]);
});

test("the read after a WAIT waits in the page", async () => {
  const cdp = vi.fn().mockResolvedValue({ result: { value: { ...page(), status: "ok" } } });
  vi.stubGlobal("profiles", async () => []);
  vi.stubGlobal("taskSpace", async () => ({ spaceId: 7, page: () => ({ cdp, goto: vi.fn() }), finish: vi.fn() }));
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  try {
    const browser = await EgoBrowser.open("https://example.test/", "Default");
    await browser.act({ id: "wait", kind: "wait", label: "Wait" }, page());
    await browser.observe();
    expect(cdp.mock.calls.at(-1)?.[1]).toMatchObject({ awaitPromise: true });
  } finally {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});
