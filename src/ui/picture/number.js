/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The numbers that are typed into the picture window, as the language of the writer has them. Pure.

const PX = { px: 1, cm: 96 / 2.54, mm: 96 / 25.4, in: 96, pt: 96 / 72 };
const UNITS = [
  ["px", /^px$/], ["cm", /^(cm|εκ\.?)$/], ["mm", /^(mm|χιλ\.?)$/], ["in", /^(in|"|″|ίν\.?|ίντσ(α|ες))$/], ["pt", /^(pt|στ\.?)$/], ["%", /^%$/],
];
const NUMBER = {
  ".": /^([-\u2212]?)([1-9]\d{0,2}(?:,\d{3})+|\d+(?=\D|$)|(?=\.\d))(\.\d*)?\s*(\D*)$/,
  ",": /^([-\u2212]?)([1-9]\d{0,2}(?:\.\d{3})+|\d+(?=\D|$)|(?=,\d))(,\d*)?\s*(\D*)$/,
};
const LONGEST = 40;

// From one unit to another; a value in % or without a unit stays.
export const convert = (value, from, to) => (from !== to && PX[from] && PX[to] ? (value * PX[from]) / PX[to] : value);

// What was typed, as {value, unit}; {error: "number"} for what is no number, {error: "unit"} for a
// unit that is not one of units. mark: the decimal mark of the language, the other one groups the
// thousands ("1.200" is 1200 where the mark is a comma, and "1.5" is no number there). unit: that of
// the field, for a number without one ("" when it has none).
export function typed(text, { mark = ".", unit = "", units = [] } = {}) {
  const value = String(text ?? "").trim();
  const found = value.length > LONGEST ? null : NUMBER[mark === "," ? "," : "."].exec(value);
  if (!found) return { error: "number" };
  const [, minus, digits, fraction = "", own] = found;
  const number = Number(`${digits.replace(/\D/g, "") || "0"}.${fraction.slice(1) || "0"}`) * (minus ? -1 : 1);
  if (!own) return { value: number, unit };
  const [name] = UNITS.find(([, form]) => form.test(own.toLowerCase())) ?? [];
  return name && units.includes(name) ? { value: number, unit: name } : { error: /^[\d.,]/.test(own) ? "number" : "unit" };
}
