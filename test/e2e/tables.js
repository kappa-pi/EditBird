/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* eslint-disable no-undef, no-unused-vars */
// The door on whole tables: nesting, spans, neighbours, cell selections.

async function suite() {
const TS = 'style="border-collapse:collapse;width:auto;mso-table-lspace:0pt" border="1" cellpadding="4" cellspacing="0"';
const td = (t, s = "", a = "") => `<td${a}${s ? ` style="${s}"` : ""}>${t}</td>`;
const grid = (n, m, id = "t", pre = "c") => `<table id="${id}" ${TS}><tbody>` + Array.from({ length: n }, (_, i) => "<tr>" + Array.from({ length: m }, (_, j) => td(pre + i + "x" + j, "padding:2pt 5pt;border:1px solid #999")).join("") + "</tr>").join("") + "</tbody></table>";
const T33 = grid(3, 3);
const P = (t, id = "") => `<p${id ? ` id="${id}"` : ""} style="margin:0 0 8pt 0">${t}</p>`;
const SPAN = `<table id="t" ${TS}><colgroup><col width="80"><col style="width:90px"><col></colgroup><thead><tr><th colspan="2" style="background:#1f4e79;color:#fff">head AB</th><th>head C</th></tr></thead><tbody><tr>` +
  `<td rowspan="2" valign="top">side</td><td>m1</td><td>m2</td></tr><tr><td colspan="2" align="center">wide <b>bold</b><br>second line</td></tr><tr><td>e1</td><td>&nbsp;</td><td><br></td></tr></tbody></table>`;
const NEST = `<table id="o" ${TS}><tbody><tr><td>outer A<p style="margin:0">para in cell</p>${grid(2, 2, "t", "in")}<p style="margin:0">below inner</p></td><td>outer B</td></tr><tr><td>outer C</td><td>${grid(1, 2, "t2", "only")}</td></tr></tbody></table>`;
// engine functions (run in the compose script on the clone; self-contained)
const shadeAndRow = h => { // shade the first row, add a row and a column
  const t = h.querySelector("table"), doc = h.ownerDocument;
  for (const c of t.rows[0].cells) c.setAttribute("style", (c.getAttribute("style") || "") + ";background-color:#ddebf7;mso-line-height-rule:exactly");
  for (const r of [...t.rows]) { const c = r.cells[r.cells.length - 1].cloneNode(false); c.textContent = "new"; r.appendChild(c); }
  const last = t.rows[t.rows.length - 1], n = last.cloneNode(true); for (const c of n.cells) c.innerHTML = "<br>"; last.after(n); t.setAttribute("data-cs-style", "grid");
};
const shade = h => { for (const c of h.querySelectorAll("td,th")) c.setAttribute("style", (c.getAttribute("style") || "") + ";background-color:#ddebf7"); };
const merge = h => { // merge the first two cells of the second row
  const t = h.querySelector("table"), r = t.rows[1]; const a = r.cells[0], b = r.cells[1]; a.colSpan = 2; a.innerHTML += "<br>" + b.innerHTML; b.remove();
};
const spanEdit = h => { const t = h.querySelector("table"), c = t.rows[1].cells[0]; c.setAttribute("style", "background-color:#ffcc00"); t.rows[2].cells[0].setAttribute("bgcolor", "#eeeeee"); t.rows[3].cells[1].removeAttribute("style"); t.rows[3].cells[0].rowSpan = 1; t.setAttribute("width", "400"); };
const q = s => d => d.querySelector(s);
const around = t => P("before text", "b") + t + P("after text", "a");
const cells = (...ids) => d => { const s = d.defaultView.getSelection(); s.removeAllRanges(); const t = d.getElementById("t"); for (const [i, j] of ids) { const r = d.createRange(); r.selectNode(t.rows[i].cells[j]); s.addRange(r); } };
const base = { prior: d => caretAt(d, "before text", 3), sel: d => caretAt(d, "c1x1", 2), island: q("#t"), engine: shadeAndRow };
const C = (name, o) => ({ name, ...base, html: around(T33), ...o });
const cases = [
  C("a1 plain 3x3"),
  C("a5 3x3, styleWithCSS on", { css: true }),
  C("a6 3x3, styleWithCSS off", { css: false }),
  C("a7 3x3 merge cells", { engine: merge }),
  C("a8 3x3 in a <div>", { html: P("before text") + "<div class=\"w\">" + T33 + "</div>" + P("after text") }),
  C("a9 3x3 in a <div> with text", { html: P("before text") + "<div class=\"w\">lead text" + T33 + "tail text</div>" + P("after text") }),
  C("a10 3x3 in a <p> (built by DOM)", { html: P("before text") + "<p id=\"pp\" style=\"color:#123456\">lead text</p>" + P("after text"), setup: d => { const h = d.createElement("div"); h.innerHTML = T33; d.getElementById("pp").append(h.firstChild, " tail text"); } }),
  C("a11 3x3 without tbody (built by DOM)", { setup: d => { const t = d.getElementById("t"); t.append(...t.tBodies[0].rows); t.tBodies[0].remove(); } }),
  C("a12 3x3 with line breaks between tags", { html: around(T33.replace(/></g, ">\n  <")) }),
  C("a13 selection from paragraph into the table", { sel: d => selText(d, "text", "c0x1"), }),
  C("b1 row and column spans", { html: around(SPAN), sel: d => caretAt(d, "side", 2), engine: spanEdit }),
  C("c1 nested, inner table", { html: around(NEST), sel: d => caretAt(d, "in1x1", 2) }),
  C("c2 nested, outer table", { html: around(NEST), island: q("#o"), sel: d => caretAt(d, "in1x1", 2), engine: shade }),
  C("c3 nested, inner table alone in its cell", { html: around(NEST), island: q("#t2"), sel: d => caretAt(d, "only0x1", 2) }),
  C("d1 table first in body", { html: T33 + P("before text") }),
  C("d2 table last in body", { html: P("before text") + T33 }),
  C("d3 table only child", { html: T33, prior: d => caretAt(d, "c0x0", 2) }),
  C("d4 between two paragraphs"),
  C("d5 after bare text and <br>", { html: "before text<br>" + T33 + "<br>after" }),
  C("d6 two tables touching", { html: P("before text") + grid(2, 2, "t1", "k") + T33 + grid(2, 2, "t3", "m") + P("after") }),
  C("d7 table last, then the padding <br>", { html: P("before text") + T33 + "<br>" }),
  C("d8 table, <br>, end of body", { html: P("before text") + "lead" + T33 + "<br>" }),
  C("d9 table, <br>, paragraph", { html: P("before text") + T33 + "<br>" + P("after") + "<br>" + P("more") }),
  C("d10 white space around", { html: P("before text") + "\n" + T33 + "\n" + P("after") + "\n" }),
  C("d11 between two quotes, <br> after", { html: '<blockquote type="cite">before text</blockquote>' + T33 + '<br><blockquote type="cite">q2</blockquote>', guard: d => ({ q1: d.querySelector("blockquote"), q2: d.querySelectorAll("blockquote")[1] }) }),
  C("d12 in <font> with text", { html: P("before text") + "<font color=\"red\">lead" + T33 + "tail</font>" + P("after") }),
  C("d13 in <div><span>", { html: P("before text") + "<div><span style=\"color:red\"><b>" + T33 + "</b></span></div>" }),
  C("d14 in a list item", { html: P("before text") + "<ul><li>one</li><li><p>two</p>" + T33 + "</li><li>three</li></ul>" + P("after") }),
  C("d15 in a list item in a table cell", { html: P("before text") + "<table><tbody><tr><td><ul><li>one<ul><li>" + T33 + "</li></ul></li></ul></td><td>k</td></tr></tbody></table>" }),
  C("e1 cells selected, 2 ranges", { sel: cells([0, 0], [1, 1]), engine: shade }),
  C("e2 cells selected, 4 ranges, add row", { sel: cells([0, 0], [0, 2], [1, 1], [2, 0]) }),
  C("e4 cells selected by real Ctrl+clicks", { sel: d => { const s = d.defaultView.getSelection(); s.removeAllRanges(); const t = d.getElementById("t"); for (const [i, j] of [[0, 1], [2, 2]]) ctrlClick(d, t.rows[i].cells[j]); if (s.rangeCount !== 2) throw new Error("Ctrl+click made " + s.rangeCount + " ranges: " + selStr(d)); }, engine: shade }),
  C("e3 one cell selected", { sel: cells([1, 1]), engine: shade }),
];
return runAll(cases);
}
