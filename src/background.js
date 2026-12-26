/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Event page: the context menu of the message, the shortcuts, the pinned window, and what the
// button on the format toolbar opens. It changes a message only by {cs: "run"} to its compose tab.

import { ACTIONS, MENU, PIN, TITLES } from "./ui/shared/actions.js";
import { inOrder } from "./ui/shared/menu-order.js";
import { inTime } from "./ui/shared/in-time.js";
import { msg, useLanguage } from "./ui/shared/i18n.js";
import { validBounds, validSettings } from "./ui/shared/settings.js";
import { needsMark, sentences } from "./ui/shared/view.js";
import { fitTables } from "./ui/table-window-host.js";
import "./ui/check-window-host.js";

const settings = async () => validSettings((await browser.storage.local.get("settings")).settings);

// ---- the context menu and the button, set up anew on each load and on a change of the options ----
const idOf = (entry) => (typeof entry === "string" ? entry : `menu-${entry.title}`);
function addEntry(entry, parentId) {
  const own = { contexts: ["compose_body"], ...(parentId ? { parentId } : {}) };
  if (typeof entry === "string") {
    browser.menus.create({ ...own, id: entry, title: msg(TITLES[entry]) });
    return;
  }
  const id = idOf(entry);
  browser.menus.create({ ...own, id, title: msg(entry.title) });
  for (const item of entry.items) addEntry(item, id);
}

let ready = Promise.resolve(), hidden = false, pictured = true;
function setUp() {
  ready = ready.then(async () => {
    const { open, language } = await settings();
    await useLanguage(language);
    // null: the popup of the manifest; "": no popup, the click is an event
    await browser.composeAction.setPopup({ popup: open === "window" ? "" : null });
    await browser.menus.removeAll();
    for (const entry of inOrder(MENU)) addEntry(entry);
    [hidden, pictured] = [false, true];
  }).catch((e) => console.error(e));
  return ready;
}

// Saving a selection as a Quick Part is offered on a selection only.
async function offerSave(info, plain) {
  await browser.menus.update("blocks-save", { visible: !plain && !!info.selectionText });
  await browser.menus.refresh();
}

// In a plain-text message the menu has no entries of the add-on, and those of a picture are there
// only on a picture.
async function fitMenu(info, tab) {
  if (!tab || !info.contexts.includes("compose_body")) return;
  await ready;
  const plain = (await inTime(browser.tabs.sendMessage(tab.id, { cs: "plain" }).catch(() => false), false)) === true;
  const onPicture = info.mediaType === "image";
  await offerSave(info, plain);
  if (plain === hidden && onPicture === pictured) return fitLists(tab, plain);
  [hidden, pictured] = [plain, onPicture];
  for (const entry of MENU) {
    await browser.menus.update(idOf(entry), { visible: !plain && (onPicture || entry.title !== "groupPicture") });
  }
  await browser.menus.refresh();
  await offerSave(info, plain);
  await fitLists(tab, plain);
}

// The entries for lists show inside a list only.
async function fitLists(tab, plain) {
  const state = plain ? null : await inTime(browser.tabs.sendMessage(tab.id, { cs: "lists" }).catch(() => null));
  await browser.menus.update("menu-groupLists", { visible: state?.inList === true });
  await browser.menus.refresh();
  await fitTables(tab, plain);
}

// ---- compose windows that were open before the add-on was installed, updated or switched on ----
// The mail program puts the compose scripts into new windows only. The session store is empty then.
async function reachOpen() {
  if ((await browser.storage.session.get("reached")).reached) return;
  await browser.storage.session.set({ reached: true });
  const [{ js }] = browser.runtime.getManifest().compose_scripts;
  for (const tab of (await browser.tabs.query({})).filter((x) => x.type === "messageCompose")) {
    const there = await inTime(browser.tabs.sendMessage(tab.id, { cs: "plain" }).catch(() => null), "no answer");
    // a window that does not answer is left alone: its scripts are there and stopped
    if (typeof there === "boolean" || there === "no answer") continue;
    await browser.scripting.executeScript({ target: { tabId: tab.id }, files: js }).catch((e) => console.error(e));
  }
}

// ---- the pinned window: one at most ----
let opening = Promise.resolve();
function openPinned(windowId) {
  opening = opening.then(async () => {
    const there = await browser.runtime.sendMessage({ cs: "pinned?" }).catch(() => null);
    if (there?.windowId) {
      await browser.windows.update(there.windowId, { focused: true });
      return there.windowId;
    }
    const { toolBounds } = await browser.storage.local.get("toolBounds");
    const created = await browser.windows.create({
      type: "popup",
      url: browser.runtime.getURL(`ui/panel/panel.html?window=${windowId ?? ""}`),
      ...validBounds(toolBounds),
    });
    return created.id;
  }).catch((e) => console.error(e));
  return opening;
}

// ---- menu entries and shortcuts ----
const key = (tabId) => `last:${tabId}`;

// What could not be said at the moment waits for the panel; the button has it as its title, and a mark
// when something failed or is missing.
async function report(tabId, result) {
  await ready;
  const texts = sentences(result).map(([name, ...subs]) => msg(name, ...subs));
  if (texts.length) await browser.storage.session.set({ [key(tabId)]: result });
  else await browser.storage.session.remove(key(tabId));
  await browser.composeAction.setTitle({ tabId, title: texts.length ? texts.join(" ") : null });
  await browser.composeAction.setBadgeText({ tabId, text: needsMark(result) ? "!" : "" });
}

async function lastResult(tabId) {
  const found = (await browser.storage.session.get(key(tabId)))[key(tabId)] ?? null;
  if (found) await report(tabId, null);
  return found;
}

// typed: true for a shortcut, which counts only while the message has the keyboard.
async function act(name, tab, typed = false) {
  const found = tab ?? (await browser.tabs.query({ active: true, lastFocusedWindow: true }))[0];
  // the shortcuts of an add-on reach every window of the mail program
  if (found?.type !== "messageCompose") return;
  if (name === PIN) {
    await openPinned(found.windowId);
    return;
  }
  if (!Object.hasOwn(ACTIONS, name)) return;
  const [id, args] = ACTIONS[name];
  const notReady = { ok: false, steps: 0, error: "not-ready" }, late = {};
  const asked = browser.tabs.sendMessage(found.id, { cs: "run", id, args, typed }).catch(() => notReady);
  let result = await inTime(asked, late);
  if (result === late) {
    await report(found.id, notReady);
    // an answer that comes after all is said when it comes
    result = await asked;
    if (result === notReady) return;
  }
  if (result) await report(found.id, result);
}
// A panel that has the keyboard runs the shortcut itself, for the message it serves.
async function shortcut(name, tab) {
  if (!(await browser.runtime.sendMessage({ cs: "shortcut", name }).catch(() => false))) await act(name, tab, true);
}

// ---- the formatting the painter took: the same in every compose window ----
async function painted(format, from) {
  await browser.storage.session.set({ painted: format });
  for (const tab of (await browser.tabs.query({})).filter((x) => x.type === "messageCompose" && x.id !== from)) {
    browser.tabs.sendMessage(tab.id, { cs: "painted", format }).catch(() => {});
  }
}

// ---- the check before sending ----
// The window that names the pictures: one for a message.
async function openSendCheck(tabId) {
  const there = await browser.runtime.sendMessage({ cs: "send-check?", tabId }).catch(() => null);
  if (there?.windowId) await browser.windows.update(there.windowId, { focused: true });
  else await browser.windows.create({ type: "popup", url: browser.runtime.getURL(`ui/send/send.html?tab=${tabId}`), width: 480, height: 360 });
}

// ---- events, registered at once so that each of them wakes the page ----
browser.runtime.onMessage.addListener((message, sender) => {
  // {cs: "hello"} from a compose script: does its window write plain text?
  if (message?.cs === "hello" && sender.tab) {
    return Promise.all([browser.compose.getComposeDetails(sender.tab.id), browser.storage.session.get("painted")])
      .then(([details, found]) => ({ plainText: !!details.isPlainText, painted: found.painted ?? null }));
  }
  // {cs: "own-tab"} from a compose script: which tab is it in?
  if (message?.cs === "own-tab" && sender.tab) return Promise.resolve(sender.tab.id);
  if (message?.cs === "own-window" && sender.tab) return Promise.resolve(sender.tab.windowId);
  if (message?.cs === "painted-format" && sender.tab) return painted(message.format, sender.tab.id);
  // {cs: "report"} from a compose script: what came of a command that no panel sent
  if (message?.cs === "report" && sender.tab) return report(sender.tab.id, message.result);
  if (message?.cs === "pin") return openPinned(message.windowId);
  if (message?.cs === "last-result") return lastResult(message.tabId);
  return undefined;
});
// Before a message leaves, its compose script waits for a paste that is not finished and looks at the
// pictures. What it finds stops the send (option "sendCheck"); a message that lacks a picture of a paste
// is never sent. The message itself is not changed here: a new body would take the undo history with it.
browser.compose.onBeforeSend.addListener(async (tab) => {
  // no answer in time: the message goes as it is, or it could never be sent from this window
  const answer = await inTime(browser.tabs.sendMessage(tab.id, { cs: "presend" }).catch(() => null));
  if (!answer) return {};
  let stop = answer.late > 0;
  if (answer.stop && !answer.passed) {
    const { settings } = await browser.storage.local.get("settings");
    stop ||= validSettings(settings).sendCheck === "on";
  }
  if (!stop) return {};
  openSendCheck(tab.id);
  return { cancel: true };
});
// The popup of a compose window holds a port open as long as it is there.
browser.runtime.onConnect.addListener((port) => {
  const tabId = Number(/^popup:(\d+)$/.exec(port.name)?.[1]);
  if (tabId) port.onDisconnect.addListener(() => { browser.tabs.sendMessage(tabId, { cs: "popup-closed" }).catch(() => {}); });
});
browser.menus.onClicked.addListener((info, tab) => act(info.menuItemId, tab));
browser.menus.onShown.addListener(fitMenu);
browser.commands.onCommand.addListener(shortcut);
browser.composeAction.onClicked.addListener((tab) => openPinned(tab.windowId));
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.settings) setUp();
});
// nothing to do but to load: the menu and the button are set up below
browser.runtime.onStartup.addListener(() => {});

setUp();
reachOpen().catch((e) => console.error(e));
