/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// An update that was found waits until no page of the add-on is open.

import { test } from "node:test";
import assert from "node:assert/strict";

const on = {}, session = {};
const event = (name) => ({ addListener: (f) => { on[name] = f; } });
let pages = [], reloads = 0;
globalThis.browser = {
  storage: { session: {
    get: async (key) => (key in session ? { [key]: session[key] } : {}),
    set: async (values) => { Object.assign(session, values); },
    remove: async (key) => { delete session[key]; },
  } },
  runtime: {
    onUpdateAvailable: event("update"),
    getContexts: async ({ contextTypes }) => pages.filter((type) => contextTypes.includes(type)),
    reload: () => { reloads += 1; },
  },
  windows: { onRemoved: event("window") },
  tabs: { onRemoved: event("tab") },
};
await import("../../src/ui/update-host.js");
const pause = () => new Promise((done) => { setTimeout(done, 600); });
function start(...open) {
  pages = open;
  reloads = 0;
}

test("no page open: the update goes in at once, and once", async () => {
  start("BACKGROUND");
  await on.update({ version: "9.9.9" });
  assert.equal(reloads, 1);
  on.window(1);
  await pause();
  assert.equal(reloads, 1);
});

test("two windows and the options in a tab: it waits for the last of them", async () => {
  start("BACKGROUND", "TAB", "TAB", "POPUP");
  await on.update({ version: "9.9.9" });
  for (const [left, name] of [[["TAB", "POPUP"], "window"], [["TAB"], "window"], [[], "tab"]]) {
    assert.equal(reloads, 0);
    on[name](1); // the page that goes is still named at this moment
    pages = ["BACKGROUND", ...left];
    await pause();
  }
  assert.equal(reloads, 1);
});

test("a window that closes last is reported as a window and as a tab: the update goes in once", async () => {
  for (const names of [["window", "tab"], ["tab", "window"]]) {
    start("BACKGROUND", "TAB");
    await on.update({ version: "9.9.9" });
    assert.equal(reloads, 0);
    for (const name of names) on[name](1);
    pages = ["BACKGROUND"];
    await pause();
    assert.equal(reloads, 1);
  }
  // found in the moment in which the last window goes
  start("BACKGROUND");
  on.window(1);
  await Promise.all([on.update({ version: "9.9.9" }), on.update({ version: "9.9.9" })]);
  await pause();
  assert.equal(reloads, 1);
});

test("no update: a window that closes starts nothing", async () => {
  start("BACKGROUND");
  on.window(1);
  on.tab(1);
  await pause();
  assert.equal(reloads, 0);
});
