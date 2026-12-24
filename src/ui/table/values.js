/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Lengths as the table window shows and reads them, and its colours. Pure.

import { TEXT_COLORS, showNumber } from "../shared/view.js";

// What the engine can hold in a saved table; more is not opened and not made.
export const LIMITS = Object.freeze({ rows: 1000, cols: 63, slots: 5000, chars: 3000000 });
export const fits = (rows, cols) => rows <= LIMITS.rows && cols <= LIMITS.cols
  && rows * cols <= LIMITS.slots;

export const UNITS = Object.freeze(["cm", "pt", "%"]);
const PX = { cm: 96 / 2.54, pt: 4 / 3 };

// A field takes no more than this.
export const MOST_TYPED = 20;

// What was typed, with a point or a comma as the decimal mark: { value, unit }. A unit in the
// text wins over the one of the list. null for anything else.
export function parseLength(text, unit = "cm") {
  const typed = String(text ?? "");
  if (typed.length > MOST_TYPED) return null;
  const m = /^\s*(\d+(?:[.,]\d*)?|[.,]\d+)\s*(cm|εκ\.?|pt|στ\.?|%)?\s*$/i.exec(typed);
  if (!m) return null;
  const suffix = m[2]?.toLowerCase();
  let own = unit;
  if (suffix) own = suffix === "%" ? "%" : /^(cm|εκ)/.test(suffix) ? "cm" : "pt";
  return { value: Number(m[1].replace(",", ".")), unit: own };
}

export const toPx = (value, unit) => value * PX[unit];
export const fromPx = (px, unit) => px / PX[unit];

// A size in px as the text of a field in this unit, with the decimal mark of the language. Whole
// px show as the shortest number that gives them again, so that what was typed comes back.
export function showPx(px, unit, mark = ".") {
  if (typeof px !== "number" || unit === "%" || !UNITS.includes(unit)) return "";
  const exact = fromPx(px, unit);
  const short = [0, 1, 2].map((digits) => Number(exact.toFixed(digits)))
    .find((value) => Math.round(toPx(value, unit)) === px);
  return showNumber(short ?? exact, mark);
}

// The palette of the shading and the borders: the panel's colours, and white and two greys.
export const PALETTE = Object.freeze([
  ["#ffffff", "tableWinColorWhite"], ["#f2f2f2", "tableWinColorPaleGray"],
  ["#d9d9d9", "tableWinColorLightGray"],
  ...TEXT_COLORS.map(([value, name]) => [value, `tableWin${name[0].toUpperCase()}${name.slice(1)}`]),
]);

export const LINE_STYLES = Object.freeze(["solid", "dashed", "dotted", "double"]);
export const LINE_WIDTHS = Object.freeze([0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6]);
