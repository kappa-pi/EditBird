/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// A time limit that moves with the load of the machine: a fixed piece of work of the same kind as
// the tested one (a table built, parsed, walked and written in jsdom) is timed in the same test,
// and the limit is counted in these.

const ROWS = `<tr>${'<td style="border: 1px solid #000000; padding: 2px">word</td>'.repeat(10)}</tr>`.repeat(50);

// The limit of a test in ms: `floor`, or `rounds` of the calibration where the machine is slower now
// (the slower of one taken before and one after the work).
export const limitOf = (floor, rounds, ...taken) => Math.max(floor, rounds * Math.max(...taken));

// One round in ms: 500 cells. The median of five, after one that warms up.
export function calibrate(window) {
  const round = () => {
    const start = performance.now();
    const holder = window.document.createElement("div");
    holder.innerHTML = `<table><tbody>${ROWS}</tbody></table>`;
    for (const cell of holder.querySelectorAll("td")) cell.style.setProperty("width", "10px");
    if (holder.innerHTML.length < ROWS.length) throw new Error("calibration");
    return performance.now() - start;
  };
  round();
  const times = [round(), round(), round(), round(), round()].sort((a, b) => a - b);
  return times[2];
}
