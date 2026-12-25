/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* eslint-disable no-undef, no-unused-vars */
// The door against every neighbour: kinds of island x what stands before x what follows x the
// parent. One window; result, number of undo steps and undo compared exactly.
// arg {wraps: [...]} runs only these parents, arg {show: n} prints more failures.

async function suite() {
const Q = '<blockquote type="cite">q</blockquote>', PX = '<div class="moz-cite-prefix">x wrote:<br></div>', SG = '<div class="moz-signature">sig</div>', K = '<table><tbody><tr><td>k</td></tr></tbody></table>';
const kinds = { table: '<table id="t"><tbody><tr><td>x</td></tr></tbody></table>', list: '<ol id="t" start="3"><li>x</li><li>y</li></ol>', para: '<p id="t">x</p>', empty: '<p id="t"><br></p>', emptycell: '<table id="t"><tbody><tr><td></td><td>x</td></tr><tr><td></td><td></td></tr></tbody></table>' };
const pres = ["", "<p>b</p>", "lead", "lead<br>", "<p>b</p>\n", "<p>b</p><br>", "<p><br></p>", K, "<ul><li>u</li></ul>", Q, Q + "<p>b</p>", PX, "<hr>", "<b>lead</b>"];
const posts = ["", "<p>e</p>", "<br>", "<br><br>", "<br>tail", "<br>" + Q, "<br><p>e</p>", "<br><p>e</p><br>", "tail<p>e</p>", "<b>tail</b>", "\n<p>e</p>", "\n", K, "<ul><li>u</li></ul>", "<br><ul><li>u</li></ul>", "<p><br></p>", "<br><p><br></p>", PX + Q, "<br>" + PX + Q, "\n" + SG, "<br>" + SG, "<hr>"];
const wraps = { body: ["", ""], div: ["<p>1</p><div>", "</div>2"], cell: ["<table><tbody><tr><td>", "</td><td>r</td></tr></tbody></table>"], quote: ["<blockquote>", "</blockquote>"], item: ["<ul><li>", "</li><li>z</li></ul>"], font: ["<p>1</p><font color=\"red\">", "</font><p>2</p>"], span: ["<div><span><b>", "</b></span></div>"] };
const win = await freshWin(), d = editorDoc(win), n = {}, bad = [], edges = {}; let paused = Date.now(), steps = 0; const held = { expected: 0, refused: 0 };
for (const [wn, w] of Object.entries(wraps)) for (const [kn, T] of Object.entries(kinds)) { if (arg && arg.wraps && !arg.wraps.includes(wn)) continue; const k = wn + " / " + kn; n[k] = [0, 0, 0]; for (const a of pres) for (const z of posts) {
  if (wn !== "body" && (a + z).includes("moz-")) continue; // fences only at body level
  // five seconds without a pause, and the program asks about a slow script in a dialog that nobody answers
  if (Date.now() - paused > 250) { await sleep(10); paused = Date.now(); }
  d.body.innerHTML = w[0] + a + T + z + w[1]; clearUndo(win); const B0 = d.body.innerHTML;
  const r = Cu.evalInSandbox("(()=>{const t=document.getElementById('t');getSelection().collapse(t,0);try{return JSON.stringify(CS.door.replace(t,h=>{h.firstChild.setAttribute('data-new','1')}));}catch(e){return JSON.stringify({ok:false,diff:String(e)})}})()", contentScriptContext(win).cloneScope);
  const o = JSON.parse(r), got = d.body.innerHTML;
  if (["item", "font", "span"].includes(wn) && (a + z).includes(Q)) { // the island would grow over the quote: refused, nothing changes
    held.expected++;
    if (o.error === "fence" && got === B0 && !editorOf(win).canUndo) held.refused++; else bad.push(k + ": not refused: " + (a + "[T]" + z).replace(/\n/g, "\\n"));
    continue;
  } let want = B0.replace(/ id="t"/, "$& data-new=\"1\"");
  if (/start="3"/.test(T)) want = B0.replace('id="t" start="3"', 'id="t" start="3" data-new="1"');
  if (kn === "emptycell") want = want.replace(/<td><\/td>/g, "<td><br></td>");
  const nl = !!(o.edge && o.edge.addNl), same = got === want || (nl && got.length === want.length + 1 && got.replace(/\n/g, "") === want.replace(/\n/g, ""));
  let taken = 0; while (editorOf(win).canUndo && taken < 5) { editorOf(win).undo(1); taken++; } const u = taken === 1 && d.body.innerHTML === B0; if (taken === 1) steps++; n[k][2]++; const e = Object.keys(o.edge || {}).filter(x => o.edge[x]).map(x => x + "=" + o.edge[x]).join(" ") || "plain"; edges[e] = (edges[e] || 0) + 1;
  if (o.ok && same && u) n[k][nl ? 1 : 0]++; else bad.push(k + ": " + (a + "[T]" + z).replace(/\n/g, "\\n") + " => " + (o.ok ? "" : "door: " + JSON.stringify(o.diff) + " put back " + (o.messageRestored ?? "-") + " ") + (u ? "" : "UNDO WRONG (steps " + taken + ") ") + (same ? "" : got.replace(/\n/g, "\\n").slice(0, 260)));
} }
closeAll();
const sum = (test) => Object.entries(n).filter(([k]) => test(k)).reduce((x, [, v]) => x.map((y, i) => y + v[i]), [0, 0, 0]);
const four = sum((k) => !k.endsWith("emptycell")), cells = sum((k) => k.endsWith("emptycell"));
const text = (s) => "exact " + s[0] + " + newline " + s[1] + " of " + s[2];
const passed = four[0] + four[1] + cells[0] + cells[1];
return { lines: [...Object.entries(n).map(([k, v]) => (v[0] + v[1] === v[2] ? "PASS " : "FAIL ") + k + ": exact " + v[0] + ", exact plus one white-space text node " + v[1] + ", of " + v[2]), ...bad.slice(0, (arg && arg.show) || 25), "TOTAL table, list, para, empty: " + text(four), "TOTAL empty cells: " + text(cells), "refused because the island would grow over a quote, message and undo stack unchanged: " + held.refused + " of " + held.expected, "cases with exactly one undo step: " + steps + " of " + (four[2] + cells[2]), "edges used: " + JSON.stringify(edges)], passed: passed + held.refused, failed: bad.length, bad: bad.slice(0, 200) };
}
