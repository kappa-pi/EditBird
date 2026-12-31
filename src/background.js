/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Event page: the context menu of the message, the shortcuts, the pinned window, and what the
// button on the format toolbar opens. It changes a message only by {cs: "run"} to its compose tab.

import { ACTIONS, MENU, PIN, TITLES } from "./ui/shared/actions.js";
import { inOrder } from "./ui/shared/menu-order.js";
import { belongs, giveBack } from "./ui/shared/give-back.js";
import { inTime } from "./ui/shared/in-time.js";
import { msg, useLanguage } from "./ui/shared/i18n.js";
import { validBounds, validSettings } from "./ui/shared/settings.js";
import { needsMark, sentences } from "./ui/shared/view.js";
import { onTable } from "./ui/table-window-host.js";
import "./ui/check-window-host.js";
import "./ui/update-host.js";

const settings = async () => validSettings((await browser.storage.local.get("settings")).settings);

// ---- the context menu and the button, set up anew on each load and on a change of the options ----
const idOf = (entry) => (typeof entry === "string" ? entry : `menu-${entry.title}`);
// The entries that show in some places of a message only: on a picture, in a list, on a table, on a
// selection. The menu is open before the message can be asked what is there, and shows what the last
// menu left, so they are hidden but for the moment in which they are put into an open menu.
const PLACED = Object.freeze(["menu-groupPicture", "menu-groupLists", "table-window", "blocks-save"]);
function addEntry(entry, parentId) {
  const own = { contexts: ["compose_body"], visible: !PLACED.includes(idOf(entry)), ...(parentId ? { parentId } : {}) };
  if (typeof entry === "string") {
    browser.menus.create({ ...own, id: entry, title: msg(TITLES[entry]) });
    return;
  }
  const id = idOf(entry);
  browser.menus.create({ ...own, id, title: msg(entry.title) });
  for (const item of entry.items) addEntry(item, id);
}

let ready = Promise.resolve();
let hidden = null; // whether the entries are hidden for a plain-text message; null: not known
function setUp() {
  ready = ready.then(async () => {
    const { open, language } = await settings();
    await useLanguage(language);
    // null: the popup of the manifest; "": no popup, the click is an event. Its answer is not waited for: the
    // value counts at once, but the mail program answers when every compose window has drawn its next frame,
    // and one that closes before that draws none. All that comes after would then wait for ever: the entries of
    // each menu (inTurn) and what a command has to say (report).
    browser.composeAction.setPopup({ popup: open === "window" ? "" : null }).catch((e) => console.error(e));
    // The mail program keeps the entries while this page sleeps. Made anew at each waking, they would come
    // late into the menu that woke it.
    const made = [language, browser.i18n.getUILanguage()].join();
    if ((await browser.storage.session.get("menuMade")).menuMade === made) return;
    await browser.menus.removeAll();
    for (const entry of inOrder(MENU)) addEntry(entry);
    hidden = false;
    await browser.storage.session.set({ menuMade: made });
  }).catch((e) => console.error(e));
  return ready;
}

const showPlaced = (shown) => Promise.all(PLACED.map((id) => browser.menus.update(id, { visible: shown[id] === true })));

// The entries change in one turn after the other.
let turn = Promise.resolve();
function inTurn(work) {
  turn = turn.then(() => ready).then(work).catch((e) => console.error(e));
  return turn;
}
const ask = (tab, cs) => inTime(browser.tabs.sendMessage(tab.id, { cs }).catch(() => null));

// In a plain-text message the menu has no entries of the add-on.
async function fitPlain(plain) {
  if (plain === hidden) return;
  hidden = plain;
  await Promise.all(MENU.map(idOf).filter((id) => !PLACED.includes(id)).map((id) => browser.menus.update(id, { visible: !plain })));
}
// Which compose windows write plain text, {windowId: true or false}. A window never changes that, and to
// ask it when it comes to the front takes longer than a right click into it.
let kinds = null;
let kindsRead = null; // one read for all who ask meanwhile: a second one would put its answer over what the first wrote down
const allKinds = () => (kindsRead ??= browser.storage.session.get("plainWindows").then(
  (found) => (kinds = found.plainWindows ?? {}),
  (e) => {
    kindsRead = null;
    throw e;
  },
));
async function keepKind(windowId, plain) {
  (await allKinds())[windowId] = plain;
  await browser.storage.session.set({ plainWindows: kinds });
}
browser.windows.onRemoved.addListener(async (windowId) => {
  if (!Object.hasOwn(await allKinds(), windowId)) return;
  delete kinds[windowId];
  await browser.storage.session.set({ plainWindows: kinds });
});

// That is done when its window comes to the front: when the menu opens it is too late.
async function toFront(windowId) {
  if (windowId === browser.windows.WINDOW_ID_NONE) return;
  const known = (await allKinds())[windowId];
  if (typeof known === "boolean") {
    await inTurn(() => fitPlain(known));
    return;
  }
  const [tab] = await browser.tabs.query({ active: true, windowId }).catch(() => []);
  if (tab?.type !== "messageCompose") return;
  const plain = await ask(tab, "plain");
  if (typeof plain === "boolean") await inTurn(() => fitPlain(plain));
}

// menu counts the openings: what is learned for a menu after which another one opened changes nothing.
let menu = 0;
async function fitMenu(info, tab) {
  if (!tab || !info.contexts.includes("compose_body")) return;
  const mine = ++menu;
  const [plain, lists, table] = await Promise.all([ask(tab, "plain"), ask(tab, "lists"), onTable(tab)]);
  await inTurn(async () => {
    if (mine !== menu) return;
    await fitPlain(plain === true);
    // The open menu takes them and keeps them; a menu that was closed meanwhile takes nothing. The three
    // are sent together: a menu that opens between them would show what belongs to this one.
    await Promise.all([showPlaced(hidden ? {} : {
      "menu-groupPicture": info.mediaType === "image",
      "menu-groupLists": lists?.inList === true,
      "table-window": table,
      "blocks-save": !!info.selectionText,
    }), browser.menus.refresh(), showPlaced({})]);
  });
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
  else {
    const created = await browser.windows.create({ type: "popup", url: browser.runtime.getURL(`ui/send/send.html?tab=${tabId}`), width: 480, height: 360 });
    await belongs(created.id, tabId);
  }
}

// ---- events, registered at once so that each of them wakes the page ----
browser.runtime.onMessage.addListener((message, sender) => {
  // {cs: "hello"} from a compose script: does its window write plain text?
  if (message?.cs === "hello" && sender.tab) {
    return Promise.all([browser.compose.getComposeDetails(sender.tab.id), browser.storage.session.get("painted")])
      .then(([details, found]) => {
        const plainText = !!details.isPlainText;
        keepKind(sender.tab.windowId, plainText).catch((e) => console.error(e));
        // a window that has just opened came to the front before its scripts could answer
        browser.windows.get(sender.tab.windowId).then((w) => w.focused && inTurn(() => fitPlain(plainText))).catch(() => {});
        return { plainText, painted: found.painted ?? null };
      });
  }
  // {cs: "awake"} from the compose script of a plain-text window: this page stays awake (fitPlain)
  if (message?.cs === "awake" && sender.tab) return Promise.resolve(true);
  // {cs: "own-tab"} from a compose script: which tab is it in?
  if (message?.cs === "own-tab" && sender.tab) return Promise.resolve(sender.tab.id);
  if (message?.cs === "own-window" && sender.tab) return Promise.resolve(sender.tab.windowId);
  // {cs: "ground", css, old} from a compose script: text on fills in a dark editor (compose/ground.js).
  // old: its last style sheet, which goes; a window has one.
  if (message?.cs === "ground" && sender.tab) {
    const sheet = (css) => ({ target: { tabId: sender.tab.id }, origin: "USER", css });
    const gone = message.old ? browser.scripting.removeCSS(sheet(message.old)).catch((e) => console.error(e)) : null;
    return Promise.all([gone, browser.scripting.insertCSS(sheet(message.css))]).then(() => true);
  }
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
browser.menus.onClicked.addListener((info, tab) => act(info.menuItemId, tab));
browser.menus.onShown.addListener(fitMenu);
browser.windows.onFocusChanged.addListener(toFront);
browser.windows.onRemoved.addListener(giveBack);
browser.commands.onCommand.addListener(shortcut);
browser.composeAction.onClicked.addListener((tab) => openPinned(tab.windowId));
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.settings) setUp();
});
// nothing to do but to load: the menu and the button are set up below
browser.runtime.onStartup.addListener(() => {});

setUp();
reachOpen().catch((e) => console.error(e));
