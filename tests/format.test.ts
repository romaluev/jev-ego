import { expect, test } from "vitest";

import { formatTable } from "../src/format.js";
import { createTestAgent } from "./helpers.js";

function table(mutate: (agent: ReturnType<typeof createTestAgent>) => void): string[] {
  const agent = createTestAgent();
  mutate(agent);
  return formatTable(agent.snapshot()).split("\n");
}

test("rows added by the last act are marked with *", () => {
  const lines = table((agent) => {
    agent.state.page.added = ["2"];
  });
  expect(lines.find((line) => line.includes("Go"))).toMatch(/^\*\[2\] button/);
  expect(lines.find((line) => line.includes("textbox"))).toMatch(/^\[1\] textbox/);
});

test("checkbox rows show checked state instead of the value attribute", () => {
  const lines = table((agent) => {
    agent.state.page.actions.unshift(
      { id: "c1", kind: "click", label: "Newsletter", role: "checkbox", checked: "true", value: "", node: 30 },
      { id: "c2", kind: "click", label: "Weekly digest", role: "checkbox", checked: "false", value: "", node: 31 },
    );
  });
  expect(lines.find((line) => line.includes("Newsletter"))).toContain("Newsletter · checked");
  expect(lines.find((line) => line.includes("Weekly digest"))).toContain("Weekly digest · unchecked");
});

test("the last line prints the action outcome", () => {
  const lines = table((agent) => {
    agent.state.history.push({
      step: 1,
      action: "Go",
      kind: "click",
      choice: "e3",
      probability: 1,
      confidence: 1,
      latency_ms: 0,
      text: null,
      text_helper: null,
      text_latency_ms: 0,
      operation: "CLICK",
      target: "2",
      page_changed: true,
      outcome: "navigated",
      fingerprint: agent.state.page.fingerprint,
      url: "https://example.test/next",
      usage: {},
      executed_ms: 1,
      elapsed_ms: 2,
      source: "agent",
    });
  });
  expect(lines.at(-1)).toContain("last agent CLICK 2  outcome=navigated");
});
