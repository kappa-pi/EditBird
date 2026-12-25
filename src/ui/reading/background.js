/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The event page's part of showing winmail.dat: it registers the script of the displayed message,
// reads and decodes the part here (away from the message), and saves and opens the files.
// Needs vendor/purify, the engine files the decoder names and reading/ loaded before it.

import { msg, useLanguage } from "../shared/i18n.js";
import { validSettings } from "../shared/settings.js";
import {
  READING_TEXTS, cardOf, emlOf, isTnef, kindOf, messageName, opens, safeName, toBase64,
  validReading,
} from "../shared/reading.js";

const { reading } = globalThis.CS;
const SCRIPT = { id: "cs-reading", js: ["ui/reading/display.js"], runAt: "document_end" };
const KEPT = 3;
const cache = new Map(); // "message part" -> promise of {view, files}

const setting = async () => validReading((await browser.storage.local.get("reading")).reading);

async function language() {
  const chosen = validSettings((await browser.storage.local.get("settings")).settings).language;
  await useLanguage(chosen);
  return chosen === "auto" ? browser.i18n.getUILanguage() : chosen;
}
// The texts with their places still open: the script of the message fills them.
const texts = () => Object.fromEntries(READING_TEXTS.map((key) => [key, msg(key, "$1", "$2", "$3")]));

// ---- the script of the message ----
let ready = Promise.resolve();
function setUp() {
  ready = ready.then(async () => {
    const { enabled } = await setting();
    const registered = await browser.scripting.messageDisplay.getRegisteredScripts({ ids: [SCRIPT.id] });
    if (enabled && registered.length === 0) {
      await browser.scripting.messageDisplay.registerScripts([SCRIPT]);
      await reachShown();
    } else if (!enabled && registered.length > 0) {
      await browser.scripting.messageDisplay.unregisterScripts({ ids: [SCRIPT.id] });
    }
  }).catch((e) => console.error(e));
  return ready;
}
// Messages that are on screen when the script is registered.
async function reachShown() {
  for (const tab of await browser.tabs.query({})) {
    if (!["mail", "messageDisplay"].includes(tab.type)) continue;
    await browser.scripting.executeScript({ target: { tabId: tab.id }, files: SCRIPT.js }).catch(() => {});
  }
}

async function look(tab) {
  const { enabled, show } = await setting();
  if (!enabled || !tab) return null;
  const shown = await browser.messageDisplay.getDisplayedMessages(tab.id);
  if (shown.messages.length !== 1) return null;
  const message = shown.messages[0].id;
  const parts = (await browser.messages.listAttachments(message)).filter(isTnef);
  if (parts.length === 0) return null;
  await language();
  return { message, show, parts: parts.map((p) => ({ part: p.partName, name: safeName(p.name, "winmail.dat") })), texts: texts() };
}

// ---- one winmail.dat ----
const utf8 = (text) => new TextEncoder().encode(text);

// The files a reader is offered. Pictures the body shows are not listed again.
function filesOf(result) {
  const files = [];
  const used = new Set();
  const add = (wanted, type, bytes, extra = {}) => {
    let name = safeName(wanted);
    const dot = name.lastIndexOf(".");
    for (let n = 2; used.has(name.toLowerCase()); n += 1) {
      const base = safeName(wanted);
      name = dot > 0 ? `${base.slice(0, dot)} (${n})${base.slice(dot)}` : `${base} (${n})`;
    }
    used.add(name.toLowerCase());
    const risky = Boolean(extra.risky) || reading.isRisky({ name, type, bytes });
    files.push({ name, type, bytes, risky, truncated: Boolean(extra.truncated), message: Boolean(extra.message) });
  };
  for (const file of result.files) {
    if (file.inline && result.html) continue;
    if (file.embedded && file.message) {
      add(messageName(file.name), "message/rfc822", utf8(emlOf(file.message)), { message: true });
    } else {
      add(file.name, file.type, file.bytes, file);
    }
  }
  if (result.meeting?.ics) add("meeting.ics", "text/calendar", utf8(result.meeting.ics));
  if (result.contact?.vcf) add("contact.vcf", "text/vcard", utf8(result.contact.vcf));
  if (result.oversize) add("body.html", "text/html", utf8(result.oversize));
  return files;
}

async function decode(message, part) {
  const listed = (await browser.messages.listAttachments(message)).find((p) => p.partName === part && isTnef(p));
  if (!listed) return { view: { problem: "readingFailed" }, files: [] };
  if (listed.size > reading.tnef.limits.bytes) return { view: { problem: "readingTooBig" }, files: [] };
  const file = await browser.messages.getAttachmentFile(message, part);
  if (file.size > reading.tnef.limits.bytes) return { view: { problem: "readingTooBig" }, files: [] };
  const result = reading.restore(new Uint8Array(await file.arrayBuffer()), { window });
  if (!result.ok) return { view: { problem: "readingBroken" }, files: [] };
  const files = filesOf(result);
  const lang = await language();
  const card = cardOf(result, msg, lang);
  if (!result.html && !result.text && files.length === 0 && !card) {
    const damaged = result.warnings.some((w) => ["truncated", "checksum", "stream", "properties"].includes(w.code));
    return { view: { problem: damaged ? "readingBroken" : "readingNothing" }, files };
  }
  const pictures = {};
  for (const { address, file: index } of result.pictures) {
    const picture = result.files[index];
    if (/^image\/(?:png|jpeg|gif|bmp|webp|x-icon)$/.test(picture?.type)) {
      pictures[address] = `data:${picture.type};base64,${toBase64(picture.bytes)}`;
    }
  }
  const notes = [];
  if (result.warnings.some((w) => ["truncated", "checksum"].includes(w.code))) notes.push(msg("readingDamaged"));
  if (result.oversize) notes.push(msg("readingLargeBody"));
  const remote = result.removed.filter((r) => r.kind === "remote-picture").reduce((sum, r) => sum + r.count, 0);
  if (remote) notes.push(msg("readingRemote", remote));
  const view = {
    // nothing is missing from the body: no limit, no doubt, no formatting of plain RTF, no remote picture
    whole: !result.oversize && result.warnings.length === 0 && result.bodySource !== "rtf-text" && remote === 0,
    html: result.html, text: result.html ? "" : result.text, pictures, notes, card,
    files: files.map((f) => ({
      name: f.name, size: f.bytes.length, kind: msg(kindOf(f.name, f.risky)), risky: f.risky, truncated: f.truncated,
      opens: opens(f.name, f.risky),
    })),
  };
  return { view, files };
}

// The last few stay decoded for Save and Open; an older one is decoded again.
export function restored(message, part) {
  const key = `${message} ${part}`;
  let found = cache.get(key);
  cache.delete(key);
  if (!found) {
    found = decode(message, part).catch((e) => {
      console.error(e);
      cache.delete(key);
      return { view: { problem: "readingFailed" }, files: [] };
    });
  }
  cache.set(key, found);
  while (cache.size > KEPT) cache.delete(cache.keys().next().value);
  return found;
}

// ---- save and open ----
const pause = () => new Promise((r) => setTimeout(r, 100));

// ask: false saves into the download folder; else the mail program's own setting decides
// whether a place is asked for.
async function download(file, ask) {
  const url = URL.createObjectURL(new Blob([file.bytes], { type: "application/octet-stream" }));
  try {
    const id = await browser.downloads.download({
      url, filename: file.name, conflictAction: "uniquify", ...(ask ? {} : { saveAs: false }),
    });
    for (;;) {
      const [item] = await browser.downloads.search({ id });
      if (item?.state !== "in_progress") {
        if (item?.state !== "complete") throw new Error(`download ${item?.state}: ${item?.error}`);
        return { id, name: item.filename.split(/[\\/]/).pop() };
      }
      await pause();
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

const cancelled = (e) => /cancel/i.test(String(e?.message ?? e));

async function save(request) {
  const { files } = await restored(request.message, request.part);
  const file = files[request.file];
  // a file that can run programs is saved only after the question was answered
  if (!file || (file.risky && !request.confirmed)) return { ok: false };
  try {
    return { ok: true, name: (await download(file, true)).name };
  } catch (e) {
    if (cancelled(e)) return { ok: false, cancelled: true };
    console.error(e);
    return { ok: false };
  }
}

async function saveAll(request) {
  const { files } = await restored(request.message, request.part);
  let saved = 0;
  const failed = [];
  for (const file of files) {
    if (file.risky && !request.confirmed) continue;
    try {
      await download(file, false);
      saved += 1;
    } catch (e) {
      console.error(e);
      failed.push(file.name);
    }
  }
  return { ok: failed.length === 0, saved, failed };
}

// Open: a message inside opens in the mail program. Any other file is saved and then opened from a
// small window of the add-on: the mail program opens a file only on a click in such a page.
async function open(request) {
  const { files } = await restored(request.message, request.part);
  const file = files[request.file];
  if (!file || !opens(file.name, file.risky)) return { ok: false };
  try {
    if (file.message) {
      await browser.messageDisplay.open({ file: new File([file.bytes], file.name, { type: "message/rfc822" }) });
      return { ok: true };
    }
    const done = await download(file, false);
    const query = new URLSearchParams({ id: done.id, name: done.name });
    await browser.windows.create({ type: "popup", url: `ui/reading/open.html?${query}`, width: 460, height: 220 });
    return { ok: true, name: done.name };
  } catch (e) {
    console.error(e);
    return { ok: false };
  }
}

const DO = {
  look: (request, sender) => look(sender.tab),
  restore: async (request) => (await restored(request.message, request.part)).view,
  save, saveAll, open,
};

browser.runtime.onMessage.addListener((request, sender) => {
  if (request?.cs !== "reading" || !Object.hasOwn(DO, request.do)) return undefined;
  return DO[request.do](request, sender);
});
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.settings) cache.clear(); // the language of what was decoded
  if (changes.reading) setUp();
});

setUp();
