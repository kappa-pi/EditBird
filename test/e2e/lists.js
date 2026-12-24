/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* eslint-disable no-undef, no-unused-vars */
// The door on lists and runs of blocks.

async function suite() {
const P = (t, s = "margin:0 0 8pt 0") => `<p style="${s}">${t}</p>`;
const L = '<ol id="l" start="3" type="A" style="margin-left:18pt;mso-list:l0"><li value="5" style="margin-bottom:3pt">one A</li><li>one B<ul style="list-style-type:square"><li>two A<ol type="i" start="4"><li>three A</li><li value="9">three <b>B</b></li></ol></li><li style="color:#c00000">two B</li></ul></li><li><p style="margin:0">one C para</p></li></ol>';
const L2 = '<ul id="k"><li>other</li></ul>';
const q = s => d => d.querySelector(s);
const listEdit = h => { const l = h.querySelector("ol,ul"), D = h.ownerDocument; // list attributes, item attributes, level change, new item
  l.setAttribute("start", "7"); l.setAttribute("type", "I"); l.setAttribute("style", "margin-left:36pt;list-style-type:upper-roman"); l.setAttribute("data-cs-style", "legal");
  for (const i of l.querySelectorAll("li")) i.setAttribute("style", (i.getAttribute("style") || "") + ";line-height:1.15"); l.children[0].removeAttribute("value");
  const u = l.querySelector("ul"); if (u) { u.setAttribute("style", "list-style-type:circle"); const n = D.createElement("li"); n.textContent = "new item"; u.appendChild(n); } };
const toUl = h => { const l = h.querySelector("ol"), u = h.ownerDocument.createElement("ul"); u.setAttribute("style", "list-style-type:disc"); u.append(...l.childNodes); l.replaceWith(u); };
const itemOnly = h => { h.querySelectorAll("li")[2].setAttribute("style", "color:#00b050"); };
const spacing = h => { for (const p of h.children) p.setAttribute("style", (p.getAttribute("style") || "") + ";margin-top:6pt;line-height:115%;mso-line-height-rule:exactly;text-indent:-18pt"); };
const toH2 = h => { for (const p of [...h.children]) { const x = h.ownerDocument.createElement("h2"); x.setAttribute("style", "color:#1f4e79"); x.append(...p.childNodes); p.replaceWith(x); } };
const toList = h => { const u = h.ownerDocument.createElement("ul"); for (const p of [...h.children]) { const i = h.ownerDocument.createElement("li"); i.append(...p.childNodes); u.append(i); p.remove(); } h.append(u); };
const keepLast = h => { const l = h.querySelector("ol"); l.setAttribute("start", "7"); };
const run = (a, b) => d => [d.getElementById(a), d.getElementById(b)];
const ps = (n, s) => Array.from({ length: n }, (_, i) => `<p id="p${i + 1}"${s ? ` style="${s}"` : ""}>para ${i + 1} text</p>`).join("");
const A = (name, o) => ({ name, prior: d => caretAt(d, "before", 3), sel: d => caretAt(d, "three A", 3), island: q("#l"), engine: listEdit, html: P("before") + L + P("after"), ...o });
const B = (name, o) => ({ name, prior: d => caretAt(d, "before", 3), sel: d => selText(d, "para 1", "para 2"), island: run("p1", "p2"), engine: spacing, html: P("before") + ps(2, "margin:0") + P("after"), ...o });
const R = (name, own, where, o) => ({ ...B(name), win: { reply: true }, html: undefined, setup: d => ownText(d, own, where), prior: d => caretAt(d, "2 text", 4), guard: quoteGuard, ...o });
const RL = (name, own, where, o) => R(name, own, where, { island: q("#l"), engine: listEdit, sel: d => caretAt(d, "three A", 3), prior: d => caretAt(d, "two B", 3), ...o });
return runAll([
  A("l1 three levels, all attributes"), A("l2 ol to ul", { engine: toUl }), A("l3 one item only", { engine: itemOnly }),
  A("l4 inner list as target", { island: d => d.querySelector("#l ul"), engine: itemOnly, sel: d => caretAt(d, "two B", 2) }),
  A("l5 selection over three items", { sel: d => selText(d, "one A", "three A") }),
  A("l6 in a table cell", { html: P("before") + "<table border=\"1\"><tbody><tr><td>" + L + "</td><td>k</td></tr></tbody></table>" + P("after") }),
  A("l7 in a cell between text", { html: P("before") + "<table border=\"1\"><tbody><tr><td>lead" + L + "tail</td><td>k</td></tr></tbody></table>" + P("after") }),
  A("l8 first in body", { html: L + P("before") }), A("l9 last in body", { html: P("before") + L }), A("l10 only child", { html: L, prior: d => caretAt(d, "two B", 2) }),
  A("l11 list, <br>", { html: P("before") + L + "<br>" }), A("l12 list, <br>, text", { html: P("before") + L + "<br>tail" }),
  A("l13 lists touching on both sides", { html: P("before") + L2 + L + L2.replace('"k"', '"k2"') + P("after") }),
  A("l14 same kind of list touching", { html: P("before") + "<ol id=\"k\"><li>other</li></ol>" + L + "<ol><li>third</li></ol>" + P("after") }),
  A("l14b list between two tables", { html: P("before") + "<table><tbody><tr><td>k</td></tr></tbody></table>" + L + "<table><tbody><tr><td>m</td></tr></tbody></table>" }),
  A("l14c list, <br>, list, end", { html: P("before") + L + "<br>" + L2 }), A("l14d list, <br>, empty paragraph", { html: P("before") + L + "<br><p><br></p>" }),
  A("l14e last item empty", { html: P("before") + L.replace(/<\/ol>$/, "<li><br></li></ol>") }), A("l14f list in a list in a cell, alone", { html: "<table><tbody><tr><td>before</td><td>" + L + "</td></tr></tbody></table>" }),
  A("l15 line breaks between the tags", { html: P("before") + L.replace(/></g, ">\n<") + P("after") }),
  B("p1 run of two paragraphs"), B("p2 run of three", { html: P("before") + ps(3) + P("after"), island: run("p1", "p3"), sel: d => selText(d, "para 1", "para 3") }),
  B("p3 one paragraph, caret", { island: run("p1", "p1"), sel: d => caretAt(d, "para 1", 3) }),
  B("p4 backward selection", { sel: d => { const s = d.defaultView.getSelection(); s.setBaseAndExtent(...at(d, "para 2", 4), ...at(d, "para 1", 2)); } }),
  B("p5 two paragraphs in a cell", { html: P("before") + "<table><tbody><tr><td>" + ps(2) + "</td><td>k</td></tr></tbody></table>" }),
  B("p6 three in a cell with a third left alone", { html: P("before") + "<table><tbody><tr><td>" + ps(3) + "</td><td>k</td></tr></tbody></table>" }),
  B("p7 last in body", { html: P("before") + ps(2) }), B("p8 all of the body", { html: ps(2), prior: d => caretAt(d, "2 text", 4) }),
  B("p9 to <h2>", { engine: toH2 }), B("p10 to a list", { engine: toList }), B("p11 empty paragraph in the run", { html: P("before") + '<p id="p1">para 1</p><p><br></p><p id="p2">para 2</p>' + P("after") }),
  B("p12 <div> blocks", { html: P("before") + '<div id="p1">para 1</div><div id="p2">para 2</div>' + P("after") }),
  B("p13 then <br>", { html: P("before") + ps(2) + "<br>" }), B("p14 span, link, picture inside", { html: P("before") + '<p id="p1">para 1 <a href="https://example.test/">link</a> <span style="font-size:14pt">big </span></p><p id="p2"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="5"> para 2</p>' + P("after") }),
  B("p15 ends with an empty paragraph", { html: P("before") + '<p id="p1">para 1</p><p>para 2</p><p id="p2"><br></p>' + P("after") }),
  B("p16 bare text lines", { html: P("before") + "para 1<br>para 2<br>" + P("after"), island: d => { const t = [...d.body.childNodes].filter(n => n.nodeType === 3); return [t[0], t[1]]; }, engine: h => { const p = h.ownerDocument.createElement("p"); p.setAttribute("style", "margin:6pt"); p.append(...h.childNodes); h.append(p); } }),
  R("r1 paragraphs above the prefix", ps(2), "top"), R("r2 paragraphs between prefix and quote", ps(2), "between"), R("r3 paragraphs above the signature", ps(2), "end"),
  R("r4 paragraphs, <br>, signature", ps(2) + "<br>", "end"), R("r5 one paragraph alone above the signature", ps(2), "end", { island: run("p2", "p2") }),
  R("r5b the run ends with an empty paragraph, signature", '<p id="p1">para 1</p><p>para 2 text</p><p id="p2"><br></p>', "end"),
  RL("r6 list above the prefix", P("own") + L, "top"), RL("r7 list between prefix and quote", L, "between"), RL("r8 list above the signature", L, "end"), RL("r9 list, <br>, signature", L + "<br>", "end"),
]);
}
