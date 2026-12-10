import { afterEach, expect, test, vi } from "vitest";

import { Agent } from "../src/agent.js";
import { Refused, StalePage } from "../src/browser.js";
import { dispatch } from "../src/server.js";
import { Session } from "../src/session.js";
import type { Action } from "../src/types.js";
import { models, offered, site } from "./helpers.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const button = (id: string, label: string, node: number): Action => ({ id, kind: "click", label, role: "button", node, value: "" });
const WAIT: Action = { id: "wait", kind: "wait", label: "Wait for the page to update" };

function start(fake: ReturnType<typeof site>): { agent: Agent; session: Session } {
  const agent = new Agent({ browser: fake.browser, page: structuredClone(fake.states[fake.at()]!), goal: "Reach the end" });
  return { agent, session: new Session(fake.browser, agent) };
}

test("an action already taken from this exact page state is not offered again", async () => {
  const fake = site({ home: [button("e1", "Go", 1), button("e2", "Help", 2), WAIT] });
  const { requests } = models([
    { operation: "CLICK", target: "1" },
    { operation: "CLICK", target: "2" },
  ]);
  const { agent } = start(fake);
  await agent.command("tick");
  await agent.command("tick");
  expect(offered(requests[0], "click_target")).toEqual(["1", "2"]);
  expect(offered(requests[1], "click_target")).toEqual(["2"]);
  expect(agent.state.history.map((entry) => [entry.target, entry.page_changed])).toEqual([
    ["1", false],
    ["2", false],
  ]);
});

test("an A-B-A cycle withholds the action already taken from the recurring state", async () => {
  const fake = site(
    { list: [button("e1", "Sort", 1), button("e2", "Filter", 2), WAIT], sorted: [button("e1", "Unsort", 3), WAIT] },
    { "list:e1": "sorted", "sorted:e1": "list" },
  );
  const { requests } = models([
    { operation: "CLICK", target: "1" },
    { operation: "CLICK", target: "1" },
    { operation: "CLICK", target: "2" },
  ]);
  const { agent } = start(fake);
  await agent.command("tick");
  await agent.command("tick");
  expect(fake.at()).toBe("list");
  expect(agent.state.history.map((entry) => entry.page_changed)).toEqual([true, true]);
  await agent.command("tick");
  expect(offered(requests[2], "click_target")).toEqual(["2"]);
});

test("WAIT is offered twice on one page state, then withheld", async () => {
  const fake = site({ loading: [button("e1", "Go", 1), WAIT] });
  const { requests } = models([{ operation: "WAIT" }, { operation: "WAIT" }, { operation: "CLICK", target: "1" }]);
  const { agent } = start(fake);
  for (let i = 0; i < 3; i += 1) {
    await agent.command("tick");
  }
  expect(offered(requests[1], "operation")).toContain("WAIT");
  expect(offered(requests[2], "operation")).not.toContain("WAIT");
  expect(offered(requests[2], "operation")).toContain("CLICK");
  expect(agent.state.status).toBe("ready");
});

test("agent-chosen acts always execute and are withheld from Jev's next offer", async () => {
  const fake = site({ home: [button("e1", "Go", 1), button("e2", "Help", 2), WAIT] });
  const { agent, session } = start(fake);
  await session.actManual("CLICK", "1");
  await session.actManual("CLICK", "1");
  expect(fake.browser.act).toHaveBeenCalledTimes(2);
  expect(agent.state.history.map((entry) => entry.source)).toEqual(["agent", "agent"]);
  const { requests } = models([{ operation: "CLICK", target: "2" }]);
  const suggested = await session.suggest();
  expect(offered(requests[0], "click_target")).toEqual(["2"]);
  expect(suggested.directions.some((direction) => direction.operation === "CLICK" && direction.target === "1")).toBe(false);
});

test("a refused target is recorded and withheld on the same page state after one refusal", async () => {
  const fake = site({ home: [button("e1", "Go", 1), button("e2", "Help", 2), WAIT] });
  fake.browser.act.mockRejectedValueOnce(new Refused('Target is covered by div "Cookie notice"; nothing was executed.'));
  const { requests } = models([
    { operation: "CLICK", target: "1" },
    { operation: "CLICK", target: "2" },
  ]);
  const { agent } = start(fake);
  await agent.command("tick");
  expect(agent.state.status).toBe("ready");
  expect(agent.state.history).toHaveLength(0);
  expect(agent.state.refusals).toEqual([
    { fingerprint: fake.states.home!.fingerprint, choice: "e1", reason: expect.stringContaining("Cookie notice") },
  ]);
  await agent.command("tick");
  expect(offered(requests[1], "click_target")).toEqual(["2"]);
  expect(fake.browser.act).toHaveBeenCalledTimes(2);
});

test("a stale page before input is not a refusal and withholds nothing", async () => {
  const fake = site({ home: [button("e1", "Go", 1), button("e2", "Help", 2), WAIT] });
  fake.browser.act.mockRejectedValueOnce(new StalePage("Page changed since this decision. Observe again."));
  const { requests } = models([
    { operation: "CLICK", target: "1" },
    { operation: "CLICK", target: "1" },
  ]);
  const { agent } = start(fake);
  await agent.command("tick");
  await agent.command("tick");
  expect(agent.state.refusals).toEqual([]);
  expect(offered(requests[1], "click_target")).toEqual(["1", "2"]);
});

test("a failed observation after an action is filled from the next one, so the stop still fires", async () => {
  const fake = site({ home: [button("e1", "A", 1), button("e2", "B", 2), button("e3", "C", 3), WAIT] });
  fake.browser.observe.mockRejectedValueOnce(new StalePage("Document is navigating"));
  models([
    { operation: "CLICK", target: "1" },
    { operation: "CLICK", target: "2" },
    { operation: "CLICK", target: "3" },
  ]);
  const { agent } = start(fake);
  await agent.command("tick");
  expect(agent.state.history[0]?.page_changed).toBe(false);
  expect(agent.state.history[0]?.fingerprint).toBe(fake.states.home!.fingerprint);
  await agent.command("tick");
  await agent.command("tick");
  expect(agent.state.history.map((entry) => entry.page_changed)).toEqual([false, false, false]);
  expect(agent.state.status).toBe("blocked");
});

test("a failed observation after step is filled on the next predict even if the page looks fresh", async () => {
  const fake = site({ home: [button("e1", "A", 1), button("e2", "B", 2), button("e3", "C", 3), WAIT] });
  fake.browser.observe.mockRejectedValueOnce(new StalePage("Document is navigating"));
  models([
    { operation: "CLICK", target: "1" },
    { operation: "CLICK", target: "2" },
    { operation: "CLICK", target: "3" },
  ]);
  const { agent, session } = start(fake);
  await expect(session.step()).rejects.toBeInstanceOf(StalePage);
  expect(agent.state.history.map((entry) => entry.page_changed)).toEqual([null]);
  await session.step();
  expect(agent.state.history[0]?.page_changed).toBe(false);
  await session.step();
  expect(agent.state.history.map((entry) => entry.page_changed)).toEqual([false, false, false]);
  expect(agent.state.status).toBe("blocked");
});

test("three unchanged actions still stop the run", async () => {
  const fake = site({ home: [button("e1", "A", 1), button("e2", "B", 2), button("e3", "C", 3), WAIT] });
  const { agent, session } = start(fake);
  for (const target of ["1", "2", "3"]) {
    await session.actManual("CLICK", target);
  }
  expect(agent.state.status).toBe("blocked");
});

test("nothing left to offer hands off as exhausted without a model call; an agent act resumes", async () => {
  const fake = site({ stuck: [button("e1", "Go", 1), WAIT] });
  const { requests } = models([{ operation: "CLICK", target: "1" }, { operation: "WAIT" }, { operation: "WAIT" }]);
  const { agent, session } = start(fake);
  const last = await session.run(10);
  expect(requests).toHaveLength(3);
  expect(fake.browser.act).toHaveBeenCalledTimes(3);
  expect(last.status).toBe("handoff");
  expect(last.handoff).toEqual({ reason: "exhausted", directions: [] });
  const suggested = await dispatch(session, "/suggest", {});
  expect(suggested.directions).toEqual([]);
  expect(String(suggested.text)).toContain("handoff exhausted");
  expect(requests).toHaveLength(3);
  const resumed = await session.actManual("CLICK", "1");
  expect(resumed.status).toBe("ready");
  expect(resumed.handoff).toBeNull();
  expect(agent.state.history.at(-1)?.source).toBe("agent");
});
