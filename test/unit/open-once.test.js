/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// One window for a request that comes twice, as the background page was put to rest while the window opened.

import { test } from "node:test";
import assert from "node:assert/strict";
import { openOnce } from "../../src/ui/shared/open-once.js";

const PATH = "ui/check/check.html?tab=7", URL = "ext://ui/check/check.html?tab=7";
let session, windows, create, front;
globalThis.browser = {
  runtime: { getURL: (path) => `ext://${path}` },
  storage: { session: {
    get: async (key) => (key in session ? { [key]: session[key] } : {}),
    set: async (values) => { Object.assign(session, values); },
    remove: async (key) => { delete session[key]; },
  } },
  windows: {
    getAll: async () => windows,
    create: async (what) => create(what),
    update: async (id, { focused }) => { if (focused) front = id; },
  },
};
function start() {
  session = {};
  windows = [];
  front = null;
  create = (what) => {
    const made = { id: windows.length + 1, tabs: [{ url: what.url }], what };
    windows.push(made);
    return made;
  };
}

test("a window that opened leaves nothing written down; another request takes it, another message gets its own", async () => {
  start();
  const first = await openOnce(PATH, { width: 5 });
  assert.deepEqual(first.what, { type: "popup", url: URL, width: 5 });
  assert.deepEqual(session, {});
  assert.equal(await openOnce(PATH, {}), first);
  assert.equal((await openOnce(PATH.replace("7", "70"), {})).id, 2);
});

test("the background page went to rest while the window opened: the second request takes that window when its address shows", async () => {
  start();
  const made = { id: 1, tabs: [{ url: "about:blank" }] };
  create = () => { windows.push(made); return new Promise(() => {}); }; // the answer never comes
  openOnce(PATH, {});
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  assert.equal(windows.length, 1);
  create = () => assert.fail("a second window");
  setTimeout(() => { made.tabs[0].url = URL; }, 120);
  assert.equal(await openOnce(PATH, {}), made);
  assert.deepEqual(session, {});
});

test("a window that is there and that nobody knows of comes to the front at the first request", async () => {
  start();
  const made = { id: 9, tabs: [{ url: URL }] };
  windows = [{ id: 8, tabs: [{ url: "ext://ui/check/check.html?tab=70" }] }, made];
  create = () => assert.fail("a second window");
  assert.equal(await openOnce(PATH, {}), made);
  assert.equal(front, 9);
});

test("the background page went to rest before a window came: the second request opens it", async () => {
  start();
  session[`opening:${URL}`] = Date.now();
  windows = [{ id: 40, tabs: [{ url: "ext://ui/check/check.html?tab=70" }] }];
  const t0 = Date.now();
  assert.equal((await openOnce(PATH, {}, 200)).id, 2);
  assert.ok(Date.now() - t0 >= 190, "it waits for the window that may be on its way");
  assert.deepEqual(session, {});
});

test("an opening that was written down longer ago than the wait is over: the window opens at once", async () => {
  start();
  create = () => new Promise(() => {}); // the background page goes to rest, the user closes the window
  openOnce(PATH, {}, 100);
  await new Promise((resolve) => { setTimeout(resolve, 150); });
  assert.deepEqual(Object.keys(session), [`opening:${URL}`]);
  const made = { id: 3, tabs: [{ url: URL }] };
  create = () => made;
  const t0 = Date.now();
  assert.equal(await openOnce(PATH, {}, 100), made);
  assert.ok(Date.now() - t0 < 50, `${Date.now() - t0} ms`);
  assert.deepEqual(session, {});
});

test("the clock was set back after an opening was written down: no longer wait than the one for a new one", async () => {
  start();
  session[`opening:${URL}`] = Date.now() + 3600000;
  const t0 = Date.now();
  assert.equal((await openOnce(PATH, {}, 100)).id, 1);
  assert.ok(Date.now() - t0 < 1000, `${Date.now() - t0} ms`);
});

test("a window that cannot be opened: the error is passed on and nothing stays written down", async () => {
  start();
  create = () => { throw new Error("no window"); };
  await assert.rejects(openOnce(PATH, {}), /no window/);
  assert.deepEqual(session, {});
});
