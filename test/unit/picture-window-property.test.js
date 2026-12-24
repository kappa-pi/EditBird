/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// 500 random pictures, 20 random actions each: the drawing adapter only ever gets numbers inside
// the source, the size sent is the one the fields show, and undo leads back to the first state.

import assert from "node:assert/strict";
import test from "node:test";
import "../../src/engine/css-text.js";
import "../../src/engine/picture.js";
import "../../src/engine/sanitize.js";
import "../../src/vendor/purify.min.js";

import { HANDLES, isFull } from "../../src/ui/picture/frame.js";
import { applyMessage, wanted } from "../../src/ui/picture/form.js";
import { MAX_PX, RATIOS, history, initialState, plan, reduce, shownNatural, sizeOf } from "../../src/ui/picture/state.js";
import { changedImg, imgOf } from "../fixtures/picture-window/fakes.js";

const PICTURES = 500;
const ACTIONS = 20;

// mulberry32: the same run every time.
function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function maker(rand) {
  const int = (least, most) => least + Math.floor(rand() * (most - least + 1));
  const one = (list) => list[int(0, list.length - 1)];
  // mostly ordinary sizes, some of one px and some above the limit
  const side = () => one([int(1, 8), int(16, 800), int(300, 4000), int(9000, 14000)]);
  const delta = () => one([int(-3, 3), int(-200, 200), int(-20000, 20000), rand() * 50 - 25]);
  const value = () => one([int(1, 50), int(1, 4000), int(9000, 30000), rand() * 500, 0, -4, Number.NaN]);
  const actions = [
    () => ({ type: "drag", handle: one(HANDLES), dx: delta(), dy: delta() }),
    () => ({ type: "move", dx: delta(), dy: delta() }),
    () => ({ type: "cropField", field: one(["x", "y", "width", "height"]), value: value() }),
    () => ({ type: "ratio", value: one(RATIOS) }),
    () => ({ type: "turn", angle: one([90, -90]) }),
    () => ({ type: "mirror", axis: one(["horizontal", "vertical"]) }),
    () => ({ type: "size", side: one(["width", "height"]), value: value() }),
    () => ({ type: "percent", value: value() }),
    () => ({ type: "lock", value: rand() < 0.5 }),
    () => ({ type: "enlarge", value: rand() < 0.5 }),
    () => ({ type: "set", name: "preset", value: one(["all", "96", "192"]) }),
    () => ({ type: "set", name: one(["shadow", "wrap"]), value: rand() < 0.5 }),
    () => ({ type: "set", name: one(["radius", "borderWidth"]), value: int(0, 40) }),
    () => ({ type: "set", name: "effect", value: one(["burn", "style"]) }),
    () => ({ type: "undo" }),
    () => ({ type: "redo" }),
  ];
  return { int, one, side, action: () => one(actions)() };
}

const whole = (...numbers) => numbers.every(Number.isInteger);
const within = (r, width, height) => whole(r.x, r.y, r.width, r.height)
  && r.x >= 0 && r.y >= 0 && r.width >= 1 && r.height >= 1 && r.x + r.width <= width && r.y + r.height <= height;

test(`${PICTURES} pictures with ${ACTIONS} actions each`, () => {
  const { int, side, action } = maker(random(20261224));
  const seen = { jobs: 0, undone: 0, refused: 0, types: new Set() };
  for (let n = 0; n < PICTURES; n += 1) {
    const natural = { width: side(), height: side() };
    const picture = { natural, real: true, pixels: true, type: "image/png", bytes: 1000 };
    const given = int(0, 1) ? { width: int(1, natural.width), height: null } : {};
    const first = initialState(picture, given);
    const info = { attrs: { border: "2" }, style: { "margin-left": "3pt", color: "#123456" }, given: { link: "" }, insert: true, paragraphAlign: "justify" };
    // every tenth picture is applied after each action
    let now = wanted({ ...info, insert: false }, first, first, picture), html = '<img src="cid:x@example.org" border="2" style="margin-left: 3pt; color: #123456">';
    const steps = history(first);
    const trace = [];
    for (let i = 0; i < ACTIONS; i += 1) {
      const next = action();
      trace.push(next);
      const context = () => `picture ${n} ${JSON.stringify(natural)} ${JSON.stringify(trace)}`;
      const before = steps.present();
      if (next.type === "undo" || next.type === "redo") {
        steps[next.type]();
        seen.undone += 1;
      } else {
        const after = reduce(before, picture, next);
        if (after === before) seen.refused += 1;
        steps.push(after);
      }
      seen.types.add(next.type);
      const state = steps.present();
      const bounds = shownNatural(natural, state.rotation);
      assert.ok(within(state.crop, bounds.width, bounds.height), context());

      const { size, job, encode } = plan(state, picture);
      // what the fields show
      assert.deepEqual(size, sizeOf(state, picture), context());
      assert.ok(whole(size.width, size.height) && size.width >= 1 && size.height >= 1
        && size.width <= MAX_PX && size.height <= MAX_PX, context());
      // one px more only where a side is rounded up to 1
      if (!state.enlarge) {
        assert.ok(size.width <= Math.max(1, state.crop.width) && size.height <= Math.max(1, state.crop.height), context());
      }
      const target = wanted(info, first, state, picture, now);
      assert.deepEqual([target.attrs.width, target.attrs.height], [String(size.width), String(size.height)], context());
      if (n % 10 === 0) {
        html = changedImg(html, applyMessage({ token: "t" }, now, target, { data: "data:image/png;base64,AAAA" }));
        now = target;
        const img = imgOf(html);
        for (const [name, value] of Object.entries(target.attrs)) assert.equal(img.getAttribute(name), value, context());
        const style = { color: "#123456", ...Object.fromEntries(Object.entries(target.style).filter(([, value]) => value !== null)) };
        assert.deepEqual(Object.fromEntries(globalThis.CS.cssText.parseDecls(img.getAttribute("style")).map((d) => [d.name, d.value])), style, context());
      }

      if (!encode) {
        assert.equal(job, null);
        assert.ok(isFull(state.crop, bounds) && state.rotation === 0 && !state.flip.horizontal && !state.flip.vertical, context());
        continue;
      }
      seen.jobs += 1;
      assert.ok(within(job.source, natural.width, natural.height), context());
      // the source pixels are those of the frame
      const turned = job.rotation % 180 !== 0;
      assert.deepEqual([job.source.width, job.source.height],
        turned ? [state.crop.height, state.crop.width] : [state.crop.width, state.crop.height], context());
      assert.ok(whole(job.width, job.height) && job.width >= 1 && job.height >= 1 && job.width <= MAX_PX && job.height <= MAX_PX, context());
      assert.ok(job.width <= state.crop.width && job.height <= state.crop.height, context());
      assert.ok(within(job.rect, job.width, job.height), context());
    }
    while (steps.canUndo()) steps.undo();
    assert.deepEqual(steps.present(), first);
  }
  // every kind of action was taken
  assert.equal(seen.types.size, 13);
  assert.ok(seen.jobs > 3000, `jobs ${seen.jobs}`);
  assert.ok(seen.undone > 500, `undo and redo ${seen.undone}`);
});
