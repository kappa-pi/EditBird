/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The window that says why a message was not sent: the pictures that will not arrive or may look
// different, each to go to or to remove, the sizes that are missing to write, and "send anyway" or
// "cancel". "Check for Outlook" opens the window with all findings, and this one stays.
// It closes with its message. Address: ?tab=<compose tab id>.
import { localize, msg, useLanguage } from "../shared/i18n.js";
import { validSettings } from "../shared/settings.js";

const tabId = Number(new URLSearchParams(location.search).get("tab"));
const ask = (message) => browser.tabs.sendMessage(tabId, message);
const byId = (id) => document.getElementById(id);

async function toMessage() {
  const tab = await browser.tabs.get(tabId).catch(() => null);
  if (tab) await browser.windows.update(tab.windowId, { focused: true });
}
// Why an answer is not what was asked for.
const REASONS = { "fence": "errorFence", "hidden-style": "errorHiddenStyle" };
const reasonOf = (answer) => msg(Object.hasOwn(REASONS, String(answer?.error)) ? REASONS[answer.error] : "errorNotApplied");
const KINDS = { address: "sendIsLocal", unloaded: "sendIsUnloaded", size: "sendIsUnsized", bare: "sendIsUnsized", remote: "sendIsRemote" };

function button(id, name, onclick) {
  const element = document.createElement("button");
  Object.assign(element, { type: "button", id, textContent: msg(name) });
  element.addEventListener("click", onclick);
  return element;
}

async function show() {
  // a message that is gone has nothing to say
  const found = await ask({ cs: "pictures" }).catch(() => null);
  if (!Array.isArray(found?.pictures)) {
    window.close();
    return;
  }
  const { pictures, late } = found;
  byId("late").hidden = !late;
  byId("fix").hidden = !pictures.some(({ kind }) => kind === "size" || kind === "bare");
  byId("pictures").replaceChildren(...pictures.map(({ n, kind, address, alt }) => {
    const item = document.createElement("li");
    const text = document.createElement("div"), why = document.createElement("div");
    text.textContent = [alt, address].filter(Boolean).join(" - ") || msg("groupPicture");
    why.textContent = msg(KINDS[kind]);
    const row = document.createElement("div");
    row.className = "row";
    row.append(
      button(`go-${n}`, "sendGo", async () => {
        await ask({ cs: "picture-go", n });
        await toMessage();
      }),
      button(`remove-${n}`, "sendRemove", async () => {
        const answer = await ask({ cs: "picture-remove", n });
        byId("notice").textContent = answer?.ok ? "" : reasonOf(answer);
        await show();
      }));
    item.append(text, why, row);
    return item;
  }));
  if (!pictures.length) byId("notice").textContent = msg("sendNoneLeft");
}

byId("fix").addEventListener("click", async () => {
  const answer = await ask({ cs: "picture-sizes" }).catch(() => null);
  // what was left stays in the list
  byId("notice").textContent = answer?.ok ? "" : [
    ...(answer?.wrote > 0 || answer?.left > 0 ? [msg("checkWinFixedSome", answer.wrote, answer.left)] : []),
    ...(answer?.error || !answer ? [reasonOf(answer)] : []),
  ].join(" ");
  await show();
});
byId("anyway").addEventListener("click", async () => {
  await ask({ cs: "send-anyway" }).catch(() => null);
  await toMessage();
  window.close();
});
byId("check").addEventListener("click", () => {
  browser.runtime.sendMessage({ cs: "checkWin.open", tab: tabId }).catch((e) => console.error(e));
});
byId("cancel").addEventListener("click", () => window.close());
// Escape is Cancel
document.addEventListener("keydown", (event) => { if (event.key === "Escape") window.close(); });
browser.tabs.onRemoved.addListener((id) => { if (id === tabId) window.close(); });

// the background page asks whether the window of a message is there already
browser.runtime.onMessage.addListener((message) => (message?.cs === "send-check?" && message.tabId === tabId
  ? browser.windows.getCurrent().then((w) => ({ windowId: w.id })) : undefined));

const stored = await browser.storage.local.get("settings");
await useLanguage(validSettings(stored.settings).language);
localize();
document.title = msg("sendTitle");
await show();
