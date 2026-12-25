/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.sanitize.safe: nothing active is left, and nothing else is taken.

import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import "../../src/vendor/purify.min.js";
import "../../src/engine/css-text.js";
import "../../src/engine/sanitize.js";
import { HOSTILE } from "../fixtures/table-window/hostile.js";
import { EXCEL, GMAIL, HIDDEN, LIBRE, WORD } from "../fixtures/table-window/messages.js";
import { generator } from "../fixtures/table-window/tables.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const safe = (html, keepUrls) => CS.sanitize.safe(html, { window, keepUrls });
const bodyOf = (html) => new window.DOMParser().parseFromString(`<!DOCTYPE html><body>${html}`, "text/html").body;

const ACTIVE = "script, iframe, frame, frameset, object, embed, applet, param, base, meta, link, template, "
  + "noembed, noframes, portal, source, track, svg, noscript, audio, video, plaintext";
const CONTROLS = "form, input, button, select, optgroup, option, textarea";
// What is left that could act: a list of names, empty when nothing is.
function active(html) {
  const body = bodyOf(html), found = [...body.querySelectorAll(ACTIVE)].map((el) => el.localName);
  for (const el of body.querySelectorAll(CONTROLS)) {
    for (const name of ["action", "formaction", "src"]) if (el.getAttribute(name)?.trim()) found.push(`${el.localName} ${name}`);
  }
  for (const el of body.querySelectorAll("*")) {
    for (const { name, value } of el.attributes) {
      const compact = value.replace(/[^!-\uffff]/g, "").toLowerCase();
      if (/^on/i.test(name) || /^(srcdoc|http-equiv|autofocus)$/.test(name)) found.push(name);
      else if (/(href|src|action|background|data|poster|ping)$/.test(name) && !name.startsWith("data-")
        && /^(javascript|vbscript|file|blob):|^data:(?!image\/)/.test(compact)) {
        found.push(`${el.localName} ${name}=${compact.slice(0, 30)}`);
      }
    }
  }
  return found;
}
// The text of a cell without what a mail program would never show of it.
function textOf(cell) {
  const copy = cell.cloneNode(true);
  for (const el of copy.querySelectorAll("script, iframe, template, noembed, noframes, object, svg, style, table")) el.remove();
  return copy.textContent.match(/k\d+/g) ?? [];
}
const cellsOf = (html) => [...bodyOf(html).querySelectorAll("td, th")].map(textOf);

test("a table of the writer's own brings no mark of a quote, a reply line, a forwarded message or a signature", () => {
  const html = '<table class="grid"><tbody><tr><td class="moz-signature  mine"><blockquote type="CITE" cite="mid:a">q</blockquote></td>'
    + '<td class="Moz-Cite-Prefix"><ol type="a"><li class="a  b">x</li></ol><div class="moz-forward-container">f</div></td></tr></tbody></table>';
  const own = CS.sanitize.safe(html, { window, own: true });
  assert.equal(own.html, '<table class="grid"><tbody><tr><td class="mine"><blockquote cite="mid:a">q</blockquote></td>'
    + '<td><ol type="a"><li class="a  b">x</li></ol><div>f</div></td></tr></tbody></table>');
  assert.deepEqual(own.removed, [{ kind: "mark", name: "class", count: 3 }, { kind: "mark", name: "type", count: 1 }]);
  assert.deepEqual(own.refused, []);
  assert.equal(safe(html).html, html);
});

test("the hostile tables lose what is active and keep every cell with its text", () => {
  for (const html of HOSTILE) {
    const out = safe(html).html;
    assert.deepEqual(active(out), [], out);
    const wanted = [...new Set(html.match(/k\d+/g))];
    const texts = bodyOf(out).textContent;
    for (const k of wanted) assert.ok(texts.includes(k), `${k} lost in ${out}`);
    assert.equal(safe(out).html, out);
    assert.ok(safe(html).removed.length > 0);
  }
});

test("tables of other programs are not changed", () => {
  for (const html of [WORD, EXCEL, GMAIL, HIDDEN, LIBRE]) {
    const out = safe(html);
    assert.equal(out.html, bodyOf(html).innerHTML);
    assert.deepEqual(out.removed, []);
  }
});

test("hidden content, classes, styles, Office properties, comments, markers and style elements stay", () => {
  const html = '<table class="MsoTableGrid x" data-cs-table-style="grid" style="mso-yfti-tbllook:1184; position: relative">'
    + '<tbody><tr style="display:none" hidden=""><td x:num="3" data-other="1" id="a"><style>p{color:red}</style><!--[if gte mso 9]>v<![endif]-->'
    + '<p class="MsoNormal" style="mso-hide:all">a<o:p></o:p></p><a href="https://example.org/">l</a><a href="#there">h</a>'
    + '<img src="cid:a@b"><img src="data:image/png;filename=a%20b.png;base64,AAAA"><math><mi>x</mi></math></td></tr></tbody></table>';
  assert.equal(safe(html).html, bodyOf(html).innerHTML);
});

test("an address of the table that was read stays, one that could run does not", () => {
  const html = '<table><tbody><tr><td><img src="file:///tmp/a.png"><img src="imap://server/pic"><a href="page.html">r</a>'
    + '<a href="javascript:x()">j</a></td></tr></tbody></table>';
  const kept = safe(html, ["file:///tmp/a.png", "imap://server/pic", "page.html", "javascript:x()"]).html;
  assert.ok(kept.includes('src="file:///tmp/a.png"') && kept.includes('src="imap://server/pic"') && kept.includes('href="page.html"'), kept);
  assert.ok(!kept.includes("javascript:"));
  const bare = safe(html).html;
  assert.ok(!bare.includes("file:") && !bare.includes("imap:") && !bare.includes("page.html"), bare);
});

const refusedOf = (html, keepUrls) => safe(html, keepUrls).refused.map(({ kind, name }) => `${kind} ${name}`);
const inCell = (html) => `<table><tbody><tr><td>${html}</td></tr></tbody></table>`;
const same = (html, keepUrls) => {
  const out = safe(html, keepUrls);
  assert.equal(out.html, html);
  assert.deepEqual([out.removed, out.refused], [[], []]);
};

test("a picture written into the message stays, whatever its type", () => {
  for (const type of ["png", "jpeg", "gif", "bmp", "webp", "svg+xml", "avif", "x-icon", "vnd.microsoft.icon", "tiff", "heic", "jxl", "apng", "x-emf"]) {
    same(inCell(`<img src="data:image/${type};base64,AAAA" alt="p">`));
    same(`<table><tbody><tr><td background="data:image/${type};base64,AAAA">a</td></tr></tbody></table>`);
  }
  same(inCell('<img src="data:image/svg+xml,%3Csvg%20onload=x()%3E">'));
  same(inCell('<img src="cid:part1@example.org" srcset="data:image/png;base64,AAAA 2x">'), ["data:image/png;base64,AAAA 2x"]);
  same(inCell('<a href="file:///share/drawing.pdf">drawing</a>'), ["file:///share/drawing.pdf"]);
});

test("a picture whose address cannot stay is named", () => {
  assert.deepEqual(refusedOf(inCell('<img src="javascript:x()" alt="Site plan">')), ["picture Site plan"]);
  assert.deepEqual(refusedOf(inCell('<img src="data:text/html,x">')), ["picture data:text/html,x"]);
  assert.deepEqual(refusedOf(inCell('<img src="nowhere/a.png">')), ["picture nowhere/a.png"]);
  assert.deepEqual(refusedOf(inCell(`<img src="vbscript:${"y".repeat(100)}">`)), [`picture vbscript:${"y".repeat(51)}\u2026`]);
  assert.deepEqual(refusedOf(inCell('<a href="javascript:x()">l</a>')), []);
});

test("form controls stay when they have no address, other active content is named", () => {
  same(inCell('<form><input type="checkbox" checked=""> done <button type="button">b</button></form><select><option>one</option></select><textarea>t</textarea>'));
  assert.deepEqual(refusedOf(inCell('<form action="https://example.org/">f</form>')), ["content form"]);
  assert.deepEqual(refusedOf(inCell('<button formaction="https://example.org/">f</button><input type="image" src="https://example.org/a.png">')),
    ["content button", "content input"]);
  for (const html of ["<svg><circle r=\"5\"></circle></svg>", '<object data="x"><embed src="y">text</object>', "<video>no video</video>", "<audio></audio>"]) {
    assert.equal(refusedOf(inCell(html)).length, 1, html);
  }
  assert.deepEqual(refusedOf(inCell("<script>x()</script><iframe></iframe><noscript>n</noscript>")), []);
});

test("empty lines at the start of preformatted text stay, however often it is written and read", () => {
  for (const tag of ["pre", "textarea", "listing"]) {
    for (const n of [0, 1, 2, 5, 6, 20]) {
      const body = bodyOf(inCell(`<${tag}></${tag}>`));
      body.querySelector(tag).textContent = `${"\n".repeat(n)}code`;
      let html = CS.sanitize.markup(body, true);
      for (let round = 0; round < 8; round += 1) {
        const out = safe(html).html;
        assert.equal(out, html);
        const next = bodyOf(out).querySelector("table");
        assert.equal(next.querySelector(tag).textContent, `${"\n".repeat(n)}code`, `${tag} ${n}`);
        html = CS.sanitize.markup(next);
      }
    }
  }
});

test("a paragraph that holds a table is read as the message reads it", () => {
  same(inCell("<p>lead<table><tbody><tr><td>in</td></tr></tbody></table>tail</p>"));
});

test("a table that loses a cell when it is parsed again is not taken", () => {
  let parses = 0;
  class Losing extends window.DOMParser {
    parseFromString(html, type) {
      const doc = super.parseFromString(html, type);
      if ((parses += 1) > 1) doc.querySelector("td")?.remove();
      return doc;
    }
  }
  const html = "<table><tbody><tr><td>a<script>x()</script></td><td>b</td></tr></tbody></table>";
  assert.equal(CS.sanitize.safe(html, { window: { DOMParser: Losing } }).html, null);
  assert.ok(safe(html).html.includes("<td>a</td><td>b</td>"));
});

test("the elements after a table come through", () => {
  assert.equal(safe("<table><tbody><tr><td>a</td></tr></tbody></table><p><br></p>").html,
    "<table><tbody><tr><td>a</td></tr></tbody></table><p><br></p>");
});

test("2,500 random hostile tables: nothing active is left and every cell is there with its text", () => {
  const rng = generator(20261225);
  const addresses = ["javascript:alert(1)", " JAVASCRIPT:x()", "java\tscript:x", "vbscript:x", "file:///example/x", "blob:x",
    "data:text/html,<script>x()</script>", "data:image/svg+xml,<svg onload=x()>", "&#106;avascript:x"];
  const events = ["onclick", "onerror", "onload", "onmouseover", "ONFOCUS", "onbegin", "ontoggle"];
  const bits = [
    () => `<script>alert(${rng.int(0, 9)})</script>`,
    () => `<a href="${rng.pick(addresses)}">link</a>`,
    () => `<img src="${rng.pick(addresses)}" ${rng.pick(events)}="x()">`,
    () => `<span ${rng.pick(events)}="x()">s</span>`,
    () => `<iframe src="${rng.pick(addresses)}">i</iframe>`,
    () => `<object data="${rng.pick(addresses)}">o</object><embed src="${rng.pick(addresses)}">`,
    () => `<form action="${rng.pick(addresses)}"><button formaction="${rng.pick(addresses)}">b</button></form>`,
    () => `<svg ${rng.pick(events)}="x()"><a xlink:href="${rng.pick(addresses)}">t</a></svg>`,
    () => `<math><mtext ${rng.pick(events)}="x()"><mi href="${rng.pick(addresses)}">m</mi></mtext></math>`,
    () => `<meta http-equiv="refresh" content="0;url=${rng.pick(addresses)}"><base href="${rng.pick(addresses)}">`,
    () => `<video poster="${rng.pick(addresses)}" autoplay><source src="${rng.pick(addresses)}">v</video>`,
    () => `<noscript><p title="</noscript><img src=x ${rng.pick(events)}=x()>">n</p></noscript>`,
    () => `<math><mtext><table><mglyph><style><img src=x ${rng.pick(events)}=x()></style></mglyph></table></mtext></math>`,
    () => `<template><img src=x ${rng.pick(events)}="x()"></template>`,
    () => `<textarea></textarea><select><option ${rng.pick(events)}="x()">p</option></select>`,
  ];
  const attributes = () => [
    rng.chance(0.3) ? ` ${rng.pick(events)}="x()"` : "",
    rng.chance(0.2) ? ` background="${rng.pick(addresses)}"` : "",
    rng.chance(0.2) ? ' style="display:none"' : "",
    rng.chance(0.1) ? " hidden" : "",
  ].join("");
  let bad = 0;
  for (let n = 0; n < 2500; n += 1) {
    let k = 0;
    const rows = Array.from({ length: rng.int(1, 4) }, () => `<tr${attributes()}>${Array.from({ length: rng.int(1, 4) }, () => {
      const extra = Array.from({ length: rng.int(0, 3) }, () => rng.pick(bits)()).join("");
      const tag = rng.chance(0.2) ? "th" : "td";
      return `<${tag}${attributes()}>k${k++} ${extra}</${tag}>`;
    }).join("")}</tr>`);
    const html = `<table${attributes()}><tbody>${rows.join("")}</tbody></table>`;
    const out = safe(html).html;
    const left = out === null ? ["never settled"] : active(out);
    const before = cellsOf(html).filter((t) => t.length), after = out === null ? [] : cellsOf(out).filter((t) => t.length);
    if (left.length || JSON.stringify(before) !== JSON.stringify(after)) {
      bad += 1;
      if (bad < 4) console.error(html, "\n", out, left, before, after);
    }
  }
  assert.equal(bad, 0);
});
