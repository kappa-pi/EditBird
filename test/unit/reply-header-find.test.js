/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The forms below are written after what the Thunderbird 153 sources write (nsMsgCompose.cpp,
// mimedrft.cpp) and as an HTML parser reads them.

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/vendor/purify.min.js";
import "../../src/engine/css-text.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/sanitize.js";
import "../../src/engine/reply-header.js";

const { CS } = globalThis;
const { find, replace, build } = CS.replyHeader;
const { html: BLOCK } = build({ author: "Alex <alex@example.com>", subject: "Invented" });

// A detached <div> that holds the parsed body, as an engine gets its copy.
function copyOf(body) {
  const { window } = new JSDOM(`<!DOCTYPE html><html><head></head><body>${body}</body></html>`);
  const view = window.document.createElement("div");
  view.append(...[...window.document.body.childNodes].map((node) => node.cloneNode(true)));
  return view;
}

const QUOTE = "<blockquote type=\"cite\" cite=\"mid:sample@example.com\">"
  + "<div class=\"moz-cite-prefix\">Robin wrote:<br></div>"
  + "<blockquote type=\"cite\"><p class=\"note\">Older <b>text</b></p></blockquote>"
  + "<div class=\"moz-forward-container\">-------- Forwarded Message --------"
  + "<table class=\"moz-email-headers-table\"><tbody><tr><th>Subject: </th><td>old</td></tr></tbody></table>"
  + "</div></blockquote>";
const PREFIX = "<div class=\"moz-cite-prefix\">On 15/10/2026 14:17, Sam Sample wrote:<br></div>";
const SIGNATURE = "<div class=\"moz-signature\">-- <br>Alex</div>";

const REPLIES = {
  "reply above the quote": `<p><br></p>${PREFIX}${QUOTE}${SIGNATURE}`,
  "body text mode": `<br><br>${PREFIX}${QUOTE}`,
  "reply below the quote": `${PREFIX}${QUOTE}<br>${SIGNATURE}`,
  "signature above the quote": `<p><br></p>${SIGNATURE}<br>${PREFIX}${QUOTE}`,
  "the original-message line": "<div class=\"moz-cite-prefix\"><br><br>-------- Original Message --------"
    + `<br></div>${QUOTE}`,
  "Greek": `<div class="moz-cite-prefix">Στις 15/10/2026 2:17 μ.μ., ο/η Ελένη έγραψε:<br></div>${QUOTE}`,
};

test("reply: the line is found and replaced; the quote stays byte for byte", () => {
  for (const [name, body] of Object.entries(REPLIES)) {
    const view = copyOf(body);
    const quote = view.querySelector("blockquote").outerHTML;
    const signature = view.querySelector(".moz-signature")?.outerHTML;
    const line = view.querySelector(":scope > .moz-cite-prefix");
    const found = find(view);
    assert.equal(found.kind, "reply", name);
    assert.equal(found.prefix, line, name);
    assert.deepEqual(replace(view, BLOCK), { ok: true, root: view, reason: null }, name);
    assert.equal(view.querySelector("blockquote").outerHTML, quote, name);
    assert.equal(view.querySelector(".moz-signature")?.outerHTML, signature, name);
    assert.equal(line.outerHTML, `<div class="moz-cite-prefix">${BLOCK}<br></div>`, name);
    // only the line changed
    const expected = copyOf(body);
    expected.querySelector(":scope > .moz-cite-prefix").innerHTML = `${BLOCK}<br>`;
    assert.equal(view.innerHTML, expected.innerHTML, name);
  }
});

const ROWS = (names) => "<table cellpadding=\"0\" cellspacing=\"0\" border=\"0\" class=\"moz-email-headers-table\">"
  + names.map((n) => `<tr><th valign="BASELINE" align="RIGHT" nowrap>${n}: </th><td>x</td></tr>`).join("")
  + "</table>";
const DELIMITER = "-------- Forwarded Message --------";
const ORIGINAL = "<html><head><meta charset=\"UTF-8\"></head><body text=\"#000000\"><p>The <b>original</b></p>"
  + `${PREFIX}<blockquote type="cite">deeper</blockquote>`
  + `<div class="moz-forward-container">${DELIMITER}${ROWS(["Subject", "From"])}<br></div></body></html>`;
const forwarded = (table, delimiter = DELIMITER) => "<div class=\"moz-forward-container\"><br><br>"
  + `${delimiter}${table}\r\n<br><br>${ORIGINAL}</div>`;

// The three settings of View > Headers give three lengths of table.
const FORWARDS = {
  "normal headers": forwarded(ROWS(["Subject", "Date", "From", "To", "CC"])),
  "brief headers": forwarded(ROWS(["Subject", "From"])),
  "all headers": forwarded(ROWS(["Return-Path", "Received", "Message-ID", "From", "To", "Subject"])),
  "Greek": forwarded(ROWS(["Θέμα", "Από", "Προς"]), "-------- Προωθημένο μήνυμα --------"),
  "signature above": `<br>${SIGNATURE}${forwarded(ROWS(["Subject"]))}`,
  "signature below": `${forwarded(ROWS(["Subject"]))}${SIGNATURE}`,
};

test("forward: line of dashes and table give way; the forwarded content stays byte for byte", () => {
  for (const [name, body] of Object.entries(FORWARDS)) {
    const view = copyOf(body);
    const container = view.querySelector(".moz-forward-container");
    const table = container.querySelector(":scope > table");
    const after = () => {
      const all = container.innerHTML;
      return all.slice(all.indexOf("\n<br><br>"));
    };
    const rest = after();
    const found = find(view);
    assert.equal(found.kind, "forward", name);
    assert.equal(found.prefix, table, name);
    assert.equal(found.last, table, name);
    assert.match(found.first.textContent, /^-------- .* --------$/, name);
    assert.equal(replace(view, BLOCK).root, view, name);
    assert.equal(after(), rest, name);
    assert.ok(container.innerHTML.startsWith(`<br><br>${BLOCK}\n<br><br>`), name);
    assert.equal(view.querySelector(".moz-signature")?.outerHTML,
      copyOf(body).querySelector(".moz-signature")?.outerHTML, name);
  }
});

test("a line without dashes before the table is kept", () => {
  const view = copyOf(forwarded(ROWS(["Subject"]), "Forwarded below"));
  assert.equal(find(view).first.localName, "table");
  replace(view, BLOCK);
  assert.ok(view.firstChild.innerHTML.startsWith("<br><br>Forwarded below<table "));
});

test("the root may be the element itself", () => {
  for (const [body, selector, kind] of [
    [`${PREFIX}`, ".moz-cite-prefix", "reply"],
    [forwarded(ROWS(["Subject"])), ".moz-forward-container", "forward"],
  ]) {
    const element = copyOf(body).querySelector(selector);
    element.remove();
    assert.equal(find(element).kind, kind);
    assert.equal(replace(element, BLOCK).root, element);
  }
});

test("nothing to replace: no header of its own, a changed one, a second run", () => {
  const nothing = {
    "new message": "<p>Hello</p>",
    "only a quote": QUOTE,
    "plain line typed by the writer": "On Monday, Sam wrote:<br>",
    "line already formatted": `<div class="moz-cite-prefix"><span>Sam wrote:</span></div>${QUOTE}`,
    "empty line": `<div class="moz-cite-prefix"><br></div>${QUOTE}`,
    "container without a table": `<div class="moz-forward-container">${DELIMITER}<br></div>`,
  };
  for (const [name, body] of Object.entries(nothing)) {
    const view = copyOf(body);
    const before = view.innerHTML;
    assert.equal(find(view), null, name);
    assert.deepEqual(replace(view, BLOCK), { ok: false, root: null, reason: "no-header" }, name);
    assert.equal(view.innerHTML, before, name);
  }
  for (const body of [...Object.values(REPLIES), ...Object.values(FORWARDS)]) {
    const view = replace(copyOf(body), BLOCK).root;
    assert.equal(find(view), null, body);
  }
});

test("a tree that is in a document is refused", () => {
  const { window } = new JSDOM(`${PREFIX}${QUOTE}`);
  const before = window.document.body.innerHTML;
  for (const root of [window.document.body, window.document]) {
    assert.equal(replace(root, BLOCK).reason, "connected");
  }
  assert.equal(window.document.body.innerHTML, before);
});

test("the first own line or container decides: a second run finds nothing, whatever comes later", () => {
  const block = (inner) => `<div class="moz-cite-prefix">${inner}</div>`;
  const table = ROWS(["Subject"]);
  const cases = {
    "two own reply lines": `${PREFIX}${QUOTE}<p>between</p>${PREFIX}${QUOTE}`,
    "a container after a stray </div>": `${forwarded(table)}after${forwarded(table)}`,
    "a reply line, then a container": `${PREFIX}${forwarded(table)}`,
    "a container, then a reply line": `${forwarded(table)}</div>${PREFIX}`,
    "two header tables": `<div class="moz-forward-container">${DELIMITER}${table}<br>${table}</div>`,
  };
  for (const [name, body] of Object.entries(cases)) {
    const view = copyOf(body);
    assert.equal(replace(view, BLOCK).ok, true, name);
    const once = view.innerHTML;
    assert.equal(find(view), null, name);
    assert.equal(replace(view, BLOCK).reason, "no-header", name);
    assert.equal(view.innerHTML, once, name);
  }
  assert.equal(find(copyOf(`${block(`${BLOCK}<br>`)}${QUOTE}${PREFIX}${QUOTE}`)), null, "replaced before");
  assert.equal(find(copyOf(cases["a reply line, then a container"])).kind, "reply");
});

test("a root that is no tree and html that is not safe are refused; the copy stays as it is", () => {
  const view = copyOf(`${PREFIX}${QUOTE}`);
  for (const root of [null, undefined, 5, "text", {}, [], { nodeType: 1 }, view.querySelector("p").firstChild]) {
    assert.equal(find(root), null);
    assert.deepEqual(replace(root, BLOCK), { ok: false, root: null, reason: "root" });
  }
  const before = view.innerHTML;
  for (const html of [null, undefined, 5, {}, "", " <br>", "<p></p>", "<script>alert(1)</script>",
    "text<img src=x onerror=alert(1)>", "<a href=\"javascript:alert(1)\">go</a>", "<style>p{}</style>text",
    "<iframe src=\"https://example.com/\"></iframe>text", "x".repeat(2000001), "<b>x</b>".repeat(501),
    `<a ${Array.from({ length: 20000 }, (_, i) => `a${i}`).join(" ")}>x</a>`,
    `<a b" c=" > " ${"a ".repeat(20000)}>x</a>`, "<".repeat(30000)]) {
    assert.equal(replace(view, html).reason, "html", String(html).slice(0, 40));
    assert.equal(view.innerHTML, before);
  }
  // a document without a window needs one from the caller
  const { window } = new JSDOM("");
  const inert = window.document.implementation.createHTMLDocument("");
  const holder = inert.createElement("div");
  holder.append(inert.importNode(copyOf(PREFIX).firstChild, true));
  assert.equal(replace(holder, BLOCK).reason, "sanitiser");
  assert.equal(replace(holder, BLOCK, { window }).ok, true);
  assert.equal(holder.innerHTML, `<div class="moz-cite-prefix">${BLOCK}<br></div>`);
});

test("the longest block build writes is still taken", () => {
  const people = Array.from({ length: 1000 }, () => "\"".repeat(100));
  const long = build({ author: people, recipients: people, ccList: people, subject: "\"".repeat(10000) });
  assert.ok(long.html.length > 1000000);
  const view = copyOf(`${PREFIX}${QUOTE}`);
  assert.equal(replace(view, long.html).ok, true);
  assert.equal(view.firstChild.querySelectorAll("b").length, 4);
});

test("a form whose fields are named like DOM properties does not stop the search", () => {
  const names = ["classList", "firstChild", "nextSibling", "parentNode", "children", "localName", "matches"];
  const form = `<form>${names.map((n) => `<input name="${n}">`).join("")}</form>`;
  for (const [body, kind] of [[`${form}${PREFIX}${form}${QUOTE}`, "reply"],
    [`${form}${forwarded(ROWS(["Subject"])).replace("<br><br>", form)}`, "forward"]]) {
    const view = copyOf(body);
    assert.equal(find(view).kind, kind);
    assert.equal(replace(view, BLOCK).ok, true);
    assert.equal(find(view), null);
  }
});

test("a document fragment, and deep nesting, are walked", () => {
  const view = copyOf(`${PREFIX}${QUOTE}`);
  const fragment = view.ownerDocument.createDocumentFragment();
  fragment.append(...view.childNodes);
  assert.equal(replace(fragment, BLOCK).root, fragment);
  const doc = view.ownerDocument;
  const outer = doc.createElement("div");
  let inner = outer;
  for (let i = 0; i < 2000; i++) inner = inner.appendChild(doc.createElement("div"));
  inner.append(copyOf(PREFIX).firstChild);
  assert.equal(find(outer).kind, "reply");
});
