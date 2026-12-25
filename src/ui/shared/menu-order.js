/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The order of the context menu, after the ribbon of an office program: the clipboard with the painter,
// font, paragraph and styles; then what is inserted; then the picture; the panel last. An entry is named
// by its id, a submenu by its title. An entry that is not named here keeps its place before the panel.

import { PIN } from "./actions.js";

const ORDER = [
  "groupPaste", "painter-pick", "painter-apply",
  "groupFont", "highlightColor", "clear", "clear-all",
  "groupAlign", "lineSpacing", "indent-less", "indent-more", "groupLists",
  "groupStyles",
  "table-window", "table-new", "hr", "blocks-window", "blocks-save", "blocks-expand",
  "groupPicture",
];
const rank = (entry) => {
  const name = typeof entry === "string" ? entry : entry.title;
  if (name === PIN) return ORDER.length + 1;
  const at = ORDER.indexOf(name);
  return at < 0 ? ORDER.length : at;
};

export const inOrder = (menu) => [...menu].sort((a, b) => rank(a) - rank(b));
