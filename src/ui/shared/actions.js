/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The commands that a menu entry or a shortcut runs as they are, and the context menu. Pure.
// An action's name is also the name of its shortcut in the manifest.

const align = (value) => ["para.align", { value }];
const spacing = (multiple) => ["para.lineSpacing", { multiple }];
const next = (mode) => ["paste.next", { mode }];
const again = (mode) => ["paste.again", { mode }];
const border = (args) => ["picture.border", args];

export const ACTIONS = Object.freeze({
  "bold": ["font.bold"],
  "italic": ["font.italic"],
  "underline": ["font.underline"],
  "strike": ["font.strike"],
  "subscript": ["font.sub"],
  "superscript": ["font.sup"],
  "grow": ["font.grow"],
  "shrink": ["font.shrink"],
  "clear": ["font.clear"],
  "clear-all": ["format.clearAll"],
  "highlight": ["font.highlight", { color: "#ffff00" }],
  "highlight-none": ["font.highlight", { color: "none" }],
  "align-left": align("left"),
  "align-center": align("center"),
  "align-right": align("right"),
  "align-justify": align("justify"),
  "indent-more": ["para.indentMore"],
  "indent-less": ["para.indentLess"],
  "spacing-1": spacing(1),
  "spacing-115": spacing(1.15),
  "spacing-15": spacing(1.5),
  "spacing-2": spacing(2),
  "hr": ["insert.hr"],
  "painter-pick": ["painter.pick"],
  "painter-apply": ["painter.apply"],
  "picture-border": border({ width: 1, style: "solid", color: "#000000" }),
  "picture-border-none": border({ none: true }),
  "picture-shadow": ["picture.shadow"],
  "picture-corners": ["picture.corners"],
  "picture-size-original": ["picture.size", { original: true }],
  "paste-next-keep": next("keep"),
  "paste-next-merge": next("merge"),
  "paste-next-text": next("text"),
  "paste-again-keep": again("keep"),
  "paste-again-merge": again("merge"),
  "paste-again-text": again("text"),
  "style-normal": ["style.apply", { id: "normal" }],
  "style-heading1": ["style.apply", { id: "heading1" }],
  "style-heading2": ["style.apply", { id: "heading2" }],
  "style-heading3": ["style.apply", { id: "heading3" }],
  "style-title": ["style.apply", { id: "title" }],
  "style-quote": ["style.apply", { id: "quote" }],
  "style-code": ["style.apply", { id: "code" }],
  "style-emphasis": ["style.apply", { id: "emphasis" }],
  "style-strong": ["style.apply", { id: "strong" }],
  "style-clear": ["style.clear"],
  "list-bullets": ["list.bullets"],
  "list-numbers": ["list.numbers"],
  "list-indent": ["list.indent"],
  "list-outdent": ["list.outdent"],
  "list-restart": ["list.restart"],
  "list-continue": ["list.continue"],
  "picture-window": ["picture.window"],
  "table-window": ["table.window"],
  "table-new": ["table.window", { fresh: true }],
  "blocks-save": ["blocks.saveSelection"],
  "blocks-window": ["blocks.window"],
  "blocks-expand": ["blocks.expand"],
  "source-window": ["source.window"],
});

// The shortcut that opens the pinned window: not a command of the message.
export const PIN = "pin-panel";

// Entries of the context menu of the message: an action name, or {title, items}; title is the name
// of a message. The titles of single entries are in TITLES.
export const MENU = Object.freeze([
  { title: "groupFont", items: ["bold", "italic", "underline", "strike", "subscript", "superscript", "grow", "shrink"] },
  { title: "highlightColor", items: ["highlight", "highlight-none"] },
  { title: "groupAlign", items: ["align-left", "align-center", "align-right", "align-justify"] },
  { title: "lineSpacing", items: ["spacing-1", "spacing-115", "spacing-15", "spacing-2"] },
  "indent-more",
  "indent-less",
  "clear",
  "clear-all",
  "painter-pick",
  "painter-apply",
  "hr",
  { title: "groupPicture", items: ["picture-border", "picture-border-none", "picture-shadow", "picture-corners",
    "picture-size-original", "picture-window"] },
  { title: "groupPaste", items: ["paste-next-keep", "paste-next-merge", "paste-next-text", "paste-again-keep",
    "paste-again-merge", "paste-again-text"] },
  PIN,
  { title: "groupStyles", items: ["style-normal", "style-heading1", "style-heading2", "style-heading3", "style-title",
    "style-quote", "style-code", "style-emphasis", "style-strong", "style-clear"] },
  // shown inside a list only (background.js)
  { title: "groupLists", items: ["list-indent", "list-outdent", "list-restart", "list-continue", "list-bullets", "list-numbers"] },
  // the first shows on a table only (table-window-host.js)
  "table-window",
  "table-new",
  "blocks-save",
  "blocks-window",
  "blocks-expand",
]);

export const TITLES = Object.freeze({
  "bold": "bold", "italic": "italic", "underline": "underline", "strike": "strike",
  "subscript": "subscript", "superscript": "superscript", "grow": "grow", "shrink": "shrink",
  "clear": "clearFormatting", "clear-all": "clearAll", "highlight": "highlightYellow", "highlight-none": "noColor",
  "align-left": "alignLeft", "align-center": "alignCenter", "align-right": "alignRight", "align-justify": "alignJustify",
  "indent-more": "indentMore", "indent-less": "indentLess",
  "spacing-1": "spacing1", "spacing-115": "spacing115", "spacing-15": "spacing15", "spacing-2": "spacing2",
  "hr": "horizontalLine", [PIN]: "openPinned",
  "painter-pick": "painterCopy", "painter-apply": "painterPaste",
  "picture-border": "pictureBorder", "picture-border-none": "pictureBorderNone", "picture-shadow": "pictureShadow",
  "picture-corners": "pictureCorners", "picture-size-original": "pictureOriginal",
  "paste-next-keep": "pasteNextKeep", "paste-next-merge": "pasteNextMerge", "paste-next-text": "pasteNextText",
  "paste-again-keep": "pasteAgainKeep", "paste-again-merge": "pasteAgainMerge", "paste-again-text": "pasteAgainText",
  "style-normal": "style_normal", "style-heading1": "style_heading1", "style-heading2": "style_heading2", "style-heading3": "style_heading3", "style-title": "style_title",
  "style-quote": "style_quote", "style-code": "style_code", "style-emphasis": "style_emphasis", "style-strong": "style_strong", "style-clear": "styleClear",
  "list-bullets": "listBullets", "list-numbers": "listNumbers", "list-indent": "listIndent", "list-outdent": "listOutdent",
  "list-restart": "listRestart", "list-continue": "listContinue",
  "picture-window": "pictureEdit",
  "table-window": "tableWinOpen", "table-new": "tableWinOpenNew",
  "blocks-save": "blocksSaveSelection", "blocks-window": "blocksOpen", "blocks-expand": "blocksExpand",
  "source-window": "sourceOpen",
});
