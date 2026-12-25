/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The event page's part of the Quick Parts window: opens it, one window in all, reads the persons and
// the subject of a message, and fills a block for the short name key. Needs engine/fields.js and
// engine/blocks.js loaded first.

import { contactsOfVCard } from "../shared/mention.js";
import { validSettings } from "../shared/settings.js";
import { insertContent, plan } from "./model.js";

const SIZE = { width: 760, height: 560 };

// ---- the window ----
let created = null; // the last window made here: it may not answer yet
let queue = Promise.resolve();

async function show(windowId, save) {
  const there = await browser.runtime.sendMessage({ cs: "library?" }).catch(() => null);
  let id = there?.windowId;
  if (id === undefined && created !== null && await browser.windows.get(created).catch(() => null)) id = created;
  if (id !== undefined) {
    await browser.windows.update(id, { focused: true });
    if (save) await browser.runtime.sendMessage({ cs: "library.save" }).catch(() => {});
    return;
  }
  const query = new URLSearchParams({ window: windowId ?? "" });
  if (save) query.set("save", "1");
  const made = await browser.windows.create({ type: "popup", url: `ui/library/library.html?${query}`, ...SIZE });
  created = made.id;
}

// Two requests run one after the other.
export function openLibrary(windowId, save = false) {
  queue = queue.then(() => show(windowId, save)).catch((e) => console.error(e));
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
  if (message?.cs === "library.open") return openLibrary(sender.tab.windowId, message.save === true).then(() => true);
  if (message?.cs === "block.details") return details(sender.tab.id).catch(failed);
  if (message?.cs === "block.expand") return expand(sender.tab.id, message.id).catch(failed);
  return undefined;
});
