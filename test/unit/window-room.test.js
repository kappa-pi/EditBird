/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// On a small screen or with a large display scale: the popup takes the room there is (ui/panel/room.js),
// a window larger than the screen is made as large as the screen (ui/shared/fit.js).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";
import { roomFor } from "../../src/ui/panel/room.js";

test("a popup with room for 600 px has no limit", () => {
  assert.equal(roomFor({ top: 208, from: 0, tall: 1040 }), null);
  assert.equal(roomFor({ top: 900, from: 0, tall: 1040 }), null, "above the button");
});

test("a popup takes the room on the larger side of its button", () => {
  assert.equal(roomFor({ top: 207.5, from: 0, tall: 570 }), 359);
  assert.equal(roomFor({ top: 367.5, from: 0, tall: 570 }), 336);
  assert.equal(roomFor({ top: 247.5, from: 40, tall: 570 }), 359, "a task bar at the top");
});

test("a button that is not on the screen, or no numbers: no limit", () => {
  for (const top of [1200, -50, NaN, undefined]) assert.equal(roomFor({ top, from: 0, tall: 570 }), null);
  assert.equal(roomFor({ top: 100, from: 0, tall: 0 }), null);
});

const code = readFileSync(new URL("../../src/ui/shared/fit.js", import.meta.url), "utf8");
async function fitted({ width, height, left, top }, screen, own = {}) {
  const updates = [], loads = [], errors = [];
  const window = { outerWidth: width, outerHeight: height, screenX: left, screenY: top, screen, addEventListener: (type, run) => loads.push([type, run]) };
  const browser = { windows: {
    getCurrent: async () => ({ id: 7, type: "popup", state: "normal", ...own }),
    update: async (id, change) => { updates.push([id, { ...change }]); },
  } };
  vm.runInNewContext(code, { window, browser, console: { error: (e) => errors.push(e) } });
  assert.deepEqual(loads.map(([type]) => type), ["load"]);
  await loads[0][1]();
  assert.deepEqual(errors, []);
  return updates;
}
const SCREEN = { availLeft: 0, availTop: 0, availWidth: 960, availHeight: 570 };

test("a window that fits stays as it is, also when a part of it is off the screen", async () => {
  assert.deepEqual(await fitted({ width: 480, height: 360, left: 240, top: 105 }, SCREEN), []);
  assert.deepEqual(await fitted({ width: 480, height: 360, left: -8, top: 300 }, SCREEN), []);
});

test("a window that is larger than the screen is made to fit and moved into it", async () => {
  assert.deepEqual(await fitted({ width: 900, height: 640, left: 30, top: -35 }, SCREEN), [[7, { left: 30, top: 0, width: 900, height: 570 }]]);
  assert.deepEqual(await fitted({ width: 1000, height: 700, left: -20, top: -65 }, SCREEN), [[7, { left: 0, top: 0, width: 960, height: 570 }]]);
});

test("a second screen beside the first", async () => {
  const second = { availLeft: 1920, availTop: 40, availWidth: 800, availHeight: 500 };
  assert.deepEqual(await fitted({ width: 900, height: 400, left: 1870, top: 90 }, second), [[7, { left: 1920, top: 90, width: 800, height: 400 }]]);
});

test("the window of the mail program and a maximised one are never changed", async () => {
  const large = { width: 1100, height: 700, left: 0, top: 0 };
  for (const own of [{ type: "messageCompose" }, { type: "normal" }, { state: "maximized" }]) assert.deepEqual(await fitted(large, SCREEN, own), []);
});
