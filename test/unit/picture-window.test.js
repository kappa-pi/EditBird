/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The pure parts of the picture window: the frame, the state, what is sent, the texts and colours.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import "../../src/engine/css-text.js";
import "../../src/engine/sanitize.js";
import "../../src/engine/output-rules.js";
import "../../src/engine/picture.js";
import "../../src/vendor/purify.min.js";

import { HANDLES, mirrored, move, resize, setField, turned, withRatio } from "../../src/ui/picture/frame.js";
import { convert, typed } from "../../src/ui/picture/number.js";
import { HISTORY_MOST, history, initialState, limits, percentOf, plan, reduce, resetPicture, sizeOf, warnings } from "../../src/ui/picture/state.js";
import { MAX_HTML, applyMessage, changesNothing, errorName, normalizeLink, open, readAnswer, refusal, typeOfData, wanted } from "../../src/ui/picture/form.js";
import { changedImg, dataUrl, imgOf } from "../fixtures/picture-window/fakes.js";

const { CS } = globalThis;
const { window } = new JSDOM("");
const BOUNDS = { width: 400, height: 300 };
const PICTURE = { natural: BOUNDS, real: true, pixels: true, type: "image/png", bytes: 1000 };
const run = (state, picture, ...actions) => actions.reduce((s, a) => reduce(s, picture, a), state);
const start = (picture = PICTURE, given = {}) => initialState(picture, given);
const inBounds = (r, b) => r.x >= 0 && r.y >= 0 && r.width >= 1 && r.height >= 1 && r.x + r.width <= b.width && r.y + r.height <= b.height;

test("the frame stays inside the picture", () => {
  const rect = { x: 10, y: 20, width: 100, height: 50 };
  assert.deepEqual(move(rect, -50, 1000, BOUNDS), { x: 0, y: 250, width: 100, height: 50 });
  assert.deepEqual(resize(rect, "se", 1000, 1000, BOUNDS), { x: 10, y: 20, width: 390, height: 280 });
  assert.deepEqual(resize(rect, "nw", 1000, 1000, BOUNDS), { x: 109, y: 69, width: 1, height: 1 });
  assert.deepEqual(resize(rect, "w", -5, 77, BOUNDS), { x: 5, y: 20, width: 105, height: 50 });
  assert.deepEqual(resize(rect, "x", 5, 5, BOUNDS), rect);
  assert.deepEqual(setField(rect, "width", 1000, BOUNDS), { x: 0, y: 20, width: 400, height: 50 });
  assert.deepEqual(setField(rect, "x", 399, BOUNDS), { x: 300, y: 20, width: 100, height: 50 });
  assert.deepEqual(setField(rect, "height", Number.NaN, BOUNDS), rect);
});

test("with a ratio every handle keeps it", () => {
  const rect = { x: 100, y: 100, width: 80, height: 60 };
  for (const handle of HANDLES) {
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1], [37, 11], [-500, 500], [900, 900]]) {
      const got = resize(rect, handle, dx, dy, BOUNDS, 4 / 3);
      assert.ok(inBounds(got, BOUNDS), `${handle} ${dx} ${dy} ${JSON.stringify(got)}`);
      assert.ok(Math.abs(got.width / got.height - 4 / 3) <= 1.5 / got.height, `${handle} ${dx} ${dy} ${JSON.stringify(got)}`);
    }
  }
  // one press of an arrow on a corner is one px of the side it points along
  assert.deepEqual(resize(rect, "se", 4, 0, BOUNDS, 4 / 3), { x: 100, y: 100, width: 84, height: 63 });
  assert.deepEqual(resize(rect, "se", 0, 3, BOUNDS, 4 / 3), { x: 100, y: 100, width: 84, height: 63 });
  assert.deepEqual(withRatio({ x: 0, y: 0, width: 400, height: 300 }, 1, BOUNDS), { x: 50, y: 0, width: 300, height: 300 });
  assert.deepEqual(setField(rect, "height", 30, BOUNDS, 4 / 3), { x: 100, y: 100, width: 40, height: 30 });
});

test("four turns and two mirrors give the frame back", () => {
  let rect = { x: 3, y: 5, width: 70, height: 20 }, bounds = BOUNDS;
  for (let i = 0; i < 4; i += 1) {
    rect = turned(rect, 90, bounds);
    bounds = { width: bounds.height, height: bounds.width };
    assert.ok(inBounds(rect, bounds));
  }
  assert.deepEqual(rect, { x: 3, y: 5, width: 70, height: 20 });
  assert.deepEqual(mirrored(mirrored(rect, "vertical", BOUNDS), "vertical", BOUNDS), rect);
});

// What is on screen as a grid of source pixels, from the numbers the drawing adapter gets.
const rotate = (grid) => grid[0].map((_, x) => grid.map((row) => row[x]).reverse());
const view = (state, natural) => {
  const source = CS.picture.cropRect(natural, state.crop, state.rotation, state.flip);
  let grid = Array.from({ length: source.height }, (_, y) => Array.from({ length: source.width }, (__, x) => `${x + source.x},${y + source.y}`));
  for (let turn = 0; turn < state.rotation / 90; turn += 1) grid = rotate(grid);
  if (state.flip.horizontal) grid = grid.map((row) => [...row].reverse());
  if (state.flip.vertical) grid = [...grid].reverse();
  return grid;
};

test("turn and mirror act on what is on screen", () => {
  const picture = { ...PICTURE, natural: { width: 7, height: 5 } };
  const opened = run(start(picture), picture, { type: "cropField", field: "width", value: 4 }, { type: "cropField", field: "height", value: 2 },
    { type: "move", dx: 2, dy: 1 });
  const actions = [{ type: "turn", angle: 90 }, { type: "turn", angle: -90 }, { type: "mirror", axis: "horizontal" }, { type: "mirror", axis: "vertical" }];
  const shown = {
    turn: (grid, a) => (a.angle === 90 ? rotate(grid) : rotate(rotate(rotate(grid)))),
    mirror: (grid, a) => (a.axis === "horizontal" ? grid.map((row) => [...row].reverse()) : [...grid].reverse()),
  };
  const walk = (state, depth) => {
    if (!depth) return 1;
    let count = 0;
    for (const action of actions) {
      const next = reduce(state, picture, action);
      assert.deepEqual(view(next, picture.natural), shown[action.type](view(state, picture.natural), action));
      count += walk(next, depth - 1);
    }
    return count;
  };
  assert.equal(walk(opened, 4), 256);
});

test("the size keeps the scale through a crop and swaps with a turn", () => {
  let s = start(PICTURE, { width: 200, height: 150 });
  assert.deepEqual(sizeOf(s, PICTURE), { width: 200, height: 150 });
  assert.equal(percentOf(s), 50);
  s = run(s, PICTURE, { type: "cropField", field: "width", value: 200 });
  assert.deepEqual(sizeOf(s, PICTURE), { width: 100, height: 150 });
  s = run(s, PICTURE, { type: "turn", angle: 90 });
  assert.deepEqual(sizeOf(s, PICTURE), { width: 150, height: 100 });
});

test("typed sizes: locked ratio, never larger than the source unless asked", () => {
  let s = start();
  s = reduce(s, PICTURE, { type: "size", side: "width", value: 100 });
  assert.deepEqual(sizeOf(s, PICTURE), { width: 100, height: 75 });
  s = reduce(s, PICTURE, { type: "size", side: "width", value: 9000 });
  assert.deepEqual(sizeOf(s, PICTURE), { width: 400, height: 300 });
  s = run(s, PICTURE, { type: "enlarge", value: true }, { type: "size", side: "height", value: 600 });
  assert.deepEqual(sizeOf(s, PICTURE), { width: 800, height: 600 });
  s = reduce(s, PICTURE, { type: "size", side: "width", value: 99999 });
  assert.deepEqual(sizeOf(s, PICTURE), { width: 10000, height: 7500 });
  s = reduce(s, PICTURE, { type: "enlarge", value: false });
  assert.deepEqual(sizeOf(s, PICTURE), { width: 400, height: 300 });
  s = run(s, PICTURE, { type: "lock", value: false }, { type: "size", side: "width", value: 100 });
  assert.deepEqual(sizeOf(s, PICTURE), { width: 100, height: 300 });
  s = run(s, PICTURE, { type: "lock", value: true }, { type: "size", side: "width", value: 50 });
  assert.deepEqual(sizeOf(s, PICTURE), { width: 50, height: 150 });
  s = reduce(s, PICTURE, { type: "percent", value: 25 });
  assert.deepEqual(sizeOf(s, PICTURE), { width: 100, height: 75 });
  for (const value of [0, -1, Number.NaN, Infinity]) assert.equal(reduce(s, PICTURE, { type: "size", side: "width", value }), s);
  // opened larger than the source: that was asked already
  assert.equal(start(PICTURE, { width: 800 }).enlarge, true);
});

test("refused values change nothing", () => {
  const s = start();
  for (const [name, value] of [["align", "middle"], ["format", "gif"], ["borderColor", "red"], ["quality", Number.NaN], ["wrap", "yes"], ["rotation", 45]]) {
    assert.equal(reduce(s, PICTURE, { type: "set", name, value }), s, name);
  }
  assert.equal(reduce(s, PICTURE, { type: "ratio", value: "5:7" }), s);
  assert.equal(reduce(s, PICTURE, { type: "nothing" }), s);
  assert.equal(reduce(s, PICTURE, { type: "set", name: "borderWidth", value: 0.1 }), s);
  assert.equal(reduce(s, PICTURE, { type: "set", name: "borderWidth", value: 40 }).borderWidth, 6);
});

test("without the pixels only size, place and text change", () => {
  const picture = { natural: BOUNDS, real: true, pixels: false, type: null, bytes: null };
  const s = start(picture);
  for (const action of [{ type: "turn", angle: 90 }, { type: "mirror", axis: "horizontal" }, { type: "move", dx: 1, dy: 1 },
    { type: "drag", handle: "se", dx: -9, dy: -9 }, { type: "cropField", field: "width", value: 9 }, { type: "ratio", value: "1:1" }]) {
    assert.equal(reduce(s, picture, action), s, action.type);
  }
  const small = reduce(s, picture, { type: "size", side: "width", value: 40 });
  assert.deepEqual(plan(small, picture), { size: { width: 40, height: 30 }, encode: false, type: null, job: null });
});

test("a picture that is not touched is not written again", () => {
  assert.equal(plan(start(), PICTURE).encode, false);
  assert.equal(plan(start(PICTURE, { width: 100 }), PICTURE).encode, false);
  const small = reduce(start(), PICTURE, { type: "size", side: "width", value: 100 });
  assert.equal(plan(small, PICTURE).encode, false);
  // a resolution asks for fewer pixels
  const mail = plan(reduce(small, PICTURE, { type: "set", name: "preset", value: "96" }), PICTURE);
  assert.deepEqual([mail.job.width, mail.job.height, mail.job.type], [100, 75, "image/png"]);
  const sharp = plan(reduce(small, PICTURE, { type: "set", name: "preset", value: "192" }), PICTURE);
  assert.deepEqual([sharp.job.width, sharp.job.height], [200, 150]);
});

test("the job of the adapter: crop, turn, format", () => {
  const s = run(start({ ...PICTURE, type: "image/jpeg" }), PICTURE,
    { type: "turn", angle: 90 }, { type: "cropField", field: "width", value: 100 });
  const { job } = plan(s, { ...PICTURE, type: "image/jpeg" });
  assert.deepEqual(job.source, { x: 0, y: 200, width: 400, height: 100 });
  assert.deepEqual([job.width, job.height, job.rotation, job.type, job.quality], [100, 400, 90, "image/jpeg", 0.9]);
  assert.equal(job.border, null);
  assert.equal(job.shadow, null);
  const png = plan(reduce(s, PICTURE, { type: "set", name: "format", value: "png" }), PICTURE);
  assert.deepEqual([png.type, png.job.quality], ["image/png", undefined]);
  // a GIF that is changed is written as PNG
  assert.equal(plan(reduce(start(), PICTURE, { type: "turn", angle: 90 }), { ...PICTURE, type: "image/gif" }).type, "image/png");
});

test("effects drawn into the picture lie inside its size", () => {
  const s = run(start(), PICTURE, { type: "set", name: "shadow", value: true }, { type: "set", name: "radius", value: 10 },
    { type: "set", name: "borderWidth", value: 3 }, { type: "size", side: "width", value: 200 }, { type: "set", name: "preset", value: "192" });
  const { job, size } = plan(s, PICTURE);
  assert.deepEqual(size, { width: 200, height: 150 });
  assert.deepEqual([job.width, job.height], [400, 300]);
  assert.deepEqual(job.rect, { x: 4, y: 4, width: 380, height: 280 });
  assert.deepEqual(job.shadow, { blur: 12, offset: 6 });
  assert.deepEqual(job.border, { width: 8, style: "solid", color: "#000000" });
  assert.equal(job.radius, 20);
  // a size too small for the margins still has a picture in it
  const tiny = plan(reduce(s, PICTURE, { type: "size", side: "width", value: 2 }), PICTURE).job;
  assert.ok(inBounds(tiny.rect, { width: tiny.width, height: tiny.height }), JSON.stringify(tiny));
  // a border alone is the engine's style, not drawn
  const framed = reduce(start(), PICTURE, { type: "set", name: "borderWidth", value: 3 });
  assert.equal(plan(framed, PICTURE).encode, false);
});

test("warnings", () => {
  const s = start();
  assert.deepEqual(warnings(s, PICTURE, plan(s, PICTURE), 1000), []);
  assert.deepEqual(warnings(s, PICTURE, plan(s, PICTURE), 3 * 1024 * 1024), ["pictureWinWarnHeavy"]);
  const huge = { ...PICTURE, natural: { width: 12000, height: 100 } };
  assert.deepEqual(warnings(start(huge), huge, plan(start(huge), huge), null), ["pictureWinWarnLimit"]);
  const gif = { ...PICTURE, type: "image/gif" };
  const jpeg = run(s, gif, { type: "set", name: "format", value: "jpeg" });
  assert.deepEqual(warnings(jpeg, gif, plan(jpeg, gif), 10), ["pictureWinWarnGif", "pictureWinWarnAlpha"]);
  const names = (type, ...pairs) => {
    const picture = { ...PICTURE, type }, state = run(s, picture, ...pairs.map(([name, value]) => ({ type: "set", name, value })));
    const planned = plan(state, picture);
    return [planned.type, ...warnings(state, picture, planned, 10).map((name) => name.replace("pictureWinWarn", ""))];
  };
  assert.deepEqual(names("image/webp"), ["image/webp", "Webp"]);
  assert.deepEqual(names("image/webp", ["format", "png"]), ["image/png"]);
  assert.deepEqual(names("image/png", ["shadow", true]), ["image/png", "ShadowGround", "Burn"]);
  // a photo stays one with a shadow; round corners need transparency
  assert.deepEqual(names("image/jpeg", ["shadow", true]), ["image/jpeg", "Burn"]);
  assert.deepEqual(names("image/jpeg", ["shadow", true], ["radius", 5]), ["image/png", "Burn"]);
  assert.deepEqual(names("image/jpeg", ["radius", 5], ["format", "jpeg"]), ["image/jpeg", "Alpha", "Burn"]);
});

test("undo, redo, reset, and a long history keeps its start", () => {
  const first = start(), steps = history(first);
  assert.equal(steps.canUndo(), false);
  steps.push(steps.present());
  assert.equal(steps.canUndo(), false);
  for (let i = 1; i <= HISTORY_MOST + 50; i += 1) steps.push({ ...first, hspace: i });
  let count = 0;
  while (steps.canUndo()) {
    steps.undo();
    count += 1;
  }
  assert.equal(steps.present(), first);
  assert.equal(count, HISTORY_MOST - 1);
  steps.redo();
  assert.equal(steps.canRedo(), true);
});

test("reset puts back the picture, not its place and texts", () => {
  const first = start(), kept = { align: "left", wrap: true, hspace: 3, vspace: 4, alt: "a", caption: "c", link: "#x" };
  const placed = { ...first, ...kept };
  assert.equal(resetPicture(first, first), first);
  assert.equal(resetPicture(placed, first), placed);
  const s = run(placed, PICTURE, { type: "turn", angle: 90 }, { type: "cropField", field: "width", value: 9 }, { type: "size", side: "width", value: 5 },
    ...Object.entries({ shadow: true, radius: 5, borderWidth: 2, format: "jpeg", preset: "96", quality: 5 }).map(([name, value]) => ({ type: "set", name, value })));
  assert.deepEqual(resetPicture(s, first), placed);
});

// ---- what is read and sent ----
const DATA = dataUrl(900);
const NEW = "data:image/png;base64,AAAA";
const answer = (html, more = {}) => ({ ok: true, token: "t1", html, data: null, ...more });
const opened = (html, more, decoded = BOUNDS) => {
  const { info, data } = readAnswer(answer(html, more), window);
  const { picture, state } = open(info, data, data ? decoded : null);
  const target = (s, now) => wanted(info, state, s, picture, now);
  const read = target(state);
  const set = (...pairs) => run(state, picture, ...pairs.map(([name, value]) => ({ type: "set", name, value })));
  // the message for a state, and the <img> after it
  const message = (s, now = read, more_ = {}) => applyMessage(info, now, target(s, now), { read, data: NEW, ...more_ });
  const after = (s) => imgOf(changedImg(html, message(s)));
  return { info, data, picture, state, read, target, set, message, after };
};

test("what was read", () => {
  const { info, picture, state } = opened(
    `<img src="${DATA}" alt="A tree" width="200" height="150" align="left" hspace="9" vspace="4" moz-do-not-send="false" onerror="x()" style="float: left; border-radius: 8px">`,
    { link: "https://example.org/", caption: "" });
  assert.deepEqual([picture.natural, picture.pixels, picture.type, picture.bytes], [BOUNDS, true, "image/png", 900]);
  assert.deepEqual([state.align, state.wrap, state.hspace, state.vspace, state.radius, state.shadow, state.effect], ["left", true, 9, 4, 8, false, "style"]);
  assert.deepEqual([state.alt, state.link, state.caption], ["A tree", "https://example.org/", ""]);
  assert.equal("onerror" in info.attrs, false);
  assert.equal(readAnswer({ ok: false }, window), null);
  assert.equal(readAnswer(answer("<p>no picture</p>"), window), null);
  const captioned = opened(`<img src="${DATA}" width="200" height="150">`,
    { caption: "Fig", paragraphAlign: "center", place: { align: "right", wrap: true, hspace: 5, vspace: 6 } }).state;
  assert.deepEqual([captioned.caption, captioned.align, captioned.wrap, captioned.hspace, captioned.vspace], ["Fig", "right", true, 5, 6]);
});

test("hostile answers: wrong types, long and deep HTML", () => {
  for (const token of [{}, 5, null, undefined, ["t"]]) assert.equal(readAnswer(answer("<img>", { token }), window).info.token, "");
  for (const html of [null, 5, {}, []]) assert.equal(readAnswer(answer(html), window), null);
  assert.deepEqual(readAnswer(answer("<b>".repeat(5000) + "<img>"), window), { error: "pictureWinErrLong" });
  assert.deepEqual(readAnswer(answer(`"data:${"<b>".repeat(5000)}"<img>`), window), { error: "pictureWinErrLong" });
  // the bytes of a picture do not count
  assert.equal(readAnswer(answer(`<img src="${dataUrl(3000000)}">`), window).info.address.length, 500);
  const deep = `${"<div>".repeat(Math.floor((MAX_HTML - 5) / 5))}<img>`, from = Date.now();
  assert.ok(readAnswer(answer(deep), window).info);
  assert.ok(Date.now() - from < 2000, `${Date.now() - from} ms`);
  for (const [url, type] of [["data:image/jpg;base64,A", "image/jpeg"], ["data:image/png;charset=x;base64,A", "image/png"], ["data:image/svg+xml,A", null],
    ["data:image/png", null], ["data:image/png;x y,A", null], [null, null]]) assert.equal(typeOfData(url), type, url);
});

test("the img after an apply; no address is sent", () => {
  const { set, message, after } = opened(`<img src="cid:part1@example.org" width="200" height="150" style="opacity: 1; color: #000000">`, { data: DATA });
  const s = set(["align", "right"], ["wrap", true], ["alt", 'a "b" <c>'], ["borderWidth", 1.5]);
  assert.deepEqual(message(s).attrs, { align: "right", hspace: "12", vspace: "6", alt: 'a "b" <c>' });
  const img = after(s);
  assert.equal(img.getAttribute("src"), "cid:part1@example.org");
  assert.match(img.getAttribute("style"), /color: #000000.*float: right; margin: 4\.5pt 9pt; border: 1\.5pt solid #000000/);
  // the result has nothing the output rules object to
  assert.deepEqual(CS.out.lintHtml(`<p>${img.outerHTML}</p>`, { window }).filter((f) => f.severity === "error" && f.rule !== "font"), []);
});

test("an alt text is text, whatever stands in it", () => {
  const text = 'see </script> and "<b>" -->';
  const { state, set, after, message } = opened(`<img src="cid:a@example.org" alt="${text.replace(/"/g, "&quot;")}">`);
  assert.equal(state.alt, text);
  assert.equal(changesNothing(message(state)), true);
  assert.equal(after(set(["alt", `${text}!`])).getAttribute("alt"), `${text}!`);
});

test("only what was changed is sent", () => {
  const html = `<img src="${DATA}" width="100%" border="0" vspace="3" style="margin: 4px 0 2px; border-top: 2pt solid #ff0000; border-bottom: 1pt dotted #00ff00; border-radius: 50%">`;
  const { state, set, message, after } = opened(html, { shown: { width: 300, height: 225 }, paragraphAlign: "justify" });
  const nothing = { cs: "picture-apply", token: "t1", attrs: {}, style: {}, paragraph: "keep", link: null, caption: null };
  assert.deepEqual(message(state), nothing);
  assert.equal(changesNothing(message(state)), true);
  assert.deepEqual(message(set(["alt", "x"])), { ...nothing, attrs: { alt: "x" } });
  assert.deepEqual(message(set(["align", "right"])), { ...nothing, paragraph: "right" }, "its own margins stay");
  assert.deepEqual(message(set(["align", "right"], ["wrap", true])),
    { ...nothing, attrs: { align: "right", hspace: "12", vspace: "6" }, style: { margin: "4.5pt 9pt", float: "right" } }, "a justified paragraph stays");
  const border = after(set(["borderStyle", "dashed"]));
  assert.equal(border.getAttribute("style"), "margin: 4px 0 2px; border-radius: 50%; border: 2pt dashed #ff0000");
  assert.deepEqual([border.getAttribute("width"), border.hasAttribute("border")], ["100%", false]);
});

test("back to what was read after an apply", () => {
  const html = '<img src="cid:a@example.org" width="50%" align="middle" style="margin: 1pt; margin-left: 5pt">';
  const { info, state, set, target, message, read } = opened(html, { data: DATA, shown: { width: 200, height: 150 }, paragraphAlign: "center", link: "ftp://example.org/x" });
  assert.equal(state.align, "center");
  const s = set(["align", "left"], ["wrap", true], ["alt", "x"], ["link", "example.org"]), there = target(s);
  assert.equal(message(s).paragraph, "none", "the alignment was the one the control showed");
  const back = applyMessage(info, there, target(state, there), { read });
  assert.deepEqual([back.attrs, back.style, back.paragraph], [{ align: "middle", hspace: null, vspace: null, alt: null },
    { margin: "1pt", "margin-left": "5pt", float: null }, "center"]);
  assert.equal(imgOf(changedImg(changedImg(html, message(s)), back)).getAttribute("style"), "margin: 1pt; margin-left: 5pt");
  assert.equal(refusal(there, target(state, there)), "pictureWinErrLink", "a link that is not taken is not sent back");
  assert.equal(refusal(read, target(state)), null, "it stays when it is not changed");
});

test("a written picture: its bytes, no trace of the old one, a size when none is fixed", () => {
  const { state, picture, set, target, message, after } = opened(`<img src="https://example.org/a.png" srcset="b.png 2x" sizes="9px" moz-do-not-send="true">`, { data: DATA });
  const s = reduce(state, picture, { type: "turn", angle: 90 });
  assert.deepEqual(message(s).attrs, { src: NEW, srcset: null, sizes: null, "moz-do-not-send": null, width: "300", height: "400" });
  assert.deepEqual([...after(s).attributes].map((a) => a.name), ["src", "width", "height"]);
  const there = target(s);
  assert.deepEqual(message(state, there, { data: DATA }).attrs, { src: DATA, srcset: null, sizes: null, "moz-do-not-send": null, width: null, height: null });
  // the picture is written already
  assert.deepEqual(message(run(s, picture, { type: "set", name: "alt", value: "x" }), there).attrs, { alt: "x" });
  // a format alone keeps the size on screen
  assert.deepEqual([message(set(["format", "jpeg"])).attrs.width, message(set(["alt", "x"])).attrs.width], ["400", undefined]);
});

test("force says everything that was changed since the picture was read", () => {
  const { state, picture, set, target, message } = opened(`<img src="${DATA}" width="400" height="300">`);
  const one = run(set(["alt", "x"], ["align", "center"]), picture, { type: "mirror", axis: "vertical" }), there = target(one);
  assert.equal(changesNothing(message(one, there)), true);
  const again = message(one, there, { force: true });
  assert.deepEqual([again.force, again.attrs.src, again.attrs.alt, again.attrs.width, again.paragraph], [true, NEW, "x", undefined, "center"]);
  assert.equal(message(state, there, { force: true, data: DATA }).attrs.src, DATA);
});

test("shadow and corners as style, kept as written until they are changed", () => {
  const style = "box-shadow: 1px 1px 2px #123456; border-radius: 4px";
  const { state, picture, set, message, after } = opened(`<img src="${DATA}" width="400" height="300" style="${style}">`);
  assert.deepEqual(message(state).style, {});
  assert.equal(after(set(["shadow", false], ["radius", 0])).getAttribute("style"), null);
  assert.equal(after(set(["effect", "burn"])).getAttribute("style"), null);
  assert.equal(after(run(state, picture, { type: "set", name: "radius", value: 9 })).getAttribute("style"), "box-shadow: 1px 1px 2px #123456; border-radius: 9px");
  const plain = opened(`<img src="${DATA}">`), added = plain.set(["effect", "style"], ["shadow", true], ["radius", 6]);
  assert.deepEqual(plain.message(added).style, { "border-radius": "6px", "box-shadow": "2pt 2pt 4pt #808080" });
  assert.equal(plan(added, plain.picture).encode, false);
});

test("a picture centred by its own style stays so until it is placed", () => {
  const { info, state, set, target, message, read } = opened(
    `<img src="${DATA}" width="40" height="30" style="display: block; margin-left: auto; margin-right: auto">`);
  assert.equal(state.align, "center");
  assert.equal(changesNothing(message(state)), true);
  const left = message(set(["align", "left"]));
  assert.deepEqual([left.style, left.paragraph], [{ display: null, "margin-left": null, "margin-right": null }, "left"]);
  // what the sanitiser would take away is not sent back: the paragraph centres it
  const there = target(set(["align", "left"])), back = applyMessage(info, there, target(state, there), { read });
  assert.deepEqual([back.style, back.paragraph], [{}, "center"]);
});

test("a width in percent stays until the size is changed", () => {
  for (const width of ['width="50%"', 'style="width: 50%"']) {
    const { state, picture, after, message } = opened(`<img src="${DATA}" ${width}>`, { shown: { width: 200, height: 150 } });
    assert.deepEqual(sizeOf(state, picture), { width: 200, height: 150 });
    assert.equal(changesNothing(message(state)), true);
    const img = after(reduce(state, picture, { type: "size", side: "width", value: 100 }));
    assert.deepEqual([img.getAttribute("width"), img.getAttribute("height"), img.getAttribute("style")], ["100", "75", null]);
  }
});

test("a remote picture keeps its address; one of unknown size keeps its sides and gets no caption", () => {
  const { info, picture, state, data, set, target, message, read } = opened(`<img src="https://example.org/a.png">`);
  assert.deepEqual([data, picture.pixels, picture.natural, info.address], [null, false, null, "https://example.org/a.png"]);
  assert.equal(sizeOf(state, picture), null);
  assert.deepEqual(message(set(["alt", "x"])).attrs, { alt: "x" });
  assert.equal(refusal(read, target(set(["caption", "x"]))), "pictureWinErrCaptionSize");
  const known = opened(`<img src="https://example.org/a.png" width="80" height="60">`);
  assert.deepEqual([known.picture.natural, known.picture.real, known.state.enlarge], [{ width: 80, height: 60 }, false, true]);
});

test("an address that was read is never sent", () => {
  for (const src of ["javascript:alert(1)", " java\tscript:alert(1)", "\u0001javascript:x", "file:///a.png", "blob:x", "data:image/svg+xml,x", "cid:x@example.org"]) {
    const { info, state, set, message } = opened(`<img src="${src}" alt="a">`);
    assert.equal("src" in info.attrs, false);
    assert.deepEqual([message(state).attrs, message(set(["alt", "b"])).attrs, message(set(["alt", "b"]), undefined, { force: true }).attrs], [{}, { alt: "b" }, { alt: "b" }]);
  }
});

test("a caption has the placing and the width; without it they go back", () => {
  const { state, picture, set, target, message, read, info } = opened(`<img src="${DATA}" width="50%" align="right" hspace="8">`,
    { shown: { width: 200, height: 150 }, paragraphAlign: "justify" });
  const s = set(["caption", " Figure 1 "]), first = message(s);
  assert.deepEqual(first.caption, { text: "Figure 1", widthPx: 200, align: "right", wrap: true, hspace: 8, vspace: 0 });
  assert.deepEqual([first.attrs, first.paragraph], [{ width: "200", height: "150", align: null, hspace: null }, "keep"]);
  const there = target(s), wider = run(s, picture, { type: "size", side: "width", value: 100 });
  assert.deepEqual(message(wider, there).caption, { text: null, widthPx: 100, align: "right", wrap: true, hspace: 8, vspace: 0 }, "the text stays");
  const gone = applyMessage(info, there, target(state, there), { read });
  assert.deepEqual([gone.caption, gone.paragraph, gone.attrs.align, gone.attrs.hspace], ["", "justify", "right", "8"]);
  const was = opened(`<img src="${DATA}" width="200" height="150">`, { caption: "Fig", place: { align: "center", wrap: false } });
  assert.equal(changesNothing(was.message(was.state)), true);
  assert.deepEqual([was.message(was.set(["caption", ""])).caption, was.message(was.set(["caption", ""])).paragraph], ["", "center"]);
});

test("links", () => {
  const same = ["https://example.org/a?b=1", "http://example.org", "https://παράδειγμα.gr/α#β", "https://[::1]:80/", "mailto:name@example.org",
    "mailto:?subject=x", "tel:123", "#top", "https://localhost:3000/x"];
  for (const link of same) assert.equal(normalizeLink(link), link, link);
  for (const [text, taken] of [["", ""], ["  ", ""], ["\u200b", ""], [null, ""], ["example.org/a", "https://example.org/a"], ["example.org:8080", "https://example.org:8080"],
    ["παράδειγμα.gr", "https://παράδειγμα.gr"], ["192.0.2.1/x", "https://192.0.2.1/x"], ["name@example.org", "mailto:name@example.org"],
    ["tel:+30 210 1234567", "tel:+302101234567"], ["mailto:a@example.org?subject=Γεια σου", "mailto:a@example.org?subject=Γεια%20σου"],
    ["https://exa\u202emple.org/\u0000a\u200b", "https://example.org/a"],
    ["javascript:alert(1)", null], ["java\tscript:alert(1)", null], ["file:///etc", null], ["data:text/html,x", null], ["two words", null], ["word", null],
    ["https:x", null], ["https://", null], ["http://", null], ["https:\\\\example.org", null], ["https://a b.org", null], ["https://name@example.org", null],
    ['https://example.org/"x', null], ["mailto:", null], ["mailto:x", null], ["tel:", null], ["tel:x", null], ["#", null], ["1.2", null], ["3.5.7", null], ["a.b", null]]) {
    assert.equal(normalizeLink(text), taken, String(text));
    if (taken) assert.equal(normalizeLink(taken), taken);
  }
  const from = Date.now();
  for (const long of ["a.".repeat(50000), "a@".repeat(50000), "tel:1".repeat(20000), "mailto:?".repeat(20000)]) normalizeLink(long);
  assert.ok(Date.now() - from < 1000, `${Date.now() - from} ms`);
});

test("typed numbers", () => {
  const of = (text, mark, units = ["px", "cm", "mm", "in", "pt", "%"]) => {
    const { value, unit, error } = typed(text, { mark, unit: "px", units });
    return error ?? `${value} ${unit}`;
  };
  for (const [text, en, el] of [["1.200", "1.2 px", "1200 px"], ["1,200", "1200 px", "1.2 px"], ["1,5", "number", "1.5 px"], ["1.5", "1.5 px", "number"],
    ["1,234,567.5", "1234567.5 px", "number"], ["1.234.567,5", "number", "1234567.5 px"], ["0,200", "number", "0.2 px"], [".5", "0.5 px", "number"],
    ["12", "12 px", "12 px"], ["\u22125", "-5 px", "-5 px"], ["5 εκ.", "5 cm", "5 cm"], ["5cm", "5 cm", "5 cm"], ["5 ΜΜ", "unit", "unit"], ["5 MM", "5 mm", "5 mm"],
    ['2"', "2 in", "2 in"], ["2 στ.", "2 pt", "2 pt"], ["5 %", "5 %", "5 %"], ["5 km", "unit", "unit"], ["", "number", "number"], ["px", "number", "number"],
    ["1e3", "number", "number"], ["1 2", "number", "number"], ["1..2", "number", "number"], ["9".repeat(50), "number", "number"], [null, "number", "number"]]) {
    assert.deepEqual([of(text, "."), of(text, ",")], [en, el], String(text));
  }
  assert.equal(of("5 cm", ".", ["px"]), "unit");
  assert.deepEqual([convert(1, "in", "px"), convert(96, "px", "pt"), convert(5, "%", "px")], [96, 72, 5]);
});

test("a value inside the limits is taken as it is", () => {
  const odd = { ...PICTURE, natural: { width: 397, height: 101 } };
  const types = { "crop-x": "x", "crop-y": "y", "crop-width": "width", "crop-height": "height" };
  for (const actions of [[], [{ type: "turn", angle: 90 }], [{ type: "ratio", value: "4:3" }], [{ type: "enlarge", value: true }, { type: "size", side: "width", value: 900 }],
    [{ type: "lock", value: false }, { type: "size", side: "width", value: 50 }], [{ type: "lock", value: false }, { type: "size", side: "width", value: 50 }, { type: "lock", value: true }]]) {
    const s = run(start(odd), odd, ...actions);
    for (const [name, field] of Object.entries(types)) {
      for (const value of limits(s, odd, name)) assert.equal(reduce(s, odd, { type: "cropField", field, value }).crop[field], value, `${name} ${value}`);
    }
    for (const side of ["width", "height"]) {
      for (const value of limits(s, odd, `size-${side}`)) assert.equal(sizeOf(reduce(s, odd, { type: "size", side, value }), odd)[side], value, `${side} ${value}`);
    }
    for (const value of limits(s, odd, "percent")) assert.equal(percentOf(reduce(s, odd, { type: "percent", value })), value);
  }
  assert.equal(limits(start({ ...PICTURE, natural: null }), { ...PICTURE, natural: null }, "size-width"), null);
  assert.equal(limits(start(), PICTURE, "other"), null);
});

// ---- texts, colours, safety ----
const read = (path) => readFileSync(new URL(`../../src/${path}`, import.meta.url), "utf8");
const FILES = readdirSync(new URL("../../src/ui/picture/", import.meta.url)).map((f) => `ui/picture/${f}`);

test("every text of the window is a key with the prefix, or one the add-on has", () => {
  const en = JSON.parse(read("_locales/en/messages.json")), el = JSON.parse(read("_locales/el/messages.json"));
  const code = FILES.map(read).join("\n");
  const used = new Set([...code.matchAll(/data-i18n(?:-title|-label)?="(\w+)"/g), ...code.matchAll(/"(pictureWin[A-Z]\w*)"/g),
    ...code.matchAll(/msg\("(\w+)"/g)].map((m) => m[1]));
  used.delete("pictureWindow"); // the name of the stored value
  assert.ok(used.size > 100, String(used.size));
  for (const name of used) assert.ok(name.startsWith("pictureWin") || (en[name] && el[name]), name);
  // once the texts of the window are in the add-on, all of them are
  if (Object.keys(en).some((name) => name.startsWith("pictureWin"))) {
    for (const name of used) assert.ok(en[name] && el[name], name);
  }
  for (const code_ of ["no-picture", "gone", "changed", "fence", "plain-text", "not-ready", "not-applied", "not-restored", "bad-argument", "x"]) {
    assert.match(errorName(code_), /^pictureWinErr/);
  }
  assert.equal(errorName("hidden-style"), "errorHiddenStyle");
  // no visible text stands in the page itself, but the ratios
  const doc = new window.DOMParser().parseFromString(read("ui/picture/picture.html"), "text/html");
  const walker = doc.createTreeWalker(doc.body, 4);
  while (walker.nextNode()) assert.match(walker.currentNode.textContent.trim(), /^(\d+:\d+)?$/);
});

test("no unsafe way to build the page, nothing from the network", () => {
  for (const path of FILES) {
    assert.doesNotMatch(read(path), /innerHTML\s*=|outerHTML\s*=|insertAdjacentHTML|document\.write|new Function|\beval\(|\bfetch\(|XMLHttpRequest/, path);
  }
  assert.doesNotMatch(read("ui/picture/picture.html"), /(src|href)="(https?:)?\/\/|<script(?![^>]*\bsrc=)|\son\w+=/i);
  assert.doesNotMatch(read("ui/picture/picture.css"), /url\(|@import/);
});

test("the colours have a contrast of 4.5 : 1, light and dark", () => {
  const css = read("ui/shared/theme.css");
  const blocks = [...css.matchAll(/:root \{([^}]*)\}/g)].map((m) => Object.fromEntries([...m[1].matchAll(/--([\w-]+): (#[0-9a-f]{6})/g)].map((v) => [v[1], v[2]])));
  assert.equal(blocks.length, 2);
  const light = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  for (const colors of blocks) {
    for (const [front, back] of [["text", "back"], ["text", "field"], ["text", "hover"], ["text", "on"], ["text", "note"], ["text", "error-back"], ["quiet", "back"]]) {
      assert.ok(contrast(colors[front], colors[back]) >= 4.5, `${front} on ${back}: ${contrast(colors[front], colors[back]).toFixed(2)}`);
    }
  }
});

test("a size of the style wins over the attributes, as the editor shows it", () => {
  const { state, picture, message } = opened(`<img src="${DATA}" width="80" height="40" style="width: 120px; height: 60px">`,
    { shown: { width: 120, height: 60 } });
  assert.deepEqual(sizeOf(state, picture), { width: 120, height: 60 });
  assert.equal(changesNothing(message(state)), true);
  // attributes and style that say the same are read from the attributes, whatever is shown
  const same = opened(`<img src="${DATA}" width="80" height="40" style="width: 80px; height: 40px">`, { shown: { width: 40, height: 20 } });
  assert.deepEqual(sizeOf(same.state, same.picture), { width: 80, height: 40 });
});
