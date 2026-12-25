/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The copy of the table window under random use: it stays a valid grid, what Apply would send
// passes the output rules, and undo back to the start gives the first HTML byte for byte.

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
import * as select from "../../src/ui/table/selection.js";
import { PALETTE } from "../../src/ui/table/values.js";
import { columnsPx, generator, randomTable } from "../fixtures/table-window/tables.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const M = CS.tableModel;

const TABLES = 200;
const ACTIONS = 30;

function move(rng, model, sel) {
  const slot = { row: rng.int(0, model.rowCount - 1), col: rng.int(0, model.colCount - 1) };
  switch (rng.int(0, 5)) {
    case 0: return select.click(model, sel, slot);
    case 1: return select.click(model, sel, slot, true);
    case 2: {
      const axis = rng.pick(["row", "col"]);
      return select.head(model, sel, axis, slot[axis], rng.chance(0.4));
    }
    case 3: return select.whole(model);
    case 4: return select.move(model, sel, rng.pick(["ArrowUp", "ArrowDown", "ArrowLeft",
      "ArrowRight", "Home", "End"]), { extend: rng.chance(0.5), ctrl: rng.chance(0.2) });
    default: return select.tab(model, sel, rng.chance(0.5)) ?? sel;
  }
}

const color = (rng) => rng.pick([...PALETTE.map(([value]) => value), "none"]);

const STRUCTURE = [
  (rng) => ["insertRows", { where: rng.pick(["above", "below"]) }],
  (rng) => ["insertColumns", { where: rng.pick(["left", "right"]) }],
  () => ["deleteRows"],
  () => ["deleteColumns"],
  () => ["merge"],
  (rng) => ["split", rng.chance(0.3) ? {} : { rows: rng.int(1, 3), cols: rng.int(1, 3) }],
  (rng) => ["headerRow", { on: rng.chance(0.5) }],
  (rng) => ["headerCell", { on: rng.chance(0.5) }],
  () => ["distributeColumns"],
  (rng) => ["distributeRows", { seen: Array.from({ length: 40 }, () => rng.int(20, 40)) }],
];
const FORMAT = [
  (rng) => ["shading", { color: color(rng) }],
  (rng) => ["borders", {
    sides: rng.pick([["top"], ["bottom", "left"], ["insideH"], ["insideV"],
      ["top", "bottom", "left", "right"], ["top", "bottom", "left", "right", "insideH", "insideV"]]),
    width: rng.pick([0.5, 1.5, 6]), color: "#c00000",
    style: rng.pick(["solid", "dashed", "dotted", "double", "none"]),
  }],
  (rng) => ["padding", { pt: rng.pick([0, 3, 7.5]) }],
  (rng) => ["align", { value: rng.pick(["left", "center", "right", "justify", null]) }],
  (rng) => ["valign", { value: rng.pick(["top", "middle", "bottom", null]) }],
  (rng) => ["columnWidth", rng.chance(0.7) ? { value: rng.int(20, 200), unit: "px" }
    : { value: rng.int(5, 30), unit: "%" }],
  (rng) => ["tableWidth", rng.chance(0.7) ? { value: rng.int(200, 700), unit: "px" }
    : { value: rng.int(30, 100), unit: "%" }],
  (rng) => ["rowHeight", { px: rng.pick([null, 24, 60]) }],
  (rng) => ["position", { where: rng.pick(["left", "center", "right"]) }],
  (rng) => ["style", { name: rng.pick(CS.table.style.names()) }],
  (rng) => ["preset", { name: rng.pick(CS.table.presets()) }],
  (rng) => ["switch", { flag: rng.pick(["header", "total", "firstColumn", "bandRows"]),
    on: rng.chance(0.5) }],
  () => ["applyAgain"],
  () => ["clearStyle"],
];

function assertValid(copy, what) {
  if (copy.deleted) {
    assert.equal(copy.html(), "", what);
    return;
  }
  assert.deepEqual(M.validate(M.read(copy.table)), [], what);
  assert.equal(CS.table.normalize(copy.table.cloneNode(true)).ok, true, what);
  const errors = CS.out.lintHtml(copy.html(), { window }).filter((f) => f.severity === "error");
  assert.deepEqual(errors, [], what);
}

test(`${TABLES} tables, ${ACTIONS} actions each: valid, clean, and undone byte for byte`, () => {
  const done = new Map();
  let steps = 0;
  let spans = 0;
  for (let n = 0; n < TABLES; n += 1) {
    const rng = generator(1000 + n);
    const first = randomTable(window, rng);
    spans += /(col|row)span=/.test(first) ? 1 : 0;
    const measured = columnsPx(window, first);
    const copy = createCopy(window, first, { measured });
    const parsed = copy.table.outerHTML;
    let sel = select.at(0, 0);
    for (let k = 0; k < ACTIONS; k += 1) {
      const what = `table ${n}, action ${k}`;
      sel = move(rng, copy.model(), sel);
      assert.ok(select.rectOf(copy.model(), sel), what);
      const roll = rng.int(0, 99);
      if (roll < 8) sel = copy.undo() ?? sel;
      else if (roll < 12) sel = copy.redo() ?? sel;
      else if (roll >= 30) {
        const [name, args] = rng.pick(roll < 65 ? STRUCTURE : FORMAT)(rng);
        const before = copy.html();
        const result = copy.run(name, args, sel);
        if (result.ok) done.set(name, (done.get(name) ?? 0) + 1);
        else assert.equal(copy.html(), before, `${what}: ${name} refused but changed the copy`);
        assert.notEqual(result.reason, "failed", `${what}: ${name}`);
        sel = result.selection;
      } else if (roll === 29 && rng.chance(0.3)) copy.run("deleteTable", {}, sel);
      // The selection is inside the grid as it is now.
      assert.deepEqual(sel, select.keep(copy.model(), sel), what);
      assertValid(copy, what);
    }
    while (copy.canUndo()) {
      copy.undo();
      steps += 1;
    }
    assert.equal(copy.html(), first, `table ${n}: not the first HTML after undo`);
    assert.equal(copy.table.outerHTML, parsed, `table ${n}`);
    assert.equal(copy.dirty(), false);
  }
  // Every action took part.
  for (const list of [STRUCTURE, FORMAT]) {
    for (const make of list) {
      const [name] = make(generator(1));
      assert.ok(done.get(name) > 0, `${name} never succeeded`);
    }
  }
  assert.ok(spans > TABLES / 3, `tables with spans: ${spans}`);
  console.log(`# tables with spans ${spans}/${TABLES}, actions that changed or kept the copy `
    + `${[...done.values()].reduce((a, b) => a + b, 0)}, undo steps taken back ${steps}`);
});

test("undo and redo hold at least 50 steps", () => {
  const first = randomTable(window, generator(7));
  const copy = createCopy(window, first, {});
  const sel = select.at(0, 0);
  const texts = [copy.html()];
  for (let i = 0; i < 60; i += 1) {
    assert.equal(copy.run("insertRows", { where: "below" }, sel).ok, true);
    texts.push(copy.html());
  }
  for (let i = 59; i >= 0; i -= 1) {
    assert.ok(copy.undo());
    assert.equal(copy.html(), texts[i]);
  }
  assert.equal(copy.undo(), null);
  for (let i = 1; i <= 60; i += 1) {
    assert.ok(copy.redo());
    assert.equal(copy.html(), texts[i]);
  }
  assert.equal(copy.redo(), null);
});
