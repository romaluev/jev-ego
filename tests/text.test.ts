import { afterEach, expect, test, vi } from "vitest";

import { Agent } from "../src/agent.js";
import { StalePage } from "../src/browser.js";
import { Session } from "../src/session.js";
import type { Action } from "../src/types.js";
import { models, site } from "./helpers.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const field = (id: string, label: string, node: number): Action => ({ id, kind: "fill", label, role: "textbox", node, value: "" });
const WAIT: Action = { id: "wait", kind: "wait", label: "Wait for the page to update" };

function open() {
  const fake = site({ form: [field("e1", "Name", 10), field("e2", "Name", 11), WAIT] });
  const agent = new Agent({ browser: fake.browser, page: structuredClone(fake.states.form!), goal: "Register Ada and Grace" });
  return { fake, agent, session: new Session(fake.browser, agent) };
}

const sentField = (request: { messages: Array<{ content: string }> } | undefined) =>
  (JSON.parse(request?.messages[1]?.content ?? "{}") as { field?: { index?: string } }).field;

test('{"text": null} hands off missing_text after one helper call and types nothing', async () => {
  vi.stubEnv("TEXT_MODEL_API_KEY", "test");
  const { fake, session } = open();
  const { textRequests } = models([{ operation: "TYPE_TEXT", target: "2" }], ['{"text": null}']);
  const result = await session.step();
  expect(textRequests).toHaveLength(1);
  expect(fake.browser.act).not.toHaveBeenCalled();
  expect(result.snapshot.status).toBe("handoff");
  expect(result.snapshot.handoff).toMatchObject({ reason: "missing_text", field: "Name", target: "2" });
  expect(result.snapshot.handoff?.directions[0]).toMatchObject({ operation: "TYPE_TEXT", target: "2" });
  expect(result.snapshot.text_calls.at(-1)?.value).toBeNull();
});

test("a malformed helper answer keeps its single retry", async () => {
  vi.stubEnv("TEXT_MODEL_API_KEY", "test");
  const { fake, session } = open();
  const { textRequests } = models([{ operation: "TYPE_TEXT", target: "1" }], ["Thinking: Ada", '{"text":"Ada"}']);
  await session.step();
  expect(textRequests).toHaveLength(2);
  expect(fake.browser.act).toHaveBeenCalledWith(expect.objectContaining({ id: "e1" }), expect.anything(), "Ada");
});

test("two fields with the same label never share a cached value", async () => {
  vi.stubEnv("TEXT_MODEL_API_KEY", "test");
  const { fake, agent } = open();
  fake.browser.act.mockRejectedValueOnce(new StalePage("Page changed since this decision. Observe again."));
  const { textRequests } = models(
    [
      { operation: "TYPE_TEXT", target: "1" },
      { operation: "TYPE_TEXT", target: "2" },
    ],
    ['{"text":"Ada"}', '{"text":"Grace"}'],
  );
  await agent.command("tick");
  await agent.command("tick");
  expect(textRequests.map((request) => sentField(request)?.index)).toEqual(["1", "2"]);
  expect(fake.browser.act).toHaveBeenLastCalledWith(expect.objectContaining({ id: "e2" }), expect.anything(), "Grace");
});

test("a stale retry on the same field reuses its value without a second helper call", async () => {
  vi.stubEnv("TEXT_MODEL_API_KEY", "test");
  const { fake, agent } = open();
  fake.browser.act.mockRejectedValueOnce(new StalePage("Page changed since this decision. Observe again."));
  const { textRequests } = models(
    [
      { operation: "TYPE_TEXT", target: "1" },
      { operation: "TYPE_TEXT", target: "1" },
    ],
    ['{"text":"Ada"}'],
  );
  await agent.command("tick");
  await agent.command("tick");
  expect(textRequests).toHaveLength(1);
  expect(fake.browser.act).toHaveBeenLastCalledWith(expect.objectContaining({ id: "e1" }), expect.anything(), "Ada");
});

test("without a text key, run hands off missing_text instead of failing", async () => {
  vi.stubEnv("TEXT_MODEL_API_KEY", "");
  const { fake, session } = open();
  const { textRequests } = models([{ operation: "TYPE_TEXT", target: "1" }]);
  const last = await session.run(5);
  expect(textRequests).toHaveLength(0);
  expect(fake.browser.act).not.toHaveBeenCalled();
  expect(last.handoff).toMatchObject({ reason: "missing_text", field: "Name", target: "1" });
});
