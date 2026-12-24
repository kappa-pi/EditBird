/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { CS, doc, body, generator, message } from "../fixtures/source/messages.js";

const reply = await readFile(new URL("../fixtures/source/reply.html", import.meta.url), "utf8");
const kinds = (root) => CS.source.parts(root).map((p) => `${p.kind}${p.readOnly ? "*" : ""}`);
const label = (node) => node.id || (node.nodeType === 3 ? node.data : node.nodeName.toLowerCase());
const ends = (p) => [label(p.first), label(p.last)];
const whole = (root) => ({ first: root.firstChild, last: root.lastChild });
const textOf = (root, run = whole(root)) => CS.source.toText(CS.island.run(run.first, run.last));
const read = (made, text = made.text) => {
  const found = CS.source.fromText(text, made.folds, doc);
  assert.deepEqual(found.problems, []);
  return found.nodes;
};
// What Apply does with the list of changes, one entry after the other, on a copy.
function apply(root, entries) {
  for (const e of entries) {
    const nodes = e.nodes.map((n) => root.ownerDocument.importNode(n, true));
    if (e.kind === "insert") {
      if (e.where === "inside") root.append(...nodes);
      else e.anchor[e.where](...nodes);
      continue;
    }
    const old = CS.island.run(e.first, e.last);
    e.first.before(...nodes);
    for (const node of old) node.remove();
  }
}
const change = (root, text, made) => CS.source.change(root, whole(root), read(made, text));
const elements = (nodes) => nodes.filter((n) => n.nodeType === 1);
const fencedHtml = (root) => [...root.querySelectorAll(CS.island.FENCE)].map((n) => n.outerHTML);

// U2

test("the parts of a reply: own text, the prefix, the quote, the signature", () => {
  const root = body(reply);
  assert.deepEqual(kinds(root), ["own", "prefix*", "quote*", "signature*"]);
  const all = CS.source.parts(root);
  assert.equal(all[0].first, root.firstChild);
  assert.equal(all.at(-1).last, root.lastChild);
  // every node belongs to exactly one part
  assert.deepEqual(all.flatMap((p) => CS.island.run(p.first, p.last)), [...root.childNodes]);
});

test("a forwarded message, loose text and white space around a fence", () => {
  const root = body('\n<!--a--> loose<br>\n<div class="moz-forward-container" id="f">x</div>\n<p id="p">after</p>\n');
  assert.deepEqual(kinds(root), ["own", "forward*", "own"]);
  const all = CS.source.parts(root);
  assert.equal(all[0].first, root.firstChild);
  assert.deepEqual(ends(all[1]), ["f", "\n"]);
  assert.equal(all[2].last, root.lastChild);
});

test("a block that holds a fence is read-only and says so", () => {
  const root = body('<p>a</p><div id="w"><p>b</p><blockquote type="cite">q</blockquote></div>');
  const [, held] = CS.source.parts(root);
  assert.deepEqual([held.kind, held.readOnly, held.holds, held.first.id], ["quote", true, true, "w"]);
});

test("an empty message has no parts, white space alone is one own part", () => {
  assert.deepEqual(kinds(body("")), []);
  assert.deepEqual(kinds(body("\n")), ["own"]);
});

test("ownRun gives the own blocks around a block, and nothing inside a fence", () => {
  const root = body('<p id="a">a</p><p id="b"><b id="deep">b</b></p><blockquote type="cite"><p id="q">q</p></blockquote>'
    + '<p id="c">c</p>');
  const run = (id) => CS.source.ownRun(root, root.querySelector(`#${id}`));
  assert.deepEqual(ends(run("deep")), ["a", "b"]);
  assert.deepEqual(ends(run("c")), ["c", "c"]);
  assert.equal(run("q"), null);
  assert.deepEqual(ends(CS.source.ownRun(root)), ["a", "b"]);
});

test("without a block, ownRun skips a run that shows nothing", () => {
  const root = body('<p><br></p><div class="moz-cite-prefix">w</div><blockquote type="cite">q</blockquote><p id="r">reply</p>');
  assert.deepEqual(ends(CS.source.ownRun(root)), ["r", "r"]);
});

// U3

test("nothing edited gives null, also for the whole of a reply", () => {
  const root = body(reply);
  const made = textOf(root);
  assert.equal(CS.source.change(root, whole(root), read(made)), null);
  const own = CS.source.ownRun(root);
  assert.equal(CS.source.change(root, own, read(textOf(root, own))), null);
});

test("one edited block is the change", () => {
  const root = body("<p>one</p>\n<p>two</p>\n<p>three</p>");
  const made = textOf(root);
  const [found, ...more] = change(root, made.text.replace("two", "2"), made);
  assert.deepEqual([found.kind, more], ["own", []]);
  assert.equal(found.first, root.querySelectorAll("p")[1]);
  assert.equal(found.last, found.first);
  assert.deepEqual(found.nodes.map((n) => n.outerHTML), ["<p>2</p>"]);
});

test("a new block takes one neighbour with it, a removed one gives no nodes", () => {
  const root = body("<p>one</p><p>two</p>");
  const made = textOf(root);
  let [found] = change(root, `${made.text}\n<p>new</p>`, made);
  assert.equal(found.first, root.lastChild);
  assert.deepEqual(elements(found.nodes).map((n) => n.textContent), ["two", "new"]);
  [found] = change(root, `<p>new</p>\n${made.text}`, made);
  assert.deepEqual([found.first, found.last], [root.firstChild, root.firstChild]);
  [found] = change(root, "<p>one</p>", made);
  assert.deepEqual([found.first, found.nodes], [root.lastChild, []]);
});

test("something new next to a quote goes with an own block, or is put next to the quote", () => {
  const quote = '<blockquote type="cite">q</blockquote>';
  const insert = (html) => {
    const root = body(html);
    const made = textOf(root);
    const at = made.text.indexOf("</blockquote>") + "</blockquote>".length;
    const text = `${made.text.slice(0, at)}\n<p>new</p>${made.text.slice(at)}`;
    return CS.source.change(root, whole(root), read(made, text));
  };
  let list = insert(`<p>a</p>${quote}<p id="b">b</p>`);
  assert.deepEqual(list.map((e) => [e.kind, e.first.id, e.last.id]), [["own", "b", "b"]]);
  assert.deepEqual(elements(list[0].nodes).map((n) => n.textContent), ["new", "b"]);
  list = insert(`<p>a</p>${quote}`);
  assert.deepEqual(list.map((e) => [e.kind, e.anchor.localName, e.where]), [["insert", "blockquote", "after"]]);
  assert.deepEqual(list[0].nodes.map((n) => n.textContent), ["new"]);
  const root = body(quote);
  const made = textOf(root);
  list = change(root, `<p>new</p>\n${made.text}`, made);
  assert.deepEqual(list.map((e) => [e.kind, e.anchor.localName, e.where]), [["insert", "blockquote", "before"]]);
});

test("a new block next to a comment does not take only the comment", () => {
  const root = body('<p>a</p><!--x--><blockquote type="cite">q</blockquote><!--y-->');
  const made = textOf(root);
  let list = change(root, made.text.replace("<blockquote", "<p>new</p>\n<blockquote"), made);
  assert.deepEqual(list.map((e) => [e.kind, label(e.first), e.last.data]), [["own", "p", "x"]]);
  list = change(root, `${made.text}\n<p>new</p>`, made);
  assert.deepEqual(list.map((e) => [e.kind, e.where]), [["insert", "after"]]);
});

test("an empty message takes the text as one insert", () => {
  const root = body("");
  const run = CS.source.target(root, CS.source.snapshot(root, whole(root)));
  assert.deepEqual(run, { first: null, last: null });
  assert.equal(CS.source.change(root, run, []), null);
  const list = CS.source.change(root, run, read({ folds: [] }, "<p>new</p>"));
  assert.deepEqual(list.map((e) => [e.kind, e.anchor, e.where, e.nodes.length]), [["insert", null, "inside", 1]]);
  const blank = body("\n");
  assert.deepEqual(CS.source.change(blank, whole(blank), read({ folds: [] }, "<p>new</p>")).map((e) => e.kind), ["own"]);
});

test("a shape that HTML cannot write is no change by itself", () => {
  const root = body("<p>a</p><p>b</p><p>c</p>");
  root.children[1].append(doc.createElement("div"));
  const made = textOf(root);
  assert.equal(CS.source.change(root, whole(root), read(made)), null);
  const found = change(root, made.text.replace("<p>c", "<p>C"), made);
  assert.deepEqual(found.map((e) => [e.first, e.last]), [[root.lastChild, root.lastChild]]);
});

test("loose lines above a quote with a shape that HTML cannot write", () => {
  const own = "Γεια σου <b>Νίκο</b>, δες <i>αυτό</i> και πες μου <br>\nδεύτερη γραμμή <u>εδώ</u> <br>\n";
  const quote = '<blockquote type="cite"><a href="https://example.com/1"><table>κείμενο<a href="https://example.com/2">'
    + "σύνδεσμος</a><tr><td>κελί</td></tr></table></a></blockquote>";
  const root = body(`${own}${quote}<p>τέλος</p>`);
  const made = textOf(root);
  assert.equal(CS.source.same(root.childNodes, read(made)), false); // else this tests nothing
  assert.equal(change(root, made.text, made), null);
  let list = change(root, made.text.replace("τέλος", "τέλος!"), made);
  assert.deepEqual(list.map((e) => [e.kind, e.first, e.last]), [["own", root.lastChild, root.lastChild]]);
  list = change(root, made.text.replace("Νίκο", "Άννα"), made);
  assert.deepEqual(list.map((e) => [e.kind, e.first.outerHTML, e.last.outerHTML]), [["own", "<b>Νίκο</b>", "<b>Νίκο</b>"]]);
});

test("edits above and below a quote: one entry for each, none for the quote", () => {
  const root = body(reply.replace("</blockquote>", "</blockquote>\n<p>below</p>"));
  const before = fencedHtml(root);
  const made = textOf(root);
  const text = made.text.replace("revised", "new").replace("<p>below</p>", "<p>under</p>");
  const found = change(root, text, made);
  assert.deepEqual(found.map((e) => e.kind), ["own", "own"]);
  apply(root, found);
  assert.deepEqual(fencedHtml(root), before);
  assert.match(root.textContent, /under/);
});

test("an edit inside a fenced part is an entry of its own", () => {
  const root = body(reply);
  const made = textOf(root);
  let found = change(root, made.text.replace("Dear all", "Hello").replace("revised", "new"), made);
  assert.deepEqual(found.map((e) => [e.kind, e.part]), [["own", undefined], ["fence", "quote"]]);
  assert.deepEqual([found[1].first, found[1].last], [root.querySelector("blockquote"), root.querySelector("blockquote")]);
  // taken out
  found = change(root, made.text.replace(/<blockquote[^]*<\/blockquote>/, ""), made);
  assert.deepEqual(found.map((e) => [e.kind, e.part, e.nodes]), [["fence", "quote", []]]);
});

test("a fenced part that was only moved is not edited: the text is refused", () => {
  const quote = (n) => `<blockquote type="cite"><style>p { margin: ${n}pt; }</style><p>q${n}</p></blockquote>`;
  const root = body(`${quote(1)}<p>one</p>${quote(2)}<p>two</p>`);
  const made = textOf(root);
  const [q1, one, q2, two] = [...root.childNodes].map((n) => CS.source.toText([n]).text);
  let list = change(root, [q2, one, q1, two].join("\n"), made);
  assert.deepEqual(list.map((e) => [e.kind, e.nodes]), [["refused", []]]);
  assert.match(list[0].message, /moved/);
  // own text may move, and a copy of a quote is own text
  list = change(root, [q1, q2, one, two].join("\n"), made);
  assert.ok(list.every((e) => e.kind === "own" || e.kind === "insert"));
  apply(root, list);
  assert.equal(root.textContent.replace(/\s/g, ""), "p{margin:1pt;}q1p{margin:2pt;}q2onetwo");
  assert.deepEqual(change(body(`${quote(1)}<p>one</p>`), `${q1}\n${q1}\n<p>one</p>`, made).map((e) => e.kind), ["own"]);
});

test("random: one edited block is exactly the change (500 messages)", (t) => {
  let checked = 0;
  for (let seed = 1; seed <= 500; seed += 1) {
    const rng = generator(seed);
    const fences = rng.chance(0.5);
    const root = message(rng, { fences });
    const before = root.innerHTML;
    const fenced = fencedHtml(root);
    const made = textOf(root);
    assert.equal(CS.source.change(root, whole(root), read(made)), null, `seed ${seed}: nothing edited`);

    // the marked words that stand in own blocks
    const own = [];
    for (const node of root.childNodes) {
      if (node.nodeType === 1 && (node.matches(CS.island.FENCE) || node.localName === "pre")) continue;
      for (const m of node.textContent.matchAll(/w\d+\./g)) own.push({ node, word: m[0] });
    }
    if (!own.length) continue;
    const hit = rng.pick(own);
    assert.equal(made.text.split(hit.word).length, 2, `seed ${seed}: ${hit.word} once`);
    const edited = read(made, made.text.replace(hit.word, `${hit.word}EDIT`));
    const list = CS.source.change(root, whole(root), edited);
    const [found] = list;
    assert.deepEqual([list.length, found.kind, found.first === hit.node, found.last === hit.node], [1, "own", true, true], `seed ${seed}`);
    const real = found.nodes.filter((n) => n.textContent.trim() !== "");
    assert.equal(real.length, 1, `seed ${seed}: one node`);
    assert.ok(real[0].textContent.includes("EDIT"), `seed ${seed}`);
    assert.equal(root.innerHTML, before, `seed ${seed}: the message was not changed`);
    apply(root, list);
    assert.deepEqual(fencedHtml(root), fenced, `seed ${seed}: fences`);
    assert.ok(CS.source.same(root.childNodes, edited), `seed ${seed}: the result is what was edited`);
    checked += 1;
  }
  t.diagnostic(`one edited block: ${checked} of 500 messages had a word to edit`);
  assert.ok(checked > 450, String(checked));
});

test("random: two edits apart, fenced parts stay byte-equal (300 replies)", (t) => {
  let across = 0;
  for (let seed = 1001; seed <= 1300; seed += 1) {
    const rng = generator(seed);
    const root = message(rng, { fences: true });
    const fenced = fencedHtml(root);
    const made = textOf(root);
    const words = [...root.childNodes]
      .filter((n) => !(n.nodeType === 1 && (n.matches(CS.island.FENCE) || n.localName === "pre")))
      .flatMap((n) => [...n.textContent.matchAll(/w\d+\./g)].map((m) => m[0]));
    let text = made.text;
    for (const word of [words[0], words.at(-1)]) if (word) text = text.replace(word, `${word}E`);
    const edited = read(made, text);
    const found = CS.source.change(root, whole(root), edited);
    if (!found) continue;
    if (found.length > 1) across += 1;
    for (const e of found) {
      assert.equal(e.kind, "own", `seed ${seed}`);
      assert.ok(!CS.island.touchesFence(e.first, e.last), `seed ${seed}: a run the door takes`);
    }
    apply(root, found);
    assert.deepEqual(fencedHtml(root), fenced, `seed ${seed}`);
    assert.ok(CS.source.same(root.childNodes, edited), `seed ${seed}`);
  }
  t.diagnostic(`two edits apart: ${across} changes on both sides of a fenced part`);
  assert.ok(across > 100, String(across));
});

// Changed target

test("stale: the run is found again only while it is as it was", () => {
  const root = body('<p>a</p><p title="t">b</p><blockquote type="cite">q</blockquote>');
  const run = CS.source.ownRun(root);
  const snap = CS.source.snapshot(root, run);
  assert.deepEqual(JSON.parse(JSON.stringify(snap)), snap);
  assert.equal(CS.source.stale(root, snap), false);
  assert.equal(CS.source.target(root, snap).last, run.last);
  root.lastChild.textContent = "changed";
  assert.equal(CS.source.stale(root, snap), false); // outside the run
  root.children[1].setAttribute("_moz_dirty", "");
  assert.equal(CS.source.stale(root, snap), false); // the editor's own mark
  root.children[1].title = "u";
  assert.equal(CS.source.stale(root, snap), true);
  assert.equal(CS.source.target(root, snap), null);
  root.children[1].title = "t";
  root.prepend(doc.createElement("p"));
  assert.equal(CS.source.stale(root, snap), true);
});

test("stale: for the whole message any change counts", () => {
  const root = body(reply);
  const snap = CS.source.snapshot(root, whole(root));
  assert.equal(CS.source.stale(root, snap), false);
  root.append(doc.createElement("br"));
  assert.equal(CS.source.stale(root, snap), true);
  root.lastChild.remove();
  root.querySelector("li").firstChild.data += "x";
  assert.equal(CS.source.stale(root, snap), true);
});

test("arguments that stand for nothing give a result", () => {
  const S = CS.source;
  const root = body("<p>a</p>");
  assert.deepEqual([S.parts(null), S.ownRun(null), S.snapshot(null, null), S.target(root, null)], [[], null, null, null]);
  assert.deepEqual([S.stale(root, null), S.stale(null, null), [...S.known(null)]], [true, true, []]);
  assert.equal(S.snapshot(root, { first: root.firstChild.firstChild, last: root.firstChild.firstChild }), null);
  for (const [r, run] of [[null, null], [root, null], [root, { first: doc.createElement("p"), last: null }]]) {
    assert.deepEqual(S.change(r, run, []).map((e) => e.kind), ["refused"]);
  }
  // an empty message stays the same until something is in it
  const empty = body("");
  const snap = S.snapshot(empty, null);
  assert.equal(S.stale(empty, snap), false);
  empty.append("x");
  assert.equal(S.stale(empty, snap), true);
});
