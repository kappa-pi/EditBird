/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The page of the picture window: picture.html with its scripts in jsdom, a fake adapter and a
// compose side that follows docs/picture-window.md.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { dataUrl, fakeAdapter, fakeCompose, imgOf, openPage } from "../fixtures/picture-window/fakes.js";

const DATA = dataUrl(30000);
const SIZE = { [DATA]: { width: 400, height: 300 } };
const IMG = `<img src="${DATA}" width="400" height="300" alt="Tree">`;

async function opened(picture = { html: IMG }, more = {}) {
  const compose = fakeCompose(picture);
  const adapter = fakeAdapter(SIZE);
  const page = await openPage({ compose, adapter, ...more });
  return { compose, adapter, ...page };
}
const applies = (compose) => compose.log.filter((m) => m.cs === "picture-apply");

test("the page opens the picture: fields, adapter, names, Tab", async () => {
  const { $, window, adapter, compose, closed } = await opened();
  assert.deepEqual(compose.log, [{ cs: "picture-read" }]);
  assert.deepEqual(adapter.calls.decode, [DATA]);
  assert.deepEqual(adapter.calls.view, [{ rotation: 0, flip: { horizontal: false, vertical: false } }]);
  assert.deepEqual(["crop-x", "crop-y", "crop-width", "crop-height", "size-width", "size-height", "percent", "alt"].map((id) => $(id).value),
    ["0", "0", "400", "300", "400", "300", "100", "Tree"]);
  assert.match($("bytes").textContent, /^pictureWinKB 29, pictureWinPixels 400 300$/);
  assert.equal($("apply").disabled, true);
  assert.equal($("error").textContent, "");
  assert.equal(window.document.activeElement, $("frame"));
  assert.equal(closed.count, 0);

  const controls = [...window.document.querySelectorAll("button, input, select, [tabindex]")];
  assert.ok(controls.length > 45, String(controls.length));
  for (const control of controls) {
    const name = control.getAttribute("aria-label") || control.labels?.[0]?.textContent.trim() || control.textContent.trim();
    assert.ok(name, control.outerHTML);
  }
  // Tab reaches every control: itself, or the one button of its row that the arrows start from; the
  // handles are reached from the frame
  for (const control of controls) {
    if (control.classList.contains("handle")) {
      assert.equal(control.tabIndex, -1);
      continue;
    }
    const row = control.localName === "button" && control.closest("[role=toolbar]");
    if (!row) {
      assert.ok(control.tabIndex >= 0, control.id || control.outerHTML);
      continue;
    }
    const enabled = [...row.querySelectorAll("button")].filter((b) => !b.disabled && !b.hidden);
    if (enabled.length) assert.equal(enabled.filter((b) => b.tabIndex === 0).length, 1, control.id);
  }
  assert.equal(window.document.querySelectorAll("[tabindex]:not([tabindex='0'], [tabindex='-1'])").length, 0);
});

test("arrow keys: in a row of buttons, on the frame and its handles", async () => {
  const { $, window, key } = await opened();
  $("turn-left").focus();
  key("turn-left", "ArrowRight");
  assert.equal(window.document.activeElement, $("turn-right"));
  assert.equal($("turn-right").tabIndex, 0);
  assert.equal($("turn-left").tabIndex, -1);
  key("turn-right", "End");
  assert.equal(window.document.activeElement, $("mirror-v"));

  const handle = (name) => window.document.querySelector(`[data-handle=${name}]`);
  const crop = () => ["x", "y", "width", "height"].map((f) => Number($(`crop-${f}`).value));
  key("frame", "ArrowLeft", { shiftKey: true, ctrlKey: true });
  assert.deepEqual(crop(), [0, 0, 390, 300]);
  key("frame", "ArrowRight");
  assert.deepEqual(crop(), [1, 0, 390, 300]);
  key(handle("n"), "ArrowDown", { shiftKey: true });
  assert.deepEqual(crop(), [1, 1, 390, 299]);
  key(handle("w"), "ArrowRight", { ctrlKey: true, shiftKey: true });
  assert.deepEqual(crop(), [11, 1, 380, 299]);
  assert.match($("frame").style.width, /^95%$/);
  // by the letter, also on a keyboard with Z and Y exchanged; by the place of the key with Greek letters
  for (const [undo, redo] of [[["z"], ["y"]], [["z", "KeyY"], ["y", "KeyZ"]], [["\u03b6", "KeyZ"], ["\u03c5", "KeyY"]], [["\u03b6", "KeyZ"], ["\u0396", "KeyZ", true]]]) {
    key("frame", undo[0], { ctrlKey: true, code: undo[1] });
    assert.deepEqual(crop(), [1, 1, 390, 299], undo.join());
    key("frame", redo[0], { ctrlKey: true, code: redo[1], shiftKey: !!redo[2] });
    assert.deepEqual(crop(), [11, 1, 380, 299], redo.join());
  }

  // Space goes from the frame to its handles and round
  $("frame").focus();
  const seen = [];
  const at = () => window.document.activeElement;
  for (let i = 0; i < 9; i += 1) {
    key(at(), " ");
    seen.push(at().dataset.handle ?? at().id);
  }
  assert.deepEqual(seen, ["nw", "n", "ne", "e", "se", "s", "sw", "w", "frame"]);
  key(at(), " ", { shiftKey: true });
  assert.equal(at().dataset.handle, "w");
});

test("the result: the picture that is sent, its size and the effects that are style", async () => {
  const { $, type, choose, tick } = await opened();
  assert.deepEqual([$("result").getAttribute("src"), $("result-size").textContent], [DATA, "pictureWinPixels 400 300"]);
  choose("effect", "style");
  type("borderWidth", "3");
  type("radius", "8");
  choose("effect", "style");
  type("size-width", "200");
  assert.equal($("result-size").textContent, "pictureWinPixels 200 150");
  assert.match($("result").getAttribute("style"), /border: 3pt solid.*border-radius: 8px/);
  // a picture that is still to be written is not shown as if it were
  tick("turn-left");
  assert.equal($("result-box").hidden, true);
});

test("Reset picture keeps place and texts", async () => {
  const { $, type, choose, tick } = await opened();
  type("alt", "Oak");
  choose("align", "center");
  assert.equal($("reset").disabled, true);
  tick("turn-left");
  type("borderWidth", "2");
  tick("reset");
  assert.deepEqual(["alt", "align", "borderWidth", "crop-width"].map((id) => $(id).value), ["Oak", "center", "0", "400"]);
  assert.equal($("reset").disabled, true);
  tick("undo");
  assert.equal($("borderWidth").value, "2");
});

test("asked for once more: the new picture is read, unless something is not applied", async () => {
  const { $, window, compose, receive, focused, type, settle } = await opened();
  assert.equal(receive({ cs: "picture-open", tab: 8 }), undefined);
  assert.equal(receive({ cs: "other" }), undefined);
  assert.equal(receive(null), undefined);
  compose.message.html = `<img src="${DATA}" width="80" height="60" alt="Second">`;
  assert.deepEqual(await receive({ cs: "picture-open", tab: 7 }), { ok: true, read: true });
  assert.deepEqual([$("alt").value, focused.count, window.document.activeElement.id], ["Second", 1, "frame"]);
  assert.deepEqual(compose.log.at(-1), { cs: "picture-read" });

  const reads = compose.log.length;
  type("alt", "mine");
  assert.deepEqual(await receive({ cs: "picture-open", tab: 7 }), { ok: true, read: false });
  assert.deepEqual([$("alt").value, $("notice").textContent, compose.log.length, focused.count], ["mine", "pictureWinOther", reads, 2]);
  $("undo").click();
  assert.equal($("notice").textContent, "");
  $("alt").value = "typed";
  $("alt").dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal((await receive({ cs: "picture-open", tab: 7 })).read, false);
  $("cancel").click();
  assert.equal((await receive({ cs: "picture-open", tab: 7 })).read, false, "a question is open");
  $("q-keep").click();
  $("apply").click();
  await settle();
  // two at once: the last answer counts
  const both = [receive({ cs: "picture-open", tab: 7 }), receive({ cs: "picture-open", tab: 7 })];
  assert.deepEqual((await Promise.all(both)).map((a) => a.read), [true, true]);
  assert.equal($("alt").value, "typed");
});

test("Escape on an open list does not close the window", async () => {
  const { $, key, settle, closed } = await opened();
  $("align").matches = (selector) => selector === ":open";
  key("align", "Escape");
  await settle();
  assert.equal(closed.count, 0);
  delete $("align").matches;
  key("align", "Escape");
  await settle();
  assert.equal(closed.count, 1);
});

test("what the window says stands with its buttons", async () => {
  const { $ } = await opened();
  for (const id of ["notice", "error", "busy", "apply"]) assert.ok($(id).closest("#bar"), id);
  assert.match(readFileSync(new URL("../../src/ui/picture/picture.css", import.meta.url), "utf8"), /#bar \{ position: sticky; bottom: 0;/);
});

test("a drag with the pointer is one step", async () => {
  const { $, window, fire } = await opened();
  $("preview").getBoundingClientRect = () => ({ width: 200, height: 150 });
  const se = window.document.querySelector("[data-handle=se]");
  fire(se, "pointerdown", { button: 0, clientX: 200, clientY: 150 });
  fire(window.document, "pointermove", { clientX: 180, clientY: 140 });
  fire(window.document, "pointermove", { clientX: 150, clientY: 100 });
  assert.equal($("crop-width").value, "300");
  assert.equal($("undo").disabled, true);
  fire(window.document, "pointerup");
  assert.deepEqual([$("crop-width").value, $("crop-height").value], ["300", "200"]);
  $("undo").click();
  assert.deepEqual([$("crop-width").value, $("undo").disabled], ["400", true]);
  fire($("frame"), "pointerdown", { button: 0, clientX: 0, clientY: 0 });
  fire(window.document, "pointermove", { clientX: -40, clientY: 40 });
  fire(window.document, "pointercancel");
  assert.equal($("redo").disabled, false);
});

test("edit and apply: the written picture, one message for one step", async () => {
  const { $, compose, adapter, type, choose, settle, written, closed } = await opened();
  $("turn-right").click();
  type("crop-width", "150");
  type("size-width", "100");
  choose("align", "right");
  $("wrap").click();
  type("caption", "Figure");
  type("link", "example.org");
  assert.equal($("apply").disabled, false);
  assert.equal(adapter.calls.encode.length, 0, "not on every change");
  await written();
  assert.equal(adapter.calls.encode.length, 1);
  assert.match($("bytes").textContent, /pictureWinPixels 150 400$/);
  assert.match($("result").getAttribute("src"), /^data:image\/png;base64,/);

  $("apply").click();
  await settle();
  const [message] = applies(compose);
  assert.equal(applies(compose).length, 1);
  assert.equal(adapter.calls.encode.length, 1, "what was written for the preview is sent");
  const img = imgOf(compose.message.html);
  assert.deepEqual(["width", "height", "align", "alt"].map((n) => img.getAttribute(n)), [$("size-width").value, $("size-height").value, null, "Tree"]);
  assert.equal(img.getAttribute("src"), $("result").getAttribute("src"));
  assert.deepEqual([message.token, message.paragraph, message.link, message.caption], ["t1", "keep", "https://example.org",
    { text: "Figure", widthPx: 100, align: "right", wrap: true, hspace: 12, vspace: 6 }]);
  assert.equal($("notice").textContent, "pictureWinApplied");
  assert.equal($("apply").disabled, true);

  // a second apply goes with the new token and says only what changed since
  type("alt", "Oak");
  $("apply").click();
  await settle();
  const second = applies(compose)[1];
  assert.deepEqual([second.token, second.paragraph, second.link, second.caption], ["t2", "keep", null, null]);
  assert.deepEqual([second.attrs, second.style], [{ alt: "Oak" }, {}]);
  assert.equal(imgOf(compose.message.html).getAttribute("alt"), "Oak");
  assert.equal(closed.count, 0);
  $("cancel").click();
  await settle();
  assert.equal(closed.count, 1);
});

test("undo after an apply that wrote a picture sends the bytes that were read, never the old address", async () => {
  const { $, compose, type, settle } = await opened({ html: '<img src="cid:p1@example.org" srcset="a.png 2x" width="400" height="300">', data: DATA });
  type("crop-width", "200");
  $("apply").click();
  await settle();
  assert.match(imgOf(compose.message.html).getAttribute("src"), /^data:image\/png/);
  assert.equal(imgOf(compose.message.html).hasAttribute("srcset"), false);
  $("undo").click();
  assert.equal($("apply").disabled, false);
  $("apply").click();
  await settle();
  assert.equal(imgOf(compose.message.html).getAttribute("src"), DATA);
  assert.deepEqual([imgOf(compose.message.html).getAttribute("width"), $("apply").disabled], ["400", true]);
  // the next change of the text alone sends no picture
  type("alt", "x");
  $("apply").click();
  await settle();
  assert.deepEqual(applies(compose)[2].attrs, { alt: "x" });
});

test("a decoded size the engine does not take is said; nothing throws", async () => {
  for (const size of [{ width: 2000000, height: 10 }, { width: 1e300, height: 1e300 }, { width: 0, height: 5 }]) {
    const compose = fakeCompose({ html: IMG }), page = await openPage({ compose, adapter: fakeAdapter({ [DATA]: size }) });
    assert.equal(page.$("error").textContent, "pictureWinErrDecode");
    assert.equal(page.$("turn-left").disabled, true);
    assert.equal(page.$("size-width").disabled, false);
  }
});

test("an answer that is too long is said", async () => {
  const { $ } = await opened({ html: `<div title="${"x".repeat(9000)}">${IMG}</div>` });
  assert.equal($("error").textContent, "pictureWinErrLong");
});

test("Apply before the pause is over writes the picture first", async () => {
  const { $, compose, adapter, settle } = await opened();
  $("mirror-h").click();
  $("apply").click();
  await settle();
  assert.equal(adapter.calls.encode.length, 1);
  assert.equal(applies(compose).length, 1);
  assert.deepEqual(adapter.calls.encode[0].flip, { horizontal: true, vertical: false });
});

test("Enter is OK, Escape cancels and asks when there are changes", async () => {
  const { $, window, compose, key, type, settle, closed } = await opened();
  $("alt").value = "new";
  $("alt").dispatchEvent(new window.Event("input", { bubbles: true }));
  key("alt", "Escape");
  assert.equal($("alt").value, "Tree", "Escape puts a typed value back");
  assert.equal($("question").hidden, true);

  type("alt", "new");
  key("frame", "Escape");
  assert.equal($("question").hidden, false);
  assert.equal($("question-text").textContent, "pictureWinAskDiscard");
  assert.equal(window.document.activeElement, $("q-keep"));
  assert.ok($("page").hasAttribute("inert"));
  key("q-keep", "Escape");
  assert.equal($("question").hidden, true);
  assert.equal(closed.count, 0);

  $("size-width").value = "200";
  $("size-width").dispatchEvent(new window.Event("input", { bubbles: true }));
  key("size-width", "Enter");
  await settle();
  assert.equal(applies(compose).length, 1);
  assert.deepEqual(applies(compose)[0].attrs, { width: "200", height: "150", alt: "new" });
  assert.equal(closed.count, 1);
});

test("Escape without changes closes; a refused value is said and does not run OK", async () => {
  const { $, window, compose, key, settle, closed } = await opened();
  $("size-width").value = "wide";
  $("size-width").dispatchEvent(new window.Event("input", { bubbles: true }));
  key("size-width", "Enter");
  await settle();
  assert.equal($("error").textContent, "pictureWinErrNumber 10.5");
  assert.equal($("size-width").value, "400");
  assert.equal(closed.count, 0);
  key("frame", "Escape");
  await settle();
  assert.equal(closed.count, 1);
  assert.equal(applies(compose).length, 0);
});

test("Discard closes without sending", async () => {
  const { $, compose, settle, closed } = await opened();
  $("turn-left").click();
  $("cancel").click();
  $("q-discard").click();
  await settle();
  assert.equal(closed.count, 1);
  assert.equal(applies(compose).length, 0);
});

test("the message changed: ask, then apply to the new state, read again or go on", async () => {
  const { $, compose, type, settle, closed } = await opened();
  type("alt", "mine");
  compose.message.caption = "somebody else";
  $("apply").click();
  await settle();
  assert.equal($("question-text").textContent, "pictureWinAskChanged");
  assert.equal(compose.message.html, IMG, "nothing is overwritten silently");
  assert.deepEqual(["q-force", "q-reread", "q-discard", "q-keep"].map((id) => !$(id).hidden), [true, true, false, true]);
  $("q-keep").click();
  assert.equal($("alt").value, "mine");

  $("apply").click();
  await settle();
  $("q-force").click();
  await settle();
  assert.equal(applies(compose).at(-1).force, true);
  assert.equal(imgOf(compose.message.html).getAttribute("alt"), "mine");
  assert.equal(closed.count, 0);

  type("alt", "again");
  compose.message.html = `<img src="${DATA}" alt="theirs">`;
  $("apply").click();
  await settle();
  $("q-reread").click();
  await settle();
  assert.deepEqual(Object.keys(compose.log.at(-1)), ["cs", "token"]);
  assert.equal($("alt").value, "theirs");
  assert.equal($("apply").disabled, true);
});

test("errors of the compose side are one sentence each", async () => {
  const { $, compose, type, settle } = await opened();
  type("alt", "x");
  for (const [error, name] of [["fence", "Fence"], ["plain-text", "PlainText"], ["not-ready", "NotReady"], ["not-applied", "NotApplied"],
    ["not-restored", "NotRestored"], ["bad-argument", "BadArgument"], ["new", "Unknown"]]) {
    compose.fail = error;
    $("apply").click();
    await settle();
    assert.equal($("error").textContent, `pictureWinErr${name}`);
    assert.equal($("apply").disabled, false);
  }
  compose.fail = "gone";
  $("apply").click();
  await settle();
  assert.equal($("question-text").textContent, "pictureWinAskGone");
  assert.equal($("q-force").hidden, true);
});

test("a value that was typed and not yet left goes with Apply; a link that was read stays", async () => {
  const { $, window, compose, settle } = await opened({ html: IMG, link: "ftp://example.org/x" });
  $("alt").value = "typed";
  $("alt").dispatchEvent(new window.Event("input", { bubbles: true }));
  assert.equal($("apply").disabled, false);
  $("apply").click();
  await settle();
  assert.equal(imgOf(compose.message.html).getAttribute("alt"), "typed");
  assert.equal(applies(compose)[0].link, null);
  assert.equal(compose.message.link, "ftp://example.org/x");
});

test("a bad link is not sent", async () => {
  const { $, window, compose, type, settle } = await opened();
  type("link", "javascript:alert(1)");
  assert.equal($("error").textContent, "pictureWinErrLink");
  $("apply").click();
  await settle();
  assert.equal(applies(compose).length, 0);
  assert.equal(window.document.activeElement, $("link"));
  assert.equal($("link").value, "javascript:alert(1)");
});

test("a picture that cannot be written is said; the message is not touched", async () => {
  const { $, compose, adapter, written, settle } = await opened();
  adapter.encode = async () => { throw new Error("too large"); };
  const log = console.error;
  console.error = () => {};
  try {
    $("turn-left").click();
    await written();
    assert.equal($("error").textContent, "pictureWinErrEncode");
    $("apply").click();
    await settle();
  } finally {
    console.error = log;
  }
  assert.equal(applies(compose).length, 0);
});

test("work that takes long shows that it is working", async () => {
  const { $, adapter, written } = await opened();
  let done;
  adapter.encode = () => new Promise((resolve) => { done = resolve; });
  $("turn-left").click();
  await written();
  assert.equal($("busy").hidden, true);
  await written();
  assert.equal($("busy").hidden, false);
  done({ dataUrl: dataUrl(10), bytes: 10 });
  await written();
  assert.equal($("busy").hidden, true);
});

test("a remote picture is not loaded: size, place and text only", async () => {
  const { $, window, compose, adapter, type, settle } = await opened(
    { html: '<img src="https://example.org/logo.png" width="120" height="60">' });
  assert.deepEqual([adapter.calls.decode, adapter.calls.view], [[], []]);
  assert.equal($("view").hidden, true);
  assert.equal($("remote").hidden, false);
  assert.equal($("remote-size").textContent, "pictureWinRemote 120 60");
  assert.equal($("remote-address").textContent, "https://example.org/logo.png");
  assert.equal($("notice").textContent, "pictureWinNoPixels");
  assert.deepEqual(["turn-left", "crop-width", "format", "preset", "effect", "percent"].map((id) => $(id).disabled), Array(6).fill(true));
  assert.equal([...window.document.querySelectorAll("img")].filter((i) => i.hasAttribute("src")).length, 0);
  type("size-width", "60");
  $("apply").click();
  await settle();
  assert.deepEqual(applies(compose)[0].attrs, { width: "60", height: "30" }, "no address is sent");
  assert.equal(imgOf(compose.message.html).getAttribute("src"), "https://example.org/logo.png");
});

test("a picture that cannot be opened keeps what needs no pixels", async () => {
  const log = console.error;
  console.error = () => {};
  try {
    const { $ } = await opened({ html: `<img src="${dataUrl(3)}" width="10" height="10">` });
    assert.equal($("error").textContent, "pictureWinErrDecode");
    assert.equal($("turn-left").disabled, true);
    assert.equal($("size-width").disabled, false);
    assert.equal($("remote-address").textContent, "");
  } finally {
    console.error = log;
  }
});

test("a quoted picture is shown and not changed", async () => {
  const { $, window, key, settle, closed } = await opened({ html: IMG, quoted: true });
  assert.equal($("notice").textContent, "pictureWinQuoted");
  assert.deepEqual(["turn-left", "size-width", "alt", "align", "apply"].map((id) => $(id).disabled), Array(5).fill(true));
  assert.equal($("frame").hidden, true);
  assert.equal(window.document.activeElement, $("cancel"));
  key("cancel", "Escape");
  await settle();
  assert.equal(closed.count, 1);
});

test("a new picture to insert can be applied as it is", async () => {
  const { $, compose, settle, closed } = await opened({ html: `<img alt="" src="${DATA}">`, insert: true });
  assert.equal($("apply").disabled, false);
  $("ok").click();
  await settle();
  assert.deepEqual(applies(compose)[0].attrs, { width: "400", height: "300" });
  assert.equal(closed.count, 1);
});

test("no picture, no answer, no tab: a sentence, and Cancel works", async () => {
  for (const [picture, more, name] of [[{ html: null }, {}, "NoPicture"], [{ html: IMG }, { answers: false }, "NotReady"],
    [{ html: IMG }, { query: "" }, "NotReady"]]) {
    const log = console.error;
    console.error = () => {};
    let page;
    try {
      page = await opened(picture, more);
    } finally {
      console.error = log;
    }
    assert.equal(page.$("error").textContent, `pictureWinErr${name}`);
    assert.equal(page.$("turn-left").disabled, true);
    assert.equal(page.$("apply").disabled, true);
    page.$("cancel").click();
    await page.settle();
    assert.equal(page.closed.count, 1);
  }
});

test("typed numbers: the marks and units of the language, limits, one sentence for what is not taken", async () => {
  const run = async (more, list) => {
    const { $, type, choose } = await opened({ html: IMG }, more);
    for (const [id, typed_, shown, error = ""] of list) {
      if (id === "unit") choose(id, typed_);
      else type(id, typed_);
      assert.deepEqual([$(id).value, $("error").textContent], [shown, error], `${id} ${typed_}`);
    }
  };
  await run({}, [["size-width", "50%", "200"], ["size-width", "1.5 cm", "57"], ["size-width", "1,5", "57", "pictureWinErrNumber 10.5"],
    ["size-width", "300 px", "300"], ["size-width", "1,200", "300", "pictureWinErrRange 1 400"], ["size-width", "0", "300", "pictureWinErrRange 1 400"],
    ["size-width", "-5", "300", "pictureWinErrRange 1 400"], ["size-width", "9 pt", "300", "pictureWinErrUnit px, cm, mm, in, %"],
    ["quality", "85.5", "90", "pictureWinErrWhole"], ["quality", "85%", "85"], ["quality", "101", "85", "pictureWinErrRange 1 100"],
    ["percent", "50 cm", "75", "pictureWinErrUnit %"], ["percent", "50%", "50"], ["crop-x", "1", "0", "pictureWinErrRange 0 0"],
    ["crop-width", "200", "200"], ["crop-x", "200", "200"], ["crop-width", "5 cm", "200", "pictureWinErrUnit px"],
    ["borderWidth", "0.1", "0", "pictureWinErrRange 0.25 6"], ["borderWidth", "1.5", "1.5"], ["borderWidth", "2 px", "1.5"], ["borderWidth", "0", "0"],
    ["radius", "501", "0", "pictureWinErrRange 0 500"], ["radius", "", "0", "pictureWinErrNumber 10.5"]]);
  await run({ mark: "," }, [["unit", "cm", "cm"], ["size-width", "5 εκ.", "5"], ["size-width", "5,5", "5,5"], ["size-width", "5.5", "5,5", "pictureWinErrNumber 10,5"],
    ["size-width", "300px", "7,94"], ["size-width", "1.200", "7,94", "pictureWinErrRange 0,03 10,58"], ["unit", "px", "px"],
    ["size-width", "1.200", "300", "pictureWinErrRange 1 400"]]);
});

test("a text that is cut says so beside the field; a link is not cut", async () => {
  const { $, type } = await opened();
  type("alt", `${"x".repeat(1999)}\u{1f600}`);
  assert.deepEqual([$("alt").value.length, $("alt-note").textContent], [1999, "pictureWinCut 2000"]);
  type("alt", "x");
  assert.equal($("alt-note").textContent, "");
  type("caption", "y".repeat(501));
  assert.deepEqual([$("caption").value.length, $("caption-note").textContent], [500, "pictureWinCut 500"]);
  type("link", `https://example.org/${"z".repeat(4000)}`);
  assert.deepEqual([$("link").value, $("error").textContent], ["", "pictureWinErrLinkLong 4000"]);
});

test("the unit and the other choices", async () => {
  const { $, choose, type, stored } = await opened({ html: IMG }, { stored: { pictureWindow: { unit: "cm" } } });
  assert.deepEqual([$("size-width").value, $("size-height").value], ["10.58", "7.94"]);
  type("size-width", "5.29");
  assert.equal($("percent").value, "50");
  choose("unit", "px");
  assert.equal($("size-width").value, "200");
  assert.deepEqual(stored.pictureWindow, { unit: "px" });
});

// The same numbers as the property test, through the controls.
test("random use of the controls: the adapter gets numbers inside the source, the fields show what is sent", async () => {
  const { $, compose, adapter, type, choose, key, settle } = await opened();
  let seed = 7;
  const next = (n) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const deeds = [
    () => $(["turn-left", "turn-right", "mirror-h", "mirror-v", "undo", "redo", "reset"][next(7)]).click(),
    () => type(`crop-${["x", "y", "width", "height"][next(4)]}`, String(next(600))),
    () => type(`size-${["width", "height"][next(2)]}`, String(next(900))),
    () => type("percent", String(next(150))),
    () => choose("ratio", ["free", "1:1", "4:3", "9:16", "original"][next(5)]),
    () => key("frame", ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"][next(4)], { shiftKey: !next(2), ctrlKey: !next(2) }),
    () => $(["lock", "enlarge", "shadow"][next(3)]).click(),
    () => choose("preset", ["all", "96", "192"][next(3)]),
  ];
  let sent = 0;
  for (let i = 0; i < 400; i += 1) {
    deeds[next(deeds.length)]();
    if (i % 5 !== 4 || $("apply").disabled) continue;
    const before = adapter.calls.encode.length;
    $("apply").click();
    await settle();
    sent += 1;
    const img = imgOf(compose.message.html);
    assert.deepEqual([img.getAttribute("width"), img.getAttribute("height")], [$("size-width").value, $("size-height").value], `deed ${i}`);
    for (const job of adapter.calls.encode.slice(before)) {
      const { x, y, width, height } = job.source;
      assert.ok(x >= 0 && y >= 0 && width >= 1 && height >= 1 && x + width <= 400 && y + height <= 300, JSON.stringify(job));
    }
  }
  assert.ok(sent > 40, String(sent));
  assert.ok(adapter.calls.encode.length > 30);
});

test("the page is started with the canvas adapter", () => {
  const read = (name) => readFileSync(new URL(`../../src/ui/picture/${name}`, import.meta.url), "utf8");
  assert.match(read("picture.html"), /<script type="module" src="main\.js">/);
  assert.match(read("main.js"), /start\(\{ adapter: canvasAdapter\(document\) \}\)/);
  assert.ok(read("draw.js").trimEnd().split("\n").length < 80);
});
