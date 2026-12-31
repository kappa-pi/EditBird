/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The height the popup of the button may have. The mail program lets a popup be 600 px high whatever the
// screen. Below its button it is cut at the edge of the screen, and nothing scrolls to what is cut: there the
// page takes no more than the room there is, and scrolls. Where there is more room above the button, it stands
// at the top of the screen and over the button, so it has the whole height of the screen.

const MOST = 600; // what the mail program gives at most
const BUTTON = 26; // the button, 24 px, and the border of the popup above and below it
const EDGE = 3;

// top: where the empty popup begins, below its button; from, tall: the usable screen. All in CSS px.
// A popup that is too high for the room below goes above the button only when there is more room there, not
// when there is as much. null: a popup of any height has room, or the button is not on this screen.
export function roomFor({ top, from, tall }) {
  if (![top, from, tall].every(Number.isFinite) || tall <= 0) return null;
  const below = from + tall - top, above = top - BUTTON - from;
  if (below < 0 || above < 0) return null;
  const room = Math.floor(above > below ? tall : below) - EDGE;
  return room < MOST ? room : null;
}
