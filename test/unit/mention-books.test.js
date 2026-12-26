/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The address books behind the mentions: a read that failed or found nobody is not kept.

import { test } from "node:test";
import assert from "node:assert/strict";
import "../../src/engine/mention.js";

const card = (name, email) => ({ vCard: `BEGIN:VCARD\r\nVERSION:4.0\r\nFN:${name}\r\nEMAIL:${email}\r\nEND:VCARD\r\n` });
const mail = { books: {}, fails: new Set(), lists: 0, reads: [], ask: null, changed: null };
const events = () => Object.fromEntries(["onCreated", "onUpdated", "onDeleted"].map((name) => [name, { addListener: (f) => { mail.changed = f; } }]));
globalThis.browser = {
  addressBooks: {
    ...events(),
    list: async () => {
      mail.lists += 1;
      if (mail.fails.has("list")) throw new Error("no books");
      return Object.keys(mail.books).map((id) => ({ id }));
    },
    contacts: {
      ...events(),
      list: async (id) => {
        mail.reads.push(id);
        if (mail.fails.has(id)) throw new Error("no contacts");
        return mail.books[id];
      },
    },
  },
  runtime: { onMessage: { addListener: (f) => { mail.ask = f; } } },
};
await import("../../src/ui/mention/background.js");

let now = 0;
const search = async (query) => (await mail.ask({ cs: "mention-search", query }, { tab: { id: 1 } })).map((c) => c.email);
function start(t, books, ...fails) {
  t.mock.method(performance, "now", () => now);
  t.mock.method(console, "error", () => {});
  now += 100000;
  Object.assign(mail, { books, fails: new Set(fails), lists: 0, reads: [] });
  mail.changed();
}

test("a read of the books that fails is done again, a second later at the earliest", async (t) => {
  start(t, { a: [card("Sam Sample", "sam@example.com")] }, "list");
  assert.deepEqual(await search("sam"), []);
  mail.fails.clear();
  now += 900;
  assert.deepEqual([await search("sam"), mail.lists], [[], 1]);
  now += 200;
  assert.deepEqual([await search("sam"), mail.lists], [["sam@example.com"], 2]);
  now += 50000;
  assert.deepEqual([await search("sam"), mail.lists], [["sam@example.com"], 2], "a good read is kept");
});

test("one book that fails: the others are found at once and are not read again", async (t) => {
  start(t, { a: [card("Sam Sample", "sam@example.com")], b: [card("Sam Second", "second@example.com")] }, "b");
  assert.deepEqual(await search("sam"), ["sam@example.com"]);
  mail.fails.clear();
  now += 1100;
  assert.deepEqual((await search("sam")).sort(), ["sam@example.com", "second@example.com"]);
  assert.deepEqual(mail.reads, ["a", "b", "b"]);
});

test("a read that finds nobody is done again too", async (t) => {
  start(t, { a: [] });
  assert.deepEqual(await search("sam"), []);
  mail.books.a = [card("Sam Sample", "sam@example.com")];
  now += 1100;
  assert.deepEqual(await search("sam"), ["sam@example.com"]);
});
