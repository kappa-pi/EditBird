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
const KINDS = { address: "sendIsLocal", unloaded: "sendIsUnloaded", size: "sendIsUnsized", remote: "sendIsRemote" };

function button(id, name, onclick) {
  const element = document.createElement("button");
  Object.assign(element, { type: "button", id, textContent: msg(name) });
  element.addEventListener("click", onclick);
  return element;
}

async function show() {
  // a message that is gone has nothing to say
  const found = await ask({ cs: "pictures" }).catch(() => null);
  if (!found) {
    window.close();
    return;
  }
  const { pictures, late } = found;
  byId("late").hidden = !late;
  byId("fix").hidden = !pictures.some(({ kind }) => kind === "size");
  byId("pictures").replaceChildren(...pictures.map(({ n, kind, address, alt }) => {
    const item = document.createElement("li");
    const text = document.createElement("div"), why = document.createElement("div");
    text.textContent = [alt, address].filter(Boolean).join(" - ") || msg("groupPicture");
    why.textContent = msg(KINDS[kind]);
    item.append(text, why,
      button(`go-${n}`, "sendGo", async () => {
        await ask({ cs: "picture-go", n });
        await toMessage();
      }),
      button(`remove-${n}`, "sendRemove", async () => {
        const answer = await ask({ cs: "picture-remove", n });
        byId("notice").textContent = answer?.ok ? "" : msg(answer?.error === "fence" ? "errorFence" : "errorNotApplied");
        await show();
      }));
    return item;
  }));
  if (!pictures.length) byId("notice").textContent = msg("sendNoneLeft");
}

byId("fix").addEventListener("click", async () => {
  const answer = await ask({ cs: "picture-sizes" }).catch(() => null);
  byId("notice").textContent = answer?.ok ? "" : msg("errorNotApplied");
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
