/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.state: what the formatting at the selection is, for the menus and the toolbar. Size, font and
// colour are the values the message declares (tags and inline styles up the ancestors) as long as
// they are the ones in effect, else the computed ones. color "auto": the text has the colour of the
// message as a whole and none is declared. null: the value differs within the selection.
// Needs engine/{css-text,island,para}.js and compose/{selection,commands}.js.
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

  function character(node, styleAt) {
    const elements = chain(node), computed = styleAt(elements[0]);
    // the declared value when nothing further in or stronger overrides it
    const inEffect = (prop, read) => {
      const found = declared(elements, read);
      return found && styleAt(found.el)[prop] === computed[prop] ? found.value : null;
    };
    const family = inEffect("fontFamily", (el) => styleOf(el, "font-family") || (el.nodeName === "FONT" ? el.getAttribute("face") : null));
    const size = inEffect("fontSize", (el) => toPt(styleOf(el, "font-size")) ?? (el.nodeName === "FONT" ? FONT_SIZE_PT[el.getAttribute("size")] : null));
    const color = inEffect("color", (el) => styleOf(el, "color") || (el.nodeName === "FONT" ? el.getAttribute("color") : null));
    const mark = declared(elements.filter((el) => !el.matches(LAYOUT)), (el) => styleOf(el, "background-color"));
    const line = (name) => elements.some((el) => styleAt(el).textDecorationLine.split(" ").includes(name));
    return {
      fontName: firstFamily(family || computed.fontFamily),
      sizePt: size ?? toPt(computed.fontSize),
      bold: Number(computed.fontWeight) >= 600,
      italic: computed.fontStyle !== "normal",
      underline: line("underline"),
      strike: line("line-through"),
      color: !color && computed.color === styleAt(document.body).color ? "auto" : CS.cssText.normalizeColor(color || computed.color),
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

  // Covers what the align attribute gives (-moz-center) and the writing direction.
  function alignOf(computed) {
    const value = computed.textAlign.replace("-moz-", ""), rtl = computed.direction === "rtl";
    if (value === "start") return rtl ? "right" : "left";
    return value === "end" ? (rtl ? "left" : "right") : value;
  }

  function paragraph(node, styleAt) {
    const elements = chain(node);
    const block = CS.para.blockOf(node, document.body) || elements.find((el) => el.matches("td,th,body")) || document.body;
    const computed = styleAt(block);
    return {
      align: alignOf(styleAt(elements.find((el) => el.matches(LAYOUT)) || block)),
      lineHeight: declared(elements, (el) => styleOf(el, "line-height"))?.value || "normal",
      spaceBeforePt: margin(block, "top") ?? toPt(computed.marginTop),
      spaceAfterPt: margin(block, "bottom") ?? toPt(computed.marginBottom),
      indentLeftPt: margin(block, "left") ?? toPt(computed.marginLeft),
      firstLinePt: toPt(styleOf(block, "text-indent")) ?? 0,
      block: block.nodeName.toLowerCase(),
    };
  }

  // One value for all parts, or null.
  function common(parts) {
    const out = {};
    for (const key of Object.keys(parts[0])) out[key] = parts.every((p) => p[key] === parts[0][key]) ? parts[0][key] : null;
    return out;
  }

  // The text nodes the range covers, or the node at the caret.
  function nodesOf(range) {
    const { startContainer: a, startOffset: ao, endContainer: b, endOffset: bo } = range;
    const caret = CS.island.nodeAt(a, ao, false);
    if (range.collapsed) return [caret];
    const out = [];
    const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
    for (let n = walker.currentNode.nodeType === 3 ? walker.currentNode : walker.nextNode(); n && out.length < 500; n = walker.nextNode()) {
      if (!range.intersectsNode(n) || !/[^ \t\r\n]/.test(n.data)) continue;
      if ((n === a && ao >= n.data.length) || (n === b && bo === 0)) continue;
      out.push(n);
    }
    return out.length ? out : [caret];
  }

  // At a caret the editor also knows what was switched on or off for the text typed next.
  // In a <font> it does not see the lines that an element outside draws.
  function pending(caret, seen) {
    const was = document.queryCommandState("styleWithCSS");
    document.execCommand("styleWithCSS", false, true);
    const on = (command) => document.queryCommandState(command);
    const out = { bold: on("bold"), italic: on("italic"), underline: on("underline"), strike: on("strikeThrough") };
    document.execCommand("styleWithCSS", false, was);
    if (chain(caret)[0].nodeName === "FONT") for (const key of ["underline", "strike"]) out[key] = out[key] || seen[key];
    return out;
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
    const own = selected.flatMap((range) => CS.island.own(document, range).ranges);
    const nodes = (own.length ? own : selected).flatMap(nodesOf), styleAt = styles();
    const seen = common(nodes.map((node) => character(node, styleAt)));
    return {
      ...seen,
      ...(selected[0].collapsed ? pending(nodes[0], seen) : null),
      ...common(nodes.map((node) => paragraph(node, styleAt))),
      kind: kindOf(selected[0]),
      inFence: !own.length,
      plainText,
    };
  }

  CS.state = { read };
})((globalThis.CS = globalThis.CS || {}));
