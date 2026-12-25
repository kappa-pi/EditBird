/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The event page's part of quoting a winmail.dat (compose/winmail.js): the body for the quote of a
// reply or forward, and the files in the place of the winmail.dat of a forward. The stored message
// is only read.

import { openBefore, swapped } from "../opening/background.js";
import { isTnef, replaces, validReading } from "../shared/reading.js";
import { restored } from "./background.js";

// The original of a compose window that gets the restored content: {forward, message, part}, or null.
async function originalOf(tabId) {
  if ((await openBefore).has(tabId)) return null;
  const { enabled, show } = validReading((await browser.storage.local.get("reading")).reading);
  if (!enabled || show !== "now") return null;
  const { type, isPlainText, relatedMessageId: message } = await browser.compose.getComposeDetails(tabId);
  if (isPlainText || message === undefined || !["reply", "forward"].includes(type)) return null;
  const parts = (await browser.messages.listAttachments(message)).filter(isTnef);
  return parts.length === 1 ? { forward: type === "forward", message, part: parts[0].partName } : null;
}

const parse = (html) => new DOMParser().parseFromString(html, "text/html");

// The restored body with its own pictures and no other address to load.
function bodyFor({ html, text, pictures }) {
  if (!html && !text) return "";
  const doc = parse(html);
  if (!html) {
    const box = doc.createElement("div");
    for (const line of text.replace(/\s+$/, "").split(/\r\n?|\n/)) box.append(line, doc.createElement("br"));
    box.lastChild.remove();
    return box.outerHTML;
  }
  for (const node of doc.querySelectorAll("*")) {
    for (const name of ["src", "background"]) {
      const address = node.getAttribute(name);
      if (address === null) continue;
      if (Object.hasOwn(pictures, address)) node.setAttribute(name, pictures[address]);
      else if (!/^data:image\//i.test(address)) node.removeAttribute(name);
    }
    for (const name of ["srcset", "class", "id"]) node.removeAttribute(name);
    if (node.localName === "img" && !node.hasAttribute("src")) node.remove();
  }
  return doc.body.innerHTML;
}

// The message's own text, as the mail program quotes it.
async function ownText(message) {
  const parts = await browser.messages.listInlineTextParts(message);
  return parts.map(({ contentType, content }) => (contentType === "text/html" ? parse(content).body.textContent : content)).join("");
}

async function quote(tabId) {
  const original = await originalOf(tabId);
  if (!original) return null;
  const { view } = await restored(original.message, original.part);
  if (view.problem) return null;
  return {
    html: bodyFor(view), own: await ownText(original.message),
    forward: original.forward,
  };
}

// Puts the restored files into a forward. The winmail.dat goes when they and the quote hold all that
// was in it; else it stays beside them. -> whether something was changed
async function files(tabId, { quoted }) {
  const original = await originalOf(tabId);
  if (!original?.forward) return false;
  const result = await restored(original.message, original.part);
  if (result.view.problem) return false;
  const { use, whole } = replaces(result, quoted);
  const old = (await browser.compose.listAttachments(tabId)).filter(isTnef);
  if ((!use.length && !whole) || old.length !== 1) return false;
  const added = [];
  try {
    for (const { name, type, bytes } of use) {
      added.push((await browser.compose.addAttachment(tabId, { file: new File([bytes], name, { type }) })).id);
    }
  } catch (e) {
    // all or none
    console.error(e);
    for (const id of added) await browser.compose.removeAttachment(tabId, id);
    return false;
  }
  if (whole) await browser.compose.removeAttachment(tabId, old[0].id);
  swapped(tabId, added, whole ? [old[0].id] : []);
  return true;
}

const DO = { "winmail-quote": quote, "winmail-files": files };
browser.runtime.onMessage.addListener((message, sender) => {
  if (!sender.tab || !Object.hasOwn(DO, message?.cs ?? "")) return undefined;
  return DO[message.cs](sender.tab.id, message).catch((e) => {
    console.error(e);
    return null;
  });
});
