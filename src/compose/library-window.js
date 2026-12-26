/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The compose side of the Quick Parts window (docs/library-window.md is the contract) and of the
// short name key. Answers the messages
//   {cs: "block.selection"}  the selection as a piece of HTML that stands by itself, with the data
//                            and the sizes of its pictures
//   {cs: "block.context"}    the persons and the subject of the message, and a token for them
//   {cs: "block.insert", html, text, token}  inserts a filled block, in one undo step
// and registers the commands blocks.window, blocks.saveSelection and blocks.expand. F3 expands the
// short name before the caret; without one the key keeps its meaning. Needs vendor/purify.min.js,
// engine/{css-text,sanitize,island,fields,blocks}.js and compose/{selection,replace,commands}.js.
(function (CS) {
  "use strict";
  if (CS.libraryWindow) return; // put in twice: one set of listeners serves

  const MAX_SELECTION = 2000000;
  const MAX_INSERT = 500000 + 1000000 + 26214400;
  const PICTURES = { count: 20, one: 8 * 1024 * 1024, all: 25 * 1024 * 1024 };
  const CELL = /^(TD|TH)$/;
  const ITEM = /^(LI|DT|DD)$/;
  const LIST = /^(UL|OL|DL)$/;
  const TABLE_ROWS = /^(TBODY|THEAD|TFOOT|TR|COLGROUP)$/;
  // What text is not split out of: a new block goes inside these.
  const CONTAINER = /^(BODY|DIV|TD|TH|BLOCKQUOTE|CENTER|LI|DD|DT|FIELDSET|SECTION|ARTICLE|HEADER|FOOTER|FORM|CAPTION)$/;
  const BLOCK = /^(ADDRESS|ARTICLE|BLOCKQUOTE|CENTER|DIV|DL|FIELDSET|FOOTER|FORM|H[1-6]|HEADER|HR|OL|P|PRE|SECTION|TABLE|UL)$/;
  const BLOCKS = "address,article,blockquote,center,div,dl,fieldset,footer,form,h1,h2,h3,h4,h5,h6,header,hr,ol,p,pre,section,table,ul,li,tr";
  const LINE = /^(P|H[1-6]|PRE|ADDRESS)$/;

  const no = (error) => ({ ok: false, error });
  const length = (node) => (node.nodeType === 3 ? node.length : node.childNodes.length);
  const index = (node) => Array.prototype.indexOf.call(node.parentNode.childNodes, node);
  const nearest = (node, test) => {
    let n = node;
    while (n && n !== document.body && !(n.nodeType === 1 && test.test(n.nodeName))) n = n.parentNode;
    return n || document.body;
  };

  // ---- the selection as a block ----

  // Ends that only touch a node do not take it: a triple click ends at the start of the next one.
  function trim(range) {
    const r = range.cloneRange(), body = document.body;
    while (!r.collapsed && r.endOffset === 0 && r.endContainer !== body) r.setEndBefore(r.endContainer);
    while (!r.collapsed && r.startOffset === length(r.startContainer) && r.startContainer !== body) r.setStartAfter(r.startContainer);
    return r.collapsed ? range : r;
  }

  // All of `node` lies in the range.
  function contains(range, node) {
    const all = document.createRange();
    all.selectNode(node);
    return range.compareBoundaryPoints(Range.START_TO_START, all) <= 0 && range.compareBoundaryPoints(Range.END_TO_END, all) >= 0;
  }
  // All that one sees in `node` lies in the range.
  function covers(range, node) {
    const bare = (part) => !part.toString() && !part.cloneContents().querySelector("img,hr,table");
    const before = document.createRange(), after = document.createRange();
    before.setStart(node, 0);
    before.setEnd(range.startContainer, range.startOffset);
    after.setStart(range.endContainer, range.endOffset);
    after.setEnd(node, node.childNodes.length);
    return bare(before) && bare(after);
  }
  const holds = (node, range) => node.contains(range.startContainer) && node.contains(range.endContainer);

  // A copy of what the range takes of `node`, or null. Cells and list items are taken whole.
  // The copies belong to `doc`, a document that loads nothing.
  function part(node, range, doc) {
    if (!range.intersectsNode(node)) return null;
    if (node.nodeType === 3) {
      const from = node === range.startContainer ? range.startOffset : 0;
      const to = node === range.endContainer ? range.endOffset : node.length;
      return to > from ? doc.createTextNode(node.data.slice(from, to)) : null;
    }
    if (node.nodeType !== 1) return null;
    if (!node.hasChildNodes() || contains(range, node)) return doc.importNode(node, true);
    if ((CELL.test(node.nodeName) || ITEM.test(node.nodeName)) && !holds(node, range)) return doc.importNode(node, true);
    const copy = doc.importNode(node, false);
    for (const child of node.childNodes) {
      const made = part(child, range, doc);
      if (made) copy.appendChild(made);
    }
    return copy.hasChildNodes() ? copy : null;
  }

  // The nodes a single range stands for.
  function piece(range, doc) {
    const body = document.body;
    let root = range.commonAncestorContainer;
    if (root.nodeType !== 1) root = root.parentNode;
    while (root !== body && TABLE_ROWS.test(root.nodeName)) root = root.parentNode;
    if (root.nodeName === "TABLE" || LIST.test(root.nodeName)) return [part(root, range, doc)].filter(Boolean);
    if (ITEM.test(root.nodeName) && covers(range, root) && LIST.test(root.parentNode.nodeName)) {
      const list = doc.importNode(root.parentNode, false);
      list.appendChild(doc.importNode(root, true));
      return [list];
    }
    let nodes = [...root.childNodes].map((child) => part(child, range, doc)).filter(Boolean);
    let at = root;
    // part of a paragraph: with the inline formatting around it
    while (at !== body && !BLOCK.test(at.nodeName) && !CONTAINER.test(at.nodeName)) {
      const wrap = doc.importNode(at, false);
      wrap.append(...nodes);
      nodes = [wrap];
      at = at.parentNode;
    }
    // a heading, preformatted text or a paragraph with a format of its own, taken whole, stays one
    const own = LINE.test(at.nodeName) && (at.nodeName !== "P" || [...at.attributes].some((a) => !a.name.startsWith("_moz")));
    if (own && covers(range, at)) {
      const wrap = doc.importNode(at, false);
      wrap.append(...nodes);
      nodes = [wrap];
    }
    return nodes;
  }

  // Selected cells of one table: the rows they stand in, with these cells.
  function cellPiece(cells, doc) {
    const table = cells[0].closest("table"), set = new Set(cells);
    const keep = (node) => {
      if (set.has(node)) return doc.importNode(node, true);
      if (node.nodeType !== 1 || CELL.test(node.nodeName)) return null;
      const copy = doc.importNode(node, false);
      for (const child of node.childNodes) {
        const made = keep(child);
        if (made) copy.appendChild(made);
      }
      return copy.hasChildNodes() ? copy : null;
    };
    return keep(table);
  }

  // The cell a range of a cell selection selects, or null.
  function selectedCell([c, o, d, e]) {
    const node = c === d && e === o + 1 && c.nodeName === "TR" ? c.childNodes[o] : null;
    return node && CELL.test(node.nodeName) ? node : null;
  }

  // Takes away what marks a part as a quote, a forwarded message or a signature, and the editor's
  // own attributes.
  function unmark(root) {
    for (const el of root.querySelectorAll("*")) {
      for (const a of [...el.attributes]) if (a.name.startsWith("_moz")) el.removeAttribute(a.name);
      if (el.hasAttribute("class")) {
        el.classList.remove("moz-cite-prefix", "moz-forward-container", "moz-signature");
        if (!el.classList.length) el.removeAttribute("class");
      }
      if (el.nodeName === "BLOCKQUOTE" && el.getAttribute("type") === "cite") {
        el.removeAttribute("type");
        el.removeAttribute("cite");
      }
    }
  }

  // The data: address of a picture the message shows, or null.
  async function dataOf(img) {
    try {
      const blob = await (await fetch(img.src)).blob();
      if (blob.type.startsWith("image/")) {
        return await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
      }
    } catch {
      // not an address that can be fetched: try what is drawn
    }
    try {
      if (!img.complete || !img.naturalWidth) return null;
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext("2d").drawImage(img, 0, 0);
      return canvas.toDataURL("image/png");
    } catch {
      return null;
    }
  }

  // The data and the shown sizes of the pictures of the copy, taken from those of the message.
  async function picturesOf(holder) {
    const pictures = {}, sizes = {};
    let count = 0, total = 0;
    const shown = [...document.body.querySelectorAll("img")];
    for (const copy of holder.querySelectorAll("img")) {
      const src = copy.getAttribute("src") || "";
      const img = shown.find((one) => one.getAttribute("src") === src);
      if (!src || !img) continue;
      if ((!copy.hasAttribute("width") || !copy.hasAttribute("height")) && img.complete && img.naturalWidth) {
        const box = img.getBoundingClientRect();
        sizes[src] = { width: Math.max(1, Math.round(box.width)), height: Math.max(1, Math.round(box.height)) };
      }
      // a picture in the HTML itself needs no entry, a linked one keeps its address
      if (/^(data|https?):/i.test(src) || Object.hasOwn(pictures, src) || count >= PICTURES.count) continue;
      const data = await dataOf(img);
      if (!data || data.length > PICTURES.one || total + data.length > PICTURES.all) continue;
      pictures[src] = data;
      count += 1;
      total += data.length;
    }
    return { pictures, sizes };
  }

  async function selection() {
    const plain = CS.commands.isPlainText();
    if (plain === null) return no("not-ready");
    if (plain) return no("plain-text");
    const { ranges } = CS.sel.current();
    const live = ranges.map((r) => CS.sel.rangeOf(r)).filter((r) => !r.collapsed);
    if (!live.length) return no("no-selection");
    const doc = document.implementation.createHTMLDocument("");
    const holder = doc.createElement("div");
    const cells = ranges.map(selectedCell);
    if (cells.every(Boolean) && new Set(cells.map((c) => c.closest("table"))).size === 1) {
      const table = cellPiece(cells, doc);
      if (table) holder.append(table);
    } else {
      for (const range of live) holder.append(...piece(trim(range), doc));
    }
    if (!holder.hasChildNodes()) return no("no-selection");
    unmark(holder);
    const html = holder.innerHTML;
    if (html.replace(/data:[^"'\s>]*/g, "").length > MAX_SELECTION) return no("too-large");
    return { ok: true, html, ...(await picturesOf(holder)) };
  }

  // ---- what fields are filled from ----

  // Tells one document from another: the token of a message that was replaced is not this one's.
  const instance = Math.random().toString(36).slice(2);

  async function context() {
    if (CS.commands.isPlainText() === null) return no("not-ready");
    const answer = await browser.runtime.sendMessage({ cs: "block.details" }).catch(() => null);
    if (!answer?.ok) return no("failed");
    const { to, cc, bcc, from, subject } = answer;
    return { ok: true, token: `${instance} ${JSON.stringify([to, cc, bcc, from, subject])}`, to, cc, bcc, from, subject };
  }

  // ---- the insert ----

  // Where a block goes: the selection, else the last one in the message, else the start. Of selected
  // cells the first one takes it.
  function target() {
    const { ranges } = CS.sel.current();
    const body = document.body;
    if (!ranges.length) return [body, 0, body, 0];
    const cell = selectedCell(ranges[0]);
    if (cell) return [cell, 0, cell, 0];
    const [a, ao, b, bo] = ranges[0];
    return ranges.length > 1 ? [a, ao, a, ao] : [a, ao, b, bo];
  }

  // A caret between blocks goes into the line beside it.
  function deepen(c, o) {
    while (c.nodeType === 1 && CONTAINER.test(c.nodeName)) {
      const next = c.childNodes[o], prev = c.childNodes[o - 1];
      if (next && next.nodeType === 1 && (LINE.test(next.nodeName) || CELL.test(next.nodeName)) && !CS.island.fenceOf(next)) [c, o] = [next, 0];
      else if ((!next || CS.island.fenceOf(next)) && prev && prev.nodeType === 1 && LINE.test(prev.nodeName) && !CS.island.fenceOf(prev)) {
        [c, o] = [prev, prev.childNodes.length];
      } else break;
    }
    return [c, o];
  }

  // The range to replace, made fit for the door: {range} or {error}.
  function placeOf([a, ao, b, bo]) {
    const { fenceOf, own } = CS.island;
    const collapsed = a === b && ao === bo;
    if (fenceOf(a) || fenceOf(b)) return { error: "fence" };
    if (!collapsed && own(document, CS.sel.rangeOf([a, ao, b, bo])).crossed) return { error: "fence" };
    // a selection over the edge of a cell: the cells stay as they are
    if (!collapsed && nearest(a, /^(TD|TH|BLOCKQUOTE)$/) !== nearest(b, /^(TD|TH|BLOCKQUOTE)$/)) [b, bo] = [a, ao];
    const range = document.createRange();
    if (a === b && ao === bo) {
      const [c, o] = deepen(a, ao);
      range.setStart(c, o);
      range.collapse(true);
    } else {
      range.setStart(a, ao);
      range.setEnd(b, bo);
    }
    return { range };
  }

  // The nodes the door replaces for a range: {first, last} or null.
  function islandOf(range) {
    let found = CS.island.of(document, range);
    if (!found.ok && range.collapsed && range.startContainer.nodeType === 1) {
      // a caret right before a signature or a quote: the node before it takes the block
      const before = range.startContainer.childNodes[range.startOffset - 1];
      if (before && !CS.island.fenceOf(before)) {
        const other = document.createRange();
        other.selectNode(before);
        found = CS.island.of(document, other);
      }
    }
    return found.ok ? found.target : null;
  }

  // The nodes of the block, as nodes of the message document. Sanitised here, whoever sent the HTML
  // (what is clean already stays as it is), and parsed where nothing is loaded.
  function nodesOf(html) {
    const clean = CS.sanitize.clean(html, { window, own: true }).html;
    const parsed = new DOMParser().parseFromString(`<!DOCTYPE html><body>${clean}`, "text/html");
    return [...parsed.body.childNodes].map((node) => document.importNode(node, true));
  }
  const isBlockNode = (n) => n.nodeType === 1 && (BLOCK.test(n.nodeName) || !!n.querySelector(BLOCKS));

  const empty = (n) => (n.nodeType === 3 ? !n.data.length
    : !/[^ \t\r\n]/.test(n.textContent) && !n.querySelector("img,hr,table"));

  // Puts the nodes at [c, o] of the copy `view`; returns where the caret goes.
  function place(view, c, o, nodes) {
    if (!nodes.some(isBlockNode)) {
      // inside a line: split the text only
      let ref;
      if (c.nodeType === 3) {
        ref = o === 0 ? c : o === c.length ? c.nextSibling : c.splitText(o);
        c = c.parentNode;
      } else ref = c.childNodes[o] || null;
      for (const node of nodes) c.insertBefore(node, ref);
      const last = nodes[nodes.length - 1];
      return last.nodeType === 3 ? [last, last.length] : [c, index(last) + 1];
    }
    // whole blocks: split the paragraph and the formatting around the caret
    let top = null;
    for (let n = c.nodeType === 1 ? c : c.parentNode; n !== view && !CONTAINER.test(n.nodeName); n = n.parentNode) top = n;
    let parent, ref, after = null;
    if (top) {
      parent = top.parentNode;
      const tail = document.createRange();
      tail.setStart(c, o);
      tail.setEnd(parent, index(top) + 1);
      const fragment = tail.extractContents();
      after = fragment.firstChild;
      ref = top.nextSibling;
      if (after && !empty(after)) parent.insertBefore(after, ref);
      else after = null;
      if (after) ref = after;
      if (empty(top)) top.remove();
    } else if (c.nodeType === 3) {
      parent = c.parentNode;
      ref = o === 0 ? c : o === c.length ? c.nextSibling : c.splitText(o);
    } else {
      parent = c;
      ref = c.childNodes[o] || null;
    }
    // a line break at the caret ended a line that the block ends now
    if (!after && ref && ref.nodeName === "BR") {
      const next = ref.nextSibling;
      ref.remove();
      ref = next;
    }
    for (const node of nodes) parent.insertBefore(node, ref);
    if (after) {
      let start = after;
      while (start.firstChild && !/^(TABLE|UL|OL)$/.test(start.nodeName)) start = start.firstChild;
      return start.nodeType === 3 ? [start, 0] : [start.parentNode, index(start)];
    }
    const last = nodes[nodes.length - 1];
    if (last.nodeType === 3) return [last, last.length];
    return LINE.test(last.nodeName) ? [last, last.childNodes.length] : [parent, index(last) + 1];
  }

  // The engine of the door: takes the selection out of the copy and puts the block there.
  function engineFor(range, nodes, first) {
    const { startContainer, startOffset, endContainer, endOffset, collapsed } = range;
    const parent = first.parentNode, start = index(first);
    return (view, map) => {
      const inCopy = (c, o) => {
        const m = map(c);
        if (m) return [m, o];
        if (c !== parent) return null;
        return [view, Math.min(Math.max(o - start, 0), view.childNodes.length)];
      };
      const a = inCopy(startContainer, startOffset), b = collapsed ? a : inCopy(endContainer, endOffset);
      if (!a || !b) return false;
      if (!collapsed) {
        const selected = document.createRange();
        selected.setStart(...a);
        selected.setEnd(...b);
        const lineOf = (n) => {
          for (let x = n; x && x !== view; x = x.parentNode) if (LINE.test(x.nodeName) || ITEM.test(x.nodeName)) return x;
          return null;
        };
        const from = lineOf(a[0]), to = lineOf(b[0]);
        selected.deleteContents();
        // two paragraphs that lost their ends become one, as with typing over them
        if (from && to && from !== to && from.parentNode === to.parentNode) {
          from.append(...to.childNodes);
          to.remove();
        }
        for (const el of [...view.querySelectorAll("b,i,u,s,em,strong,span,font,a,sub,sup")]) {
          if (!el.firstChild && el !== a[0]) el.remove();
        }
      }
      return place(view, a[0], a[1], nodes);
    };
  }

  const REPORT = {
    fence: "fence", "not-applied": "not-applied", "not-restored": "not-restored", changed: "not-applied", "hidden-style": "hidden-style",
  };

  // Replaces the range [a, ao, b, bo] with the block, in one undo step: {ok, steps} or {ok, error}.
  function put(html, text, points) {
    const { range, error } = placeOf(points);
    if (error) return no(error);
    if (CS.commands.isPlainText()) {
      CS.sel.set([[range.startContainer, range.startOffset, range.endContainer, range.endOffset]], false);
      return document.execCommand("insertText", false, text) ? { ok: true, steps: 1 } : no("not-applied");
    }
    const nodes = nodesOf(html);
    if (!nodes.length) return no("bad-argument");
    const found = islandOf(range);
    if (!found) return no("fence");
    const [first, last] = found;
    const inline = !nodes.some(isBlockNode) && first === last && first.nodeType === 1
      && /^(P|H[1-6]|DIV)$/.test(first.nodeName) && first.contains(range.startContainer) && first.contains(range.endContainer);
    CS.sel.set([[range.startContainer, range.startOffset, range.endContainer, range.endOffset]], false);
    try {
      const report = CS.door.replace(found, engineFor(range, nodes, first), { content: inline });
      if (!report.ok) return no(REPORT[report.error] ?? "failed");
      return report.unchanged ? no("not-applied") : { ok: true, steps: 1 };
    } catch (e) {
      console.error(e);
      return no("failed");
    }
  }

  async function insert({ html, text, token }) {
    if (![html, text, token].every((value) => typeof value === "string")) return no("bad-argument");
    if (html.length > MAX_INSERT || text.length > MAX_INSERT) return no("too-large");
    const now = await context();
    if (!now.ok) return now;
    if (now.token !== token) return no("changed");
    return put(html, text, target());
  }

  // ---- the short name ----

  // The saved blocks, kept at hand: the key has to be taken or left at once.
  let store = null;

  // The text of the caret's line before the caret, as [node, end] pieces of its text nodes.
  function lineBefore() {
    const s = window.getSelection(), body = document.body;
    if (!s.rangeCount || !s.isCollapsed) return null;
    let node = s.anchorNode, offset = s.anchorOffset, count = 0;
    if (!body.contains(node) || CS.island.fenceOf(node)) return null;
    const stops = (el) => /^(BR|IMG)$/.test(el.nodeName) || BLOCK.test(el.nodeName) || CONTAINER.test(el.nodeName);
    const pieces = [];
    while (count <= 201 && node) {
      if (node.nodeType === 3) {
        if (offset > 0) pieces.unshift([node, offset]);
        count += offset;
      } else if (offset > 0) {
        const child = node.childNodes[offset - 1];
        if (child.nodeType === 1 && stops(child)) break;
        node = child;
        offset = length(child);
        continue;
      }
      if (node.nodeType === 1 && stops(node)) break;
      offset = index(node);
      node = node.parentNode;
    }
    return pieces.length ? pieces : null;
  }

  // The block whose short name stands before the caret, with the range of the name, or null.
  function shortName() {
    if (!store) return null;
    const pieces = lineBefore();
    if (!pieces) return null;
    const found = CS.blocks.byShortName(store, pieces.map(([node, end]) => node.data.slice(0, end)).join(""));
    if (!found) return null;
    let need = found.typed.length, i = pieces.length - 1;
    while (i > 0 && need > pieces[i][1]) need -= pieces[i--][1];
    const [endNode, end] = pieces[pieces.length - 1];
    return { id: found.block.id, typed: found.typed, points: [pieces[i][0], pieces[i][1] - need, endNode, end] };
  }

  const result = (ok, error = null, notice = null) => ({ ok, steps: ok ? 1 : 0, notice, error });

  // Replaces the short name before the caret with its block.
  async function expand(found = shortName()) {
    if (!found) return result(false, "no-short-name");
    const made = await browser.runtime.sendMessage({ cs: "block.expand", id: found.id }).catch(() => null);
    if (!made?.ok) {
      // a field the message cannot fill is asked for in the window
      if (made?.error === "needs-window") await browser.runtime.sendMessage({ cs: "library.open", block: found.id });
      return result(false, made?.error ?? "not-ready");
    }
    const [a, ao, b, bo] = found.points;
    const still = a.isConnected && b.isConnected && CS.sel.rangeOf(found.points).toString() === found.typed;
    if (!still) return result(false, "not-applied");
    const done = put(made.html, made.text, [a, ao, b, bo]);
    if (!done.ok) return result(false, done.error);
    const { quickPartsUsed } = await browser.storage.local.get("quickPartsUsed");
    await browser.storage.local.set({ quickPartsUsed: { ...quickPartsUsed, [found.id]: Date.now() } });
    return result(true, null, made.lost ? "picture-missing" : null);
  }

  // ---- the commands ----

  const openWindow = (save) => {
    browser.runtime.sendMessage({ cs: "library.open", save }).catch((e) => console.error(e));
    return { ok: true, steps: 0, notice: null, error: null };
  };
  // anyMode: a plain-text message takes the text of a block
  CS.commands.register("blocks.window", { whole: true, anyMode: true, run: () => openWindow(false) });
  CS.commands.register("blocks.saveSelection", {
    whole: true,
    run: () => {
      const { ranges } = CS.sel.current();
      return ranges.some(([a, ao, b, bo]) => a !== b || ao !== bo) ? openWindow(true) : result(false, "no-selection");
    },
  });
  CS.commands.register("blocks.expand", { whole: true, anyMode: true, run: () => expand() });

  CS.libraryWindow = { selection, context, insert, shortName, expand };

  if (typeof browser === "undefined" || !browser.runtime?.onMessage) return;

  const failed = (e) => {
    console.error(e);
    return no("failed");
  };
  const HANDLERS = {
    "block.selection": () => selection(),
    "block.context": () => context(),
    "block.insert": (message) => insert(message),
  };
  browser.runtime.onMessage.addListener((message, sender) => {
    if (!Object.hasOwn(HANDLERS, message?.cs ?? "")) return undefined;
    // only the Quick Parts window of this compose window reads and inserts
    return CS.fromOwnWindow(sender, "ui/library/library.html", "window")
      .then((own) => (own ? HANDLERS[message.cs](message) : no("gone"))).catch(failed);
  });

  const read = () => browser.storage.local.get("quickParts").then((value) => {
    store = value.quickParts ? CS.blocks.validateStore(value.quickParts).store : null;
  }).catch((e) => console.error(e));
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.quickParts) read();
  });
  read();

  // F3, as in Outlook: taken only when a known short name stands before the caret.
  document.addEventListener("keydown", (event) => {
    if (event.key !== "F3" || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
    if (event.isComposing) return;
    const found = shortName();
    if (!found) return;
    event.preventDefault();
    event.stopPropagation();
    expand(found).then((done) => {
      if (!done.ok || done.notice) return browser.runtime.sendMessage({ cs: "report", result: done });
      return undefined;
    }).catch((e) => console.error(e));
  }, true);
})((globalThis.CS = globalThis.CS || {}));
