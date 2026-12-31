/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The window of the HTML source, opened as source.html?tab=<id of the compose tab>, one per compose
// window. It only connects the controls to flow.js, editor.js and model.js. It never changes the
// message: it asks the compose tab (docs/source-window.md). Text of the message is shown with
// textContent only.

import { localize, msg, useLanguage } from "../shared/i18n.js";
import { pageLoaded } from "../shared/open-once.js";
import { keptBounds, validSettings } from "../shared/settings.js";
import { createEditor } from "./editor.js";
import { BIG, createFlow } from "./flow.js";
import {
  counts, find, fontStep, isMatch, lineStarts, lintText, locate, partName, positionAt, problemText, removedTexts,
  replaceAll, validBounds, validPrefs,
} from "./model.js";

const CHECK_MS = 700;
const AUTO_CHECK = 100000; // characters up to which a text is checked without being asked
const MAX_ROWS = 200;

async function start() {
  const window = globalThis.window, document = window.document;
  const { CS } = window;
  const $ = (id) => document.getElementById(id);
  const tabId = Number(new URLSearchParams(window.location.search).get("tab"));
  const stored = await browser.storage.local.get(["settings", "sourceView", "sourceBounds"]);
  await useLanguage(validSettings(stored.settings).language);
  localize(document);
  const prefs = validPrefs(stored.sourceView);
  const language = document.documentElement.lang || "en";
  const number = (value) => value.toLocaleString(language);

  // [name, ...substitutions]; a substitution {key} is a text itself
  const say = ([name, ...subs]) => msg(name, ...subs.map((s) => (s && typeof s === "object" ? msg(s.key) : s)));
  const element = (tag, text, more = {}) => {
    const out = document.createElement(tag);
    if (text !== undefined) out.textContent = text;
    for (const [name, value] of Object.entries(more)) out.setAttribute(name, value);
    return out;
  };

  // ---- rows of buttons: one tab stop, the arrow keys move in it ----
  const shownButtons = (row) => [...row.querySelectorAll("button")].filter((b) => !b.disabled && !b.hidden);
  function rove(row, current) {
    const list = shownButtons(row);
    const stop = list.includes(current) ? current : list.find((b) => b.tabIndex === 0) ?? list[0];
    for (const b of row.querySelectorAll("button")) b.tabIndex = b === stop ? 0 : -1;
  }
  const roveAll = () => {
    for (const row of document.querySelectorAll("[role=toolbar]")) rove(row);
  };
  function arrows(holder, list, event, keys) {
    const at = list.indexOf(event.target);
    const to = { [keys[0]]: at - 1, [keys[1]]: at + 1, Home: 0, End: list.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    const next = list[(to + list.length) % list.length];
    for (const b of holder.querySelectorAll("button")) b.tabIndex = b === next ? 0 : -1;
    next.focus();
  }
  for (const row of document.querySelectorAll("[role=toolbar]")) {
    row.addEventListener("keydown", (event) => arrows(row, shownButtons(row), event, ["ArrowLeft", "ArrowRight"]));
    row.addEventListener("focusin", (event) => rove(row, event.target));
  }
  $("reports").addEventListener("keydown", (event) => {
    arrows($("reports"), [...$("reports").querySelectorAll("button")], event, ["ArrowUp", "ArrowDown"]);
  });

  // ---- the editor and the status line ----
  const editor = createEditor({ textarea: $("source"), gutter: $("gutter"), mirror: $("mirror"), band: $("band") });
  editor.setFontSize(prefs.fontSize);
  $("wrap").checked = prefs.wrap;
  editor.setWrap(prefs.wrap);
  let flow = null, checking = null;
  editor.onCaret(({ line, column }) => {
    $("position").textContent = msg("sourceWinPosition", number(line), number(column));
  });
  editor.onUpdate((text) => {
    const data = flow?.data();
    const made = counts(text, data?.folds);
    $("counts").textContent = msg("sourceWinCounts", number(made.characters), number(made.lines), number(made.pictures));
    window.clearTimeout(checking);
    if (!flow?.live() || flow.busy()) return;
    if (text === data.baseline) report({ problems: [], removed: [], lint: [] });
    else if (text.length > AUTO_CHECK) $("summary").textContent = msg("sourceWinNotChecked");
    else checking = window.setTimeout(() => flow.busy() || flow.check(), CHECK_MS);
  });

  const keep = () => browser.storage.local.set({ sourceView: { ...prefs } });
  $("wrap").addEventListener("change", () => {
    prefs.wrap = $("wrap").checked;
    editor.setWrap(prefs.wrap);
    keep();
  });
  for (const [id, by] of [["smaller", -1], ["larger", 1]]) {
    $(id).addEventListener("click", () => {
      prefs.fontSize = fontStep(prefs.fontSize, by);
      editor.setFontSize(prefs.fontSize);
      keep();
    });
  }
  let resizing = null;
  window.addEventListener("resize", () => {
    window.clearTimeout(resizing);
    resizing = window.setTimeout(() => editor.layout(), 200);
  });

  // ---- reports ----
  function goToOffset(offset, select = 0) {
    const at = positionAt(lineStarts(editor.getText()), offset);
    editor.goTo(at.line, at.column, select);
  }
  // The place of an entry of `removed` or `lint`. In a long text the search is announced first.
  function placeOf(entry, done) {
    const text = editor.getText();
    const search = () => {
      const offset = locate(window, text, entry);
      done(offset === null ? null : positionAt(lineStarts(text), offset));
    };
    if (text.length <= BIG) {
      search();
      return;
    }
    ui.working(true);
    window.setTimeout(() => {
      try {
        search();
      } finally {
        ui.working(false);
      }
    }, 30);
  }
  const goToEntry = (entry) => placeOf(entry, (at) => at && editor.goTo(at.line, at.column));
  function removedRow(r) {
    const { what, where, why } = removedTexts(r);
    return msg("sourceWinRemovedRow", say(what), say(where), say(why));
  }
  function lintRow(finding) {
    const { severity, rule, where } = lintText(finding);
    return severity ? msg(severity, say(rule), where ? msg("sourceWinLintWhere", say(where)) : "") : say(rule);
  }
  function report({ problems, removed, lint }) {
    const rows = [];
    for (const p of problems) {
      const text = say(problemText(p.message));
      rows.push(p.line > 0
        ? { text: msg("sourceWinProblemAt", p.line, p.column, text), go: () => editor.goTo(p.line, p.column) }
        : { text });
    }
    for (const r of removed) {
      rows.push({
        text: removedRow(r),
        go: r.where ? () => goToEntry(r) : null,
      });
    }
    for (const finding of lint) {
      const { line, column, done } = finding;
      const go = line && !done ? () => editor.goTo(line, column) : lintText(finding).where ? () => goToEntry(finding) : null;
      rows.push({ text: lintRow(finding), go });
    }
    $("reports").replaceChildren(...rows.slice(0, MAX_ROWS).map(({ text, go }) => {
      const item = element("li");
      if (!go) item.append(element("span", text));
      else {
        const button = element("button", text, { type: "button" });
        button.addEventListener("click", go);
        item.append(button);
      }
      return item;
    }));
    const stops = [...$("reports").querySelectorAll("button")];
    stops.forEach((b, i) => { b.tabIndex = i ? -1 : 0; });
    $("summary").textContent = rows.length
      ? msg("sourceWinReportCounts", number(problems.length), number(removed.length), number(lint.length))
      : msg("sourceWinNoReports");
  }

  // ---- questions, inside the page ----
  let answer = null; // ends the open question
  function ask(question) {
    const before = document.activeElement;
    const texts = [], items = [];
    let title, choices;
    if (question.kind === "discard") {
      title = "sourceWinAskDiscardTitle";
      if (question.edited) texts.push(msg("sourceWinAskDiscard"));
      if (question.kept) texts.push(msg("sourceWinAskDiscardKept"));
      choices = [["discard", "sourceWinDiscard"], ["keep", "sourceWinKeep"]];
    } else if (question.kind === "stale") {
      title = "sourceWinStaleTitle";
      texts.push(msg(question.other ? "sourceWinStaleOther" : question.same ? "sourceWinStaleSame" : "sourceWinStaleDiffers"));
      choices = [...(question.same ? [["apply", "sourceWinStaleApply"]] : []), ["read", "sourceWinStaleRead"],
        ["cancel", "sourceWinCancel"]];
    } else {
      title = "sourceWinAskTitle";
      if (question.fence.length) {
        const names = [...new Set(question.fence)].map((kind) => msg(partName({ kind })));
        texts.push(msg("sourceWinAskFence", names.join(", ")), msg("sourceWinAskAnew"));
      }
      if (question.steps > 1) texts.push(msg("sourceWinAskSteps", number(question.steps)));
      if (question.removed.length) texts.push(msg("sourceWinAskRemoved"));
      if (question.lint.length) texts.push(msg("sourceWinAskLint"));
      for (const r of question.removed.slice(0, MAX_ROWS)) items.push({ text: removedRow(r), entry: r });
      for (const finding of question.lint.slice(0, MAX_ROWS)) items.push({ text: lintRow(finding), entry: lintText(finding).where && finding });
      choices = [["apply", "sourceWinApply"], ["back", "sourceWinBack"]];
    }
    $("ask-title").textContent = msg(title);
    $("ask-text").textContent = texts.join(" ");
    return new Promise((resolve) => {
      answer = (choice) => {
        answer = null;
        $("ask").hidden = true;
        $("main").inert = false;
        $("ask-list").replaceChildren();
        $("ask-buttons").replaceChildren();
        if (before && before.isConnected) before.focus();
        resolve(choice);
      };
      $("ask-list").replaceChildren(...items.map(({ text, entry }) => {
        const item = element("li");
        item.append(element("span", text));
        if (entry?.where) {
          const go = element("button", msg("sourceWinGoTo"), { "type": "button", "aria-label": `${msg("sourceWinGoTo")}: ${text}` });
          go.addEventListener("click", () => placeOf(entry, (at) => answer?.(at ? { goto: at } : "back")));
          item.append(go);
        }
        return item;
      }));
      // one tab stop, the arrow keys move in it
      [...$("ask-list").querySelectorAll("button")].forEach((b, i) => { b.tabIndex = i ? -1 : 0; });
      $("ask-buttons").replaceChildren(...choices.map(([id, name]) => {
        const button = element("button", msg(name), { "type": "button", "data-choice": id });
        button.addEventListener("click", () => answer(id));
        return button;
      }));
      $("ask").hidden = false;
      $("main").inert = true;
      rove($("ask-buttons"));
      // the keyboard starts on the choice that loses nothing, which is the last one
      const safe = $("ask-buttons").lastElementChild;
      rove($("ask-buttons"), safe);
      safe.focus();
    });
  }
  // the keyboard stays in the question
  $("ask").addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      ui.endQuestion();
    } else if (event.key === "Tab") {
      event.preventDefault();
      const stops = [...$("ask").querySelectorAll("button")].filter((b) => b.tabIndex !== -1);
      const at = stops.indexOf(document.activeElement);
      stops[(at + (event.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
    } else if ($("ask-list").contains(event.target)) {
      arrows($("ask-list"), [...$("ask-list").querySelectorAll("button")], event, ["ArrowUp", "ArrowDown"]);
    }
  });

  // ---- the flow ----
  let closing = false;
  const ui = {
    say(list) {
      $("notice").textContent = list.map(say).join(" ");
    },
    report,
    parts(list, scope) {
      const own = list.findIndex((p) => p.edited);
      const isOwn = (part) => part.kind === "own" && !part.holds;
      const rows = (some) => some.map((part) => {
        const text = isOwn(part) ? msg("sourceWinPartOther", part.excerpt ?? "")
          : msg("sourceWinPart", msg(partName(part)), part.excerpt ?? "");
        return element("li", text, { title: text });
      });
      const shown = (some) => (scope === "own" ? some.filter((part) => !(isOwn(part) && part.empty)) : []);
      const before = shown(list.slice(0, Math.max(0, own))), after = shown(list.slice(own + 1));
      $("parts-before").replaceChildren(...rows(before));
      $("parts-after").replaceChildren(...rows(after));
      $("parts-before").hidden = !before.length;
      $("parts-after").hidden = !after.length;
    },
    scope(value) {
      $("scope").value = value;
      $("warning").hidden = value !== "whole";
    },
    working(on) {
      $("working").hidden = !on;
      document.body.setAttribute("aria-busy", String(on));
    },
    // gone: there is no compose window any more
    ready(on, gone = false) {
      for (const id of ["apply", "ok", "check"]) $(id).disabled = !on;
      for (const id of ["read", "scope"]) $(id).disabled = gone;
      if (gone) window.clearTimeout(checking);
      roveAll();
    },
    keep(text) {
      $("kept").hidden = !text;
      $("kept-text").value = text;
    },
    // the choice that loses nothing is the last one
    endQuestion() {
      answer?.($("ask-buttons").lastElementChild.dataset.choice);
    },
  };
  const close = () => {
    closing = true;
    window.close();
  };
  flow = createFlow({ CS, window, editor, ui, ask, close, send: (message) => browser.tabs.sendMessage(tabId, message) });

  $("scope").addEventListener("change", () => flow.setScope($("scope").value));
  $("read").addEventListener("click", () => flow.readAgain());
  $("check").addEventListener("click", () => flow.checkNow());
  $("apply").addEventListener("click", () => flow.apply());
  $("ok").addEventListener("click", () => flow.ok());
  $("cancel").addEventListener("click", () => flow.cancel());
  $("kept-drop").addEventListener("click", () => {
    flow.dropKept();
    editor.focus();
  });
  window.addEventListener("beforeunload", (event) => {
    if (!closing && flow.dirty()) event.preventDefault();
  });

  // ---- find, replace, go to line: all inside the page ----
  const query = () => $("query").value;
  const matchCase = () => $("match-case").checked;
  function openFind(replacing) {
    $("line-bar").hidden = true;
    $("find-bar").hidden = false;
    for (const e of $("find-bar").querySelectorAll(".replacing")) e.hidden = !replacing;
    const { start: from, end } = editor.getSelection();
    const picked = editor.getText().slice(from, end);
    if (picked && !picked.includes("\n")) $("query").value = picked;
    roveAll();
    $("query").focus();
    $("query").select();
  }
  function openLine() {
    $("find-bar").hidden = true;
    $("line-bar").hidden = false;
    $("line-note").textContent = "";
    $("line").value = String(editor.position().line);
    $("line").focus();
    $("line").select();
  }
  function closeBar(id) {
    $(id).hidden = true;
    editor.focus();
  }
  // The keyboard stays where it is, so that Enter finds the next one.
  function findNext(backwards) {
    const { start: from, end } = editor.getSelection();
    const found = find(editor.getText(), query(), { matchCase: matchCase(), from: backwards ? from : end, backwards });
    $("found").textContent = found ? (found.wrapped ? msg("sourceWinWrapped") : "") : msg("sourceWinNotFound");
    if (!found) return false;
    const holder = document.activeElement;
    goToOffset(found.start, found.end - found.start);
    if (holder !== $("source")) holder.focus();
    return true;
  }
  function replaceOne() {
    if ($("source").readOnly) return;
    const { start: from, end } = editor.getSelection();
    if (isMatch(editor.getText().slice(from, end), query(), matchCase())) {
      editor.replaceRange(from, end, $("replacement").value);
      editor.setSelection(from + $("replacement").value.length);
    }
    findNext(false);
  }
  function replaceEvery() {
    if ($("source").readOnly) return;
    const made = replaceAll(editor.getText(), query(), $("replacement").value, matchCase());
    if (made) editor.replaceRange(made.from, made.to, made.insert);
    editor.flush();
    $("found").textContent = made ? msg("sourceWinReplaced", number(made.count)) : msg("sourceWinNotFound");
  }
  function goLine() {
    const line = Number($("line").value.trim());
    const last = lineStarts(editor.getText()).length;
    if (!Number.isInteger(line) || line < 1 || line > last) {
      $("line-note").textContent = msg("sourceWinLineRange", number(last));
      $("line").select();
      return;
    }
    $("line-bar").hidden = true;
    editor.goTo(line, 1);
  }
  $("open-find").addEventListener("click", () => openFind(false));
  $("open-replace").addEventListener("click", () => openFind(true));
  $("open-line").addEventListener("click", openLine);
  $("next").addEventListener("click", () => findNext(false));
  $("previous").addEventListener("click", () => findNext(true));
  $("replace").addEventListener("click", replaceOne);
  $("replace-all").addEventListener("click", replaceEvery);
  $("close-find").addEventListener("click", () => closeBar("find-bar"));
  $("go").addEventListener("click", goLine);
  $("close-line").addEventListener("click", () => closeBar("line-bar"));

  // ---- keys of the window ----
  const next = (event) => findNext(event.shiftKey);
  const ENTER = { "query": next, "match-case": next, "replacement": replaceOne, "line": goLine, "wrap": () => $("wrap").click() };
  document.addEventListener("keydown", (event) => {
    if (!$("ask").hidden) return;
    const id = event.target.id;
    const ctrl = event.ctrlKey && !event.altKey && !event.shiftKey;
    const key = event.key?.toLowerCase() ?? "";
    // by the key's place as well: on a Greek keyboard Ctrl+F gives another letter
    const letter = (l) => ctrl && (key === l || (!/^[a-z]$/.test(key) && event.code === `Key${l.toUpperCase()}`));
    if (letter("f")) openFind(false);
    else if (letter("h")) openFind(true);
    else if (letter("g")) openLine();
    else if (event.key === "F3" && !event.ctrlKey && !event.altKey) {
      if (query()) findNext(event.shiftKey);
      else openFind(false);
    }
    else if (event.key === "Enter" && !ctrl && !event.altKey && !event.isComposing) {
      if (ENTER[id]) ENTER[id](event);
      else if (["TEXTAREA", "BUTTON", "SELECT"].includes(event.target.tagName)) return;
      else flow.ok();
    } else if (event.key === "Escape") {
      if (!$("find-bar").hidden) closeBar("find-bar");
      else if (!$("line-bar").hidden) closeBar("line-bar");
      else if (id === "source" && editor.release()) $("hint").textContent = msg("sourceWinTabFree");
      else flow.cancel();
    } else return;
    event.preventDefault();
  });
  $("source").addEventListener("blur", () => { $("hint").textContent = msg("sourceWinTabHint"); });

  // ---- the window ----
  // the background page asks whether the window of a compose tab is there already, and whether it holds
  // edits that were not applied
  browser.runtime.onMessage.addListener((message) => (message?.cs === "source?" && message.tabId === tabId
    ? browser.windows.getCurrent().then((w) => ({ windowId: w.id, dirty: flow.dirty() })) : undefined));
  // the background page held the message back because of the edits here
  browser.runtime.onMessage.addListener((message) => {
    if (message?.cs === "source.held" && message.tabId === tabId) ui.say([["sourceWinHeld"]]);
  });
  // closed, or the message was sent
  browser.tabs.onRemoved.addListener((id) => {
    if (id === tabId) flow.composeGone();
  });
  let bounds = validBounds(stored.sourceBounds);
  const saving = window.setInterval(async () => {
    const own = await browser.windows.getCurrent().catch(() => null);
    if (!own) return;
    const sourceBounds = keptBounds(own, bounds, window.screen);
    if (JSON.stringify(sourceBounds) === JSON.stringify(bounds)) return;
    bounds = sourceBounds;
    await browser.storage.local.set({ sourceBounds });
  }, 1000);

  // Which message this is about. Only the answer to the last question counts.
  let served = 0;
  async function serve() {
    const own = served += 1;
    const details = await browser.compose.getComposeDetails(tabId).catch(() => null);
    if (own !== served) return;
    document.title = [details?.subject, msg("sourceWinTitle")].filter(Boolean).join(" - ");
    $("serves").textContent = details ? msg("libraryWinServes", details.subject || msg("libraryWinNoSubject")) : msg("libraryWinNoMessage");
  }
  window.addEventListener("focus", serve);
  await serve();
  ui.ready(false);
  await flow.start();
  editor.focus();
  return { flow, editor, stop: () => window.clearInterval(saving) };
}

pageLoaded();
export const ready = start();
