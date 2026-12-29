/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// What the source window decides about text, lines, reports and stored values. No control of the
// page is touched here; locate() takes the window whose parser it uses.

// ---- stored values: storage.local "sourceView" and "sourceBounds" ----
export const FONT = Object.freeze({ least: 10, most: 28, step: 1, initial: 14 });
export const BOUNDS = Object.freeze({ width: 760, height: 560 });
const within = (v, least, most) => Number.isInteger(v) && v >= least && v <= most;

export function validPrefs(value) {
  return {
    fontSize: within(value?.fontSize, FONT.least, FONT.most) ? value.fontSize : FONT.initial,
    wrap: typeof value?.wrap === "boolean" ? value.wrap : true,
  };
}
export const fontStep = (size, by) => Math.min(FONT.most, Math.max(FONT.least, size + by * FONT.step));

export function validBounds(value) {
  const out = { ...BOUNDS };
  if (within(value?.width, 480, 3000)) out.width = value.width;
  if (within(value?.height, 360, 3000)) out.height = value.height;
  if (within(value?.left, -10000, 20000) && within(value?.top, -10000, 20000)) {
    out.left = value.left;
    out.top = value.top;
  }
  return out;
}

// ---- lines and places; lines and columns count from 1 ----
export function lineStarts(text) {
  const starts = [0];
  for (let n = text.indexOf("\n"); n >= 0; n = text.indexOf("\n", n + 1)) starts.push(n + 1);
  return starts;
}

// The index of the last value in the rising list that is not above `value`.
function lastAtMost(list, value) {
  let low = 0, high = list.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (list[mid] <= value) low = mid;
    else high = mid - 1;
  }
  return low;
}

export function positionAt(starts, offset) {
  const line = lastAtMost(starts, offset);
  return { line: line + 1, column: offset - starts[line] + 1 };
}

// A line or column outside the text is brought into it.
export function offsetAt(starts, length, line, column = 1) {
  const i = Math.min(starts.length, Math.max(1, Math.trunc(line) || 1)) - 1;
  const end = i + 1 < starts.length ? starts[i + 1] - 1 : length;
  return Math.min(end, starts[i] + Math.max(0, (Math.trunc(column) || 1) - 1));
}

// A line that is one row in any case: it is short, or plain enough to count its characters. Plain is
// what a monospaced font has itself: Latin, Greek and basic Cyrillic letters; another font may draw the
// rest wider. The soft hyphen (U+00AD) may break a line.
const PLAIN = /^[\x20-\x7e\u00a0-\u00ac\u00ae-\u017f\u0370-\u03ff\u0400-\u045f…“”‘’–—]*$/;
export const oneRow = (line, columns) => line.length * 2 <= columns || (line.length <= columns && PLAIN.test(line));

// The places of the lines in pixels, from the number of rows each takes.
export function heights(rows, lineHeight) {
  const tops = new Array(rows.length + 1);
  tops[0] = 0;
  for (let i = 0; i < rows.length; i += 1) tops[i + 1] = tops[i] + rows[i] * lineHeight;
  const count = rows.length;
  const at = (y) => Math.min(count - 1, lastAtMost(tops, Math.max(0, y)));
  return {
    count,
    total: tops[count],
    top: (line) => tops[Math.min(count, Math.max(1, line)) - 1],
    height: (line) => (rows[Math.min(count, Math.max(1, line)) - 1]) * lineHeight,
    // the lines that show between scrollTop and scrollTop + view, and a few more
    visible: (scrollTop, view, extra = 5) => ({
      first: Math.max(1, at(scrollTop) + 1 - extra),
      last: Math.min(count, at(scrollTop + view) + 1 + extra),
    }),
  };
}

// ---- Tab and Shift+Tab; each answers {from, to, insert, start, end}: what to replace, and the selection after ----
const INDENT = "  ";

function selectedLines(text, start, end) {
  const from = text.lastIndexOf("\n", start - 1) + 1;
  // a selection that ends at the start of a line does not take that line
  const last = end > start && text[end - 1] === "\n" ? end - 1 : end;
  const found = text.indexOf("\n", last);
  const to = found < 0 ? text.length : found;
  return { from: start === 0 ? 0 : from, to, lines: text.slice(start === 0 ? 0 : from, to).split("\n") };
}

export function indent(text, start, end) {
  if (start === end) return { from: start, to: end, insert: INDENT, start: start + INDENT.length, end: start + INDENT.length };
  const { from, to, lines } = selectedLines(text, start, end);
  // an empty line gets no white space
  const filled = lines.filter(Boolean).length;
  if (!filled) return null;
  return {
    from, to, insert: lines.map((line) => (line ? INDENT + line : line)).join("\n"),
    start: start === from || !lines[0] ? start : start + INDENT.length,
    end: end + INDENT.length * filled,
  };
}

export function outdent(text, start, end) {
  const { from, to, lines } = selectedLines(text, start, end);
  const removed = lines.map((line) => (line.startsWith(INDENT) ? 2 : line.startsWith(" ") ? 1 : 0));
  const total = removed.reduce((a, b) => a + b, 0);
  if (!total) return null;
  const newStart = Math.max(from, start - removed[0]);
  return {
    from, to, insert: lines.map((line, i) => line.slice(removed[i])).join("\n"),
    start: newStart, end: Math.max(newStart, end - total),
  };
}

// ---- find and replace ----
function pattern(query, matchCase) {
  return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), matchCase ? "gu" : "giu");
}

// The next match from `from` (backwards: the last one that ends at or before `from`), going round at
// the end: {start, end, wrapped}, or null.
export function find(text, query, { matchCase = false, from = 0, backwards = false } = {}) {
  if (!query) return null;
  const re = pattern(query, matchCase);
  const found = (m, wrapped) => ({ start: m.index, end: m.index + m[0].length, wrapped });
  if (!backwards) {
    re.lastIndex = from;
    let m = re.exec(text);
    if (m) return found(m, false);
    re.lastIndex = 0;
    m = re.exec(text);
    return m ? found(m, true) : null;
  }
  // Matches may overlap: the search below steps over those that start inside the one before.
  const latest = (m, limit) => {
    let best = m;
    for (let at = m.index + 1; at < limit;) {
      re.lastIndex = at;
      const next = re.exec(text);
      if (!next || next.index + next[0].length > limit) break;
      // inside a surrogate pair the search steps back
      if (next.index >= at) best = next;
      at = Math.max(at, next.index) + 1;
    }
    return best;
  };
  let before = null, last = null;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index + m[0].length <= from) before = m;
    else if (before) break;
    last = m;
  }
  if (before) return found(latest(before, from), false);
  return last ? found(latest(last, text.length), true) : null;
}

export function isMatch(piece, query, matchCase = false) {
  if (!query) return false;
  const m = pattern(query, matchCase).exec(piece);
  return !!m && m.index === 0 && m[0].length === piece.length;
}

// All matches at once, as one replacement: {from, to, insert, count}, or null.
export function replaceAll(text, query, by, matchCase = false) {
  if (!query) return null;
  const re = pattern(query, matchCase);
  let from = -1, done = 0, insert = "", count = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (from < 0) from = done = m.index;
    insert += text.slice(done, m.index) + by;
    done = m.index + m[0].length;
    count += 1;
  }
  return count ? { from, to: done, insert, count } : null;
}

// ---- counts ----
const STAND_IN = /…\[fold (\d+),/g;

export function counts(text, folds) {
  const used = new Set();
  for (const m of text.matchAll(STAND_IN)) used.add(Number(m[1]));
  const pictures = (folds ?? []).filter((f) => used.has(f.id) && /^data:image\//i.test(f.value)).length;
  let lines = 1;
  for (let n = text.indexOf("\n"); n >= 0; n = text.indexOf("\n", n + 1)) lines += 1;
  return { characters: text.length, lines, pictures };
}

// ---- what the engine says, as [name of the text, ...substitutions] ----
const TOO = [
  [/^more than \d+ characters/, "sourceWinTooChars"],
  [/^its stand-ins stand for/, "sourceWinTooFolded"],
  [/elements and comments$/, "sourceWinTooTags"],
  [/^elements nested/, "sourceWinTooDepth"],
  [/attributes on one element$/, "sourceWinTooAttributes"],
  [/white space characters in a row$/, "sourceWinTooSpace"],
  [/too complex$/, "sourceWinTooWork"],
];
const PROBLEMS = [
  [/^damaged stand-in: part of it is missing$/, "sourceWinProblemCut"],
  [/^damaged stand-in/, "sourceWinProblemDamaged"],
  [/^unknown stand-in: there is no fold (\d+)$/, "sourceWinProblemUnknown"],
  [/^a stand-in must be/, "sourceWinProblemMisplaced"],
  [/^there are (\d+) more problems/, "sourceWinProblemMore"],
  [/was moved/, "sourceWinProblemMoved"],
  [/(is missing|is not in the message any more)$/, "sourceWinProblemGone"],
  [/private use/, "sourceWinProblemPrivate"],
];

const lookUp = (table, key, other) => (Object.hasOwn(table, key) ? table[key] : other);

// The reason inside "the text is too large to apply: ..."; null when it is another message.
export function tooLarge(message) {
  const m = /^the (?:text|message) is too large to (?:apply|edit): (.*)$/.exec(message);
  if (!m) return null;
  return TOO.find(([re]) => re.test(m[1]))?.[1] ?? "sourceWinTooWork";
}

export function problemText(message) {
  const large = tooLarge(message);
  if (large) return ["sourceWinProblemTooLarge", { key: large }];
  for (const [re, name] of PROBLEMS) {
    const m = re.exec(message);
    if (m) return m[1] && /^\d+$/.test(m[1]) ? [name, m[1]] : [name];
  }
  return ["sourceWinProblemOther", message];
}

const WHY = {
  "scripts are not allowed in a message": "sourceWinWhyScript",
  "style sheets are dropped by many mail programs": "sourceWinWhySheet",
  "embedded pages are not allowed": "sourceWinWhyFrame",
  "embedded content is not allowed": "sourceWinWhyEmbed",
  "forms do not work in mail": "sourceWinWhyForm",
  "this element is not allowed; its text may stay": "sourceWinWhyElement",
  "comments are not sent": "sourceWinWhyComment",
  "it would turn your own text into a part of others": "sourceWinWhyMark",
  "hidden content is removed with its element": "sourceWinWhyHidden",
  "this style property or its value is not allowed": "sourceWinWhyStyle",
  "this attribute is not allowed": "sourceWinWhyAttribute",
  "it points to a file on this computer": "sourceWinWhyFile",
  "only pictures may be written into the message itself": "sourceWinWhyData",
  "it is not a full address": "sourceWinWhyRelative",
  "this kind of address is not allowed": "sourceWinWhyAddress",
  "not listed": "sourceWinWhyNotListed",
};

// An entry of `removed` as {what, where, why}.
export function removedTexts(r) {
  const what = {
    tag: ["sourceWinWhatTag", r.name],
    attribute: ["sourceWinWhatAttribute", r.name],
    style: ["sourceWinWhatStyle", r.name],
    address: ["sourceWinWhatAddress", r.name, r.value ?? ""],
    comment: ["sourceWinWhatComment"],
    mark: ["sourceWinWhatMark", r.name],
    hidden: ["sourceWinWhatHidden", r.name],
    more: ["sourceWinWhatMore", r.count],
  };
  return {
    what: lookUp(what, r.kind, ["sourceWinWhatTag", r.name]), where: whereText(r.where) ?? ["sourceWinWhereText"],
    why: [lookUp(WHY, r.why, "sourceWinWhyElement")],
  };
}

// The place "block 2: p > b “text”" that the engine gives, or null.
function whereText(given) {
  const block = /^block (\d+): (.*)$/s.exec(given ?? "");
  return block && ["sourceWinWhereBlock", block[1], block[2] === "between the blocks" ? { key: "sourceWinWhereBetween" } : block[2]];
}

const RULES = {
  "inline-only": "sourceWinRuleInlineOnly", "class-format": "sourceWinRuleClassFormat", "pt-sizes": "sourceWinRulePtSizes",
  "pt-spacing": "sourceWinRulePtSpacing", "pt-borders": "sourceWinRulePtBorders", "px-sizes": "sourceWinRulePxSizes",
  "margin-blocks": "sourceWinRuleMarginBlocks", "margin-negative": "sourceWinRuleMarginNegative",
  "margin-both": "sourceWinRuleMarginBoth", "box-on-cell": "sourceWinRuleBoxOnCell",
  "boxes-as-tables": "sourceWinRuleBoxesAsTables", "table-attrs": "sourceWinRuleTableAttrs",
  "cell-width": "sourceWinRuleCellWidth", "cell-font": "sourceWinRuleCellFont", "cell-bgcolor": "sourceWinRuleCellBgcolor",
  "img-size": "sourceWinRuleImgSize", "img-wrap": "sourceWinRuleImgWrap", "list-start": "sourceWinRuleListStart",
  "line-height-exact": "sourceWinRuleLineHeightExact", "word-ignored": "sourceWinRuleWordIgnored",
  "border-max": "sourceWinRuleBorderMax", "font-stack": "sourceWinRuleFontStack", "color-hex": "sourceWinRuleColorHex",
  "line-height-word": "sourceWinRuleLineHeightWord", "line-height-percent": "sourceWinRuleLineHeightPercent", "quote-style": "sourceWinRuleQuoteStyle", "table-side": "sourceWinRuleTableSide",
  "table-held": "sourceWinRuleTableHeld", "row-empty": "sourceWinRuleRowEmpty",
  "cell-own-font": "sourceWinRuleCellOwnFont", "picture-border": "sourceWinRulePictureBorder", "list-marker": "sourceWinRuleListMarker",
  "html-size": "sourceWinRuleHtmlSize", "address-local": "sourceWinRuleAddressLocal", "address-mail": "sourceWinRuleAddressMail", "data-cs": "sourceWinRuleDataCs",
  "mso-only": "sourceWinRuleMsoOnly", "ui-markup": "sourceWinRuleUiMarkup", "not-checked": "sourceWinRuleNotChecked",
};
export const ruleNames = () => Object.keys(RULES);

// A finding of the output check as {severity, rule, where}; where: null for the whole message.
export function lintText(finding) {
  if (finding.rule === "closed-tag") {
    return { severity: null, rule: ["sourceWinRuleClosedTag", finding.tag, finding.line, finding.column], where: null };
  }
  return {
    severity: finding.severity === "error" ? "sourceWinLintError" : "sourceWinLintWarning",
    rule: Object.hasOwn(RULES, finding.rule) ? [RULES[finding.rule]] : ["sourceWinRuleOther", finding.rule],
    where: whereText(finding.where),
  };
}

const PARTS = {
  quote: "sourceWinPartQuote", prefix: "sourceWinPartPrefix", forward: "sourceWinPartForward",
  signature: "sourceWinPartSignature", own: "sourceWinPartOwn",
};
export const partName = (part) => (part.holds ? "sourceWinPartHolds" : lookUp(PARTS, part.kind, "sourceWinPartHolds"));

const ERRORS = {
  "too-large": "sourceWinTooLargeRead", "no-own": "sourceWinErrorNoOwn", "plain-text": "sourceWinErrorPlainText",
  "not-ready": "sourceWinErrorNotReady", "not-applied": "sourceWinErrorNotApplied",
  "not-restored": "sourceWinErrorNotRestored", "bad-argument": "sourceWinErrorBadArgument",
  "part-too-large": "sourceWinErrorPartTooLarge", "too-many-places": "sourceWinErrorTooManyPlaces",
  "refused": "sourceWinErrorRefused", "command-failed": "sourceWinErrorFailed", "bad-answer": "sourceWinErrorBadAnswer",
  "late": "sourceWinErrorLate", "stopped": "sourceWinErrorStopped", "hidden-style": "errorHiddenStyle",
};
export const errorName = (code) => lookUp(ERRORS, code, "sourceWinErrorFailed");

// ---- the place in the text of what the engine lists ----
const RAW = new Set(["iframe", "noembed", "noframes", "script", "style", "textarea", "title", "xmp"]);

// The start tag at `from` (behind its name): {end: the offset of its ">", attributes: [{name, at, from, to}]},
// from and to: of the value, without its quotes.
function readTag(text, from) {
  const attributes = [];
  let i = from;
  const skip = () => { while (i < text.length && /[\s/]/.test(text[i])) i += 1; };
  for (skip(); i < text.length && text[i] !== ">"; skip()) {
    const at = i;
    i += 1;
    while (i < text.length && !/[\s/>=]/.test(text[i])) i += 1;
    const one = { name: text.slice(at, i).toLowerCase(), at, from: i, to: i };
    let j = i;
    while (j < text.length && /\s/.test(text[j])) j += 1;
    if (text[j] === "=") {
      i = j + 1;
      while (i < text.length && /\s/.test(text[i])) i += 1;
      const quote = text[i] === "\"" || text[i] === "'" ? text[i] : null;
      if (quote) {
        one.from = i + 1;
        const end = text.indexOf(quote, i + 1);
        one.to = end < 0 ? text.length : end;
        i = one.to + 1;
      } else {
        one.from = i;
        while (i < text.length && !/[\s>]/.test(text[i])) i += 1;
        one.to = i;
      }
    }
    attributes.push(one);
  }
  return { end: Math.min(i, text.length), attributes };
}

// The offsets of the start tags of the text: [offset, offset after the name].
function tagStarts(text) {
  const lower = text.toLowerCase(), out = [], name = /<([A-Za-z][^\s/>]*)/y;
  for (let i = text.indexOf("<"); i >= 0; i = text.indexOf("<", i + 1)) {
    if (text.startsWith("<!--", i)) {
      const end = text.indexOf("-->", i + 4);
      if (end < 0) break;
      i = end + 2;
      continue;
    }
    name.lastIndex = i;
    const m = name.exec(text);
    if (!m) continue;
    out.push([i, i + m[0].length]);
    let j = readTag(text, i + m[0].length).end;
    if (RAW.has(m[1].toLowerCase())) {
      const end = lower.indexOf(`</${m[1].toLowerCase()}`, j);
      j = end < 0 ? text.length : end - 1;
    }
    i = j;
  }
  return out;
}

const MARK = "data-cs-source-at";
const shows = (node) => node.nodeType === 1 || (node.nodeType === 3 && /[^ \t\r\n\f]/.test(node.data));

// The offset in the text of what an entry of `removed` or `lint` speaks of, or null. The text is parsed
// once more, in a document where nothing loads or runs, with the offset of each start tag on its element.
export function locate(window, text, entry) {
  const block = /^block (\d+): (.*)$/s.exec(entry.where ?? "");
  if (!block) return null;
  let marked = "", done = 0;
  for (const [at, after] of tagStarts(text)) {
    marked += `${text.slice(done, after)} ${MARK}="${at}"`;
    done = after;
  }
  marked += text.slice(done);
  const doc = new window.DOMParser().parseFromString(`<!DOCTYPE html><body><template>${marked}`, "text/html");
  const holder = doc.querySelector("template");
  if (!holder) return null;
  const nodes = [...holder.content.childNodes];

  // a comment stands in the text as it stands in the DOM; which of equal ones, tells its number
  const comments = [];
  const offsetOfComment = (list) => {
    const wanted = (entry.value ?? "").replace(/…$/, "");
    const node = list.find((n) => n.data.replace(/\s+/g, " ").trim().startsWith(wanted));
    if (!node) return null;
    if (!comments.length) {
      const walk = doc.createTreeWalker(holder.content, 128);
      while (walk.nextNode()) comments.push(walk.currentNode);
    }
    let at = -1;
    for (const n of comments) {
      if (n.data === node.data) at = text.indexOf(`<!--${node.data}`, at + 1);
      if (n === node) break;
    }
    return at < 0 ? null : at;
  };
  const isComment = (n) => n.nodeType === 8;
  if (block[2] === "between the blocks") {
    // the number counts the blocks before the comment, or that one more
    const near = [[], []];
    let number = 0;
    for (const node of nodes) {
      if (shows(node)) number += 1;
      else if (isComment(node)) near[Number(block[1]) - 1 - number]?.push(node);
    }
    return offsetOfComment(near.flat());
  }

  const top = nodes.filter(shows)[Number(block[1]) - 1];
  if (!top) return null;
  const offsetOf = (el) => {
    for (let n = el; n && n.nodeType === 1; n = n.parentNode) {
      if (n.hasAttribute(MARK)) return Number(n.getAttribute(MARK));
    }
    return null;
  };
  const cut = block[2].indexOf(" “");
  const path = (cut < 0 ? block[2] : block[2].slice(0, cut)).split(" > ");
  const shown = cut < 0 ? "" : block[2].slice(cut + 2).replace(/…?”$/, "");
  let found = top.nodeType === 1 && top.localName === path[0] ? [top] : [];
  const inner = (el) => [...(el.content ?? el).children];
  for (const name of path.slice(1)) found = found.flatMap((el) => inner(el).filter((c) => c.localName === name));
  if (!found.length) return top.nodeType === 1 ? offsetOf(top) : null;
  if (entry.kind === "comment") {
    const at = offsetOfComment(found.flatMap((el) => [...(el.content ?? el).childNodes].filter(isComment)));
    return at ?? offsetOf(found[0]);
  }

  // the place of an attribute, or of a property in a style, inside the start tag
  const inTag = (at) => {
    const name = String(entry.name ?? "").toLowerCase();
    const { attributes } = readTag(text, at + /^<[^\s/>]*/.exec(text.slice(at, at + 200))[0].length);
    const one = attributes.find((a) => a.name === (entry.kind === "style" ? "style" : name));
    if (!one || entry.kind !== "style") return one?.at ?? null;
    let from = one.from;
    for (const piece of text.slice(one.from, one.to).split(";")) {
      const lead = piece.length - piece.trimStart().length;
      if (piece.slice(0, Math.max(0, piece.indexOf(":"))).trim().toLowerCase() === name) return from + lead;
      from += piece.length + 1;
    }
    return null;
  };
  const special = ["attribute", "address", "style"].includes(entry.kind);
  const places = found.map((el) => ({ el, at: offsetOf(el) })).filter((p) => p.at !== null)
    .map((p) => ({ ...p, inside: special ? inTag(p.at) : null }));
  const reads = ({ el }) => el.textContent.replace(/\s+/g, " ").trim().startsWith(shown);
  const fits = ({ inside }) => !special || inside !== null;
  const best = places.find((p) => fits(p) && reads(p)) ?? places.find(fits) ?? places[0];
  return best ? best.inside ?? best.at : null;
}

// ---- answers of the compose side ----
// An answer of the compose side is checked whole before anything of it is used: a copy with the known
// fields, {ok: false, error: "not-ready"} for no answer, or {ok: false, error: "bad-answer"}.
const isText = (v) => typeof v === "string";
const isBoolean = (v) => typeof v === "boolean";
const isCount = (v) => Number.isInteger(v) && v >= 0;
const maybe = (is) => (v) => v === undefined || is(v);
const FOLD = { id: isCount, standIn: isText, value: isText };
const PART = { kind: isText, readOnly: isBoolean, edited: isBoolean, holds: maybe(isBoolean), blocks: maybe(isCount), excerpt: maybe(isText), empty: maybe(isBoolean) };
const PROBLEM = { line: isCount, column: isCount, message: isText };
const REMOVED = {
  kind: isText, name: isText, where: isText, why: isText, count: maybe(isCount), value: (v) => v === undefined || v === null || isText(v),
};
const shaped = (shape) => (v) => !!v && typeof v === "object" && Object.entries(shape).every(([name, is]) => is(v[name]));
const listOf = (is) => (v) => Array.isArray(v) && v.length < 1e6 && Array.from(v).every(is);
const copy = (shape, v) => Object.fromEntries(Object.keys(shape).filter((name) => v[name] !== undefined).map((name) => [name, v[name]]));
const copies = (shape, list) => list.map((v) => copy(shape, v));
const WHERE = { kind: isText, excerpt: isText };
const REFUSAL = {
  error: isText, steps: maybe(isCount), problems: maybe(listOf(shaped(PROBLEM))), removed: maybe(listOf(shaped(REMOVED))), fence: maybe(listOf(isText)),
  where: maybe(shaped(WHERE)), size: maybe(isCount), limit: maybe(isCount),
};
const STATE = {
  at: maybe(isCount), text: isText, folds: listOf(shaped(FOLD)), parts: listOf(shaped(PART)), addresses: listOf(isText),
  token: (v) => v !== undefined, part: (v) => v === undefined || v === "same-part" || v === "other",
};

export function readAnswer(answer, { cs, scope }) {
  const bad = { ok: false, error: "bad-answer" };
  if (!answer || typeof answer !== "object") return { ok: false, error: "not-ready" };
  try {
    if (answer.ok === false && shaped(REFUSAL)(answer)) {
      const out = { ok: false, ...copy(REFUSAL, answer) };
      if (out.problems) out.problems = copies(PROBLEM, out.problems);
      if (out.removed) out.removed = copies(REMOVED, out.removed);
      if (out.where) out.where = copy(WHERE, out.where);
      return out;
    }
    if (answer.ok !== true || !shaped(STATE)(answer) || (answer.scope !== undefined && answer.scope !== scope)) return bad;
    if (cs === "source.read" ? answer.token === null : !isCount(answer.steps)) return bad;
    return {
      ok: true, ...copy(STATE, answer), folds: copies(FOLD, answer.folds), parts: copies(PART, answer.parts),
      ...(cs === "source.read" ? {} : { steps: answer.steps }),
    };
  } catch {
    return bad;
  }
}
