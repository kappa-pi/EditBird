/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The "Styles" page of the panel: the gallery of styles with the menu of an entry, a new style from
// the selection, and borders and shading of paragraphs. The compose window answers {cs: "styles"}
// with what is shown; the page holds no definition of its own.
//   stylesTab({h, button, word, run, row, field, msg})  the elements of the page
//   showStyles(tab, send)                               brings it up to date with the compose tab

import { parseColor, parseNumber } from "../shared/view.js";

const BOX_SIDES = ["top", "right", "bottom", "left"];
const SIDE_NAMES = { top: "side_top", right: "side_right", bottom: "side_bottom", left: "side_left" };
const LINE_NAMES = { solid: "line_solid", dashed: "line_dashed", dotted: "line_dotted", double: "line_double" };
// The built-in styles carry the name of the mail language; a custom style the one it was given.
const STYLE_NAMES = {
  "normal": "style_normal", "no-spacing": "style_no_spacing", "title": "style_title", "subtitle": "style_subtitle",
  "heading1": "style_heading1", "heading2": "style_heading2", "heading3": "style_heading3", "quote": "style_quote",
  "intense-quote": "style_intense_quote", "code": "style_code", "emphasis": "style_emphasis", "strong": "style_strong",
};
const WIDTHS = [0.25, 0.5, 0.75, 1, 1.5, 2.25, 3, 4.5, 6];

let kit = null;
let shownList = "", shownBox = null;
let normalChanged = false; // the writer has changed Normal
let entries = [];
// the entry the menu and the name field act on
let chosen = null, renaming = null;

const $ = (id) => document.getElementById(id);
const titleOf = (style) => (style.custom ? style.name : kit.msg(STYLE_NAMES[style.id]));
const styleOf = (id) => entries.find((style) => style.id === id);

function openMenu(id) {
  chosen = id;
  const style = styleOf(id), menu = $("style-menu");
  $("style-menu-name").textContent = style ? titleOf(style) : "";
  $("style-rename").disabled = !style?.custom;
  $("style-delete").disabled = !style?.custom;
  $("style-follow").hidden = id !== "normal";
  $("style-follow").disabled = id !== "normal" || !normalChanged;
  menu.hidden = !style;
  if (style) $("style-menu-apply").focus();
}
function closeMenu(back) {
  $("style-menu").hidden = true;
  if (back) document.querySelector(`#gallery [data-style="${chosen}"]`)?.focus();
}
const act = (command, args) => () => {
  closeMenu(false);
  kit.run(command, { id: chosen, ...args });
};

function startRename() {
  const style = styleOf(chosen);
  if (!style?.custom) return;
  closeMenu(false);
  renaming = style.id;
  const input = $("style-name");
  input.value = style.name;
  input.focus();
  input.select();
}
function takeName() {
  const input = $("style-name"), name = input.value.trim();
  if (!name) return;
  if (renaming) kit.run("style.rename", { id: renaming, name });
  else kit.run("style.newFromSelection", { name });
  renaming = null;
  input.value = "";
}

function gallery() {
  const element = kit.h("div", { "id": "gallery", "role": "toolbar", "data-i18n-label": "groupStyles" });
  element.addEventListener("keydown", (event) => {
    const list = [...element.querySelectorAll("button:not(:disabled)")], at = list.indexOf(event.target);
    if (at < 0) return;
    if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      event.preventDefault();
      openMenu(event.target.dataset.style);
      return;
    }
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + 2, ArrowUp: at - 2, Home: 0, End: list.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    list[(to + list.length) % list.length].focus();
  });
  element.addEventListener("focusin", (event) => {
    chosen = event.target.dataset.style;
    for (const b of element.querySelectorAll("button")) b.tabIndex = b === event.target ? 0 : -1;
  });
  return element;
}

function entry(style, index) {
  const button = kit.h("button", { "type": "button", "class": "style-entry", "data-style": style.id, "aria-pressed": "false" }, titleOf(style));
  const { fontSize, ...look } = style.css;
  Object.assign(button.style, look);
  button.style.fontSize = `${Math.min(parseFloat(fontSize), 16)}pt`;
  button.title = titleOf(style);
  button.tabIndex = index ? -1 : 0;
  button.addEventListener("click", () => {
    closeMenu(false);
    chosen = style.id;
    kit.run("style.apply", { id: style.id });
  });
  button.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    openMenu(style.id);
  });
  return button;
}

function menu() {
  const item = (id, name, onclick) => kit.button(id, name, kit.word(name), onclick, { role: "menuitem" });
  const element = kit.h("div", { "id": "style-menu", "role": "menu", "class": "row", "hidden": "", "data-i18n-label": "styleOptions" },
    kit.h("span", { id: "style-menu-name", class: "caption" }),
    item("style-menu-apply", "styleApply", act("style.apply")),
    item("style-match", "styleMatch", act("style.change", { match: true })),
    item("style-again", "styleAgain", act("style.change")),
    item("style-rename", "styleRename", startRename),
    item("style-delete", "styleDelete", act("style.delete")),
    item("style-follow", "styleFollowMail", act("style.followMail")));
  element.addEventListener("keydown", (event) => {
    const list = [...element.querySelectorAll("button:not(:disabled)")], at = list.indexOf(event.target);
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    list[(to + list.length) % list.length].focus();
  });
  return element;
}

// ---- borders and shading ----
function boxSpec() {
  const color = parseColor($("box-color").value) ?? "#000000";
  const line = { widthPt: Number($("box-width").value), style: $("box-line").value, color };
  const borders = Object.fromEntries(BOX_SIDES.map((side) => [side, $(`box-${side}`).checked ? line : null]));
  const fill = $("box-fill").value.trim(), padding = parseNumber($("box-padding").value);
  return {
    borders,
    fill: fill ? parseColor(fill) ?? fill : null,
    ...(Number.isFinite(padding) ? { paddingPt: padding } : null),
  };
}
function boxGroup() {
  const { h, word, button, run, row } = kit;
  const check = (side) => h("label", { class: "pair" }, h("input", { id: `box-${side}`, type: "checkbox", checked: "" }),
    word(SIDE_NAMES[side]));
  const pick = (id, name, options) => h("label", { class: "pair" }, word(name), h("select", { id }, ...options));
  const text = (id, name, cls, value) => h("label", { class: "pair" }, word(name),
    h("input", { id, "type": "text", "class": cls, value, "autocomplete": "off", "spellcheck": "false" }));
  return h("fieldset", { id: "box" }, h("legend", { "data-i18n": "groupBox" }),
    h("div", { class: "row" }, ...BOX_SIDES.map(check)),
    h("div", { class: "row" },
      pick("box-line", "boxLine", Object.entries(LINE_NAMES).map(([v, name]) => h("option", { "value": v, "data-i18n": name }))),
      pick("box-width", "boxWidth", WIDTHS.map((v) => h("option", { value: String(v), selected: v === 0.75 ? "" : null }, `${v} pt`))),
      text("box-color", "boxColor", "hex", "#000000")),
    h("div", { class: "row" },
      text("box-fill", "boxFill", "hex", ""),
      text("box-padding", "boxPadding", "number", "4")),
    row("groupBox",
      button("box-apply", "boxApply", word("boxApply"), () => run("box.apply", boxSpec())),
      button("box-clear", "boxRemove", word("boxRemove"), () => run("box.clear"))));
}
function showBox(spec) {
  const key = JSON.stringify(spec);
  if (key === shownBox) return;
  shownBox = key;
  if (!spec) return;
  const line = BOX_SIDES.map((side) => spec.borders?.[side]).find(Boolean);
  for (const side of BOX_SIDES) $(`box-${side}`).checked = !!spec.borders?.[side];
  if (line) {
    $("box-line").value = line.style;
    $("box-width").value = String(line.widthPt);
    $("box-color").value = line.color;
  }
  $("box-fill").value = spec.fill ?? "";
}

export function stylesTab(parts) {
  kit = parts;
  const { h, button, word, run, row } = kit;
  const name = h("input", { "id": "style-name", "type": "text", "data-i18n-label": "styleName", "data-i18n-title": "styleName", "autocomplete": "off", "spellcheck": "false" });
  name.addEventListener("keydown", (event) => {
    if (event.key === "Enter") takeName();
    if (event.key !== "Escape" || !name.value) return;
    event.preventDefault();
    name.value = "";
    renaming = null;
  });
  return [
    gallery(),
    menu(),
    row("groupStyles",
      button("style-options", "styleOptions", word("styleOptions"), () => openMenu(chosen ?? "normal")),
      button("style-clear", "styleClear", word("styleClear"), () => run("style.clear"))),
    h("div", { class: "row" }, name,
      button("style-new", "styleNew", word("styleNew"), () => {
        renaming = null;
        if (name.value.trim()) takeName();
        else name.focus();
      })),
    boxGroup(),
  ];
}

// localize: gives new elements their texts.
export async function showStyles(tab, send, localize) {
  const element = $("gallery");
  if (!element || element.closest("[role=tabpanel]").hidden) return;
  const state = tab ? await send(tab, { cs: "styles" }).catch(() => null) : null;
  if (!state) return;
  normalChanged = state.ownNormal === true;
  const list = JSON.stringify(state.list);
  if (list !== shownList) {
    shownList = list;
    entries = state.list;
    const focused = element.contains(document.activeElement) ? document.activeElement.dataset.style : null;
    element.replaceChildren(...entries.map(entry));
    localize();
    if (focused) element.querySelector(`[data-style="${focused}"]`)?.focus();
  }
  for (const button of element.querySelectorAll("button")) {
    const id = button.dataset.style;
    button.setAttribute("aria-pressed", String(id === state.current || id === state.char));
    button.disabled = state.plainText === true;
  }
  showBox(state.box);
}
