import { afterEach, expect, test, vi } from "vitest";

import { Agent } from "../src/agent.js";
import { formatTable } from "../src/format.js";
import { DAEMON_GATE, parseGate } from "../src/loop.js";
import { dispatch } from "../src/server.js";
import { Session } from "../src/session.js";
import type { Action } from "../src/types.js";
import { models, site } from "./helpers.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const button = (id: string, label: string, node: number): Action => ({ id, kind: "click", label, role: "button", node, value: "" });
const WAIT: Action = { id: "wait", kind: "wait", label: "Wait for the page to update" };

function open(gate: number) {
  const fake = site(
    { home: [button("e1", "Search", 1), button("e2", "Help", 2), button("e3", "About", 3), WAIT], results: [button("e1", "Back", 4), WAIT] },
    { "home:e1": "results" },
  );
  const agent = new Agent({ browser: fake.browser, page: structuredClone(fake.states.home!), goal: "Search" });
  return { fake, agent, session: new Session(fake.browser, agent, gate) };
}

test.each([
  { p: 0.9, q: 0.6, certainty: 0.6 },
  { p: 0.6, q: 0.95, certainty: 0.6 },
])("certainty is the smaller of P(operation) and P(target): $p and $q hand off at 0.7", async ({ p, q, certainty }) => {
  const { fake, session } = open(0.7);
  models([{ operation: "CLICK", target: "1", p, q }]);
  const result = await session.step();
  expect(fake.browser.act).not.toHaveBeenCalled();
  expect(result.snapshot.status).toBe("handoff");
  expect(result.snapshot.handoff).toMatchObject({ reason: "low_confidence", gate: 0.7 });
  expect(result.snapshot.handoff?.reason === "low_confidence" && result.snapshot.handoff.certainty).toBeCloseTo(certainty);
  expect(result.snapshot.handoff?.directions[0]).toMatchObject({ operation: "CLICK", target: "1", label: "Search" });
  expect(result.snapshot.history).toHaveLength(0);
});

test("a decision at or above the gate executes", async () => {
  const { fake, session } = open(0.7);
  models([{ operation: "CLICK", target: "1", p: 0.9, q: 0.7 }]);
  const result = await session.step();
  expect(fake.browser.act).toHaveBeenCalledTimes(1);
  expect(result.snapshot.status).toBe("ready");
  expect(result.snapshot.handoff).toBeNull();
});

test("a low-probability DONE does not end the run", async () => {
  const { session } = open(0.7);
  models([{ operation: "DONE", p: 0.55 }]);
  const result = await session.step();
  expect(result.snapshot.status).toBe("handoff");
  expect(result.snapshot.handoff).toMatchObject({ reason: "low_confidence", gate: 0.7 });
  expect(result.snapshot.handoff?.directions[0]).toMatchObject({ operation: "DONE", target: null });
});

test("a low-probability BLOCKED does not end the run", async () => {
  const { session } = open(0.7);
  models([{ operation: "BLOCKED", p: 0.6 }]);
  const result = await session.step();
  expect(result.snapshot.status).toBe("handoff");
});

test("gate 0 executes whatever Jev picks", async () => {
  const { fake, session } = open(0);
  models([{ operation: "CLICK", target: "1", p: 0.3, q: 0.4 }]);
  await session.step();
  expect(fake.browser.act).toHaveBeenCalledTimes(1);
  models([{ operation: "DONE", p: 0.4 }]);
  expect((await session.step()).snapshot.status).toBe("done");
});

test("hand-off is not terminal: an agent act returns to ready and step continues", async () => {
  const { fake, agent, session } = open(0.7);
  const { requests } = models([
    { operation: "CLICK", target: "1", p: 0.5 },
    { operation: "CLICK", target: "1", p: 0.95 },
  ]);
  expect((await session.step()).snapshot.status).toBe("handoff");
  const acted = await session.actManual("CLICK", "2");
  expect(acted.status).toBe("ready");
  expect(acted.handoff).toBeNull();
  const next = await session.step();
  expect(requests).toHaveLength(2);
  expect(next.snapshot.status).toBe("ready");
  expect(fake.at()).toBe("results");
  expect(agent.state.history.map((entry) => entry.source)).toEqual(["agent", "jev"]);
});

test("run stops at the hand-off and returns the reason and the directions", async () => {
  const { fake, session } = open(0.7);
  const { requests } = models([
    { operation: "CLICK", target: "2", p: 0.9 },
    { operation: "CLICK", target: "3", p: 0.4 },
    { operation: "CLICK", target: "1" },
  ]);
  const last = await session.run(10);
  expect(requests).toHaveLength(2);
  expect(fake.browser.act).toHaveBeenCalledTimes(1);
  expect(last.status).toBe("handoff");
  expect(last.handoff?.reason).toBe("low_confidence");
  expect(last.handoff?.directions.length).toBeGreaterThan(0);
  expect(formatTable(last)).toMatch(/handoff low_confidence {2}certainty 0\.40 is below the gate 0\.70/);
});

test("a per-call gate overrides the session gate, and the HTTP reply carries the hand-off", async () => {
  const { fake, session } = open(0.7);
  models([
    { operation: "CLICK", target: "1", p: 0.8 },
    { operation: "CLICK", target: "1", p: 0.5 },
  ]);
  const strict = await dispatch(session, "/step", { gate: 0.9 });
  expect(strict.handoff).toMatchObject({ reason: "low_confidence", gate: 0.9 });
  expect(String(strict.text)).toContain("handoff low_confidence");
  const loose = await dispatch(session, "/step", { gate: 0 });
  expect(loose.handoff).toBeNull();
  expect(fake.browser.act).toHaveBeenCalledTimes(1);
  await expect(dispatch(session, "/step", { gate: 2 })).rejects.toThrow(/from 0 to 1/);
});

test("the gate parses from the environment or a call, and rejects non-probabilities", () => {
  expect(parseGate(undefined, DAEMON_GATE)).toBe(0.7);
  expect(parseGate("", DAEMON_GATE)).toBe(0.7);
  expect(parseGate("0.55", DAEMON_GATE)).toBe(0.55);
  expect(parseGate(0, DAEMON_GATE)).toBe(0);
  for (const bad of ["high", "-0.1", "1.5", Number.NaN, true]) {
    expect(() => parseGate(bad, DAEMON_GATE)).toThrow(/from 0 to 1/);
  }
});
