/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The mail program answers composeAction.setPopup when every compose window has drawn its next frame, so a
// window that closes just then holds the answer back for ever. The menu and the reports do not wait for it.

import assert from "node:assert/strict";
import { test } from "node:test";

const mail = { popups: [], menus: {}, refreshed: [], titles: [], shown: null, changed: null, answers: [], stored: {} };
const none = async () => undefined;
const event = (keep = () => {}) => ({ addListener: keep });
const session = {};
globalThis.messenger = globalThis.browser = {
  storage: {
    session: { get: async (key) => (key in session ? { [key]: session[key] } : {}), set: async (values) => { Object.assign(session, values); },
      remove: async (key) => { delete session[key]; } },
    local: { get: async () => mail.stored, set: none },
    onChanged: event((f) => { mail.changed = f; }),
  },
  i18n: { getMessage: (name) => name, getUILanguage: () => "en" },
  menus: { create: () => {}, removeAll: none, onClicked: event(), onShown: event((f) => { mail.shown = f; }),
    refresh: async () => { mail.refreshed.push({ ...mail.menus }); }, update: async (id, { visible }) => { mail.menus[id] = visible; } },
  composeAction: { onClicked: event(), setPopup: ({ popup }) => { mail.popups.push(popup); return new Promise(() => {}); },
    setTitle: async ({ title }) => { mail.titles.push(title); }, setBadgeText: none },
  compose: { getComposeDetails: none, onBeforeSend: event() },
  windows: { get: async () => ({ focused: false }), onRemoved: event(), onFocusChanged: event() },
  tabs: { query: async () => [], onRemoved: event(), sendMessage: async (id, { cs }) => ({ "plain": false, "lists": { inList: true }, "tableWin.at": { inTable: true } })[cs] },
  commands: { onCommand: event() },
  runtime: { getManifest: () => ({ compose_scripts: [{ js: [] }] }), getURL: (path) => path,
    onMessage: event((f) => mail.answers.push(f)), onStartup: event(), onUpdateAvailable: event() },
};
await import("../../src/background.js");
const settled = () => new Promise((resolve) => { setTimeout(resolve, 60); });

test("no answer to setPopup: a menu gets the entries of its place", async () => {
  await settled();
  assert.deepEqual(mail.popups, [null]);
  mail.shown({ contexts: ["compose_body"], mediaType: "image", selectionText: "x" }, { id: 7 });
  await settled();
  assert.equal(mail.refreshed.length, 1);
  assert.deepEqual(["menu-groupPicture", "menu-groupLists", "table-window", "blocks-save"].map((id) => mail.refreshed[0][id]), [true, true, true, true]);
});

test("no answer to setPopup: what a command has to say is said", async () => {
  for (const f of mail.answers) f({ cs: "report", result: { ok: false, steps: 0, error: "not-ready" } }, { tab: { id: 7 } });
  await settled();
  assert.equal(mail.titles.length, 1);
});

test("a change of the options sets the popup anew, in order", async () => {
  mail.popups.length = 0;
  for (const open of ["window", "popup"]) {
    mail.stored = { settings: { open } };
    mail.changed({ settings: {} }, "local");
    await settled();
  }
  assert.deepEqual(mail.popups, ["", null]);
});
