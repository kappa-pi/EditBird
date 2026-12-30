/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The table window. This file connects the controls to the layer below; what happens to the
// table is decided in copy.js, ops.js, newtable.js and session.js (docs/table-window.md).
// Opened as ui/table/table.html?tab=<compose tab>, with &new=1 for a new table.

import { localize, msg, useLanguage } from "../shared/i18n.js";
import { validSettings } from "../shared/settings.js";
import { HIDDEN_NOTE } from "./display.js";
import { button, h, letterOf, row, settle, stopOn } from "./dom.js";
import { createControls } from "./controls.js";
import { createModelPanel } from "./modelpanel.js";
import { createNewPanel } from "./newpanel.js";
import { buildTable } from "./newtable.js";
import { createPreview } from "./preview.js";
import { askSort } from "./sortform.js";
import { partOf, sentences } from "./sorting.js";
import { slotsAfter } from "./ops.js";
import { ERRORS, createSession } from "./session.js";
import { describe } from "./state.js";
import { STORE } from "./models.js";
import * as select from "./selection.js";

// Why an action was refused, as a sentence.
export const REFUSALS = Object.freeze({
  "selection": "tableWinNoSelection", "value": "tableWinBadNumber", "all-rows": "tableWinAllRows",
  "all-columns": "tableWinAllColumns", "single-cell": "tableWinSingleCell",
  "not-a-rectangle": "tableWinNotRectangle", "row-groups": "tableWinRowGroups",
  "one-cell": "tableWinOneCell", "too-narrow": "tableWinTooNarrow",
  "needs-measure": "tableWinNeedsMeasure", "no-style": "tableWinNoStyleYet",
  "no-height": "tableWinNoHeight", "deleted": "tableWinDeleted", "failed": "tableWinFailed",
  "too-large": "tableWinErrTooLarge", "hidden": "tableWinMergeHidden",
});
const BUILD_REFUSALS = Object.freeze({
  rows: "tableWinBadRows", cols: "tableWinBadColumns", large: "tableWinErrTooLarge",
  width: "tableWinBadWidth", start: "tableWinFailed", model: "tableWinModelBad",
});
const SLOW_MS = 300;
// Above this many cells the controls wait for the selection to rest, and a new table is not drawn.
const MANY_CELLS = 1000;
// An action that leaves more places than this, or works on more characters, can take longer than
// SLOW_MS: it says first that it is working.
const HEAVY_SLOTS = 500;
const HEAVY_CHARS = 300000;

export async function start() {
  const query = new URLSearchParams(location.search);
  const tabId = Number(query.get("tab"));
  let fresh = query.get("new") === "1";
  const session = createSession(window, (message) => browser.tabs.sendMessage(tabId, message), {
    onLate() {
      if (state.closed) return;
      render();
      say("tableWinLate");
    },
  });
  const state = { sel: select.at(0, 0), closed: false, sending: false, loading: true };
  let running = null; // the work that Cancel waits for

  // The window opens whatever the storage holds, and also when it does not answer.
  let stored = null;
  try {
    stored = await browser.storage.local.get(["settings", "recentColors", STORE]);
  } catch (error) {
    console.error(error);
  }
  const storeFailed = stored === null || typeof stored !== "object";
  if (storeFailed) stored = {};
  // The language that reads a number such as "1.500": the one chosen in the options, else the system's.
  const chosen = validSettings(stored.settings).language;
  const numberLanguage = chosen === "auto" ? window.navigator.language : chosen;
  try {
    await useLanguage(chosen);
  } catch (error) {
    console.error(error);
  }
  const mark = () => msg("decimalMark") || ".";

  // ---------------------------------------------------------------- notices and questions

  const notice = h("div", { "id": "notice", "role": "status", "aria-live": "polite" });
  let working = null;
  function say(key, ...subs) {
    notice.textContent = key ? msg(key, ...subs) : "";
  }
  const busy = (on) => {
    document.body.setAttribute("aria-busy", String(on));
    if (on) say("tableWinWorking");
    else if (notice.textContent === msg("tableWinWorking")) say(null);
  };
  async function waiting(promise) {
    working = setTimeout(() => busy(true), SLOW_MS);
    try {
      return await promise;
    } finally {
      clearTimeout(working);
      busy(false);
    }
  }

  const shell = h("div", { "class": "shell" });
  // choices: [key, value]; Escape answers `safe`.
  function ask(question, choices, safe) {
    return new Promise((resolve) => {
      const before = document.activeElement;
      const answer = (value) => {
        box.remove();
        shell.inert = false;
        before?.focus?.();
        resolve(value);
      };
      const buttons = choices.map(([key, value]) => button(key, () => answer(value)));
      const panel = h("div", { "class": "dialog", "role": "alertdialog", "aria-modal": "true",
        "aria-labelledby": "question" },
      h("p", { "id": "question", "data-i18n": question }), h("div", { "class": "row" }, ...buttons));
      const box = h("div", { "class": "veil" }, panel);
      box.addEventListener("keydown", (event) => {
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          answer(safe);
        } else if (event.key === "Tab") {
          event.preventDefault();
          const at = buttons.indexOf(event.target);
          buttons[(at + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
        }
      });
      shell.inert = true;
      document.body.append(box);
      localize(box);
      // the safe answer has the keyboard
      (buttons[choices.findIndex(([, value]) => value === safe)] ?? buttons[0]).focus();
    });
  }

  function close() {
    if (state.closed) return;
    state.closed = true;
    window.close();
  }

  // ---------------------------------------------------------------- the parts of the page

  const preview = createPreview({
    onChange(sel) {
      state.sel = sel;
      // what was said of cells chosen apart is not true of a selection made here
      if (!sel.cells && notice.textContent === msg("tableWinApart")) say(null);
      later();
    },
  });

  const models = createModelPanel({
    table: () => (session.mode === "edit" && !session.copy.deleted ? session.copy.table : null),
    measured: () => session.copy.measured(),
    async insert(model) {
      const built = buildTable(window, { width: { kind: "fit" }, start: { kind: "model", model } },
        session.context);
      if (!built.ok) {
        say(BUILD_REFUSALS[built.reason]);
        return;
      }
      report(await waiting(session.insert(built)), "tableWinModelInserted");
    },
    say,
    ask,
    changed: (list) => newPanel.setModels(list),
  });

  const controls = createControls({
    act: (name, args) => act(name, args),
    sort: () => sortTable(),
    mark,
    say,
    refresh: () => update(),
    seen() {
      const box = select.rectOf(session.copy.model(), state.sel);
      return box.top === box.bottom ? preview.heights(0, session.copy.model().rowCount - 1)
        : preview.heights(box.top, box.bottom);
    },
    saveRecent: (value) => browser.storage.local.set({ recentColors: value })
      .catch((error) => console.error(error)),
    models: models.element,
  });

  const newPanel = createNewPanel({
    context: () => session.context,
    changed: () => showNew(),
    insert: () => commit(true),
  });

  const undo = button("tableWinUndo", () => history("undo"),
    { "id": "undo", "data-i18n-title": "tableWinUndoKeys" });
  const redo = button("tableWinRedo", () => history("redo"),
    { "id": "redo", "data-i18n-title": "tableWinRedoKeys" });
  const outer = button("tableWinOuter", () => toOuter(), { "id": "outer" });
  const top = row("tableWinHistory", [outer, undo, redo]);
  const hint = h("p", { "class": "hint", "data-i18n": "tableWinTextHint" });
  const gone = h("p", { "class": "hint", "data-i18n": "tableWinDeleted" });
  const hiddenNote = h("p", { "class": "hint", "id": HIDDEN_NOTE, "data-i18n": "tableWinHiddenNote" });

  const ok = button("tableWinOk", () => commit(true), { "id": "ok", "class": "main" });
  const apply = button("tableWinApply", () => commit(false), { "id": "apply" });
  const insert = button("tableWinInsert", () => commit(true), { "id": "insert", "class": "main" });
  const cancel = button("tableWinCancel", () => leave(), { "id": "cancel" });
  const retry = button("tableWinRetry", () => again(), { "id": "retry" });
  const foot = row("tableWinFoot", [ok, apply, insert, retry, cancel], { cls: "row foot" });

  const main = h("main", { "data-i18n-label": "tableWinTitle" }, h("section", { "class": "look" }, gone, preview.element, hiddenNote, hint),
    controls.element, newPanel.element);
  shell.append(h("header", {}, h("h1", { "data-i18n": "tableWinTitle" }), top), notice, main, foot);
  document.body.append(shell);
  // Large text or a narrow window breaks the buttons of the foot into several lines. What has the keyboard
  // is scrolled clear of them (table.css), so the page says how high they are.
  new ResizeObserver(() => {
    shell.style.setProperty("--foot", `${Math.ceil(foot.getBoundingClientRect().height)}px`);
  }).observe(foot);

  // ---------------------------------------------------------------- showing

  const cellsNow = () => {
    const model = session.copy.model();
    return model.rowCount * model.colCount;
  };

  // The controls after a selection; on a large table not on every key.
  let timer = null;
  function later() {
    clearTimeout(timer);
    if (session.mode !== "edit") return;
    if (cellsNow() <= MANY_CELLS) update();
    else timer = setTimeout(update, SLOW_MS);
  }

  function update() {
    if (session.mode !== "edit") return;
    const { copy } = session;
    undo.disabled = !copy.canUndo();
    redo.disabled = !copy.canRedo();
    apply.disabled = !copy.dirty() || Boolean(session.lost);
    ok.disabled = copy.dirty() && Boolean(session.lost);
    if (!copy.deleted) controls.update(describe(copy.table, state.sel));
    controls.element.hidden = copy.deleted;
    models.refresh();
    settle(shell);
  }

  // The whole page for the state of the session.
  function render() {
    const edit = session.mode === "edit";
    const isNew = session.mode === "new";
    const copy = edit ? session.copy : null;
    top.hidden = !edit;
    outer.hidden = !session.outer;
    controls.element.hidden = !edit;
    newPanel.element.hidden = !isNew;
    preview.element.hidden = !edit && !isNew;
    hint.hidden = !edit;
    gone.hidden = !(edit && copy.deleted);
    ok.hidden = !edit;
    apply.hidden = !edit;
    insert.hidden = !isNew;
    retry.hidden = state.loading || session.lost === "window"
      || (session.mode !== "none" && session.lost !== "table");
    if (edit) {
      if (!copy.deleted) state.sel = select.keep(copy.model(), state.sel);
      preview.render(copy.deleted ? null : copy.table,
        { selection: state.sel, lineWidthPx: session.context.lineWidthPx });
      update();
    }
    hiddenNote.hidden = !edit || !preview.element.querySelector(".tw-hidden");
    if (isNew) showNew();
    localize(shell);
    document.title = msg("tableWinTitle");
    settle(shell);
    // A control that was used and went away leaves the keyboard on the table.
    const active = document.activeElement;
    if (!active || active === document.body || active.disabled || active.closest("[hidden]")) {
      if (edit && copy.deleted) undo.focus();
      else if (edit) preview.focusCell();
      else if (isNew) newPanel.focus();
      else (retry.hidden ? cancel : retry).focus();
    }
  }

  // The new table as it would be inserted, when it is small enough to draw at once.
  function showNew() {
    if (session.mode !== "new") return;
    const built = newPanel.build();
    insert.disabled = !built.ok || Boolean(session.lost);
    say(built.ok ? null : BUILD_REFUSALS[built.reason]);
    let table = null;
    if (built.ok) {
      const found = new window.DOMParser().parseFromString(built.table, "text/html").body
        .querySelector("table");
      if (found.querySelectorAll("td, th").length <= MANY_CELLS) table = found;
    }
    preview.render(table, { lineWidthPx: session.context.lineWidthPx, interactive: false });
    settle(shell);
  }

  // ---------------------------------------------------------------- acting

  // What can take long says that it is working before it starts, and takes nothing else
  // meanwhile. slots: how many places the table has afterwards.
  function heavy(work, slots) {
    if (session.mode !== "edit" || state.sending || state.closed) return;
    runs(heavyNow(work, slots));
  }
  function runs(work) {
    const mine = work.catch((error) => console.error(error)).finally(() => {
      if (running === mine) running = null;
    });
    running = mine;
    return mine;
  }
  async function heavyNow(work, slots = cellsNow()) {
    if (Math.max(slots, cellsNow()) <= HEAVY_SLOTS && session.copy.html().length <= HEAVY_CHARS) {
      work();
      return;
    }
    state.sending = true;
    busy(true);
    await new Promise((resolve) => setTimeout(resolve));
    state.sending = false;
    busy(false);
    work();
  }

  const slotsOf = (name, args) => {
    if (session.mode !== "edit") return 0;
    const model = session.copy.model();
    return slotsAfter(model, name, args, select.rectOf(model, select.keep(model, state.sel)));
  };
  // The notice after an action. That the table or the message is gone stays said before it.
  const tell = (text) => {
    notice.textContent = [session.lost ? msg(lostText()) : "", text].filter(Boolean).join(" ");
  };
  // told(result): the text of the notice after an action that succeeded.
  // refused(text): called after an action that was refused.
  const act = (name, args, told, refused) => heavy(() => {
    const result = session.copy.run(name, args, state.sel);
    state.sel = result.selection;
    const why = result.ok ? null : msg(result.key ?? REFUSALS[result.reason] ?? "tableWinFailed");
    tell(result.ok ? told?.(result) ?? (state.sel.cells ? msg("tableWinApart") : undefined) : why);
    render();
    if (why) refused?.(why);
  }, slotsOf(name, args));

  // The form, then the sort as one action. The message says no language, so numbers are read in
  // numberLanguage. The form comes back with the last choice while the table has the same columns,
  // and at once, with the reason, after a refusal.
  let lastSort = null;
  async function sortTable(why) {
    if (session.mode !== "edit" || state.sending || state.closed || session.copy.deleted) return;
    const model = session.copy.model();
    const box = select.rectOf(model, state.sel);
    const choice = await askSort(shell, { model, column: box.left, part: Boolean(partOf(model, box)),
      last: lastSort?.columns === model.colCount ? lastSort : null, why });
    if (!choice || state.closed) return;
    const { names, ...args } = choice;
    lastSort = { ...args, columns: model.colCount };
    act("sort", { ...args, language: numberLanguage }, ({ report }) => {
      const of = (sub) => (sub?.key ? msg(sub.key) : sub);
      return sentences(report, names)
        .map(([key, ...subs]) => msg(key, ...subs.map(of))).join(" ");
    }, (text) => sortTable(text));
  }

  const history = (direction) => heavy(() => {
    const sel = session.copy[direction]();
    if (!sel) return;
    state.sel = sel;
    tell(null);
    render();
  });

  // The answer of a send: { kind, error }.
  function report(result, done) {
    if (result.kind === "error") say(ERRORS[result.error], ...(result.detail ? [result.detail] : []));
    else say(done);
  }

  const lostText = () => (session.lost === "window" ? "tableWinLostWindow" : "tableWinLostTable");

  // OK and Insert close the window, Apply leaves it open.
  function commit(closing) {
    if (state.sending || state.closed || state.loading) return;
    if (session.lost && (session.mode === "new" || session.dirty())) {
      say(lostText());
      return;
    }
    runs(commitNow(closing));
  }
  async function commitNow(closing) {
    if (session.mode === "new") {
      const built = newPanel.build();
      if (!built.ok) {
        say(BUILD_REFUSALS[built.reason]);
        return;
      }
      state.sending = true;
      const result = await waiting(session.insert(built));
      state.sending = false;
      if (result.kind === "done" && closing) close();
      else {
        render();
        report(result, "tableWinInserted");
      }
      return;
    }
    if (session.mode !== "edit") return;
    state.sending = true;
    let result = await waiting(session.apply());
    while (result.kind === "stale") {
      const choices = [["tableWinApplyToNew", "replay"], ["tableWinReadAgain", "reread"],
        ["tableWinCancel", "cancel"]].filter(([, value]) => value !== "replay" || result.replay);
      const why = result.sorted ? "tableWinStaleSorted" : "tableWinStaleNoReplay";
      const answer = await ask(result.replay ? "tableWinStale" : why, choices, "cancel");
      if (answer === "replay") result = await waiting(result.replay());
      else if (answer === "reread") {
        const read = result.reread();
        state.sending = false;
        state.sel = select.at(0, 0);
        render();
        if (read.kind === "error") say(ERRORS[read.error]);
        return;
      } else {
        state.sending = false;
        return;
      }
    }
    state.sending = false;
    if (result.kind === "error" && result.error === "gone") {
      if (await ask("tableWinGone", [["tableWinReadAgain", true], ["tableWinCancel", false]], false)) {
        await load();
      }
      return;
    }
    if (result.kind !== "error" && closing) {
      close();
      return;
    }
    render();
    report(result, result.kind === "removed" ? "tableWinRemoved" : "tableWinApplied");
  }

  const mayDiscard = async () => !session.dirty() || ask("tableWinDiscard",
    [["tableWinDiscardYes", true], ["tableWinKeepEditing", false]], false);

  // During a send the answer is waited for: it says whether there is still something to lose.
  let leaving = false;
  async function leave() {
    if (state.closed || leaving) return;
    leaving = true;
    while (running) await running;
    if (!state.closed && await mayDiscard()) close();
    leaving = false;
  }

  async function again() {
    if (state.sending || state.closed || !(await mayDiscard())) return;
    await load();
  }

  async function toOuter() {
    if (state.sending || state.closed || !(await mayDiscard())) return;
    await load(() => session.loadOuter());
  }

  // The compose side says that the table or the compose window went away.
  function lose(what) {
    if (state.closed) return;
    session.lose(what);
    if (what === "window" && !session.dirty()) {
      close();
      return;
    }
    render();
    say(lostText());
  }
  // It says that the table is there again, or that an undo or redo in the message changed it.
  async function back(token) {
    while (running) await running;
    if (state.closed) return;
    const result = await session.found(token);
    if (state.closed || result.kind === "none") return;
    render();
    if (result.kind === "error") say(ERRORS[result.error]);
    else say(session.dirty() ? "tableWinBack" : null);
  }
  // "New table" was chosen for the message while this window is open.
  async function startNew() {
    while (running || state.loading) await (running ?? new Promise((resolve) => setTimeout(resolve, 50)));
    if (state.closed || session.lost === "window") return;
    if (session.dirty() || shell.inert) {
      say("tableWinFreshDirty");
      return;
    }
    fresh = true;
    await load();
  }
  // "Table properties" was chosen while this window is open: with the form for a new table, or with
  // another table than the one at the caret, it takes the table at the caret. What was set up in the
  // form, and changes not applied, also a value typed and not yet taken, are not thrown away: the
  // window says so instead.
  async function show() {
    while (running || state.loading) await (running ?? new Promise((resolve) => setTimeout(resolve, 50)));
    if (state.closed || session.lost === "window") return;
    if (session.mode === "new") {
      if (newPanel.touched() || shell.inert) {
        say("tableWinShowDirty");
        return;
      }
    } else if (session.mode === "edit") {
      if (!(await session.elsewhere()) || state.closed) return;
      if (session.dirty() || shell.inert || document.querySelector("input[data-typed]")) {
        say("tableWinShowOther");
        return;
      }
    }
    fresh = false;
    await load();
  }
  browser.runtime.onMessage?.addListener((message) => {
    if (message?.tab !== tabId) return;
    if (message.cs === "tableWin.fresh") startNew();
    if (message.cs === "tableWin.show") show();
    if (message.cs === "tableWin.found") back(message.token);
    if (message.cs === "tableWin.gone" && (message.what === "table" || message.what === "window")) lose(message.what);
  });
  // The window's own close button: the program asks, where it lets a page ask.
  window.addEventListener("beforeunload", (event) => {
    if (!state.closed && session.dirty()) event.preventDefault();
  });

  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || state.closed || shell.inert) return;
    const target = event.target;
    const typing = target.localName === "input" && target.type === "text";
    const command = (event.ctrlKey || event.metaKey) && !event.altKey;
    const key = letterOf(event);
    if (command && !typing && (key === "z" || key === "y")) {
      event.preventDefault();
      history(key === "y" || event.shiftKey ? "redo" : "undo");
    } else if (event.key === "Escape") {
      event.preventDefault();
      leave();
    } else if (event.key === "Enter" && !command
      && !["button", "select"].includes(target.localName) && target.type !== "checkbox") {
      event.preventDefault();
      commit(true);
    }
  });

  async function load(read = () => session.load({ fresh })) {
    say(null);
    state.loading = true;
    state.sending = true;
    const result = await waiting(read());
    state.loading = false;
    state.sending = false;
    if (state.closed) return;
    if (result.kind !== "error") {
      const { cell, cellTo, apart } = session.context;
      state.sel = cell ? select.at(cell.row, cell.col) : select.at(0, 0);
      // several cells were selected in the message
      if (cell && cellTo) state.sel = { anchor: cell, focus: cellTo, ...(apart ? { cells: apart } : {}) };
    }
    render();
    if (result.kind === "error") say(ERRORS[result.error]);
    else if (state.sel.cells) say("tableWinApart");
    if (result.kind === "edit") preview.focusCell();
    if (result.kind === "new") newPanel.focus();
    // Cancel was the one button while the window loaded: the foot's Tab stop goes to OK or Insert.
    stopOn(foot, ok, insert);
  }

  controls.setRecent(stored.recentColors);
  models.load(stored[STORE]);
  browser.storage.onChanged?.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[STORE]) models.load(changes[STORE].newValue);
    if (changes.recentColors) controls.setRecent(changes.recentColors.newValue);
  });
  newPanel.paint();
  render();
  await load();
  if (storeFailed && !notice.textContent) say("tableWinStoreReadFailed");
  return { session, state, say };
}
