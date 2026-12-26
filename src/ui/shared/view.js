/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// What the panel shows and sends: lists, the reading of typed numbers, the mapping of the state and
// of the answers to what is on screen, and the window the pinned panel follows. Pure.

export const FONTS = Object.freeze(["Aptos", "Calibri", "Cambria", "Arial", "Helvetica", "Verdana", "Tahoma",
  "Trebuchet MS", "Georgia", "Times New Roman", "Garamond", "Courier New", "Consolas", "Segoe UI"]);
export const SIZES = Object.freeze([8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72]);
export const SPACINGS = Object.freeze([1, 1.15, 1.5, 2, 2.5, 3]);
export const CASES = Object.freeze(["sentence", "lower", "upper", "title", "toggle"]);
// [value, name of the message]
export const TEXT_COLORS = Object.freeze([
  ["#000000", "colorBlack"], ["#c00000", "colorDarkRed"], ["#ff0000", "colorRed"], ["#ffc000", "colorOrange"],
  ["#ffff00", "colorYellow"], ["#92d050", "colorLightGreen"], ["#00b050", "colorGreen"], ["#00b0f0", "colorLightBlue"],
  ["#0070c0", "colorBlue"], ["#002060", "colorDarkBlue"], ["#7030a0", "colorPurple"],
]);
export const HIGHLIGHTS = Object.freeze([
  ["#ffff00", "colorYellow"], ["#00ff00", "colorBrightGreen"], ["#00ffff", "colorTurquoise"], ["#ff00ff", "colorPink"],
  ["#0000ff", "colorBlue"], ["#ff0000", "colorRed"], ["#000080", "colorDarkBlue"], ["#008080", "colorTeal"],
  ["#008000", "colorGreen"], ["#800080", "colorPurple"], ["#800000", "colorDarkRed"], ["#808000", "colorDarkYellow"],
  ["#c0c0c0", "colorGray"],
]);

// A typed number, with a point or a comma; NaN for anything else.
export function parseNumber(text) {
  const clean = String(text ?? "").trim().replace(/\s*(pt|στ\.?)$/i, "").replace(",", ".");
  return /^-?(\d+(\.\d*)?|\.\d+)$/.test(clean) ? Number(clean) : NaN;
}
// mark: the decimal mark of the language
export const showNumber = (value, mark = ".") => (typeof value === "number" && Number.isFinite(value)
  ? String(Number(value.toFixed(2))).replace(".", mark) : "");

// #rrggbb from what was typed (the # may be left out); null when it is no colour.
export function parseColor(text) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(text ?? "").trim());
  return m ? `#${m[1].toLowerCase()}` : null;
}

// aria-pressed of a toggle: null in the state is "differs within the selection".
export const pressed = (value) => (value === null || value === undefined ? (value === null ? "mixed" : "false") : String(value === true));

// The line spacing of the state as {choice, exact}: the value of the list and the text of the pt field.
export function lineChoice(value, mark) {
  if (value === "normal") return { choice: "normal", exact: "" };
  if (value && typeof value.multiple === "number") return { choice: showNumber(value.multiple), exact: "" };
  if (value && typeof value.exactPt === "number") return { choice: "exact", exact: showNumber(value.exactPt, mark) };
  return { choice: "", exact: "" };
}

const NOTICES = {
  "fence": "noticeFence", "block-format": "noticeBlockFormat", "lists-typed": "noticeListsTyped", "clip-cut": "noticeClipCut",
  // what a paste has to say
  "empty": "noticeEmpty", "fallback": "noticeFallback", "hidden-removed": "noticeHiddenRemoved",
  "picture-replaced": "noticePictureReplaced", "picture-missing": "noticePictureMissing",
  "picture-unsized": "noticePictureUnsized", "border-removed": "noticeBorderRemoved",
  "content-removed": "noticeContentRemoved", "html-size": "noticeHtmlSize", "too-deep": "noticeTooDeep",
  "text-only": "noticeTextOnly", "paste-large": "noticePasteLarge",
  "paste-large-again": "noticePasteLargeAgain",
  // what the format painter has to say
  "painter-picked": "noticePainterPicked", "painter-kept": "noticePainterKept",
  "painter-style-set": "noticePainterStyle", "painter-no-word": "noticePainterNoWord",
  "picture-corners": "noticePictureCorners",
  "format-steps": "noticeUndoSteps",
};
const ERRORS = {
  "fence": "errorFence", "not-applied": "errorNotApplied", "plain-text": "errorPlainText", "not-ready": "errorNotReady",
  "bad-argument": "errorBadArgument", "command-failed": "errorCommandFailed", "not-restored": "errorNotRestored",
  "no-selection": "errorNoSelection", "no-block": "errorNoBlock", "no-clip": "errorNoClip",
  "not-pasted": "errorNotPasted", "no-format": "errorNoFormat", "no-picture": "errorNoPicture",
  "name-taken": "errorNameTaken", "not-together": "errorNotTogether",
  "not-in-list": "errorNotInList", "not-legal": "errorNotLegal", "first-item": "errorFirstItem",
  "too-deep-list": "errorListDepth", "no-previous": "errorNoPrevious", "not-numbered": "errorNotNumbered",
  "level": "errorLevel",
  "no-short-name": "errorNoShortName", "needs-window": "errorBlockNeedsWindow", "block-refused": "errorBlockRefused",
  "hidden-style": "errorHiddenStyle",
};

// The sentences for an answer {ok, steps, notice, error}, or for a list of warnings, as
// [name of the message, ...substitutions]; empty when there is nothing to say.
export function sentences(result) {
  if (!result) return [];
  const out = [];
  if (!result.ok && result.error) out.push([ERRORS[result.error] ?? "errorException"]);
  if (!result.ok && result.steps > 0) out.push(["noticePartial", result.steps]);
  for (const code of [result.notice, ...(result.warnings ?? [])]) {
    if (NOTICES[code]) out.push([NOTICES[code], result.steps]);
  }
  return out;
}

// Whether an answer needs the "!" on the button: the writer did not get what was asked for, or can see
// that something is missing. The other notices only wait in the panel.
const QUIET = new Set(["lists-typed", "hidden-removed", "picture-replaced", "picture-unsized", "border-removed", "content-removed", "html-size", "painter-picked", "format-steps"]);
export function needsMark(result) {
  if (!result) return false;
  return !result.ok || [result.notice, ...(result.warnings ?? [])].some((code) => Boolean(NOTICES[code]) && !QUIET.has(code));
}

// The compose windows the pinned panel has seen, the one that had the focus last at the end.
export function follower(ids = []) {
  let stack = [...ids];
  return {
    focus(id) { stack = [...stack.filter((x) => x !== id), id]; },
    remove(id) { stack = stack.filter((x) => x !== id); },
    current: () => stack.at(-1) ?? null,
  };
}
