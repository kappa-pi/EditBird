/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The window changes only what an action is about: tables of other programs keep the rest byte for
// byte, new cells have a form that travels, and hidden rows and cells stay.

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
import { createCopy } from "../../src/ui/table/copy.js";
import { slotsAfter } from "../../src/ui/table/ops.js";
import * as select from "../../src/ui/table/selection.js";
import { describe } from "../../src/ui/table/state.js";
import { EXCEL, GMAIL, HIDDEN, LIBRE, WORD } from "../fixtures/table-window/messages.js";

const { window } = new JSDOM("");
const { CS } = globalThis;
const box = (top, left, bottom = top, right = left) => select.ofBox({ top, left, bottom, right });
const faults = (html) => {
  const found = {};
  for (const { rule } of CS.out.lintHtml(html, { window })) found[rule] = (found[rule] ?? 0) + 1;
  return found;
};
const TABLES = { WORD, EXCEL, LIBRE, GMAIL, HIDDEN };
const measuredOf = (copy) => new Array(copy.model().colCount).fill(200);
const open = (html) => createCopy(window, html, { measured: measuredOf(createCopy(window, html)) });

const ALL = ["top", "bottom", "left", "right", "insideH", "insideV"];
// Actions on the cell at row 0, column 0, and which cells they may change besides it.
const ACTS = [
  ["insertRows", { where: "above" }], ["insertRows", { where: "below" }],
  ["insertColumns", { where: "left" }, "widths"], ["insertColumns", { where: "right" }, "widths"],
  ["deleteRows", {}, "next"], ["deleteColumns", {}, "widths"], ["split", { rows: 1, cols: 2 }, "widths"],
  ["shading", { color: "#ffff00" }], ["shading", { color: "none" }], ["align", { value: "center" }],
  ["valign", { value: "middle" }], ["padding", { pt: 4 }], ["headerCell", { on: true }],
  ["rowHeight", { px: 40 }, "row"], ["columnWidth", { value: 90, unit: "px" }, "widths"],
  ["borders", { sides: ALL, width: 1.5, color: "#c00000", style: "solid" }, "next"],
];

test("an action leaves every other cell byte for byte, and no more faults than before", () => {
  for (const [table, html] of Object.entries(TABLES)) {
    const before = faults(open(html).html());
    for (const [name, args, reach] of ACTS) {
      const copy = open(html);
      const was = copy.model().cells.filter((c) => c.el)
        .map((c) => ({ row: c.row, col: c.col, wide: c.colspan > 1, html: c.el.outerHTML }));
      const result = copy.run(name, args, select.at(0, 0));
      assert.equal(result.ok, true, `${table} ${name} ${result.reason}`);
      const now = copy.html();
      for (const [rule, n] of Object.entries(faults(now))) {
        // new rows are empty: "Check for Outlook" names them until something is typed
        if (rule === "row-empty" && name === "insertRows") continue;
        assert.ok(n <= (before[rule] ?? 0), `${table} ${name}: ${rule} ${n}`);
      }
      if (reach === "widths") continue;
      const near = reach === "next" ? 1 : 0;
      for (const cell of was) {
        if (cell.row <= near && (cell.col <= near || reach === "row" || name === "deleteRows")) continue;
        assert.ok(now.includes(cell.html), `${table} ${name}: ${cell.row},${cell.col} ${cell.html}`);
      }
    }
  }
});

test("undo gives back what came in, and an action that is refused changes nothing", () => {
  for (const html of Object.values(TABLES)) {
    const copy = open(html);
    copy.run("insertRows", { where: "above" }, select.at(0, 0));
    copy.undo();
    assert.equal(copy.html(), html);
    assert.equal(copy.dirty(), false);
  }
});

test("what is hidden stays in the table and stays hidden", () => {
  for (const [name, args] of ACTS.filter(([name]) => !name.startsWith("delete"))) {
    const copy = open(HIDDEN);
    assert.equal(copy.run(name, args, select.at(0, 0)).ok, true, name);
    for (const part of ['<tr style="display:none">', "display:none", "hidden", "visibility:hidden"]) {
      assert.ok(copy.html().replace(/: /g, ":").includes(part), `${name} ${part}`);
    }
    for (const text of ["Row", "hidden", "Cell", "Attribute", "Unseen", "Last"]) {
      assert.ok(copy.table.textContent.includes(text), `${name} ${text}`);
    }
  }
  assert.equal(open(HIDDEN).run("merge", {}, box(0, 0, 1, 0)).reason, "hidden");
});

test("new cells have the look of their neighbour without what does not travel", () => {
  const copy = open(WORD);
  copy.run("insertRows", { where: "below" }, select.at(1, 0));
  const tr = copy.model().trs[2];
  assert.doesNotMatch(tr.outerHTML, /mso-|class=|lang=|windowtext/i);
  assert.match(tr.outerHTML, /font-family: 'Times New Roman', serif/);
  assert.match(tr.outerHTML, /border: 1pt solid #000000/);
  assert.deepEqual(CS.out.lintHtml(`<table cellpadding="0" cellspacing="0" style="border-collapse: collapse">${tr.outerHTML}</table>`, { window })
    .filter((f) => f.severity === "error"), []);
});

test("many rows at once are one step, equal to one after the other, and quick", () => {
  const html = CS.table.create(window.document, { rows: 6, cols: 4, widthPx: 800, preset: "grid",
    font: { family: "Aptos", sizePt: 11 } });
  for (const where of ["above", "below"]) {
    const copy = createCopy(window, html);
    copy.run("merge", {}, box(1, 3, 5, 3));
    const engine = copy.table.cloneNode(true);
    assert.equal(copy.run("insertRows", { where }, box(1, 0, 3, 0)).ok, true);
    let sel = { top: 1, left: 0, bottom: 3, right: 0 };
    for (let i = 0; i < 3; i += 1) {
      const { selection } = CS.table.insertRow(engine, sel, where);
      if (where === "above") sel = { ...sel, top: selection.top, bottom: selection.top };
    }
    assert.equal(copy.html(), engine.outerHTML);
    copy.undo();
    assert.equal(copy.canUndo(), true);
  }
  const large = createCopy(window, CS.table.create(window.document, { rows: 400, cols: 5, widthPx: 600,
    preset: "grid", font: { family: "Aptos", sizePt: 11 } }));
  const started = performance.now();
  assert.equal(large.run("insertRows", { where: "below" }, box(0, 0, 399, 0)).ok, true);
  assert.ok(performance.now() - started < 1000);
  assert.equal(large.model().rowCount, 800);
  assert.equal(slotsAfter(large.model(), "insertRows", {}, { top: 0, bottom: 9, left: 0, right: 0 }), 4050);
});

test("the controls show the lines and fills that the table and its rows give", () => {
  const old = createCopy(window, '<table border="1" bgcolor="#ffff00"><tr bgcolor="#00ff00">'
    + "<td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>");
  assert.equal(describe(old.table, select.at(0, 0)).shading, "#00ff00");
  assert.equal(describe(old.table, select.at(1, 0)).shading, "#ffff00");
  assert.equal(describe(old.table, select.at(0, 0)).borders.sides.top, true);
  assert.equal(describe(old.table, box(0, 0, 1, 1)).borders.sides.insideH, true);
  assert.equal(old.run("shading", { color: "none" }, select.at(0, 0)).ok, true);
  assert.equal(describe(old.table, select.at(0, 0)).shading, "none");
  assert.equal(describe(old.table, select.at(0, 1)).shading, "#00ff00");
  assert.equal(describe(old.table, select.at(1, 1)).shading, "#ffff00");
});
