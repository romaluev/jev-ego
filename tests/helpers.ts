import { vi } from "vitest";

import { Agent } from "../src/agent.js";
import { fingerprint } from "../src/browser.js";
import * as http from "../src/http.js";
import type { Action, BrowserLike, Decision, PageState } from "../src/types.js";

export function page(): PageState {
  const state: PageState = {
    url: "https://example.test/",
    title: "Search",
    text: "Search",
    scroll: { y: 0 },
    actions: [
      { id: "e1", kind: "fill", label: "Search", role: "textbox", value: "", node: 10 },
      { id: "e2", kind: "click", label: "Open Search", role: "textbox", value: "", node: 10 },
      { id: "e3", kind: "click", label: "Go", role: "button", value: "", node: 20 },
      { id: "wait", kind: "wait", label: "Wait" },
    ],
    fingerprint: "",
  };
  state.fingerprint = fingerprint(state);
  return state;
}

export function choice(ids: string[], selected: string) {
  return {
    choice: selected,
    confidence: 1.0,
    probabilities: Object.fromEntries(ids.map((id) => [id, Number(id === selected)])),
  };
}

export function decision(action = "e1"): Decision {
  return {
    choice: action,
    operation: "TYPE_TEXT",
    target: "1",
    confidence: 1.0,
    probabilities: { [action]: 1.0 },
    latency_ms: 10,
    usage: {},
  };
}

export function createTestAgent(): Agent {
  const current = page();
  const browser: BrowserLike = {
    fresh: vi.fn().mockResolvedValue(true),
    observe: vi.fn().mockResolvedValue(current),
    act: vi.fn().mockResolvedValue({ executed: "e1" }),
    close: vi.fn().mockResolvedValue(undefined),
  };
  const agent = new Agent({ browser, page: current, goal: "Find a book" });
  agent.state.decision = decision();
  agent.state.status = "predicted";
  agent.state.started_at = performance.now();
  return agent;
}

export function spread(ids: string[], selected: string, p = 1) {
  const rest = ids.length > 1 ? (1 - p) / (ids.length - 1) : 0;
  const top = ids.length > 1 ? p : 1;
  return {
    choice: selected,
    confidence: top,
    probabilities: Object.fromEntries(ids.map((id) => [id, id === selected ? top : rest])),
  };
}

export function site(pages: Record<string, Action[]>, moves: Record<string, string> = {}) {
  const states: Record<string, PageState> = {};
  for (const [name, actions] of Object.entries(pages)) {
    const state: PageState = { url: "https://site.test/", title: name, text: name, scroll: { y: 0 }, actions, fingerprint: "" };
    state.fingerprint = fingerprint(state);
    states[name] = state;
  }
  let current = Object.keys(pages)[0] ?? "";
  const browser = {
    fresh: vi.fn(async (page: PageState) => page.fingerprint === states[current]?.fingerprint),
    observe: vi.fn(async () => structuredClone(states[current]!)),
    act: vi.fn(async (action: Action) => {
      current = moves[`${current}:${action.id}`] ?? current;
      return { executed: action.id };
    }),
    close: vi.fn(async () => undefined),
  } satisfies BrowserLike;
  return { browser, states, at: () => current };
}

export interface Pick {
  operation: string;
  target?: string;
  p?: number;
  q?: number;
}

export interface Question {
  criteria: Record<string, unknown>;
}

export function models(picks: Pick[], texts: string[] = []) {
  const requests: Array<Record<string, Question>> = [];
  const textRequests: Array<{ messages: Array<{ content: string }> }> = [];
  vi.stubEnv("TYPESAFE_API_KEY", "test");
  vi.spyOn(http, "postJson").mockImplementation(async (url, _key, body) => {
    if (!url.endsWith("/systemone")) {
      textRequests.push(body as (typeof textRequests)[number]);
      return { choices: [{ message: { content: texts.shift() ?? "" } }] };
    }
    const questions = (body as { questions: Record<string, Question> }).questions;
    requests.push(questions);
    const pick = picks[requests.length - 1] ?? { operation: "BLOCKED" };
    const answers: Record<string, unknown> = {
      operation: spread(Object.keys(questions.operation?.criteria ?? {}), pick.operation, pick.p),
    };
    for (const [id, question] of Object.entries(questions)) {
      if (id === "operation") {
        continue;
      }
      const keys = Object.keys(question.criteria);
      const chosen = id === `${pick.operation.toLowerCase()}_target` && pick.target ? pick.target : keys[0]!;
      answers[id] = spread(keys, chosen, id === `${pick.operation.toLowerCase()}_target` ? pick.q : 1);
    }
    return { model: "test", answers };
  });
  return { requests, textRequests };
}

export function offered(questions: Record<string, Question> | undefined, id: string): string[] {
  return Object.keys(questions?.[id]?.criteria ?? {});
}
