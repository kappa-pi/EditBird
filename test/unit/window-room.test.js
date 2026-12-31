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
import { keptBounds } from "../../src/ui/shared/settings.js";

test("a popup with room for 600 px has no limit", () => {
  assert.equal(roomFor({ top: 208, from: 0, tall: 1040 }), null);
  assert.equal(roomFor({ top: 900, from: 0, tall: 1040 }), null, "above the button");
});

test("a popup takes the room below its button, or the height of the screen when it goes above", () => {
  assert.equal(roomFor({ top: 207.5, from: 0, tall: 570 }), 359);
  assert.equal(roomFor({ top: 367.5, from: 0, tall: 570 }), 567, "above");
  assert.equal(roomFor({ top: 247.5, from: 40, tall: 570 }), 359, "a task bar at the top");
});

test("above the button counts only when there is clearly more room there", () => {
  // as measured: with a button of 29 px the mail program puts this popup below, with 378 px there and 376 above
  assert.equal(roomFor({ top: 406.35, from: 0, tall: 783 }), 373, "a taller button");
  // the largest font of the program makes it 43 px: below again, with 371 px there and 369 above
  assert.equal(roomFor({ top: 413.1, from: 0, tall: 783 }), 366, "the tallest button");
  // a button of 24 px: 380.30 px below and 378.70 above is below, 378.95 and 380.05 is above
  assert.equal(roomFor({ top: 403.65, from: 0, tall: 783 }), 376);
  assert.equal(roomFor({ top: 404.95, from: 0, tall: 783 }), 375, "near the change of the side: the smaller room, never cut");
  assert.equal(roomFor({ top: 303.33, from: 0, tall: 580 }), 273);
  assert.equal(roomFor({ top: 414, from: 0, tall: 783 }), 366, "19 px more above");
  assert.equal(roomFor({ top: 415, from: 0, tall: 783 }), null, "21 px more above, and 600 px have room");
  assert.equal(roomFor({ top: 314, from: 0, tall: 580 }), 577);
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

test("a window as large as the screen is stored with the size it was asked for", () => {
  const asked = { width: 760, height: 560 }, at = { left: 10, top: 0 }, screen = { availWidth: 612, availHeight: 435 };
  assert.deepEqual(keptBounds({ ...at, width: 612, height: 435 }, asked, screen), { ...at, ...asked });
  assert.deepEqual(keptBounds({ ...at, width: 612, height: 435 }, asked, { availWidth: 612.5, availHeight: 435.4 }), { ...at, ...asked }, "a screen with fractions");
  assert.deepEqual(keptBounds({ ...at, width: 500, height: 435 }, asked, screen), { ...at, width: 500, height: 560 }, "made narrower by the user");
  assert.deepEqual(keptBounds({ ...at, width: 700, height: 500 }, asked, { availWidth: 1920, availHeight: 1040 }), { ...at, width: 700, height: 500 }, "there is room");
  assert.deepEqual(keptBounds({ ...at, width: 1920, height: 1040 }, asked, { availWidth: 1920, availHeight: 1040 }), { ...at, width: 1920, height: 1040 }, "made larger by the user");
});

test("the window of the mail program and a maximised one are never changed", async () => {
  const large = { width: 1100, height: 700, left: 0, top: 0 };
  for (const own of [{ type: "messageCompose" }, { type: "normal" }, { state: "maximized" }]) assert.deepEqual(await fitted(large, SCREEN, own), []);
});
