/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// What the window "Check for Outlook" decides (ui/check/model.js).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { composeTab, el, en, lookup } from "../fixtures/check-window/page.js";
import {
  SHOWN_MOST, asker, createSession, errorOf, groupsOf, listed, plainFixes, readReport, sameKind, sentenceOf, summaryOf,
} from "../../src/ui/check/model.js";
import { borderJob, drawBorder } from "../../src/ui/check/border.js";

const session = (tab, more) => createSession({ send: async (m) => tab.answer(m), ...more });
const item = (more) => ({ id: "color-hex", weight: "outlook", key: "checkReportColorHex", subs: [], fenced: false, fix: { needs: null }, ...more });
const answerOf = (items, counts = {}) => ({ ok: true, token: "a", items, counts });

test("the report is grouped by weight, the heaviest first, the signature last and without fixes", async () => {
  const s = session(composeTab());
  await s.read();
  const { groups } = groupsOf(s.state.report);
  assert.deepEqual(groups.map((g) => g.name), ["lost", "outlook", "note", "signature"]);
  assert.ok(groups.at(-1).entries.every((i) => i.fenced && !i.fixable));
  assert.ok(s.state.report.fenced > 0);
  const said = summaryOf(s.state.report);
  assert.equal(said.found, s.state.report.items.length);
  assert.equal(said.size[2], 102);
  assert.ok(listed(s.state.report).some((i) => i.id === "color-hex"));
});

test("an answer that is no report is none; a bad item does not move the others", () => {
  for (const bad of [null, 1, "x", [], {}, { items: [] }, { token: "a", items: {} }, { ok: false, token: "a", items: [] },
    { token: "", items: [] }, { token: {}, items: [] }]) assert.equal(readReport(bad), null, JSON.stringify(bad));
  const report = readReport(answerOf([null, 3, item({ weight: "huge", key: "extensionName", id: "<b>", subs: [{}, 7, "x".repeat(999)], fix: "yes" })],
    { fenced: -1, bytes: Number.NaN, gmailClip: "102" }));
  assert.deepEqual(report.items.map((i) => i.index), [2]);
  const [only] = report.items;
  assert.deepEqual([only.weight, only.key, only.id, only.fixable, only.subs[0], only.subs[1], only.subs[2].length],
    ["outlook", "", "", false, "", "7", 200]);
  assert.deepEqual([report.fenced, report.bytes, report.gmailClip], [0, null, null]);
  assert.equal(sentenceOf(only, lookup(en)), en.checkWinUnknown.message);
  // markup in a substitution stays text
  assert.equal(sentenceOf({ key: "checkReportFontUnsafe", subs: ["<img src=x>$1"] }, lookup(en)),
    "The font <img src=x>$1 may be missing on the recipient's computer.");
  assert.equal(readReport(answerOf([item({ fenced: true })])).items[0].fixable, false);
});

test("every id of the report has a sentence in both languages", () => {
  const { CS } = globalThis;
  for (const id of CS.checkReport.ids()) {
    assert.ok(en[CS.checkReport.keyOf(id)] && el[CS.checkReport.keyOf(id)], id);
  }
});

test("a long report is listed up to a limit and the rest is counted", () => {
  const report = readReport(answerOf(Array.from({ length: SHOWN_MOST + 7 }, () => item({ weight: "note" }))
    .concat([item({ weight: "lost" })])));
  const { groups, more } = groupsOf(report);
  assert.deepEqual([groups[0].name, listed(report).length, more, groups[1].total], ["lost", SHOWN_MOST, 8, SHOWN_MOST + 7]);
});

test("a border is drawn round the picture, which keeps its place and its pixels", async () => {
  const shown = { width: 100, height: 50 }, border = { width: 3, style: "dashed", color: "#c00000" };
  const made = borderJob({ natural: { width: 400, height: 200 }, shown, border, type: "image/jpeg" });
  assert.deepEqual([made.width, made.height, made.job.width, made.job.height, made.job.type], [108, 58, 432, 232, "image/jpeg"]);
  assert.deepEqual(made.job.source, { x: -16, y: -16, width: 432, height: 232 });
  assert.deepEqual(made.job.border, { width: 16, style: "dashed", color: "#c00000" });
  const small = borderJob({ natural: { width: 10, height: 10 }, shown, border: { ...border, width: 0.25 }, type: "image/webp" });
  assert.deepEqual([small.width, small.job.width, small.job.border.width, small.job.type], [102, 102, 1, "image/png"]);
  const calls = [];
  const adapter = {
    decode: async (url) => { calls.push(url); return { width: 400, height: 200, image: 1 }; },
    encode: async (image, job) => { calls.push(job); return { dataUrl: "data:image/png;base64,AAAA", bytes: 3 }; },
  };
  assert.deepEqual(await drawBorder(adapter, { data: "data:image/png;base64,AA==", shown, border }), { dataUrl: "data:image/png;base64,AAAA", width: 108, height: 58 });
  assert.deepEqual([calls[0], calls[1].type, calls.length], ["data:image/png;base64,AA==", "image/png", 2]);
});

test("a fix that is drawn asks for the picture first; without it nothing is fixed", async () => {
  const report = answerOf([item({ id: "picture-border", fix: { needs: "drawn" } }), item({ id: "picture-border", fix: { needs: "drawn" } })]);
  const log = [], picture = { ok: true, data: "d", shown: {}, border: {} };
  const make = (answers, draw) => createSession({ draw, send: async (m) => { log.push(m); return m.cs === "checkWin.read" ? report : answers[m.cs]; } });
  let s = make({ "checkWin.picture": picture, "checkWin.fix": { ...report, steps: 1, fixed: 1, left: 0 } }, async (p) => ({ from: p.data }));
  await s.read();
  assert.equal(plainFixes(s.state.report), 0);
  assert.equal(sameKind(s.state.report, s.state.report.items[0]), 0);
  assert.equal(await s.fixAll(0), false);
  await s.fix(1);
  assert.deepEqual(log.slice(1), [{ cs: "checkWin.picture", token: "a", index: 1 }, { cs: "checkWin.fix", token: "a", index: 1, drawn: { from: "d" } }]);
  assert.deepEqual(s.state.notice, ["checkWinFixed"]);
  s = make({ "checkWin.picture": { ok: false, error: "refused", key: "checkReportFixRefused" } }, async () => assert.fail("nothing to draw"));
  await s.read();
  await s.fix(0);
  assert.deepEqual([log.at(-1).cs, s.state.notice], ["checkWin.picture", ["checkReportFixRefused"]]);
});

test("a fix that writes into the quoted text asks first, and no Fix all makes it", async () => {
  const quote = '<blockquote type="cite"><style>@scope { p { color: red } }</style><p>quoted</p></blockquote>';
  const tab = composeTab(`<p style="color: red">mine</p>${quote}`), s = session(tab);
  await s.read();
  const { index } = s.state.report.items.find((i) => i.id === "quote-style"), before = tab.body.innerHTML, sent = tab.log.length;
  assert.deepEqual([plainFixes(s.state.report), sameKind(s.state.report, s.state.report.items[index])], [1, 0]);
  assert.equal(await s.fixAll(index), false);
  await s.fix(index);
  assert.deepEqual(s.state.ask, { op: "fix", index, possible: true, unseen: 0, quote: true });
  assert.equal(s.cancel(), true);
  assert.deepEqual([s.state.ask, s.state.notice, tab.log.length, tab.body.innerHTML], [null, null, sent, before], "nothing was sent");
  await s.fix(index);
  await s.applyNow();
  assert.deepEqual(tab.log.at(-1), { cs: "checkWin.fix", token: "t1", index });
  assert.match(tab.body.innerHTML, /<p style="color: #ff0000">quoted/);
  assert.deepEqual([s.state.ask, s.state.notice], [null, ["checkWinFixed"]]);

  // the message changed meanwhile: the other question follows
  const other = composeTab(`<p>mine</p>${quote}`), t = session(other);
  await t.read();
  other.body.append("typed");
  await t.fix(0);
  await t.applyNow();
  assert.deepEqual(t.state.ask, { op: "fix", index: 0, possible: true, unseen: 0 });
  await t.applyNow();
  assert.deepEqual(other.log.at(-1), { cs: "checkWin.fix", token: "t1", index: 0, force: true });
  assert.deepEqual(t.state.notice, ["checkWinFixed"]);
});

test("show sends the token and the index; nothing else", async () => {
  const tab = composeTab();
  const s = session(tab);
  await s.read();
  const target = listed(s.state.report)[0];
  assert.equal(await s.show(target.index), true);
  assert.deepEqual(tab.log.at(-1), { cs: "checkWin.show", token: "t1", index: target.index });
  assert.ok(tab.selected);
  assert.deepEqual(s.state.notice, ["checkWinShown"]);
  assert.equal(await s.show(999), false);
});

test("fix sends the index, takes the new report and keeps the place", async () => {
  const tab = composeTab();
  const s = session(tab);
  await s.read();
  const before = listed(s.state.report);
  const at = before.findIndex((i) => i.id === "color-hex" && i.fixable);
  assert.equal(await s.fix(before[at].index), true);
  assert.deepEqual(tab.log.at(-1), { cs: "checkWin.fix", token: "t1", index: before[at].index });
  assert.equal(s.state.report.token, "t2");
  assert.equal(s.state.focusAt, at);
  assert.deepEqual(s.state.notice, ["checkWinFixed"]);
  assert.match(tab.body.innerHTML, /#010203/);
  // an item without a fix is not sent
  const without = s.state.report.items.find((i) => !i.fixable);
  const sent = tab.log.length;
  assert.equal(await s.fix(without.index), false);
  assert.equal(tab.log.length, sent);
});

test("fix all of one kind, and all that need no measurement", async () => {
  const tab = composeTab();
  const s = session(tab);
  await s.read();
  const size = s.state.report.items.find((i) => i.id === "px-sizes" || i.id === "pt-sizes");
  assert.equal(sameKind(s.state.report, size), 2);
  assert.equal(await s.fixAll(size.index), true);
  assert.deepEqual(tab.log.at(-1), { cs: "checkWin.fixAll", token: "t1", index: size.index });
  assert.equal(s.state.report.items.filter((i) => i.id === size.id).length, 0);
  assert.ok(plainFixes(s.state.report) > 0);
  assert.equal(await s.fixAll(), true);
  assert.deepEqual(tab.log.at(-1), { cs: "checkWin.fixAll", token: "t2" });
  assert.equal(plainFixes(s.state.report), 0);
  assert.match(tab.body.innerHTML, /file:\/\/\/tmp/, "what has no fix stays");
  assert.match(tab.body.innerHTML, /class="moz-signature"><p style="color: red"/, "the signature is not touched");
});

test("the message changed: ask; apply to the new state, read again or cancel", async () => {
  const tab = composeTab();
  const s = session(tab);
  await s.read();
  const color = listed(s.state.report).find((i) => i.id === "color-hex" && i.fixable);
  const typed = () => tab.body.append(tab.body.ownerDocument.createTextNode(" typed"));
  typed();
  const html = tab.body.innerHTML;
  await s.fix(color.index);
  assert.deepEqual(s.state.ask, { op: "fix", index: color.index, possible: true, unseen: 0 });
  assert.equal(tab.body.innerHTML, html, "nothing is changed without the answer");
  const sent = tab.log.length;
  assert.equal(await s.fix(color.index), false, "nothing else while asked");
  assert.equal(tab.log.length, sent);
  await s.applyNow();
  assert.deepEqual(tab.log.at(-1), { cs: "checkWin.fix", token: "t1", index: color.index, force: true });
  assert.equal(s.state.ask, null);
  assert.match(tab.body.innerHTML, /#010203.*typed/s);

  // a finding that came in since the check is counted in the question
  typed();
  tab.body.insertAdjacentHTML("beforeend", "<p style=\"color: red\">new</p>");
  await s.fixAll();
  assert.deepEqual(s.state.ask, { op: "fixAll", index: null, possible: true, unseen: 1 });
  s.cancel();
  tab.override = { ok: false, error: "changed", possible: false, unseen: 3 };
  await s.fixAll();
  tab.override = null;
  assert.deepEqual(s.state.ask, { op: "fixAll", index: null, possible: false, unseen: 0 });
  assert.equal(await s.applyNow(), false);
  assert.equal(s.cancel(), true);
  assert.deepEqual([s.state.ask, s.state.notice], [null, ["checkWinChanged"]]);
  await s.fixAll();
  await s.read();
  assert.equal(s.state.ask, null);
  assert.ok(s.state.report);
});

test("a fix in several undo steps says so, and a finding says why it has no fix", async () => {
  const tab = composeTab();
  const s = session(tab);
  await s.read();
  const read = tab.answer({ cs: "checkWin.read" });
  for (const [more, notice] of [[{ fixed: 3, left: 0, steps: 3 }, ["checkWinFixedSteps", 3]], [{ fixed: 3, left: 2, steps: 2 }, ["checkWinFixedSomeSteps", 3, 2, 2]],
    [{ fixed: 3, left: 2, steps: 1 }, ["checkWinFixedSome", 3, 2]], [{ fixed: 3, left: 0, steps: 1 }, ["checkWinFixed"]], [{ steps: "9" }, ["checkWinFixed"]]]) {
    tab.override = { ...read, ...more };
    await s.fixAll();
    assert.deepEqual(s.state.notice, notice);
  }
  const say = (more) => sentenceOf(readReport(answerOf([item(more)])).items[0], lookup(en));
  const plain = say({ fix: null });
  assert.equal(say({ fix: null, noFix: "body" }), `${plain} ${en.checkWinNoFixBody.message}`);
  assert.equal(say({ fix: null, noFix: "fenced" }), `${plain} ${en.checkWinNoFixFenced.message}`);
  assert.equal(say({ fix: null, noFix: "stays" }), `${plain} ${en.checkWinNoFixStays.message}`);
  for (const more of [{ noFix: "body" }, { fix: null, noFix: "toString" }, { fix: null, noFix: ["body"] }, { fix: null, noFix: "body", fenced: true }]) assert.equal(say(more), plain);
});

test("refused, gone, not restored and other answers", async () => {
  const tab = composeTab();
  const s = session(tab);
  await s.read();
  const color = listed(s.state.report).find((i) => i.id === "color-hex" && i.fixable);
  tab.override = { ok: false, error: "refused", key: "checkReportFixMeasure" };
  await s.fix(color.index);
  assert.deepEqual(s.state.notice, ["checkReportFixMeasure"]);
  assert.ok(s.state.report);
  tab.override = (m) => (m.cs === "checkWin.fix" ? { ok: false, error: "not-restored" } : "pass");
  await s.fix(color.index);
  assert.deepEqual(s.state.notice, ["checkWinNotRestored"]);
  assert.equal(tab.log.at(-1).cs, "checkWin.read");
  tab.override = { ok: false, error: "gone" };
  await s.fix(listed(s.state.report).find((i) => i.fixable).index);
  assert.deepEqual([s.state.notice, s.state.report], [["checkWinGone"], null]);
  assert.equal(await s.fix(0), false);
  for (const [error, key] of [["plain-text", "checkWinPlainText"], ["too-large", "checkWinTooLarge"], ["not-ready", "checkWinNotReady"],
    ["constructor", "checkWinFailed"], [undefined, "checkWinFailed"]]) {
    assert.deepEqual(errorOf({ ok: false, error }), [key]);
  }
  assert.deepEqual(errorOf({ error: "refused", key: "extensionName" }), ["checkReportFixRefused"]);
});

test("an answer that is missing, late, doubled or of the wrong type", async () => {
  assert.equal((await asker(() => Promise.reject(new Error("x")))({})).error, "gone");
  assert.equal((await asker(() => { throw new Error("x"); })({})).error, "gone");
  assert.equal((await asker(async () => undefined)({})).error, "not-ready");
  assert.equal((await asker(async () => "ok")({})).error, "failed");
  let resolve;
  const slow = asker(() => new Promise((r) => { resolve = r; }))({}, 5);
  assert.equal((await slow).error, "no-answer");
  resolve({ ok: true });
  assert.equal((await asker(() => new Promise((r) => { r({ n: 1 }); r({ n: 2 }); }))({})).n, 1);

  // a second click while the first is out sends nothing
  const tab = composeTab();
  const s = session(tab);
  await s.read();
  const first = listed(s.state.report).find((i) => i.fixable);
  const both = [s.fix(first.index), s.fix(first.index)];
  assert.deepEqual(await Promise.all(both), [true, false]);
  assert.equal(tab.log.filter((m) => m.cs === "checkWin.fix").length, 1);

  // the answer of a fix comes too late: said, the list stays, and the old token is turned down
  const late = composeTab();
  const t = createSession({
    send: (m) => (m.cs === "checkWin.fix" ? new Promise(() => {}) : Promise.resolve(late.answer(m))), wait: 20,
  });
  await t.read();
  await t.fix(listed(t.state.report).find((i) => i.fixable).index);
  assert.deepEqual([t.state.notice, t.state.busy], [["checkWinNoAnswer"], false]);
  assert.ok(t.state.report);

  // a fix that answers ok without a report is followed by a read
  const bare = composeTab();
  const u = session(bare);
  await u.read();
  bare.override = (m) => (m.cs === "checkWin.fix" ? { ok: true } : "pass");
  await u.fix(listed(u.state.report).find((i) => i.fixable).index);
  assert.deepEqual([bare.log.at(-1).cs, u.state.notice], ["checkWin.read", ["checkWinFixed"]]);
});

test("a read that is asked for while something runs is done after it", async () => {
  const tab = composeTab();
  const s = session(tab);
  const first = s.read();
  assert.equal(await s.refresh(), false);
  await first;
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(tab.log.filter((m) => m.cs === "checkWin.read").length, 2);
});

test("random answers never throw", async () => {
  let seed = 11;
  const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const atoms = [null, undefined, true, 0, -1, 1.5, Number.NaN, 1e300, "", "x", "<img>", "checkReportColorHex", "changed", "gone", "refused", {}, []];
  const value = (depth) => {
    const kind = random(depth > 2 ? 1 : 4);
    if (kind === 2) return Array.from({ length: random(4) }, () => value(depth + 1));
    if (kind === 3) {
      const names = ["ok", "error", "token", "items", "counts", "id", "weight", "key", "subs", "fix", "needs", "fenced", "possible", "left", "fixed"];
      return Object.fromEntries(Array.from({ length: random(7) }, () => [names[random(names.length)], value(depth + 1)]));
    }
    return atoms[random(atoms.length)];
  };
  let reports = 0;
  for (let i = 0; i < 10000; i += 1) {
    const answer = random(2) ? { ok: true, token: "t", items: [value(1), value(1)], counts: value(1) } : value(0);
    const report = readReport(answer);
    errorOf(answer);
    if (!report) continue;
    reports += 1;
    summaryOf(report);
    for (const entry of listed(report)) {
      assert.equal(typeof sentenceOf(entry, lookup(en)), "string");
      sameKind(report, entry);
    }
  }
  assert.ok(reports > 1000);
});

test("no unsafe way to build the window, and no network", () => {
  for (const file of ["check.js", "model.js", "check.html", "check.css"]) {
    const source = readFileSync(new URL(`../../src/ui/check/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|outerHTML|new Function|\beval\(|https?:\/\/(?!mozilla\.org)|\bfetch\(|url\(/, file);
  }
});
