/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.paste.wordLists: Word's list paragraphs (mso-list) become real <ol> and <ul>, in the form
// of CS.list. A list that real markup cannot show as Word does is left alone; word.js then keeps
// its numbers as typed text. Works on the elements of an inert document and on the style maps of
// CS.paste.officeCss. The rules are in docs/lists.md. Needs css-text.js, list.js and
// paste/office-css.js loaded first.
(function (CS) {
  "use strict";

  CS.paste = CS.paste || {};

  // Word's number formats; a level without one is decimal. Any other format has no safe
  // list-style-type.
  const FORMATS = {
    decimal: "decimal", "alpha-lower": "lower-alpha", "alpha-upper": "upper-alpha",
    "roman-lower": "lower-roman", "roman-upper": "upper-roman",
  };
  const NUMBERS = Object.values(FORMATS);
  // The bullets a list can show, by the font of the marker: a round dot, a ring, a square. The
  // same character is another shape in a symbol font. The squares behind the + are outlines.
  // Every other bullet stays typed text.
  const SHAPES = {
    symbol: { disc: "\u00b7", circle: "\u00b0", square: "" },
    wingdings: {
      disc: "l\u009e\u009f", circle: "m\u00a1\u00a2\u00a3\u00a6",
      square: "n\u00a0\u00a7" + "opqr\u00a8",
    },
    "wingdings 2": {
      disc: "\u0095\u0096\u0097\u0098", circle: "\u0099\u009a\u009b",
      square: "\u009f\u00a0\u00a1\u00a2" + "\u00a3\u00a4",
    },
    "wingdings 3": {},
    webdings: { disc: "=n", circle: "", square: "g" + "c" },
    text: {
      disc: "\u2022\u25cf\u00b7\u2219\uf0b7", circle: "o\u25e6\u25cb",
      square: "\u25aa\u25a0\uf0a7" + "\u25ab\u25a1\u25fb",
    },
  };
  const ROMAN = [
    ["c", 100], ["xc", 90], ["l", 50], ["xl", 40], ["x", 10], ["ix", 9], ["v", 5], ["iv", 4], ["i", 1],
  ];
  // The distance of one list level where neither the paragraph nor the list rule says one.
  const LEVEL_PT = 36;
  // What a list item takes from the list and not from the paragraph, next to the indent.
  const NOT_CARRIED = ["text-indent", "mso-list", "mso-add-space"];

  const ptOf = (value) => (value === undefined || value === null ? null : CS.cssText.toPt(value));
  const isSpace = (node) => node.nodeType === 8 || (node.nodeType === 3 && !/[^ \t\r\n]/.test(node.data));

  function ruleOf(listRules, list, level) {
    const decls = listRules[`${list}:level${level}`];
    if (!decls) return null;
    return new Map(decls.flatMap((d) => (d.name.startsWith("mso-")
      ? [[d.name, d.value]]
      : CS.paste.officeCss.expand(d.name, d.value))));
  }

  // The level text of a rule without quotes and escapes; null when the rule has none.
  const levelText = (value) => (value === undefined ? null
    : value.trim().replace(/^(["'])([\s\S]*)\1$/, "$2").replace(/\\([^0-9a-f])/gi, "$1"));

  // One number with nothing but punctuation around it: that is all a list shows by itself.
  const oneNumber = (text) => (text.match(/%[1-9]/g) || []).length === 1
    && /^[\s.()[\]:\u2013\u2014-]*$/.test(text.replace(/%[1-9]/, ""));

  function romanOf(n) {
    let rest = n;
    return ROMAN.reduce((text, [letters, worth]) => {
      const times = Math.floor(rest / worth);
      rest -= times * worth;
      return text + letters.repeat(times);
    }, "");
  }

  function romanNumber(text) {
    let rest = text;
    let n = 0;
    for (const [letters, worth] of ROMAN) {
      for (; rest.startsWith(letters); rest = rest.slice(letters.length)) n += worth;
    }
    return rest === "" && romanOf(n) === text ? n : null;
  }

  // The number a typed marker stands for in this style. null: a list of this style never shows
  // the marker, whatever number it is given.
  function numberIn(marker, style) {
    const body = /^[([]?([0-9]+|[a-z]+)[.)\]:-]?$/i.exec(marker)?.[1];
    if (!body) return null;
    if (style === "decimal") return /^(0|[1-9][0-9]{0,5})$/.test(body) ? Number(body) : null;
    if (body !== (style.startsWith("lower") ? body.toLowerCase() : body.toUpperCase())) return null;
    const letters = body.toLowerCase();
    if (style.endsWith("roman")) return romanNumber(letters);
    // Behind z, Word goes on with aa, bb, cc and a list with aa, ab, ac.
    if (letters === "aa") return 27;
    return /^[a-z]$/.test(letters) ? letters.charCodeAt(0) - 96 : null;
  }

  // The shape of a typed bullet as a list shows it, or null.
  function shapeOf({ text, picture }, family) {
    if (picture) return "disc";
    if (text.length !== 1) return null;
    const font = /^\s*["']?(symbol|wingdings(?: [23])?|webdings)["']?\s*(?:,|$)/i.exec(family)?.[1].toLowerCase();
    const code = text.charCodeAt(0);
    const byte = code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code;
    const inFont = font && byte <= 0xff;
    const shapes = SHAPES[inFont ? font : "text"];
    const character = inFont ? String.fromCharCode(byte) : text;
    return Object.keys(shapes).find((shape) => shapes[shape].includes(character)) ?? null;
  }

  // The bullet all markers of a level show, else null.
  function bulletOf(markers, rule) {
    const shapes = new Set(markers.map((m) => shapeOf(m, m.family || rule?.get("font-family") || "")));
    const [style] = shapes;
    return shapes.size === 1 && style ? { kind: "bullet", style } : null;
  }

  // The number style in which every one of the markers is a number, else null. When letters and
  // roman numbers both fit (i, v, x, c ...), the one counts that goes on by one more often; when
  // that says nothing, "i" is roman and everything else a letter.
  function numberStyle(markers, styles) {
    const fitting = styles.filter((style) => markers.every((m) => numberIn(m.text, style) !== null));
    if (fitting.length < 2) return fitting[0] ?? null;
    const steps = (style) => {
      const numbers = markers.map((m) => numberIn(m.text, style));
      return numbers.filter((n, i) => i > 0 && n === numbers[i - 1] + 1).length;
    };
    const [letters, roman] = fitting;
    const more = steps(roman) - steps(letters);
    if (more !== 0) return more > 0 ? roman : letters;
    return markers.some((m) => numberIn(m.text, roman) === 1) ? roman : letters;
  }

  // What the list shows at one level, from its rule, else from the typed markers alone. null: no
  // list shows what Word showed, for one of the markers at least.
  function define(rule, markers) {
    const format = rule?.get("mso-level-number-format")?.toLowerCase();
    if (format === "image") return { kind: "bullet", style: "disc" };
    if (format === "bullet") return bulletOf(markers, rule);
    let styles = NUMBERS;
    if (rule) {
      const text = levelText(rule.get("mso-level-text"));
      if (text !== null && !oneNumber(text)) return null;
      styles = format === undefined ? ["decimal"] : [FORMATS[format]].filter(Boolean);
    } else if (!markers.every((m) => /^\(?([0-9]+|[a-z]+)[.)]$/i.test(m.text))) {
      return bulletOf(markers, rule);
    }
    const style = numberStyle(markers, styles);
    return style && { kind: "number", style };
  }

  // The elements that hold the typed marker, and what the marker is.
  function markerOf(paragraph, styles) {
    const ignored = [...paragraph.querySelectorAll("*")]
      .find((element) => /^\s*ignore\s*$/i.test(styles.of(element).get("mso-list") ?? ""));
    if (!ignored) return null;
    let outer = ignored;
    let family = styles.of(ignored).get("font-family");
    while (outer.parentElement !== paragraph && /^(span|font)$/.test(outer.parentElement.localName)
        && outer.parentElement.textContent === outer.textContent) {
      outer = outer.parentElement;
      family ??= styles.of(outer).get("font-family");
    }
    return {
      element: outer,
      text: ignored.textContent.replace(/[\s\u00a0]+/g, " ").trim(),
      picture: ignored.querySelector("img") !== null,
      family: family ?? "",
    };
  }

  const hidden = (map) => /^none$/i.test(map.get("display") ?? "") || /^all$/i.test(map.get("mso-hide") ?? "");

  // The list paragraphs that become list items, in document order.
  function collect(body, styles, listRules) {
    const entries = [];
    const levels = new Map();
    for (const paragraph of body.querySelectorAll("p")) {
      const map = styles.of(paragraph);
      const found = /(l\d+)\s+level(\d+)(?:\s+(lfo\d+))?/i.exec(map.get("mso-list") ?? "");
      if (!found || hidden(map) || paragraph.closest("li, ul, ol")) continue;
      const [, list, number, override = ""] = found;
      const level = Number(number);
      const group = `${list} ${override}`;
      const marker = markerOf(paragraph, styles);
      if (!marker) continue;
      const rule = ruleOf(listRules, list, level);
      const key = `${group} ${level}`;
      if (!levels.has(key)) levels.set(key, { group, rule, markers: [], indent: Infinity });
      const shared = levels.get(key);
      const rtl = /^rtl$/i.test(paragraph.getAttribute("dir") ?? map.get("direction") ?? "");
      const side = rtl ? "margin-right" : "margin-left";
      const indent = ptOf(map.get(side)) ?? ptOf(rule?.get(side)) ?? level * LEVEL_PT;
      shared.markers.push(marker);
      shared.indent = Math.min(shared.indent, indent);
      entries.push({ paragraph, marker, level, group, shared, indent, rtl, side });
    }
    // All markers of a level together say what it looks like.
    const typed = new Set();
    for (const shared of levels.values()) {
      shared.look = define(shared.rule, shared.markers);
      if (!shared.look) typed.add(shared.group);
    }
    // One level that no list can show keeps the whole list as text: its numbers belong together.
    return entries.filter((entry) => !typed.has(entry.group));
  }

  // Whether nothing but white space stands between the two.
  function follows(node, next) {
    let between = node.nextSibling;
    while (between && isSpace(between)) between = between.nextSibling;
    return between === next;
  }

  // One paragraph as a list item: its content without the typed marker, its text styles.
  function toItem({ paragraph, marker, indent, shared, side }, extra, styles) {
    const item = paragraph.ownerDocument.createElement("li");
    // The marker goes, and what was around nothing but the marker.
    let around = marker.element.parentElement;
    marker.element.remove();
    while (around !== paragraph && [...around.childNodes].every((node) => node.nodeType === 8)) {
      const empty = around;
      around = empty.parentElement;
      empty.remove();
    }
    for (const name of ["align", "dir", "lang"]) {
      if (paragraph.hasAttribute(name)) item.setAttribute(name, paragraph.getAttribute(name));
    }
    const map = new Map([...styles.of(paragraph)]
      .filter(([name]) => name !== side && !NOT_CARRIED.includes(name)));
    // An item set further in than the others of its level stays so.
    const further = indent - shared.indent + extra;
    if (further > 0) map.set(side, CS.cssText.fmtPt(further));
    item.append(...paragraph.childNodes);
    styles.set(item, map);
    return item;
  }

  // Returns the number of paragraphs that became list items.
  function wordLists(body, styles, listRules) {
    const entries = collect(body, styles, listRules);
    // The open lists, the outermost first: { level, group, rtl, list, item, next, skipped }.
    let open = [];
    let last = null;
    const below = new Map(); // item -> the lists that came into it
    for (const entry of entries) {
      const { paragraph, marker, level, group, rtl } = entry;
      const { look } = entry.shared;
      // The paragraph before has left its place, so its list stands there.
      if (!last || !follows(last, paragraph)) open = [];
      const number = look.kind === "number" ? numberIn(marker.text, look.style) : null;
      while (open.length && open.at(-1).level > level) open.pop();
      let top = open.at(-1);
      if (top && top.level === level && (top.group !== group || top.rtl !== rtl
          || (number !== null && number !== top.next))) {
        open.pop();
        top = open.at(-1);
      }
      if (!top || top.level < level) {
        const list = CS.list.create(paragraph.ownerDocument, { ...look, start: number ?? 1 });
        if (rtl || top?.rtl) list.setAttribute("dir", rtl ? "rtl" : "ltr");
        if (top) {
          top.item.appendChild(list);
          below.set(top.item, [...(below.get(top.item) ?? []), list]);
        } else paragraph.before(list);
        // Levels without an item of their own are only an indent.
        top = { level, group, rtl, list, item: null, next: number ?? 1, skipped: level - (top?.level ?? 0) - 1 };
        open.push(top);
      }
      const item = toItem(entry, top.skipped * LEVEL_PT, styles);
      if (look.kind === "number") {
        if (!top.item && top.next !== 1) item.setAttribute("value", String(top.next));
        top.next += 1;
      }
      top.list.appendChild(item);
      top.item = item;
      paragraph.remove();
      last = open[0].list;
    }
    for (const [item, lists] of below) CS.paste.clean.keepColor(item, lists, styles);
    return entries.length;
  }

  CS.paste.wordLists = wordLists;
})((globalThis.CS = globalThis.CS || {}));
