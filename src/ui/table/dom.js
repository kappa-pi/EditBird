/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Small builders of the controls of the table window, with the keyboard rules of the panel:
// one Tab stop for a row of buttons with arrow keys inside; a field is taken on Enter or when
// it is left; a list browses with arrow keys and takes on Enter.

import { MOST_TYPED } from "./values.js";

export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith("on")) element.addEventListener(name.slice(2), value);
    else if (value !== undefined && value !== null) element.setAttribute(name, value);
  }
  element.append(...children.filter((c) => c !== null && c !== undefined));
  return element;
}

// The letter of a key for a shortcut: the one it writes, and with another alphabet (Greek) the
// one that stands there on the keyboard.
export const letterOf = (event) => (/^[a-z]$/i.test(event.key) ? event.key.toLowerCase()
  : /^Key([A-Z])$/.exec(event.code ?? "")?.[1].toLowerCase() ?? "");

const buttonsOf = (element) => Array.from(element.querySelectorAll("button"));
const usable = (b) => !b.disabled && !b.hidden;

function rove(element, current) {
  for (const b of buttonsOf(element)) b.tabIndex = b === current ? 0 : -1;
}

// keys: which arrows move inside the row.
export function row(label, children, { keys = ["ArrowRight", "ArrowLeft"], cls = "row" } = {}) {
  const element = h("div", { "role": "toolbar", "class": cls, "data-i18n-label": label }, ...children);
  element.addEventListener("keydown", (event) => {
    const list = buttonsOf(element).filter(usable);
    const at = list.indexOf(event.target);
    const to = { [keys[0]]: at + 1, [keys[1]]: at - 1, Home: 0, End: list.length - 1 }[event.key];
    if (at < 0 || to === undefined || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    list[(to + list.length) % list.length].focus();
  });
  element.addEventListener("focusin", (event) => {
    if (event.target.localName === "button") rove(element, event.target);
  });
  rove(element, buttonsOf(element)[0]);
  return element;
}

// After buttons were disabled, enabled or hidden: every row keeps a Tab stop on one in use.
export function settle(root) {
  for (const element of root.querySelectorAll('[role="toolbar"], [role="tablist"]')) {
    const list = buttonsOf(element);
    const current = list.find((b) => b.tabIndex === 0);
    if (!current || !usable(current)) rove(element, list.find(usable) ?? list[0]);
  }
}

// The Tab stop of a row goes to the first of these buttons that is in use.
export function stopOn(element, ...preferred) {
  const found = preferred.find(usable);
  if (found) rove(element, found);
}

export const button = (key, onclick, props = {}) => h("button",
  { "type": "button", "data-i18n": key, onclick, ...props });

// A field: take(text) on Enter or when it is left after typing; Escape puts back what was shown.
export function field(id, label, take, props = {}) {
  const input = h("input", { id, "type": "text", "data-i18n-title": label, "autocomplete": "off",
    "spellcheck": "false", "maxlength": String(MOST_TYPED), ...props });
  const commit = () => {
    if (!input.dataset.typed) return;
    delete input.dataset.typed;
    take(input.value);
  };
  input.addEventListener("input", () => { input.dataset.typed = "1"; });
  input.addEventListener("change", commit);
  input.addEventListener("keydown", (event) => {
    // Enter on a field with nothing typed is left to the window: it runs the default action.
    if (event.key === "Enter" && input.dataset.typed) {
      event.preventDefault();
      event.stopPropagation();
      commit();
    } else if (event.key === "Escape" && input.dataset.typed) {
      event.preventDefault();
      event.stopPropagation();
      delete input.dataset.typed;
      input.value = input.dataset.state ?? "";
    }
  });
  return input;
}

// What a field or list shows when it is not being typed in.
export function show(input, value) {
  input.dataset.state = value;
  delete input.dataset.typed;
  input.value = value;
}

// options: [value, key of its text, or null and the text]. With take, a choice acts at once when
// it is made in the open list; arrow keys and letters on the closed list only browse.
export function list(id, label, options, take, props = {}) {
  const select = h("select", { id, "data-i18n-title": label, ...props },
    ...options.map(([value, key, text]) => h("option",
      { value, "data-i18n": key ?? undefined }, text === undefined ? "" : String(text))));
  if (!take) return select;
  let browsing = false;
  const commit = () => {
    browsing = false;
    take(select.value);
  };
  select.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && browsing) {
      event.preventDefault();
      event.stopPropagation();
      commit();
    } else if (event.key === "Escape" && browsing) {
      event.preventDefault();
      event.stopPropagation();
      browsing = false;
      select.value = select.dataset.state ?? "";
    } else if (/^(Arrow(Up|Down|Left|Right)|Home|End|Page(Up|Down)|[^\s])$/.test(event.key)
      && !event.ctrlKey && !event.altKey) browsing = true;
  });
  select.addEventListener("mousedown", () => { browsing = false; });
  select.addEventListener("change", () => { if (!browsing) commit(); });
  select.addEventListener("blur", () => {
    if (browsing) select.value = select.dataset.state ?? "";
    browsing = false;
  });
  return select;
}

export const group = (key, ...children) => h("fieldset", {},
  h("legend", { "data-i18n": key }), ...children);
