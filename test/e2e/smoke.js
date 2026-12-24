/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The add-on installs, its compose scripts load, and a compose window takes typed text.
/* eslint-disable no-undef, no-unused-vars */
async function suite() {
  const t = checker();
  const win = await freshWin();
  t.ok("compose scripts loaded", await csEval(win, "return !!(CS.cssText && CS.sanitize && CS.out)"));
  typeText(win, "hello");
  await sleep(100);
  t.ok("typed text arrives", editorDoc(win).body.textContent.includes("hello"), bodyHTML(win));
  const probe = "return {bold: document.queryCommandEnabled('bold'), strike: document.queryCommandEnabled('strikeThrough'), css: document.queryCommandState('styleWithCSS'), body: document.body.outerHTML.slice(0, 300), editable: document.body.isContentEditable, designMode: document.designMode, ranges: getSelection().rangeCount}";
  t.note("html window " + JSON.stringify(await csEval(win, probe)));
  const plain = await freshWin({ plain: true });
  t.note("plain-text window " + JSON.stringify(await csEval(plain, probe)));
  closeAll();
  return t.result();
}
