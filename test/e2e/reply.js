/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* eslint-disable no-undef, no-unused-vars */
// The door in the writer's own text of a reply, next to the quote. Quote, prefix and signature stay
// byte-equal.

async function suite() {
const T = '<table id="t" border="1" style="border-collapse:collapse"><tbody><tr><td style="padding:2pt">aa1</td><td>bb1</td></tr><tr><td>aa2</td><td>bb2</td></tr></tbody></table>';
const eng = h => { const t = h.querySelector("table"); for (const c of t.rows[0].cells) c.setAttribute("style", "background-color:#ddebf7;mso-line-height-rule:exactly"); const r = t.rows[1].cloneNode(true); for (const c of r.cells) c.textContent = "new"; t.rows[1].after(r); };
const C = (name, html, where, o) => ({ name, win: { reply: true }, setup: d => ownText(d, html, where), prior: d => caretAt(d, "aa2", 2), sel: d => caretAt(d, "bb1", 2), island: d => d.getElementById("t"), engine: eng, guard: quoteGuard, ...o });
return runAll([
  C("h1 paragraph, table, then the prefix", "<p>own text</p>" + T, "top"),
  C("h2 table, <br>, then the prefix", "<p>own text</p>" + T + "<br>", "top"),
  C("h3 table alone above the prefix", T, "top"),
  C("h4 table between prefix and quote", T, "between"),
  C("h5 table, <br> between prefix and quote", T + "<br>", "between"),
  C("h6 table between quote and signature", T, "end"),
  C("h7 table, <br> between quote and signature", T + "<br>", "end"),
  C("h8 cells selected, table above the prefix", "<p>own text</p>" + T, "top", { sel: d => { const s = d.defaultView.getSelection(); s.removeAllRanges(); for (const [i, j] of [[0, 0], [1, 1]]) { const r = d.createRange(); r.selectNode(d.getElementById("t").rows[i].cells[j]); s.addRange(r); } } }),
]);
}
