/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.paste.excel: what only Excel clips need. Works on the elements of an inert document and on
// the style maps of CS.paste.officeCss. Needs css-text.js and paste/office-css.js loaded first.
(function (CS) {
  "use strict";

  CS.paste = CS.paste || {};

  const PX_PER_PT = 4 / 3;

  const pxOf = (text) => {
    const value = String(text ?? "").trim();
    if (value === "") return null;
    if (/^\d+(\.\d+)?$/.test(value)) return Number(value);
    const points = CS.cssText.toPt(value);
    return points === null ? null : points * PX_PER_PT;
  };

  const span = (element, name) => Math.max(1, Math.min(16384, parseInt(element.getAttribute(name), 10) || 1));

  // Height or width in px: the attribute (Excel writes px there), else the style.
  const sizeOf = (element, map, name) => pxOf(element.getAttribute(name)) ?? pxOf(map.get(name));

  const isHidden = (element, map, name) => /^none$/i.test(map.get("display") ?? "")
    || sizeOf(element, map, name) === 0;

  function setSize(element, map, name, px) {
    const value = Math.round(px);
    element.setAttribute(name, String(value));
    map.set(name, `${value}px`);
  }

  const sum = (values) => values.reduce((a, b) => (a === null || b === null ? null : a + b), 0);

  // The <col> elements of one table as one entry per column.
  function columns(table, styles) {
    const list = [];
    for (const col of table.querySelectorAll("col")) {
      if (col.closest("table") !== table) continue;
      const map = styles.of(col);
      const entry = { col, width: sizeOf(col, map, "width"), hidden: isHidden(col, map, "width") };
      for (let i = span(col, "span"); i > 0; i -= 1) list.push(entry);
    }
    return list;
  }

  // Which grid columns every cell covers, with the merged cells of the rows above.
  function grid(rows) {
    const taken = rows.map(() => new Set());
    const cells = [];
    rows.forEach((row, r) => {
      let c = 0;
      for (const cell of row.cells) {
        while (taken[r].has(c)) c += 1;
        const across = span(cell, "colspan");
        const down = Math.min(span(cell, "rowspan"), rows.length - r);
        cells.push({ cell, r, c, across, down });
        for (let y = r; y < r + down; y += 1) {
          for (let x = c; x < c + across; x += 1) taken[y].add(x);
        }
        c += across;
      }
    });
    return cells;
  }

  const range = (from, count) => Array.from({ length: count }, (_, i) => from + i);

  function table(element, styles) {
    const rows = [...element.querySelectorAll("tr")].filter((tr) => tr.closest("table") === element);
    const cols = columns(element, styles);
    const rowHidden = rows.map((tr) => isHidden(tr, styles.of(tr), "height"));
    const rowHeight = rows.map((tr) => sizeOf(tr, styles.of(tr), "height"));
    const cells = grid(rows);
    const at = new Map(cells.map((entry) => [entry.cell, entry]));
    const heightGiven = new Set();

    // Rows from the bottom: a cell moved down keeps its place among the cells below it.
    for (const entry of cells) {
      const shownColumns = range(entry.c, entry.across).filter((c) => !cols[c]?.hidden);
      const shownRows = range(entry.r, entry.down).filter((r) => !rowHidden[r]);
      const { cell } = entry;
      if (!shownColumns.length || !shownRows.length) {
        cell.remove();
        continue;
      }
      if (entry.across > 1) cell.setAttribute("colspan", String(shownColumns.length));
      if (entry.down > 1) cell.setAttribute("rowspan", String(shownRows.length));
      if (shownRows[0] !== entry.r) {
        const row = rows[shownRows[0]];
        const next = [...row.cells].find((other) => at.get(other).c > entry.c);
        row.insertBefore(cell, next || null);
      }
      const map = styles.of(cell);
      const width = sum(shownColumns.map((c) => cols[c]?.width ?? null))
        ?? sizeOf(cell, map, "width");
      if (width !== null) setSize(cell, map, "width", width);
      const height = sum(shownRows.map((r) => rowHeight[r]));
      // As in Excel's own HTML: the row and its first cell carry the height, not every cell.
      if (height !== null) {
        if (shownRows.length === 1 && !heightGiven.has(shownRows[0])) {
          heightGiven.add(shownRows[0]);
          setSize(cell, map, "height", height);
        } else {
          cell.removeAttribute("height");
          map.delete("height");
        }
      }

      // Excel aligns numbers by the align attribute; its style sheet only says "general".
      const align = (cell.getAttribute("align") || "").toLowerCase();
      if (!map.has("text-align")) {
        if (/^(left|center|right|justify)$/.test(align)) map.set("text-align", align);
        else if (cell.hasAttribute("x:num")) map.set("text-align", "right");
      }
      const fill = map.get("background-color");
      if (fill && fill !== "transparent") cell.setAttribute("bgcolor", fill);
    }

    rows.forEach((tr, r) => {
      if (rowHidden[r]) tr.remove();
      else if (rowHeight[r] !== null) setSize(tr, styles.of(tr), "height", rowHeight[r]);
    });

    const done = new Set();
    let total = 0;
    for (const entry of cols) {
      total = total === null || (!entry.hidden && entry.width === null)
        ? null : total + (entry.hidden ? 0 : entry.width);
      if (done.has(entry)) continue;
      done.add(entry);
      const count = cols.filter((other) => other === entry).length;
      if (entry.hidden) {
        entry.col.remove();
        continue;
      }
      if (count > 1) entry.col.setAttribute("span", String(count));
      if (entry.width !== null) setSize(entry.col, styles.of(entry.col), "width", entry.width);
    }

    element.setAttribute("cellspacing", "0");
    const map = styles.of(element);
    map.set("border-collapse", "collapse");
    if (cols.length && total !== null) setSize(element, map, "width", total);
  }

  CS.paste.excel = function (body, styles) {
    for (const element of body.querySelectorAll("table")) table(element, styles);
  };
})((globalThis.CS = globalThis.CS || {}));
