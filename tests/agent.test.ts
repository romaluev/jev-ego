import { afterEach, expect, test, vi } from "vitest";

import { addedRows, outcome } from "../src/agent.js";
import { StalePage } from "../src/browser.js";
import * as text from "../src/text.js";
import type { Probe } from "../src/types.js";
import { createTestAgent, decision, page } from "./helpers.js";

test("stale decision is consumed before any mutation", async () => {
  const agent = createTestAgent();
  vi.mocked(agent.state.browser.fresh).mockResolvedValue(false);
  await expect(agent.command("act", { fingerprint: agent.state.page.fingerprint })).rejects.toBeInstanceOf(StalePage);
  expect(agent.state.browser.act).not.toHaveBeenCalled();
  expect(agent.state.decision).toBeNull();
});

test("generated text is reused only for an identical retry context", async () => {
  vi.stubEnv("TEXT_MODEL_API_KEY", "test");
  const agent = createTestAgent();
  const helper = vi.spyOn(text, "fieldText").mockResolvedValue(["book", { model: "test", latency_ms: 10, usage: {} }]);
  vi.mocked(agent.state.browser.act)
    .mockRejectedValueOnce(new StalePage("Changed before input"))
    .mockResolvedValueOnce({ executed: "e1" });
  await expect(agent.command("act", { fingerprint: agent.state.page.fingerprint })).rejects.toBeInstanceOf(StalePage);
  agent.state.decision = decision();
  await agent.command("act", { fingerprint: agent.state.page.fingerprint });
  expect(helper).toHaveBeenCalledTimes(1);
  expect(agent.state.browser.act).toHaveBeenCalledTimes(2);
  expect(agent.pendingText).toBeNull();
});

test("changed field context does not reuse generated text", async () => {
  vi.stubEnv("TEXT_MODEL_API_KEY", "test");
  const agent = createTestAgent();
  const helper = vi.spyOn(text, "fieldText").mockResolvedValue(["book", { model: "test", latency_ms: 10, usage: {} }]);
  vi.mocked(agent.state.browser.act)
    .mockRejectedValueOnce(new StalePage("Changed before input"))
    .mockResolvedValueOnce({ executed: "e1" });
  await expect(agent.command("act", { fingerprint: agent.state.page.fingerprint })).rejects.toBeInstanceOf(StalePage);
  agent.state.page.text = "Different page context";
  agent.state.decision = decision();
  await agent.command("act", { fingerprint: agent.state.page.fingerprint });
  expect(helper).toHaveBeenCalledTimes(2);
});

test("loading waits do not trigger the no-progress stop", async () => {
  const agent = createTestAgent();
  for (let i = 0; i < 5; i += 1) {
    agent.state.decision = decision("wait");
    await agent.command("act", { fingerprint: agent.state.page.fingerprint });
  }
  expect(agent.state.history).toHaveLength(5);
  expect(agent.state.status).toBe("ready");
});

test("stale observation preserves the executed action", async () => {
  const agent = createTestAgent();
  agent.state.decision = decision("e3");
  vi.mocked(agent.state.browser.observe).mockRejectedValue(new StalePage("changed"));
  await expect(agent.command("act", { fingerprint: agent.state.page.fingerprint })).rejects.toBeInstanceOf(StalePage);
  expect(agent.state.history.at(-1)?.action).toBe("Go");
  expect(agent.state.browser.act).toHaveBeenCalledTimes(1);
});

test("navigation during prediction reobserves without action", async () => {
  const agent = createTestAgent();
  vi.mocked(agent.state.browser.fresh).mockRejectedValue(new StalePage("Document navigating"));
  await agent.command("tick");
  expect(agent.state.status).toBe("ready");
  expect(agent.state.decision).toBeNull();
  expect(agent.state.browser.act).not.toHaveBeenCalled();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const probe = (overrides: Partial<Probe> = {}): Probe => ({
  url: "https://example.test/",
  doc: 1,
  changes: 4,
  scroll: 0,
  ...overrides,
});

test.each([
  [probe({ doc: 2 }), "navigated"],
  [probe({ url: "https://example.test/#detail" }), "navigated"],
  [probe({ changes: 5 }), "changed"],
  [probe({ scroll: 560 }), "changed"],
  [probe(), "unchanged"],
] as const)("outcome after the action (%o) is %s", (after, expected) => {
  expect(outcome(probe(), after)).toBe(expected);
});

test("outcome is unknown without both probes", () => {
  expect(outcome(undefined, probe())).toBeNull();
  expect(outcome(probe(), undefined)).toBeNull();
});

test("execution records the outcome after observing", async () => {
  const agent = createTestAgent();
  agent.state.decision = decision("e3");
  const after = { ...page(), probe: probe({ changes: 9 }) };
  vi.mocked(agent.state.browser.act).mockResolvedValue({ executed: "e3", before: probe() });
  vi.mocked(agent.state.browser.observe).mockResolvedValue(after);
  await agent.command("act", { fingerprint: agent.state.page.fingerprint });
  expect(agent.state.history.at(-1)?.outcome).toBe("changed");
});

test("rows new since the decision snapshot are marked on the same document", () => {
  const before = { ...page(), probe: probe() };
  const after = structuredClone(before);
  after.actions.splice(2, 0, { id: "e9", kind: "click", label: "Loaded item", role: "button", node: 15 });
  expect(addedRows(before, after)).toEqual(["2"]);
  expect(addedRows(before, before)).toEqual([]);
});

test("no rows are marked after a cross-document navigation", () => {
  const before = { ...page(), probe: probe() };
  const after = { ...page(), probe: probe({ doc: 2 }) };
  after.actions = [{ id: "e1", kind: "click", label: "Fresh link", role: "link", node: 1 }];
  expect(addedRows(before, after)).toEqual([]);
});
