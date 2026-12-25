/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The sort of the table window, below the page: which rows move, what is kept, undo and redo,
// long tables and random tables with random sort forms.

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
import "../../src/engine/table-sort.js";
import "../../src/engine/table-models.js";
import { createCopy } from "../../src/ui/table/copy.js";
import { perform } from "../../src/ui/table/ops.js";
import * as select from "../../src/ui/table/selection.js";
import { columnNames, partOf, sentences } from "../../src/ui/table/sorting.js";
import { generator, parse } from "../fixtures/table-window/tables.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const M = CS.tableModel;

const tr = (cells, tag = "td", more = "") => `<tr${more}>${cells.map((c) => `<${tag}>${c}</${tag}>`)
  .join("")}</tr>`;
const table = (rows, more = "") => `<table${more}><tbody>${rows.map((r) => (Array.isArray(r)
  ? tr(r) : r)).join("")}</tbody></table>`;

// The texts of the cells, row by row.
const texts = (el) => M.read(el).trs.map((row) => Array.from(row.children, (c) => c.textContent));
const column = (copy, col = 0) => texts(copy.table).map((row) => row[col]);

const at = (row, col = 0) => select.at(row, col);
const rows = (from, to) => ({ anchor: { row: from, col: 0 }, focus: { row: to, col: 0 } });
const key = (col = 0, direction = "asc", type = "auto") => ({ column: col, direction, type });
const run = (copy, args = {}, sel = at(0)) => copy.run("sort",
  { by: [key()], header: true, numberFormat: "auto", language: "en", ...args }, sel);

test("Greek text under a header row written with td, undo and redo byte for byte", () => {
  const first = table([["Όνομα", "Πόλη"], ["Ζήνων", "a"], ["Άννα", "b"], ["βασίλης", "c"],
    ["Ανδρέας", "d"]]);
  const copy = createCopy(window, first);
  const up = run(copy, { language: "el" }, at(3, 1));
  assert.equal(up.ok, true);
  assert.deepEqual(column(copy), ["Όνομα", "Άννα", "Ανδρέας", "βασίλης", "Ζήνων"]
    .sort((a, b) => (a === "Όνομα" ? -1 : b === "Όνομα" ? 1 : new Intl.Collator("el").compare(a, b))));
  assert.deepEqual(column(copy, 1).slice(0, 1), ["Πόλη"]);
  // the first sorted row, whole
  assert.deepEqual(up.selection, { anchor: { row: 1, col: 0 }, focus: { row: 1, col: 1 } });
  assert.equal(up.report.moved > 0, true);
  const sorted = copy.html();
  assert.equal(copy.dirty(), true);
  copy.undo();
  assert.equal(copy.html(), first);
  copy.redo();
  assert.equal(copy.html(), sorted);
});

test("without a header the first row is sorted too; an order that is there is no step", () => {
  const copy = createCopy(window, table([["b"], ["c"], ["a"]]));
  assert.equal(run(copy, { header: false }).ok, true);
  assert.deepEqual(column(copy), ["a", "b", "c"]);
  const again = run(copy, { header: false });
  assert.equal(again.report.moved, 0);
  copy.undo();
  assert.equal(copy.canUndo(), false);
});

test("numbers in the Greek and the English form, and the language for what reads both ways", () => {
  const greek = createCopy(window, table([["Ποσό"], ["1.234,50 €"], ["99,90 €"], ["12.000,00 €"],
    ["-3,5"]]));
  const found = run(greek, { language: "el" });
  assert.deepEqual(column(greek).slice(1), ["-3,5", "99,90 €", "1.234,50 €", "12.000,00 €"]);
  assert.deepEqual([found.report.columns[0].format, found.report.columns[0].by], ["comma", "values"]);

  const english = createCopy(window, table([["Sum"], ["$1,234.50"], ["$99.90"], ["(3.5)"]]));
  run(english, { by: [key(0, "desc")] });
  assert.deepEqual(column(english).slice(1), ["$1,234.50", "$99.90", "(3.5)"]);

  const both = table([["n"], ["1.500"], ["2"]]);
  for (const [language, order, format] of [["el", ["2", "1.500"], "comma"],
    ["en", ["1.500", "2"], "point"]]) {
    const copy = createCopy(window, both);
    const result = run(copy, { language });
    assert.deepEqual(column(copy).slice(1), order, language);
    assert.deepEqual([result.report.columns[0].format, result.report.columns[0].by],
      [format, "language"]);
  }
  const chosen = createCopy(window, both);
  assert.equal(run(chosen, { numberFormat: "comma" }).report.columns[0].by, "option");
  assert.deepEqual(column(chosen).slice(1), ["2", "1.500"]);

  const mixed = table([["n"], ["1.234,5"], ["1,234.5"]]);
  const refused = createCopy(window, mixed);
  const result = run(refused);
  assert.deepEqual([result.ok, result.key], [false, "tableSortNumberFormat"]);
  assert.equal(refused.html(), mixed);
});

test("dates, unread cells and three keys", () => {
  const copy = createCopy(window, table([["When"], ["5/3/2026"], ["20 February 2026"],
    ["2 Μαρτίου 2026"], ["2025-12-31"], ["soon"], [""]]));
  const result = run(copy);
  assert.deepEqual(column(copy).slice(1),
    ["2025-12-31", "20 February 2026", "2 Μαρτίου 2026", "5/3/2026", "soon", ""]);
  assert.equal(result.report.columns[0].type, "date");
  assert.deepEqual(sentences(result.report, ["When"]).at(-1), ["tableSortUnread", 1]);

  const three = createCopy(window, table([["b", "2", "x"], ["a", "2", "y"], ["a", "1", "z"],
    ["a", "2", "w"]]));
  run(three, { header: false, by: [key(0), key(1, "desc"), key(2)] });
  assert.deepEqual(column(three, 2), ["w", "y", "z", "x"]);
});

test("a selection of rows sorts those rows only; one cell or one row sorts the body", () => {
  const first = table([["h"], ["e"], ["d"], ["c"], ["b"], ["a"]]);
  const copy = createCopy(window, first);
  const result = run(copy, {}, rows(2, 4));
  assert.deepEqual(column(copy), ["h", "e", "b", "c", "d", "a"]);
  assert.deepEqual(result.selection, at(2));
  assert.equal(result.report.rows, 3);
  // from the header row on: the header stays
  const top = createCopy(window, first);
  assert.deepEqual(run(top, {}, rows(0, 2)).selection, at(1));
  assert.deepEqual(column(top), ["h", "d", "e", "c", "b", "a"]);
  // without the header choice the first selected row moves
  const free = createCopy(window, first);
  run(free, { header: false }, rows(0, 2));
  assert.deepEqual(column(free), ["d", "e", "h", "c", "b", "a"]);
  // one row of several cells, one cell
  const wide = table([["b", "1"], ["a", "2"]]);
  for (const sel of [{ anchor: { row: 1, col: 0 }, focus: { row: 1, col: 1 } }, at(1, 1)]) {
    const one = createCopy(window, wide);
    run(one, { header: false }, sel);
    assert.deepEqual(column(one), ["a", "b"]);
  }
  // from the header row on, with a row of th cells between and a total row below
  const mixed = createCopy(window, table([["h"], ["c"], tr(["Group"], "th"), ["b"], ["a"], ["z"]]));
  assert.deepEqual(run(mixed, {}, rows(0, 4)).report.rows, 3);
  assert.deepEqual(column(mixed), ["h", "c", "Group", "a", "b", "z"]);
  // a column that the selected rows reach only with a merged cell is there as well
  const merged = table([["1", "2", "3"], ['b', "x"].concat("y"),
    `<tr><td>b</td><td colspan="2">2</td></tr>`, ["a", "1"], ["0", "0", "0"]]);
  for (const header of [true, false]) {
    const last = createCopy(window, merged);
    const found = run(last, { header, by: [key(2), key(0)] }, rows(2, 3));
    assert.equal(found.ok, true, found.reason);
    assert.deepEqual(column(last), ["1", "b", "b", "a", "0"]);
  }
  // a header cell that reaches into the selected rows ties them
  const tall = table(['<tr><td rowspan="2">h</td><td>i</td></tr>', "<tr><td>2</td></tr>",
    ["b", "1"], ["a", "0"]]);
  const refused = createCopy(window, tall);
  assert.equal(run(refused, {}, rows(0, 2)).key, "tableSortRowSpan");
  assert.equal(refused.html(), tall);
  const none = createCopy(window, merged);
  assert.equal(run(none, { by: [key(3)] }, rows(2, 3)).key, "tableSortNoColumn");
  // a column of the grid that the selected rows do not reach is there for them as well
  const ragged = createCopy(window, table([["b"], ["a"], ["c", "1"]]));
  assert.equal(run(ragged, { header: false, by: [key(1)] }, rows(0, 1)).ok, true);
  assert.equal(ragged.html(), table([["b"], ["a"], ["c", "1"]]));
});

test("a row of th cells inside the selection stays", () => {
  const copy = createCopy(window, table([["d"], ["c"], tr(["Group"], "th"), ["b"], ["a"]]));
  run(copy, {}, rows(1, 3));
  assert.deepEqual(column(copy), ["d", "c", "Group", "b", "a"]);
  run(copy, { header: true }, rows(0, 4));
  assert.deepEqual(column(copy), ["d", "c", "Group", "a", "b"]);
});

test("merged cells are refused and the table stays byte for byte", () => {
  const whole = table([["h", "h"], `<tr><td rowspan="2">b</td><td>1</td></tr>`, "<tr><td>2</td></tr>",
    ["a", "3"]]);
  // the merged cell comes from above the selected rows and lies beside the selected column
  const above = table([["h", "h"], `<tr><td rowspan="2">b</td><td>9</td></tr>`, "<tr><td>8</td></tr>",
    ["a", "7"]]);
  const below = table([["h", "h"], ["c", "1"], `<tr><td>b</td><td rowspan="2">2</td></tr>`,
    "<tr><td>a</td></tr>"]);
  for (const [html, sel] of [[whole, at(0)],
    [above, { anchor: { row: 2, col: 1 }, focus: { row: 3, col: 1 } }],
    [below, { anchor: { row: 1, col: 0 }, focus: { row: 2, col: 0 } }]]) {
    const copy = createCopy(window, html);
    const result = run(copy, {}, sel);
    assert.deepEqual([result.ok, result.key], [false, "tableSortRowSpan"], html);
    assert.equal(copy.html(), html);
    assert.equal(copy.canUndo(), false);
  }
  // merged across columns is no obstacle
  const across = createCopy(window, table([`<tr><td colspan="2">b</td></tr>`, ["a", "1"]]));
  assert.equal(run(across, { header: false }).ok, true);
  assert.deepEqual(column(across), ["a", "b"]);
});

test("how a column was read is said, for text and dates when the type was automatic", () => {
  const list = table([["w", "d", "n"], ["b", "1/2/2026", "1,5"], ["a", "3/2/2026", "2,5"]]);
  const all = [key(0), key(1), key(2)];
  const said = (by) => sentences(run(createCopy(window, list), { by }).report, ["w", "d", "n"]);
  const comma = ["tableWinSortComma", "n", { key: "tableWinSortByValues" }];
  assert.deepEqual(said(all),
    [["tableWinSortDone", 2], ["tableWinSortAsText", "w"], ["tableWinSortAsDate", "d"], comma]);
  assert.deepEqual(said([key(0, "asc", "text"), key(1, "asc", "date"), key(2, "asc", "number")]),
    [["tableWinSortDone", 2], comma]);
  // both number formats in a short column, one of them chosen: under 80 % are read, so it is text
  const both = run(createCopy(window, table([["n"], ["1,234.56"], ["1.234,56"], ["3"]])),
    { numberFormat: "comma" });
  assert.deepEqual(sentences(both.report, ["n"])[1], ["tableWinSortAsText", "n"]);
});

const FILL = (el) => M.read(el).trs.map((row) => Array.from(row.children,
  (c) => [c.localName, M.getStyle(c, "background-color") ?? M.getStyle(c, "background"),
    M.getStyle(c, "font-weight")]));

test("a table style is laid out again: the bands stay where they were, the total row too", () => {
  const plain = parse(window, table([["Item", "n"], ["e", "5"], ["d", "4"], ["c", "3"], ["b", "2"],
    ["a", "1"], ["Total", "15"]], ' style="width: 300px; border-collapse: collapse"'));
  assert.equal(CS.table.style.apply(plain, "Accent 1 banded").ok, true);
  const style = CS.table.style.read(plain);
  plain.setAttribute("data-cs-table-style", CS.table.style.toText({ ...style, total: true }));
  CS.table.style.applyAgain(plain);
  const first = plain.outerHTML;
  const bands = FILL(plain);
  assert.notDeepEqual(bands[1], bands[2]);
  for (const sel of [at(0), rows(2, 6)]) {
    const copy = createCopy(window, first);
    const result = run(copy, {}, sel);
    assert.equal(result.report.styled, true);
    assert.equal(column(copy).at(-1), "Total");
    assert.deepEqual(FILL(copy.table), bands);
    copy.undo();
    assert.equal(copy.html(), first);
  }
});

const look = (copy, text, css = "background-color") => {
  const el = Array.from(copy.table.querySelectorAll("td, th")).find((c) => c.textContent === text);
  return M.getStyle(el, css);
};
const styled = (name, list) => {
  const el = parse(window, table(list, ' style="width: 300px; border-collapse: collapse"'));
  assert.equal(CS.table.style.apply(el, name).ok, true);
  return createCopy(window, el.outerHTML);
};
const LIST = [["Name", "n"], ["d", "4"], ["c", "3"], ["b", "2"], ["a", "1"]];

test("a fill and a text colour of the writer go with the row in every table style", () => {
  for (const name of CS.table.style.names()) {
    const copy = styled(name, LIST);
    const bare = styled(name, LIST);
    // c is in the second row of the body, a in the fourth
    copy.run("shading", { color: "#ffff00" }, at(2, 0));
    copy.run("shading", { color: "#2f5597" }, at(3, 1));
    const inked = parse(window, copy.html());
    const cell = Array.from(inked.querySelectorAll("td")).find((c) => c.textContent === "2");
    // white is also the colour that some of the styles give their header row
    M.setStyle(cell, { color: "#ffffff" });
    const own = createCopy(window, inked.outerHTML);
    assert.equal(run(own).ok, true, name);
    run(bare);
    assert.deepEqual(column(own), column(bare), name);
    assert.notDeepEqual(column(own), column(copy), name);
    assert.equal(look(own, "c"), "#ffff00", name);
    assert.equal(look(own, "2"), "#2f5597", name);
    assert.equal(look(own, "2", "color"), "#ffffff", name);
    // every other cell looks as in the table without the writer's colours
    for (const text of ["Name", "n", "a", "1", "b", "3", "d", "4"]) {
      for (const css of ["background-color", "color", "font-weight"]) {
        assert.equal(look(own, text, css), look(bare, text, css), `${name} ${text} ${css}`);
      }
    }
    const sorted = own.html();
    own.undo();
    assert.equal(own.html(), inked.outerHTML, name);
    own.redo();
    assert.equal(own.html(), sorted, name);
  }
});

test("no colour in a banded row, a row fill and a colour inside the header stay the writer's", () => {
  // c goes from the first row of the body to the third: both have the band
  const copy = styled("Banded", [["Name", "n"], ["c", "3"], ["a", "1"], ["b", "2"], ["d", "4"]]);
  copy.run("shading", { color: "none" }, at(1, 1));
  run(copy);
  assert.deepEqual(column(copy), ["Name", "a", "b", "c", "d"]);
  assert.deepEqual([look(copy, "c"), look(copy, "3")], ["#f2f2f2", null]);

  const el = parse(window, styled("Accent 2", LIST).html());
  el.rows[1].setAttribute("bgcolor", "#ffff00");
  for (const c of el.rows[1].cells) CS.tableOps.paint(c, null);
  el.rows[0].cells[0].innerHTML = 'N<font color="#ffff00">am</font>e';
  const row = createCopy(window, el.outerHTML);
  run(row);
  assert.deepEqual([look(row, "d"), look(row, "4")], ["#ffff00", "#ffff00"]);
  assert.match(row.html(), /N<font color="#ffff00">am<\/font>e/);
});

test("a line and a bold of the writer go with the row in every table style", () => {
  const side = (copy, text, name) => {
    const el = Array.from(copy.table.querySelectorAll("td, th")).find((c) => c.textContent === text);
    return M.formatBorder(M.sidesOf(el)[name]);
  };
  // d, with the lines and the bold, goes from the first row of the body to the fourth
  const list = [["Name", "n"], ["d", "4"], ["a", "1"], ["b", "2"], ["c", "3"], ["zz", "9"]];
  for (const name of CS.table.style.names()) {
    const first = parse(window, styled(name, list).html());
    M.setStyle(first.rows[1].cells[1], { "font-weight": "bold" });
    const copy = createCopy(window, first.outerHTML);
    const bare = styled(name, list);
    const red = { width: 2, color: "#ff0000", style: "solid" };
    assert.equal(copy.run("borders", { ...red, sides: ["left", "right"] }, at(1, 1)).ok, true);
    run(copy);
    run(bare);
    assert.deepEqual(column(copy), ["Name", "a", "b", "c", "d", "zz"], name);
    assert.equal(look(copy, "4", "font-weight"), "bold", name);
    for (const where of ["left", "right"]) assert.equal(side(copy, "4", where), "2pt solid #ff0000", name);
    assert.equal(side(copy, "d", "right"), "2pt solid #ff0000", name);
    for (const text of ["4", "Name", "n", "a", "1", "b", "2", "c", "3", "zz", "9"]) {
      for (const where of ["top", "bottom", ...(text === "4" ? [] : ["left", "right"])]) {
        assert.equal(side(copy, text, where), side(bare, text, where), `${name} ${text} ${where}`);
      }
    }
  }
  // lines taken away stay away, between two rows on both sides of the line
  const open = styled("Grid", list);
  open.run("borders", { sides: ["top", "bottom", "left", "right"], width: 1, color: "#000000",
    style: "none" }, at(1, 1));
  run(open);
  for (const where of ["top", "bottom", "left", "right"]) assert.equal(side(open, "4", where), "none");
  assert.equal(side(open, "9", "top"), "none");
});

test("bands that a new or a deleted row put out of step are right after a sort", () => {
  const right = styled("Banded", LIST);
  const bands = FILL(right.table);
  const more = styled("Banded", [...LIST.slice(0, 3), ...LIST.slice(4), ["bb", "0"]]);
  more.run("deleteRows", {}, at(2));
  more.run("insertRows", { where: "below" }, at(1));
  run(more, { by: [key(0, "desc")] });
  assert.deepEqual(FILL(more.table), bands);
});

test("the header row of a table style stays, whatever the form says", () => {
  const plain = parse(window, table([["m"], ["z"], ['<font color="#ff0000">a</font>'], ["b"]],
    ' style="width: 300px; border-collapse: collapse"'));
  CS.table.style.apply(plain, "Accent 1");
  for (const sel of [at(1), rows(0, 2)]) {
    const copy = createCopy(window, plain.outerHTML);
    const result = run(copy, { header: false }, sel);
    assert.equal(result.selection.anchor.row, 1);
    assert.deepEqual(column(copy).slice(0, 2), ["m", "a"]);
    assert.match(copy.html(), /<font color="#ff0000">a<\/font>/);
    assert.equal(copy.table.querySelectorAll("th").length, 1);
  }
  // a style without one leaves the choice
  CS.table.style.apply(plain, "Grid");
  const free = createCopy(window, plain.outerHTML);
  run(free, { header: false });
  assert.deepEqual(column(free), ["a", "b", "m", "z"]);
});

test("a language of the system that is none does not stop the sort", () => {
  for (const language of ["C", "el_GR", "x-default", "*", "", null, 5, undefined]) {
    const copy = createCopy(window, table([["n"], ["2"], ["1.500"]]));
    const result = run(copy, { language });
    assert.equal(result.ok, true, String(language));
    assert.deepEqual(column(copy), ["n", "1.500", "2"], String(language));
  }
});

test("hidden rows are sorted with the others and stay hidden", () => {
  const copy = createCopy(window, table([["c"], tr(["a"], "td", ' style="display: none"'), ["b"]]));
  run(copy, { header: false });
  assert.deepEqual(column(copy), ["a", "b", "c"]);
  assert.match(copy.html(), /<tr style="display: none"><td>a<\/td>/);
});

test("columns are named by the header row, else numbered", () => {
  const model = M.read(parse(window, table([["Name", "", "<p>Unit</p><p>price</p>", "n", "n"],
    ["a", "b", "c", "d", "e"]])));
  const numbered = (n) => `Column ${n}`;
  assert.deepEqual(columnNames(model, true, numbered),
    ["Name", "Column 2", "Unit price", "n (Column 4)", "n (Column 5)"]);
  assert.deepEqual(columnNames(model, false, numbered),
    [1, 2, 3, 4, 5].map(numbered));
  const head = M.read(parse(window, table([tr([`${"x".repeat(60)}`], "th"), ["a"]])));
  assert.equal(columnNames(head, false, numbered)[0], `${"x".repeat(39)}\u2026`);
});

test("changes that hold a sort are not applied to an edited table", () => {
  const first = table([["h"], ["a"], ["b"], ["c"]]);
  const edited = table([["h"], ["z"], ["b"], ["c"]]);
  const desc = { by: [key(0, "desc")] };
  // The row of c would be deleted; on the edited table that place holds the row of z.
  const copy = createCopy(window, first);
  run(copy, desc);
  copy.run("deleteRows", {}, at(1));
  assert.deepEqual(column(copy), ["h", "b", "a"]);
  assert.equal(copy.holdsSort(), true);
  assert.equal(copy.replayOn(edited, {}), null);
  // also a sort alone, and one that comes after other changes
  const alone = createCopy(window, first);
  alone.run("shading", { color: "#ffff00" }, at(1));
  assert.equal(alone.holdsSort(), false);
  assert.ok(alone.replayOn(edited, {}));
  run(alone, desc);
  assert.equal(alone.replayOn(edited, {}), null);
  // undone, or with the message already: the other changes are applied again as before
  alone.undo();
  assert.equal(alone.holdsSort(), false);
  assert.ok(alone.replayOn(edited, {}));
  copy.markApplied();
  copy.run("shading", { color: "#ffff00" }, at(1));
  assert.equal(copy.holdsSort(), false);
  const other = copy.replayOn(table([["h"], ["b"], ["y"]]), {});
  assert.deepEqual(column(other), ["h", "b", "y"]);
  // a sort that moved nothing is no change
  const same = createCopy(window, first);
  run(same);
  assert.equal(same.holdsSort(), false);
});

// ---- long tables ------------------------------------------------------------

function long(count) {
  const rng = generator(5);
  const names = ["Άρης", "Βέρα", "Γιώργος", "Delta", "echo"];
  return table([["Name", "Amount", "When", "Note"], ...Array.from({ length: count - 1 }, (_, i) => [
    `${rng.pick(names)} ${rng.int(0, 99)}`, `${rng.int(1, 9)}.${rng.int(100, 999)},${rng.int(10, 99)}`,
    `${rng.int(1, 28)}/${rng.int(1, 12)}/20${rng.int(20, 29)}`, `row ${i}`])],
  ' style="width: 600px; border-collapse: collapse"');
}

const timed = (work) => {
  const start = performance.now();
  const found = work();
  return [found, Math.round(performance.now() - start)];
};
const form = { by: [key(0), key(1, "desc"), key(2)], header: true, numberFormat: "auto",
  language: "el" };

test("2,000 rows below the page, 1,000 rows (the most the window holds) in the copy", () => {
  const times = [];
  for (const styled of [false, true]) {
    for (const count of [2000, 1000]) {
      const el = parse(window, long(count));
      if (styled) assert.equal(CS.table.style.apply(el, "Banded").ok, true);
      const before = texts(el).map((r) => r.join("|")).sort();
      const box = { top: 0, left: 0, bottom: 0, right: 0 };
      let result;
      let ms;
      if (count === 2000) [result, ms] = timed(() => perform(el, "sort", form, box));
      else {
        const copy = createCopy(window, el.outerHTML);
        [result, ms] = timed(() => copy.run("sort", form, at(0)));
        assert.deepEqual(texts(copy.table).map((r) => r.join("|")).sort(), before);
      }
      assert.equal(result.ok, true);
      assert.equal(result.report.rows, count - 1);
      times.push(`${count} rows ${styled ? "with a table style" : "plain"} ${ms} ms`);
    }
  }
  console.log(`# sort times: ${times.join("; ")}`);
});

// Every cell of a table with a table style, twice: with colours of the writer on some cells and
// without. After the same sort a cell with such a colour has it, and the others look alike.
test("500 random tables with a table style: the writer's colours stay on their cells", () => {
  const count = { moved: 0, own: 0, cells: 0, refused: 0 };
  for (let n = 0; n < 500; n += 1) {
    const rng = generator(70000 + n);
    const cols = rng.int(1, 4);
    let id = 0;
    const wide = () => {
      const cells = [];
      for (let c = 0; c < cols;) {
        const span = rng.chance(0.08) ? Math.min(2, cols - c) : 1;
        cells.push(`<td id="c${id += 1}"${span > 1 ? ' colspan="2"' : ""}>${rng.int(1, 99)}</td>`);
        c += span;
      }
      return `<tr>${cells.join("")}</tr>`;
    };
    const plain = parse(window, table(Array.from({ length: rng.int(3, 9) }, wide),
      ' style="width: 400px; border-collapse: collapse"'));
    const name = rng.pick(CS.table.style.names());
    CS.table.style.apply(plain, name);
    const marked = plain.cloneNode(true);
    const own = new Map();
    for (const cell of marked.querySelectorAll("td, th")) {
      const fill = rng.chance(0.15) ? rng.pick(["#ffff00", "#00b0f0", "#2f5597"]) : null;
      const color = rng.chance(0.1) ? rng.pick(["#ff0000", "#ffffff", "#123456"]) : null;
      if (fill) CS.tableOps.paint(cell, fill);
      if (color) M.setStyle(cell, { color });
      own.set(cell.id, { fill, color });
    }
    const args = { header: rng.chance(0.8), by: [key(rng.int(0, cols - 1), rng.pick(["asc", "desc"]))] };
    const sel = rng.chance(0.4) ? rows(rng.int(0, 1), rng.int(2, 3)) : at(0);
    const [a, b] = [marked, plain].map((el) => createCopy(window, el.outerHTML));
    const result = run(a, args, sel);
    const twin = run(b, args, sel);
    assert.equal(result.ok, twin.ok);
    if (!result.ok) {
      count.refused += 1;
      continue;
    }
    count.moved += result.report.moved > 0 ? 1 : 0;
    const others = b.table.querySelectorAll("td, th");
    a.table.querySelectorAll("td, th").forEach((cell, i) => {
      const what = `table ${n} ${name} ${cell.id}`;
      const mine = own.get(cell.id);
      assert.equal(cell.id, others[i].id, what);
      assert.equal(CS.tableOps.paintOf(cell), mine.fill ?? CS.tableOps.paintOf(others[i]), what);
      assert.equal(M.getStyle(cell, "color"), mine.color ?? M.getStyle(others[i], "color"), what);
      count.cells += 1;
      count.own += mine.fill || mine.color ? 1 : 0;
    });
  }
  assert.ok(count.moved > 250 && count.own > 500, JSON.stringify(count));
  console.log(`# random colours ${JSON.stringify(count)}`);
});

// ---- random tables and forms ------------------------------------------------

const WORDS = ["", "alpha", "Beta", "γάμμα", "Δέλτα", "12", "7,5", "1.234,56", "1,234.56", "1.500",
  "-3", "50%", "5/3/2026", "1 Ιουνίου 2025", "3/25/2026", "n/a", "<b>bold</b> x",
  "<table><tbody><tr><td>in</td></tr></tbody></table>"];

function randomHtml(rng) {
  const cols = rng.int(1, 4);
  const count = rng.int(1, 8);
  const row = () => {
    const tag = rng.chance(0.08) ? "th" : "td";
    const n = rng.chance(0.08) ? rng.int(1, cols) : cols;
    const more = rng.chance(0.1) ? ' style="display: none"' : rng.chance(0.1) ? ' class="c1"' : "";
    return tr(Array.from({ length: n }, () => rng.pick(WORDS)), tag, more);
  };
  const body = Array.from({ length: count }, row);
  const head = rng.chance(0.15) ? `<thead>${row()}</thead>` : "";
  const foot = rng.chance(0.15) ? `<tfoot>${row()}</tfoot>` : "";
  const second = rng.chance(0.1) ? `<tbody>${row()}${row()}</tbody>` : "";
  const el = parse(window, `<table style="width: 400px">${head}<tbody>${body.join("")}</tbody>`
    + `${second}${foot}</table>`);
  if (rng.chance(0.3)) {
    for (let n = rng.int(1, 2); n > 0; n -= 1) {
      const model = M.read(el);
      const r = rng.int(0, model.rowCount - 1);
      const c = rng.int(0, model.colCount - 1);
      CS.table.merge(el, M.expand(model, { top: r, left: c,
        bottom: Math.min(model.rowCount - 1, r + rng.int(0, 1)),
        right: Math.min(model.colCount - 1, c + rng.int(0, 1)) }));
    }
  }
  if (rng.chance(0.3)) {
    CS.table.style.apply(el, rng.pick(CS.table.style.names()));
    const style = CS.table.style.read(el);
    if (style && rng.chance(0.4)) {
      el.setAttribute("data-cs-table-style", CS.table.style.toText({ ...style, total: true }));
    }
  }
  return el.outerHTML;
}

const TABLES = 2000;

test(`${TABLES} random tables and sort forms: no exception, no row lost or changed`, () => {
  const count = { sorted: 0, moved: 0, parts: 0, styled: 0, refused: {} };
  for (let n = 0; n < TABLES; n += 1) {
    const rng = generator(40000 + n);
    const first = randomHtml(rng);
    const what = `table ${n}: ${first}`;
    const copy = createCopy(window, first);
    const parsed = copy.table.outerHTML;
    const model = copy.model();
    const slot = () => ({ row: rng.int(0, model.rowCount - 1), col: rng.int(0, model.colCount - 1) });
    const sel = { anchor: slot(), focus: slot() };
    const args = {
      by: Array.from({ length: rng.int(1, 3) }, () => key(
        rng.chance(0.05) ? model.colCount : rng.int(0, model.colCount - 1),
        rng.pick(["asc", "desc"]), rng.pick(["auto", "auto", "text", "number", "date"]))),
      header: rng.chance(0.6),
      numberFormat: rng.pick(["auto", "auto", "comma", "point"]),
      language: rng.pick(["en", "el"]),
    };
    const part = partOf(model, select.rectOf(model, sel));
    const result = copy.run("sort", args, sel);
    if (!result.ok) {
      assert.match(result.key ?? "", /^tableSort/, `${what} ${result.reason}`);
      assert.equal(copy.html(), first, what);
      assert.equal(copy.table.outerHTML, parsed, what);
      count.refused[result.reason] = (count.refused[result.reason] ?? 0) + 1;
      continue;
    }
    count.sorted += 1;
    count.moved += result.report.moved > 0 ? 1 : 0;
    count.parts += part ? 1 : 0;
    count.styled += result.report.styled ? 1 : 0;
    const before = parse(window, first);
    const after = copy.table;
    // A short row takes its missing places with it.
    assert.equal(M.validate(M.read(after)).length, M.validate(M.read(before)).length, what);
    const words = (el) => texts(el).map((r) => JSON.stringify(r));
    assert.deepEqual(words(after).sort(), words(before).sort(), what);
    const trs = (el) => M.read(el).trs.map((r) => r.outerHTML);
    if (!result.report.styled) {
      assert.deepEqual(trs(after).sort(), trs(before).sort(), what);
      const frame = (el) => {
        const bare = el.cloneNode(true);
        for (const r of M.read(bare).trs) r.remove();
        return bare.outerHTML;
      };
      assert.equal(frame(after), frame(before), what);
    }
    // Rows outside the selected ones and rows of the head and foot stay where they are.
    M.read(before).trs.forEach((r, i) => {
      const outside = part && (i < part.top || i > part.bottom);
      const group = r.parentNode.localName;
      if (outside || group !== "tbody" || (args.header && i === 0)) {
        assert.equal(words(after)[i], words(before)[i], `${what} row ${i}`);
      }
    });
    if (copy.canUndo()) {
      copy.undo();
      assert.equal(copy.html(), first, what);
      assert.equal(copy.table.outerHTML, parsed, what);
    }
  }
  assert.ok(count.moved > TABLES / 5, JSON.stringify(count));
  assert.ok(count.parts > 100 && count.styled > 100, JSON.stringify(count));
  assert.ok(count.refused["row-span"] > 0 && count.refused["no-column"] > 0
    && count.refused["number-format"] > 0 && count.refused["date-order"] > 0, JSON.stringify(count));
  console.log(`# random sorts ${JSON.stringify(count)}`);
});
