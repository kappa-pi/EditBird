/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* eslint-disable no-undef, no-unused-vars */
// Several door calls in a row, mixed with typing and native commands: undo all, redo all, each state
// exact; then undo half and go on.

async function suite() {
const T = '<table id="t"><tbody><tr><td style="padding:2pt">aa1</td><td>bb1</td></tr></tbody></table>', L = '<ol id="l"><li>one A</li><li>two B</li></ol>';
const win = await freshWin(), d = editorDoc(win), b = d.body, lines = []; b.innerHTML = '<p id="p">before text</p>' + T + L + "<p>after text</p>"; clearUndo(win);
const st = [b.innerHTML], sels = [selStr(d)], ok = (n, c, x) => lines.push((c ? "PASS " : "FAIL ") + n + (c ? "" : " " + JSON.stringify(x)));
const door = (id, e) => csEval(win, "return CS.door.replace(document.getElementById(arg)," + e + ")", id);
const steps = [
  async () => { caretAt(d, "aa1", 1); return door("t", "h=>{h.querySelector('td').setAttribute('style','background-color:#ddebf7')}"); },
  async () => { typeText(win, "typed"); },
  async () => { caretAt(d, "one A", 2); return door("l", "h=>{h.firstChild.setAttribute('style','list-style-type:upper-roman')}"); },
  async () => { selText(d, "before", "before"); win.goDoCommand("cmd_bold"); },
  async () => { caretAt(d, "after", 2); await sleep(50); return door("t", "h=>{const r=h.querySelector('tr');r.after(r.cloneNode(true))}"); },
  async () => { caretAt(d, "two B", 5); pressKey(win, "Enter"); },
  async () => { return door("p", "h=>{h.firstChild.setAttribute('style','line-height:115%')}"); },
];
for (const [i, f] of steps.entries()) { const r = await f(); await sleep(80); if (r) ok("step " + (i + 1) + " door", r.ok, r.diff); if (st.at(-1) === b.innerHTML) ok("step " + (i + 1) + " changed the message", false); st.push(b.innerHTML); sels.push(selStr(d)); }
const down = async (from, to) => { for (let i = from; i > to; i--) { cmd(win, "cmd_undo"); await sleep(30); ok("undo to state " + (i - 1), b.innerHTML === st[i - 1], sdiff(st[i - 1], b.innerHTML)); } };
const up = async (from, to) => { for (let i = from; i < to; i++) { cmd(win, "cmd_redo"); await sleep(30); ok("redo to state " + (i + 1), b.innerHTML === st[i + 1], sdiff(st[i + 1], b.innerHTML)); } };
await down(7, 0); ok("nothing left to undo", !editorOf(win).canUndo); await up(0, 7); ok("nothing left to redo", !editorOf(win).canRedo); await down(7, 3); await up(3, 5); await down(5, 2);
const r = await door("l", "h=>{h.firstChild.setAttribute('start','4')}"); ok("new door command after undo", r.ok, r.diff); const X = b.innerHTML; cmd(win, "cmd_undo"); await sleep(30); ok("undo it", b.innerHTML === st[2]); cmd(win, "cmd_redo"); await sleep(30); ok("redo it", b.innerHTML === X);
closeAll();
const passed = lines.filter(x => x.startsWith("PASS")).length, failed = lines.length - passed; lines.push(passed + " of " + lines.length + " pass");
return { lines, passed, failed };
}
