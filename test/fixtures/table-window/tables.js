/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Invented tables for the tests of the table window: a fixed-seed generator and tables with
// merged cells, made by the engine. The engine must be loaded.

export function generator(seed) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = (list) => list[int(0, list.length - 1)];
  return { int, pick, chance: (p) => next() < p };
}

export const FONT = Object.freeze({ family: "Aptos", sizePt: 11 });

export function parse(window, html) {
  const doc = new window.DOMParser().parseFromString(html, "text/html");
  return doc.body.querySelector("table");
}

export function box(rng, model) {
  const top = rng.int(0, model.rowCount - 1);
  const left = rng.int(0, model.colCount - 1);
  return {
    top,
    left,
    bottom: rng.chance(0.5) ? top : rng.int(top, model.rowCount - 1),
    right: rng.chance(0.5) ? left : rng.int(left, model.colCount - 1),
  };
}

// The HTML of a table of 1 to 7 rows and 1 to 6 columns with words in its cells, some cells
// merged or split.
export function randomTable(window, rng) {
  const { CS } = globalThis;
  const T = CS.table;
  const M = CS.tableModel;
  const table = parse(window, T.create(window.document, {
    rows: rng.int(1, 7), cols: rng.int(1, 6), widthPx: rng.pick([300, 600, 601]),
    preset: rng.pick(T.presets()), font: FONT,
  }));
  M.read(table).cells.forEach((c, i) => {
    c.el.textContent = `w${i}`;
  });
  for (let n = rng.int(0, 4); n > 0; n -= 1) {
    const sel = box(rng, M.read(table));
    T.merge(table, M.expand(M.read(table), sel));
  }
  if (rng.chance(0.2)) T.split(table, box(rng, M.read(table)), 2, 2);
  return table.outerHTML;
}

export const columnsPx = (window, html) => globalThis.CS.tableModel.columnWidths(
  globalThis.CS.tableModel.read(parse(window, html))).map((w) => (w?.u === "px" ? w.v : 100));
