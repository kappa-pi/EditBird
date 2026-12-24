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

  // Writes both margins of every block, in pt.
  function setSpace(blocks, beforePt, afterPt) {
    const before = CS.cssText.fmtPt(beforePt), after = CS.cssText.fmtPt(afterPt);
    if (!before || !after || beforePt < 0 || afterPt < 0) return false;
    for (const el of blocks) {
      const style = el.getAttribute("style") || "";
      const changes = { "margin-top": before, "margin-bottom": after };
      // a shorthand would override what is written beside it: split it into its four sides
      const short = CS.cssText.getProp(style, "margin");
      if (short !== null) {
        const [t, r = t, , l = r] = CS.cssText.splitValue(short);
        Object.assign(changes, { margin: null, "margin-right": CS.cssText.getProp(style, "margin-right") || r,
          "margin-left": CS.cssText.getProp(style, "margin-left") || l });
      }
      el.setAttribute("style", CS.cssText.setProps(style, changes));
    }
    return true;
  }

  CS.para = { isBlock, blockOf, paragraphsIn, wrapLine, setSpace };
})((globalThis.CS = globalThis.CS || {}));
