/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.para: paragraph formatting. Pure: the functions work on the elements they are handed.
// Needs engine/css-text.js and engine/island.js.
(function (CS) {
  "use strict";
  const SELECTOR = "p,h1,h2,h3,h4,h5,h6,li,pre,div,address";
  const HOLDS_BLOCKS = "p,h1,h2,h3,h4,h5,h6,li,pre,div,address,table,ul,ol,blockquote";
  // A <div> that only holds other blocks is a wrapper, not a paragraph.
  const isBlock = (el) => el.matches(SELECTOR) && !(el.nodeName === "DIV" && el.querySelector(HOLDS_BLOCKS));

  // Loose text in one of these belongs to no paragraph outside it.
  const HOLDER = /^(BODY|TD|TH|CAPTION|DIV|BLOCKQUOTE|CENTER|DD|DT|SECTION|ARTICLE|HEADER|FOOTER|FIELDSET|FORM)$/;

  // The nearest block around a node, inside `root`, or null: loose text.
  function blockOf(node, root) {
    for (let n = node; n && n !== root; n = n.parentNode) {
      if (n.nodeType !== 1) continue;
      if (isBlock(n)) return n;
      if (HOLDER.test(n.nodeName)) return null;
    }
    return null;
  }

  // The line of loose text around a node: the sibling nodes up to the next <br>, block or fence.
  // Null when it stands where no paragraph can be made.
  function lineOf(node) {
    let top = node;
    while (top.parentNode && !HOLDER.test(top.parentNode.nodeName)) top = top.parentNode;
    const isEnd = (n) => !n || CS.island.isBr(n) || CS.island.isBlock(n) || CS.island.isFence(n) || (n.nodeType === 1 && !!n.querySelector(HOLDS_BLOCKS));
    if (!top.parentNode || (isEnd(top) && !CS.island.isBr(top))) return null;
    const line = [top];
    if (CS.island.isBr(top)) {
      if (isEnd(top.previousSibling)) return line; // an empty line
      line[0] = top.previousSibling;
    }
    while (!isEnd(line[0].previousSibling)) line.unshift(line[0].previousSibling);
    while (!isEnd(line[line.length - 1].nextSibling)) line.push(line[line.length - 1].nextSibling);
    return line;
  }

  // What the range touches, in document order: blocks, and lines of loose text as arrays of
  // sibling nodes. A block the range only ends in front of is not touched; a block without text of
  // its own (a list item that holds paragraphs) stands back for the blocks in it. Empty loose lines
  // count only at a caret.
  function paragraphsIn(root, range) {
    const { startContainer: a, startOffset: ao, endContainer: b, endOffset: bo } = range;
    const found = new Set(), inLine = new Set();
    const add = (node, caret) => {
      const block = blockOf(node, root);
      if (block) found.add(block);
      else if (!inLine.has(node) && (caret || !CS.island.isBr(node))) {
        const line = lineOf(node);
        if (!line) return;
        found.add(line);
        for (const n of line) {
          inLine.add(n);
          if (n.nodeType === 1) for (const k of leaves(n)) inLine.add(k);
        }
      }
    };
    const top = range.commonAncestorContainer;
    const start = CS.island.nodeAt(a, ao, false);
    if (!range.collapsed) {
      for (const leaf of leaves(top.nodeType === 1 ? top : top.parentNode)) {
        if (!range.intersectsNode(leaf) || (leaf === b && bo === 0)) continue;
        add(leaf, false);
      }
    }
    if (!found.size) add((start.nodeType === 1 && leaves(start)[0]) || start, true);
    return [...found];
  }

  // Text, line breaks and pictures inside an element, in document order.
  function leaves(el) {
    const out = [], walker = el.ownerDocument.createTreeWalker(el, 5); // elements and text
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === 3 ? !CS.island.isWs(n) : /^(BR|IMG)$/.test(n.nodeName)) out.push(n);
    }
    return out;
  }

  // Makes a line of loose text a paragraph. The <br> that ended the line goes: the paragraph does.
  function wrapLine(line) {
    const p = line[0].ownerDocument.createElement("p"), end = line[line.length - 1].nextSibling;
    line[0].before(p);
    p.append(...line);
    if (CS.island.isBr(end) && !CS.island.isBr(line[0])) end.remove();
    return p;
  }

  function setStyle(el, changes) {
    const style = CS.cssText.setProps(el.getAttribute("style") || "", changes);
    if (style) el.setAttribute("style", style);
    else el.removeAttribute("style");
  }

  const SIDES = ["top", "right", "bottom", "left"];
  // The margin an element declares on one side, as written, or null.
  function marginOf(el, side) {
    const style = el.getAttribute("style") || "";
    const own = CS.cssText.getProp(style, `margin-${side}`);
    if (own !== null) return own;
    const short = CS.cssText.getProp(style, "margin");
    if (short === null) return null;
    const [t, r = t, b = t, l = r] = CS.cssText.splitValue(short);
    return { top: t, right: r, bottom: b, left: l }[side];
  }

  // Writes margins, {top, right, bottom, left} as CSS values; a side that is not given stays.
  function setMargins(el, values) {
    const changes = {};
    // a shorthand would override what is written beside it: split it into its four sides
    if (CS.cssText.getProp(el.getAttribute("style") || "", "margin") !== null) {
      for (const side of SIDES) changes[`margin-${side}`] = marginOf(el, side);
      changes.margin = null;
    }
    for (const side of SIDES) if (values[side] !== undefined) changes[`margin-${side}`] = values[side];
    setStyle(el, changes);
    completeSpacing(el);
  }

  // Writes both margins of every block, in pt.
  function setSpace(blocks, beforePt, afterPt) {
    const before = CS.cssText.fmtPt(beforePt), after = CS.cssText.fmtPt(afterPt);
    if (!before || !after || beforePt < 0 || afterPt < 0) return false;
    for (const el of blocks) setMargins(el, { top: before, bottom: after });
    return true;
  }

  // Makes a paragraph one that nobody formatted; answers the element that stands for it. A heading
  // becomes a <p>; a list item, and a paragraph in one, keeps its place in the list. Its text is not looked at.
  const PARAGRAPH = /^(text-align|text-indent|line-height|mso-line-height-(rule|alt)|border|background|(margin|padding|border|background)-.*|margin|padding)$/;
  const IN_LIST = /^(text-align|line-height|mso-line-height-(rule|alt)|border|background|(border|background)-.*)$/;
  function clearOwn(el) {
    const mine = el.closest("li") ? IN_LIST : PARAGRAPH;
    const names = CS.cssText.parseDecls(el.getAttribute("style") || "").map((d) => d.name).filter((name) => mine.test(name));
    if (names.length) setStyle(el, Object.fromEntries(names.map((name) => [name, null])));
    for (const name of ["align", "class", "data-cs-style"]) el.removeAttribute(name);
    if (!/^H[1-6]$/.test(el.nodeName)) return el;
    const p = el.ownerDocument.createElement("p");
    for (const { name, value } of el.attributes) p.setAttribute(name, value);
    p.append(...el.childNodes);
    el.replaceWith(p);
    return p;
  }

  // The alignment a computed style shows. Covers what the align attribute gives (-moz-center) and the
  // writing direction.
  function alignOf(computed) {
    const value = computed.textAlign.replace("-moz-", ""), rtl = computed.direction === "rtl";
    if (value === "start") return rtl ? "right" : "left";
    return value === "end" ? (rtl ? "left" : "right") : value;
  }

  // value: left, center, right or justify.
  function setAlign(blocks, value) {
    for (const el of blocks) {
      el.removeAttribute("align");
      setStyle(el, { "text-align": value });
      completeSpacing(el);
    }
  }

  // The declarations of a line spacing: one of {multiple}, {exactPt} and {clear: true}, which takes
  // it away; null when it is none of them or more than one.
  function lineSpacing({ multiple, exactPt, clear } = {}) {
    const given = (v) => v !== undefined && v !== null;
    if (clear === true && !given(multiple) && !given(exactPt)) return { "line-height": null, "mso-line-height-alt": null, "mso-line-height-rule": null };
    if (given(clear) || given(multiple) === given(exactPt)) return null;
    if (given(multiple)) {
      if (!Number.isFinite(multiple) || multiple < 0.5 || multiple > 10) return null;
      // A number, not a per cent: that is handed down as a length, and larger letters stand on each other.
      const line = String(Number(multiple.toFixed(2)));
      return { "line-height": line, "mso-line-height-alt": CS.cssText.wordLine(line), "mso-line-height-rule": null };
    }
    if (!Number.isFinite(exactPt) || exactPt < 1 || exactPt > 400) return null;
    return { "line-height": CS.cssText.fmtPt(exactPt), "mso-line-height-alt": null, "mso-line-height-rule": "exactly" };
  }
  function setLineSpacing(blocks, declarations) {
    for (const el of blocks) setStyle(el, declarations);
  }

  // Gives a line height without a unit what Word needs beside it, and takes that away where it belongs to
  // no such value: another program may have written the one without the other.
  function completeSpacing(el) {
    const style = el.getAttribute("style") || "", line = CS.cssText.lineHeightOf(style);
    if (/%$/.test(line ?? "")) return;
    const isExact = /^exactly$/i.test(CS.cssText.getProp(style, "mso-line-height-rule") ?? "");
    const wants = isExact ? null : CS.cssText.wordLine(line);
    if (CS.cssText.getProp(style, "mso-line-height-alt") !== wants) setStyle(el, { "mso-line-height-alt": wants });
  }

  // Left and right margin and first line of one block, in pt; what is not given stays. A block gets
  // both of its other margins too (top, bottom: used where it declares none), as some programs drop
  // the rest without them.
  function setIndent(el, { leftPt, rightPt, firstLinePt }, { top = 0, bottom = 0 } = {}) {
    const fmt = CS.cssText.fmtPt, values = {};
    if (marginOf(el, "top") === null) values.top = fmt(top);
    if (marginOf(el, "bottom") === null) values.bottom = fmt(bottom);
    if (leftPt !== undefined) values.left = fmt(leftPt);
    if (rightPt !== undefined) values.right = fmt(rightPt);
    setMargins(el, values);
    if (firstLinePt !== undefined) setStyle(el, { "text-indent": fmt(firstLinePt) });
  }

  // A horizontal line that other mail programs show too: the attributes for those that take no style.
  const RULE = { size: "1", color: "#a0a0a0", noshade: "", style: "border: none; border-top: 1pt solid #a0a0a0" };
  function rule(document) {
    const hr = document.createElement("hr");
    for (const [name, value] of Object.entries(RULE)) hr.setAttribute(name, value);
    return hr;
  }

  // Gives every paragraph and cell inside `root` the same font, size and line spacing, and takes
  // those from everything else. Lines of loose text become paragraphs, except in a cell, which takes
  // the format itself. Code keeps its font and headings keep their size. family, size: CSS values;
  // spacing: from lineSpacing(). Each may be null.
  function formatAll(root, { family, size, spacing }) {
    const newFamily = (el) => family && !el.closest("pre,code,tt,kbd,samp"), newSize = (el) => size && !el.closest("h1,h2,h3,h4,h5,h6");
    const drop = (el) => ({
      ...(newFamily(el) ? { "font-family": null } : null),
      ...(newSize(el) ? { "font-size": null } : null),
      ...(spacing ? { "line-height": null, "mso-line-height-alt": null, "mso-line-height-rule": null } : null),
    });
    const set = (el) => ({
      ...(newFamily(el) ? { "font-family": family } : null),
      ...(newSize(el) ? { "font-size": size } : null),
      ...spacing,
    });
    for (const el of [...root.querySelectorAll("*")]) {
      if (el.hasAttribute("style") && Object.keys(drop(el)).some((name) => CS.cssText.getProp(el.getAttribute("style"), name) !== null)) setStyle(el, drop(el));
      if (el.nodeName === "FONT") {
        if (newFamily(el)) el.removeAttribute("face");
        if (newSize(el)) el.removeAttribute("size");
      }
      // the editor marks what it inserted with _moz attributes: they are not formatting
      if ((el.nodeName === "SPAN" || el.nodeName === "FONT") && [...el.attributes].every((a) => a.name.startsWith("_moz"))) el.replaceWith(...el.childNodes);
    }
    root.normalize();
    const all = root.ownerDocument.createRange();
    all.selectNodeContents(root);
    for (const found of paragraphsIn(root, all)) {
      if (Array.isArray(found) && !/^(TD|TH)$/.test(found[0].parentNode.nodeName)) setMargins(wrapLine(found), { top: "0pt", bottom: "0pt" });
    }
    for (const el of root.querySelectorAll(`${SELECTOR},td,th`)) {
      if (isBlock(el) || el.matches("td,th")) setStyle(el, set(el));
    }
  }

  CS.para = {
    isBlock, blockOf, paragraphsIn, wrapLine, marginOf, setMargins, setSpace, alignOf, setAlign, lineSpacing,
    setLineSpacing, completeSpacing, setIndent, clearOwn, rule, formatAll,
  };
})((globalThis.CS = globalThis.CS || {}));
