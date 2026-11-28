import { assertNever } from "./assert.js";
import type { AgentSnapshot, Direction, ElementRow, Handoff } from "./types.js";

function opsFlags(operations: string[]): string {
  return operations
    .map((operation) => {
      if (operation === "CLICK") {
        return "C";
      }
      if (operation === "TYPE_TEXT") {
        return "T";
      }
      if (operation === "SELECT") {
        return "S";
      }
      return operation.slice(0, 1);
    })
    .join("/");
}

const CHECKED: Record<string, string> = { true: "checked", false: "unchecked", mixed: "mixed" };

function valueSuffix(element: ElementRow): string {
  if (element.checked !== undefined) {
    return ` · ${CHECKED[String(element.checked)] ?? element.checked}`;
  }
  if (element.value === undefined || element.value === "") {
    return element.operations.includes("TYPE_TEXT") ? " · empty" : "";
  }
  return ` · ${element.value}`;
}

export function formatTable(snapshot: AgentSnapshot, options: { full?: boolean } = {}): string {
  const page = snapshot.page;
  const height = page.scroll.height ?? "?";
  const omitted = page.omitted_actions ?? 0;
  const lines = [
    `${page.url}  ${page.title}`,
    `scroll ${page.scroll.y}/${height}  omitted ${omitted}  status ${snapshot.status}  actions ${snapshot.history.length}`,
    "",
  ];
  const added = new Set(page.added ?? []);
  for (const element of snapshot.elements) {
    const role = (element.role ?? "").padEnd(10);
    const mark = added.has(element.index) ? "*" : "";
    lines.push(
      `${mark}[${element.index}] ${role} ${element.label}${valueSuffix(element)}  ops=${opsFlags(element.operations)}`,
    );
    if (element.options && element.options.length > 0) {
      for (const option of element.options.slice(0, 8)) {
        lines.push(`    ${option.index}  ${option.label}`);
      }
      if (element.options.length > 8) {
        lines.push(`    … ${element.options.length - 8} more options`);
      }
    }
  }
  const last = snapshot.history.at(-1);
  if (last) {
    lines.push("");
    lines.push(
      `last ${last.source} ${last.operation}${last.target ? ` ${last.target}` : ""}  outcome=${last.outcome}  changed=${last.page_changed}  ${last.url}`,
    );
  }
  if (snapshot.handoff) {
    lines.push("", formatHandoff(snapshot.handoff));
  }
  if (options.full && page.text) {
    lines.push("");
    lines.push(page.text.slice(0, 6000));
  }
  return lines.join("\n");
}

export function formatDirections(
  directions: Direction[],
  options: { confidence?: number; title?: string } = {},
): string {
  const conf =
    options.confidence === undefined ? directions[0]?.operation_confidence : options.confidence;
  const header = `${options.title ?? "suggest"}  op_conf=${conf === undefined ? "?" : conf.toFixed(2)}  (${directions.length} shown)`;
  const rows = directions.map((direction) => {
    const target = direction.target ? ` ${direction.target}` : "";
    return `  ${direction.joint.toFixed(2)}  ${direction.operation}${target}  ${direction.label}`;
  });
  return [header, "", ...rows].join("\n");
}

function handoffReason(handoff: Handoff): string {
  switch (handoff.reason) {
    case "low_confidence":
      return `low_confidence  certainty ${handoff.certainty.toFixed(2)} is below the gate ${handoff.gate.toFixed(2)}; nothing executed. Act yourself, or step again.`;
    case "missing_text":
      return `missing_text  TYPE_TEXT ${handoff.target ?? "?"} (${handoff.field}) has no text to type; nothing typed. Run: jev-ego act TYPE_TEXT ${handoff.target ?? "N"} "..."`;
    case "exhausted":
      return "exhausted  every action on this page state was already tried or refused; nothing executed. Act yourself, or goto.";
    default:
      return assertNever(handoff, "handoff reason");
  }
}

export function formatHandoff(handoff: Handoff): string {
  const lines = [`handoff ${handoffReason(handoff)}`];
  if (handoff.directions.length > 0) {
    lines.push("", formatDirections(handoff.directions, { title: "directions" }));
  }
  return lines.join("\n");
}
