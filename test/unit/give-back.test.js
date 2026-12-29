/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The keyboard after a window of the add-on closes.

import { test } from "node:test";
import assert from "node:assert/strict";
import { belongs, giveBack } from "../../src/ui/shared/give-back.js";

const session = {};
let tabs = {}, done = [];
globalThis.browser = {
  storage: { session: {
    get: async (key) => (key in session ? { [key]: session[key] } : {}),
    set: async (values) => { Object.assign(session, values); },
    remove: async (key) => { delete session[key]; },
  } },
  tabs: {
    get: async (id) => { if (!tabs[id]) throw new Error("no tab"); return tabs[id]; },
    sendMessage: async (id, message) => { done.push(["tab", id, message.cs]); },
  },
  windows: { update: async (id, what) => { done.push(["window", id, what.focused]); } },
};

test("the window of the message comes to the front, then the message has the keyboard, once", async () => {
  tabs = { 7: { id: 7, windowId: 70 } };
  await belongs(5, 7);
  await giveBack(5);
  assert.deepEqual(done, [["window", 70, true], ["tab", 7, "focus"]]);
  await giveBack(5);
  assert.equal(done.length, 2);
  assert.deepEqual(session, {});
});

test("a window of the mail program, and a message that went first: nothing is done", async () => {
  tabs = {};
  done = [];
  await giveBack(99);
  await belongs(5, 7);
  await giveBack(5);
  assert.deepEqual([done, session], [[], {}]);
});
