/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CS, doc, body, BLOCK, generator, message } from "../fixtures/source/messages.js";

const text = (html, opts) => CS.source.toText(body(html).childNodes, opts);
const back = (made) => {
  const found = CS.source.fromText(made.text, made.folds, doc);
  assert.deepEqual(found.problems, []);
  return found.nodes;
};

// A second way to say what a reader sees, written apart from the engine: the tags with their
// attributes, and the text with runs of white space as one space, none of it next to a block or
// a <br>. It is looser than CS.source.same about double spaces; those are looked at below.
function seen(nodes) {
  const tokens = [];
  const visit = (node, preserved) => {
    if (node.nodeType === 3) {
      const last = tokens[tokens.length - 1];
      if (last?.text !== undefined) last.text += node.data;
      else if (node.data) tokens.push({ text: node.data, preserved });
    } else if (node.nodeType === 8) {
      tokens.push({ other: `<!--${node.data}-->` });
    } else {
      const name = node.localName;
      const attrs = [...node.attributes].map((a) => `${a.name}=${JSON.stringify(a.name === "style"
        ? a.value.replace(/\s*\n\s*/g, " ") : a.value)}`).sort().join(" ");
      const edge = BLOCK.test(name) || name === "br";
      tokens.push({ other: `<${name} ${attrs}>`, edge });
      for (const child of node.childNodes) visit(child, preserved || name === "pre" || name === "style");
      tokens.push({ other: `</${name}>`, edge });
    }
  };
  for (const node of nodes) visit(node, false);
  const loose = (t) => t.text !== undefined && !t.preserved;
  for (const t of tokens) if (loose(t)) t.text = t.text.replace(/[ \t\r\n]+/g, " ");
  const skip = (t) => t.other?.startsWith("<!--") || /^<\/?(style|meta)\b/.test(t.other ?? "") || (loose(t) && t.text.trim() === "");
  const atEdge = (i, step) => {
    let k = i + step;
    while (tokens[k] && skip(tokens[k])) k += step;
    return !tokens[k] || !!tokens[k].edge;
  };
  const out = tokens.map((t, i) => {
    if (!loose(t)) return t.other ?? t.text;
    let s = t.text;
    if (atEdge(i, -1)) s = s.replace(/^ /, "");
    if (atEdge(i, 1)) s = s.replace(/ $/, "");
    return s;
  });
  return out.join("");
}

const words = (nodes) => nodes.map((n) => (n.nodeType === 8 ? "" : n.textContent)).join("").replace(/[ \t\r\n]+/g, "");
const textsOf = (node) => (node.nodeType === 3 ? [node.data] : node.nodeType === 8 ? []
  : node.localName === "br" ? ["\u0001"] : [...node.childNodes].flatMap(textsOf));
// Text inside paragraphs, with every space: only a line break may have become a space.
const paragraphs = (nodes) => nodes.flatMap((n) => (n.nodeType === 1
  ? [...(n.localName === "p" ? [n] : []), ...n.querySelectorAll("p")] : []))
  .map((p) => textsOf(p).map((t) => t.replace(/[ \t\r\n]*[\r\n][ \t\r\n]*/g, " ")).join("")
  // eslint-disable-next-line no-control-regex
  .replace(/[ \t\r\n]*\u0001[ \t\r\n]*/g, "\u0001").trim());

function roundTrips(source, what) {
  const nodes = [...source.childNodes];
  const made = CS.source.toText(nodes);
  const again = back(made);
  assert.equal(seen(again), seen(nodes), what);
  assert.ok(CS.source.same(nodes, again), what);
  assert.equal(words(again), words(nodes), what);
  assert.deepEqual(paragraphs(again), paragraphs(nodes), what);
  // the same text again, so a second round changes nothing
  assert.equal(CS.source.toText(again).text, made.text, what);
  return made;
}

test("one block per line, lists and tables indented, a paragraph on one line", () => {
  const made = text('<p>one <b>two</b><br>three</p>\n<ul><li>a<ul><li>b</li></ul></li></ul>'
    + '<table><tbody><tr><td>c</td></tr></tbody></table>');
  assert.equal(made.text, [
    "<p>one <b>two</b><br>three</p>",
    "<ul>", "  <li>", "    a", "    <ul>", "      <li>b</li>", "    </ul>", "  </li>", "</ul>",
    "<table>", "  <tbody>", "    <tr>", "      <td>c</td>", "    </tr>", "  </tbody>", "</table>",
  ].join("\n"));
});

test("white space that shows is kept as it is", () => {
  const html = '<p>two  spaces <span> </span> <i>x</i> <b>y</b>&nbsp; z</p><pre>\n\n  a\t\n  b \n</pre>'
    + '<div style="white-space: pre-wrap">  c\nd  </div>';
  const made = text(html);
  assert.match(made.text, /<p>two {2}spaces <span> <\/span> <i>x<\/i> <b>y<\/b>&nbsp; z<\/p>/);
  const nodes = back(made);
  assert.equal(nodes[1].previousSibling?.localName, "p");
  assert.equal(nodes.find((n) => n.localName === "pre").textContent, "\n  a\t\n  b \n");
  assert.equal(nodes.find((n) => n.localName === "div").textContent, "  c\nd  ");
});

test("a line break inside a paragraph is written as one space", () => {
  const made = text("<p class=MsoNormal>Dear all,\nplease see\r\n below.</p>");
  assert.equal(made.text, '<p class="MsoNormal">Dear all, please see below.</p>');
});

test("what would be read otherwise is written as an entity", () => {
  const source = body("<p></p>");
  source.firstChild.textContent = "a < b & c > d \u00a0\u200b";
  source.firstChild.setAttribute("title", 'say "x" &amp;\nnext');
  const made = CS.source.toText(source.childNodes);
  assert.equal(made.text,
    '<p title="say &quot;x&quot; &amp;amp;&#10;next">a &lt; b &amp; c &gt; d &nbsp;&#x200B;</p>');
  const [p] = back(made);
  assert.equal(p.textContent, source.firstChild.textContent);
  assert.equal(p.getAttribute("title"), source.firstChild.getAttribute("title"));
  const pre = body("<pre></pre>");
  pre.firstChild.textContent = "a\r\nb\r";
  const kept = CS.source.toText(pre.childNodes);
  assert.equal(kept.text, "<pre>a&#13;\nb&#13;</pre>");
  assert.equal(back(kept)[0].textContent, "a\r\nb\r");
});

test("data: addresses, long values, long comments and style sheets are folded", () => {
  const data = `data:image/png;base64,${"A".repeat(65536)}`;
  const long = `font-family: ${"x".repeat(1200)}`;
  const source = body(`<p><img src="${data}"><img src="${data}"><span style="${long}">a</span></p>`
    + `<!--${"c".repeat(1500)}--><style>${"p{}".repeat(500)}</style>`
    + '<p><img src="data:image/gif;base64,R0lGOD=="></p>');
  const made = CS.source.toText(source.childNodes);
  assert.ok(made.text.includes('<img src="data:image/png;base64,…[fold 1, 48 kB]">'));
  assert.equal(made.folds.length, 4); // the same picture twice is one fold
  assert.ok(made.text.length < 500);
  assert.ok(made.text.includes("data:image/gif;base64,R0lGOD==")); // a short one stays
  const nodes = back(made);
  assert.equal(nodes[0].querySelectorAll("img")[1].getAttribute("src"), data);
  assert.equal(nodes[0].querySelector("span").getAttribute("style"), long);
  assert.equal(nodes[1].data.length, 1500);
  assert.equal(nodes[2].textContent.length, 1500);
  assert.ok(CS.source.same(source.childNodes, nodes));
});

test("the limits of folding are options", () => {
  const made = text('<p title="abcdefghij"><img src="data:image/gif;base64,R0lGOD=="></p>', { foldLimit: 5, dataLimit: 5 });
  assert.equal(made.folds.length, 2);
  assert.ok(CS.source.same(body('<p title="abcdefghij"><img src="data:image/gif;base64,R0lGOD=="></p>').childNodes, back(made)));
});

const PICTURE = `<p>ab</p>\n<p><img src="data:image/png;base64,${"A".repeat(4000)}"></p>`;

test("a stand-in that was changed is a problem with line and column, never a guess", () => {
  const made = text(PICTURE);
  const [fold] = made.folds;
  const line = made.text.split("\n")[1];
  const column = line.indexOf("…") + 1;
  const bad = (change) => CS.source.fromText(made.text.replace(fold.standIn, change), made.folds, doc);
  const cases = {
    "another number": fold.standIn.replace("fold 1", "fold 2"),
    "another size": fold.standIn.replace("3 kB", "4 kB"),
    "another kind of picture": fold.standIn.replace("png", "gif"),
    "no closing bracket": fold.standIn.replace("]", ""),
    "no dots": fold.standIn.replace("…", ""),
    "no brackets": fold.standIn.replace(/[[\]]/g, ""),
    "nothing but the dots": "data:image/png;base64,…",
    "something behind it": `${fold.standIn}x`,
  };
  for (const [what, change] of Object.entries(cases)) {
    const found = bad(change);
    assert.equal(found.nodes, null, what);
    assert.equal(found.problems.length, 1, `${what}: ${JSON.stringify(found.problems)}`);
    assert.equal(found.problems[0].line, 2, what);
    assert.ok(Math.abs(found.problems[0].column - column) <= 30, what);
  }
  assert.match(bad(cases["another number"]).problems[0].message, /no fold 2/);
  assert.deepEqual(bad(fold.standIn).problems, []);
});

test("a stand-in outside a whole value is a problem", () => {
  const made = text(PICTURE);
  const found = CS.source.fromText(`${made.text}\n<p>${made.folds[0].standIn}</p>`, made.folds, doc);
  assert.deepEqual([found.nodes, found.problems[0].line], [null, 3]);
  assert.match(found.problems[0].message, /whole attribute value/);
});

test("a stand-in may be copied or removed", () => {
  const made = text(PICTURE);
  const twice = CS.source.fromText(`${made.text}${made.text}`, made.folds, doc);
  assert.equal(twice.nodes.filter((n) => n.localName === "p").length, 4);
  assert.deepEqual(CS.source.fromText("<p>ab</p>", made.folds, doc).problems, []);
});

test("text of the message that looks like a stand-in comes back as it was", () => {
  const source = body('<p title="…[fold 1, 3 kB]">see …[fold 1, 3 kB] and [fold 2] or … fold</p><!--…[fold 9, 1 B]-->');
  const made = CS.source.toText(source.childNodes);
  const nodes = back(made);
  assert.ok(CS.source.same(source.childNodes, nodes), made.text);
});

test("nothing in the parsed text is loaded or run", () => {
  const found = CS.source.fromText('<img src="https://example.com/a.png" onerror="x()">', [], doc);
  assert.equal(found.nodes[0].ownerDocument.defaultView, null);
});

test("the same DOM: only white space that never shows may differ", () => {
  const same = (a, b) => CS.source.same(body(a).childNodes, body(b).childNodes);
  assert.ok(same("<p>a</p><p>b</p>", "\n<p>\n  a\n</p>\n\n<p>b </p>\n"));
  assert.ok(same("<ul><li>a</li></ul>", "<ul>\n  <li>a</li>\n</ul>"));
  assert.ok(same("<div>a<br>b</div>", "<div>a<br>\n  b</div>"));
  assert.ok(same('<p a="1" b="2">x y</p>', '<p b="2" a="1">x\ny</p>'));
  assert.ok(!same("<p><b>a</b> <i>b</i></p>", "<p><b>a</b><i>b</i></p>"));
  assert.ok(!same("<p>a  b</p>", "<p>a b</p>"));
  assert.ok(!same("<p>a b</p>", "<p>ab</p>"));
  assert.ok(!same("<pre>a\nb</pre>", "<pre>a b</pre>"));
  assert.ok(!same('<p style="white-space: pre"> a</p>', '<p style="white-space: pre">a</p>'));
  assert.ok(!same('<div style="display: inline">a</div> <div style="display: inline">b</div>',
    '<div style="display: inline">a</div><div style="display: inline">b</div>'));
  assert.ok(!same("<p>a</p>", '<p class="x">a</p>'));
  assert.ok(!same("<p>a</p><!--x-->", "<p>a</p><!--y-->"));
});

for (const name of ["received-word", "received-excel", "received-ppttext"]) {
  test(`round trip of ${name}.html`, async () => {
    const html = await readFile(new URL(`../clips/${name}.html`, import.meta.url), "utf8");
    const parsed = new doc.defaultView.DOMParser().parseFromString(html, "text/html");
    roundTrips(parsed.body, name);
  });
}

for (const name of ["word.keep", "word.merge", "excel.keep", "excel.merge"]) {
  test(`round trip of the pasted form ${name}.html`, async () => {
    const html = await readFile(new URL(`../expected/${name}.html`, import.meta.url), "utf8");
    roundTrips(body(html), name);
  });
}

test("round trip of an Outlook reply", async () => {
  const html = await readFile(new URL("../fixtures/source/reply.html", import.meta.url), "utf8");
  roundTrips(body(html), "reply");
});

test("random messages come back the same (600 of them)", () => {
  for (let seed = 1; seed <= 600; seed += 1) {
    roundTrips(message(generator(seed)), `seed ${seed}`);
  }
});

test("a DOM that HTML cannot write comes back as the parser reads it", () => {
  const source = body("<p>a</p>");
  source.firstChild.append(doc.createElement("div"));
  const nodes = back(CS.source.toText(source.childNodes));
  assert.ok(!CS.source.same(source.childNodes, nodes));
});

test("characters for private use in the message are never taken for a stand-in", () => {
  const mark = "\ue0000\ue000", old = "\ue0000\ue001";
  const root = body(`<p><img src="data:image/png;base64,${"iVBORw0KGgo".repeat(40)}"><a href="${mark}" title="${old}">x</a></p><!--${old}--><!--${mark}-->`);
  const made = CS.source.toText(root.childNodes);
  assert.equal(made.folds.length, 1);
  const back = CS.source.fromText(made.text, made.folds, doc);
  assert.deepEqual(back.problems, []);
  assert.ok(CS.source.same(root.childNodes, back.nodes));
  // written as a number in the text
  const typed = CS.source.fromText(made.text.replace(old, "&#xE000;0&#57344;"), made.folds, doc);
  assert.equal(typed.nodes[0].querySelector("a").title, mark);
  // every one of them in use: refused, not guessed
  const all = Array.from({ length: 0xf8ff - 0xe000 + 1 }, (_, i) => String.fromCharCode(0xe000 + i)).join("");
  const refused = CS.source.fromText(`${made.text}${all}`, made.folds, doc);
  assert.equal(refused.nodes, null);
  assert.match(refused.problems[0].message, /private use/);
});

test("a name or a typed text that looks like a stand-in is no problem", () => {
  const root = body('<p x\u2026fold="1">a</p><x\u2026fold>b</x\u2026fold>');
  const made = CS.source.toText(root.childNodes);
  const back = CS.source.fromText(made.text, made.folds, doc);
  assert.deepEqual(back.problems, []);
  assert.ok(CS.source.same(root.childNodes, back.nodes));
  const typed = CS.source.fromText("<p>see [fold 3] and \u2026 fold, or \u2026[fold 1, 3 B]</p>", [], doc);
  assert.equal(typed.nodes[0].textContent, "see [fold 3] and \u2026 fold, or \u2026[fold 1, 3 B]");
  // in a value it would be lost, so it is one; the message says how to write it
  const value = CS.source.fromText('<p title="\u2026 fold">x</p>', [], doc);
  assert.match(value.problems[0].message, /&#102;old/);
  assert.equal(CS.source.fromText('<p title="\u2026 &#102;old">x</p>', [], doc).nodes[0].title, "\u2026 fold");
});

test("comments and style sheets that HTML cannot write are folded", () => {
  const root = body("<p>a</p><p>b</p>");
  const style = doc.createElement("style");
  style.textContent = "p{}</style><p>c";
  root.firstChild.after(style, ...[">x", "->x", "x--!><img src=x onerror=1>", "x-->y", "x<!-"].map((s) => doc.createComment(s)));
  const made = CS.source.toText(root.childNodes);
  assert.equal(made.folds.length, 6);
  const back = CS.source.fromText(made.text, made.folds, doc);
  assert.ok(CS.source.same(root.childNodes, back.nodes));
  const svg = body("<svg><style>a &lt;b&gt; {}</style></svg>");
  const again = CS.source.toText(svg.childNodes);
  assert.ok(CS.source.same(svg.childNodes, CS.source.fromText(again.text, again.folds, doc).nodes));
});
