/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// A stand-in for the mail program and the compose tab, following the contract of
// docs/library-window.md: storage, windows, tabs, texts, and the four messages of the window.

import { readFileSync } from "node:fs";

const table = (code) => JSON.parse(readFileSync(new URL(`locale_${code}.json`, import.meta.url), "utf8"));
export const LOCALES = { en: table("en"), el: table("el") };

const event = () => {
  const listeners = [];
  return { addListener: (listen) => listeners.push(listen), emit: (...args) => listeners.map((l) => l(...args)) };
};

export function fakeMail(more = {}) {
  const mail = {
    data: {},
    sent: [], // every message to a compose tab
    inserted: [],
    focused: 0,
    selection: { ok: true, html: "<p>Selected words</p>", pictures: {} },
    // What block.context answers; token names the state of the message.
    message: { token: "t1", to: [{ name: "Jane Doe", email: "jane@example.com" }], cc: [], bcc: [],
      from: { name: "Sam Roe", email: "sam@example.com" }, subject: "Offer" },
    // The answers of block.insert, one for each call, before the usual one.
    insertAnswers: [],
    windows: [{ id: 1, type: "messageCompose", focused: true }],
    ...more,
  };
  const onChanged = event();
  const answer = (tabId, message) => {
    mail.sent.push({ tabId, ...message });
    switch (message.cs) {
      case "block.selection": return mail.selection;
      case "block.context": return { ok: true, ...mail.message };
      case "block.insert": {
        const forced = mail.insertAnswers.shift();
        if (forced) return forced;
        if (message.token !== mail.message.token) return { ok: false, error: "changed" };
        mail.inserted.push({ tabId, html: message.html, text: message.text });
        return { ok: true, steps: 1 };
      }
      case "focus":
        mail.focused += 1;
        return true;
      default: return undefined;
    }
  };
  mail.messenger = {
    storage: {
      local: {
        async get(keys) {
          const names = [keys].flat();
          return structuredClone(Object.fromEntries(names.filter((n) => Object.hasOwn(mail.data, n)).map((n) => [n, mail.data[n]])));
        },
        async set(values) {
          Object.assign(mail.data, structuredClone(values));
          onChanged.emit(Object.fromEntries(Object.keys(values).map((n) => [n, {}])), "local");
        },
      },
      session: { remove: async () => {} },
      onChanged,
    },
    windows: {
      getAll: async () => mail.windows,
      get: async (id) => mail.windows.find((w) => w.id === id),
      update: async () => null,
      getCurrent: async () => ({ id: 99 }),
      onFocusChanged: event(),
      onRemoved: event(),
    },
    tabs: {
      query: async ({ windowId }) => [{ id: windowId * 10, windowId }],
      sendMessage: async (tabId, message) => structuredClone(answer(tabId, message)),
    },
    compose: { getComposeDetails: async () => ({ subject: mail.message.subject }) },
    i18n: {
      getMessage: (name, subs = []) => (LOCALES.en[name]?.message ?? "")
        .replace(/\$(\d)/g, (all, n) => String([subs].flat()[n - 1] ?? "")),
      getUILanguage: () => "en",
    },
    runtime: { getURL: (path) => path, onMessage: event() },
  };
  return mail;
}
