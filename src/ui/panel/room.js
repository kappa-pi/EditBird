/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The height the popup of the button may have. The mail program lets a popup be 600 px high whatever the
// screen: one that has less room is cut at the edge of the screen, and nothing scrolls to what is cut. So
// the page takes no more than the room there is, and scrolls.

const MOST = 600; // what the mail program gives at most
const BUTTON = 28; // the button and the border of the popup: a popup above the button ends there
const EDGE = 3;

// top: where the empty popup begins, below its button; from, tall: the usable screen. All in CSS px.
// The room on the larger side of the button, where the mail program puts the popup; null when a popup
// of any height has room, or the button is not on this screen.
export function roomFor({ top, from, tall }) {
  if (![top, from, tall].every(Number.isFinite) || tall <= 0) return null;
  const below = from + tall - top, above = top - BUTTON - from;
  if (below < 0 || above < 0) return null;
  const room = Math.floor(Math.max(below, above)) - EDGE;
  return room < MOST ? room : null;
}
