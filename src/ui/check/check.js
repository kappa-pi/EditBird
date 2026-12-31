/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The window "Check for Outlook" (opened as check.html?tab=N, N the compose tab): it connects the
// controls to model.js. Text of the message is only ever set as text.

import { localize, msg, useLanguage } from "../shared/i18n.js";
import { pageLoaded } from "../shared/open-once.js";
import { validSettings } from "../shared/settings.js";
import { canvasAdapter } from "../picture/draw.js";
import { drawBorder } from "./border.js";
import { createSession, groupsOf, plainFixes, sameKind, sentenceOf, summaryOf } from "./model.js";

const WORKING_MS = 300;
const tabParam = new URLSearchParams(location.search).get("tab") ?? "";
const tab = /^\d+$/.test(tabParam) ? Number(tabParam) : NaN;
const byId = (id) => document.getElementById(id);

function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith("on")) element.addEventListener(name.slice(2), value);
    else element.setAttribute(name, value);
  }
  element.append(...children.filter((c) => c !== null));
  return element;
}

// ---- rows of buttons: one tab stop each, the arrow keys move in it ----
const usable = (row) => [...row.querySelectorAll("button:not([hidden])")];
function rove(row, current) {
  const buttons = usable(row);
  const stop = buttons.includes(current) ? current : buttons.find((b) => b.tabIndex === 0) ?? buttons[0];
  for (const b of row.querySelectorAll("button")) b.tabIndex = b === stop ? 0 : -1;
}
// Up and down go to the same button of the finding before or after.
function upDown(button, step) {
  const rows = [...byId("list").querySelectorAll("li [role=toolbar]")];
  const at = rows.indexOf(button.parentElement);
  if (at < 0 || !rows[at + step]) return false;
  const buttons = usable(rows[at + step]);
  buttons[Math.min(usable(rows[at]).indexOf(button), buttons.length - 1)].focus();
  return true;
}
function wire(row) {
  row.addEventListener("keydown", (event) => {
    const list = usable(row), at = list.indexOf(event.target);
    if (at < 0) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (upDown(event.target, event.key === "ArrowUp" ? -1 : 1)) event.preventDefault();
      return;
    }
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: list.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    list[(to + list.length) % list.length].focus();
  });
  row.addEventListener("focusin", (event) => rove(row, event.target));
  rove(row);
  return row;
}

// ---- the list ----
let drawn, session, timer = null;

function finding(item, report) {
  const id = `finding-${item.index}`;
  const button = (kind, text, action) => h("button", {
    "type": "button", "data-do": kind, "aria-describedby": id, "onclick": action,
  }, text);
  const alike = item.fixable ? sameKind(report, item) : 0;
  const row = h("div", { "class": "row", "role": "toolbar", "aria-label": msg("checkWinFindingActions"), "aria-describedby": id },
    button("show", msg("checkWinShow"), () => session.show(item.index)),
    item.fixable ? button("fix", msg("checkReportFix"), () => session.fix(item.index)) : null,
    alike > 1 ? button("kind", msg("checkWinFixKind", alike), () => session.fixAll(item.index)) : null);
  // the sentence is text only: "Show" goes to the place, by mouse and by keyboard
  return h("li", {}, h("p", { id }, sentenceOf(item, msg)), wire(row));
}

function draw(report) {
  const list = byId("list"), summary = byId("summary"), fenced = byId("fenced");
  list.replaceChildren();
  summary.textContent = "";
  fenced.hidden = !report?.fenced;
  fenced.textContent = report?.fenced ? msg("checkReportFenced", report.fenced) : "";
  byId("fix-plain").hidden = true;
  if (!report) return;
  const said = summaryOf(report);
  summary.textContent = [
    ...(said.found ? [msg("checkWinFound", said.found)] : []),
    ...said.weights.map(({ key, count }) => msg("checkWinCount", msg(key), count)),
    ...(said.signature ? [msg("checkWinSignatureCount", said.signature)] : []),
    ...(said.size ? [msg(...said.size)] : []),
  ].join(" ");
  const { groups } = groupsOf(report);
  if (!report.items.length) list.append(h("p", { id: "none" }, msg("checkReportNone")));
  for (const group of groups) {
    const heading = `group-${group.name}`;
    const more = group.total - group.entries.length;
    list.append(h("section", { "aria-labelledby": heading },
      h("h2", { id: heading }, msg("checkWinHeading", msg(group.key), group.total)),
      group.entries.length ? h("ul", {}, ...group.entries.map((item) => finding(item, report))) : null,
      more > 0 ? h("p", { class: "more" }, msg("checkWinMore", more)) : null));
  }
  const plain = plainFixes(report);
  byId("fix-plain").hidden = plain === 0;
  byId("fix-plain").textContent = msg("checkWinFixPlain", plain);
}

function focusPlace(at) {
  const items = byId("list").querySelectorAll("li");
  const item = items[Math.min(at, items.length - 1)];
  (item ? item.querySelector("button") : byId("again")).focus();
}

function show(state) {
  if (state.report !== drawn) {
    drawn = state.report;
    draw(drawn);
  }
  byId("notice").textContent = state.notice ? msg(...state.notice) : "";

  if (state.busy) {
    timer ??= setTimeout(() => { byId("working").textContent = msg("checkWinWorking"); }, WORKING_MS);
  } else {
    clearTimeout(timer);
    timer = null;
    byId("working").textContent = "";
  }

  const asking = byId("ask"), wasAsking = !asking.hidden;
  asking.hidden = !state.ask;
  const isQuote = !!state.ask?.quote;
  byId("ask-text").textContent = msg(isQuote ? "checkWinAskQuote" : "checkWinChanged");
  byId("ask-apply").textContent = msg(isQuote ? "checkReportFix" : "checkWinApplyNow");
  byId("ask-read").hidden = isQuote;
  byId("ask-apply").hidden = !state.ask?.possible;
  byId("ask-unseen").hidden = !state.ask?.unseen;
  byId("ask-unseen").textContent = state.ask?.unseen ? msg("checkWinUnseen", state.ask.unseen) : "";
  rove(asking.querySelector("[role=toolbar]"));
  // Not "disabled": a disabled button loses the keyboard.
  for (const b of document.querySelectorAll("button")) {
    const off = state.busy
      || (state.ask ? Boolean(b.closest("#list")) || b.id === "fix-plain" : false);
    if (off) b.setAttribute("aria-disabled", "true");
    else b.removeAttribute("aria-disabled");
  }
  rove(document.querySelector("footer [role=toolbar]"));

  if (state.busy) return;
  if (state.ask && !wasAsking) byId(isQuote ? "ask-cancel" : "ask-read").focus();
  else if (state.focusAt !== null) {
    focusPlace(state.focusAt);
    state.focusAt = null;
  } else if (document.activeElement === document.body) focusPlace(0);
}

// ---- the page ----
async function start() {
  const stored = await messenger.storage.local.get("settings").catch(() => ({}));
  await useLanguage(validSettings(stored?.settings).language).catch(() => null);
  localize();
  document.title = msg("checkReportTitle");

  session = createSession({
    send: (message) => (Number.isInteger(tab)
      ? messenger.tabs.sendMessage(tab, message) : Promise.reject(new Error("no tab"))),
    draw: (picture) => drawBorder(canvasAdapter(document), picture),
    onChange: show,
  });
  for (const row of document.querySelectorAll("[role=toolbar]")) wire(row);
  const on = (id, action) => byId(id).addEventListener("click", action);
  on("again", () => session.read());
  on("fix-plain", () => session.fixAll());
  on("close", () => window.close());
  on("ask-apply", () => session.applyNow());
  on("ask-read", () => session.read());
  on("ask-cancel", () => session.cancel());

  // The background page asks for this when the writer opens the window again.
  messenger.runtime.onMessage.addListener((message) => {
    if (message?.cs !== "checkWin.again" || message.tab !== tab) return undefined;
    session.refresh();
    return Promise.resolve(true);
  });

  await session.read();
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    // A key that is held down does not press one button after another.
    if (event.repeat) event.preventDefault();
    else if (!event.target.closest?.("button") && !event.defaultPrevented) {
      event.preventDefault();
      session?.read();
    }
  } else if (event.key === "Escape") {
    // Nothing is left unapplied here: a fix is in the message as soon as it is made.
    event.preventDefault();
    if (session?.state.ask) session.cancel();
    else window.close();
  }
});

pageLoaded();
start();
