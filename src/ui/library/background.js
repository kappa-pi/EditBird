/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The event page's part of the Quick Parts window: opens it, one window for each compose window, reads
// the persons and the subject of a message, and fills a block for the short name key. Needs engine/fields.js and
// engine/blocks.js loaded first.

import { belongs } from "../shared/give-back.js";
import { contactsOfVCard } from "../shared/mention.js";
import { openOnce } from "../shared/open-once.js";
import { validSettings } from "../shared/settings.js";
import { insertContent, plan } from "./model.js";

const SIZE = { width: 760, height: 560 };

// ---- the windows: one for each compose window ----
const created = new Map(); // compose window id -> the window made here for it: it may not answer yet
let queue = Promise.resolve();

// compose: the id of the compose window. save: to save its selection. block: the id of a block to choose.
async function show(compose, save, block) {
  const there = await browser.runtime.sendMessage({ cs: "library?", compose }).catch(() => null);
  let id = there?.windowId;
  const made = created.get(compose);
  if (id === undefined && made !== undefined && await browser.windows.get(made).catch(() => null)) id = made;
  if (id !== undefined) {
    await browser.windows.update(id, { focused: true });
    if (block) await browser.runtime.sendMessage({ cs: "library.show", compose, block }).catch(() => {});
    if (save) await browser.runtime.sendMessage({ cs: "library.save", compose }).catch(() => {});
    return;
  }
  const query = new URLSearchParams({ window: compose });
  if (save) query.set("save", "1");
  if (block) query.set("block", block);
  const opened = await openOnce(`ui/library/library.html?${query}`, SIZE);
  created.set(compose, opened.id);
  const [tab] = await browser.tabs.query({ active: true, windowId: compose });
  if (tab) await belongs(opened.id, tab.id);
}

// Two requests run one after the other.
export function openLibrary(compose, save = false, block = null) {
  queue = queue.then(() => show(compose, save, block)).catch((e) => console.error(e));
  return queue;
}

// ---- the message ----
// The recipients of a compose window: texts, or cards and lists of an address book.
async function personsOf(list) {
  const out = [];
  for (const entry of [list].flat()) {
    if (!entry) continue;
    if (typeof entry === "string") {
      const person = globalThis.CS.fields.parseMailbox(entry);
      if (!person) continue;
      const email = person.address.includes("@") ? person.address : "";
      out.push({ name: person.name || (email ? "" : person.address), email });
    } else if (entry.type === "contact") {
      const node = await browser.addressBooks.contacts.get(entry.id).catch(() => null);
      const card = contactsOfVCard(node?.vCard)[0];
      if (card) out.push({ name: card.name, email: card.email });
    } else if (entry.type === "mailingList") {
      const found = await browser.addressBooks.mailingLists.get(entry.id).catch(() => null);
      if (found) out.push({ name: found.name, email: "" });
    }
  }
  return out;
}

async function details(tabId) {
  const read = await browser.compose.getComposeDetails(tabId);
  const [to, cc, bcc, from] = await Promise.all([read.to, read.cc, read.bcc, read.from].map(personsOf));
  return { ok: true, to, cc, bcc, from: from[0] ?? { name: "", email: "" }, subject: read.subject ?? "" };
}

// ---- the short name ----
// The block filled from the message: {ok, html, text, lost}, or the reason why the key cannot do it.
async function expand(tabId, id) {
  const { quickParts, settings } = await browser.storage.local.get(["quickParts", "settings"]);
  const block = globalThis.CS.blocks.validateStore(quickParts).store.blocks.find((one) => one.id === id);
  if (!block) return { ok: false, error: "no-short-name" };
  const { language } = validSettings(settings);
  const locale = language === "auto" ? undefined : language;
  const { values, asked } = plan(block, await details(tabId), { window, locale, now: Date.now() });
  if (asked.length) return { ok: false, error: "needs-window" };
  const made = insertContent(block, values, window);
  return made.ok ? { ok: true, html: made.html, text: made.text, lost: made.lost } : { ok: false, error: "block-refused" };
}

const failed = (e) => {
  console.error(e);
  return { ok: false, error: "failed" };
};
browser.runtime.onMessage.addListener((message, sender) => {
  if (!sender.tab) return undefined;
  if (message?.cs === "library.open") {
    const block = typeof message.block === "string" ? message.block : null;
    return openLibrary(sender.tab.windowId, message.save === true, block).then(() => true);
  }
  if (message?.cs === "block.details") return details(sender.tab.id).catch(failed);
  if (message?.cs === "block.expand") return expand(sender.tab.id, message.id).catch(failed);
  return undefined;
});
