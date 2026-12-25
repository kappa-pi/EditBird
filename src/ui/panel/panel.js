/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The panel: the popup of the toolbar button, and the pinned window (opened as panel.html?window=N),
// which follows the compose window that had the focus last. It sends {cs: "run"} to the compose tab
// and shows what {cs: "state"} answers.

import { ACTIONS } from "../shared/actions.js";
import { localize, msg, useLanguage } from "../shared/i18n.js";
import { addRecent, validRecent, validSettings } from "../shared/settings.js";
import {
  CASES, FONTS, HIGHLIGHTS, SIZES, SPACINGS, TEXT_COLORS, follower, lineChoice, parseColor, parseNumber, pressed,
  sentences, showNumber,
} from "../shared/view.js";

const query = new URLSearchParams(location.search);
const pinned = query.has("window");
const POLL_MS = 400;

// ---- building ----
function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith("on")) element.addEventListener(name.slice(2), value);
    else if (value !== undefined && value !== null) element.setAttribute(name, value);
  }
  element.append(...children.filter((c) => c !== null && c !== undefined));
  return element;
}
const SVG = "http://www.w3.org/2000/svg";
// Lines of text as an icon: [x, width] of each.
function icon(lines, arrow) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", lines.map(([x, width], i) => `M${x} ${3 + i * 3.3}h${width}`).join("") + (arrow ?? ""));
  svg.append(path);
  return svg;
}
const ICONS = {
  "align-left": () => icon([[2, 12], [2, 8], [2, 12], [2, 8]]),
  "align-center": () => icon([[2, 12], [4, 8], [2, 12], [4, 8]]),
  "align-right": () => icon([[2, 12], [6, 8], [2, 12], [6, 8]]),
  "align-justify": () => icon([[2, 12], [2, 12], [2, 12], [2, 12]]),
  "indent-more": () => icon([[2, 12], [8, 6], [8, 6], [2, 12]], "M2 6l2.5 2.2L2 10.4"),
  "indent-less": () => icon([[2, 12], [8, 6], [8, 6], [2, 12]], "M4.5 6L2 8.2l2.5 2.2"),
};

const button = (id, title, content, onclick, more = {}) => h("button",
  { "type": "button", id, "data-i18n-title": title, onclick, ...more }, content);
const word = (name) => h("span", { "data-i18n": name });
const toggle = (id, title, command) => button(id, title, h("span", { "data-i18n": `glyph_${id}`, "class": `glyph-${id}` }),
  () => run(command), { "aria-pressed": "false" });

// A row of buttons: one tab stop, the arrow keys move in it.
function row(label, ...children) {
  const element = h("div", { "role": "toolbar", "class": "row", "data-i18n-label": label }, ...children);
  element.addEventListener("keydown", (event) => {
    const list = [...element.querySelectorAll("button:not(:disabled)")], at = list.indexOf(event.target);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: list.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    list[(to + list.length) % list.length].focus();
  });
  element.addEventListener("focusin", (event) => rove(element, event.target));
  rove(element, element.querySelector("button"));
  return element;
}
function rove(element, current) {
  if (current?.localName !== "button") return;
  for (const b of element.querySelectorAll("button")) b.tabIndex = b === current ? 0 : -1;
}

// What was typed is taken on Enter, and when the field is left for another control of the panel
// (how: {left: true}). When the keyboard leaves the panel altogether nothing is taken: the selection
// may be another one by then. Escape puts back what was shown.
function onTyped(input, take) {
  input.addEventListener("input", () => { input.dataset.typed = "1"; });
  input.addEventListener("change", () => {
    if (input.dataset.typed && document.hasFocus()) take({ left: true });
  });
  input.addEventListener("keydown", (event) => {
    if (!input.dataset.typed) return;
    if (event.key === "Enter") take({});
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    delete input.dataset.typed;
    input.value = input.dataset.state ?? "";
  });
  return input;
}
function field(id, title, commit, props = {}) {
  const input = h("input", { id, "type": "text", "data-i18n-title": title, "autocomplete": "off", "spellcheck": "false", ...props });
  return onTyped(input, (how) => {
    delete input.dataset.typed;
    commit(input.value, how);
  });
}
const number = (id, title, commit) => field(id, title, (text, how) => {
  const value = parseNumber(text);
  if (Number.isNaN(value)) refuse();
  else commit(value, how);
}, { "inputmode": "decimal", "class": "number" });

// A list. options: [value, text, name of the message]. With apply, a choice acts at once when it is
// made in the open list; arrow keys and letters on the closed list only browse, Enter takes.
const BROWSE = /^(Arrow(Up|Down|Left|Right)|Home|End|Page(Up|Down)|\S)$/;
function list(id, title, options, apply, more = {}) {
  const select = h("select", { id, "data-i18n-title": title, ...more },
    ...options.map(([value, text, name]) => h("option", { value, "data-i18n": name }, text ?? "")));
  if (!apply) return select;
  let browsing = false;
  // a value that was browsed and not taken goes
  const putBack = () => {
    if (browsing) select.value = select.dataset.state ?? "";
    browsing = false;
  };
  select.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && browsing) {
      browsing = false;
      event.preventDefault();
      apply(select);
    } else if (event.key === "Escape") putBack();
    else if (event.altKey) browsing = false;
    else if (!event.ctrlKey && BROWSE.test(event.key)) browsing = true;
  });
  select.addEventListener("mousedown", () => { browsing = false; });
  select.addEventListener("change", () => { if (!browsing) apply(select); });
  select.addEventListener("blur", putBack);
  return select;
}
// A list that only offers values: it goes back to empty after a choice.
const offer = (id, title, options, commit, more) => list(id, title, options, (select) => {
  const value = select.value;
  select.value = "";
  if (value) commit(value);
}, more);
const labelled = (name, control) => h("label", { class: "pair" }, word(name), control);

// ---- the compose tab ----
let windows = follower();
async function target(windowId = windows.current()) {
  if (pinned && windowId === null) return null;
  const [tab] = await browser.tabs.query(pinned ? { active: true, windowId } : { active: true, currentWindow: true });
  return tab ?? null;
}
const send = (tab, message) => browser.tabs.sendMessage(tab.id, message);

// Counts what the user does in the panel, and knows whether Enter is still held down.
let deeds = 0, enterDown = false, onEnterUp = null;
for (const type of ["keydown", "pointerdown", "focusin"]) {
  document.addEventListener(type, (event) => {
    if (!event.repeat) deeds += 1;
    if (type === "keydown" && event.key === "Enter") enterDown = true;
  }, true);
}
document.addEventListener("keyup", (event) => {
  if (event.key !== "Enter") return;
  enterDown = false;
  onEnterUp?.();
  onEnterUp = null;
}, true);
window.addEventListener("blur", () => {
  enterDown = false;
  onEnterUp = null;
});

// Gives the keyboard to the message, unless the user went on in the panel since: what is typed here
// must not land there. Enter has to be up first, or its repetition would.
async function giveBack(tab, since) {
  if (since !== deeds) return;
  if (enterDown) {
    onEnterUp = () => giveBack(tab, since);
    return;
  }
  dropTyped();
  if (pinned) await browser.windows.update(tab.windowId, { focused: true });
  await send(tab, { cs: "focus" }).catch(() => null);
}

let queue = Promise.resolve();
// Runs a command and says what came of it; answers the result. The keyboard goes back to the message,
// except when a field was only left (left): then it stays where the user put it.
function run(id, args, { left = false } = {}) {
  const since = deeds, windowId = windows.current();
  queue = queue.then(async () => {
    const tab = await target(windowId);
    let result = { ok: false, steps: 0, error: "not-ready" };
    if (tab) {
      try {
        result = (await send(tab, { cs: "run", id, args })) ?? result;
      } catch (e) {
        console.error(e);
      }
    }
    say(result);
    shown = null; // a value that was refused goes
    await refresh();
    if (tab && !left) await giveBack(tab, since);
    return result;
  }).catch((e) => console.error(e));
  return queue;
}

// A shortcut that was pressed while the panel has the keyboard; the keyboard stays.
browser.runtime.onMessage.addListener((message) => {
  if (message?.cs !== "shortcut" || !document.hasFocus() || !Object.hasOwn(ACTIONS, message.name)) return undefined;
  const [id, args] = ACTIONS[message.name];
  run(id, args, { left: true });
  return Promise.resolve(true);
});

function say(result) {
  const texts = sentences(result).map(([name, ...subs]) => msg(name, ...subs));
  document.getElementById("notice").textContent = texts.join(" ");
}
// A typed value that no command takes: said, and the field shows the state again.
function refuse() {
  say({ ok: false, error: "bad-argument" });
  shown = null;
  return refresh();
}

// ---- colours ----
let recent = [];
async function setColor(id, color, how) {
  const result = await run(id, { color }, how);
  if (!result?.ok || id !== "font.color" || color === "auto") return;
  recent = addRecent(recent, color);
  browser.storage.local.set({ recentColors: recent });
  showRecent();
}
function swatch(prefix, id, value, title) {
  const element = button(`${prefix}-${value.slice(1)}`, title, "", () => setColor(id, value),
    { "class": "swatch", "data-color": value, "aria-pressed": "false" });
  element.style.setProperty("--swatch", value);
  return element;
}
function showRecent() {
  const holder = document.getElementById("recent");
  holder.replaceChildren(...recent.map((value) => {
    const element = swatch("recent", "font.color", value, "recentColor");
    delete element.dataset.i18nTitle;
    element.title = `${msg("recentColor")} ${value}`;
    element.setAttribute("aria-label", element.title);
    element.disabled = document.getElementById("color-auto").disabled;
    return element;
  }));
  holder.parentElement.hidden = !recent.length;
  rove(holder, holder.querySelector("button"));
  shown = null;
}
function colors(prefix, id, label, none, noneName, table) {
  const hex = field(`${prefix}-hex`, "hexColor", (text, how) => {
    const value = parseColor(text);
    if (value) setColor(id, value, how);
    else refuse();
  }, { class: "hex", placeholder: "#rrggbb", maxlength: "7" });
  const swatches = row(label,
    button(`${prefix}-${none}`, noneName, word(noneName), () => setColor(id, none), { "data-color": none, "aria-pressed": "false" }),
    ...table.map(([value, name]) => swatch(prefix, id, value, name)));
  swatches.classList.add("swatches");
  return [h("div", { class: "row heading" }, h("span", { "class": "caption", "data-i18n": label }), hex), swatches];
}

// ---- the page ----
const fontOptions = (first) => [["", first], ...FONTS.map((name) => [name, name])];
// Values keep the point; what is read has the decimal mark of the language.
const marked = (text) => text.replace(".", msg("decimalMark"));
const shownNumber = (value) => showNumber(value, msg("decimalMark"));
const sizeOptions = () => SIZES.map((v) => [String(v), shownNumber(v)]);
const spacingOptions = () => SPACINGS.map((v) => [String(v), marked(v.toFixed(2).replace(/0$/, ""))]);

// Space before and after go together: a field that is filled in waits for the other.
function space(how) {
  const inputs = [document.getElementById("space-before"), document.getElementById("space-after")];
  const values = inputs.map((input) => parseNumber(input.value));
  if (inputs.some((input) => !input.value.trim())) {
    document.getElementById("notice").textContent = msg("spaceBoth");
    return;
  }
  for (const input of inputs) delete input.dataset.typed;
  if (values.some((v) => Number.isNaN(v))) refuse();
  else run("para.space", { beforePt: values[0], afterPt: values[1] }, how);
}
function spaceField(id, title) {
  return onTyped(h("input", { id, "type": "text", "inputmode": "decimal", "class": "number", "data-i18n-title": title, "autocomplete": "off" }), space);
}

function whole() {
  const value = (id) => document.getElementById(id).value;
  const args = {};
  if (value("all-font")) args.fontName = value("all-font");
  if (value("all-size")) args.sizePt = Number(value("all-size"));
  if (value("all-line")) args.lineSpacing = Number(value("all-line"));
  run("message.format", args);
}

function textTab() {
  const align = (value) => button(`align-${value}`, `align${value[0].toUpperCase()}${value.slice(1)}`, ICONS[`align-${value}`](),
    () => run("para.align", { value }), { "aria-pressed": "false" });
  const exact = number("line-exact", "lineExact", (exactPt, how) => run("para.lineSpacing", { exactPt }, how));
  const indent = (id, title, key) => number(id, title, (value, how) => run("para.indent", { [key]: value }, how));
  const setName = (name, how) => run("font.name", { name }, how);
  const setSize = (pt, how) => run("font.size", { pt: Number(pt) }, how);
  return [
    h("fieldset", {}, h("legend", { "data-i18n": "groupFont" }),
      h("div", { class: "row" },
        h("span", { class: "combo font" },
          field("font", "fontName", setName),
          offer("font-pick", "fontList", fontOptions("\u25be"), setName, { class: "drop" })),
        h("span", { class: "combo" },
          number("size", "fontSize", setSize),
          offer("size-pick", "sizeList", [["", "\u25be"], ...sizeOptions()], setSize, { class: "drop" })),
        row("fontSize",
          button("grow", "grow", word("glyph_grow"), () => run("font.grow")),
          button("shrink", "shrink", word("glyph_shrink"), () => run("font.shrink")))),
      h("div", { class: "row" },
        row("groupFont",
          toggle("bold", "bold", "font.bold"), toggle("italic", "italic", "font.italic"),
          toggle("underline", "underline", "font.underline"), toggle("strike", "strike", "font.strike"),
          toggle("sub", "subscript", "font.sub"), toggle("sup", "superscript", "font.sup"),
          button("clear", "clearFormatting", word("glyph_clear"), () => run("font.clear"))),
        offer("case", "changeCase", [["", null, "glyph_case"], ...CASES.map((mode) => [mode, null, `case_${mode}`])],
          (mode) => run("font.case", { mode }))),
      ...colors("color", "font.color", "textColor", "auto", "automatic", TEXT_COLORS),
      h("div", { class: "row", hidden: "" }, h("span", { "class": "caption", "data-i18n": "recentColors" }),
        Object.assign(row("recentColors"), { id: "recent" })),
      ...colors("highlight", "font.highlight", "highlightColor", "none", "noColor", HIGHLIGHTS)),
    h("fieldset", {}, h("legend", { "data-i18n": "groupParagraph" }),
      h("div", { class: "row" },
        row("groupAlign", align("left"), align("center"), align("right"), align("justify")),
        row("groupIndent",
          button("indent-less", "indentLess", ICONS["indent-less"](), () => run("para.indentLess")),
          button("indent-more", "indentMore", ICONS["indent-more"](), () => run("para.indentMore"))),
        button("hr", "horizontalLine", word("horizontalLine"), () => run("insert.hr"))),
      h("div", { class: "row" },
        labelled("lineSpacing", list("line", "lineSpacing",
          [["", ""], ["normal", null, "lineNormal"], ...spacingOptions(), ["exact", null, "lineExactly"]],
          (select) => {
            if (select.value === "exact") exact.focus();
            else if (select.value === "normal") run("para.lineSpacing", { clear: true });
            else if (Number(select.value) > 0) run("para.lineSpacing", { multiple: Number(select.value) });
          })),
        labelled("lineExactShort", exact)),
      h("div", { class: "row" },
        labelled("spaceBefore", spaceField("space-before", "spaceBefore")),
        labelled("spaceAfter", spaceField("space-after", "spaceAfter"))),
      h("div", { class: "row" },
        labelled("indentLeft", indent("indent-left", "indentLeft", "leftPt")),
        labelled("indentRight", indent("indent-right", "indentRight", "rightPt")),
        labelled("indentFirst", indent("indent-first", "indentFirst", "firstLinePt")))),
    h("fieldset", {}, h("legend", { "data-i18n": "groupWhole" }),
      h("div", { class: "row" },
        list("all-font", "fontName", fontOptions(null).map(([v, t]) => (v ? [v, t] : [v, null, "keepFont"]))),
        list("all-size", "fontSize", [["", null, "keepSize"], ...sizeOptions().map(([v, text]) => [v, msg("points", text)])]),
        list("all-line", "lineSpacing", [["", null, "keepSpacing"], ...spacingOptions()]),
        button("all-apply", "applyWhole", word("apply"), whole))),
  ];
}
// Of each mode: its value, its word on the button, its title as the next one and as one again.
const PASTE_MODES = [
  ["keep", "pasteKeep", "pasteNextKeep", "pasteAgainKeep"], ["merge", "pasteMerge", "pasteNextMerge", "pasteAgainMerge"],
  ["text", "pasteText", "pasteNextText", "pasteAgainText"],
];
// The mode of the next paste, and the last paste again in another mode. The mode chosen for the next
// paste is pressed until a paste has used it; a second click takes it back.
const isPressed = (id) => document.getElementById(id).getAttribute("aria-pressed") === "true";
const pasteRow = (id, command, caption, titleOf) => h("div", { class: "row" },
  h("span", { "class": "caption", "data-i18n": caption }),
  row(caption, ...PASTE_MODES.map(([mode, label, next, again]) => button(`${id}-${mode}`, titleOf(next, again), word(label),
    () => run(command, { mode: isPressed(`${id}-${mode}`) ? "default" : mode })))));

// Paste, and what the mail program does itself, and where.
const insertTab = () => [
  h("fieldset", {}, h("legend", { "data-i18n": "groupPaste" }),
    pasteRow("paste-next", "paste.next", "pasteNextLabel", (next) => next),
    pasteRow("paste-again", "paste.again", "pasteAgainLabel", (next, again) => again)),
  h("fieldset", {}, h("legend", { "data-i18n": "groupQuickParts" }),
    row("groupQuickParts",
      button("blocks-window", "blocksOpen", word("blocksOpen"), () => run("blocks.window"), { "data-any-mode": "" }),
      button("blocks-save", "blocksSaveSelection", word("blocksSaveSelection"), () => run("blocks.saveSelection")),
      button("blocks-expand", "blocksExpand", word("blocksExpand"), () => run("blocks.expand"), { "data-any-mode": "" }))),
  h("fieldset", {}, h("legend", { "data-i18n": "sourceWinTitle" }),
    row("sourceWinTitle", button("source-window", "sourceOpen", word("sourceOpen"), () => run("source.window")))),
  h("p", { "data-i18n": "insertNative" }),
  h("ul", {}, ...["nativeLink", "nativeSymbols", "nativeUnderline", "nativePage"].map((name) => h("li", { "data-i18n": name }))),
];

const TABS = [["text", "tabText", textTab], ["insert", "tabInsert", insertTab]];
function showTab(name, focus) {
  for (const [id] of TABS) {
    const tab = document.getElementById(`tab-${id}`), on = id === name;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
    document.getElementById(`page-${id}`).hidden = !on;
    if (on && focus) tab.focus();
  }
}
function build() {
  const tabs = h("div", { role: "tablist" }, ...TABS.map(([id, name]) => h("button",
    { "type": "button", "role": "tab", "id": `tab-${id}`, "aria-controls": `page-${id}`, "data-i18n": name, "onclick": () => showTab(id) })));
  tabs.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const at = TABS.findIndex(([id]) => `tab-${id}` === event.target.id);
    showTab(TABS[(at + step + TABS.length) % TABS.length][0], true);
  });
  const pin = pinned ? null : button("pin", "openPinned", word("pin"), async () => {
    const tab = await target();
    await browser.runtime.sendMessage({ cs: "pin", windowId: tab?.windowId });
    window.close();
  });
  document.body.append(
    h("header", {}, tabs, pin),
    ...(pinned ? [h("div", { id: "serves" })] : []),
    h("div", { id: "condition", role: "status" }),
    h("div", { id: "notice", role: "status" }),
    h("main", {}, ...TABS.map(([id, , page]) => h("div", { "id": `page-${id}`, "role": "tabpanel", "aria-labelledby": `tab-${id}` }, ...page()))));
  showTab("text");
}

// ---- the state ----
function set(id, value) {
  const element = document.getElementById(id);
  element.dataset.state = value;
  if (!element.dataset.typed && element.value !== value) element.value = value;
}
// A list shows a value it does not offer by an entry added for it.
function choose(id, value) {
  const element = document.getElementById(id);
  element.querySelector("option[data-added]")?.remove();
  if (value && ![...element.options].some((o) => o.value === value)) element.append(h("option", { value, "data-added": "" }, marked(value)));
  element.value = value;
  element.dataset.state = value;
}
const press = (element, value) => element.setAttribute("aria-pressed", value);

let shown = null;
function show(state) {
  const key = JSON.stringify(state);
  if (key === shown) return;
  shown = key;
  const plain = state?.plainText === true;
  for (const control of document.querySelectorAll("main button, main input, main select")) control.disabled = plain || !state;
  // Quick Parts also serve a plain-text message.
  for (const control of document.querySelectorAll("main [data-any-mode]")) control.disabled = !state;
  const condition = document.getElementById("condition"), now = !state ? msg("errorNotReady")
    : plain ? msg("errorPlainText") : state.inFence ? msg("conditionFence") : "";
  // a notice hides the condition, so a new condition ends an old notice
  if (now && now !== condition.textContent) say(null);
  condition.textContent = now;
  const s = state ?? {};
  for (const name of ["bold", "italic", "underline", "strike", "sub", "sup"]) press(document.getElementById(name), pressed(s[name]));
  for (const [mode] of PASTE_MODES) press(document.getElementById(`paste-next-${mode}`), String(s.pasteNext === mode));
  for (const value of ["left", "center", "right", "justify"]) press(document.getElementById(`align-${value}`), String(s.align === value));
  for (const [prefix, current] of [["color", s.color], ["recent", s.color], ["highlight", s.highlight]]) {
    for (const element of document.querySelectorAll(`[id^="${prefix}-"][data-color]`)) press(element, String(element.dataset.color === current));
    if (prefix !== "recent") set(`${prefix}-hex`, parseColor(current) ?? "");
  }
  set("font", s.fontName ?? "");
  set("size", shownNumber(s.sizePt));
  const line = lineChoice(s.lineHeight, msg("decimalMark"));
  choose("line", line.choice);
  set("line-exact", line.exact);
  set("space-before", shownNumber(s.spaceBeforePt));
  set("space-after", shownNumber(s.spaceAfterPt));
  set("indent-left", shownNumber(s.indentLeftPt));
  set("indent-right", shownNumber(s.indentRightPt));
  set("indent-first", shownNumber(s.firstLinePt));
}

// The keyboard is elsewhere: a value that was typed and not taken goes.
function dropTyped() {
  for (const input of document.querySelectorAll("[data-typed]")) {
    delete input.dataset.typed;
    shown = null;
  }
}
async function refresh() {
  if (!document.hasFocus()) dropTyped();
  const tab = await target().catch(() => null);
  show(tab ? await send(tab, { cs: "state" }).catch(() => null) : null);
}

// ---- the pinned window ----
const composeWindows = async () => (await browser.windows.getAll({ windowTypes: ["messageCompose"] }))
  .filter((w) => w.type === "messageCompose");

// The window says which message it serves.
async function showSubject() {
  const windowId = windows.current(), tab = await target().catch(() => null);
  const details = tab ? await browser.compose.getComposeDetails(tab.id).catch(() => null) : null;
  if (windowId !== windows.current()) return;
  const subject = details ? details.subject || msg("noSubject") : "";
  document.getElementById("serves").textContent = subject;
  document.title = [subject, msg("extensionName")].filter(Boolean).join(" - ");
}

async function follow() {
  const open = await composeWindows();
  windows = follower(open.map((w) => w.id));
  const first = open.find((w) => w.id === Number(query.get("window"))) ?? open.find((w) => w.focused);
  if (first) windows.focus(first.id);
  const own = await browser.windows.getCurrent();

  const changed = () => {
    shown = null;
    say(null);
    showSubject();
    refresh();
  };
  window.addEventListener("focus", showSubject); // the subject may be another one by now
  await showSubject();
  browser.windows.onFocusChanged.addListener(async (id) => {
    const w = await browser.windows.get(id).catch(() => null);
    if (w?.type !== "messageCompose" || id === windows.current()) return;
    windows.focus(id);
    changed();
  });
  browser.windows.onRemoved.addListener(async (id) => {
    windows.remove(id);
    if ((await composeWindows()).some((w) => w.id !== id)) changed();
    else await browser.windows.remove(own.id);
  });
  // the background page asks whether the window is there already
  browser.runtime.onMessage.addListener((message) => (message?.cs === "pinned?" ? Promise.resolve({ windowId: own.id }) : undefined));

  let bounds = "";
  setInterval(async () => {
    const { left, top, width, height } = await browser.windows.get(own.id);
    const now = JSON.stringify({ left, top, width, height });
    if (now === bounds) return;
    bounds = now;
    await browser.storage.local.set({ toolBounds: { left, top, width, height } });
  }, 1000);
}

async function start() {
  const stored = await browser.storage.local.get(["settings", "recentColors"]);
  await useLanguage(validSettings(stored.settings).language);
  if (pinned) document.body.dataset.pinned = "";
  build();
  localize();
  document.title = msg("extensionName");
  recent = validRecent(stored.recentColors);
  showRecent();
  if (pinned) await follow();
  await refresh();
  // what a menu entry or a shortcut could not say
  const tab = await target();
  if (tab) say(await browser.runtime.sendMessage({ cs: "last-result", tabId: tab.id }).catch(() => null));
  setInterval(() => queue.then(refresh), POLL_MS);
}

start();
