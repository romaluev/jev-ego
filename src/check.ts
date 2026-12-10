import { formatTable } from "./format.js";
import { Session } from "./session.js";
import type { AgentSnapshot, ElementRow } from "./types.js";

class Check {
  constructor(
    readonly session: Session,
    readonly url: string,
  ) {}

  rows(): ElementRow[] {
    return this.session.observe().elements;
  }

  offered(label: string, operation: string): ElementRow {
    const row = this.rows().find((item) => item.label === label && item.operations.includes(operation));
    need(row, `"${label}" is not offered for ${operation}`);
    return row;
  }

  absent(label: string): void {
    need(!this.rows().some((item) => item.label === label), `"${label}" is offered`);
  }

  async act(operation: string, target?: string, text?: string): Promise<AgentSnapshot> {
    try {
      return await this.session.actManual(operation, target, text);
    } finally {
      need(
        await this.page(`/\\{\\s*\\[native code\\]\\s*\\}\\s*$/.test(Function.prototype.toString.call(window.setTimeout))`),
        "window.setTimeout is still wrapped after the act",
      );
    }
  }

  async page<T = unknown>(expression: string): Promise<T> {
    const browser = this.session.browser;
    need(browser.evaluate, "browser cannot evaluate");
    return (await browser.evaluate(
      `(() => { const el = (id) => document.getElementById(id); return (${expression}); })()`,
    )) as T;
  }

  async refresh(): Promise<void> {
    await this.session.agent.observe();
  }
}

function need(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function click(check: Check, label: string): Promise<AgentSnapshot> {
  return await check.act("CLICK", check.offered(label, "CLICK").index);
}

async function type(check: Check, label: string, text: string): Promise<AgentSnapshot> {
  return await check.act("TYPE_TEXT", check.offered(label, "TYPE_TEXT").index, text);
}

const CASES: Array<[string, (check: Check) => Promise<void>]> = [
  [
    "clickable div with a listener and cursor:pointer is offered and CLICK works",
    async (check) => {
      need(
        await check.page(`getComputedStyle(el('c1')).cursor === 'pointer' && !el('c1').hasAttribute('role') && !el('c1').hasAttribute('onclick')`),
        "fixture: c1 is not a bare pointer div",
      );
      await click(check, "Open drawer");
      need(await check.page(`state.c1 === 1`), "the div's listener did not run once");
    },
  ],
  [
    "icon-only buttons are named from svg title, title, child aria-label, child alt",
    async (check) => {
      need(
        await check.page(`['c2a','c2b','c2c','c2d'].every((id) => el(id).innerText.trim() === '')`),
        "fixture: an icon button has visible text",
      );
      for (const label of ["Close panel", "Settings", "Print page", "Share link"]) {
        need(check.offered(label, "CLICK").role === "button", `"${label}" is not a button`);
      }
      check.absent("button");
    },
  ],
  [
    "visually hidden radio inside a label is offered under the label text and CLICK checks it",
    async (check) => {
      need(
        await check.page(`el('c3m').getBoundingClientRect().width === 0 && getComputedStyle(el('c3m')).opacity === '0'`),
        "fixture: radio is not hidden",
      );
      need(check.offered("Medium", "CLICK").role === "radio", "Medium is not a radio");
      await click(check, "Medium");
      need(await check.page(`el('c3m').checked && !el('c3l').checked`), "Medium is not checked");
    },
  ],
  [
    "opacity-0 checkbox under a styled sibling label is offered and CLICK toggles it",
    async (check) => {
      need(
        await check.page(`(() => { const r = el('c4').getBoundingClientRect(); return getComputedStyle(el('c4')).opacity === '0' && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el('c4').labels[0]; })()`),
        "fixture: checkbox is not under its label",
      );
      need(check.offered("Email alerts", "CLICK").role === "checkbox", "Email alerts is not a checkbox");
      await click(check, "Email alerts");
      need(await check.page(`el('c4').checked`), "checkbox did not toggle");
    },
  ],
  [
    "date input takes an ISO value with a change event",
    async (check) => {
      await type(check, "Check-in", "2026-12-24");
      need(await check.page(`el('c5').value === '2026-12-24' && state.c5 === '2026-12-24'`), "date value or change event missing");
    },
  ],
  [
    "time input takes an ISO value with a change event",
    async (check) => {
      await type(check, "Arrival time", "14:30");
      need(await check.page(`el('c6').value === '14:30' && state.c6 === '14:30'`), "time value or change event missing");
    },
  ],
  [
    "bare contenteditable is offered for TYPE_TEXT and text lands",
    async (check) => {
      need(await check.page(`el('c7').getAttribute('contenteditable') === ''`), "fixture: contenteditable is not bare");
      await type(check, "Notes", "Hello notes");
      need(await check.page(`el('c7').innerText.trim() === 'Hello notes'`), "text did not land");
    },
  ],
  [
    "working input with aria-disabled=true is offered and fillable",
    async (check) => {
      await type(check, "Promo code", "SPRING");
      need(await check.page(`el('c8').value === 'SPRING'`), "text did not land");
    },
  ],
  [
    "natively disabled button is not offered",
    async (check) => {
      need(await check.page(`el('c9').disabled`), "fixture: button is not disabled");
      check.absent("Submit order");
      check.offered("Save draft", "CLICK");
    },
  ],
  [
    "button fully covered by an overlay is not offered; a refused click names the cover",
    async (check) => {
      need(
        await check.page(`(() => { const r = el('c10').getBoundingClientRect(); return !el('c10').contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })()`),
        "fixture: button is not covered",
      );
      check.absent("Delete account");
      const keep = check.offered("Keep account", "CLICK");
      await check.page(`(() => { const r = el('c10b').getBoundingClientRect(); const o = document.createElement('div'); o.id = 'c10cover'; o.textContent = 'Cookie notice'; Object.assign(o.style, { position: 'fixed', left: r.x - 4 + 'px', top: r.y - 4 + 'px', width: r.width + 8 + 'px', height: r.height + 8 + 'px', background: 'white' }); document.body.append(o); return true; })()`);
      try {
        const refused = await check.act("CLICK", keep.index).then(
          () => null,
          (error: unknown) => String(error),
        );
        need(refused, "click on a covered button was not refused");
        need(refused.includes("Cookie notice"), `refusal does not name the cover: ${refused}`);
        need(await check.page(`state.c10b === 0`), "covered button received the click");
      } finally {
        await check.page(`el('c10cover').remove()`);
      }
    },
  ],
  [
    "button whose centre is covered by a small badge is offered and CLICK works",
    async (check) => {
      need(
        await check.page(`(() => { const r = el('c11').getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === document.querySelector('.badge'); })()`),
        "fixture: badge does not cover the centre",
      );
      await click(check, "Notifications");
      need(await check.page(`state.c11 === 1`), "click did not reach the button");
    },
  ],
  [
    "unlabelled select with 40 options gets a short name",
    async (check) => {
      const row = check.rows().find((item) => item.options?.some((option) => option.label.endsWith("→ Region 7")));
      need(row, "select is not offered");
      need(row.label.length <= 40 && !row.label.includes("Region 2"), `select is named "${row.label.slice(0, 80)}…"`);
    },
  ],
  [
    "checkbox rows show their checked state, not the value attribute",
    async (check) => {
      const lines = formatTable(check.session.observe()).split("\n");
      const on = lines.find((line) => line.includes("Newsletter"));
      const off = lines.find((line) => line.includes("Weekly digest"));
      need(on && off, "checkbox rows missing");
      need(/\bchecked\b/.test(on) && !on.includes("unchecked") && !on.includes("· on"), `checked row reads: ${on}`);
      need(off.includes("unchecked") && !off.includes("· on"), `unchecked row reads: ${off}`);
    },
  ],
  [
    "a button inserted 150 ms after a click is in that act's table",
    async (check) => {
      const result = await click(check, "Load more");
      await new Promise((resolve) => setTimeout(resolve, 300));
      need(await check.page(`!!el('c14new')`), "fixture: button was never inserted");
      need(result.elements.some((item) => item.label === "Loaded item"), "the act's table lacks the new button");
      need(result.history.at(-1)?.outcome === "changed", `outcome is ${result.history.at(-1)?.outcome}`);
      need(/^\*\[\d+\] button +Loaded item/m.test(formatTable(result)), "the new button is not marked with *");
      need(!/^\*\[\d+\] button +Load more/m.test(formatTable(result)), "an old button is marked with *");
    },
  ],
  [
    "same-value class rewrites every frame and 16 ms do not delay an unrelated act past 300 ms",
    async (check) => {
      const first = await check.page<number>(`state.spins`);
      await new Promise((resolve) => setTimeout(resolve, 100));
      need((await check.page<number>(`state.spins`)) >= first + 3, "fixture: class rewrite loop is not running");
      const started = performance.now();
      await click(check, "Ping");
      const elapsed = Math.round(performance.now() - started);
      need(await check.page(`state.c15 === 1`), "click did not reach the button");
      need(elapsed < 300, `act took ${elapsed} ms`);
      need(check.session.observe().history.at(-1)?.outcome === "unchanged", "outcome is not unchanged");
    },
  ],
  [
    "visible button inside an aria-hidden container is offered and clicks",
    async (check) => {
      need(await check.page(`!!el('c16').closest('[aria-hidden="true"]')`), "fixture: no aria-hidden container");
      await click(check, "Dismiss tip");
      need(await check.page(`state.c16 === 1`), "click did not reach the button");
    },
  ],
  [
    "a link to a second fixture page navigates and the act returns that page's table",
    async (check) => {
      const result = await click(check, "Open the hotel fixture");
      need(
        (await check.page(`location.pathname + location.search`)) === "/fixture.html?scenario=travel",
        "page did not navigate",
      );
      need(result.page.url.endsWith("/fixture.html?scenario=travel"), `act returned ${result.page.url}`);
      need(result.elements.some((item) => item.label === "Destination"), "act did not return the hotel table");
      need(result.history.at(-1)?.outcome === "navigated", `outcome is ${result.history.at(-1)?.outcome}`);
      need(!formatTable(result).includes("*["), "rows on a new document are marked with *");
    },
  ],
  [
    "a button that ignores untrusted events reacts to CLICK",
    async (check) => {
      await check.session.goto(check.url);
      await click(check, "Confirm trusted");
      need(await check.page(`state.c18untrusted === 0`), "the button received an untrusted click");
      need(await check.page(`state.c18 === 1`), "the button did not receive one trusted click");
    },
  ],
  [
    "a link to a page that arrives late and parses slowly returns that page's whole table",
    async (check) => {
      const result = await click(check, "Open the late page");
      need(result.page.url.endsWith("/late.html"), `act returned ${result.page.url}`);
      for (const label of ["Arrived early", "Arrived late", "Ready handler"]) {
        need(result.elements.some((item) => item.label === label), `the act's table lacks "${label}"`);
      }
      need(result.history.at(-1)?.outcome === "navigated", `outcome is ${result.history.at(-1)?.outcome}`);
    },
  ],
  [
    "a click whose navigation starts 20 ms later clicks once and returns the new page's table",
    async (check) => {
      await check.session.goto(check.url);
      await check.page(`(sessionStorage.removeItem('c20'), true)`);
      const result = await click(check, "Leave after a beat");
      need(result.page.url.endsWith("/fixture.html?scenario=travel"), `act returned ${result.page.url}`);
      need(result.elements.some((item) => item.label === "Destination"), "act did not return the hotel table");
      need(result.history.at(-1)?.outcome === "navigated", `outcome is ${result.history.at(-1)?.outcome}`);
      need((await check.page(`sessionStorage.c20`)) === "1", "the button was not clicked exactly once");
    },
  ],
  [
    "WAIT returns soon after content a click scheduled 1.2 s later appears",
    async (check) => {
      await check.session.goto(check.url);
      await click(check, "Load slowly");
      const started = performance.now();
      const result = await check.act("WAIT");
      const elapsed = Math.round(performance.now() - started);
      need(result.elements.some((item) => item.label === "Slow item"), "the WAIT's table lacks the new button");
      need(elapsed < 2000, `WAIT took ${elapsed} ms`);
      need(result.history.at(-1)?.outcome === "changed", `outcome is ${result.history.at(-1)?.outcome}`);
    },
  ],
  [
    "WAIT on a page that does not change returns at its 3 s cap",
    async (check) => {
      const started = performance.now();
      const result = await check.act("WAIT");
      const elapsed = Math.round(performance.now() - started);
      need(elapsed >= 2900 && elapsed < 4000, `WAIT took ${elapsed} ms`);
      need(result.history.at(-1)?.outcome === "unchanged", `outcome is ${result.history.at(-1)?.outcome}`);
    },
  ],
];

export async function runCheck(url: string, profileId: string): Promise<boolean> {
  const session = await Session.open({ url, goal: "Coverage check: no model calls.", profileId });
  const check = new Check(session, url);
  let passed = 0;
  try {
    for (const [index, [name, run]] of CASES.entries()) {
      const started = performance.now();
      let failure: string | null = null;
      try {
        await check.refresh();
        await run(check);
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
      }
      const ms = Math.round(performance.now() - started);
      passed += failure ? 0 : 1;
      console.log(`${failure ? "FAIL" : "PASS"}  ${String(index + 1).padStart(2)} ${name}  (${ms} ms)${failure ? `\n      ${failure}` : ""}`);
    }
  } finally {
    console.log(`TOTAL ${passed}/${CASES.length} passed  protocol_calls=${session.browser.protocolCalls ?? 0}`);
  }
  if (passed !== CASES.length) {
    console.log(`spaceId=${session.browser.spaceId} left open for inspection`);
    return false;
  }
  await session.stop();
  return true;
}
