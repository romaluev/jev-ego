import { Refused, StalePage } from "./browser.js";
import { rankDirections } from "./directions.js";
import { certainty, stalled, withheld } from "./loop.js";
import { actionSpace, choose, offer } from "./model.js";
import { MAX_STEPS } from "./questions.js";
import { fieldContext, fieldText } from "./text.js";
import type {
  Action,
  AgentSnapshot,
  AgentState,
  AgentStatus,
  BrowserLike,
  CommandName,
  Decision,
  Direction,
  FieldContext,
  HandoffReason,
  HistoryEntry,
  HistorySource,
  Outcome,
  PageState,
  Probe,
  TextHelper,
} from "./types.js";
import { assertNever } from "./assert.js";

function sameContext(left: FieldContext, right: FieldContext): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function normalizeGoal(goals: string | string[]): string {
  const task = (typeof goals === "string" ? goals : goals.join("\n")).trim();
  if (!task) {
    throw new Error("Supply a task");
  }
  return task;
}

export class Agent {
  pendingText: [FieldContext, string, TextHelper] | null = null;
  readonly state: AgentState;
  private unobserved: Array<{ entry: HistoryEntry; page: PageState; before?: Probe }> = [];

  constructor(options: { browser: BrowserLike; page: PageState; goal: string | string[] }) {
    const goal = normalizeGoal(options.goal);
    this.state = {
      browser: options.browser,
      goal,
      page: options.page,
      decision: null,
      history: [],
      refusals: [],
      status: "ready",
      handoff: null,
      plan: [goal],
      plan_index: 0,
      decisions: [],
      text_calls: [],
      elapsed_ms: 0,
      started_at: null,
      record: false,
    };
  }

  snapshot(): AgentSnapshot {
    const { browser, ...rest } = this.state;
    return {
      ...rest,
      elements: actionSpace(this.state.page.actions)[0],
      protocol_calls: browser.protocolCalls ?? 0,
      space_id: browser.spaceId,
    };
  }

  private elapsed(): number {
    const started = this.state.started_at;
    return started === null ? 0 : Math.round(performance.now() - started);
  }

  private settle(status: Exclude<AgentStatus, "handoff">): void {
    this.state.status = status;
    this.state.handoff = null;
  }

  private handOff(reason: HandoffReason, decision: Decision | null): void {
    let directions: Direction[] = [];
    if (decision) {
      const [elements, targets, controls] = offer(this.state.page.actions, new Set(decision.withheld));
      directions = rankDirections(decision, targets, controls, elements);
    }
    this.state.status = "handoff";
    this.state.handoff = { ...reason, directions };
  }

  async command(name: CommandName, body: { fingerprint?: string; gate?: number } = {}): Promise<AgentSnapshot> {
    const state = this.state;
    switch (name) {
      case "tick":
        try {
          await this.predict();
          if (state.status !== "predicted") {
            return this.snapshot();
          }
          return await this.act({ fingerprint: state.page.fingerprint, gate: body.gate });
        } catch (error) {
          if (error instanceof StalePage) {
            state.decision = null;
            this.settle("ready");
            return await this.observe();
          }
          throw error;
        }
      case "predict":
        return await this.predict();
      case "act":
        return await this.act(body);
      default:
        return assertNever(name, "command");
    }
  }

  private async predict(): Promise<AgentSnapshot> {
    const state = this.state;
    if (isTerminal(state.status)) {
      throw new Error("This run has stopped. Start a fresh demo.");
    }
    this.ensureClock();
    if (this.unobserved.length > 0 || !(await state.browser.fresh(state.page))) {
      await this.observe();
    }
    state.decision = null;
    if (isTerminal(state.status)) {
      return this.snapshot();
    }
    const skip = withheld(state.page.fingerprint, state.history, state.refusals);
    const [, targets, controls] = offer(state.page.actions, skip);
    if (Object.keys(targets).length === 0 && Object.keys(controls).length === 0) {
      this.handOff({ reason: "exhausted" }, null);
      state.elapsed_ms = this.elapsed();
      return this.snapshot();
    }
    if (state.decisions.length >= MAX_STEPS * 2) {
      throw new Error("Reached the demo's model-call budget");
    }
    state.decision = await choose(state.page, state.goal, state.history, skip);
    state.decisions.push({
      ...state.decision,
      fingerprint: state.page.fingerprint,
      elapsed_ms: this.elapsed(),
    });
    this.settle("predicted");
    state.elapsed_ms = this.elapsed();
    return this.snapshot();
  }

  private async act(body: { fingerprint?: string; gate?: number }): Promise<AgentSnapshot> {
    const state = this.state;
    const decision = state.decision;
    const page = state.page;
    if (!decision || body.fingerprint !== page.fingerprint) {
      throw new Error("Observe and choose before acting");
    }
    state.decision = null;
    const gate = body.gate ?? 0;
    const sure = certainty(decision);
    if (gate > 0 && sure < gate) {
      this.handOff({ reason: "low_confidence", certainty: sure, gate }, decision);
      state.elapsed_ms = this.elapsed();
      return this.snapshot();
    }
    const selected = decision.choice;
    if (selected === "DONE" || selected === "BLOCKED") {
      if (!(await state.browser.fresh(page))) {
        this.settle("ready");
        throw new StalePage("Page changed since the decision. Choose again.");
      }
      this.settle(selected === "DONE" ? "done" : "blocked");
      state.plan_index = selected === "DONE" ? 1 : 0;
      state.elapsed_ms = this.elapsed();
      return this.snapshot();
    }
    const action = page.actions.find((item) => item.id === selected);
    if (!action) {
      throw new Error("Chosen action is no longer on the page");
    }
    if (state.history.length >= MAX_STEPS) {
      this.settle("blocked");
      throw new Error(`Stopped at the ${MAX_STEPS}-action demo budget`);
    }
    let text: string | null = null;
    let helper: TextHelper | null = null;
    if (action.kind === "fill") {
      if (!(await state.browser.fresh(page))) {
        throw new StalePage("Page changed before text generation. Choose again.");
      }
      const context = fieldContext(state.goal, action, page, state.history);
      if (this.pendingText && sameContext(this.pendingText[0], context)) {
        [, text, helper] = this.pendingText;
      } else {
        const [value, used] = process.env.TEXT_MODEL_API_KEY ? await fieldText(context) : [null, null];
        if (used) {
          state.text_calls.push({ ...used, field: action.label, value });
        }
        if (value === null || !used) {
          this.handOff({ reason: "missing_text", field: action.label, target: decision.target }, decision);
          state.elapsed_ms = this.elapsed();
          return this.snapshot();
        }
        [text, helper] = [value, used];
        this.pendingText = [context, value, used];
      }
    }
    return await this.execute(action, {
      source: "jev",
      text,
      helper,
      decision,
    });
  }

  ensureClock(): void {
    if (this.state.started_at === null) {
      this.state.started_at = performance.now();
    }
  }

  setGoal(goal: string): void {
    this.state.goal = normalizeGoal(goal);
    this.state.plan = [this.state.goal];
  }

  async execute(
    action: Action,
    options: {
      source: HistorySource;
      text?: string | null;
      helper?: TextHelper | null;
      decision: Decision;
    },
  ): Promise<AgentSnapshot> {
    const state = this.state;
    const page = state.page;
    this.ensureClock();
    if (state.history.length >= MAX_STEPS) {
      this.settle("blocked");
      throw new Error(`Stopped at the ${MAX_STEPS}-action demo budget`);
    }
    state.decision = null;
    const text = options.text ?? null;
    const helper = options.helper ?? null;
    const decision = options.decision;
    let before: Probe | undefined;
    try {
      ({ before } = await state.browser.act(action, page, text));
    } catch (error) {
      if (error instanceof Refused) {
        state.refusals.push({ fingerprint: page.fingerprint, choice: action.id, reason: error.message });
      }
      throw error;
    }
    this.pendingText = null;
    state.elapsed_ms = this.elapsed();
    const entry: HistoryEntry = {
      step: state.history.length + 1,
      action: action.label,
      kind: action.kind,
      choice: decision.choice,
      probability: decision.probabilities[decision.choice],
      confidence: decision.confidence,
      latency_ms: decision.latency_ms,
      text,
      text_helper: helper?.model ?? null,
      text_latency_ms: helper?.latency_ms ?? 0,
      operation: decision.operation,
      target: decision.target,
      page_changed: null,
      outcome: null,
      fingerprint: page.fingerprint,
      url: page.url,
      usage: decision.usage,
      executed_ms: this.elapsed(),
      elapsed_ms: state.elapsed_ms,
      source: options.source,
    };
    state.history.push(entry);
    this.unobserved.push({ entry, page, before });
    return await this.observe();
  }

  async observe(): Promise<AgentSnapshot> {
    const state = this.state;
    const previous = state.page.fingerprint;
    const page = await state.browser.observe();
    state.page = page;
    state.elapsed_ms = this.elapsed();
    const pending = this.unobserved.splice(0);
    for (const { entry, page: from, before } of pending) {
      entry.page_changed = page.fingerprint !== from.fingerprint;
      entry.outcome = outcome(before, page.probe);
      page.added = addedRows(from, page);
      entry.url = page.url;
      entry.elapsed_ms = state.elapsed_ms;
    }
    if (pending.length > 0) {
      this.settle(stalled(state.history) ? "blocked" : "ready");
    } else if (!isTerminal(state.status) && page.fingerprint !== previous) {
      this.settle("ready");
    }
    return this.snapshot();
  }

  async *run(gate = 0): AsyncGenerator<AgentSnapshot> {
    while (!isTerminal(this.state.status)) {
      yield await this.command("tick", { gate });
      if (this.state.status === "handoff") {
        return;
      }
    }
  }

  async close(keepOpen = false): Promise<void> {
    await this.state.browser.close(keepOpen);
  }
}

export function outcome(before: Probe | undefined, after: Probe | undefined): Outcome | null {
  if (!before || !after) {
    return null;
  }
  if (before.doc !== after.doc || before.url !== after.url) {
    return "navigated";
  }
  return before.changes !== after.changes || before.scroll !== after.scroll ? "changed" : "unchanged";
}

export function addedRows(previous: PageState, current: PageState): string[] {
  if (previous.probe?.doc !== current.probe?.doc) {
    return [];
  }
  const seen = new Set(previous.actions.map((action) => action.node));
  const [elements, , , nodes] = actionSpace(current.actions);
  return elements.filter((_, index) => !seen.has(nodes[index])).map((element) => element.index);
}

export function isTerminal(status: AgentStatus): boolean {
  return status === "done" || status === "blocked";
}
