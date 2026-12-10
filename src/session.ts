import { Agent, isTerminal } from "./agent.js";
import { EgoBrowser } from "./browser.js";
import { rankDirections } from "./directions.js";
import { offer, resolveAction } from "./model.js";
import type { AgentSnapshot, BrowserLike, Decision, Direction } from "./types.js";

export class BusyError extends Error {
  readonly status = 409;
  constructor() {
    super("A browser step is already running");
    this.name = "BusyError";
  }
}

export interface SuggestResult {
  snapshot: AgentSnapshot;
  directions: Direction[];
  decision: Decision | null;
}

export interface StepResult {
  snapshot: AgentSnapshot;
  decision: Decision | null;
}

export class Session {
  busy = false;

  constructor(
    readonly browser: BrowserLike,
    readonly agent: Agent,
    readonly gate = 0,
  ) {}

  static async open(options: { url: string; goal: string; profileId: string; gate?: number }): Promise<Session> {
    const browser = await EgoBrowser.open(options.url, options.profileId);
    const page = await browser.observe();
    const agent = new Agent({ browser, page, goal: options.goal });
    return new Session(browser, agent, options.gate);
  }

  async withLock<T>(fn: () => Promise<T>): Promise<T> {
    if (this.busy) {
      throw new BusyError();
    }
    this.busy = true;
    try {
      return await fn();
    } finally {
      this.busy = false;
    }
  }

  observe(): AgentSnapshot {
    return this.agent.snapshot();
  }

  async refresh(): Promise<AgentSnapshot> {
    return await this.withLock(async () => {
      if (this.agent.state.history.some((entry) => entry.page_changed === null)) {
        return await this.agent.observe();
      }
      const fresh = await this.browser.fresh(this.agent.state.page).catch(() => false);
      return fresh ? this.agent.snapshot() : await this.agent.observe();
    });
  }

  async actManual(operation: string, target?: string, text?: string): Promise<AgentSnapshot> {
    return await this.withLock(async () => {
      const action = resolveAction(this.agent.state.page.actions, operation, target);
      if (action.kind === "fill") {
        if (!text || !text.trim()) {
          throw new Error("TYPE_TEXT requires text");
        }
      }
      this.agent.ensureClock();
      const decision: Decision = {
        choice: action.id,
        operation,
        target: target ?? null,
        confidence: 1,
        probabilities: { [action.id]: 1 },
        latency_ms: 0,
        usage: {},
      };
      return await this.agent.execute(action, {
        source: "agent",
        text: text ?? null,
        decision,
      });
    });
  }

  async suggest(goal?: string, topK = 8): Promise<SuggestResult> {
    return await this.withLock(async () => {
      if (goal) {
        this.agent.setGoal(goal);
      }
      const snapshot = await this.agent.command("predict");
      const decision = this.agent.state.decision;
      if (!decision) {
        return { snapshot, decision, directions: [] };
      }
      const [elements, targets, controls] = offer(this.agent.state.page.actions, new Set(decision.withheld));
      return {
        snapshot,
        decision,
        directions: rankDirections(decision, targets, controls, elements, topK),
      };
    });
  }

  async step(goal?: string, gate = this.gate): Promise<StepResult> {
    return await this.withLock(async () => {
      if (goal) {
        this.agent.setGoal(goal);
      }
      const snapshot = await this.agent.command("predict");
      const decision = this.agent.state.decision;
      if (this.agent.state.status !== "predicted") {
        return { snapshot, decision };
      }
      const next = await this.agent.command("act", { fingerprint: this.agent.state.page.fingerprint, gate });
      return { snapshot: next, decision };
    });
  }

  async run(maxSteps: number, goal?: string, gate = this.gate): Promise<AgentSnapshot> {
    return await this.withLock(async () => {
      if (goal) {
        this.agent.setGoal(goal);
      }
      let last = this.agent.snapshot();
      let ticks = 0;
      while (!isTerminal(this.agent.state.status) && ticks < maxSteps) {
        last = await this.agent.command("tick", { gate });
        ticks += 1;
        if (this.agent.state.status === "handoff") {
          break;
        }
      }
      return last;
    });
  }

  async goto(url: string): Promise<AgentSnapshot> {
    return await this.withLock(async () => {
      if (!this.browser.goto) {
        throw new Error("This browser cannot navigate");
      }
      await this.browser.goto(url);
      return await this.agent.observe();
    });
  }

  async stop(keepOpen = false): Promise<void> {
    await this.agent.close(keepOpen);
  }
}
