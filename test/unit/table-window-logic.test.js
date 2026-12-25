/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// What the table window decides: lengths, selection, actions, new tables and saved models.

import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import "../../src/vendor/purify.min.js";
import "../../src/engine/css-text.js";
import "../../src/engine/sanitize.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/table-model.js";
import "../../src/engine/table.js";
import "../../src/engine/table-style.js";
import "../../src/engine/table-models.js";
import { MOST_STEPS, createCopy, refusal } from "../../src/ui/table/copy.js";
import { displayTable } from "../../src/ui/table/display.js";
import { readModels, removeModel, renameModel, saveModel, skippedModels } from "../../src/ui/table/models.js";
import { buildTable, fontOf, parseCount, pickerMove } from "../../src/ui/table/newtable.js";
import * as select from "../../src/ui/table/selection.js";
import { createSession } from "../../src/ui/table/session.js";
import { describe } from "../../src/ui/table/state.js";
import { parseLength, showPx, toPx } from "../../src/ui/table/values.js";
import { composeSide } from "../fixtures/table-window/compose.js";

const { window } = new JSDOM("");
const M = globalThis.CS.tableModel;
const out = (html) => globalThis.CS.out.lintHtml(html, { window })
  .filter((f) => f.severity === "error");

const grid = (rows, cols) => `<table cellpadding="0" cellspacing="0" style="border-collapse: collapse; width: ${cols * 100}px"><tbody>${
  Array.from({ length: rows }, (_, r) => `<tr>${Array.from({ length: cols },
    (__, c) => `<td style="width: 100px">r${r}c${c}</td>`).join("")}</tr>`).join("")
}</tbody></table>`;
const box = (top, left, bottom = top, right = left) => select.ofBox({ top, left, bottom, right });
const texts = (copy) => copy.model().trs.map((tr) => Array.from(tr.cells, (c) => c.textContent));

test("lengths are read with a point or a comma and come back as they were typed", () => {
  assert.deepEqual(parseLength("2,5", "cm"), { value: 2.5, unit: "cm" });
  assert.deepEqual(parseLength("12 στ.", "cm"), { value: 12, unit: "pt" });
  assert.deepEqual(parseLength("40%", "cm"), { value: 40, unit: "%" });
  assert.equal(parseLength("wide", "cm"), null);
  assert.equal(parseLength("-3", "cm"), null);
  for (const [value, unit] of [[2.5, "cm"], [0.5, "cm"], [3, "cm"], [12, "pt"], [52.5, "pt"]]) {
    assert.equal(showPx(Math.round(toPx(value, unit)), unit, ","), String(value).replace(".", ","));
  }
});

test("a selection widens to whole merged cells and moves past them", () => {
  const copy = createCopy(window, grid(3, 3));
  assert.equal(copy.run("merge", {}, box(0, 1, 1, 1)).ok, true);
  const model = copy.model();
  assert.deepEqual(select.rectOf(model, box(1, 0, 1, 1)), { top: 0, left: 0, bottom: 1, right: 1 });
  const right = select.move(model, select.at(1, 0), "ArrowRight");
  assert.deepEqual(select.rectOf(model, right), { top: 0, left: 1, bottom: 1, right: 1 });
  assert.equal(select.tab(model, select.at(2, 2)), null);
  assert.equal(select.tab(model, select.at(0, 0), true), null);
});

test("as many rows and columns are inserted as are selected, and they are selected", () => {
  const copy = createCopy(window, grid(3, 3));
  const rows = copy.run("insertRows", { where: "below" }, box(0, 0, 1, 0));
  assert.equal(copy.model().rowCount, 5);
  assert.deepEqual(select.rectOf(copy.model(), rows.selection),
    { top: 2, left: 0, bottom: 3, right: 2 });
  const cols = copy.run("insertColumns", { where: "left" }, box(0, 1, 0, 2));
  assert.equal(copy.model().colCount, 5);
  assert.deepEqual(select.rectOf(copy.model(), cols.selection),
    { top: 0, left: 1, bottom: 4, right: 2 });
  assert.equal(texts(copy)[0].join("|"), "r0c0|||r0c1|r0c2");
  assert.deepEqual(out(copy.html()), []);
});

test("split, unmerge, header row and distribute rows", () => {
  const copy = createCopy(window, grid(2, 2));
  assert.equal(copy.run("split", { rows: 1, cols: 3 }, select.at(0, 0)).ok, true);
  assert.equal(copy.model().colCount, 4);
  copy.undo();
  copy.run("merge", {}, box(0, 0, 0, 1));
  assert.equal(describe(copy.table, select.at(0, 0)).merged, true);
  assert.equal(copy.run("split", {}, select.at(0, 0)).ok, true);
  assert.equal(copy.model().cells.length, 4);
  copy.run("headerRow", { on: true }, select.at(0, 0));
  assert.equal(describe(copy.table, select.at(0, 0)).headerRow, true);
  assert.equal(describe(copy.table, box(0, 0, 1, 1)).headerRow, "mixed");
  assert.equal(copy.run("distributeRows", {}, select.at(0, 0)).reason, "no-height");
  assert.equal(copy.run("distributeRows", { seen: [20, 40] }, select.at(0, 0)).ok, true);
  assert.equal(describe(copy.table, box(0, 0, 1, 1)).rowHeight, 30);
});

test("what differs within the selection shows as mixed", () => {
  const copy = createCopy(window, grid(2, 2));
  copy.run("shading", { color: "#ff0000" }, select.at(0, 0));
  copy.run("align", { value: "right" }, select.at(0, 0));
  copy.run("borders", { sides: ["top"], width: 1.5, color: "#0000ff", style: "dotted" },
    select.at(0, 0));
  const one = describe(copy.table, select.at(0, 0));
  assert.equal(one.shading, "#ff0000");
  assert.equal(one.align, "right");
  assert.deepEqual([one.borders.sides.top, one.borders.sides.insideH], [true, null]);
  assert.deepEqual([one.borders.width, one.borders.style], [1.5, "dotted"]);
  const two = describe(copy.table, box(0, 0, 0, 1));
  assert.equal(two.shading, "mixed");
  assert.equal(two.align, "mixed");
  assert.equal(two.borders.sides.top, "mixed");
});

test("a table is not opened or made past what the engine holds", () => {
  assert.equal(refusal(window, grid(2, 64)), "too-large");
  assert.equal(refusal(window, "<p>no table</p>"), "no-table");
  const copy = createCopy(window, grid(1, 62));
  const before = copy.html();
  assert.equal(copy.run("insertColumns", { where: "right" }, box(0, 0, 0, 1)).reason, "too-large");
  assert.equal(copy.run("split", { rows: 1, cols: 3 }, select.at(0, 0)).reason, "too-large");
  assert.equal(copy.html(), before);
  assert.equal(copy.canUndo(), false);
});

const ctx = { lineWidthPx: 600, font: { family: "Cambria", sizePt: 12 } };
const spec = (more) => ({ rows: 2, cols: 3, width: { kind: "line" },
  start: { kind: "preset", name: "grid" }, ...more });
const widthOf = (built) => M.sizeOf(new window.DOMParser().parseFromString(built.table, "text/html")
  .body.firstElementChild, "width");

test("a new table has the font that was read, or a fallback, and the width asked for", () => {
  const line = buildTable(window, spec(), ctx);
  assert.match(line.table, /font-family: ?Cambria/);
  assert.match(line.table, /font-size: ?12pt/);
  assert.equal(line.html, `${line.table}<p><br></p>`);
  assert.deepEqual(widthOf(line), { v: 600, u: "px" });
  assert.match(buildTable(window, spec(), { lineWidthPx: 600 }).table, /Aptos/);
  assert.deepEqual(widthOf(buildTable(window, spec({ width: { kind: "fit" } }), ctx)),
    { v: 240, u: "px" });
  assert.deepEqual(widthOf(buildTable(window,
    spec({ width: { kind: "typed", value: 2.54, unit: "cm" } }), ctx)), { v: 96, u: "px" });
  assert.deepEqual(widthOf(buildTable(window,
    spec({ width: { kind: "typed", value: 50, unit: "%" } }), ctx)), { v: 50, u: "%" });
  const styled = buildTable(window, spec({ start: { kind: "style", name: "Accent 1" } }), ctx);
  assert.match(styled.table, /data-cs-table-style/);
  assert.deepEqual(out(styled.html), []);
  for (const [more, reason] of [[{ rows: 0 }, "rows"], [{ cols: 64 }, "cols"],
    [{ rows: 1000, cols: 6 }, "large"], [{ width: { kind: "typed", value: 0, unit: "cm" } }, "width"],
    [{ start: { kind: "style", name: "none such" } }, "start"],
    [{ start: { kind: "model", model: {} } }, "model"]]) {
    assert.deepEqual(buildTable(window, spec(more), ctx), { ok: false, reason });
  }
});

test("the grid picker and the typed numbers", () => {
  assert.deepEqual(pickerMove({ rows: 1, cols: 1 }, "ArrowUp"), { rows: 1, cols: 1 });
  assert.deepEqual(pickerMove({ rows: 500, cols: 40 }, "ArrowRight"), { rows: 8, cols: 10 });
  assert.equal(pickerMove({ rows: 1, cols: 1 }, "a"), null);
  assert.equal(parseCount("63", 63), 63);
  assert.equal(parseCount("64", 63), null);
  assert.equal(parseCount("2.5", 63), null);
});

test("saved tables: every change is made on what is stored at that moment", () => {
  const copy = createCopy(window, grid(2, 2));
  copy.run("style", { name: "Grid" }, select.at(0, 0));
  const names = (value) => readModels(value).map((m) => m.name);
  const one = saveModel(undefined, " Prices ", copy.table, { text: true });
  assert.equal(one.ok, true, one.reason);
  assert.deepEqual(names(one.value), ["Prices"]);
  assert.equal(saveModel(one.value, "", copy.table).reason, "name");
  const taken = saveModel(one.value, "Prices", copy.table);
  assert.deepEqual([taken.reason, taken.id], ["exists", one.id]);
  const again = saveModel(one.value, "Prices", copy.table, { replace: taken.id });
  assert.deepEqual([again.ok, names(again.value)], [true, ["Prices"]]);
  // the table was replaced meanwhile: another entry, so the question is asked again
  assert.equal(saveModel(again.value, "Prices", copy.table, { replace: taken.id }).reason, "exists");
  assert.equal(renameModel(again.value, taken.id, "Other").reason, "gone");
  const two = saveModel(again.value, "Offers", copy.table);
  assert.equal(renameModel(two.value, two.id, "Prices").reason, "exists");
  assert.deepEqual(names(renameModel(two.value, two.id, "Quotes").value), ["Prices", "Quotes"]);
  assert.deepEqual(names(removeModel(two.value, two.id).value), ["Prices"]);
  const built = buildTable(window, spec({ start: { kind: "model",
    model: readModels(two.value)[0].model } }), ctx);
  assert.equal(built.ok, true);
  assert.deepEqual(out(built.html), []);
});

test("a stored list that is damaged is read as far as it can be, and nothing in it is lost", () => {
  const strange = [{ name: "Broken", model: { kind: "other" } }, null, 7,
    { name: { toString: 5 }, model: {} }, { name: Object.create(null) }, { name: "Broken" }];
  assert.deepEqual(readModels(strange).map((m) => [m.name, m.fault]), [["Broken", "other"]]);
  assert.equal(skippedModels(strange), 5);
  for (const value of [undefined, null, 5, "x", {}]) assert.deepEqual(readModels(value), []);
  const saved = saveModel(strange, "Good", createCopy(window, grid(1, 1)).table);
  assert.equal(saved.ok, true, saved.reason);
  assert.deepEqual(saved.value.slice(0, strange.length), strange);
  const [broken] = readModels(strange);
  assert.deepEqual(removeModel(strange, broken.id).value.length, strange.length - 2);
});

test("undo holds a hundred steps, and what was applied before them can still be replayed", () => {
  const copy = createCopy(window, grid(2, 2));
  const colors = ["#ff0000", "#00ff00"];
  for (let i = 0; i < 130; i += 1) copy.run("shading", { color: colors[i % 2] }, select.at(0, 0));
  let steps = 0;
  while (copy.undo()) steps += 1;
  assert.equal(steps, MOST_STEPS);
  assert.equal(copy.canUndo(), false);
  while (copy.redo()) steps += 1;
  const other = copy.replayOn(grid(2, 2).replace("r0c1", "edited"), {});
  assert.match(other.html(), /edited/);
  assert.match(other.html(), /#00ff00/);
});

test("a table without widths keeps the measured ones through every step", () => {
  const bare = "<table><tr><td>a</td><td>b</td></tr></table>";
  const copy = createCopy(window, bare, { measured: [100, 200] });
  assert.equal(copy.run("insertColumns", { where: "right" }, select.at(0, 0)).ok, true);
  assert.equal(copy.measured().length, 3);
  assert.equal(copy.run("insertColumns", { where: "right" }, select.at(0, 0)).ok, true);
  assert.equal(copy.measured().length, 4);
  copy.undo();
  copy.undo();
  assert.deepEqual(copy.measured(), [100, 200]);
  for (const measured of ["12", [1, "2"], [NaN], [Infinity, 1], 5]) {
    assert.equal(createCopy(window, bare, { measured }).measured(), null);
  }
});

test("wrong values of the compose side and wrong units are not taken", () => {
  const font = { family: "Aptos", sizePt: 11 };
  for (const read of [null, { family: 5, sizePt: "12" }, { sizePt: Infinity, color: {} },
    { color: "red; x" }]) assert.deepEqual(fontOf(read), font);
  assert.equal(fontOf({ color: "red" }).color, "#ff0000");
  for (const lineWidthPx of [NaN, "abc", Infinity, -5]) {
    assert.deepEqual(widthOf(buildTable(window, spec(), { lineWidthPx, font })), { v: 600, u: "px" });
  }
  for (const [value, unit] of [[5, "mi"], [NaN, "cm"], [Infinity, "%"]]) {
    assert.deepEqual(buildTable(window, spec({ width: { kind: "typed", value, unit } }), ctx),
      { ok: false, reason: "width" });
  }
  const started = performance.now();
  assert.equal(parseLength(`${"1".repeat(50000)}x`), null);
  assert.ok(performance.now() - started < 50);
});

test("the shown copy marks what is hidden, and nothing in it folds, moves or covers the page", () => {
  const table = createCopy(window, '<table><tr style="display:none"><td>row</td><td>b</td></tr><tr>'
    + '<td style="visibility:hidden">cell</td><td><details><summary>more</summary>inside</details>'
    + '<marquee>runs</marquee><div style="height: 100vh; color: #ff0000">d</div></td></tr></table>').table;
  const shown = displayTable(window, table);
  assert.deepEqual(Array.from(shown.querySelectorAll(".tw-hidden"), (c) => c.textContent),
    ["row", "b", "cell"]);
  assert.match(shown.textContent, /more.*inside.*runs/);
  assert.equal(shown.querySelector("details, summary, marquee"), null);
  assert.doesNotMatch(shown.outerHTML, /100vh/);
  assert.match(shown.outerHTML, /#ff0000/);
});

test("an answer that does not come is said, and one that comes late still counts", async () => {
  const side = composeSide({ table: grid(2, 2) });
  let late = 0;
  const session = createSession(window, side.send, { waitMs: 30, onLate: () => { late += 1; } });
  await session.load();
  session.copy.run("shading", { color: "#ff0000" }, select.at(0, 0));
  let answer = null;
  side.wait = new Promise((resolve) => { answer = resolve; });
  assert.deepEqual(await session.apply(), { kind: "error", error: "no-answer" });
  assert.equal(session.dirty(), true);
  session.copy.run("shading", { color: "#00ff00" }, select.at(0, 1));
  answer();
  await new Promise((resolve) => setTimeout(resolve, 5));
  side.wait = null;
  assert.equal(late, 1);
  assert.equal(session.dirty(), true);
  assert.deepEqual(await session.apply(), { kind: "done", sent: true });
  assert.match(side.table, /#ff0000.*#00ff00/);
  assert.equal(session.dirty(), false);
});

test("changes stay when the message does not answer to reading again", async () => {
  const side = composeSide({ table: grid(2, 2) });
  const session = createSession(window, side.send);
  await session.load();
  session.copy.run("shading", { color: "#ff0000" }, select.at(0, 0));
  side.fail = "not-ready";
  assert.equal((await session.load()).kind, "error");
  assert.equal(session.dirty(), true);
});

test("the shown copy keeps the empty lines a pre starts with", () => {
  const table = createCopy(window, "<table><tr><td>a</td></tr></table>").table;
  const pre = table.ownerDocument.createElement("pre");
  pre.textContent = "\n\nsecond";
  table.querySelector("td").replaceChildren(pre);
  const shown = displayTable(window, table);
  assert.equal(shown.querySelector("pre").innerHTML, "<br><br>second");
  assert.equal(pre.textContent, "\n\nsecond");
});

test("a new table over an odd or an even line has columns of whole px that add up to it", () => {
  for (const line of [710, 711, 799]) {
    for (let cols = 1; cols <= 7; cols += 1) {
      const built = buildTable(window, { rows: 1, cols, width: { kind: "line" },
        start: { kind: "preset", name: "grid" } }, { lineWidthPx: line });
      const widths = [...built.table.matchAll(/<td[^>]* width="([^"]+)"/g)].map((m) => Number(m[1]));
      assert.equal(widths.length, cols);
      assert.ok(widths.every(Number.isInteger), `${line} / ${cols}: ${widths}`);
      assert.equal(widths.reduce((a, w) => a + w, 0), line, `${line} / ${cols}: ${widths}`);
    }
  }
});
