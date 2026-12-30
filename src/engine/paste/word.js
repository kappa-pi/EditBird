/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.paste.word: what only Word clips need. Works on the elements of an inert document and on
// the style maps of CS.paste.officeCss. Needs css-text.js, paste/office-css.js and
// paste/word-lists.js loaded first, and paste/detect.js.
(function (CS) {
  "use strict";

  CS.paste = CS.paste || {};

  const PARAGRAPHS = "p, h1, h2, h3, h4, h5, h6, li";
  const PX_PER_PT = 4 / 3;
  const DEFAULT_SIZE = 11;
  // The same character looks different in a symbol font: these are the shapes Word shows.
  const GLYPHS = [
    [/symbol/i, { "\u00b7": "\u2022", "\uf0b7": "\u2022" }],
    [/wingdings/i, {
      "\u00a7": "\u25aa", "\uf0a7": "\u25aa", "\u00d8": "\u27a2", "\uf0d8": "\u27a2",
      "\u00fc": "\u2713", "\uf0fc": "\u2713", "\u00a8": "\u25a1", "\uf0a8": "\u25a1",
      v: "\u2756", "\uf076": "\u2756", q: "\u2751", "\uf071": "\u2751",
    }],
    [/courier/i, { o: "\u25e6" }],
  ];
  const SYMBOL_FONT = /symbol|wingdings|webdings/i;

  const ptOf = (value) => (value === undefined ? null : CS.cssText.toPt(value));

  // The value of a property on the element or the nearest ancestor below root that has it.
  function inherited(element, name, styles, root) {
    for (let node = element; node && node !== root; node = node.parentElement) {
      const value = styles.of(node).get(name);
      if (value !== undefined) return value;
    }
    return undefined;
  }

  // Replaces the list number or bullet Word typed (mso-list: Ignore) by plain text. The run of
  // fixed spaces in a small other font that pushes the text to its place is scaled to the
  // text size, so that no second font stays in the paragraph.
  function plainMarker(paragraph, ignored, styles, body) {
    const doc = paragraph.ownerDocument;
    let outer = ignored;
    const chain = [ignored];
    while (outer.parentElement !== paragraph && /^(span|font)$/.test(outer.parentElement.localName)
        && outer.parentElement.textContent === outer.textContent) {
      outer = outer.parentElement;
      chain.unshift(outer);
    }
    const carried = new Map();
    for (const element of chain) {
      for (const name of ["color", "font-weight", "font-style", "font-size", "font-family"]) {
        const value = styles.of(element).get(name);
        if (value !== undefined) carried.set(name, value);
      }
    }

    const text = ignored.textContent;
    let marker = text.replace(/[\s\u00a0]+/g, " ").trim();
    if (ignored.querySelector("img")) marker = "\u2022";
    const family = carried.get("font-family") ?? inherited(paragraph, "font-family", styles, body) ?? "";
    const glyphs = GLYPHS.find(([font, list]) => font.test(family) && Object.hasOwn(list, marker))?.[1];
    if (glyphs) marker = glyphs[marker];
    // A character that is not in the list shows its shape only in the symbol font.
    if (SYMBOL_FONT.test(family) && (glyphs || ignored.querySelector("img"))) carried.delete("font-family");

    const tail = /[\s\u00a0]*$/.exec(text)[0];
    const fixed = tail.split("\u00a0").length - 1;
    const spacer = [...ignored.querySelectorAll("*")]
      .map((element) => ptOf(styles.of(element).get("font-size")))
      .find((size) => size !== null);
    const size = ptOf(carried.get("font-size") ?? inherited(paragraph, "font-size", styles, body))
      ?? DEFAULT_SIZE;
    const plain = /[ \t\r\n]/.test(tail) ? " " : "";
    const count = fixed
      ? Math.max(1, Math.round((fixed * (spacer ?? size)) / size) - plain.length)
      : (plain ? 0 : 1);
    const node = doc.createTextNode(marker + "\u00a0".repeat(count) + plain);

    if (carried.size) {
      const span = doc.createElement("span");
      span.appendChild(node);
      styles.set(span, carried);
      outer.replaceWith(span);
    } else {
      outer.replaceWith(node);
    }
  }

  // The list paragraphs that stay text: the marker stays, and it never stands left of the text edge.
  // A real list item has its marker and its indent from the <ul> or <ol>.
  function typedLists(body, styles, listRules) {
    let count = 0;
    for (const paragraph of body.querySelectorAll(`${PARAGRAPHS}, div`)) {
      const map = styles.of(paragraph);
      if (map.has("mso-list") && paragraph.closest("li, ul, ol")) {
        map.delete("mso-list");
        continue;
      }
      const item = /(l\d+)\s+level(\d+)/i.exec(map.get("mso-list") ?? "");
      if (!item) continue;
      count += 1;
      for (const element of paragraph.querySelectorAll("*")) {
        if (!paragraph.contains(element)) continue;
        if (/^\s*ignore\s*$/i.test(styles.of(element).get("mso-list") ?? "")) {
          plainMarker(paragraph, element, styles, body);
        }
      }
      const rule = new Map((listRules[`${item[1]}:level${item[2]}`] || [])
        .flatMap((d) => CS.paste.officeCss.expand(d.name, d.value)));
      const indent = ptOf(map.get("text-indent")) ?? ptOf(rule.get("text-indent")) ?? -18;
      let margin = ptOf(map.get("margin-left"));
      let written = margin === null ? rule.get("margin-left") : map.get("margin-left");
      margin ??= ptOf(rule.get("margin-left")) ?? Number(item[2]) * 36;
      if (ptOf(written) === null) written = CS.cssText.fmtPt(margin);
      const least = Math.max(0, -indent);
      map.set("margin-left", margin < least ? CS.cssText.fmtPt(least) : written);
      if (!map.has("text-indent")) map.set("text-indent", CS.cssText.fmtPt(indent));
    }
    return count;
  }

  // Both margins of every paragraph and heading are written, and none is negative.
  function margins(body, styles) {
    for (const element of body.querySelectorAll(PARAGRAPHS)) {
      const map = styles.of(element);
      for (const side of ["top", "bottom", "left", "right"]) {
        const name = `margin-${side}`;
        if (ptOf(map.get(name)) < 0) map.set(name, "0pt");
        else if (!map.has(name) && (side === "top" || side === "bottom")) map.set(name, "0pt");
      }
    }
  }

  const pxOf = (text) => {
    const value = String(text ?? "").trim();
    if (/^\d+(\.\d+)?$/.test(value)) return Number(value);
    const points = CS.cssText.toPt(value);
    return points === null ? null : points * PX_PER_PT;
  };

  const hasWordClass = (element) => /(^|\s)Mso/.test(element.getAttribute("class") || "");

  // Word and Outlook give every table that they write a class of theirs, and its rows a place in the
  // table style; where both are gone, the cells tell. A mail can hold other tables besides: those of a
  // web page or of another program.
  function isWordTable(table, styles) {
    if (CS.paste.isWordTableClass(table.getAttribute("class") || "")) return true;
    const own = (what) => [...table.querySelectorAll(what)].filter((element) => element.closest("table") === table);
    return [table, ...own("tr")].some((element) => [...styles.of(element).keys()].some((name) => name.startsWith("mso-yfti-")))
      || own("td, th").some((cell) => CS.paste.isWordCell(cell.getAttribute("style") || "", cell.getAttribute("width")));
  }

  // Whether an element of a clip that names no program was written by Word: by its class, its place in a
  // list or its table. The visible text says nothing.
  const isFromWord = (body, styles) => [...body.querySelectorAll("*")].some((element) => hasWordClass(element)
    || styles.of(element).has("mso-list") || (element.localName === "table" && isWordTable(element, styles)));

  // Word's cell width includes the padding; in HTML the padding comes on top of it. own: Word wrote
  // the table.
  function cell(element, table, styles, body, own) {
    const map = styles.of(element);
    const alt = CS.cssText.splitValue(styles.of(table).get("mso-padding-alt") ?? "");
    if (alt.length && !["top", "right", "bottom", "left"].some((s) => map.has(`padding-${s}`))) {
      for (const [name, value] of CS.paste.officeCss.expand("padding", alt.join(" "))) {
        map.set(name, value);
      }
    }
    const total = pxOf(element.getAttribute("width")) ?? pxOf(map.get("width"));
    if (total !== null && own) {
      const padding = ((ptOf(map.get("padding-left")) ?? 0) + (ptOf(map.get("padding-right")) ?? 0))
        * PX_PER_PT;
      const width = Math.max(1, Math.round(total - padding));
      element.setAttribute("width", String(width));
      map.set("width", `${width}px`);
    }
    // The font of the first paragraph is repeated on the cell: not every program lets text
    // take it from around the table.
    const first = element.querySelector(PARAGRAPHS) || element;
    for (const name of ["font-family", "font-size", "color"]) {
      if (map.has(name)) continue;
      const value = inherited(first, name, styles, body);
      if (value !== undefined) map.set(name, value);
    }
  }

  // The width all columns have together with the lines beside them, or null when no row says it.
  // Without it on the table, a narrow place would press the columns together, each by another part
  // of its width.
  function fullWidth(table, styles) {
    const line = (cell, side) => {
      const width = cell && CS.paste.officeCss.borderSides(styles.of(cell))?.[side];
      return (CS.cssText.toPt(/^[\d.]+pt/.exec(width || "")?.[0]) ?? 0) * 4 / 3;
    };
    const rows = [...table.querySelectorAll("tr")].filter((tr) => tr.closest("table") === table);
    const sums = rows.map((tr) => {
      const cells = [...tr.cells];
      const widths = cells.map((c) => (/%/.test(c.getAttribute("width") || "") ? null : pxOf(c.getAttribute("width"))));
      if (widths.includes(null)) return 0;
      const lines = [...cells, null].map((c, i) => Math.max(line(cells[i - 1], "right"), line(c, "left")));
      return [...widths, ...lines].reduce((a, b) => a + b, 0);
    });
    return Math.max(0, ...sums) || null;
  }

  function tables(body, styles, ownTable) {
    for (const table of body.querySelectorAll("table")) {
      table.setAttribute("cellspacing", "0");
      const map = styles.of(table);
      const own = ownTable(table);
      map.set("border-collapse", "collapse");
      const total = !own || table.hasAttribute("width") || map.has("width") ? null : fullWidth(table, styles);
      if (total !== null) {
        table.setAttribute("width", String(Math.round(total)));
        map.set("width", `${Math.round(total)}px`);
      }
      for (const element of table.querySelectorAll("td, th")) {
        if (element.closest("table") === table) cell(element, table, styles, body, own);
      }
    }
  }

  const STYLE_WORD = /\b(none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)\b/i;
  const styleWord = (line) => STYLE_WORD.exec(line)?.[1].toLowerCase();
  const ALT_BORDER = /^mso-(border(?:-(?:top|right|bottom|left))?)(-(?:width|style|color))?-alt$/;

  // Word rounds thin lines up for browsers (1.0pt) and keeps the true width in mso-border-alt (.5pt).
  // A side without a line stays without one: the cell beside it draws the line. A double line keeps
  // the width of the whole, because the other one is that of a single stroke. A width given for another
  // kind of line than the one written is not used; one given for a line that only Word has is.
  function trueBorders(body, styles) {
    const { borderSides, writeBorders, expand } = CS.paste.officeCss;
    for (const element of body.querySelectorAll("*")) {
      const map = styles.of(element);
      const given = new Map();
      const open = new Set(); // the sides whose true line names no style that others know
      for (const [name, value] of map) {
        const m = ALT_BORDER.exec(name);
        if (!m) continue;
        const says = m[2] || STYLE_WORD.test(value);
        for (const [longhand, v] of expand(m[1] + (m[2] ?? ""), says ? value : `${value} solid`)) {
          given.delete(longhand);
          given.set(longhand, v);
        }
        if (m[2] && m[2] !== "-style") continue;
        for (const side of m[1] === "border" ? ["top", "right", "bottom", "left"] : [m[1].slice(7)]) open[says ? "delete" : "add"](side);
      }
      const drawn = given.size ? borderSides(map) : null;
      const real = drawn && borderSides(given);
      if (!real) continue;
      for (const side of Object.keys(drawn)) {
        const width = /^[\d.]+pt(?= )/.exec(real[side])?.[0];
        if (!width || drawn[side] === "none" || /\bdouble\b/.test(drawn[side])) continue;
        if (!open.has(side) && styleWord(real[side]) !== styleWord(drawn[side])) continue;
        drawn[side] = `${width} ${drawn[side].replace(/^(?:[\d.]+[a-z]*|thin|medium|thick) /, "")}`;
      }
      writeBorders(map, drawn, false);
    }
  }

  const styleName = (element) => (element.getAttribute("class") || "").trim().replace(/CxSp(?:First|Middle|Last)$/, "");

  // "No space between paragraphs of the same style" (mso-add-space). Word writes the result into its
  // classes, but gives every item of a list copied by itself the class of the last one.
  function sameStyleSpacing(body, styles) {
    const joins = (element) => /^auto$/i.test(styles.of(element).get("mso-add-space") ?? "");
    for (const element of body.querySelectorAll(PARAGRAPHS)) {
      const next = element.nextElementSibling;
      if (!next || !joins(element) || !joins(next) || next.localName !== element.localName
          || styleName(next) !== styleName(element)) continue;
      styles.of(element).set("margin-bottom", "0pt");
      styles.of(next).set("margin-top", "0pt");
    }
  }

  // Real lists where that works. A failure costs the lists only: they stay typed text.
  function realLists(body, styles, listRules) {
    try {
      CS.paste.wordLists(body, styles, listRules);
      return true;
    } catch {
      return false;
    }
  }

  // options: lists (the @list rules of the clip), typed (keep every list as text), warn(id, n),
  // ownTable(table) (whether Word wrote this table; without it, all of them).
  CS.paste.word = function (body, styles, options) {
    const rules = options?.lists || {};
    trueBorders(body, styles);
    sameStyleSpacing(body, styles);
    const failed = !options?.typed && !realLists(body, styles, rules);
    const typed = typedLists(body, styles, rules);
    if (failed && typed) options.warn?.("lists-typed", typed);
    margins(body, styles);
    tables(body, styles, options?.ownTable ?? (() => true));
  };
  CS.paste.isWordTable = isWordTable;
  CS.paste.isFromWord = isFromWord;
  CS.paste.trueBorders = trueBorders;
})((globalThis.CS = globalThis.CS || {}));
