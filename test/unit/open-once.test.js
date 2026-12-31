/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// One window for a request that comes twice, as the background page was put to rest while the window opened.

import { test } from "node:test";
import assert from "node:assert/strict";
import { openOnce, pageLoaded } from "../../src/ui/shared/open-once.js";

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
// What the page of a window does as its first step.
function load(url = URL) {
  globalThis.window = { location: { href: url } };
  return pageLoaded();
}
const ago = (ms) => { session[`opening:${URL}`] = Date.now() - ms; };

test("a window that opened leaves nothing written down; another request takes it, another message gets its own", async () => {
  start();
  const first = await openOnce(PATH, { width: 5 });
  assert.deepEqual(first.what, { type: "popup", url: URL, width: 5 });
  assert.deepEqual(Object.keys(session), [`opening:${URL}`]); // the address may not show yet: the page takes it back
  await load(URL.replace("7", "70"));
  assert.deepEqual(Object.keys(session), [`opening:${URL}`]);
  await load();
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
});

test("the background page rests 30 s or more after its last call: the second request still waits for the address", async () => {
  start();
  ago(31000);
  const made = { id: 1, tabs: [{ url: "about:blank" }] };
  windows = [made];
  create = () => assert.fail("a second window");
  setTimeout(() => { made.tabs[0].url = URL; }, 200);
  assert.equal(await openOnce(PATH, {}), made);
});

test("a window that loaded and was closed: the next one opens at once, also after its opening was lost", async () => {
  start();
  create = () => new Promise(() => {}); // the background page goes to rest
  openOnce(PATH, {});
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  await load();
  const made = { id: 3, tabs: [{ url: URL }] };
  create = () => made;
  const t0 = Date.now();
  assert.equal(await openOnce(PATH, {}, 500), made);
  assert.ok(Date.now() - t0 < 100, `${Date.now() - t0} ms`);
});

test("an opening of more than two minutes ago counts for nothing: its window was closed before it loaded", async () => {
  start();
  ago(121000);
  const t0 = Date.now();
  assert.equal((await openOnce(PATH, {}, 500)).id, 1);
  assert.ok(Date.now() - t0 < 100, `${Date.now() - t0} ms`);
});

test("the window is closed in the moment it is found: a new one opens", async () => {
  start();
  windows = [{ id: 9, tabs: [{ url: URL }] }];
  const api = globalThis.browser.windows, { update } = api;
  api.update = async () => { throw new Error("Invalid window ID: 9"); };
  const made = { id: 10, tabs: [{ url: URL }] };
  create = () => made;
  try {
    assert.equal(await openOnce(PATH, {}), made);
  } finally {
    api.update = update;
  }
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
