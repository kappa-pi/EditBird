/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The window's own copy of the table, with its undo and redo steps. Needs a window for its
// DOMParser and engine/ (CS.tableModel, CS.table); it touches no page.
// The HTML is parsed into an inert document: nothing in it runs or loads. What goes back to the
// message is the HTML of the step, so a copy that was not changed is byte for byte what came in.

import { perform } from "./ops.js";
import * as select from "./selection.js";
import { LIMITS, fits } from "./values.js";

function parse(window, html) {
  const doc = new window.DOMParser().parseFromString(html, "text/html");
  return doc.body.firstElementChild?.localName === "table" ? doc.body.firstElementChild : null;
}

// Why a table cannot be opened ("no-table", "too-large"), or null.
export function refusal(window, html) {
  if (typeof html !== "string" || html.length > LIMITS.chars) return "too-large";
  const table = parse(window, html);
  if (!table) return "no-table";
  const { rowCount, colCount } = globalThis.CS.tableModel.read(table);
  if (rowCount === 0 || colCount === 0) return "no-table";
  return fits(rowCount, colCount) ? null : "too-large";
}

// Two tables of the same shape have the same cells at the same places.
export const shapeOf = (table) => {
  const model = globalThis.CS.tableModel.read(table);
  return [model.rowCount, model.colCount,
    ...model.cells.map((c) => `${c.row},${c.col},${c.rowspan},${c.colspan}`)].join(" ");
};

// Undo goes back this many steps; on very large tables at least SURE_STEPS of them, more as long
// as their HTML stays below MOST_CHARS.
export const MOST_STEPS = 100;
export const SURE_STEPS = 50;
const MOST_CHARS = 60000000;

// ctx: { measured }, the widths of the columns the compose side saw on screen.
export function createCopy(window, html, ctx = {}) {
  const measured = Array.isArray(ctx.measured) && ctx.measured.length > 0
    && ctx.measured.every((n) => Number.isFinite(n) && n > 0) ? ctx.measured : null;
  // measured: the widths at this step, for actions on a table that does not say them.
  const first = { html, deleted: false, action: null, before: null, after: null, measured };
  let steps = [first];
  let index = 0;
  let oldest = 0; // the first step whose HTML is kept
  let table = parse(window, html);
  if (!table) throw new TypeError("createCopy(): no table");
  // The step the message has: what Apply sent last, or what was read.
  let applied = first;
  let appliedHtml = html;
  const context = () => ({
    measured: steps[index].measured,
    tableWidthPx: steps[index].measured?.reduce((a, n) => a + n, 0) ?? null,
  });

  const model = () => globalThis.CS.tableModel.read(table);
  const goTo = (n) => {
    index = n;
    table = parse(window, steps[n].html);
  };

  // Older steps lose their HTML; what they did is kept for replayOn().
  function forget() {
    let chars = 0;
    let from = index;
    while (from >= oldest) {
      chars += steps[from].html.length;
      const back = index - from;
      if (back > MOST_STEPS || (back > SURE_STEPS && chars > MOST_CHARS)) break;
      from -= 1;
    }
    for (; oldest <= from; oldest += 1) steps[oldest].html = null;
  }

  // sel: the selection of the window. Answers { ok, reason, selection }, the selection to show;
  // a sort adds the report of the engine, or the key of its refusal.
  function run(name, args, sel) {
    const kept = select.keep(model(), sel);
    if (steps[index].deleted) return { ok: false, reason: "deleted", selection: kept };
    const box = select.rectOf(model(), kept);
    const cells = kept.cells && select.chosenIn(model(), kept).map((c) => ({
      top: c.row, left: c.col, bottom: c.row + c.rowspan - 1, right: c.col + c.colspan - 1 }));
    const next = table.cloneNode(true);
    let result;
    try {
      result = perform(next, name, args, box, context(), cells);
    } catch (error) {
      console.error(error);
      result = { ok: false, reason: "failed" };
    }
    if (!result.ok) {
      return { ok: false, reason: result.reason, selection: kept,
        ...(result.key ? { key: result.key } : {}) };
    }
    const report = result.report ? { report: result.report } : {};
    const nextModel = globalThis.CS.tableModel.read(next);
    const after = result.selection ? select.ofBox(result.selection) : select.keep(nextModel, kept);
    const text = globalThis.CS.sanitize.markup(next);
    // What could not be opened again is not made.
    if (!fits(nextModel.rowCount, nextModel.colCount) || text.length > LIMITS.chars) {
      return { ok: false, reason: "too-large", selection: kept };
    }
    // An action that changes nothing is no step.
    if (!result.deleted && text === globalThis.CS.sanitize.markup(table)) {
      return { ok: true, reason: null, selection: after, ...report };
    }
    steps = [...steps.slice(0, index + 1),
      { html: text, deleted: result.deleted, action: { name, args, box, cells: kept.cells }, before: kept, after,
        measured: result.measured ?? null }];
    index += 1;
    table = next;
    forget();
    return { ok: true, reason: null, selection: after, ...report };
  }

  function undo() {
    if (index <= oldest) return null;
    const sel = steps[index].before;
    goTo(index - 1);
    return select.keep(model(), sel);
  }

  function redo() {
    if (index === steps.length - 1) return null;
    goTo(index + 1);
    return select.keep(model(), steps[index].after);
  }

  // The actions since the state the message has; null when the writer undid past it.
  function pending() {
    const from = steps.indexOf(applied);
    return from < 0 || from > index ? null : steps.slice(from + 1, index + 1).map((s) => s.action);
  }

  const holdsSort = () => Boolean(pending()?.some((action) => action.name === "sort"));

  // The same actions on the table as it is in the message now: a new copy, or null when the
  // shape changed or an action is refused there. Text edited in the message stays. A sort goes by
  // the texts: with others the rows would stand elsewhere, and what was done after it would meet
  // rows the writer did not choose. So changes with a sort are not applied again.
  function replayOn(newHtml, newContext) {
    const actions = pending();
    if (!actions || holdsSort() || refusal(window, newHtml)) return null;
    if (shapeOf(parse(window, appliedHtml)) !== shapeOf(parse(window, newHtml))) return null;
    const other = createCopy(window, newHtml, newContext);
    for (const { name, args, box, cells } of actions) {
      if (!other.run(name, args, { ...select.ofBox(box), ...(cells ? { cells } : {}) }).ok) return null;
    }
    return other;
  }

  return {
    get table() { return table; },
    get deleted() { return steps[index].deleted; },
    model,
    run,
    undo,
    redo,
    replayOn,
    // Whether a sort is among the changes the message does not have.
    holdsSort,
    measured: () => steps[index].measured,
    canUndo: () => index > oldest,
    canRedo: () => index < steps.length - 1,
    // What Apply sends: the whole table, or nothing when the table was deleted.
    html: () => (steps[index].deleted ? "" : steps[index].html),
    dirty: () => (steps[index].deleted ? "" : steps[index].html)
      !== (applied.deleted ? "" : appliedHtml),
    // The message has this step now: the current one, or the one whose place at() gave earlier.
    at: () => steps[index],
    get applied() { return applied; },
    markApplied(step = steps[index]) {
      applied = step;
      appliedHtml = step.html ?? appliedHtml;
    },
  };
}
