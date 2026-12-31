/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// One window for a request that comes twice, as the background page was put to rest while the window opened.

import { test } from "node:test";
import assert from "node:assert/strict";
import { openOnce } from "../../src/ui/shared/open-once.js";

const PATH = "ui/check/check.html?tab=7", URL = "ext://ui/check/check.html?tab=7";
let session, windows, create;
globalThis.browser = {
  runtime: { getURL: (path) => `ext://${path}` },
  storage: { session: {
    get: async (key) => (key in session ? { [key]: session[key] } : {}),
    set: async (values) => { Object.assign(session, values); },
    remove: async (key) => { delete session[key]; },
  } },
  windows: { getAll: async () => windows, create: async (what) => create(what) },
};
function start() {
  session = {};
  windows = [];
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

test("the background page went to rest before a window came: the second request opens it", async () => {
  start();
  session[`opening:${URL}`] = true;
  windows = [{ id: 40, tabs: [{ url: "ext://ui/check/check.html?tab=70" }] }];
  assert.equal((await openOnce(PATH, {}, 60)).id, 2);
  assert.deepEqual(session, {});
});

test("a window that cannot be opened: the error is passed on and nothing stays written down", async () => {
  start();
  create = () => { throw new Error("no window"); };
  await assert.rejects(openOnce(PATH, {}), /no window/);
  assert.deepEqual(session, {});
});
