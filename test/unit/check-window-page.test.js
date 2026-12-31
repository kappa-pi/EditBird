/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The page check.html with its script in jsdom, against a compose tab that follows the contract.

import assert from "node:assert/strict";
import test from "node:test";

import { composeTab, el, en, openPage, tick } from "../fixtures/check-window/page.js";

const $ = (page, selector) => page.document.querySelector(selector);
const $$ = (page, selector) => [...page.document.querySelectorAll(selector)];
const key = (page, target, name, more = {}) => {
  const event = new page.window.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more });
  target.dispatchEvent(event);
  return event;
};
const click = async (element) => {
  element.click();
  await tick(150);
};

// Every button has a name, every row of buttons one tab stop, and the arrows reach the others.
function checkControls(page) {
  for (const control of $$(page, "button, input, select, a[href]")) {
    assert.ok((control.getAttribute("aria-label") ?? control.textContent).trim(), control.outerHTML);
  }
  for (const row of $$(page, "[role=toolbar]")) {
    assert.ok(row.getAttribute("aria-label"));
    if (row.closest("[hidden]")) continue;
    const buttons = [...row.querySelectorAll("button:not([hidden])")];
    assert.equal(buttons.filter((b) => b.tabIndex === 0).length, 1, row.outerHTML);
    buttons.find((b) => b.tabIndex === 0).focus();
    const reached = new Set();
    for (let i = 0; i < buttons.length; i += 1) {
      reached.add(page.document.activeElement);
      key(page, page.document.activeElement, "ArrowRight");
    }
    assert.equal(reached.size, buttons.length, row.outerHTML);
  }
}

test("the page lists the report, names its controls and keeps the keyboard", async () => {
  const tab = composeTab();
  const page = await openPage(tab);
  assert.deepEqual(page.sent[0], [7, { cs: "checkWin.read" }]);
  assert.deepEqual(page.removed, ["opening:https://extension.invalid/ui/check/check.html?tab=7"]);
  assert.equal($(page, "h1").textContent, en.checkReportTitle.message);
  assert.match($(page, "#summary").textContent, /^Findings: \d+\. Will not arrive: \d+\..*102 kB\.$/);
  // every heading says how many findings its group has
  assert.deepEqual($$(page, "#list h2").map((h) => h.textContent.replace(/ \(\d+\)$/, "")), [en.checkReportWeightLost.message,
    en.checkReportWeightOutlook.message, en.checkReportWeightNote.message, en.checkReportSignature.message]);
  for (const h of $$(page, "#list h2")) assert.match(h.textContent, / \(\d+\)$/);
  assert.match($(page, "#summary").textContent, /In the signature: \d+\./);
  assert.equal($$(page, "#group-signature ~ ul button[data-do=fix], #group-signature ~ ul button[data-do=kind]").length, 0);
  assert.match($(page, "#fenced").textContent, /quoted and forwarded text: \d+\./);
  assert.equal(page.document.activeElement, $(page, "#list button"));
  checkControls(page);
  assert.equal($$(page, "img, iframe, link[href^=http]").length, 0);

  // up and down go from finding to finding
  const shows = $$(page, "#list button[data-do=show]");
  shows[0].focus();
  key(page, shows[0], "ArrowDown");
  assert.equal(page.document.activeElement, shows[1]);
  key(page, shows[1], "ArrowUp");
  assert.equal(page.document.activeElement, shows[0]);
});

test("Show, Fix, Fix all and Check again; the next finding gets the keyboard", async () => {
  const tab = composeTab();
  const page = await openPage(tab);
  await click($(page, "#list button[data-do=show]"));
  assert.equal(tab.log.at(-1).cs, "checkWin.show");
  assert.equal($(page, "#notice").textContent, en.checkWinShown.message);

  const fixes = () => $$(page, "#list button[data-do=fix]");
  const count = $$(page, "#list li").length;
  const place = $$(page, "#list li").indexOf(fixes()[0].closest("li"));
  fixes()[0].focus();
  await click(fixes()[0]);
  assert.equal(tab.log.at(-1).cs, "checkWin.fix");
  assert.ok($$(page, "#list li").length < count);
  assert.equal(page.document.activeElement, $$(page, "#list li")[place].querySelector("button"));
  assert.equal($(page, "#notice").textContent, en.checkWinFixed.message);
  checkControls(page);

  await click($(page, "#list button[data-do=kind]"));
  assert.equal(tab.log.at(-1).cs, "checkWin.fixAll");
  assert.equal(typeof tab.log.at(-1).index, "number");
  assert.equal($(page, "#fix-plain").hidden, false);
  await click($(page, "#fix-plain"));
  assert.deepEqual(Object.keys(tab.log.at(-1)), ["cs", "token"]);
  assert.ok($(page, "#fix-plain").hidden);
  $(page, "#again").focus();
  await click($(page, "#again"));
  assert.equal(tab.log.at(-1).cs, "checkWin.read");
  assert.equal(page.document.activeElement, $(page, "#again"));
});

test("the message changed: the question, its three answers, Escape and Enter", async () => {
  const tab = composeTab();
  const page = await openPage(tab);
  const type = () => tab.body.append(tab.body.ownerDocument.createTextNode(" x"));
  type();
  await click($(page, "#list button[data-do=fix]"));
  assert.equal($(page, "#ask").hidden, false);
  assert.equal(page.document.activeElement, $(page, "#ask-read"), "the harmless answer has the keyboard");
  assert.equal($(page, "#ask-apply").hidden, false);
  assert.equal($(page, "#list button").getAttribute("aria-disabled"), "true");
  checkControls(page);
  const escape = key(page, $(page, "#ask-read"), "Escape");
  assert.ok(escape.defaultPrevented);
  assert.equal($(page, "#ask").hidden, true);
  assert.equal(page.closed, 0);
  assert.equal($(page, "#list button").getAttribute("aria-disabled"), null);
  assert.ok(page.document.activeElement.closest("#list li"));

  await click($(page, "#list button[data-do=fix]"));
  await click($(page, "#ask-apply"));
  assert.equal(tab.log.at(-1).force, true);
  assert.equal($(page, "#ask").hidden, true);

  // "Fix all" with a finding that is not in the list: the question says how many
  tab.body.insertAdjacentHTML("beforeend", "<p style=\"color: red\">new</p>");
  await click($(page, "#fix-plain"));
  assert.equal($(page, "#ask-unseen").hidden, false);
  assert.equal($(page, "#ask-unseen").textContent, en.checkWinUnseen.message.replace("$1", "1"));
  key(page, $(page, "#ask-read"), "Escape");
  type();
  await click($(page, "#list button[data-do=fix]"));
  assert.ok($(page, "#ask-unseen").hidden);
  key(page, $(page, "#ask-read"), "Escape");

  // Enter away from a button checks again; a held key does nothing; Escape closes
  const sent = page.sent.length;
  key(page, page.document.body, "Enter");
  await tick(10);
  assert.equal(page.sent.length, sent + 1);
  assert.equal(page.sent.at(-1)[1].cs, "checkWin.read");
  assert.ok(key(page, $(page, "#again"), "Enter", { repeat: true }).defaultPrevented);
  assert.equal(key(page, $(page, "#again"), "Enter").defaultPrevented, false, "a button keeps its Enter");
  key(page, page.document.body, "Escape");
  assert.equal(page.closed, 1);
});

test("the question before the quoted text is changed: Cancel has the keyboard, and Fix makes it", async () => {
  const tab = composeTab('<p>a</p><blockquote type="cite"><style>@scope { p { color: red } }</style><p>quoted</p></blockquote>');
  const page = await openPage(tab), sent = page.sent.length;
  await click($(page, "#list button[data-do=fix]"));
  assert.deepEqual([$(page, "#ask").hidden, $(page, "#ask-text").textContent, $(page, "#ask-apply").textContent, $(page, "#ask-read").hidden],
    [false, en.checkWinAskQuote.message, en.checkReportFix.message, true]);
  assert.equal(page.document.activeElement, $(page, "#ask-cancel"));
  checkControls(page);
  key(page, $(page, "#ask-cancel"), "Escape");
  assert.deepEqual([$(page, "#ask").hidden, page.closed, page.sent.length], [true, 0, sent]);
  await click($(page, "#list button[data-do=fix]"));
  await click($(page, "#ask-apply"));
  assert.match(tab.body.innerHTML, /<p style="color: #ff0000">quoted/);
  assert.equal($(page, "#notice").textContent, en.checkWinFixed.message);
});

test("a message without findings, and one in plain text", async () => {
  const clean = await openPage(composeTab("<p>Γεια σας</p>"));
  assert.equal($(clean, "#none").textContent, en.checkReportNone.message);
  assert.equal($$(clean, "#list button").length, 0);
  assert.equal(clean.document.activeElement, $(clean, "#again"));
  assert.equal($(clean, "#fenced").hidden, true);

  const plain = await openPage(composeTab(), { send: () => ({ ok: false, error: "plain-text" }) });
  assert.equal($(plain, "#notice").textContent, en.checkWinPlainText.message);
  assert.equal($$(plain, "#list li").length, 0);

  const none = await openPage(composeTab(), { search: "" });
  assert.equal(none.sent.length, 0);
  assert.equal($(none, "#notice").textContent, en.checkWinGone.message);
});

test("a hostile answer is shown as text and never as markup", async () => {
  const bad = "<img src=https://tracker.invalid/x onerror=alert(1)><script>alert(2)</script>";
  const answer = {
    ok: true, token: bad, counts: { fenced: bad, bytes: bad },
    items: [{ id: bad, weight: bad, key: "checkReportFontUnsafe", subs: [bad], fix: { call: bad, path: bad, needs: bad } },
      { key: bad, subs: bad }, bad, null],
  };
  const page = await openPage(composeTab(), { send: (m) => (m.cs === "checkWin.read" ? answer : { ok: false, error: bad, key: bad }) });
  assert.equal($$(page, "img, script:not([src]), iframe").length, 0);
  assert.equal($$(page, "#list li").length, 2);
  assert.ok($(page, "#list li p").textContent.includes("<img src="));
  assert.equal($$(page, "#list li p")[1].textContent, en.checkWinUnknown.message);
  await click($(page, "#list button[data-do=fix]"));
  assert.equal($(page, "#notice").textContent, en.checkWinFailed.message);
  checkControls(page);
});

test("working is shown after a while; the background page can ask to read again; Greek", async () => {
  const tab = composeTab();
  let release;
  const page = await openPage(tab, {
    language: "el",
    send: (m) => (m.cs === "checkWin.show" ? new Promise((r) => { release = r; }) : tab.answer(m)),
  });
  assert.equal($(page, "h1").textContent, el.checkReportTitle.message);
  assert.equal(page.document.documentElement.lang, "el");
  $(page, "#list button[data-do=show]").click();
  await tick(50);
  assert.equal($(page, "#working").textContent, "");
  await tick(350);
  assert.equal($(page, "#working").textContent, el.checkWinWorking.message);
  release({ ok: true });
  await tick(10);
  assert.equal($(page, "#working").textContent, "");

  const sent = page.sent.length;
  assert.equal(page.listeners[0]({ cs: "checkWin.again", tab: 8 }), undefined);
  assert.equal(page.listeners[0]({ cs: "shortcut" }), undefined);
  await page.listeners[0]({ cs: "checkWin.again", tab: 7 });
  await tick(10);
  assert.equal(page.sent.length, sent + 1);
});
