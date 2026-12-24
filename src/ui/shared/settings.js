/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// What the add-on keeps in storage.local, checked when it is read. Pure.
//   settings    {language: "auto" | "en" | "el", open: "popup" | "window",
//                pasteWord, pasteExcel, pasteOther: "keep" | "merge" | "text"}
//   toolBounds  {left, top, width, height} of the pinned window
//   recentColors  ["#rrggbb", ...], the last used first

export const PASTE_MODES = Object.freeze(["keep", "merge", "text"]);
export const DEFAULTS = Object.freeze({
  language: "auto", open: "popup", pasteWord: "keep", pasteExcel: "keep", pasteOther: "merge",
});
const CHOICES = {
  language: ["auto", "en", "el"], open: ["popup", "window"],
  pasteWord: PASTE_MODES, pasteExcel: PASTE_MODES, pasteOther: PASTE_MODES,
};

export function validSettings(value) {
  return Object.fromEntries(Object.entries(DEFAULTS).map(([name, fallback]) =>
    [name, CHOICES[name].includes(value?.[name]) ? value[name] : fallback]));
}

export const BOUNDS = Object.freeze({ width: 380, height: 700 });
const within = (v, least, most) => Number.isInteger(v) && v >= least && v <= most;

export function validBounds(value) {
  const out = { ...BOUNDS };
  if (within(value?.width, 280, 2000)) out.width = value.width;
  if (within(value?.height, 200, 2000)) out.height = value.height;
  if (within(value?.left, -10000, 20000) && within(value?.top, -10000, 20000)) {
    out.left = value.left;
    out.top = value.top;
  }
  return out;
}

export const RECENT_MOST = 8;
const HEX = /^#[0-9a-f]{6}$/;

export function validRecent(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((c) => typeof c === "string" && HEX.test(c)))].slice(0, RECENT_MOST);
}
export const addRecent = (list, color) => validRecent([color.toLowerCase(), ...validRecent(list)]);
