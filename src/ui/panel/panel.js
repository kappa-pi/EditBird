/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The panel: the popup of the toolbar button, and the pinned window (opened as panel.html?window=N),
// which follows the compose window that had the focus last. It sends {cs: "run"} to the compose tab
// and shows what {cs: "state"} answers.

import { ACTIONS } from "../shared/actions.js";
import { belongs } from "../shared/give-back.js";
import { localize, msg, useLanguage } from "../shared/i18n.js";
import { addRecent, keptBounds, validBounds, validRecent, validSettings, PICTURE_BORDER_STYLES, validBorderStyles } from "../shared/settings.js";
import {
  CASES, FONTS, HIGHLIGHTS, SIZES, SPACINGS, TEXT_COLORS, follower, lineChoice, parseColor, parseNumber, pressed,
  sentences, showNumber,
} from "../shared/view.js";
import { showStyles, stylesTab } from "./styles-tab.js";
import { listsTab, showLists } from "./lists-tab.js";
import { tableGroup } from "./table-group.js";
import { checkGroup } from "./check-group.js";
import { arrange, orderTabs } from "./layout.js";
import { roomFor } from "./room.js";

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
  "clear-all": () => icon([[2, 12], [2, 6], [2, 6], [2, 6]], "M10 7.5l4.5 4.5M14.5 7.5L10 12"),
  "painter": () => icon([], "M3 2.5h9v3.5h-9zM12 4h2v4H8v2M7 10h2v4H7z"),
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
// The commands that open a window: the keyboard is that window's then. blocks.expand opens one for a
// block that asks for something, and says so by its error.
const OPENS = new Set(["blocks.window", "blocks.saveSelection", "source.window", "picture.window"]);
const opened = (id, result) => (OPENS.has(id) && result.ok) || result.error === "needs-window";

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
    if (tab && !left && !opened(id, result)) await giveBack(tab, since);
    return result;
  }).catch((e) => console.error(e));
  return queue;
}

// A message that takes a while to change: the compose script says so before it starts.
browser.runtime.onMessage.addListener((message, sender) => {
  if (message?.cs !== "working" || !sender.tab || sender.tab.windowId !== (windows.current() ?? sender.tab.windowId)) return undefined;
  const notice = document.getElementById("notice");
  if (message.on) notice.textContent = msg("working");
  else if (notice.textContent === msg("working")) notice.textContent = "";
  return Promise.resolve(true);
});

// Escape ends the format painter from here too.
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && document.getElementById("painter")?.getAttribute("aria-pressed") === "true") run("painter.stop");
});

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
          // two clicks come before the double click: on, off, and then on for good
          button("painter", "formatPainterHint", ICONS.painter(), () => run("painter.click"),
            { "aria-pressed": "false", "ondblclick": () => run("painter.dblclick") }),
          button("clear", "clearFormatting", word("glyph_clear"), () => run("font.clear")),
          button("clear-all", "clearAll", ICONS["clear-all"](), () => run("format.clearAll"))),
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
    checkGroup({ h, button, word, row, target }),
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
  tableGroup({ h, button, word, row, target }),
];

// The picture meant: its border, shadow, corners and size, and the borders saved under a name.
let borders = [], picture = null;
const inPx = () => document.getElementById("picture-unit").value === "px";
function pictureBorder() {
  const width = parseNumber(document.getElementById("picture-width-pt").value || "1");
  const color = parseColor(document.getElementById("picture-color").value || "#000000");
  if (Number.isNaN(width) || !color) return null;
  return { width, color, style: document.getElementById("picture-style").value };
}
function showBorders(selected = "") {
  const element = document.getElementById("picture-saved");
  element.replaceChildren(h("option", { value: "" }, msg(borders.length ? "pictureSavedPick" : "pictureSavedNone")), ...borders.map(({ name }) => h("option", { value: name }, name)));
  element.value = selected;
}
async function keepBorders(list, selected) {
  borders = validBorderStyles(list);
  await browser.storage.local.set({ borderStyles: borders });
  showBorders(selected);
}
function pictureTab() {
  const border = () => {
    const wanted = pictureBorder();
    if (wanted) run("picture.border", wanted);
    else refuse();
  };
  const side = (id, title, key) => number(id, title, (value, how) => run("picture.size",
    { [key]: value, unit: inPx() ? "px" : "cm", lock: document.getElementById("picture-lock").checked }, how));
  const select = (id, title, ...options) => h("select", { id, "data-i18n-title": title }, ...options);
  const named = (value, key) => h("option", { value, "data-i18n": key });
  return [
    h("p", { "id": "picture-none", "data-i18n": "errorNoPicture" }),
    h("fieldset", {}, h("legend", { "data-i18n": "pictureBorderGroup" }),
      h("div", { class: "row" },
        labelled("pictureWidthPt", field("picture-width-pt", "pictureWidthPt", border, { "class": "number", "inputmode": "decimal" })),
        select("picture-style", "pictureLineStyle", ...PICTURE_BORDER_STYLES.map((s) => named(s, `pictureLine_${s}`))),
        labelled("pictureColor", field("picture-color", "pictureColor", border, { "class": "hex" }))),
      h("div", { class: "row" },
        button("picture-border", "pictureBorder", word("pictureBorderApply"), border),
        button("picture-border-none", "pictureBorderNone", word("pictureBorderNone"), () => run("picture.border", { none: true }))),
      h("div", { class: "row" },
        labelled("pictureSaved", select("picture-saved", "pictureSaved")),
        button("picture-saved-apply", "pictureSavedApply", word("pictureSavedUse"), () => {
          const found = borders.find((b) => b.name === document.getElementById("picture-saved").value);
          if (found) run("picture.border", found.border);
        }),
        button("picture-saved-delete", "pictureDelete", word("pictureDelete"), () => {
          const name = document.getElementById("picture-saved").value;
          keepBorders(borders.filter((b) => b.name !== name), "");
        })),
      h("div", { class: "row" },
        labelled("pictureName", h("input", { id: "picture-name", type: "text", maxlength: "100", autocomplete: "off" })),
        button("picture-saved-save", "pictureSave", word("pictureSave"), () => {
          const name = document.getElementById("picture-name").value.trim();
          const wanted = picture?.border ?? pictureBorder();
          if (!name || !wanted) refuse();
          else keepBorders([...borders.filter((b) => b.name !== name), { name, border: wanted }], name);
        }))),
    h("fieldset", {}, h("legend", { "data-i18n": "pictureEffects" }),
      h("div", { class: "row" },
        button("picture-shadow", "pictureShadow", word("pictureShadow"), () => run("picture.shadow"), { "aria-pressed": "false" }),
        labelled("pictureCornerPx", number("picture-radius", "pictureCorners", (radius, how) => run("picture.corners", { radius }, how))))),
    h("fieldset", {}, h("legend", { "data-i18n": "pictureSizeGroup" }),
      h("div", { class: "row" },
        labelled("pictureWidth", side("picture-w", "pictureWidth", "width")),
        labelled("pictureHeight", side("picture-h", "pictureHeight", "height")),
        Object.assign(select("picture-unit", "pictureUnit", h("option", { value: "px" }, "px"), h("option", { value: "cm" }, "cm")),
          { onchange: () => { shown = null; refresh(); } })),
      h("div", { class: "row" },
        labelled("pictureLock", h("input", { id: "picture-lock", type: "checkbox", checked: "" })),
        button("picture-original", "pictureOriginal", word("pictureOriginal"), () => run("picture.size", { original: true })))),
    h("div", { class: "row" },
      button("picture-edit", "pictureEdit", word("pictureEdit"), () => run("picture.window")))
  ];
}
function showPicture(found, open) {
  picture = found ?? null;
  for (const control of document.querySelectorAll("#page-picture button, #page-picture input, #page-picture select")) {
    control.disabled = !open || !picture;
  }
  document.getElementById("picture-none").hidden = !!picture;
  document.getElementById("tab-picture").classList.toggle("has-picture", !!picture);
  const border = picture?.border;
  set("picture-width-pt", border ? shownNumber(border.width) : "");
  set("picture-color", border?.color ?? "");
  if (border) document.getElementById("picture-style").value = border.style;
  press(document.getElementById("picture-shadow"), String(!!picture?.shadow));
  set("picture-radius", picture ? shownNumber(picture.radius) : "");
  const size = (value) => (!value ? "" : shownNumber(inPx() ? value : Math.round(value / 96 * 254) / 100));
  set("picture-w", size(picture?.width));
  set("picture-h", size(picture?.height));
}

const TABS = [["text", "tabText", textTab], ["insert", "tabInsert", insertTab], ["picture", "tabPicture", pictureTab]];
TABS.push(["styles", "tabStyles", () => stylesTab({ h, button, word, run, row, msg })]);
TABS.push(["lists", "tabLists", () => listsTab({ h, button, word, run, row, number, list, labelled, refuse })]);
orderTabs(TABS);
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
  press(document.getElementById("painter"), String(Boolean(s.painter) && s.painter !== "idle"));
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
  showPicture(s.picture, !plain && !!state);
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
  await showStyles(tab, send, localize);
  await showLists(tab, send, set, choose);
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
  if (tab) await belongs((await browser.windows.getCurrent()).id, tab.id);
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

  let bounds = validBounds((await browser.storage.local.get("toolBounds")).toolBounds);
  setInterval(async () => {
    const toolBounds = keptBounds(await browser.windows.get(own.id), bounds, screen);
    if (JSON.stringify(toolBounds) === JSON.stringify(bounds)) return;
    bounds = toolBounds;
    await browser.storage.local.set({ toolBounds });
  }, 1000);
}

// A fresh popup has the keyboard and no key reaches it: the mail program does not name it as the place of
// the keyboard, and Tab goes to the first control again and again. It does name it when Tab enters a frame
// of the page. So an empty frame stands before the first control and one behind the last; the one that Tab
// enters hands on to that control. They go at the first use, a click included. They are not hidden from a
// screen reader, as the keyboard is in one of them for a moment.
function gates() {
  const [first, last] = [0, 1].map(() => h("iframe", { "class": "gate", role: "presentation" }));
  const used = new AbortController();
  const away = () => {
    used.abort();
    first.remove();
    last.remove();
  };
  // which frame it is, is known a moment after the page has lost the keyboard to it
  window.addEventListener("blur", async () => {
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    const at = document.activeElement;
    if (!at || (at !== first && at !== last)) return;
    const stops = [...document.querySelectorAll("button, input, select")]
      .filter((e) => e.tabIndex >= 0 && !e.disabled && e.getClientRects().length);
    away();
    stops.at(at === first ? 0 : -1).focus();
  }, { signal: used.signal });
  for (const type of ["pointerdown", "keydown"]) document.addEventListener(type, away, { capture: true, signal: used.signal });
  document.body.prepend(first);
  document.body.append(last);
}

// While the popup is still empty it stands right below its button. What the page is told in the first moments
// can be the place before that one, and a popup that then goes above its button is higher too: so the lowest
// place of the first second is the one that counts.
async function keepInSight() {
  if (document.visibilityState !== "visible") {
    await new Promise((resolve) => {
      document.addEventListener("visibilitychange", resolve, { once: true });
      setTimeout(resolve, 1000);
    });
  }
  const until = performance.now() + 1000;
  let top = -Infinity;
  const look = () => {
    if (window.mozInnerScreenY > top) {
      top = window.mozInnerScreenY;
      limit(roomFor({ top, from: screen.availTop, tall: screen.availHeight }));
    }
    if (performance.now() < until) setTimeout(look, 10);
  };
  look();
}
function limit(room) {
  const root = document.documentElement;
  root.toggleAttribute("data-low", room !== null);
  if (room === null) return;
  root.style.setProperty("--room", `${room}px`);
  document.body.tabIndex = -1; // what scrolls is a stop of the Tab key otherwise, and Tab stayed on it
}

// In a popup that scrolls the tabs and the notice stand over the controls: one that gets the keyboard is
// scrolled to a place below them, however many lines the notice has.
function keepBelowHead() {
  const head = [document.querySelector("header"), document.getElementById("notice")];
  const watch = new ResizeObserver(() => {
    const end = Math.max(...head.map((e) => e.getBoundingClientRect().bottom));
    document.documentElement.style.setProperty("--head", `${Math.ceil(end)}px`);
  });
  for (const e of head) watch.observe(e);
}

async function start() {
  if (!pinned) {
    const over = await target();
    // the message is told by it when the popup goes (compose/main.js)
    if (over) browser.tabs.connect(over.id, { name: `popup:${performance.timeOrigin}` });
  }
  const stored = await browser.storage.local.get(["settings", "recentColors", "borderStyles"]);
  await useLanguage(validSettings(stored.settings).language);
  if (pinned) document.body.dataset.pinned = "";
  else await keepInSight();
  build();
  if (!pinned) {
    gates();
    keepBelowHead();
  }
  arrange({ h, row });
  localize();
  document.title = msg("extensionName");
  recent = validRecent(stored.recentColors);
  showRecent();
  borders = validBorderStyles(stored.borderStyles);
  showBorders();
  if (pinned) await follow();
  await refresh();
  // what a menu entry or a shortcut could not say
  const tab = await target();
  if (tab) say(await browser.runtime.sendMessage({ cs: "last-result", tabId: tab.id }).catch(() => null));
  setInterval(() => queue.then(refresh), POLL_MS);
}

start();
