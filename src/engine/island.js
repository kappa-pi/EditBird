/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.island: which part of the message is replaced as one piece, and what must never be touched.
// Pure: it reads the nodes it is handed and changes nothing.
(function (CS) {
  "use strict";

  // Parts of the message the writer did not write: quote, forwarded message, signature.
  const FENCE = "blockquote[type=cite],.moz-cite-prefix,.moz-forward-container,.moz-signature";

  const BLOCK = /^(P|DIV|TABLE|BLOCKQUOTE|UL|OL|DL|HR|H[1-6]|PRE|CENTER|ADDRESS|FIELDSET|SECTION|ARTICLE|HEADER|FOOTER|FORM)$/;
  const CONTAINER = /^(BODY|DIV|TD|TH|BLOCKQUOTE|CENTER|LI|DD|DT|ADDRESS|FIELDSET|SECTION|ARTICLE|HEADER|FOOTER|FORM|CAPTION)$/;
  const LIST = /^(UL|OL|DL)$/;
  const ITEM = /^(LI|DD|DT)$/;
  const TABLE_PART = /^(TABLE|TBODY|THEAD|TFOOT|TR|TD|TH|CAPTION|COLGROUP|COL)$/;

  const isElement = (n) => !!n && n.nodeType === 1;
  const isBlock = (n) => isElement(n) && BLOCK.test(n.nodeName);
  const isBr = (n) => !!n && n.nodeName === "BR";
  const isWs = (n) => !!n && n.nodeType === 3 && !/[^ \t\r\n]/.test(n.data);
  const isFence = (n) => isElement(n) && n.matches(FENCE);
  const isList = (n) => !!n && LIST.test(n.nodeName);
  // What a run of loose text and inline elements ends at.
  const isEdge = (n) => !n || isBr(n) || isBlock(n) || isFence(n);

  // The fence that is the node or holds it, or null.
  function fenceOf(node) {
    for (let n = node; n; n = n.parentNode) if (isFence(n)) return n;
    return null;
  }
  const holdsFence = (node) => isElement(node) && !!node.querySelector(FENCE);
  // Text or an inline element of a line of loose text, which an island can take in.
  const isLoose = (n) => !isEdge(n) && !holdsFence(n);

  // True when the text that starts (dir "nextSibling") or ends ("previousSibling") at this node, over
  // empty elements, has white space there.
  function spaceAt(node, dir) {
    const forward = dir === "nextSibling";
    for (let n = node; isLoose(n); n = n[dir]) {
      const text = n.textContent;
      if (text) return (forward ? /^[ \t\r\n]/ : /[ \t\r\n]$/).test(text);
      if (isElement(n) && (n.nodeName === "IMG" || n.querySelector("img"))) return false;
    }
    return false;
  }

  // Child indexes from `root` down to `node`; null when the node is not inside.
  function pathOf(node, root) {
    const path = [];
    for (let n = node; n !== root; n = n.parentNode) {
      if (!n || !n.parentNode) return null;
      path.unshift(Array.prototype.indexOf.call(n.parentNode.childNodes, n));
    }
    return path;
  }
  function resolve(path, root) {
    let n = root;
    for (const i of path) {
      n = n && n.childNodes[i];
      if (!n) return null;
    }
    return n;
  }

  // Whether the editor can replace a run of children of this element without touching the element.
  const solid = (parent) => CONTAINER.test(parent.nodeName) && !ITEM.test(parent.nodeName);

  // From the target (a run of siblings) to the run the editor can replace without touching
  // anything else. edge says what was done.
  function expand(firstNode, lastNode) {
    let first = firstNode, last = lastNode;
    const edge = {};
    // 1. climb out of parents that the editor would split or that cannot be parsed again
    for (;;) {
      const p = first.parentNode;
      if (ITEM.test(p.nodeName) || LIST.test(p.nodeName)) {
        let l = p;
        for (let q = p; q && !/^(TD|TH|BODY|BLOCKQUOTE|DIV)$/.test(q.nodeName); q = q.parentNode) if (LIST.test(q.nodeName)) l = q;
        first = last = l;
        edge.climb = "list";
        if (LIST.test(l.nodeName) && l.parentNode && !/^(LI|UL|OL|DL)$/.test(l.parentNode.nodeName) && CONTAINER.test(l.parentNode.nodeName)) break;
        if (ITEM.test(l.nodeName)) throw new Error("list item without a list");
        continue;
      }
      if (CONTAINER.test(p.nodeName)) break;
      edge.climb = p.nodeName.toLowerCase(); // inline parent, or a <p> or <h1> that holds a block
      first = last = p;
    }
    // 2. white space next to the island would be dropped: take it in
    const ws = () => {
      while (isWs(first.previousSibling)) { first = first.previousSibling; edge.ws = true; }
      while (isWs(last.nextSibling)) { last = last.nextSibling; edge.ws = true; }
    };
    ws();
    // The editor rewrites the spaces of loose text right beside what it replaces: to no-break ones
    // beside text, and beside a block or a <br> it drops them. So an end that lies in a line takes the
    // whole line in with its <br>, and one beside such a space takes in the line that has it.
    let open = isLoose(first) && !isWs(first);
    if (open || spaceAt(first.previousSibling, "previousSibling")) {
      while (isLoose(first.previousSibling)) { first = first.previousSibling; edge.line = true; }
    }
    open = isLoose(last) && !isWs(last);
    for (;;) {
      const next = last.nextSibling;
      if (!(open && (isBr(next) || isLoose(next))) && !spaceAt(next, "nextSibling")) break;
      while (isLoose(last.nextSibling)) last = last.nextSibling;
      if (isBr(last.nextSibling)) last = last.nextSibling;
      open = false;
      edge.line = true;
      ws();
    }
    // 3. a <br> right after the island would jump in front of it or disappear
    const f0 = first, l0 = last;
    let stuck = false;
    while (isBr(last.nextSibling) && !stuck) {
      let k = last.nextSibling;
      while (k.nextSibling && !isBlock(k.nextSibling) && !isFence(k.nextSibling)) k = k.nextSibling;
      if (k.nextSibling && !isFence(k.nextSibling)) {
        last = k.nextSibling;
        edge.br = "forward";
        ws();
      } else stuck = true;
    }
    if (stuck) { // no block to end on: back to a <br> or to the start of the parent
      last = l0;
      let k = f0;
      while (k.previousSibling && !isBr(k.previousSibling) && !isFence(k.previousSibling)) k = k.previousSibling;
      if (!isFence(k.previousSibling)) {
        first = k;
        edge.br = "back";
      } else { // a fence on both sides: the island ends with a white-space text node, its last <br> stays
        first = f0;
        while (last.nextSibling && !isBlock(last.nextSibling) && !isFence(last.nextSibling)) last = last.nextSibling;
        edge.br = "newline";
        edge.addNl = !(last.nodeType === 3);
      }
    }
    // 4. the last of several loose lines: the editor would join it to the line before it
    const before = first.previousSibling, after = last.nextSibling;
    if (isBr(before) && !isBlock(first) && !isBlock(last) && (!after || isBlock(after) || isFence(after))) {
      while (first.previousSibling && !isBlock(first.previousSibling) && !isFence(first.previousSibling)) first = first.previousSibling;
      edge.lines = true;
    }
    return { first, last, edge };
  }

  // The island with all loose lines round it, up to the next block or fence on both sides.
  function allLines(firstNode, lastNode) {
    const inLines = (n) => !!n && !isBlock(n) && !isFence(n) && !holdsFence(n);
    let first = firstNode, last = lastNode;
    while (inLines(first.previousSibling)) first = first.previousSibling;
    while (inLines(last.nextSibling)) last = last.nextSibling;
    return { first, last };
  }

  // The nodes from first to last (siblings), or null when last is not after first.
  function run(first, last) {
    const nodes = [];
    for (let n = first; n; n = n.nextSibling) {
      nodes.push(n);
      if (n === last) return nodes;
    }
    return null;
  }
  // True when the run is a fence, lies in one, or holds one.
  function touchesFence(first, last) {
    const nodes = run(first, last);
    return !!fenceOf(first) || !!fenceOf(last) || (!!nodes && nodes.some(holdsFence));
  }

  function outermost(node, root, test) {
    let found = null;
    for (let n = node; n && n !== root; n = n.parentNode) if (test(n)) found = n;
    return found;
  }
  // The outermost list around a node, up to the next cell or quote.
  function outermostList(node, root) {
    let found = null;
    for (let n = node; n && n !== root && !/^(TD|TH|BLOCKQUOTE)$/.test(n.nodeName); n = n.parentNode) if (isList(n)) found = n;
    return found;
  }

  // Range.compareBoundaryPoints constants.
  const START_TO_START = 0, START_TO_END = 1, END_TO_END = 2, END_TO_START = 3;

  // True when the range covers text or a picture.
  function holdsContent(range) {
    if (/[^ \t\r\n]/.test(range.toString())) return true;
    const top = range.commonAncestorContainer;
    return isElement(top) && [...top.querySelectorAll("img")].some((img) => range.intersectsNode(img));
  }

  // The writer's own parts of a range: the range itself, or what is left of it between the fences.
  // A part without text or picture is left out then. crossed: the range covers something of a
  // fence; a boundary at the very start or end of one does not. A caret is own text or nothing.
  function own(doc, range) {
    if (range.collapsed) {
      const inside = !!fenceOf(nodeAt(range.startContainer, range.startOffset, false));
      return { ranges: inside ? [] : [range.cloneRange()], crossed: inside };
    }
    const parts = [];
    let rest = range.cloneRange(), cut = false, crossed = false;
    for (const fence of doc.querySelectorAll(FENCE)) {
      const f = doc.createRange();
      f.selectNode(fence);
      if (rest.compareBoundaryPoints(START_TO_END, f) <= 0) break;
      if (rest.compareBoundaryPoints(END_TO_START, f) >= 0) continue;
      cut = true;
      const covered = rest.cloneRange();
      if (rest.compareBoundaryPoints(START_TO_START, f) < 0) {
        const before = rest.cloneRange();
        before.setEnd(f.startContainer, f.startOffset);
        parts.push(before);
        covered.setStart(f.startContainer, f.startOffset);
      }
      const beyond = rest.compareBoundaryPoints(END_TO_END, f) > 0;
      if (beyond) covered.setEnd(f.endContainer, f.endOffset);
      if (holdsContent(covered)) crossed = true;
      if (!beyond) {
        rest = null;
        break;
      }
      rest.setStart(f.endContainer, f.endOffset);
    }
    if (rest) parts.push(rest);
    return { ranges: cut ? parts.filter(holdsContent) : parts, crossed };
  }

  // The node a boundary point stands at. `before` takes the node that ends at the point.
  function nodeAt(container, offset, before) {
    if (container.nodeType !== 1 || !container.childNodes.length) return container;
    const i = before ? offset - 1 : offset;
    return container.childNodes[Math.min(Math.max(i, 0), container.childNodes.length - 1)];
  }

  // The first and last node of the run a range stands for.
  function runOfRange(doc, range) {
    const body = doc.body;
    let s = nodeAt(range.startContainer, range.startOffset, false);
    let e = range.collapsed ? s : nodeAt(range.endContainer, range.endOffset, true);
    // one picture selected
    if (!range.collapsed && s === e && s.nodeName === "IMG") return { first: s, last: s, kind: "picture" };
    // a boundary at the very edge of the body or a cell
    const lift = (n) => outermostList(n, body) || n;
    s = lift(s);
    e = lift(e);
    let box = s.parentNode === null ? s : s;
    while (box !== body && !(box !== s && box !== e && box.contains(e) && CONTAINER.test(box.nodeName) && !ITEM.test(box.nodeName))) box = box.parentNode;
    const childOf = (n) => {
      if (n === box) return null;
      let k = n;
      while (k.parentNode !== box) k = k.parentNode;
      return k;
    };
    let first = childOf(s) || box.firstChild, last = childOf(e) || box.lastChild;
    if (!first) return { first: box, last: box, kind: "text" };
    if (!run(first, last)) [first, last] = [last, first];
    // loose text and inline elements: the whole line
    if (!isBlock(first) && !isBr(first)) while (!isEdge(first.previousSibling)) first = first.previousSibling;
    if (!isBlock(last) && !isBr(last)) {
      while (!isEdge(last.nextSibling)) last = last.nextSibling;
      if (isBr(last.nextSibling)) last = last.nextSibling; // the <br> belongs to the line it ends
    }
    const kind = first === last && first.nodeName === "TABLE" ? "table" : first === last && isList(first) ? "list" : "text";
    return { first, last, kind };
  }

  // The island for a target: a node, or a Range that lies in own text (see own()). Returns
  //   {ok: true, kind, target: [first, last], island: [first, last], edge}
  // or {ok: false, reason: "fence" | "holds-fence"}.
  function of(doc, target) {
    const body = doc.body;
    let found;
    if (target.nodeType !== undefined) {
      const node = target;
      if (fenceOf(node)) return { ok: false, reason: "fence" };
      const table = TABLE_PART.test(node.nodeName) ? outermost(node, body, (n) => n.nodeName === "TABLE") : null;
      const list = isList(node) || ITEM.test(node.nodeName) ? outermostList(node, body) : null;
      const one = table || list || node;
      const kind = one.nodeName === "TABLE" ? "table" : isList(one) ? "list" : one.nodeName === "IMG" ? "picture" : "text";
      found = { first: one, last: one, kind };
    } else {
      if (fenceOf(nodeAt(target.startContainer, target.startOffset, false))) return { ok: false, reason: "fence" };
      found = runOfRange(doc, target);
    }
    if (touchesFence(found.first, found.last)) return { ok: false, reason: "holds-fence" };
    const grown = found.first === body ? { first: found.first, last: found.last, edge: {} } : expand(found.first, found.last);
    if (touchesFence(grown.first, grown.last)) return { ok: false, reason: "holds-fence" };
    return { ok: true, kind: found.kind, target: [found.first, found.last], island: [grown.first, grown.last], edge: grown.edge };
  }

  CS.island = {
    FENCE, fenceOf, isFence, isBlock, isBr, isWs, isList, pathOf, resolve, nodeAt, run, solid, expand, allLines, touchesFence, own, of,
  };
})((globalThis.CS = globalThis.CS || {}));
