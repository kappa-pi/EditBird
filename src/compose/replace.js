/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.door: replaces one part of the message ("island") with what an engine function makes of a
// copy of it. The message changes only through one document.execCommand("insertHTML"), so one undo
// step takes it back. Needs engine/{island,char}.js and compose/selection.js.
//
//   CS.door.replace(target, engine, opts) -> report
//     target  an element, or [first, last] = a run of sibling nodes
//     engine  function(view, map): edits the copy in place. view is a detached <div> that holds the
//             copy of the target; map(node) is the copy of an original node (null outside the island).
//             It may return an element of the copy, or [node, offset]: the caret goes there, also when
//             nothing else has changed. false: nothing to do.
//     opts    content: true    the target is one block; try with its content alone first
//             fence: true      the run is or holds a part the writer did not write, and he agreed to
//                              have it changed
//             units: true      the engine splits and wraps text: keep the ends of the selection by
//                              counting characters, not by node
//   report: ok, unchanged (nothing to do, nothing inserted), error ("fence", "changed", "not-applied",
//           "not-restored", "exception"), diff, edge, island, normalised, filledCells, inputEvents,
//           undone, messageRestored. "hidden-style": a <style>, <meta>, <link>, <title> or <base>
//           would stand at the top of what is inserted, which the editor cannot undo; see partOf()
//   CS.door.insert(parent, index, nodes) -> report: puts new nodes between two children, one undo
//           step, for a place where no node can be replaced; the nodes beside it stay as they are
//   CS.door.undo(isBack, least, most): takes steps back until isBack() holds
(function (CS) {
  "use strict";
  const indexOf = (n) => Array.prototype.indexOf.call(n.parentNode.childNodes, n);
  // The mail program leaves such elements in a quote, and so in the text of a writer who takes a part out
  // of it. An insert that has one at its top cannot be undone; one level down, or in what is taken
  // away, it does no harm.
  const isHead = (n) => /^(?:BASE|LINK|META|STYLE|TITLE)$/.test(n.nodeName);
  const maxOffset = (n) => (n.nodeType === 1 ? n.childNodes.length : n.data.length);
  const describe = (n) => (!n ? "(nothing)" : n.nodeType === 3 ? `#text ${JSON.stringify(n.data.slice(0, 60))}`
    : n.nodeType === 1 ? n.cloneNode(false).outerHTML.slice(0, 200) : n.nodeName);

  // Same node, children not looked at. The editor marks what it inserted with _moz attributes,
  // which are never written out.
  const attrs = (n) => [...n.attributes].filter((x) => !x.name.startsWith("_moz"));
  function sameShallow(a, b) {
    if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) return false;
    if (a.nodeType !== 1) return a.data === b.data;
    const x = attrs(a);
    return x.length === attrs(b).length && x.every((k) => b.getAttribute(k.name) === k.value);
  }
  // First difference between two node lists, or null.
  function firstDiff(want, got, where = "") {
    const n = Math.max(want.length, got.length);
    for (let i = 0; i < n; i++) {
      const a = want[i], b = got[i], at = `${where}/${i}`;
      if (!a || !b || !sameShallow(a, b)) return { at, want: describe(a), got: describe(b) };
      const d = a.nodeType === 1 ? firstDiff(a.childNodes, b.childNodes, at) : null;
      if (d) return d;
    }
    return null;
  }

  // What stands beside the island in loose text, to the end of the next line, each node with a copy:
  // the editor may change the spaces there.
  function beside(node, dir) {
    const out = [];
    let breaks = 0;
    for (let n = node; n && !CS.island.isBlock(n) && !CS.island.isFence(n) && breaks < 2; n = n[dir]) {
      out.push([n, n.cloneNode(true)]);
      if (CS.island.isBr(n)) breaks++;
    }
    return out;
  }

  // The <br> at the very end of the island, or null. Tables are not concerned. Alone in its block
  // (<p><br></p>) it is padding; behind a block or an empty span the editor doubles or drops it, so the island then
  // needs a white-space node behind it.
  function lastBr(holder) {
    let n = holder.lastChild;
    while (n && n.nodeType === 1 && n.nodeName !== "TABLE" && n.lastChild) n = n.lastChild;
    if (!CS.island.isBr(n) || n.parentNode === holder) return null;
    if (!n.previousSibling || CS.island.isBr(n.previousSibling)) return { br: n, padding: true };
    return CS.island.isBlock(n.previousSibling) || !CS.char.units(n.previousSibling) ? { br: n, padding: false } : null;
  }

  // What of a run with such an element at its top has to be inserted: {front, back}, the nodes that stay
  // at its start and its end, up to the elements concerned. null: one of them stands within the change.
  // old: the nodes of the message, fresh: those of the copy the engine changed.
  function partOf(old, fresh) {
    const was = document.createElement("div");
    was.append(...old.map((n) => n.cloneNode(true)));
    fillCells(was); // as in the copy
    const nodes = [...was.childNodes], most = Math.min(nodes.length, fresh.length);
    const same = (a, b) => !firstDiff([a], [b]);
    let front = 0, back = 0;
    while (front < most && same(nodes[front], fresh[front])) front++;
    while (back < most - front && same(nodes.at(-1 - back), fresh.at(-1 - back))) back++;
    front = fresh.slice(0, front).findLastIndex(isHead) + 1;
    const behind = fresh.slice(fresh.length - back).findIndex(isHead);
    back = behind < 0 ? 0 : back - behind;
    return fresh.slice(front, fresh.length - back).some(isHead) ? null : { front, back };
  }

  // The editor or its HTML parser would do these anyway: rows get a <tbody>, a <p> or heading that
  // holds a block becomes a <div>, white space directly inside a list goes. Done here first, so
  // that the intended structure is the one that comes out.
  function normalise(root) {
    const doc = root.ownerDocument;
    let n = 0;
    for (const l of root.querySelectorAll("ul,ol,dl")) {
      for (const c of [...l.childNodes]) if (CS.island.isWs(c)) { c.remove(); n++; }
    }
    for (const t of root.querySelectorAll("table")) {
      let body = null;
      for (const c of [...t.childNodes]) {
        if (c.nodeName === "TR") {
          if (!body) { body = doc.createElement("tbody"); c.before(body); }
          body.appendChild(c);
          n++;
        } else if (c.nodeType === 1) body = null;
      }
    }
    for (const p of root.querySelectorAll("p,h1,h2,h3,h4,h5,h6")) {
      if (!p.querySelector("table,p,div,ul,ol,blockquote,hr,pre")) continue;
      const d = doc.createElement("div");
      for (const a of p.attributes) d.setAttribute(a.name, a.value);
      d.append(...p.childNodes);
      p.replaceWith(d);
      n++;
    }
    return n;
  }

  // A <template> goes with all that is in it, as the sanitiser removes it: nobody sees what it holds,
  // and a change around one that writes it again cannot be undone.
  function dropUnseen(root) {
    const found = root.querySelectorAll("template");
    for (const el of found) el.remove();
    return found.length;
  }

  // A picture that the mail program put in has no size at all. A command that rewrites it anyway
  // writes the size it is shown at into the copy, so it needs no undo step of its own.
  function writeSizes(root, copies) {
    const fitted = CS.pictureCommands?.fittedSize;
    if (!fitted) return;
    const sizeless = (img) => ["width", "height"].every((side) => !img.getAttribute(side)?.trim()
      && !CS.cssText.getProp(img.getAttribute("style") || "", side));
    for (const [old, copy] of copies) {
      if (old.nodeName !== "IMG" || !old.getClientRects().length || !root.contains(copy) || !sizeless(old) || !sizeless(copy)
        || copy.getAttribute("src") !== old.getAttribute("src")) continue;
      const size = fitted(old);
      if (!size) continue; // it did not load
      copy.setAttribute("width", String(size.width));
      copy.setAttribute("height", String(size.height));
    }
  }

  // A cell with nothing to stand on (<td></td>) does not survive an insert: give it a <br>.
  function fillCells(root) {
    let n = 0;
    for (const cell of root.querySelectorAll("td,th")) {
      if (cell.querySelector("br,img,hr,table,ul,ol,input,video")) continue;
      if (/[^ \t\r\n]/.test(cell.textContent)) continue;
      let at = cell;
      while (at.lastElementChild) at = at.lastElementChild;
      at.appendChild(root.ownerDocument.createElement("br"));
      n++;
    }
    return n;
  }

  // Two text nodes in a row come out of an insert as one: join them, and drop empty ones, before it.
  function joinText(root, marks) {
    const walker = root.ownerDocument.createTreeWalker(root, 4), texts = []; // text nodes
    for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n);
    for (const n of texts) {
      const p = n.previousSibling;
      if (n.data && !(p && p.nodeType === 3)) continue;
      for (const m of marks) {
        if (m.m === n && p && p.nodeType === 3) Object.assign(m, { m: p, off: p.data.length + m.off });
        else if (m.m === n) Object.assign(m, { m: n.parentNode, off: indexOf(n), next: n.nextSibling, prev: p });
        if (m.prev === n) m.prev = p;
        if (m.next === n) m.next = p ? null : n.nextSibling;
      }
      if (p && p.nodeType === 3) p.data += n.data;
      n.remove();
    }
  }

  // The editor scrolls to the selection in a later frame: put the position back now, in the next two
  // frames, and once more when a picture without a size has loaded.
  function keepScroll(sx, sy, imgs = []) {
    scrollTo(sx, sy);
    let n = 0, y = scrollY;
    const put = () => { if (scrollX !== sx || scrollY !== sy) scrollTo(sx, sy); y = scrollY; };
    const frame = () => { put(); if (++n < 2) requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
    for (const i of imgs) {
      if (!i.complete || !i.naturalWidth) i.addEventListener("load", () => { if (Math.abs(scrollY - y) < 2) put(); }, { once: true });
    }
  }
  function caretVisible() {
    let n = getSelection().focusNode;
    if (!n) return false;
    if (n.nodeType !== 1) n = n.parentNode;
    const q = n.getBoundingClientRect();
    return q.bottom > 0 && q.top < innerHeight;
  }

  // Undo leaves the whole island selected (the next key would delete it), redo puts the caret behind
  // it. Both bring back the same node objects, so the journal keeps nodes and puts the right
  // selection back. Only the selection is changed here.
  let revision = 0;
  const journal = [];
  const isDone = (j) => (j.inserted ? j.inserted.isConnected && !j.original?.isConnected : !j.original.isConnected);

  // An insert that was taken back stays in the redo list, and no command empties that list without
  // leaving a step or a change. So its redo is refused, until a new edit drops it. above: the steps
  // the user has undone since then; those can be redone.
  let rejected = false, above = 0;

  function onInput(event) {
    revision++;
    const undo = event.inputType === "historyUndo";
    if (!undo && event.inputType !== "historyRedo") {
      rejected = false;
      return;
    }
    above += undo ? 1 : -1;
    for (const j of journal) {
      const done = isDone(j);
      if (done === j.done) continue;
      j.done = done;
      if (done === undo) continue; // a node of this entry came or went with another step
      const sx = scrollX, sy = scrollY; // the scroll of undo itself comes later
      const want = done ? j.after : j.before;
      if (CS.sel.set(want.ranges, want.back) && caretVisible()) keepScroll(sx, sy);
    }
  }
  function onBeforeInput(event) {
    if (event.inputType === "historyRedo" && rejected && above <= 0) event.preventDefault();
  }
  if (typeof document !== "undefined") {
    document.addEventListener("input", onInput, true);
    document.addEventListener("beforeinput", onBeforeInput, true);
  }

  // original: a node the insert removed, inserted: one it added (either may be null).
  function remember(original, inserted, before, after) {
    for (const j of journal) j.done = isDone(j);
    if (!original && !inserted) return;
    journal.push({ original, inserted, done: true, before, after });
    if (journal.length > 200) journal.shift();
  }

  // Calls undo until isBack() says the message is as it was; `least` steps at the least. An undo with
  // nothing left to undo sends no event. Returns what the report says about it.
  function takeBack(isBack, least, most = 6) {
    let undone = 0, back = !least && isBack();
    while (!back && undone < most) {
      const seen = revision;
      document.execCommand("undo");
      if (revision === seen) break;
      undone++;
      back = isBack();
    }
    if (!back) for (let i = 1; i < undone; i++) document.execCommand("redo"); // keep earlier steps
    if (undone) {
      rejected = true;
      above = 0;
    }
    return { undone, messageRestored: back };
  }

  // One command of the editor itself. When it fails after it has changed the message, the change is
  // taken back. Returns {ok, steps, error}.
  function native(command) {
    const seen = revision, before = document.body.innerHTML, sel = CS.sel.read();
    const ok = document.execCommand(command);
    if (ok || revision === seen) return { ok, steps: revision === seen ? 0 : 1, error: ok ? null : "command-failed" };
    const { messageRestored } = takeBack(() => document.body.innerHTML === before, 1);
    CS.sel.set(sel.ranges, sel.back);
    return { ok: false, steps: 0, error: messageRestored ? "command-failed" : "not-restored" };
  }

  // The ways to insert, tried in this order; a failed one is undone before the next. "newline" puts a
  // white-space node behind the island, for the ends that the editor would change; "lines" takes in all
  // loose text round it.
  function replace(target, engine, opts = {}) {
    const [first, last] = Array.isArray(target) ? target : [target, target];
    if (!CS.island.run(first, last) || !first.parentNode) throw new Error("the target is not a run of siblings");
    if (!opts.fence && CS.island.touchesFence(first, last)) return { ok: false, error: "fence" };
    const ways = first === document.body ? ["content"] : opts.content ? ["content", "island", "lines", "newline"] : ["island", "lines", "newline"];
    let rep = null, failed = null, hidden = false;
    for (const way of ways) {
      rep = attempt([first, last], engine, opts, way);
      if (rep.error === "changed") rep = attempt([first, last], engine, opts, way); // the message changed under the engine
      hidden ||= !!rep.hidden;
      if (rep.skip) continue;
      if (rep.error !== "not-applied") return rep;
      if (failed) rep.undone += failed.undone;
      failed = rep;
      if (rep.edge.addNl) break;
    }
    rep = failed ?? rep;
    if (hidden && rep.error === "not-applied") rep.error = "hidden-style";
    return rep;
  }

  function attempt([t1, t2], engine, opts, way) {
    const rep = { ok: false, error: null };
    const content = way === "content";
    const { pathOf, resolve } = CS.island;
    let { first, last, edge } = content ? { first: t1, last: t1, edge: { content: true } } : CS.island.expand(t1, t2);
    if (way === "lines") {
      const all = CS.island.allLines(first, last);
      if (all.first === first && all.last === last) return { ...rep, skip: true, error: "not-applied" };
      ({ first, last } = all);
      edge = { lines: true };
    }
    if (!opts.fence && CS.island.touchesFence(first, last)) return { ok: false, error: "fence" };
    if (way === "newline") edge.addNl = true;
    rep.edge = edge;

    // `parent` holds the nodes that are replaced, from `start` on; in the copy `box` holds them
    const parent = content ? t1 : first.parentNode;
    let originals = content ? [...t1.childNodes] : CS.island.run(first, last);
    let start = content ? 0 : indexOf(first);
    const countBefore = parent.childNodes.length;
    let prev = content ? null : first.previousSibling, next = content ? null : last.nextSibling;
    let around = [...beside(prev, "previousSibling"), ...beside(next, "nextSibling")];
    const copied = content ? [t1] : originals;
    const shell = content ? [t1.cloneNode(false), t1.parentNode, t1.previousSibling, t1.nextSibling] : null;

    // the copy; the ends of the selection in it
    const seen = revision;
    const holder = document.createElement("div");
    for (const n of copied) holder.appendChild(n.cloneNode(true));
    const box = content ? holder.firstChild : holder;
    let beforeHtml = box.innerHTML;
    rep.island = { path: pathOf(first, document.body), count: originals.length };
    const copies = new Map();
    const pair = (a, b) => {
      copies.set(a, b);
      for (let x = a.firstChild, y = b.firstChild; x; x = x.nextSibling, y = y.nextSibling) pair(x, y);
    };
    copied.forEach((n, i) => pair(n, holder.childNodes[i]));
    const map = (node) => copies.get(node) || null;
    rep.filledCells = fillCells(holder);
    const sel = CS.sel.read();
    const byUnits = opts.units;
    // An end inside the island: {u} characters from its start, or {m, off} a node of the copy, with the
    // nodes on both sides of the point. One outside: {n, off} or {fromEnd}.
    const mark = (c, off, atEnd) => {
      let m = map(c), at = off;
      if (!m) {
        if (c !== parent || off < start) return { n: c, off };
        if (off >= start + originals.length) return { n: c, fromEnd: countBefore - off };
        m = holder;
        at = off - start;
      }
      if (byUnits) return { u: CS.char.offsetOf(holder, m, at), atEnd };
      return m.nodeType === 1 ? { m, off: at, next: m.childNodes[at] || null, prev: m.childNodes[at - 1] || null, atEnd } : { m, off: at };
    };
    const marks = sel.ranges.map(([a, b, c, d]) => (a === c && b === d ? [mark(a, b, false)] : [mark(a, b, false), mark(c, d, true)]));

    // the engine works on the copy and sees only the target, whatever the island is
    const c1 = map(t1), c2 = map(t2), view = document.createElement("div");
    c1.before(view);
    for (let n = c1; n;) {
      const following = n === c2 ? null : n.nextSibling;
      view.appendChild(n);
      n = following;
    }
    const leftovers = [...view.querySelectorAll("span")].filter(CS.char.isLeftover);
    const same = view.innerHTML;
    const placed = engine(view, map), point = Array.isArray(placed) ? placed : null, caret = point ? null : placed;
    if (placed === false || view.innerHTML === same) {
      const path = point && pathOf(point[0], view);
      if (path) {
        const at = path.length ? resolve([indexOf(t1) + path[0], ...path.slice(1)], t1.parentNode) : t1.parentNode;
        const off = path.length ? point[1] : point[1] + indexOf(t1);
        CS.sel.set([[at, off, at, off]], false);
      }
      return { ok: true, unchanged: true, error: null };
    }
    if (point) marks.splice(0, marks.length, [point[0].nodeType === 1
      ? { m: point[0], off: point[1], next: point[0].childNodes[point[1]] || null, prev: point[0].childNodes[point[1] - 1] || null, atEnd: false }
      : { m: point[0], off: point[1] }]);
    if (revision !== seen) return { ...rep, error: "changed" };
    const emptied = !view.hasChildNodes();
    view.replaceWith(...view.childNodes);
    if ([...box.childNodes].some(isHead)) {
      rep.hidden = true;
      joinText(box, marks.flat());
      const all = [...box.childNodes], part = partOf(originals, all);
      if (!part) return { ...rep, error: "not-applied", diff: "head", undone: 0 };
      const { front } = part, end = all.length - part.back;
      // the ends of the selection: those in what stays are ends in the message
      for (const e of marks.flat()) {
        if (e.u === undefined && !e.m) continue;
        const { atEnd } = e, [m, off] = e.u === undefined ? [e.m, e.off] : CS.char.pointAt(holder, e.u, atEnd);
        const at = m === box ? off : all.findIndex((n) => n.contains(m));
        if (at < 0) { // the engine took the node out
          for (const name of Object.keys(e)) delete e[name];
          Object.assign(e, { m, off, atEnd });
          continue;
        }
        for (const name of Object.keys(e)) delete e[name];
        if (m === box) {
          if (at < front) Object.assign(e, { n: parent, off: start + at });
          else if (at > end) Object.assign(e, { n: parent, fromEnd: countBefore - start - originals.length + all.length - at });
          else Object.assign(e, { m, off: at - front, next: all[at] || null, prev: all[at - 1] || null, atEnd });
        } else if (at < front || at >= end) {
          const top = originals[at < front ? at : originals.length - all.length + at];
          Object.assign(e, { n: resolve(pathOf(m, all[at]), top) ?? top, off });
        } else Object.assign(e, { m, off, atEnd });
      }
      for (const n of [...all.slice(0, front), ...all.slice(end)]) n.remove();
      originals = originals.slice(front, originals.length - part.back);
      start += front;
      prev = parent.childNodes[start - 1] || null;
      next = parent.childNodes[start + originals.length] || null;
      around = [...beside(prev, "previousSibling"), ...beside(next, "nextSibling")];
      const old = document.createElement("div");
      old.append(...originals.map((n) => n.cloneNode(true)));
      beforeHtml = old.innerHTML;
    }
    dropUnseen(holder);
    if (!opts.fence) writeSizes(holder, copies); // in a part of others only what the writer changed
    for (const el of leftovers) {
      if (el !== caret && holder.contains(el) && CS.char.isLeftover(el) && !marks.flat().some((m) => m.m === el)) el.remove();
    }
    rep.filledCells += fillCells(holder);
    joinText(box, marks.flat());
    if (content) {
      // the editor adds a <br> to a content that ends in one, unless text stands before it
      let tail = box;
      while (tail.lastChild) tail = tail.lastChild;
      if (tail === box || (tail.nodeType !== 3 && !(CS.island.isBr(tail) && tail.previousSibling && CS.char.units(tail.previousSibling) && !CS.island.isBr(tail.previousSibling)))) return { ...rep, skip: true, error: "not-applied" };
    }
    let end = content || edge.addNl ? null : lastBr(holder);
    if (!content && !box.hasChildNodes() && countBefore === originals.length) { // the parent gets empty
      box.append(document.createElement("br"));
      if (!edge.addNl) end = { br: box.firstChild, padding: true };
    }
    if (end && !end.padding) edge.addNl = true;
    if (edge.addNl) {
      // behind text it would be part of that text
      if (box.lastChild?.nodeType === 3) return { ...rep, skip: true, error: "not-applied" };
      box.append("\n");
    }
    if (!content) rep.normalised = normalise(holder);
    const intended = [...box.childNodes];
    // Paths are taken now, from the copied nodes: they stay right when rows or items were added.
    const toPath = (e) => {
      let { m, off } = e;
      if (e.u !== undefined) [m, off] = CS.char.pointAt(holder, e.u, e.atEnd);
      else if (!m) return e;
      else if (m.nodeType === 1) {
        const near = (e.atEnd ? [e.prev, e.next] : [e.next, e.prev]).find((n) => n && box.contains(n));
        if (near) [m, off] = [near.parentNode, indexOf(near) + (near === e.prev ? 1 : 0)];
      }
      return { path: pathOf(m, box), off };
    };
    const paths = caret ? [[{ path: pathOf(caret, box), off: 0 }]] : marks.map((ends) => ends.map(toPath));
    // The editor adds a <br> to a last block that would be empty without one: leave out the one
    // that is there already.
    const pad = end && end.padding ? end.br : null;
    const padParent = pad && pad.parentNode;
    if (pad) { pad.remove(); edge.endBr = true; }
    const html = CS.sanitize.markup(box, true);
    if (pad) padParent.append(pad);

    // select the originals (this also clears a cell selection), one insertHTML
    const sx = scrollX, sy = scrollY, s = getSelection(), r = document.createRange();
    r.setStart(parent, start);
    r.setEnd(parent, start + originals.length);
    // Selected from outside to outside, a list is only emptied and the new items land in the old
    // list element; with the end inside the list it is replaced. A table is the other way round.
    if (!content && originals.at(-1) === last && CS.island.isList(last)) r.setEnd(last, last.childNodes.length);
    s.removeAllRanges();
    s.addRange(r);
    const inserting = revision;
    const isBack = () => {
      const now = [...parent.childNodes];
      if (!parent.isConnected || now.length !== countBefore) return false;
      const old = document.createElement("div");
      for (const n of now.slice(start, start + originals.length)) old.appendChild(n.cloneNode(true));
      return old.innerHTML === beforeHtml;
    };
    const giveUp = (error) => {
      Object.assign(rep, takeBack(isBack, revision !== inserting ? 1 : 0));
      rep.error = rep.messageRestored ? error : "not-restored";
      CS.sel.set(sel.ranges, sel.back);
      keepScroll(sx, sy);
      return rep;
    };
    try {
      document.execCommand("insertHTML", false, html);
      rep.inputEvents = revision - inserting;

      // compare before the selection is touched
      const kids = [...parent.childNodes], got = kids.slice(start, start + intended.length);
      const count = countBefore - originals.length + intended.length;
      let d = null;
      if (!parent.isConnected) d = { at: "parent", want: "same parent", got: "parent was removed" };
      if (!d && shell && !(sameShallow(shell[0], t1) && shell[1] === t1.parentNode && shell[2] === t1.previousSibling && shell[3] === t1.nextSibling)) d = { at: "block", want: describe(shell[0]), got: describe(t1) };
      if (!d) d = firstDiff(intended, got);
      if (!d && kids.length !== count) d = { at: "count", want: String(count), got: String(kids.length), extra: describe(kids[start + intended.length]) };
      if (!d && start > 0 && kids[start - 1] !== prev) d = { at: "previous sibling", want: describe(prev), got: describe(kids[start - 1]) };
      if (!d && (kids[start + intended.length] || null) !== next) d = { at: "next sibling", want: describe(next), got: describe(kids[start + intended.length]) };
      for (const [node, was] of d ? [] : around) d ??= node.parentNode === parent ? firstDiff([was], [node], "beside") : { at: "beside", want: describe(was), got: "removed" };
      if (d) {
        rep.diff = d;
        return giveUp("not-applied");
      }

      // the selection
      const at = (e) => {
        if (e.path !== undefined) {
          if (!e.path) return null;
          const n = e.path.length ? resolve([start + e.path[0], ...e.path.slice(1)], parent) : parent;
          return n ? [n, Math.min(n === parent ? start + e.off : e.off, maxOffset(n))] : null;
        }
        if (e.fromEnd !== undefined) return [parent, parent.childNodes.length - e.fromEnd];
        return e.n.isConnected ? [e.n, Math.min(e.off, maxOffset(e.n))] : null;
      };
      let points = paths.map((ends) => ends.map(at));
      if (emptied) points = [[besides(parent, start, intended.length)]];
      else if (!points.length || !points.flat().every(Boolean)) points = [[endOf(parent, start, intended.length)]];
      const ranges = points.map(([a, b = a]) => [...a, ...b]);
      CS.sel.set(ranges, sel.back && points[0].length > 1);
      remember(originals[0] || null, parent.childNodes[start] && intended.length ? parent.childNodes[start] : null, sel, CS.sel.read());
      keepScroll(sx, sy, kids.slice(start, start + intended.length).flatMap((n) => (n.nodeType === 1 ? [...n.querySelectorAll("img")] : [])));
      rep.ok = true;
      return rep;
    } catch (e) {
      console.error(e);
      return giveUp("exception");
    }
  }

  // The first or last point inside a node. White space of the source text and comments are passed over.
  function edgeOf(node, atEnd) {
    let n = node;
    for (;;) {
      const kids = [...n.childNodes].filter((k) => k.nodeType !== 8 && !CS.island.isWs(k));
      if (!kids.length) break;
      n = kids[atEnd ? kids.length - 1 : 0];
    }
    if (n.nodeType === 1 && /^(BR|IMG|HR)$/.test(n.nodeName)) return [n.parentNode, indexOf(n)];
    return [n, atEnd ? maxOffset(n) : 0];
  }

  // Where the caret goes when its place is gone: the end of what was inserted.
  function endOf(parent, start, count) {
    return count ? edgeOf(parent.childNodes[start + count - 1], true) : [parent, start];
  }

  // Where the caret goes when the engine left nothing: the start of the writer's own block or line
  // that follows, else the end of the one before, else the place itself.
  function besides(parent, start, count) {
    const own = (n) => n.nodeType !== 8 && !CS.island.isWs(n) && !CS.island.isFence(n)
      && !(n.nodeType === 1 && (/^(BR|HR)$/.test(n.nodeName) || n.querySelector(CS.island.FENCE)));
    const kids = [...parent.childNodes];
    const next = kids.slice(start + count).find(own);
    if (next) return edgeOf(next, false);
    const before = kids.slice(0, start).reverse().find(own);
    return before ? edgeOf(before, true) : [parent, start];
  }

  // New nodes between two children of parent. A node beside the place that the editor changes, or
  // anything else it does not take as given, is undone.
  function insert(parent, index, nodes) {
    const holder = document.createElement("div");
    holder.append(...nodes);
    dropUnseen(holder);
    fillCells(holder);
    joinText(holder, []);
    normalise(holder);
    if (!holder.hasChildNodes()) return { ok: true, unchanged: true, error: null };
    if ([...holder.childNodes].some(isHead)) return { ok: false, error: "hidden-style", diff: "head", undone: 0 };
    const end = lastBr(holder);
    if (end && !end.padding) holder.append("\n");
    const intended = [...holder.childNodes];
    const pad = end && end.padding ? end.br : null, padParent = pad && pad.parentNode;
    if (pad) pad.remove();
    const html = CS.sanitize.markup(holder, true);
    if (pad) padParent.append(pad);

    const countBefore = parent.childNodes.length, htmlBefore = parent.innerHTML;
    const prev = parent.childNodes[index - 1] || null, next = parent.childNodes[index] || null;
    const asIs = (n) => (!n ? "" : n.nodeType === 1 ? n.outerHTML : n.data);
    const prevWas = asIs(prev), nextWas = asIs(next);
    const sel = CS.sel.read(), sx = scrollX, sy = scrollY, s = getSelection(), r = document.createRange();
    r.setStart(parent, index);
    r.collapse(true);
    s.removeAllRanges();
    s.addRange(r);
    const inserting = revision;
    const giveUp = (error, diff) => {
      const rep = { ok: false, diff, ...takeBack(() => parent.innerHTML === htmlBefore, revision !== inserting ? 1 : 0) };
      rep.error = rep.messageRestored ? error : "not-restored";
      CS.sel.set(sel.ranges, sel.back);
      keepScroll(sx, sy);
      return rep;
    };
    try {
      document.execCommand("insertHTML", false, html);
      const kids = [...parent.childNodes], count = intended.length;
      let d = firstDiff(intended, kids.slice(index, index + count));
      if (!d && kids.length !== countBefore + count) d = { at: "count", want: String(countBefore + count), got: String(kids.length) };
      if (!d && ((kids[index - 1] || null) !== prev || asIs(prev) !== prevWas)) d = { at: "previous sibling", want: describe(prev), got: describe(kids[index - 1]) };
      if (!d && ((kids[index + count] || null) !== next || asIs(next) !== nextWas)) d = { at: "next sibling", want: describe(next), got: describe(kids[index + count]) };
      if (d) return giveUp("not-applied", d);
      const point = endOf(parent, index, count);
      CS.sel.set([[...point, ...point]], false);
      remember(null, parent.childNodes[index], sel, CS.sel.read());
      keepScroll(sx, sy);
      return { ok: true, error: null };
    } catch (e) {
      console.error(e);
      return giveUp("exception");
    }
  }

  CS.door = {
    replace, insert, undo: takeBack, native, normalise, fillCells, firstDiff, dropUnseen,
    get revision() { return revision; },
  };
})((globalThis.CS = globalThis.CS || {}));
