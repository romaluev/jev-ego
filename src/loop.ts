import type { Decision, HistoryEntry, Refusal } from "./types.js";

export const WAITS_PER_STATE = 2;

export const DAEMON_GATE = 0.7;

export function parseGate(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  const gate = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  if (!Number.isFinite(gate) || gate < 0 || gate > 1) {
    throw new Error(`Gate must be a probability from 0 to 1, not ${JSON.stringify(value)}`);
  }
  return gate;
}

export function withheld(fingerprint: string, history: readonly HistoryEntry[], refusals: readonly Refusal[]): Set<string> {
  const ids = new Set<string>();
  const waits = new Map<string, number>();
  for (const entry of history) {
    if (entry.fingerprint !== fingerprint) {
      continue;
    }
    if (entry.kind !== "wait") {
      ids.add(entry.choice);
      continue;
    }
    const count = (waits.get(entry.choice) ?? 0) + 1;
    waits.set(entry.choice, count);
    if (count >= WAITS_PER_STATE) {
      ids.add(entry.choice);
    }
  }
  for (const refusal of refusals) {
    if (refusal.fingerprint === fingerprint) {
      ids.add(refusal.choice);
    }
  }
  return ids;
}

export function stalled(history: readonly HistoryEntry[]): boolean {
  const recent = history.slice(-3);
  return recent.length === 3 && recent.every((entry) => entry.page_changed === false && entry.kind !== "wait");
}

export function certainty(decision: Decision): number {
  const operation = decision.operation_probabilities?.[decision.operation] ?? 0;
  const target = decision.target === null ? 1 : (decision.target_probabilities?.[decision.target] ?? 0);
  return Math.min(operation, target);
}
