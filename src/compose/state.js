/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.state: what the formatting at the selection is, for the menus and the toolbar. Size, font and
// colour are the values the message declares (tags and inline styles up the ancestors) as long as
// they are the ones in effect, else the computed ones. color "auto": the text has the colour of the
// message as a whole and none is declared. null: the value differs within the selection.
// Needs engine/{css-text,island,para}.js and compose/{selection,commands,ground}.js.
(function (CS) {
  "use strict";

  // Elements from the node up to the body.
  function chain(node) {
    const out = [];
    for (let n = node.nodeType === 1 ? node : node.parentNode; n && n.nodeType === 1; n = n.parentNode) {
      out.push(n);
      if (n === document.body) break;
    }
    return out;
  }
  const styleOf = (el, name) => CS.cssText.getProp(el.getAttribute("style") || "", name);
  // The first value the ancestors declare, from the inside out.
  function declared(elements, read) {
    for (const el of elements) {
      const value = read(el);
      if (value !== null && value !== undefined && value !== "") return { el, value };
    }
    return null;
  }

  // Computed styles of one reading; many nodes share their ancestors.
  function styles() {
    const seen = new Map();
    return (el) => {
      if (!seen.has(el)) seen.set(el, getComputedStyle(el));
      return seen.get(el);
    };
  }

  const firstFamily = (list) => {
    const first = CS.cssText.splitValue(list, ",")[0];
    return first ? first.replace(/^["']|["']$/g, "") : null;
  };
  const FONT_SIZE_PT = { 1: 7.5, 2: 10, 3: 12, 4: 13.5, 5: 18, 6: 24, 7: 36 };
  const toPt = (value) => {
    const pt = value === null ? null : CS.cssText.toPt(value);
    return pt === null ? null : Number(pt.toFixed(2));
  };
  const LAYOUT = "p,div,h1,h2,h3,h4,h5,h6,li,ul,ol,table,tbody,tr,td,th,blockquote,pre,body";

  // Whether a text shows each of the formats that are switched on and off. A line is drawn by any
  // element round the text, and a child cannot take it away.
  const drawn = (name) => (elements, styleAt) => elements.some((el) => styleAt(el).textDecorationLine.split(" ").includes(name));
  const raised = (value) => (elements, styleAt) => elements.some((el) => styleAt(el).verticalAlign === value && !el.matches(LAYOUT));
  const SHOWS = {
    bold: (elements, styleAt) => Number(styleAt(elements[0]).fontWeight) >= 600,
    italic: (elements, styleAt) => styleAt(elements[0]).fontStyle !== "normal",
    underline: drawn("underline"),
    strike: drawn("line-through"),
    sub: raised("sub"),
    sup: raised("super"),
  };
  const shownFormats = (elements, styleAt) => Object.fromEntries(Object.entries(SHOWS).map(([name, shows]) => [name, shows(elements, styleAt)]));

  const ownSize = (el) => toPt(styleOf(el, "font-size")) ?? (el.nodeName === "FONT" ? FONT_SIZE_PT[el.getAttribute("size")] ?? null : null);
  // The size of a text in pt. The smaller letters of <sub> and <sup> count as their line, unless they
  // have a size of their own.
  function sizeOf(elements, styleAt) {
    let line = elements;
    for (let i = 0; i < elements.length - 1 && ownSize(elements[i]) === null; i++) {
      if (/^(SUB|SUP)$/.test(elements[i].nodeName)) line = elements.slice(i + 1);
    }
    const found = declared(line, ownSize), computed = styleAt(line[0]).fontSize;
    return found && styleAt(found.el).fontSize === computed ? found.value : toPt(computed);
  }
  // The same for many nodes: the size of each, once for each element that holds text.
  function sizes() {
    const styleAt = styles(), seen = new Map();
    return (node) => {
      const el = node.nodeType === 1 ? node : node.parentNode;
      if (!seen.has(el)) seen.set(el, sizeOf(chain(el), styleAt));
      return seen.get(el);
    };
  }

  // The colour of text without what the add-on changes for the eye in a dark editor (compose/ground.js).
  const colorAt = (el, styleAt) => (CS.ground ? CS.ground.plain(styleAt(el).color, styleAt(document.body).color) : styleAt(el).color);

  const familyOf = (el) => styleOf(el, "font-family") || (el.nodeName === "FONT" ? el.getAttribute("face") : null);
  // The font the message declares for the text at the node, { family, sizePt }: null for what nobody
  // declared. That is shown in the font the reader has set, which is not the one of this window.
  function fontAt(node) {
    const elements = chain(node), styleAt = styles(), shown = styleAt(elements[0]);
    const family = declared(elements, (el) => familyOf(el) || styleOf(el, "font"));
    const size = declared(elements, (el) => styleOf(el, "font-size") || styleOf(el, "font") || (el.nodeName === "FONT" ? el.getAttribute("size") : null));
    return { family: family ? shown.fontFamily : null, sizePt: size ? sizeOf(elements, styleAt) : null };
  }

  function character(node, styleAt) {
    const elements = chain(node), computed = styleAt(elements[0]);
    // the declared value when nothing further in or stronger overrides it
    const inEffect = (at, read) => {
      const found = declared(elements, read);
      return found && at(found.el) === at(elements[0]) ? found.value : null;
    };
    const shown = (el) => colorAt(el, styleAt);
    const family = inEffect((el) => styleAt(el).fontFamily, familyOf);
    // "inherit" states no colour, it takes the one outside
    const stated = (value) => (/^(inherit|currentcolor|unset)$/i.test(value ?? "") ? null : value);
    const color = inEffect(shown, (el) => stated(styleOf(el, "color")) || (el.nodeName === "FONT" ? el.getAttribute("color") : null));
    const mark = declared(elements.filter((el) => !el.matches(LAYOUT)), (el) => styleOf(el, "background-color") || (el.nodeName === "MARK" ? styleAt(el).backgroundColor : null));
    return {
      fontName: firstFamily(family || computed.fontFamily),
      sizePt: sizeOf(elements, styleAt),
      ...shownFormats(elements, styleAt),
      color: !color && shown(elements[0]) === styleAt(document.body).color ? "auto" : CS.cssText.normalizeColor(color || shown(elements[0])),
      highlight: mark ? CS.cssText.normalizeColor(mark.value) : "none",
    };
  }

  function margin(el, side) {
    const own = styleOf(el, `margin-${side}`);
    if (own !== null) return toPt(own);
    const short = styleOf(el, "margin");
    if (short === null) return null;
    const [t, r = t, b = t, l = r] = CS.cssText.splitValue(short);
    return toPt({ top: t, right: r, bottom: b, left: l }[side]);
  }

  // {multiple: n} or {exactPt: n}, as para.lineSpacing takes it; "normal" when the text has neither.
  function lineHeight(elements) {
    const value = declared(elements, (el) => styleOf(el, "line-height"))?.value || "normal";
    const m = /^(\d*\.?\d+)(%|em)?$/i.exec(value);
    if (m) return { multiple: Number((m[1] / (m[2] === "%" ? 100 : 1)).toFixed(4)) };
    const pt = toPt(value);
    return pt === null ? "normal" : { exactPt: pt };
  }

  function paragraph(node, styleAt) {
    const elements = chain(node);
    const block = CS.para.blockOf(node, document.body) || elements.find((el) => el.matches("td,th,body")) || document.body;
    const computed = styleAt(block);
    return {
      align: CS.para.alignOf(styleAt(elements.find((el) => el.matches(LAYOUT)) || block)),
      lineHeight: lineHeight(elements),
      lineRule: declared(elements, (el) => styleOf(el, "mso-line-height-rule"))?.value || "auto",
      spaceBeforePt: margin(block, "top") ?? toPt(computed.marginTop),
      spaceAfterPt: margin(block, "bottom") ?? toPt(computed.marginBottom),
      indentLeftPt: margin(block, "left") ?? toPt(computed.marginLeft),
      indentRightPt: margin(block, "right") ?? toPt(computed.marginRight),
      firstLinePt: toPt(styleOf(block, "text-indent")) ?? 0,
      block: block.nodeName.toLowerCase(),
    };
  }

  // One value for all parts, or null.
  function common(parts) {
    const out = {}, same = (a, b) => a === b || (!!a && !!b && typeof a === "object" && JSON.stringify(a) === JSON.stringify(b));
    for (const key of Object.keys(parts[0])) out[key] = parts.every((p) => same(p[key], parts[0][key])) ? parts[0][key] : null;
    return out;
  }

  // The text nodes the range covers, `most` at the most; those of white space only when there are no others.
  function textsOf(range, most) {
    const { startContainer: a, startOffset: ao, endContainer: b, endOffset: bo } = range;
    const out = [], space = [];
    const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
    for (let n = walker.currentNode.nodeType === 3 ? walker.currentNode : walker.nextNode(); n && out.length < most; n = walker.nextNode()) {
      if (!range.intersectsNode(n) || !CS.char.units(n) || (n === a && ao >= n.data.length) || (n === b && bo === 0)) continue;
      (/[^ \t\r\n]/.test(n.data) ? out : space).push(n);
    }
    return out.length ? out : space;
  }
  // The text nodes the range covers, or the node at the caret.
  function nodesOf(range, most) {
    const texts = range.collapsed ? [] : textsOf(range, most);
    return texts.some((n) => !CS.island.isWs(n)) ? texts : [CS.island.nodeAt(range.startContainer, range.startOffset, false)];
  }
  // The same for the parts of many ranges (selected cells); enough of them tell the state.
  const ENOUGH = 500;
  function nodesIn(ranges, partsOf) {
    const out = [];
    for (const range of ranges) {
      if (out.length >= ENOUGH) break;
      for (const part of partsOf(range)) out.push(...nodesOf(part, ENOUGH - out.length));
    }
    return out;
  }

  // What text typed at the caret gets its formats from: a point between two elements is in neither.
  const typedIn = (range) => (range.startContainer.nodeType === 1 ? range.startContainer : CS.island.nodeAt(range.startContainer, range.startOffset, false));

  // Whether all text of the ranges shows the format; null when there is no text to judge by. A link
  // is underlined by itself, so its text says nothing about underline.
  function has(ranges, name) {
    const styleAt = styles();
    const texts = ranges.flatMap((range) => textsOf(range, Infinity)).filter((n) => name !== "underline" || !n.parentNode.closest("a[href]"));
    return texts.length ? texts.every((n) => SHOWS[name](chain(n), styleAt)) : null;
  }
  // The same of one element: what its text gets from outside.
  const shows = (el, name) => SHOWS[name](chain(el), styles());

  // At a caret the editor also knows what was switched on or off for the text typed next.
  // In a <font> it does not see the lines that an element outside draws.
  function pending(caret, seen) {
    const was = document.queryCommandState("styleWithCSS");
    document.execCommand("styleWithCSS", false, true);
    const on = (command) => document.queryCommandState(command);
    const out = {
      bold: on("bold"), italic: on("italic"), underline: on("underline"), strike: on("strikeThrough"),
      sub: on("subscript"), sup: on("superscript"),
    };
    document.execCommand("styleWithCSS", false, was);
    if (chain(caret)[0].nodeName === "FONT") for (const key of ["underline", "strike"]) out[key] = out[key] || seen[key];
    return out;
  }

  // The formats at the caret: shown by the text there, and those the editor gives the text typed next.
  function atCaret(range) {
    const node = typedIn(range), shown = shownFormats(chain(node), styles());
    return { shown, typed: pending(node, shown) };
  }

  function kindOf(range) {
    const { startContainer: a, startOffset: ao, endContainer: b, endOffset: bo } = range;
    if (a === b && a.nodeType === 1 && bo - ao === 1 && a.childNodes[ao].nodeName === "IMG") return "picture";
    const inner = chain(range.commonAncestorContainer).find((el) => el.matches("ul,ol,dl,table"));
    return !inner ? "text" : inner.nodeName === "TABLE" ? "table" : "list";
  }

  function read() {
    const plainText = CS.commands.isPlainText();
    const selected = CS.sel.current().ranges.map(CS.sel.rangeOf);
    if (!selected.length) return { plainText, inFence: false, kind: "text" };
    const own = nodesIn(selected, (range) => CS.island.own(document, range).ranges);
    const nodes = own.length ? own : nodesIn(selected, (range) => [range]), styleAt = styles();
    const caret = selected[0].collapsed ? typedIn(selected[0]) : null;
    const seen = common((caret ? [caret] : nodes).map((node) => character(node, styleAt)));
    return {
      ...seen,
      ...(caret ? pending(caret, seen) : null),
      ...common(nodes.map((node) => paragraph(node, styleAt))),
      kind: kindOf(selected[0]),
      inFence: !own.length,
      plainText,
    };
  }

  CS.state = { read, has, shows, atCaret, typedIn, sizes, fontAt, colorAt: (el) => colorAt(el, styles()) };
})((globalThis.CS = globalThis.CS || {}));
