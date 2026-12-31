/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// What the add-on keeps in storage.local, checked when it is read. Pure.
//   settings    {language: "auto" | "en" | "el", open: "popup" | "window",
//                pasteWord, pasteExcel, pasteOther: "keep" | "merge" | "text", sendCheck: "on" | "off"}
//   toolBounds  {left, top, width, height} of the pinned window
//   recentColors  ["#rrggbb", ...], the last used first

export const PASTE_MODES = Object.freeze(["keep", "merge", "text"]);
export const DEFAULTS = Object.freeze({
  language: "auto", open: "popup", pasteWord: "keep", pasteExcel: "keep", pasteOther: "merge", sendCheck: "on",
});
const CHOICES = {
  language: ["auto", "en", "el"], open: ["popup", "window"],
  pasteWord: PASTE_MODES, pasteExcel: PASTE_MODES, pasteOther: PASTE_MODES, sendCheck: ["on", "off"],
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

// What is stored of a window as it stands, "asked" being what it was opened with. A window that was made as
// large as the screen (fit.js) keeps the size it was asked for, and has it again where there is room.
export function keptBounds({ left, top, width, height }, asked, screen) {
  const size = (now, want, room) => (want > now && now >= Math.floor(room) - 1 ? want : now);
  return { left, top, width: size(width, asked.width, screen.availWidth), height: size(height, asked.height, screen.availHeight) };
}

export const RECENT_MOST = 8;
const HEX = /^#[0-9a-f]{6}$/;

export function validRecent(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((c) => typeof c === "string" && HEX.test(c)))].slice(0, RECENT_MOST);
}
export const addRecent = (list, color) => validRecent([color.toLowerCase(), ...validRecent(list)]);

// The saved borders of pictures, as storage.local "borderStyles" holds them: at most 200 of
// { name, border: { width in pt, style, color } }, one for each name.
export const BORDER_STYLES_MOST = 200;
export const PICTURE_BORDER_STYLES = Object.freeze(["solid", "dashed", "dotted", "double"]);
export function validBorderStyles(value) {
  const out = new Map();
  for (const entry of Array.isArray(value) ? value : []) {
    const name = typeof entry?.name === "string" ? entry.name.replace(/[\s\p{Cc}]+/gu, " ").trim() : "";
    const { width, style, color } = entry?.border ?? {};
    const hex = typeof color === "string" ? color.toLowerCase() : "";
    if (!name || name.length > 100 || out.size >= BORDER_STYLES_MOST && !out.has(name)) continue;
    if (!Number.isFinite(width) || width < 0.25 || width > 6 || !PICTURE_BORDER_STYLES.includes(style) || !HEX.test(hex)) continue;
    out.set(name, { name, border: { width, style, color: hex } });
  }
  return [...out.values()];
}
