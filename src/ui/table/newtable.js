/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// A new table of the table window: the grid picker, the typed numbers, the width and what it
// starts from, built with the engine (CS.table) into the HTML that is sent to the message.

import { UNITS, toPx } from "./values.js";

export const PICKER = Object.freeze({ rows: 8, cols: 10 });
// What CS.table.create() takes.
export const MOST = Object.freeze({ rows: 1000, cols: 63 });
export const MOST_SLOTS = 5000;
// "Fit": columns this wide, at most the line.
export const FIT_COLUMN_PX = 80;
export const DEFAULT_FONT = Object.freeze({ family: "Aptos", sizePt: 11 });

// The picker by arrow keys, Home and End; null for another key.
export function pickerMove({ rows, cols }, key) {
  const step = {
    ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0],
    Home: [0, -PICKER.cols], End: [0, PICKER.cols],
  }[key];
  if (!step) return null;
  const within = (n, most) => Math.max(1, Math.min(most, n));
  return {
    rows: within(Math.min(rows, PICKER.rows) + step[0], PICKER.rows),
    cols: within(Math.min(cols, PICKER.cols) + step[1], PICKER.cols),
  };
}

export function parseCount(text, most) {
  const clean = String(text ?? "").trim();
  const n = /^\d{1,5}$/.test(clean) ? Number(clean) : 0;
  return n >= 1 && n <= most ? n : null;
}

// What create() is given: always a family and a size, those the compose side read.
export function fontOf(read) {
  const family = typeof read?.family === "string" && read.family.trim() !== ""
    ? read.family : DEFAULT_FONT.family;
  const sizePt = Number.isFinite(read?.sizePt) && read.sizePt > 0 ? read.sizePt : DEFAULT_FONT.sizePt;
  const color = typeof read?.color === "string"
    ? globalThis.CS.cssText.normalizeColor(read.color) : null;
  return color ? { family, sizePt, color } : { family, sizePt };
}

// spec: { rows, cols, width: { kind: "line" | "fit" | "typed", value, unit },
//         start: { kind: "style" | "preset" | "model", name, model } }
// ctx: { lineWidthPx, font }. Answers { ok: true, table, html } (html: the table and an empty
// paragraph after it) or { ok: false, reason: "rows" | "cols" | "large" | "width" | "start"
// | "model" }.
export function buildTable(window, spec, ctx) {
  const T = globalThis.CS.table;
  const { rows, cols, width, start } = spec;
  const line = Number.isFinite(ctx.lineWidthPx) && ctx.lineWidthPx > 0
    ? Math.max(1, Math.min(10000, Math.round(ctx.lineWidthPx))) : 600;
  const fromModel = start.kind === "model";
  if (!fromModel) {
    if (!Number.isInteger(rows) || rows < 1 || rows > MOST.rows) return { ok: false, reason: "rows" };
    if (!Number.isInteger(cols) || cols < 1 || cols > MOST.cols) return { ok: false, reason: "cols" };
    if (rows * cols > MOST_SLOTS) return { ok: false, reason: "large" };
  }
  let widthPx = null;
  let percent = null;
  if (width.kind === "typed") {
    if (!Number.isFinite(width.value) || width.value <= 0 || !UNITS.includes(width.unit)) return { ok: false, reason: "width" };
    if (width.unit === "%") {
      if (width.value > 100) return { ok: false, reason: "width" };
      percent = width.value;
    } else {
      widthPx = Math.round(toPx(width.value, width.unit));
      if (widthPx < 1 || widthPx > 10000) return { ok: false, reason: "width" };
    }
  }

  let table;
  const doc = window.document.implementation.createHTMLDocument("");
  if (fromModel) {
    try {
      table = T.model.insert(doc, start.model);
    } catch (error) {
      console.error(error);
      return { ok: false, reason: "model" };
    }
    // "fit" leaves the widths of the model as they are.
    if (width.kind === "line") widthPx = line;
  } else {
    if (width.kind === "line") widthPx = line;
    if (width.kind === "fit") widthPx = Math.min(line, cols * FIT_COLUMN_PX);
    const preset = start.kind === "preset" ? start.name : "grid";
    if (!T.presets().includes(preset)) return { ok: false, reason: "start" };
    const made = T.create(window.document,
      { rows, cols, widthPx: widthPx ?? line, preset, font: fontOf(ctx.font) });
    table = new window.DOMParser().parseFromString(made, "text/html").body.querySelector("table");
    if (start.kind === "style" && !T.style.apply(table, start.name).ok) {
      return { ok: false, reason: "start" };
    }
  }
  if (percent !== null) T.tableWidth(table, percent, "%");
  else if (fromModel && widthPx !== null) {
    // A model in per cent needs no measure: its new width is all in px.
    T.tableWidth(table, widthPx, "px");
  }
  const html = globalThis.CS.sanitize.markup(table);
  return { ok: true, table: html, html: `${html}<p><br></p>` };
}
