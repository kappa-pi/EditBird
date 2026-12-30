/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The background page keeps which compose windows write plain text: windows that say so at the same
// moment, just after the page has woken, share one read of the store.

import assert from "node:assert/strict";
import { test } from "node:test";

const mail = { session: {}, reads: 0, fail: false, menus: {} };
const none = async () => undefined;
const event = (keep = () => {}) => ({ addListener: keep });
const area = {
  // each read answers with a copy of its own, a moment later
  get: async (key) => {
    if (key === "plainWindows") {
      mail.reads += 1;
      if (mail.fail) throw new Error("no store");
    }
    const found = structuredClone(key in mail.session ? { [key]: mail.session[key] } : {});
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    return found;
  },
  set: async (values) => { Object.assign(mail.session, structuredClone(values)); },
  remove: async (key) => { delete mail.session[key]; },
};
const answers = [], gone = [];
globalThis.messenger = globalThis.browser = {
  storage: { session: area, local: { get: async () => ({}), set: none }, onChanged: event() },
  i18n: { getMessage: (name) => name, getUILanguage: () => "en" },
  menus: { create: () => {}, removeAll: none, refresh: none, onClicked: event(), onShown: event(),
    update: async (id, { visible }) => { mail.menus[id] = visible; } },
  composeAction: { setPopup: none, onClicked: event() },
  compose: { getComposeDetails: async (tabId) => ({ isPlainText: tabId === 11 }), onBeforeSend: event() },
  windows: { get: async () => ({ focused: false }), onRemoved: event((f) => gone.push(f)), onFocusChanged: event((f) => { mail.front = f; }) },
  tabs: { query: async () => [], onRemoved: event() },
  commands: { onCommand: event() },
  runtime: { getManifest: () => ({ compose_scripts: [{ js: [] }] }), getURL: (path) => path,
    onMessage: event((f) => answers.push(f)), onStartup: event(), onUpdateAvailable: event() },
};
await import("../../src/background.js");
const settled = () => new Promise((resolve) => { setTimeout(resolve, 60); });
const hello = (tabId, windowId) => answers.map((f) => f({ cs: "hello" }, { tab: { id: tabId, windowId } })).find(Boolean);

test("a read of the store that fails is done again", async (t) => {
  t.mock.method(console, "error", () => {});
  mail.fail = true;
  await hello(11, 1);
  await settled();
  assert.equal(mail.session.plainWindows, undefined);
  mail.fail = false;
  mail.reads = 0;
});

test("two windows that speak at once: one read, and both are kept", async () => {
  mail.session.plainWindows = { 3: true };
  await Promise.all([hello(11, 1), hello(12, 2)]);
  await settled();
  assert.deepEqual(mail.session.plainWindows, { 1: true, 2: false, 3: true });
  assert.equal(mail.reads, 1);
});

test("what is kept is used when the window comes to the front, and goes with the window", async () => {
  await mail.front(1);
  assert.equal(Object.values(mail.menus)[0], false);
  await mail.front(2);
  assert.equal(Object.values(mail.menus)[0], true);
  for (const f of gone) await f(1);
  assert.deepEqual(mail.session.plainWindows, { 2: false, 3: true });
});
