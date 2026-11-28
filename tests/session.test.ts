import { expect, test, vi } from "vitest";

import { Session } from "../src/session.js";
import * as model from "../src/model.js";
import { createTestAgent, decision } from "./helpers.js";

test("actManual rejects an unknown index and never touches the browser", async () => {
  const agent = createTestAgent();
  const session = new Session(agent.state.browser, agent);
  await expect(session.actManual("CLICK", "999")).rejects.toThrow(/Unknown target/);
  expect(agent.state.browser.act).not.toHaveBeenCalled();
});

test("actManual rejects the wrong operation for a target", async () => {
  const agent = createTestAgent();
  const session = new Session(agent.state.browser, agent);
  await expect(session.actManual("SELECT", "1")).rejects.toThrow(/not available/);
  expect(agent.state.browser.act).not.toHaveBeenCalled();
});

test("actManual records source=agent on history", async () => {
  const agent = createTestAgent();
  const session = new Session(agent.state.browser, agent);
  await session.actManual("CLICK", "2");
  expect(agent.state.history.at(-1)?.source).toBe("agent");
  expect(agent.state.history.at(-1)?.operation).toBe("CLICK");
  expect(agent.state.browser.act).toHaveBeenCalledTimes(1);
});

test("step without a text key hands off missing_text and types nothing", async () => {
  const agent = createTestAgent();
  agent.state.status = "ready";
  agent.state.decision = null;
  const session = new Session(agent.state.browser, agent);
  vi.stubEnv("TYPESAFE_API_KEY", "test");
  vi.stubEnv("TEXT_MODEL_API_KEY", "");
  vi.spyOn(model, "choose").mockResolvedValue(decision("e1"));
  const result = await session.step();
  expect(result.decision?.operation).toBe("TYPE_TEXT");
  expect(result.snapshot.status).toBe("handoff");
  expect(result.snapshot.handoff).toMatchObject({ reason: "missing_text", field: "Search", target: "1" });
  expect(agent.state.browser.act).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("refresh rereads the page only when it changed", async () => {
  const agent = createTestAgent();
  const session = new Session(agent.state.browser, agent);
  await session.refresh();
  expect(agent.state.browser.observe).not.toHaveBeenCalled();
  vi.mocked(agent.state.browser.fresh).mockResolvedValue(false);
  const changed = { ...agent.state.page, title: "Results", fingerprint: "changed" };
  vi.mocked(agent.state.browser.observe).mockResolvedValue(changed);
  const snapshot = await session.refresh();
  expect(snapshot.page.title).toBe("Results");
  expect(agent.state.browser.observe).toHaveBeenCalledTimes(1);
});
