/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.legal: legal numbering (1., 1.1., 1.1.1.) as typed text. A numbered paragraph is a <p>,
// <div> or heading whose number stands in <span data-cs-num>; it has a hanging indent. Every
// function changes a detached copy in place and counts the numbers of the whole copy again.
// Quotes, forwarded messages, signatures and list items are never touched. Nothing here throws:
// what cannot be done is refused with a reason.
// The rules are listed in docs/legal-numbering.md. Needs engine/css-text.js and
// engine/output-rules.js loaded first.
(function (CS) {
  "use strict";

  const MAX_LEVEL = 9;
  const MAX_NUMBER = 100000;
  // The highest number adopt() takes for one: above it stands a year or a quantity.
  const MAX_TYPED = 999;
  // Elements inside each other. A copy that is deeper is refused.
  const MAX_DEPTH = 500;
  // What a marker may ask for as the indent before numbering, in pt.
  const MAX_INDENT = 400;
  // A longer text behind "Article 3" is a sentence, not a title.
  const MAX_TITLE = 100;
  // Left indent and hanging indent of each level in pt: those of Word's 1 / 1.1 / 1.1.1 list.
  const INDENTS = [
    [18, 18], [39.6, 21.6], [61.2, 25.2], [86.4, 32.4], [111.6, 39.6], [136.8, 46.8], [162, 54],
    [187.2, 61.2], [216, 72],
  ];
  // The name a caller gives a scheme, and the one kept in the marker.
  const SCHEMES = { "1.1.1.": "dot", "1.1.1": "plain", article: "art" };
  const NAMES = { dot: "1.1.1.", plain: "1.1.1", art: "article" };
  const ARTICLE = "Article";
  const PARAGRAPH = /^(p|div|h[1-6])$/;
  const HEADING = /^h[1-6]$/;
  const BLOCK = /^(address|blockquote|body|caption|center|dd|div|dt|h[1-6]|li|p|pre|td|th)$/;
  // One of these inside a paragraph makes it a container.
  const INNER = /^(address|blockquote|center|div|dl|h[1-6]|ol|p|pre|table|ul)$/;
  const LIST = /^(li|ol|ul)$/;
  // Numbering in one of these is apart from the numbering around it.
  const SCOPE = /^(td|th|blockquote|caption|body)$/;
  const SPAN = "span[data-cs-num]";
  // The third to ninth level of the (a)(i) form.
  const BRACKETS = ["a", "i", "A", "I", "a", "i", "A"];
  const SIDES = ["top", "right", "bottom", "left"];

  const fail = (reason) => ({ ok: false, reason, items: [] });
  // touched: every paragraph that changed, also those that only got another number.
  const done = (items, touched, warnings = []) => ({
    ok: true, reason: null, items, touched: [...new Set([...items, ...touched])], warnings: [...new Set(warnings)],
  });

  // ---- finding ----------------------------------------------------------------

  const isElement = (value) => value?.nodeType === 1 && typeof value.getAttribute === "function";
  const isRoot = (value) => isElement(value) || ([9, 11].includes(value?.nodeType) && "firstChild" in value);

  function rootOf(element) {
    let node = element;
    while (node.parentElement) node = node.parentElement;
    return node;
  }

  // What an element is for the ones inside it. here: the same for the element itself.
  //   shut     in a list, a quote, a forwarded message or a signature
  //   inNumber in a number span
  //   scope    the cell or quote that is counted by itself
  //   open     the nearest <p>, <div> or heading; holder: the same when no other block is between
  function enter(element, here, found) {
    const name = element.localName;
    const inside = { ...here };
    if (LIST.test(name) || element.matches(CS.out.fenced)) inside.shut = true;
    if (INNER.test(name) && here.open) here.open.whole = false;
    if (SCOPE.test(name)) inside.scope = element;
    if (PARAGRAPH.test(name)) {
      const record = {
        el: element, scope: here.scope, fit: !inside.shut && !here.inNumber, whole: true, spans: [], info: null, level: 1,
      };
      found.set(element, record);
      inside.open = record;
      inside.holder = record;
    } else if (BLOCK.test(name)) {
      inside.holder = null;
    } else if (name === "span" && element.hasAttribute("data-cs-num")) {
      if (!here.inNumber) here.holder?.spans.push(element);
      inside.inNumber = true;
    }
    return inside;
  }

  // Every <p>, <div> and heading of root, in document order: a Map from the element to
  // { el, scope, fit, whole, spans, info, level }. null when the elements are nested too deep.
  function survey(root) {
    const up = root.parentElement ?? null;
    let depth = 0;
    for (let node = up; node; node = node.parentElement) {
      depth += 1;
      if (depth > MAX_DEPTH) return null;
    }
    const found = new Map();
    const stack = [{
      shut: !!up?.closest(`li, ol, ul, ${CS.out.fenced}`),
      inNumber: !!up?.closest(SPAN),
      scope: up?.closest("td, th, blockquote, caption, body") ?? root,
      open: null,
      holder: null,
    }];
    let node = root;
    while (node) {
      const here = stack.at(-1);
      const inside = node.nodeType === 1 ? enter(node, here, found) : here;
      if (node.firstChild) {
        if (depth + stack.length > MAX_DEPTH) return null;
        stack.push(inside);
        node = node.firstChild;
      } else {
        while (node !== root && !node.nextSibling) {
          node = node.parentNode;
          stack.pop();
        }
        node = node === root ? null : node.nextSibling;
      }
    }
    for (const record of found.values()) {
      if (record.spans.length) record.info = readInfo(record.spans[0]);
    }
    return found;
  }

  // A paragraph that can have a number, and one that has it.
  const isUsable = (record) => record.fit && record.whole;
  const isNumbered = (record) => isUsable(record) && record.spans.length > 0;
  const usable = (found) => [...found.values()].filter(isUsable);

  function isItem(element) {
    const record = isElement(element) ? survey(element)?.get(element) : null;
    return !!record && isNumbered(record);
  }

  const listOf = (elements) => {
    if (elements?.nodeType) return [elements];
    return typeof elements?.[Symbol.iterator] === "function" ? [...elements] : [];
  };

  // The records of the elements that pass `test`, each once, and all paragraphs of their tree:
  // { all, chosen }, or { reason }. The elements have to be in one tree.
  function pick(elements, test) {
    const asked = [...new Set(listOf(elements))].filter((one) => isElement(one) && PARAGRAPH.test(one.localName));
    if (asked.length === 0) return { reason: "selection" };
    const found = survey(rootOf(asked[0]));
    if (!found) return { reason: "too-deep" };
    if (!asked.every((one) => found.has(one))) return { reason: "selection" };
    const chosen = asked.map((one) => found.get(one)).filter(test);
    return chosen.length ? { all: usable(found), chosen } : { reason: "selection" };
  }

  // ---- the marker -------------------------------------------------------------

  const clampLevel = (n) => Math.min(MAX_LEVEL, Math.max(1, n));
  const clampNumber = (n) => Math.min(MAX_NUMBER, n);

  // An indent as a marker keeps it: in pt where it can be read, else em, rem, ex, ch or % as
  // written. null for what cannot be kept or is out of range.
  function keepable(value, low = 0) {
    const text = String(value ?? "").trim().toLowerCase();
    if (text === "auto") return low < 0 ? null : text;
    const points = CS.cssText.toPt(text);
    if (points !== null) return points >= low && points <= MAX_INDENT ? CS.cssText.fmtPt(points) : null;
    const m = /^([+-]?(?:\d{1,3}(?:\.\d{1,9})?|\.\d{1,9}))(em|rem|ex|ch|%)$/.exec(text);
    if (!m) return null;
    const number = Number(Number(m[1]).toFixed(3));
    const most = m[2] === "%" ? 100 : 40;
    return number >= (low < 0 ? -most : 0) && number <= most ? `${number}${m[2]}` : null;
  }

  // data-cs-num is a list of words: l2 (level), dot|plain|art (scheme), ai (the (a)(i) form), d
  // (first level with a dot), g (the space behind the number is as it was typed), wArticle (the
  // word before the number), r3 or r2.1 (restart), n1.1. (the number as written), m36pt and
  // i-18pt (the indent before), t0pt and b0pt (the space above and below that numbering added).
  function readInfo(span) {
    const info = {
      level: null, scheme: null, ai: false, d: false, g: false, w: null, restart: null, number: null,
      m: null, i: null, t: null, b: null,
    };
    const value = (span.getAttribute("data-cs-num") || "").slice(0, 300).trim();
    // A bare number, as another writer of the marker may leave it.
    if (/^\d+(\.\d+)*\.?$/.test(value)) {
      info.number = value;
      info.level = clampLevel(value.replace(/\.$/, "").split(".").length);
      return info;
    }
    for (const word of value.split(/\s+/)) {
      let m;
      if ((m = /^l([1-9])$/.exec(word))) info.level = Number(m[1]);
      else if (Object.hasOwn(NAMES, word)) info.scheme = word;
      else if (word === "ai") info.ai = true;
      else if (word === "d") info.d = true;
      else if (word === "g") info.g = true;
      else if ((m = /^w(\p{L}{2,20})$/u.exec(word))) info.w = m[1];
      else if ((m = /^r(\d{1,6}(?:\.\d{1,6}){0,8})$/.exec(word))) info.restart = m[1].split(".").map((n) => clampNumber(Number(n)));
      else if ((m = /^n([0-9A-Za-z.()]{1,80})$/.exec(word))) info.number = m[1];
      else if ((m = /^([mitb])(-?[\d.]{1,9}(?:[a-z]{2,3}|%)|auto)$/.exec(word))) {
        info[m[1]] = keepable(m[2], m[1] === "i" ? -MAX_INDENT : 0);
      }
    }
    return info;
  }

  // Whether the marker was another one before.
  function writeInfo(span, info) {
    const words = [
      info.level && `l${info.level}`, info.scheme, info.ai && "ai", info.d && "d", info.g && "g",
      info.w && `w${info.w}`, info.restart && `r${info.restart.join(".")}`, info.number && `n${info.number}`,
      ...["m", "i", "t", "b"].map((name) => info[name] && `${name}${info[name]}`),
    ];
    const value = words.filter(Boolean).join(" ");
    if (span.getAttribute("data-cs-num") === value) return false;
    span.setAttribute("data-cs-num", value);
    return true;
  }

  // ---- counting ---------------------------------------------------------------

  // The numbered paragraphs, as the runs that are counted by themselves. A heading without a
  // number ends the run of its cell or quote; so does a restart mark at level 1.
  function runsOf(records) {
    const runs = [];
    const open = new Map();
    for (const record of records) {
      if (record.spans.length === 0) {
        if (HEADING.test(record.el.localName)) open.delete(record.scope);
        continue;
      }
      let run = open.get(record.scope);
      if (!run || (record.info.restart && (record.info.level ?? 1) === 1)) {
        run = [];
        runs.push(run);
        open.set(record.scope, run);
      }
      run.push(record);
    }
    return runs;
  }

  // What all items of a run share: the form that most of them have, of two equal ones that of the
  // first item. Levels that are not said are those of the item before.
  function look(run) {
    let level = 1;
    const forms = new Map();
    for (const item of run) {
      const { info } = item;
      level = info.level ?? level;
      item.level = level;
      if (!info.scheme) continue;
      const key = `${info.scheme} ${info.ai} ${info.d}`;
      const form = forms.get(key) ?? { count: 0, scheme: info.scheme, ai: info.ai, d: info.d };
      form.count += 1;
      forms.set(key, form);
    }
    let best = null;
    for (const form of forms.values()) if (!best || form.count > best.count) best = form;
    return best ?? { scheme: "dot", ai: run.some((item) => item.info.ai), d: run.some((item) => item.info.d) };
  }

  // The counters after one more item of this level. null stands for a level that has no item yet:
  // it is shown as 1 and does not count as an item.
  function step(counters, level, restart) {
    const next = Array.from({ length: level }, (_, i) => counters[i] ?? null);
    const last = level - 1;
    if (restart && restart.length > 1) {
      for (let i = 0; i < level; i += 1) next[i] = restart[i] ?? next[i];
      next[last] ??= 1;
    } else if (restart) [next[last]] = restart;
    else next[last] = next[last] === null ? 1 : clampNumber(next[last] + 1);
    return next;
  }

  const shown = (counters) => counters.map((n) => n ?? 1);

  function letters(n) {
    if (n < 1) return String(n);
    const c = String.fromCharCode(97 + ((n - 1) % 26));
    return c.repeat(Math.min(Math.floor((n - 1) / 26) + 1, 10));
  }

  function roman(n) {
    if (n < 1 || n > 3999) return String(n);
    const parts = [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"],
      [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]];
    let rest = n;
    let out = "";
    for (const [value, sign] of parts) {
      while (rest >= value) {
        out += sign;
        rest -= value;
      }
    }
    return out;
  }

  // The number of an item without the word "Article".
  function numberText(counters, level, { scheme, ai, d }) {
    if (ai && level >= 3) {
      const form = BRACKETS[level - 3];
      const text = form.toLowerCase() === "a" ? letters(counters[level - 1]) : roman(counters[level - 1]);
      return `(${form === form.toLowerCase() ? text : text.toUpperCase()})`;
    }
    const path = shown(counters).join(".");
    if (scheme === "dot") return `${path}.`;
    if (scheme === "art") return path;
    return d && level === 1 ? `${path}.` : path;
  }

  const spacer = (level) => (level === 1 ? "\u00a0\u00a0 " : "\u00a0 ");

  // ---- the text of the number --------------------------------------------------

  const textNodes = (element) => {
    const walker = element.ownerDocument.createTreeWalker(element, 4);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  };

  function deleteRange(element, from, to) {
    let at = 0;
    for (const node of textNodes(element)) {
      const length = node.data.length;
      const a = Math.max(0, from - at);
      const b = Math.min(length, to - at);
      if (b > a) node.deleteData(a, b - a);
      at += length;
    }
  }

  const isSpace = (c) => c !== undefined && /\s/.test(c);

  // Where the number stands in the text of its span: { from, to, gap }, gap the space behind it.
  // Only the number that the marker says was written counts, and only when it is set off by the
  // space numbering writes or is all there is: any other text was typed by the writer, however
  // much it looks like a number. null when it is not there.
  function locate(text, info) {
    const { number, w } = info;
    if (!number) return null;
    // The space behind the number, of which numbering writes at most three characters.
    const endOfGap = (end) => {
      let at = end;
      while (isSpace(text[at]) && (info.g || at < end + 3)) at += 1;
      return at;
    };
    // The start of the word before the number, when it is the one that was written.
    const withWord = (at) => {
      if (!w) return at;
      let end = at;
      while (end > 0 && isSpace(text[end - 1])) end -= 1;
      return end < at && text.slice(0, end).endsWith(w) ? end - w.length : at;
    };
    const spot = (from, at) => {
      const to = endOfGap(at + number.length);
      return { from, to, gap: text.slice(at + number.length, to) };
    };

    // At the start, where it was written.
    let start = 0;
    while (isSpace(text[start])) start += 1;
    let at = start;
    if (w && text.startsWith(w, start) && isSpace(text[start + w.length])) {
      at = start + w.length;
      while (isSpace(text[at])) at += 1;
    }
    if (text.startsWith(number, at)) {
      const first = spot(0, at);
      if (first.gap !== "" || first.to === text.length) return first;
    }
    // Further on, behind something that was typed: the last one.
    for (at = text.lastIndexOf(number); at > 0; at = text.lastIndexOf(number, at - 1)) {
      const found = spot(withWord(at), at);
      const setOff = info.g ? found.gap !== "" : found.gap.includes("\u00a0");
      if (setOff && !/[0-9.]/.test(text[at - 1])) return found;
    }
    return null;
  }

  const hasContent = (node) => node.textContent !== "" || !!node.querySelector?.("br, img");

  // Takes the number out of a span and puts what else was typed into it behind the span. With
  // label the span stays and gets that text, without it the span goes.
  function rewrite(span, info, label) {
    // Number spans inside, from the innermost one.
    for (const inner of [...span.querySelectorAll(SPAN)].reverse()) rewrite(inner, readInfo(inner), null);
    const found = locate(span.textContent, info);
    if (found) deleteRange(span, found.from, found.to);
    if (hasContent(span)) {
      // Keeps the look of the span for what was typed into it.
      let rest;
      if (span.getAttribute("style")) {
        rest = span.cloneNode(false);
        rest.removeAttribute("data-cs-num");
        rest.removeAttribute("id");
        rest.append(...span.childNodes);
      } else {
        rest = span.ownerDocument.createDocumentFragment();
        rest.append(...span.childNodes);
      }
      span.after(rest);
    }
    if (label === null) span.remove();
    else span.textContent = label;
  }

  // Whether text, a picture or a line break of the paragraph stands before the span.
  function isBehind(block, span) {
    const walker = block.ownerDocument.createTreeWalker(block, 5);
    for (let node = walker.nextNode(); node && node !== span; node = walker.nextNode()) {
      if (node.nodeType === 3 ? node.data.trim() !== "" : /^(br|img)$/.test(node.localName)) return true;
    }
    return false;
  }

  // ---- renumbering -------------------------------------------------------------

  // Writes the number of one item when it is another one. Whether the text changed.
  function writeNumber(item, word, number) {
    const { info } = item;
    const [span] = item.spans;
    const text = span.textContent;
    const nested = !!span.querySelector(SPAN);
    const found = info.g ? locate(text, info) : null;
    // A number that was typed keeps its space as long as nothing else is in the span.
    const asTyped = !!found && found.from === 0 && found.to === text.length;
    info.g = asTyped;
    if (asTyped && !nested && info.number === number && info.w === word) return false;
    const label = `${word ? `${word} ` : ""}${number}${(asTyped && found.gap) || spacer(item.level)}`;
    if (text === label && !nested) return false;
    rewrite(span, info, label);
    return true;
  }

  // Counts every run again and writes the numbers that differ. The paragraphs that changed.
  function count(records, opts = {}) {
    const changed = [];
    for (const run of runsOf(records)) {
      const form = look(run);
      const word = run.find((item) => item.level === 1 && item.info.w)?.info.w ?? opts.word ?? ARTICLE;
      let counters = [];
      for (const item of run) {
        const { el, info, level } = item;
        const [span, ...extra] = item.spans;
        counters = step(counters, level, info.restart);
        const number = numberText(counters, level, form);
        const own = form.scheme === "art" && level === 1 ? info.w ?? word : null;
        let touched = writeNumber(item, own, number);
        // The number stands at the start; typing or joining paragraphs can leave it further on.
        if (isBehind(el, span)) {
          el.prepend(span);
          touched = true;
        }
        // A second number in one paragraph, left over when two were joined.
        for (const one of extra) {
          rewrite(one, readInfo(one), null);
          touched = true;
        }
        item.spans = [span];
        // An item that came from a run of another form: "Article 1" has no indent, "1." has one.
        const moved = info.scheme && level === 1 && (info.scheme === "art") !== (form.scheme === "art");
        Object.assign(info, { level, scheme: form.scheme, ai: form.ai, d: form.d, w: own, number });
        if (writeInfo(span, info)) touched = true;
        if (moved) indent(item, opts, []);
        if (touched || moved) changed.push(el);
      }
    }
    return changed;
  }

  // Counts again after items were inserted, deleted or moved: { ok, reason, items, changed },
  // items the paragraphs that changed, changed how many they are. opts: { word, spacing }.
  function renumber(root, opts) {
    const refuse = (reason) => ({ ...fail(reason), changed: 0 });
    if (!isRoot(root)) return refuse("selection");
    if (!options(opts ?? {})) return refuse("value");
    const found = survey(root);
    if (!found) return refuse("too-deep");
    const items = count(usable(found), opts ?? {});
    return { ok: true, reason: null, items, changed: items.length };
  }

  // ---- indents -----------------------------------------------------------------

  const styleOf = (element) => element.getAttribute("style") || "";

  function marginsOf(element) {
    const sides = {};
    for (const { name, value } of CS.cssText.parseDecls(styleOf(element))) {
      if (name === "margin") {
        const t = CS.cssText.splitValue(value);
        const four = [t[0], t[1] ?? t[0], t[2] ?? t[0], t[3] ?? t[1] ?? t[0]];
        SIDES.forEach((side, i) => {
          sides[side] = four[i];
        });
      } else if (name.startsWith("margin-") && SIDES.includes(name.slice(7))) {
        sides[name.slice(7)] = value;
      }
    }
    return sides;
  }

  const sideOf = (element) => (
    element.getAttribute("dir") === "rtl" || CS.cssText.getProp(styleOf(element), "direction") === "rtl"
      ? "right" : "left");

  // A margin in pt, not below 0, or as written when it cannot be read.
  function plainMargin(value) {
    const points = CS.cssText.toPt(value);
    return points === null ? value : CS.cssText.fmtPt(Math.min(9999, Math.max(0, points)));
  }

  // Writes the four margins and text-indent; what is null is left out.
  function writeIndent(element, sides, textIndent) {
    const none = { margin: null, "text-indent": null };
    const wanted = {};
    for (const one of SIDES) {
      none[`margin-${one}`] = null;
      if (sides[one] !== undefined && sides[one] !== null) wanted[`margin-${one}`] = plainMargin(sides[one]);
    }
    if (textIndent !== null) wanted["text-indent"] = textIndent;
    const style = CS.cssText.setProps(CS.cssText.setProps(styleOf(element), none), wanted);
    if (style === "") element.removeAttribute("style");
    else element.setAttribute("style", style);
  }

  // The space above and below that a paragraph without own margins shows, as the caller says.
  // Without that a <div> has none; for the others 0 is written and the answer has a warning.
  function spacingOf(element, { spacing }, warnings) {
    const given = spacing instanceof Map ? spacing.get(element) : spacing;
    if (given) return { top: CS.cssText.fmtPt(given.before), bottom: CS.cssText.fmtPt(given.after) };
    if (element.localName !== "div") warnings.push("spacing");
    return { top: "0pt", bottom: "0pt" };
  }

  // The hanging indent of the level of an item. A margin needs a top and a bottom value in a mail.
  function indent(item, opts, warnings) {
    const { el, info } = item;
    const [left, hang] = info.scheme === "art" && item.level === 1 ? [0, 0] : INDENTS[item.level - 1];
    const sides = marginsOf(el);
    if (sides.top === undefined || sides.bottom === undefined) {
      const room = spacingOf(el, opts, warnings);
      for (const [side, name] of [["top", "t"], ["bottom", "b"]]) {
        if (sides[side] !== undefined) continue;
        sides[side] = room[side];
        info[name] = room[side];
      }
      writeInfo(item.spans[0], info);
    }
    sides[sideOf(el)] = CS.cssText.fmtPt(left);
    writeIndent(el, sides, hang ? `-${CS.cssText.fmtPt(hang)}` : "0pt");
  }

  // The indent before numbering, and the space above and below when it is still what was added.
  function unindent(element, info) {
    let sides = marginsOf(element);
    const added = [["top", info.t], ["bottom", info.b]].filter(([, value]) => value !== null);
    if (added.every(([side, value]) => sides[side] === value)) for (const [side] of added) delete sides[side];
    // A marker that does not say what was added: a margin needs a top and a bottom value.
    if (info.m !== null && added.length === 0) sides = { ...sides, top: sides.top ?? "0pt", bottom: sides.bottom ?? "0pt" };
    sides[sideOf(element)] = info.m;
    writeIndent(element, sides, info.i);
  }

  // ---- operations ----------------------------------------------------------------

  const inRange = (n, low, high) => Number.isFinite(n) && n >= low && n <= high;
  const isSpacing = (value) => inRange(value?.before, 0, MAX_INDENT) && inRange(value?.after, 0, MAX_INDENT);

  function options({ level, scheme, restart, word, spacing }) {
    if (word !== undefined && !(typeof word === "string" && /^\p{L}{2,20}$/u.test(word))) return false;
    if (level !== undefined && !(Number.isInteger(level) && level >= 1 && level <= MAX_LEVEL)) return false;
    if (scheme !== undefined && !(typeof scheme === "string" && Object.hasOwn(SCHEMES, scheme))) return false;
    if (spacing !== undefined && !(spacing instanceof Map ? [...spacing.values()] : [spacing]).every(isSpacing)) return false;
    return restart === undefined || (Number.isInteger(restart) && restart >= 0 && restart <= MAX_NUMBER);
  }

  function addSpan(item, warnings) {
    const { el } = item;
    const span = el.ownerDocument.createElement("span");
    const margin = marginsOf(el)[sideOf(el)] ?? null;
    const hang = CS.cssText.getProp(styleOf(el), "text-indent");
    item.info = readInfo(span);
    item.info.m = keepable(margin);
    item.info.i = keepable(hang, -MAX_INDENT);
    if ((margin !== null && item.info.m === null) || (hang !== null && item.info.i === null)) warnings.push("indent");
    item.spans = [span];
    el.prepend(span);
  }

  const elementsOf = (items) => items.map((item) => item.el);

  // Numbers the paragraphs, or changes those that have a number already.
  // opts: { level, scheme: "1.1.1." | "1.1.1" | "article", alpha, restart, word, spacing }. A
  // scheme or alpha counts for the whole run of the paragraphs. spacing: { before, after } in pt,
  // what a paragraph without own margins shows, or a Map from paragraph to that.
  // { ok, reason, items, touched, warnings }.
  function apply(blocks, opts) {
    const given = opts ?? {};
    if (!options(given)) return fail("value");
    const { reason, all, chosen } = pick(blocks, isUsable);
    if (reason) return fail(reason);
    const warnings = [];
    for (const item of chosen) {
      if (item.spans.length === 0) addSpan(item, warnings);
      if (given.level !== undefined) item.info.level = given.level;
    }
    if (given.restart !== undefined) chosen[0].info.restart = [given.restart];
    const touched = new Set(chosen);
    if (given.scheme !== undefined || given.alpha !== undefined) {
      for (const run of runsOf(all)) {
        if (!run.some((item) => chosen.includes(item))) continue;
        for (const item of run) {
          if (given.scheme !== undefined) Object.assign(item.info, { scheme: SCHEMES[given.scheme], d: false });
          if (given.alpha !== undefined) item.info.ai = !!given.alpha;
          touched.add(item);
        }
      }
    }
    const changed = count(all, given);
    for (const item of touched) indent(item, given, warnings);
    return done(elementsOf(chosen), [...elementsOf([...touched]), ...changed], warnings);
  }

  function shift(elements, by, opts) {
    const given = opts ?? {};
    if (!options(given)) return fail("value");
    const { reason, all, chosen } = pick(elements, isNumbered);
    if (reason) return fail(reason);
    // A level that is not said is that of the item before.
    for (const run of runsOf(all)) look(run);
    const moved = chosen.filter((item) => clampLevel(item.level + by) !== item.level);
    if (moved.length === 0) return fail("level");
    for (const item of moved) item.info.level = clampLevel(item.level + by);
    const changed = count(all);
    const warnings = [];
    for (const item of moved) indent(item, given, warnings);
    return done(elementsOf(moved), changed, warnings);
  }

  // One level towards the first, and one level deeper. opts: { spacing }.
  const promote = (items, opts) => shift(items, -1, opts);
  const demote = (items, opts) => shift(items, 1, opts);

  // Restarts the numbering at this item with n; null takes the restart mark away.
  function restart(element, n = 1) {
    if (!isElement(element)) return fail("selection");
    if (n !== null && !options({ restart: n })) return fail("value");
    const { reason, all, chosen } = pick(element, isNumbered);
    if (reason) return fail(reason);
    chosen[0].info.restart = n === null ? null : [n];
    return done([element], count(all));
  }

  // Takes the numbers away and puts the indents back.
  function remove(elements) {
    const { reason, all, chosen } = pick(elements, isNumbered);
    if (reason) return fail(reason);
    for (const item of chosen) {
      for (const span of item.spans) rewrite(span, readInfo(span), null);
      unindent(item.el, item.info);
      item.spans = [];
    }
    return done(elementsOf(chosen), count(all));
  }

  // What is numbered: { ok, reason, runs: [{ scheme, alpha, items: [{ el, level, number, text,
  // restart }] }] }. number is what counting gives, text what stands in the message.
  function read(root) {
    if (!isRoot(root)) return { ok: false, reason: "selection", runs: [] };
    const found = survey(root);
    if (!found) return { ok: false, reason: "too-deep", runs: [] };
    const runs = runsOf(usable(found)).map((run) => {
      const form = look(run);
      let counters = [];
      return {
        scheme: NAMES[form.scheme],
        alpha: form.ai,
        items: run.map((item) => {
          counters = step(counters, item.level, item.info.restart);
          return {
            el: item.el,
            level: item.level,
            number: numberText(counters, item.level, form),
            text: item.spans[0].textContent.trimEnd(),
            restart: item.info.restart?.join(".") ?? null,
          };
        }),
      };
    });
    return { ok: true, reason: null, runs };
  }

  // ---- typed numbers ------------------------------------------------------------

  const TYPED = /^([ \t\r\n]*)((?:(Article|ARTICLE|\u0386\u03c1\u03b8\u03c1\u03bf|\u0391\u03a1\u0398\u03a1\u039f)[ \u00a0]+)?(\d{1,6}(?:\.\d{1,6}){0,8}\.?|\([a-z]{1,2}\)|\([ivxl]{1,8}\)))([ \t\r\n\u00a0]*)/;
  // "3.5 km" is a quantity, with a tab too.
  const UNIT = /^(?:[%\u2030\u00b0\u20ac$\u00a3]|(?:km|m|dm|cm|mm|\u03bcm|m2|m\u00b2|m3|m\u00b3|ha|kg|g|mg|t|kN|MN|kPa|MPa|GPa|bar|kW|MW|kWh|min|sec|EUR|USD|GBP|\u03c7\u03bb\u03bc|\u03bc|\u03b5\u03ba|\u03c4\u03bc|\u03c4\u03cc\u03bd\u03bf\u03b9|\u03ce\u03c1\u03b5\u03c2|\u03bb\u03b5\u03c0\u03c4\u03ac|\u03b5\u03c5\u03c1\u03ce)(?![\p{L}\p{N}]))/u;

  const fromRoman = (text) => {
    const value = { i: 1, v: 5, x: 10, l: 50 };
    return [...text].reduce((sum, c, i) => sum + (value[c] < value[text[i + 1]] ? -value[c] : value[c]), 0);
  };
  const fromLetters = (text) => (text.length - 1) * 26 + text.charCodeAt(0) - 96;

  const leftOf = (block) => CS.cssText.toPt(marginsOf(block)[sideOf(block)] ?? "");

  // Whether a paragraph that starts with this space and rest is set off like a list item: a tab,
  // or a run of spaces with a non-breaking one. A paragraph the caller names as a list item may
  // have one space when it has a hanging indent.
  function isSetOff(block, gap, named) {
    if (gap.includes("\t") || (gap.includes("\u00a0") && gap.length > 1)) return true;
    return named && gap !== "" && (CS.cssText.toPt(CS.cssText.getProp(styleOf(block), "text-indent") ?? "") ?? 0) < 0;
  }

  // The typed number at the start of a paragraph, or null. last: { value, left } of the letter
  // that was counted last in this cell or quote.
  function typedNumber(block, last, named) {
    const text = textNodes(block).map((node) => node.data).join("");
    const m = TYPED.exec(text);
    if (!m) return null;
    const [all, lead, marker, word, number, gap] = m;
    const rest = text.slice(all.length).trimEnd();
    const bracket = number.startsWith("(");
    if (!word && !bracket && !number.includes(".")) return null;
    // "Article 3" alone or with a title; "Article 4 of the law" is a sentence.
    const article = !!word && !bracket && (rest === ""
      || (gap !== "" && /^\p{Lu}/u.test(rest) && rest.length <= MAX_TITLE && !/[.;:,]$/.test(rest)));
    if (!article && !isSetOff(block, gap, named)) return null;
    if (!word && !number.endsWith(".") && UNIT.test(rest)) return null;
    const out = { from: lead.length, to: all.length, marker, word: word ?? null, number, path: null, value: null };
    if (bracket) {
      const inner = number.slice(1, -1);
      const isNext = inner.length === 1 && fromLetters(inner) === last.value + 1;
      // (i), (v) and (x) are the letter when the letter before was counted last, unless the
      // paragraph stands further in than that one.
      const left = leftOf(block);
      const deeper = left !== null && last.left !== null && left > last.left + 1;
      const asRoman = /^[ivxl]+$/.test(inner) && !(isNext && !deeper);
      out.level = asRoman ? 4 : 3;
      out.value = asRoman ? fromRoman(inner) : fromLetters(inner);
    } else {
      out.path = number.replace(/\.$/, "").split(".").map(Number);
      if (word && out.path.length > 1) return null;
      // A year, or a number that could not be written again.
      if (out.path.some((n) => n > MAX_TYPED)) return null;
      out.level = out.path.length;
    }
    return out;
  }

  function mark(item, typed) {
    const nodes = textNodes(item.el);
    let at = 0;
    let host = null;
    for (const node of nodes) {
      if (at + node.data.length > typed.from) {
        host = { node, offset: typed.from - at };
        break;
      }
      at += node.data.length;
    }
    const span = item.el.ownerDocument.createElement("span");
    span.textContent = nodes.map((n) => n.data).join("").slice(typed.from, typed.to);
    item.info = Object.assign(readInfo(span), {
      level: typed.level,
      number: typed.number,
      scheme: typed.word ? "art" : typed.path && typed.level > 1 ? (typed.number.endsWith(".") ? "dot" : "plain") : null,
      ai: typed.path === null,
      d: !typed.word && typed.level === 1 && typed.number.endsWith("."),
      g: true,
      w: typed.word,
    });
    item.spans = [span];
    const after = host.node.splitText(host.offset);
    deleteRange(item.el, typed.from, typed.to);
    after.before(span);
  }

  // Marks the numbers that stand in paragraphs as typed text, as the paste of a Word list leaves
  // them. source: a root, or the paragraphs that are known to be list items. The text and the
  // indents stay; a number that does not follow from the one before gets a restart mark, so that
  // counting gives what is typed. { ok, reason, items, touched, warnings }.
  function adopt(source) {
    let all;
    let named = null;
    if (isRoot(source)) {
      const found = survey(source);
      if (!found) return fail("too-deep");
      all = usable(found);
    } else {
      const picked = pick(source, isUsable);
      if (picked.reason) return fail(picked.reason);
      all = picked.all;
      named = new Set(picked.chosen);
    }
    const marked = new Map();
    const letter = new Map();
    for (const item of all) {
      if (item.spans.length || (named && !named.has(item))) continue;
      const typed = typedNumber(item.el, letter.get(item.scope) ?? { value: 0, left: null }, !!named);
      if (!typed) continue;
      if (typed.level <= 2) letter.delete(item.scope);
      else if (typed.level === 3 && typed.path === null) letter.set(item.scope, { value: typed.value, left: leftOf(item.el) });
      mark(item, typed);
      marked.set(item, typed);
    }
    if (marked.size === 0) return fail("nothing");
    for (const run of runsOf(all)) {
      // The typed numbers of a run have one form.
      const fresh = run.filter((item) => marked.has(item));
      const form = {
        scheme: fresh.find((item) => item.info.scheme)?.info.scheme ?? "dot",
        ai: fresh.some((item) => item.info.ai),
        d: fresh.some((item) => item.info.d),
      };
      for (const item of fresh) Object.assign(item.info, form);
      look(run);
      let counters = [];
      for (const item of run) {
        const typed = marked.get(item);
        let next = step(counters, item.level, item.info.restart);
        if (typed) {
          const parents = shown(next).slice(0, -1).join(".");
          const wanted = typed.path ?? [...shown(next).slice(0, -1), typed.value];
          if (wanted.join(".") !== shown(next).join(".")) {
            item.info.restart = wanted.slice(0, -1).join(".") === parents ? [wanted.at(-1)] : wanted;
            next = step(counters, item.level, item.info.restart);
          }
          writeInfo(item.spans[0], item.info);
        }
        counters = next;
      }
    }
    return done(elementsOf([...marked.keys()]), []);
  }

  CS.legal = {
    MAX_LEVEL,
    MAX_DEPTH,
    SCHEMES: Object.keys(SCHEMES),
    INDENTS,
    isItem,
    apply,
    renumber,
    promote,
    demote,
    restart,
    remove,
    adopt,
    read,
  };
})((globalThis.CS = globalThis.CS || {}));
