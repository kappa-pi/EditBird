/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.char: character formatting on a detached copy of a part of the message. Pure: the functions
// work on the element they are handed. Needs engine/css-text.js.
//
// Positions are counted in units from the start of an element: one per character, one per <br> or
// <img>. They do not change when text nodes are split or elements are wrapped.
(function (CS) {
  "use strict";
  // White space directly inside these is layout of the source text, not content.
  const STRUCTURE = /^(TABLE|TBODY|THEAD|TFOOT|TR|UL|OL|DL|COLGROUP)$/;
  const UNIT = /^(BR|IMG)$/;
  // Never wrapped in a span; their content is.
  const NOT_INLINE = "p,div,h1,h2,h3,h4,h5,h6,li,ul,ol,dl,dt,dd,table,tbody,thead,tfoot,tr,td,th,caption,blockquote,pre,hr,center,address";

  function units(node) {
    if (node.nodeType === 3) {
      const layout = STRUCTURE.test(node.parentNode?.nodeName || "") && !/[^ \t\r\n]/.test(node.data);
      return layout ? 0 : node.data.length;
    }
    if (node.nodeType !== 1) return 0;
    if (UNIT.test(node.nodeName)) return 1;
    let n = 0;
    for (const child of node.childNodes) n += units(child);
    return n;
  }

  // Units from the start of `root` to the boundary point (container, offset) inside it.
  function offsetOf(root, container, offset) {
    let n = 0;
    if (container.nodeType === 3) n = Math.min(offset, units(container));
    else for (let i = 0; i < offset && i < container.childNodes.length; i++) n += units(container.childNodes[i]);
    for (let node = container; node !== root; node = node.parentNode) {
      if (!node.parentNode) return null;
      for (let p = node.previousSibling; p; p = p.previousSibling) n += units(p);
    }
    return n;
  }

  // The boundary point n units into `root`, as [container, offset]. A point between two nodes is
  // taken at the start of the second one, or with atEnd at the end of the first.
  function pointAt(root, n, atEnd) {
    let pos = 0, fallback = null;
    const find = (el) => {
      for (const child of el.childNodes) {
        const len = units(child);
        const index = () => Array.prototype.indexOf.call(el.childNodes, child);
        if (len && (atEnd ? n > pos && n <= pos + len : n >= pos && n < pos + len)) {
          if (child.nodeType === 3) return [child, n - pos];
          if (UNIT.test(child.nodeName)) return [el, index() + (n > pos ? 1 : 0)];
          return find(child);
        }
        if (len) fallback = child.nodeType === 3 ? [child, child.data.length] : [el, index() + 1];
        pos += len;
      }
      return null;
    };
    const found = find(root);
    if (found) return found;
    if (n <= 0 || !fallback) return [root, 0];
    return fallback;
  }

  // Splits the text node that n units falls strictly inside.
  function splitAt(root, n) {
    const [node, offset] = pointAt(root, n, false);
    if (node.nodeType === 3 && offset > 0 && offset < node.data.length) node.splitText(offset);
  }

  function setStyle(el, changes) {
    const style = CS.cssText.setProps(el.getAttribute("style") || "", changes);
    if (style) el.setAttribute("style", style);
    else el.removeAttribute("style");
  }
  const unwrap = (el) => el.replaceWith(...el.childNodes);

  // Takes every font size out of the content of an element.
  function stripSizes(el) {
    for (const d of [...el.querySelectorAll("*")]) {
      if (d.hasAttribute("style") && CS.cssText.getProp(d.getAttribute("style"), "font-size") !== null) setStyle(d, { "font-size": null });
      if (d.nodeName === "FONT") d.removeAttribute("size");
      if ((d.nodeName === "SPAN" || d.nodeName === "FONT") && !d.attributes.length) unwrap(d);
    }
  }

  const hasText = (node) => (node.nodeType === 3 ? units(node) > 0 : node.nodeType === 1 && [...node.childNodes].some(hasText));
  const isInline = (node) => node.nodeType === 3
    || (node.nodeType === 1 && !node.matches(NOT_INLINE) && !node.querySelector(NOT_INLINE));

  const isLayout = (node) => node.nodeType === 3 && !/[^ \t\r\n]/.test(node.data);
  const holdsBlock = (el) => [...el.children].some((child) => child.matches(NOT_INLINE));

  function sizeRun(run, size, parent) {
    while (run.length && run[run.length - 1].nodeName === "BR") run.pop(); // the <br> that ends the line stays outside
    while (run.length && run[0].nodeName === "BR") run.shift();
    if (!run.some(hasText)) return;
    if (run.every(isLayout) && holdsBlock(parent)) return; // the line break between two paragraphs
    let target = run.length === 1 && run[0].nodeName === "SPAN" ? run[0] : null;
    if (!target) {
      target = run[0].ownerDocument.createElement("span");
      run[0].before(target);
      target.append(...run);
    }
    stripSizes(target);
    setStyle(target, { "font-size": size });
  }

  function sizeWithin(el, pos, from, to, size) {
    let run = [];
    const flush = () => { if (run.length) sizeRun(run, size, el); run = []; };
    const loose = STRUCTURE.test(el.nodeName);
    for (const child of [...el.childNodes]) {
      const len = units(child);
      const inside = len > 0 ? pos >= from && pos + len <= to : run.length > 0 && pos < to;
      if (inside && !loose && isInline(child)) run.push(child);
      else {
        flush();
        if (child.nodeType === 1 && len > 0 && pos < to && pos + len > from) sizeWithin(child, pos, from, to, size);
      }
      pos += len;
    }
    flush();
  }

  // Gives the units from `from` to `to` inside `root` the size `pt`. A span that is covered whole
  // gets the size in its own style; other covered content is wrapped in one.
  function setSize(root, from, to, pt) {
    const size = CS.cssText.fmtPt(pt);
    if (!size || to <= from) return false;
    splitAt(root, to);
    splitAt(root, from);
    sizeWithin(root, 0, from, to, size);
    root.normalize();
    return true;
  }

  // An empty span at the boundary point, for text typed next. An empty span that is already there is
  // used again. Returns the span, or null where none can stand.
  function emptySpan(root, container, offset) {
    if (container.nodeName === "SPAN" && !units(container)) return container;
    if (STRUCTURE.test(container.nodeName)) return null; // not between rows or list items
    const span = root.ownerDocument.createElement("span");
    if (container.nodeType === 1 && !UNIT.test(container.nodeName)) container.insertBefore(span, container.childNodes[offset] || null);
    else if (container.nodeType !== 3 || offset <= 0) container.before(span);
    else {
      if (offset < container.data.length) container.splitText(offset);
      container.after(span);
    }
    return span;
  }

  // Lines through or under the text. They are not inherited: a child cannot take them away.
  const LINE_TAGS = { "line-through": /^(S|STRIKE|DEL)$/, underline: /^(U|INS)$/ };
  const LINE_PROPS = ["text-decoration", "text-decoration-line"];
  const lineWords = (el, prop) => CS.cssText.splitValue(CS.cssText.getProp(el.getAttribute("style") || "", prop) || "");
  const drawsLine = (el, line) => LINE_TAGS[line].test(el.nodeName) || LINE_PROPS.some((p) => lineWords(el, p).includes(line));
  // The outermost element from the node up to `root` that draws the line, or null.
  function lineOf(node, root, line) {
    let found = null;
    for (let n = node; n && n !== root; n = n.parentNode) if (n.nodeType === 1 && drawsLine(n, line)) found = n;
    return found;
  }
  function dropLine(el, line) {
    const changes = {};
    for (const p of LINE_PROPS) {
      const words = lineWords(el, p);
      if (words.includes(line)) changes[p] = words.filter((w) => w !== line).join(" ") || null;
    }
    if (Object.keys(changes).length) setStyle(el, changes);
  }

  // Turns the line on or off for text typed into an empty span. Off: the inline elements that draw it
  // are split at the span, and what else they carry is put round the span again. False when a whole
  // block draws the line.
  function toggleLine(span, root, line) {
    const top = lineOf(span, root, line);
    if (!top) {
      setStyle(span, { "text-decoration": [...lineWords(span, "text-decoration").filter((w) => w !== "none"), line].join(" ") });
      return true;
    }
    if (top.matches(NOT_INLINE)) return false;
    dropLine(span, line);
    for (let inner = span; inner !== top && top.contains(inner);) {
      const p = inner.parentNode, right = p.cloneNode(false), shell = p.cloneNode(false);
      while (inner.nextSibling) right.append(inner.nextSibling);
      p.after(inner);
      if (right.hasChildNodes()) inner.after(right);
      dropLine(shell, line);
      if (!LINE_TAGS[line].test(shell.nodeName) && (shell.nodeName !== "SPAN" || shell.attributes.length)) {
        inner.after(shell);
        shell.append(inner);
        inner = shell;
      }
      if (!p.hasChildNodes()) p.remove();
      if (p === top) break;
    }
    return true;
  }

  // An empty span that this file wrote and nobody typed into.
  function isLeftover(el) {
    return el.nodeName === "SPAN" && !el.hasChildNodes() && [...el.attributes].every((a) => a.name === "style")
      && CS.cssText.parseDecls(el.getAttribute("style") || "").every((d) => d.name === "font-size" || LINE_PROPS.includes(d.name));
  }

  // Gives an empty span the size.
  function sizeSpan(span, pt) {
    const size = CS.cssText.fmtPt(pt);
    if (size) setStyle(span, { "font-size": size });
    return !!size;
  }

  CS.char = { units, offsetOf, pointAt, setSize, sizeSpan, emptySpan, toggleLine, isLeftover };
})((globalThis.CS = globalThis.CS || {}));
