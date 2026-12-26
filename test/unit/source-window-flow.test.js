/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The flow of the source window against a compose side that follows its contract.

import assert from "node:assert/strict";
import test from "node:test";

import { CS, window, body } from "../fixtures/source/messages.js";
import { composeSide } from "../fixtures/source-window/compose.js";
import { edit, reply } from "../fixtures/source-window/messages.js";
import { createFlow } from "../../src/ui/source/flow.js";

// The editor as the flow sees it, the questions and what is shown.
// more: {caret} of the compose side, {send} in its place, {wait} for an answer
function windowOn(html, choices = [], more = {}) {
  const message = body(html);
  const side = composeSide({ CS, window, body: message, caret: more.caret });
  const seen = { said: [], reports: [], parts: [], asked: [], went: [], closed: 0, working: [], set: 0, kept: "" };
  let text = "";
  const editor = {
    getText: () => text,
    setText(value) { text = value.replace(/\r\n?/g, "\n"); seen.set += 1; },
    setReadOnly(on) { seen.readOnly = on; },
    position: () => ({ line: 1, column: 1 }),
    goTo: (line, column) => seen.went.push({ line, column }),
  };
  const ui = {
    say: (list) => seen.said.push(list.map(([name]) => name)),
    report: (r) => seen.reports.push(r),
    parts: (p) => seen.parts.push(p),
    scope: (value) => { seen.scope = value; },
    working: (on) => seen.working.push(on),
    ready: (on, gone = false) => Object.assign(seen, { ready: on, gone }),
    keep: (value) => { seen.kept = value; },
    endQuestion: () => seen.end?.(),
  };
  const ask = (question) => {
    seen.asked.push(question);
    const next = choices.shift() ?? (question.kind === "apply" ? "apply" : "keep");
    if (next === "wait") return new Promise((done) => { seen.end = () => done(question.kind === "apply" ? "back" : "keep"); });
    return Promise.resolve(typeof next === "function" ? next(question) : next);
  };
  const flow = createFlow({
    CS, window, editor, ui, ask, send: more.send ? (m) => more.send(m, side) : side.send, close: () => { seen.closed += 1; }, wait: more.wait,
  });
  return { flow, editor, side, message, seen, choices, type: (from, to) => editor.setText(text.replace(from, to)), said: () => seen.said.at(-1) };
}

const FENCE = CS.island.FENCE;
const fences = (root) => [...root.querySelectorAll(FENCE)].map((el) => el.outerHTML);

const SIMPLE = '<p>own w1.</p>\n<div class="moz-cite-prefix">Someone wrote:<br></div>\n'
  + '<blockquote type="cite"><p>quoted q1.</p></blockquote>\n<div class="moz-signature">-- <br>A. Writer</div>';

test("open, own text only: the own part is the text, the others are read-only lines", async () => {
  const w = windowOn(SIMPLE);
  assert.equal(await w.flow.start(), "read");
  assert.equal(w.editor.getText(), "<p>own w1.</p>");
  assert.deepEqual(w.seen.parts.at(-1).map((p) => [p.kind, p.readOnly, p.edited]),
    [["own", false, true], ["prefix", true, false], ["quote", true, false], ["signature", true, false]]);
  assert.equal(w.seen.parts.at(-1)[2].excerpt, "quoted q1.");
});

test("nothing edited: Apply says so and sends nothing", async () => {
  const w = windowOn(SIMPLE);
  await w.flow.start();
  assert.equal(await w.flow.apply(), "nothing");
  assert.deepEqual(w.said(), ["sourceWinNothing"]);
  assert.equal(w.side.sent("source.apply"), 0);
  // white space that never shows is no change either
  w.type("<p>", "\n<p>");
  assert.equal(await w.flow.apply(), "nothing");
  assert.equal(w.side.sent("source.apply"), 0);
});

test("OK applies and closes; Cancel asks first when there are changes", async () => {
  const w = windowOn(SIMPLE, ["keep", "discard"]);
  await w.flow.start();
  w.type("own", "my");
  assert.equal(await w.flow.cancel(), "back");
  assert.equal(w.seen.closed, 0);
  assert.equal(await w.flow.ok(), "applied");
  assert.equal(w.seen.closed, 1);
  assert.equal(w.message.querySelector("p").textContent, "my w1.");
  const c = windowOn(SIMPLE, ["discard"]);
  await c.flow.start();
  c.type("own", "other");
  assert.equal(await c.flow.cancel(), "closed");
  assert.equal(c.seen.closed, 1);
  assert.deepEqual([...w.seen.asked, ...c.seen.asked], [1, 2].map(() => ({ kind: "discard", edited: true, kept: false })));
  assert.equal(w.side.sent("source.apply"), 1);
});

test("what the sanitiser removes is asked about, with go to", async () => {
  const w = windowOn("<p>own w1.</p>", [(q) => ({ goto: { line: 1, column: 4 }, q })]);
  await w.flow.start();
  w.type("<p>", '<p onclick="x()">');
  assert.equal(await w.flow.apply(), "back");
  assert.deepEqual(w.seen.asked[0].removed.map((r) => [r.kind, r.name]), [["attribute", "onclick"]]);
  assert.deepEqual(w.seen.went, [{ line: 1, column: 4 }]);
  assert.equal(w.side.sent("source.apply"), 0);
  assert.equal(await w.flow.apply(), "nothing", "nothing else was new");
  assert.equal(w.editor.getText(), "<p>own w1.</p>", "the text is the message's again");
  assert.equal(w.side.sent("source.apply"), 0);
  w.type("own", "new");
  assert.equal(await w.flow.apply(), "applied");
  assert.equal(w.message.innerHTML, "<p>new w1.</p>");
  assert.ok(!w.editor.getText().includes("onclick"), "the window goes on with what is in the message");
});

test("errors of the output check are shown and never block", async () => {
  const w = windowOn("<p>w1.</p>");
  await w.flow.start();
  w.type("<p>", '<p style="font-size: 14px">');
  assert.equal(await w.flow.apply(), "applied");
  assert.equal(w.seen.asked.length, 1);
  assert.ok(w.seen.asked[0].lint.some((f) => f.rule === "pt-sizes" && f.severity === "error"));
});

test("whole message: an edit inside a fenced part is asked about before Apply", async () => {
  const w = windowOn(SIMPLE, ["back"]);
  await w.flow.start();
  assert.equal(await w.flow.setScope("whole"), "read");
  w.type("quoted", "changed");
  const before = w.message.innerHTML;
  assert.equal(await w.flow.apply(), "back");
  assert.deepEqual(w.seen.asked[0].fence, ["quote"]);
  assert.equal(w.message.innerHTML, before);
  assert.equal(await w.flow.apply(), "applied");
  assert.equal(w.message.querySelector("blockquote").textContent, "changed q1.");
  assert.equal(w.side.sent("source.apply"), 1);
});

test("the question says how many steps of Undo a change of own text and a quote takes at least", async () => {
  const w = windowOn(SIMPLE, ["back"]);
  await w.flow.start();
  await w.flow.setScope("whole");
  w.type("own w1", "own W1");
  w.type("quoted q1", "quoted Q1");
  assert.equal(await w.flow.apply(), "back");
  assert.deepEqual([w.seen.asked.at(-1).steps, w.seen.asked.at(-1).fence], [2, ["quote"]]);
});

test("a tag that is left open is closed at the end of its block, and said after Apply", async () => {
  const w = windowOn("<p>own w1.</p>\n<p>own w2.</p>");
  await w.flow.start();
  w.type("own w1.", "own <b>w1.");
  assert.equal(await w.flow.apply(), "applied");
  assert.equal(w.message.innerHTML.replace(/\n/g, ""), "<p>own <b>w1.</b></p><p>own w2.</p>");
  assert.deepEqual(w.seen.asked, []);
  assert.deepEqual(w.seen.reports.at(-1).lint.map((f) => [f.rule, f.tag, f.line, f.column, f.done]), [["closed-tag", "b", 1, 8, true]]);
});

test("the mark of a quote typed into own text is asked about and does not get into the message", async () => {
  const w = windowOn("<p>own w1.</p>");
  await w.flow.start();
  w.type("<p>own w1.</p>", '<blockquote type="cite"><p>own w1.</p></blockquote>');
  assert.equal(await w.flow.apply(), "applied");
  assert.deepEqual(w.seen.asked.at(-1).removed.map((r) => [r.kind, r.name]), [["mark", "type"]]);
  assert.equal(w.message.innerHTML.replace(/\n/g, ""), "<blockquote><p>own w1.</p></blockquote>");
});

test("what cannot be written is named, with its place or its size", async () => {
  const answers = [
    [{ error: "not-applied", steps: 0, where: { kind: "quote", excerpt: "item" } }, "sourceWinErrorNotAppliedAt"],
    [{ error: "not-applied", steps: 0, where: { kind: "own", excerpt: "" } }, "sourceWinErrorNotApplied"],
    [{ error: "hidden-style", steps: 0, where: { kind: "own", excerpt: "item" } }, "errorHiddenStyle"],
    [{ error: "part-too-large", steps: 0, size: 30000, limit: 20000 }, "sourceWinErrorPartTooLarge"],
    [{ error: "too-many-places", steps: 0, size: 101, limit: 100 }, "sourceWinErrorTooManyPlaces"],
  ];
  for (const [answer, name] of answers) {
    const w = windowOn(SIMPLE, [], { send: (m, side) => (m.cs === "source.apply" ? Promise.resolve({ ok: false, ...answer }) : side.send(m)) });
    await w.flow.start();
    w.type("own w1", "own W1");
    await w.flow.apply();
    assert.deepEqual(w.said(), [name]);
    assert.match(w.editor.getText(), /own W1/);
  }
});

test("switching the scope asks first when there are edits", async () => {
  const w = windowOn(SIMPLE, ["keep", "discard"]);
  await w.flow.start();
  w.type("own", "my");
  assert.equal(await w.flow.setScope("whole"), "back");
  assert.equal(w.seen.scope, "own");
  assert.match(w.editor.getText(), /my w1/);
  assert.equal(await w.flow.setScope("whole"), "read");
  assert.match(w.editor.getText(), /own w1[\s\S]*blockquote/);
});

test("a damaged stand-in is named with line and column, and nothing is sent", async () => {
  const w = windowOn(`<p>w1.</p>\n<p><img src="data:image/png;base64,${"iVBORw0KGgo".repeat(20)}"></p>`);
  await w.flow.start();
  w.type("[fold 1", "[fold 7");
  assert.equal(await w.flow.apply(), "problems");
  const [problem] = w.seen.reports.at(-1).problems;
  assert.equal(problem.line, 2);
  assert.ok(problem.column > 1);
  assert.match(problem.message, /unknown stand-in/);
  assert.equal(w.side.sent("source.apply"), 0);
});

test("the message changed elsewhere: the change can go to the new state", async () => {
  const w = windowOn(SIMPLE, ["apply"]);
  await w.flow.start();
  w.type("own", "my");
  // something is added below the part that is edited
  w.message.querySelector("blockquote").append(window.document.createElement("hr"));
  w.message.prepend(w.message.ownerDocument.createComment("x"));
  w.message.firstChild.remove();
  // the part itself moves: a signature goes above it
  const above = w.message.ownerDocument.createElement("div");
  above.className = "moz-signature";
  w.message.prepend(above);
  assert.equal(await w.flow.apply(), "applied");
  assert.deepEqual(w.seen.asked[0], { kind: "stale", same: true, other: false });
  assert.equal(w.message.querySelector("p").textContent, "my w1.");
});

test("the edited part changed in the message: nothing is overwritten", async () => {
  const w = windowOn(SIMPLE, ["apply", "cancel", "read"]);
  await w.flow.start();
  w.type("own", "my");
  w.message.querySelector("p").textContent = "typed meanwhile";
  const before = w.message.innerHTML;
  // "apply" is not offered then, and is not obeyed
  assert.equal(await w.flow.apply(), "back");
  assert.deepEqual(w.seen.asked[0], { kind: "stale", same: false, other: false });
  assert.equal(await w.flow.apply(), "back");
  assert.match(w.editor.getText(), /my w1/);
  assert.equal(await w.flow.apply(), "read");
  assert.equal(w.editor.getText(), "<p>typed meanwhile</p>");
  assert.equal(w.message.innerHTML, before);
  // the edited text is not lost
  assert.equal(w.seen.kept, "<p>my w1.</p>");
  assert.deepEqual(w.said(), ["sourceWinKeptSaid"]);
  assert.equal(w.flow.dirty(), true);
  assert.equal(await w.flow.cancel(), "back");
  assert.deepEqual(w.seen.asked.at(-1), { kind: "discard", edited: false, kept: true });
  w.flow.dropKept();
  assert.equal(w.seen.kept, "");
  assert.equal(await w.flow.cancel(), "closed");
});

const NOTE = '<div class="moz-cite-prefix">Someone wrote:<br></div>\n<blockquote type="cite"><p>quoted q1.</p></blockquote>';
const tail = "<p>Yes.</p>";

test("two own parts that read the same are never taken for each other", async () => {
  // the part that was read is deleted, the other one moves to nothing like its place
  const w = windowOn(`${tail}\n${NOTE}\n${tail}`, ["apply", "read"]);
  await w.flow.start();
  w.type("Yes.", "Yes, above.");
  w.message.firstChild.remove();
  const before = w.message.innerHTML;
  assert.equal(await w.flow.apply(), "back");
  // its place is still there, with nothing in it
  assert.deepEqual(w.seen.asked[0], { kind: "stale", same: false, other: false });
  assert.equal(await w.flow.apply(), "read");
  assert.equal(w.seen.kept, "<p>Yes, above.</p>");
  assert.equal(w.message.innerHTML, before);

  // the other part moves to the place in the message where the first one was
  const m = windowOn(`${tail}${NOTE.replace("\n", "")}${tail}`, ["apply"]);
  await m.flow.start();
  m.type("Yes.", "Yes, above.");
  for (let i = 0; i < 3; i += 1) m.message.firstChild.remove();
  assert.equal(m.message.innerHTML, tail);
  assert.equal(await m.flow.apply(), "back");
  assert.equal(m.seen.asked[0].other, true);
  assert.equal(m.message.innerHTML, tail);

  // the caret goes to the other part and the part that was read changes
  let caret = null;
  const c = windowOn(`${tail}\n${NOTE}\n<p id="low">Yes.</p>`, ["apply"], { caret: () => caret });
  caret = c.message.querySelector("#low");
  await c.flow.start();
  assert.equal(c.editor.getText(), '<p id="low">Yes.</p>');
  c.type("Yes.", "Yes, below.");
  caret.append("x");
  caret = c.message.firstChild;
  assert.equal(await c.flow.apply(), "back");
  assert.deepEqual(c.seen.asked[0], { kind: "stale", same: false, other: false });
  assert.equal(c.message.firstChild.textContent, "Yes.");
});

test("a folded value in a text that was kept comes back with a copied piece, never another one", async () => {
  const picture = (letter) => `<img src="data:image/png;base64,${letter.repeat(300)}">`;
  const w = windowOn(`<p>w1. ${picture("A")}</p>`, ["read"]);
  await w.flow.start();
  w.type("w1.", "mine.");
  w.message.querySelector("p").innerHTML = `w2. ${picture("B")}`;
  assert.equal(await w.flow.apply(), "read");
  assert.match(w.seen.kept, /\[fold 1000001, /);
  assert.match(w.editor.getText(), /\[fold 1, /);
  w.editor.setText(`${w.editor.getText()}\n${w.seen.kept}`);
  assert.equal(await w.flow.apply(), "applied");
  assert.deepEqual([...w.message.querySelectorAll("img")].map((i) => i.getAttribute("src").at(-1)), ["B", "A"]);
});

test("an answer that cannot be used: nothing of it is taken", async () => {
  let bad = null;
  const w = windowOn(SIMPLE, [], { send: async (m, side) => ({ ...await side.send(m), ...bad }) });
  await w.flow.start();
  w.type("own", "my");
  const at = w.editor.getText(), { baseline } = w.flow.data();
  for (bad of [{ text: 5 }, { folds: {} }, { token: undefined }, { steps: "1" }, { parts: [null] }]) {
    w.flow.data().token = { id: 1 };
    assert.equal(await w.flow.apply(), "failed", JSON.stringify(bad));
    assert.deepEqual(w.said(), ["sourceWinErrorBadAnswer"]);
    assert.deepEqual([w.editor.getText(), w.flow.data().baseline, w.seen.ready, w.seen.readOnly, w.flow.live()], [at, baseline, false, true, false]);
    assert.equal(w.flow.check(), null, "and no timer works on it");
  }
  const first = windowOn(SIMPLE, [], { send: () => Promise.resolve({ ok: true, text: "<p>x</p>" }) });
  assert.equal(await first.flow.start(), "failed");
  assert.deepEqual([first.flow.data(), first.seen.set, first.seen.ready], [null, 0, false]);
});

test("an answer that never comes: the wait ends, by itself or with Cancel, and the text stays", async () => {
  let hold = false;
  const send = (m, side) => (hold ? new Promise(() => {}) : side.send(m));
  const w = windowOn(SIMPLE, ["keep"], { send, wait: 60 });
  await w.flow.start();
  w.type("own", "my");
  hold = true;
  assert.equal(await w.flow.apply(), "failed");
  assert.deepEqual(w.said(), ["sourceWinErrorLate"]);
  assert.deepEqual([w.flow.busy(), w.seen.readOnly, w.seen.working.at(-1)], [false, false, false]);
  assert.match(w.editor.getText(), /my w1/);
  hold = false;
  assert.equal(await w.flow.apply(), "applied", "it can be tried again");

  const c = windowOn(SIMPLE, ["keep"], { send });
  await c.flow.start();
  c.type("own", "my");
  hold = true;
  const running = c.flow.apply();
  await new Promise((done) => { setTimeout(done, 20); });
  assert.equal(await c.flow.cancel(), "stopped");
  assert.equal(await running, "failed");
  assert.deepEqual([c.said(), c.seen.closed, c.seen.asked.length], [["sourceWinErrorStopped"], 0, 0]);
  assert.equal(await c.flow.cancel(), "back", "the next one is Cancel as always");
});

test("the compose window goes away: edits stay to be copied, a window without edits closes", async () => {
  const clean = windowOn(SIMPLE);
  await clean.flow.start();
  assert.equal(clean.flow.dirty(), false);
  clean.flow.composeGone();
  assert.equal(clean.seen.closed, 1);

  const w = windowOn(SIMPLE, ["discard"]);
  await w.flow.start();
  w.type("own", "my");
  assert.equal(w.flow.dirty(), true);
  w.flow.composeGone();
  assert.deepEqual([w.seen.closed, w.seen.ready, w.seen.gone, w.seen.readOnly, w.said()], [0, false, true, true, ["sourceWinComposeGone"]]);
  assert.match(w.editor.getText(), /my w1/);
  assert.equal(await w.flow.apply(), "gone");
  assert.equal(await w.flow.readAgain(), "gone");
  assert.equal(w.side.sent("source.apply"), 0);
  assert.equal(await w.flow.cancel(), "closed");

  // while it waits for an answer, and while a question is open
  const asks = windowOn(SIMPLE, ["wait"]);
  await asks.flow.start();
  await asks.flow.setScope("whole");
  asks.type("quoted", "changed");
  for (const [side, start] of [[asks, () => asks.flow.apply()], ...[windowOn(SIMPLE, [], { send: (m, s) => (m.cs === "source.apply" ? new Promise(() => {}) : s.send(m)) })].map((v) => [v, async () => {
    await v.flow.start();
    v.type("own", "my");
    return v.flow.apply();
  }])]) {
    const running = start();
    await new Promise((done) => { setTimeout(done, 40); });
    side.flow.composeGone();
    assert.ok(["back", "gone"].includes(await running));
    assert.deepEqual([side.flow.busy(), side.seen.closed, side.seen.gone, side.said()], [false, 0, true, ["sourceWinComposeGone"]]);
  }
});

test("a text that is the field's already is not set again, so the field's own undo stays", async () => {
  const w = windowOn(SIMPLE);
  await w.flow.start();
  const set = w.seen.set;
  w.type("own", "my");
  assert.equal(w.seen.set, set + 1);
  assert.equal(await w.flow.apply(), "applied");
  assert.equal(w.seen.set, set + 1);
  assert.equal(w.flow.data().baseline, w.editor.getText());
});

test("refusals of the compose side are one sentence", async () => {
  const many = windowOn("<p>x</p>".repeat(40001));
  assert.equal(await many.flow.start(), "failed");
  assert.deepEqual(many.said(), ["sourceWinTooLargeRead"]);
  assert.equal(many.seen.ready, false);

  const quoteOnly = windowOn('<blockquote type="cite"><p>q1.</p></blockquote>');
  assert.equal(await quoteOnly.flow.start(), "read");
  assert.deepEqual(quoteOnly.said(), ["sourceWinNoOwnWhole"]);
  assert.equal(quoteOnly.seen.scope, "whole");
  assert.equal(await quoteOnly.flow.setScope("own"), "no-own");
  assert.deepEqual(quoteOnly.said(), ["sourceWinErrorNoOwn"]);
  assert.equal(quoteOnly.seen.scope, "whole");

  const gone = windowOn("<p>w1.</p>");
  await gone.flow.start();
  const flow = createFlow({
    CS, window, editor: gone.editor, ask: () => Promise.resolve("back"), close: () => {},
    ui: { say: (list) => gone.seen.said.push(list.map(([n]) => n)), report() {}, parts() {}, scope() {}, working() {}, ready() {}, keep() {} },
    send: () => Promise.reject(new Error("no tab")),
  });
  assert.equal(await flow.start(), "failed");
  assert.deepEqual(gone.said(), ["sourceWinErrorNotReady"]);
});

test("all the own text deleted: it goes; with no place left for new text the window says to read again", async () => {
  const w = windowOn(SIMPLE);
  await w.flow.start();
  w.editor.setText("");
  assert.equal(await w.flow.apply(), "applied");
  assert.equal(w.message.querySelector("p").textContent, "quoted q1.");
  // the line break that is left marks the place
  w.editor.setText("<p>again w2.</p>");
  assert.equal(await w.flow.apply(), "applied");
  assert.equal(w.message.querySelector("p").textContent, "again w2.");

  const tight = windowOn('<p>own w1.</p><div class="moz-signature">-- </div>');
  await tight.flow.start();
  tight.editor.setText("");
  assert.equal(await tight.flow.apply(), "applied");
  assert.deepEqual(tight.said(), ["sourceWinGone"]);
  assert.equal(tight.seen.ready, false);
  tight.editor.setText("<p>x</p>");
  assert.equal(await tight.flow.apply(), "failed");
  assert.equal(tight.side.sent("source.apply"), 1);
});

test("a slow answer shows the working state", async () => {
  const w = windowOn("<p>w1.</p>");
  const slow = (message) => new Promise((done) => setTimeout(() => done(w.side.send(message)), 400));
  const states = [];
  const flow = createFlow({
    CS, window: { setTimeout, clearTimeout, document: window.document, DOMParser: window.DOMParser }, editor: w.editor,
    ask: () => Promise.resolve("back"), close: () => {}, send: slow,
    ui: { say() {}, report() {}, parts() {}, scope() {}, working: (on) => states.push(on), ready() {} },
  });
  assert.equal(await flow.start(), "read");
  assert.equal(states[0], true);
  assert.equal(states.at(-1), false);
});

test("200 random replies: one edit of an own block arrives, fenced parts stay byte for byte, a second Apply sends nothing", async () => {
  const numbers = { run: 0, asked: 0, cleaned: 0, whole: 0, kinds: {}, rules: {} };
  for (let seed = 1; numbers.run < 200; seed += 1) {
    const { html, rng } = reply(seed);
    const w = windowOn(html);
    await w.flow.start();
    const scope = rng.chance(0.4) ? "whole" : "own";
    if (scope === "whole") await w.flow.setScope("whole");
    const made = edit(w.editor.getText(), rng);
    if (!made) continue;
    const note = `seed ${seed}, ${scope}, ${made.kind}`;
    const before = fences(w.message);
    const data = w.flow.data();
    const wanted = CS.source.fromText(made.text, data.folds, window.document);
    assert.deepEqual(wanted.problems, [], note);
    w.editor.setText(made.text);
    assert.equal(await w.flow.apply(), "applied", note);
    assert.equal(w.side.sent("source.apply"), 1, note);

    // the copy, as far as the window edits it, against the DOM of the edited text
    let got = [...w.message.childNodes];
    if (scope === "own") {
      const run = CS.source.ownRun(w.message);
      got = CS.island.run(run.first, run.last);
    }
    let expected = wanted.nodes;
    const removed = w.seen.asked.flatMap((q) => q.removed);
    if (removed.length) {
      // what was listed as removed goes from the edited block, and nothing else may differ
      assert.ok(removed.every((r) => r.name === "o:p"), `${note}: ${removed.map((r) => r.name)}`);
      numbers.cleaned += 1;
      // only a block that was edited loses it: each block is as written, or as written without it
      expected = wanted.nodes.map((node) => {
        if (node.nodeType !== 1 || node.matches(FENCE) || got.some((g) => CS.source.same([g], [node]))) return node;
        const cleaned = node.cloneNode(true);
        for (const element of cleaned.querySelectorAll("*")) if (element.localName === "o:p") element.remove();
        return cleaned;
      });
    }
    assert.ok(CS.source.same(got, expected), `${note}\n${got.map((n) => n.outerHTML ?? n.textContent).join("")}\n---\n${made.text}`);
    assert.deepEqual(fences(w.message), before, note);
    assert.ok(w.seen.asked.every((q) => q.fence.length === 0), note);

    assert.equal(await w.flow.apply(), "nothing", note);
    assert.equal(w.side.sent("source.apply"), 1, note);

    numbers.run += 1;
    numbers.asked += w.seen.asked.length ? 1 : 0;
    for (const rule of new Set(w.seen.asked.flatMap((q) => q.lint.map((f) => f.rule)))) numbers.rules[rule] = (numbers.rules[rule] ?? 0) + 1;
    numbers.whole += scope === "whole" ? 1 : 0;
    numbers.kinds[made.kind] = (numbers.kinds[made.kind] ?? 0) + 1;
  }
  console.log(`source window flow: ${JSON.stringify(numbers)}`);
  assert.equal(numbers.run, 200);
});
