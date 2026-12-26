/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The event page's part of mentions: searches the address books and changes the recipients of a
// compose window. Needs engine/mention.js loaded first.

import { addedEntry, addressOfEntry, contactsOfVCard, recipientEntry, validMention } from "../shared/mention.js";

const FIELDS = ["to", "cc", "bcc"];

// ---- the address books, read once and again after a change ----
// A read in which a book failed, or that found nobody, is done again by a search that comes a second
// later or more; the books that were read then are kept.
const AGAIN_MS = 1000;
let cache = null; // {found: promise of the contacts, until: when to read again, books: id -> contacts}
async function readBooks(own) {
  const books = await browser.addressBooks.list();
  let failed = false;
  await Promise.all(books.map(async ({ id }) => {
    if (own.books.has(id)) return;
    try {
      const found = (await browser.addressBooks.contacts.list(id)).flatMap((node) => contactsOfVCard(node.vCard));
      globalThis.CS.mention.prepare(found);
      if (found.length) own.books.set(id, found);
    } catch (e) {
      console.error(e);
      failed = true;
    }
  }));
  const found = books.flatMap(({ id }) => own.books.get(id) ?? []);
  if (failed || !found.length) own.until = performance.now() + AGAIN_MS;
  return found;
}
function contacts() {
  if (!cache || performance.now() >= cache.until) {
    const own = { until: Infinity, books: cache?.books ?? new Map() };
    own.found = readBooks(own).catch((e) => {
      own.until = performance.now() + AGAIN_MS;
      throw e;
    });
    cache = own;
  }
  return cache.found;
}
const forget = () => {
  cache = null;
};
for (const events of [browser.addressBooks, browser.addressBooks.contacts]) {
  for (const name of ["onCreated", "onUpdated", "onDeleted"]) events[name].addListener(forget);
}

const search = async (query) => globalThis.CS.mention.rank(await contacts(), query);

// ---- recipients ----
// The address of a recipient as getComposeDetails gives it: a text, or a card of an address book.
async function addressOf(entry) {
  if (typeof entry === "string") return addressOfEntry(entry);
  if (entry?.type !== "contact") return "";
  const node = await browser.addressBooks.contacts.get(entry.id);
  return (contactsOfVCard(node.vCard)[0]?.email ?? "").toLowerCase();
}

// -> {field, entry} of the recipient put in, or null when none is
async function add(tabId, contact) {
  const { field } = validMention((await browser.storage.local.get("mention")).mention);
  if (field === "none" || typeof contact?.email !== "string") return null;
  const wanted = contact.email.trim().toLowerCase();
  const before = await browser.compose.getComposeDetails(tabId);
  for (const name of FIELDS) {
    for (const entry of [before[name]].flat()) if (await addressOf(entry) === wanted) return null;
  }
  const list = [before[field]].flat().filter(Boolean);
  const email = contact.email.trim();
  // The field is asked what came in: exactly this person, and nothing else changed. If not, the
  // address goes in without the name, and if that fails too, nobody.
  for (const wish of new Set([recipientEntry(contact.name, email), email])) {
    await browser.compose.setComposeDetails(tabId, { [field]: [...list, wish] });
    const after = await browser.compose.getComposeDetails(tabId);
    const entry = addedEntry(list, [after[field]].flat().filter(Boolean), wanted);
    if (entry) return { field, entry };
  }
  await browser.compose.setComposeDetails(tabId, { [field]: list });
  return null;
}

// Takes out the recipients of `added` whose mention is gone, those still standing as they were put
// in. -> the entries taken out
async function remove(tabId, { was, mentions, added }) {
  const details = await browser.compose.getComposeDetails(tabId);
  const out = globalThis.CS.mention.recipientsAfterDelete({ mentions: was, added }, { ...details, mentions });
  for (const field of FIELDS) {
    const gone = new Set(out.filter((item) => item.field === field).map((item) => item.entry));
    if (!gone.size) continue;
    await browser.compose.setComposeDetails(tabId, { [field]: [details[field]].flat().filter((e) => !gone.has(e)) });
  }
  return out.map((item) => item.entry);
}

// one change of a window's recipients after the other
const queues = new Map();
function inTurn(tabId, step) {
  const next = (queues.get(tabId) ?? Promise.resolve()).then(step).catch((e) => {
    console.error(e);
    return null;
  });
  queues.set(tabId, next);
  return next;
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (!sender.tab) return undefined;
  if (message?.cs === "mention-search") {
    return search(message.query).catch((e) => {
      console.error(e);
      return [];
    });
  }
  if (message?.cs === "mention-add") return inTurn(sender.tab.id, () => add(sender.tab.id, message.contact));
  if (message?.cs === "mention-remove") return inTurn(sender.tab.id, () => remove(sender.tab.id, message));
  return undefined;
});
