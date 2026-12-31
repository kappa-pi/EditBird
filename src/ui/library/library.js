/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The Quick Parts window (library.html?window=N, one for each compose window): connects its controls
// to model.js, preview.js and the compose tab (link.js). It never changes a message itself. Contract and storage are in
// docs/library-window.md.

import { localize, msg, useLanguage } from "../shared/i18n.js";
import { pageLoaded } from "../shared/open-once.js";
import { validSettings } from "../shared/settings.js";
import { answerError, composeLink } from "./link.js";
import * as model from "./model.js";
import { showPreview } from "./preview.js";

const { KEYS } = model;
const SLOW_MS = 300;
const TYPING_MS = 150;

const state = {
  store: { version: 1, blocks: [] }, used: {}, values: {},
  selected: null, category: null, query: "", sort: "name", newer: false,
};
let link = null;
let locale; // of dates and times; undefined is the reader's
let language;

const $ = (id) => document.getElementById(id);
function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value !== undefined && value !== null) element.setAttribute(name, value);
  }
  element.append(...children.filter((c) => c !== null && c !== undefined));
  return element;
}

// ---- what is said ----

// parts: names of texts, or [name, ...substitutions].
function say(...parts) {
  $("notice").textContent = parts.filter(Boolean)
    .map((part) => (Array.isArray(part) ? msg(...part) : msg(part))).join(" ");
}

const pause = () => new Promise((done) => setTimeout(done, 0));

// One action at a time: a key that repeats does not insert twice.
let acting = false;
async function act(action) {
  if (acting) return;
  acting = true;
  try {
    await action();
  } catch (e) {
    console.error(e);
    say("libraryWinMsgFailed");
  } finally {
    acting = false;
    $("working").hidden = true;
  }
}
// Shows the working state while an answer of the message is slow to come.
async function waitFor(answer) {
  const slow = setTimeout(() => { $("working").hidden = false; }, SLOW_MS);
  try {
    return await answer;
  } finally {
    clearTimeout(slow);
    $("working").hidden = true;
  }
}
// Shows the working state and lets it be painted before long work starts.
async function working() {
  $("working").hidden = false;
  await pause();
}

// ---- the store ----

// The library can be large: only what changes or shows it reads it.
async function readStore() {
  const raw = (await messenger.storage.local.get(KEYS.store))[KEYS.store];
  return { ...model.loadStore(raw), raw };
}
async function readUse() {
  const got = await messenger.storage.local.get([KEYS.used, KEYS.values]);
  return { used: model.validUsed(got[KEYS.used]), values: model.validValues(got[KEYS.values]) };
}

async function load() {
  const { store, newer, damaged } = await readStore();
  Object.assign(state, { store, newer }, await readUse());
  if (newer) say("libraryWinErrNewerStore");
  else if (damaged) say("libraryWinDamaged");
  render();
}
async function loadUse() {
  Object.assign(state, await readUse());
  if (state.sort === "used") renderList();
}

let writing = Promise.resolve();
// Each compose window has its own window here: only one of them at a time reads and writes the store.
const alone = (run) => (window.navigator.locks ? window.navigator.locks.request(KEYS.store, run) : run());
// Makes a change on the store as it is now, another window may have written meanwhile, and
// writes it. change(store) answers { ok, store, ... } or { store, ... }. A library of a newer version
// is not changed.
function mutate(change) {
  const done = writing.then(() => alone(async () => {
    const now = await readStore();
    if (now.newer) return { ok: false, store: now.store, block: null, errors: [{ field: "", reason: "newer-store" }] };
    const answer = change(now.store);
    if (answer.ok === false) return answer;
    const values = { [KEYS.store]: answer.store };
    // What could not be read is kept aside before it is written over.
    if (now.damaged) {
      const unread = (await messenger.storage.local.get(KEYS.unread))[KEYS.unread];
      values[KEYS.unread] = [...(Array.isArray(unread) ? unread : []), now.raw].slice(-3);
    }
    await messenger.storage.local.set(values);
    state.store = answer.store;
    return answer;
  }));
  writing = done.catch(() => null);
  return done;
}

const chosen = () => state.store.blocks.find((b) => b.id === state.selected) ?? null;

// ---- the lists ----

// A listbox with the keyboard on itself and aria-activedescendant. choose(value) on a change.
function listbox(element, choose) {
  const options = () => [...element.querySelectorAll("[role=option]")];
  element.addEventListener("keydown", (event) => {
    const list = options();
    const at = list.findIndex((o) => o.getAttribute("aria-selected") === "true");
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1, PageDown: at + 10, PageUp: at - 10 }[event.key];
    if (to === undefined || event.altKey || event.ctrlKey || !list.length) return;
    event.preventDefault();
    choose(list[Math.max(0, Math.min(to, list.length - 1))].dataset.value);
  });
  element.addEventListener("click", (event) => {
    const option = event.target.closest("[role=option]");
    if (!option) return;
    element.focus();
    choose(option.dataset.value);
  });
}
function mark(element, value) {
  element.removeAttribute("aria-activedescendant");
  for (const option of element.querySelectorAll("[role=option]")) {
    const on = option.dataset.value === value;
    option.setAttribute("aria-selected", String(on));
    if (!on) continue;
    element.setAttribute("aria-activedescendant", option.id);
    option.scrollIntoView?.({ block: "nearest" });
  }
}

// The value of a category option: "all", "none" or "=name".
const categoryValue = (category) => (category === null ? "all" : category === "" ? "none" : `=${category}`);

function renderCategories() {
  const { all, none, list } = model.categories(state.store.blocks, language);
  if (state.category !== null && !state.store.blocks.some((b) => model.sameCategory(b.category, state.category))) state.category = null;
  const entries = [[null, msg("libraryWinAllBlocks"), all], ...list.map((c) => [c.name, c.name, c.count]),
    ["", msg("libraryWinNoCategory"), none]];
  $("categories").replaceChildren(...entries.map(([category, name, count], i) => h("li",
    { "role": "option", "id": `category-${i}`, "data-value": categoryValue(category) }, `${name} (${count})`)));
  const shown = entries.find(([category]) => state.category !== null && category !== null && model.sameCategory(category, state.category));
  mark($("categories"), categoryValue(shown ? shown[0] : null));
  $("category-list").replaceChildren(...list.map((c) => h("option", { value: c.name })));
}

const shownBlocks = () => model.visible(state.store.blocks,
  { category: state.category, query: state.query, sort: state.sort, used: state.used, language, window });

function renderList() {
  const blocks = shownBlocks();
  if (!blocks.some((b) => b.id === state.selected)) state.selected = blocks[0]?.id ?? null;
  $("list").replaceChildren(...blocks.map((block) => h("li",
    { "role": "option", "id": `block-${block.id}`, "data-value": block.id },
    h("span", { class: "title" },
      h("span", { class: "name" }, block.name),
      block.shortName ? h("span", { class: "short" }, block.shortName) : null,
      block.category ? h("span", { class: "category" }, block.category) : null),
    h("span", { class: "snippet" }, model.snippet(block, window)))));
  const empty = $("empty");
  empty.hidden = blocks.length > 0;
  empty.textContent = blocks.length ? "" : msg(state.newer ? "libraryWinErrNewerStore" : state.store.blocks.length ? "libraryWinNoMatch" : "libraryWinEmptyLibrary");
  select(state.selected);
}

function select(id) {
  state.selected = id;
  mark($("list"), id);
  for (const name of ["insert", "insert-close", "edit", "replace", "duplicate", "delete"]) $(name).disabled = !chosen();
  rove($("insert").parentElement);
  schedulePreview();
}

function render() {
  renderCategories();
  renderList();
}

// Names under a paper every address its content loads when the mail is read.
function drawLoads(paper, addresses) {
  const loads = $(`${paper.id}-loads`);
  loads.hidden = addresses.length === 0;
  loads.replaceChildren(...(addresses.length ? [msg("libraryWinLoads"), h("ul", {}, ...addresses.map((a) => h("li", {}, a)))] : []));
}

// Draws a block into a paper. Says why when the engine refuses it.
function draw(paper, block, values, about) {
  if (!block) {
    paper.replaceChildren();
    drawLoads(paper, []);
    if (about) about.textContent = "";
    return;
  }
  const made = showPreview(paper, block, values, { window, pictureLabel: msg("libraryWinPicture") });
  drawLoads(paper, made.remote);
  if (!made.ok) paper.textContent = msg(model.refusal(made.errors[0]));
  if (!about) return;
  const fields = model.fieldsOf(block, window).map((f) => `{{${f.name}}}`).join(", ");
  about.textContent = fields ? msg("libraryWinFields", fields) : "";
}

let previewTimer = 0;
let previewed = null;
// Not on every key of a held arrow: only the block the choice rests on is drawn.
function schedulePreview() {
  clearTimeout(previewTimer);
  const block = chosen();
  if (block === previewed) return;
  previewTimer = setTimeout(async () => {
    if ((block?.html.length ?? 0) > 100000) await working();
    previewed = block;
    draw($("preview"), block, {}, $("preview-about"));
    if (!acting) $("working").hidden = true;
  }, 30);
}

// ---- views ----

const VIEWS = ["view-main", "view-props", "view-fields", "view-import", "view-export", "ask"];
let view = "view-main";
let cancelView = null; // what Escape does in the view shown
function show(name, cancel = null) {
  view = name;
  cancelView = cancel;
  for (const id of VIEWS) $(id).hidden = id !== name;
  $("bar").hidden = name !== "view-main";
  showUndo();
  // Tab enters a row of buttons at its default again, not at the one used last.
  for (const row of $(name).querySelectorAll("[role=toolbar]")) {
    rove(row, row.querySelector("button.default:not(:disabled)") ?? row.querySelector("button:not(:disabled)"));
  }
}
function home() {
  show("view-main");
  render();
  $("list").focus();
}

// A question with buttons. The last is the harmless answer: it has the keyboard, and Escape gives it.
function ask(text, choices) {
  const before = { view, cancelView, focus: document.activeElement };
  $("working").hidden = true;
  return new Promise((done) => {
    const answer = (value) => {
      show(before.view, before.cancelView);
      before.focus?.focus();
      done(value);
    };
    $("ask-text").textContent = Array.isArray(text) ? msg(...text) : msg(text);
    const buttons = choices.map(([value, name], i) => {
      const button = h("button", { "type": "button", "id": `ask-${value}`, "class": i === choices.length - 1 ? "default" : null }, msg(name));
      button.addEventListener("click", () => answer(value));
      return button;
    });
    $("ask-buttons").replaceChildren(...buttons);
    show("ask", () => answer(choices.at(-1)[0]));
    rove($("ask-buttons"), buttons.at(-1));
    buttons.at(-1).focus();
  });
}

// A row of buttons: one tab stop, the arrow keys move in it.
function rove(row, current) {
  const buttons = [...row.querySelectorAll("button")];
  const stop = current ?? buttons.find((b) => !b.disabled && b.tabIndex === 0) ?? buttons.find((b) => !b.disabled && !b.hidden);
  for (const button of buttons) button.tabIndex = button === stop ? 0 : -1;
}
function rows() {
  for (const row of document.querySelectorAll("[role=toolbar]")) {
    row.addEventListener("keydown", (event) => {
      const list = [...row.querySelectorAll("button:not(:disabled):not([hidden])")];
      const at = list.indexOf(event.target);
      const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: list.length - 1 }[event.key];
      if (at < 0 || to === undefined) return;
      event.preventDefault();
      list[(to + list.length) % list.length].focus();
    });
    row.addEventListener("focusin", (event) => {
      if (event.target.localName === "button") rove(row, event.target);
    });
    rove(row);
  }
}

// ---- properties: a new block, and changes of one ----

const PROPERTIES = { name: "name", shortName: "short-name", category: "category", key: "key" };
const properties = () => Object.fromEntries(Object.entries(PROPERTIES).map(([name, id]) => [name, $(id).value]));
let editing = null; // { id } of a block, or { made } for a new one; initial: the fields as shown

function openProperties(block, made) {
  const values = block ?? { name: "", shortName: "", category: state.category ?? "", key: "" };
  for (const [name, id] of Object.entries(PROPERTIES)) {
    $(id).value = values[name];
    $(id).removeAttribute("aria-invalid");
  }
  editing = { id: block?.id ?? null, made, initial: JSON.stringify(properties()) };
  $("props-title").textContent = msg(block ? "libraryWinPropertiesTitle" : "libraryWinNewTitle");
  $("props-error").textContent = "";
  show("view-props", () => act(cancelProperties));
  draw($("props-preview"), block ?? { id: "new", name: "new", ...made }, {});
  $("name").focus();
  $("name").select();
}

async function cancelProperties() {
  if (JSON.stringify(properties()) !== editing.initial
      && await ask("libraryWinAskDiscard", [["discard", "libraryWinDiscard"], ["keep", "libraryWinKeepEditing"]]) === "keep") return;
  home();
}

async function saveProperties() {
  const values = properties();
  const { id, made } = editing;
  const answer = await mutate((store) => (id ? model.setProperties(store, id, values, { window })
    : model.addBlock(store, values, made)));
  if (!answer.ok) {
    $("props-error").textContent = answer.errors.map((e) => msg(model.refusal(e))).join(" ");
    for (const [name, input] of Object.entries(PROPERTIES)) {
      $(input).setAttribute("aria-invalid", String(answer.errors.some((e) => e.field === name)));
    }
    const wrong = PROPERTIES[answer.errors[0]?.field];
    $(wrong ?? "name").focus();
    return;
  }
  say(["libraryWinSaved", answer.block.name], made?.addressLost && "libraryWinWithoutAddress");
  reveal(answer.block);
  home();
}

// Makes sure the block is in the list, and chooses it.
function reveal(block) {
  if (state.category !== null && !model.sameCategory(state.category, block.category)) state.category = null;
  if (!model.matches(block, state.query, window)) {
    state.query = "";
    $("search").value = "";
  }
  state.selected = block.id;
}

// ---- save, replace, duplicate, delete ----

// What can be undone while the window is open, the last at the end: { block, made }, block as it was,
// made the content that took its place, or null when it was deleted.
const undos = [];
const MAX_UNDOS = 20;
function keepForUndo(block, made = null) {
  undos.push({ block, made });
  if (undos.length > MAX_UNDOS) undos.shift();
}
// The undo button is there in the list only: elsewhere it would throw away what was typed.
function showUndo() {
  $("undo").hidden = view !== "view-main" || undos.length === 0;
  if (undos.length) $("undo").textContent = msg(undos.at(-1).made ? "libraryWinUndoReplace" : "libraryWinUndoDelete");
}

// The selection of the message as the content of a block; null when that cannot be.
async function takeSelection() {
  say();
  const answer = await waitFor(link.selection());
  if (!answer.ok) {
    say(answerError(answer));
    return null;
  }
  await working();
  const made = model.fromSelection(answer, window);
  if (!made.ok) {
    say(model.refusal(made));
    return null;
  }
  if (made.lost || made.addressLost) say(made.lost && "libraryWinPictureLost", made.addressLost && "libraryWinWithoutAddress");
  return made;
}

async function saveSelection() {
  const made = await takeSelection();
  if (made) openProperties(null, made);
}

async function replaceContent() {
  const block = chosen();
  if (!block) return;
  const made = await takeSelection();
  if (!made) return;
  if (await ask(["libraryWinAskReplace", block.name],
    [["replace", "libraryWinReplaceContent"], ["cancel", "libraryWinCancel"]]) !== "replace") return;
  let old = null;
  const answer = await mutate((store) => {
    old = store.blocks.find((b) => b.id === block.id);
    return model.setContent(store, block.id, made);
  });
  if (answer.ok) {
    keepForUndo(old, made);
    say(["libraryWinSaved", block.name], made.lost && "libraryWinPictureLost", made.addressLost && "libraryWinWithoutAddress");
  } else say(model.refusal(answer.errors[0]));
  previewed = null;
  home();
}

async function duplicate() {
  const block = chosen();
  if (!block) return;
  const answer = await mutate((store) => model.duplicate(store, block.id, msg("libraryWinCopyName", block.name)));
  if (!answer.ok) return say(model.refusal(answer.errors[0]));
  say(["libraryWinSaved", answer.block.name]);
  reveal(answer.block);
  home();
}

async function remove() {
  const block = chosen();
  if (!block) return;
  if (await ask(["libraryWinAskDelete", block.name],
    [["delete", "libraryWinDelete"], ["cancel", "libraryWinCancel"]]) !== "delete") return;
  const shown = shownBlocks();
  const at = shown.findIndex((b) => b.id === block.id);
  const answer = await mutate((store) => globalThis.CS.blocks.remove(store, block.id));
  if (!answer.ok) return say(model.refusal(answer.errors[0]));
  keepForUndo(answer.block);
  state.selected = (shown[at + 1] ?? shown[at - 1])?.id ?? null;
  say(["libraryWinDeleted", block.name]);
  home();
}

async function undo() {
  const last = undos.at(-1);
  if (!last || view !== "view-main") return;
  const { block, made } = last;
  const answer = await mutate((store) => (made ? model.restoreContent(store, block, made) : model.restore(store, block)));
  if (!answer.ok) return say(model.refusal(answer.errors[0]));
  undos.pop();
  say(["libraryWinRestored", block.name], answer.lost && "libraryWinRestoredWithout");
  reveal(answer.block);
  previewed = null;
  home();
}

// ---- insert ----

async function readContext() {
  const context = await waitFor(link.context());
  if (context.ok) return context;
  say(answerError(context));
  return null;
}

const planOf = (block, context) => model.plan(block, context, { window, last: state.values, locale });

async function insert(close) {
  const block = chosen();
  if (!block) return;
  say();
  const context = await readContext();
  if (!context) return;
  const plan = planOf(block, context);
  if (plan.asked.length) openFields(block, context, plan);
  else await send(block, context, plan, {}, close);
}

// Fills and sends. typed: the values of the form.
async function send(block, context, plan, typed, close) {
  const made = model.insertContent(block, { ...plan.values, ...typed }, window);
  if (!made.ok) return say(model.refusal(made.errors[0]));
  if (made.unknown.length && await ask(["libraryWinAskUnknown", made.unknown.map((n) => `{{${n}}}`).join(", ")],
    [["go", "libraryWinInsertAnyway"], ["back", "libraryWinBack"]]) !== "go") return;
  const answer = await waitFor(link.insert({ html: made.html, text: made.text, token: context.token }));
  if (!answer.ok && answer.error === "changed") return changed(block, typed, close);
  if (!answer.ok) return say(answerError(answer));

  say(["libraryWinInserted", block.name], made.lost && "libraryWinPictureLost");
  const got = await readUse();
  const use = { used: { ...got.used, [block.id]: Date.now() }, values: model.remember(got.values, typed) };
  await messenger.storage.local.set({ [KEYS.used]: use.used, [KEYS.values]: use.values });
  Object.assign(state, use);
  if (close) {
    await link.focus();
    window.close();
  }
  if (view === "view-fields") home();
  else if (state.sort === "used") renderList();
}

// The message is another one than the fields were filled from.
async function changed(block, typed, close) {
  const choice = await ask("libraryWinAskChanged",
    [["go", "libraryWinInsertNew"], ["read", "libraryWinReadAgain"], ["cancel", "libraryWinCancel"]]);
  if (choice === "cancel") return;
  const context = await readContext();
  if (!context) return;
  const plan = planOf(block, context);
  // A field the message no longer fills has to be asked for.
  const open = plan.asked.some(({ name }) => !Object.hasOwn(typed, name));
  if (choice === "go" && !open) return send(block, context, plan, typed, close);
  if (plan.asked.length) return openFields(block, context, plan, typed);
  home();
  say("libraryWinReadDone");
}

// ---- the form of the fields ----

const BUILT_IN_LABELS = {
  "date": "libraryWinFieldDate", "time": "libraryWinFieldTime", "to.firstName": "libraryWinFieldToFirst",
  "to.fullName": "libraryWinFieldToFull", "to.address": "libraryWinFieldToAddress", "to.all": "libraryWinFieldToAll",
  "sender.name": "libraryWinFieldSender", "subject": "libraryWinFieldSubject",
};
let filling = null; // { block, context, plan, initial, slow, timer }

const inputs = () => [...$("field-rows").querySelectorAll("input")];
const typedValues = () => Object.fromEntries(inputs().map((input) => [input.dataset.field, input.value]));

function openFields(block, context, plan, typed = {}) {
  const rowsOf = plan.asked.map(({ name, builtIn, last }, i) => {
    const input = h("input", { "type": "text", "id": `field-${i}`, "data-field": name, "autocomplete": "off" });
    // What was typed for a field of the message before is only offered: the message may be another one.
    input.value = model.entryOf(typed, name) ?? (builtIn ? "" : last);
    const label = builtIn ? `${msg(BUILT_IN_LABELS[name])} {{${name}}}` : name;
    const offer = builtIn && last ? h("datalist", { id: `field-${i}-last` }, h("option", { value: last })) : null;
    if (offer) input.setAttribute("list", offer.id);
    input.addEventListener("input", () => previewFields(false));
    input.addEventListener("change", () => previewFields(true));
    return h("label", { class: "line" }, h("span", {}, label), input, offer);
  });
  $("field-rows").replaceChildren(...rowsOf);
  $("fields-title").textContent = msg("libraryWinFieldsTitle", block.name);
  $("fields-error").textContent = "";
  filling = { block, context, plan, slow: false, timer: 0 };
  filling.initial = JSON.stringify(typedValues());
  show("view-fields", () => act(cancelFields));
  drawFields();
  inputs()[0]?.focus();
}

function drawFields() {
  if (!filling) return;
  const start = Date.now();
  const typed = Object.entries(typedValues()).filter(([, value]) => value !== "");
  draw($("fields-preview"), filling.block, { ...filling.plan.values, ...Object.fromEntries(typed) });
  filling.slow = Date.now() - start > SLOW_MS;
}

// Follows the typing; a block that is slow to draw is drawn when a field is left.
function previewFields(left) {
  if (!filling) return;
  clearTimeout(filling.timer);
  if (filling.slow && !left) return;
  filling.timer = setTimeout(async () => {
    if (filling?.slow) await working();
    drawFields();
    if (!acting) $("working").hidden = true;
  }, TYPING_MS);
}

async function cancelFields() {
  if (JSON.stringify(typedValues()) !== filling.initial
      && await ask("libraryWinAskDiscard", [["discard", "libraryWinDiscard"], ["keep", "libraryWinKeepEditing"]]) === "keep") return;
  say();
  home();
}

async function submitFields(close) {
  const { block, context, plan } = filling;
  const typed = typedValues();
  const empty = inputs().filter((input) => input.value === "").map((input) => `{{${input.dataset.field}}}`);
  if (empty.length && await ask(["libraryWinAskEmpty", empty.join(", ")],
    [["go", "libraryWinInsertEmpty"], ["back", "libraryWinBack"]]) !== "go") return;
  say();
  await send(block, context, plan, typed, close);
}

// ---- import ----

let importing = null; // the items of the file that is shown

async function readFile(file) {
  say();
  if (model.tooLargeToRead(file.size)) return say("libraryWinFileTooLarge");
  await working();
  const text = await file.text();
  const found = model.readImport(text, (await readStore()).store, window);
  $("working").hidden = true;
  if (!found.ok) return say(model.fileRefusal(found.error), found.items.length && ["libraryWinImportRefusedCount", found.items.length]);
  if (!found.items.length) return say("libraryWinFileEmpty");
  openImport(found);
}

// Why a block of a file is left out, as a sentence.
const importRefusal = (item) => msg(item.field === "name" && item.reason === "missing" ? "libraryWinImportNameMissing" : model.refusal(item));

function itemRow(item, i) {
  const notes = [];
  if (item.notes?.some((n) => n.field === "shortName")) notes.push(msg("libraryWinNoteShort"));
  if (item.notes?.some((n) => n.field === "key")) notes.push(msg("libraryWinNoteKey"));
  if (item.lost) notes.push(msg("libraryWinPictureLost"));
  const what = item.status === "add" ? msg("libraryWinImportAdd")
    : item.status === "refused" ? msg("libraryWinImportRefused", importRefusal(item))
      : msg(item.shortName ? "libraryWinImportSameShort" : item.older ? "libraryWinImportOlderBlock" : "libraryWinImportSameBlock", item.targetName);
  const text = h("span", { "class": "what", "id": `import-what-${i}` },
    h("strong", {}, item.name || msg("libraryWinImportNoName")), ` \u2013 ${[what, ...notes].join(" ")}`);
  if (item.status !== "ask") return h("li", {}, text);
  const choice = h("select", { "id": `import-choice-${i}`, "aria-labelledby": `import-what-${i}` },
    h("option", { value: "skip" }, msg("libraryWinSkip")),
    item.older ? null : h("option", { value: "replace" }, msg("libraryWinReplace")),
    h("option", { value: "copy" }, msg("libraryWinKeepBoth")));
  choice.dataset.item = i;
  return h("li", {}, text, choice);
}

function openImport({ items, omitted }) {
  importing = { items };
  const count = (status) => items.filter((item) => item.status === status).length;
  const summary = [msg("libraryWinImportSummary", count("add"), count("ask"), count("refused"))];
  if (omitted) summary.push(msg("libraryWinImportOmitted", omitted));
  $("import-summary").textContent = summary.join(" ");
  $("import-items").replaceChildren(...items.map(itemRow));
  $("import-all").value = "";
  $("import-all-row").hidden = count("ask") === 0;
  $("import-apply").disabled = count("add") + count("ask") === 0;
  show("view-import", () => {
    say();
    home();
  });
  rove($("import-apply").parentElement);
  ($("import-items").querySelector("select") ?? ($("import-apply").disabled ? $("import-cancel") : $("import-apply"))).focus();
}

async function applyImport() {
  const { items } = importing;
  const choices = new Map([...$("import-items").querySelectorAll("select")]
    .map((select) => [items[Number(select.dataset.item)], select.value]));
  await working();
  const answer = await mutate((store) => model.applyImport(store, items, (item) => choices.get(item)));
  $("working").hidden = true;
  if (answer.ok === false) say(model.refusal(answer.errors[0]));
  else {
    const left = answer.refused.map((r) => `${r.name || msg("libraryWinImportNoName")}: ${importRefusal(r)}`).join(" ");
    say(["libraryWinImported", answer.added, answer.replaced], left && ["libraryWinImportLeft", left]);
  }
  previewed = null;
  home();
}

// ---- export ----

const exportBoxes = () => [...$("export-items").querySelectorAll("input")];
function exportState() {
  const boxes = exportBoxes();
  const on = boxes.filter((box) => box.checked).length;
  $("export-all").checked = on === boxes.length && on > 0;
  $("export-all").indeterminate = on > 0 && on < boxes.length;
  $("export-save").disabled = on === 0;
  rove($("export-save").parentElement);
}

function openExport() {
  say();
  if (!state.store.blocks.length) return say("libraryWinExportNothing");
  $("export-items").replaceChildren(...model.visible(state.store.blocks, { language, window }).map((block) => {
    const box = h("input", { "type": "checkbox", "data-id": block.id });
    box.checked = true;
    box.addEventListener("change", exportState);
    return h("li", {}, h("label", { class: "pair" }, box, h("span", {}, block.name)));
  }));
  show("view-export", home);
  exportState();
  $("export-all").focus();
}

function saveExport() {
  const ids = exportBoxes().filter((box) => box.checked).map((box) => box.dataset.id);
  if (!ids.length) return;
  const text = model.exportFile(state.store, ids);
  const address = window.URL.createObjectURL(new window.Blob([text], { type: "application/json" }));
  const anchor = h("a", { href: address, download: "quick-parts.json" });
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => window.URL.revokeObjectURL(address), 60000);
  home();
  say(["libraryWinExported", ids.length]);
}

// ---- the controls ----

const on = (id, type, listener) => $(id).addEventListener(type, listener);
const click = (id, action) => on(id, "click", () => act(action));
// Enter runs the default action of a form, from a field as from its default button.
function form(id, action) {
  on(id, "submit", (event) => {
    event.preventDefault();
    act(action);
  });
  on(id, "keydown", (event) => {
    if (event.key !== "Enter" || !["input", "select"].includes(event.target.localName) || event.isComposing) return;
    event.preventDefault();
    if (!event.repeat) $(id).requestSubmit();
  });
}

function connect() {
  rows();
  listbox($("categories"), (value) => {
    state.category = value === "all" ? null : value === "none" ? "" : value.slice(1);
    mark($("categories"), value);
    renderList();
  });
  on("categories", "keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    $("list").focus();
  });
  listbox($("list"), select);
  on("list", "keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const action = { Enter: () => insert(false), Delete: remove, F2: () => chosen() && openProperties(chosen()) }[event.key];
    if (!action) return;
    event.preventDefault();
    if (!event.repeat) act(async () => action());
  });
  on("list", "dblclick", (event) => {
    if (event.target.closest("[role=option]")) act(() => insert(false));
  });
  on("search", "input", () => {
    state.query = $("search").value;
    renderList();
  });
  on("search", "keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      $("list").focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat && !event.isComposing) act(() => insert(false));
    }
  });
  on("sort", "change", () => {
    state.sort = $("sort").value;
    renderList();
  });
  click("save-selection", saveSelection);
  click("insert", () => insert(false));
  click("insert-close", () => insert(true));
  click("edit", async () => chosen() && openProperties(chosen()));
  click("replace", replaceContent);
  click("duplicate", duplicate);
  click("delete", remove);
  click("undo", undo);
  click("export", async () => openExport());
  on("import", "click", () => $("import-file").click());
  on("import-file", "change", () => {
    const [file] = $("import-file").files;
    $("import-file").value = "";
    if (file) act(() => readFile(file));
  });

  form("view-props", saveProperties);
  on("props-cancel", "click", () => act(cancelProperties));
  form("view-fields", () => submitFields(false));
  click("fields-insert-close", () => submitFields(true));
  on("fields-cancel", "click", () => act(cancelFields));
  form("view-import", applyImport);
  on("import-cancel", "click", () => cancelView?.());
  on("import-all", "change", () => {
    const value = $("import-all").value;
    if (!value) return;
    for (const select of $("import-items").querySelectorAll("select")) {
      // An older block cannot replace: it stays left out.
      select.value = [...select.options].some((option) => option.value === value) ? value : "skip";
    }
  });
  form("view-export", async () => saveExport());
  on("export-cancel", "click", home);
  on("export-all", "change", () => {
    for (const box of exportBoxes()) box.checked = $("export-all").checked;
    exportState();
  });

  // A link of a preview goes nowhere.
  document.addEventListener("click", (event) => {
    if (event.target.closest(".paper a")) event.preventDefault();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    if (cancelView) cancelView();
    else if (state.query) {
      state.query = "";
      $("search").value = "";
      renderList();
    } else window.close();
  });
}

let served = 0;
// Names the message that is served. Only the answer to the last question counts.
async function serve() {
  served += 1;
  const own = served;
  const subject = await link.subject().catch(() => null);
  if (own !== served) return;
  $("serves").textContent = subject === null ? msg("libraryWinNoMessage")
    : msg("libraryWinServes", subject || msg("libraryWinNoSubject"));
}

// Chooses a block asked for from the message, when there is one of this id.
function showBlock(id) {
  const block = state.store.blocks.find((b) => b.id === id);
  if (!block) return;
  reveal(block);
  render();
}

async function start() {
  const settings = validSettings((await messenger.storage.local.get("settings")).settings);
  await useLanguage(settings.language);
  localize();
  language = settings.language === "auto" ? messenger.i18n.getUILanguage() : settings.language;
  locale = settings.language === "auto" ? undefined : settings.language;
  document.title = msg("libraryWinTitle");
  connect();
  const asked = new URLSearchParams(window.location.search);
  const compose = Number(asked.get("window"));
  link = await composeLink(messenger, compose, () => window.close());
  window.addEventListener("focus", serve); // the subject may be another one by now
  messenger.storage.onChanged?.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[KEYS.store]) writing.then(load);
    else if (changes[KEYS.used] || changes[KEYS.values]) writing.then(loadUse);
  });
  // The background page asks whether the window of a compose window is there already.
  const own = await messenger.windows.getCurrent?.().catch(() => null);
  const mine = (message, name) => message?.cs === name && message.compose === compose;
  messenger.runtime.onMessage?.addListener((message) => (mine(message, "library?") && own ? Promise.resolve({ windowId: own.id }) : undefined));
  // "Save selection to Quick Parts" of the message's menu, and a block that F3 could not fill by
  // itself, for a window that is open already. An open form stays as it is.
  messenger.runtime.onMessage?.addListener((message) => {
    if (mine(message, "library.save")) {
      if (!cancelView) act(saveSelection);
    } else if (mine(message, "library.show")) {
      if (!cancelView) showBlock(message.block);
    } else return undefined;
    return Promise.resolve(true);
  });
  await serve();
  await load();
  if (asked.has("block")) showBlock(asked.get("block"));
  $("list").focus();
  // the same for a window that was opened for it
  if (asked.has("save")) await act(saveSelection);
}

pageLoaded();
export const ready = start();
