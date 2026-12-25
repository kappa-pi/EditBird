/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* eslint-disable no-undef, no-unused-vars */
// The door on large content (1,000 cells, a picture of several MB) and the scroll position.
// The times printed are those of the whole door call.

async function suite() {
const grid = (n, m) => '<table id="t" border="1" style="border-collapse:collapse"><tbody>' + Array.from({ length: n }, (_, i) => "<tr>" + Array.from({ length: m }, (_, j) => `<td style="padding:2pt 5pt;border:1px solid #999;font-family:Calibri,sans-serif;font-size:11pt">c${i}x${j}</td>`).join("") + "</tr>").join("") + "</tbody></table>";
const fill = (n, t) => Array.from({ length: n }, (_, i) => `<p style="margin:0 0 8pt 0">${t} ${i}</p>`).join("");
const shade = h => { for (const c of h.querySelectorAll("td")) c.setAttribute("style", c.getAttribute("style") + ";background-color:#ddebf7"); };
const base = { prior: d => caretAt(d, "above 0", 3), sel: d => caretAt(d, "c1x1", 2), island: d => d.getElementById("t"), engine: shade };
let pic = null;
const mw = mainWindow();
{ const c = mw.document.createElementNS("http://www.w3.org/1999/xhtml", "canvas"); c.width = c.height = 1320; const g = c.getContext("2d"), im = g.createImageData(1320, 1320); for (let i = 0; i < im.data.length; i++) im.data[i] = i % 4 === 3 ? 255 : Math.random() * 256; g.putImageData(im, 0, 0); pic = c.toDataURL("image/png"); }
const picT = (attr) => `<table id="t"><tbody><tr><td style="padding:2pt">c1x1</td><td style="padding:2pt"><img src="${pic}"${attr}></td></tr></tbody></table>`;
const cases = [];
for (const k of [1, 2, 3]) cases.push({ ...base, name: "f 100x10 = 1,000 cells, run " + k, html: fill(3, "above") + grid(100, 10) + fill(3, "below") });
cases.push({ ...base, name: "f 25x40 = 1,000 cells", html: fill(3, "above") + grid(25, 40) + fill(3, "below") });
for (const k of [1, 2, 3]) cases.push({ ...base, name: "g picture " + (pic.length * 0.75 / 1048576).toFixed(2) + " MB, run " + k, html: fill(3, "above") + picT(' width="300" height="300"') + fill(3, "below"), settle: 600 });
cases.push({ ...base, name: "s1 scroll: caret visible, table in the middle", html: fill(60, "above") + grid(3, 3) + fill(60, "below"), scrollTo: 1300 });
cases.push({ ...base, name: "s2 scroll: caret far above the view", html: grid(60, 3) + fill(60, "above"), prior: d => caretAt(d, "above 0", 3), scrollTo: 2200, undoScroll: false });
cases.push({ ...base, name: "s3 scroll: caret far below the view", html: fill(60, "above") + grid(60, 3), scrollTo: 100, undoScroll: false, sel: d => caretAt(d, "c50x1", 2) });
cases.push({ ...base, name: "s4 scroll: picture without size above the view", html: picT("") + fill(60, "above"), scrollTo: 2000, settle: 1500, undoScroll: false, sel: d => caretAt(d, "c1x1", 2), sizesWritten: / width="\d+" height="\d+"/ });
cases.push({ ...base, name: "s5 scroll: view at the end of the message", html: fill(40, "above") + grid(20, 3) + fill(2, "below"), scrollTo: 99999, sel: d => caretAt(d, "c19x1", 2) });
const r = await runAll(cases);
r.lines = r.lines.concat(r.results.filter(x => /^s/.test(x.name)).map(x => "  scroll after undo, " + x.name + ": moved by " + x.scrollAfterUndo + " px"));
return r;
}
