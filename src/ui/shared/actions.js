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
    "picture-size-original"] },
  { title: "groupPaste", items: ["paste-next-keep", "paste-next-merge", "paste-next-text", "paste-again-keep",
    "paste-again-merge", "paste-again-text"] },
  PIN,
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
});
