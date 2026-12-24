/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.commands: the one way every surface changes the message. Level A is a plain execCommand,
// level C the door (level B, one block, is its content mode).
// Needs engine/{island,char,para}.js, compose/selection.js and compose/replace.js.
(function (CS) {
  "use strict";
  const registry = new Map();
  const register = (id, command) => registry.set(id, command);

  // Whether the window writes plain text; null until compose/main.js has the answer.
  // queryCommandEnabled is the same in both kinds of window.
  let plainText = null;
  const isPlainText = () => plainText;
  const setPlainText = (value) => { plainText = value; };

  const fail = (error, steps = 0) => ({ ok: false, steps, notice: null, error });
  const done = (steps) => ({ ok: true, steps, notice: null, error: null });
  // What a door report means for the command.
  const outcome = (rep) => (rep.ok ? done(rep.unchanged ? 0 : 1) : fail(rep.error));

  // Runs a command on the selection: once on every part of it that is the writer's own, each its own
  // undo step. notice "fence": the selection also covers a quote, a forwarded message or a signature,
  // which stays as it is. A failure after the first part gives the steps made before it.
  //   command.run(args, {range, cells, parts}) -> {ok, steps, error}
  //     range   the part, a live Range; null for a cell selection
  //     cells   the selected table cells, or null
  //     parts   all parts, for a command that must do the same to each
  function run(id, args = {}) {
    const command = registry.get(id);
    if (!command) return fail("unknown-command");
    if (plainText === null) return fail("not-ready");
    if (plainText) return fail("plain-text");
    let steps = 0;
    try {
      const { ranges } = CS.sel.current();
      if (!ranges.length) return fail("no-selection");
      if (ranges.length > 1 && ranges.some(([c, o]) => CS.island.fenceOf(CS.island.nodeAt(c, o, false)))) return fail("fence");
      const cells = selectedCells(ranges);
      if (cells) return command.run(args, { range: null, cells, parts: [] });
      const own = CS.island.own(document, CS.sel.rangeOf(ranges[0]));
      const shared = { cells: null, parts: own.ranges };
      let failed = own.ranges.length ? null : "fence", any = false;
      for (const range of own.ranges) {
        const result = command.run(args, { ...shared, range });
        steps += result.steps;
        if (result.ok) any = true;
        else if (result.error === "no-block" || result.error === "fence") failed = failed || result.error;
        else return fail(result.error, steps);
      }
      return any ? { ...done(steps), notice: own.crossed ? "fence" : null } : fail(failed);
    } catch (e) {
      console.error(e);
      return fail("exception", steps);
    }
  }

  // The cells of a table cell selection (one range around each cell), or null.
  function selectedCells(ranges) {
    if (ranges.length < 2) return null;
    const cells = ranges.map(([container, offset]) => container.childNodes[offset]);
    return cells.every((cell) => cell && /^(TD|TH)$/.test(cell.nodeName)) ? cells : null;
  }

  // The block that holds the whole range and no other block: a paragraph, heading, list item or cell.
  function singleBlock(range) {
    const holds = "p,h1,h2,h3,h4,h5,h6,li,pre,div,table,ul,ol,dl,blockquote,hr";
    for (let n = range.commonAncestorContainer; n && n !== document.body; n = n.parentNode) {
      if (n.nodeType === 1 && /^(P|H[1-6]|LI|PRE|DIV|TD|TH)$/.test(n.nodeName)) {
        return n.querySelector(holds) || n.querySelector(CS.island.FENCE) ? null : n;
      }
    }
    return null;
  }

  // What the door replaces for character formatting: the one block, else the run of siblings.
  function targetOf(range) {
    const block = singleBlock(range);
    if (block) return { first: block, last: block, content: true };
    const where = CS.island.of(document, range);
    return where.ok ? { first: where.target[0], last: where.target[1], content: false } : null;
  }

  // Puts an empty span at the caret, the caret in it, for the text typed next. write(span, view) gives
  // it its style; false when it cannot.
  function atCaret({ startContainer, startOffset }, target, write) {
    const parent = target.first.parentNode;
    let placed = false;
    const rep = CS.door.replace([target.first, target.last], (view, map) => {
      let at = map(startContainer), offset = startOffset;
      if (!at && startContainer === parent) {
        at = view;
        offset -= Array.prototype.indexOf.call(parent.childNodes, target.first);
      }
      const span = at && CS.char.emptySpan(view, at, offset);
      placed = !!span && write(span, view);
      return placed && span;
    }, { content: target.content });
    return rep.ok && !placed ? fail("not-applied") : outcome(rep);
  }

  register("font.strike", {
    level: "A",
    run(args, { range, cells, parts }) {
      if (range && range.collapsed) {
        const target = targetOf(range);
        if (!target) return fail("fence");
        return atCaret(range, target, (span, view) => CS.char.toggleLine(span, view, "line-through"));
      }
      const was = document.queryCommandState("styleWithCSS");
      document.execCommand("styleWithCSS", false, true);
      try {
        if (cells || parts.length < 2) return strike(cells ? null : range);
        // several parts: all get the line, unless all have it
        const has = parts.map((part) => onRange(part, () => document.queryCommandState("strikeThrough")));
        return has.every(Boolean) || !has[parts.indexOf(range)] ? strike(range) : done(0);
      } finally {
        document.execCommand("styleWithCSS", false, was);
      }
    },
  });
  function strike(range) {
    const before = CS.door.revision;
    const ok = range ? onRange(range, () => document.execCommand("strikeThrough")) : document.execCommand("strikeThrough");
    return ok ? done(CS.door.revision !== before ? 1 : 0) : fail("command-failed");
  }

  // Runs an execCommand on one part of the selection and leaves the user's selection as it was.
  function onRange(part, act) {
    const user = CS.sel.read(), live = getSelection().getRangeAt(0).cloneRange();
    const starts = part.compareBoundaryPoints(0, live) === 0, ends = part.compareBoundaryPoints(2, live) === 0; // START_TO_START, END_TO_END
    if (starts && ends) return act();
    CS.sel.set([[part.startContainer, part.startOffset, part.endContainer, part.endOffset]], false);
    const result = act();
    const now = getSelection().getRangeAt(0);
    const a = starts ? now : live, b = ends ? now : live;
    CS.sel.set([[a.startContainer, a.startOffset, b.endContainer, b.endOffset]], user.back);
    return result;
  }

  register("font.size", {
    level: "B",
    run({ pt }, { range, cells }) {
      if (!Number.isFinite(pt) || pt < 1 || pt > 400) return fail("bad-argument");
      if (cells) {
        const where = CS.island.of(document, cells[0]);
        if (!where.ok) return fail("fence");
        return outcome(CS.door.replace(where.target, (view, map) => {
          for (const cell of cells.map(map).filter(Boolean)) CS.char.setSize(cell, 0, CS.char.units(cell), pt);
        }));
      }
      const target = targetOf(range);
      if (!target) return fail("fence");
      const { first, last, content } = target;
      if (range.collapsed) return atCaret(range, target, (span) => CS.char.sizeSpan(span, pt));
      const root = first.parentNode, start = CS.char.offsetOf(root, root, Array.prototype.indexOf.call(root.childNodes, first));
      const from = Math.max(0, CS.char.offsetOf(root, range.startContainer, range.startOffset) - start);
      const to = CS.char.offsetOf(root, range.endContainer, range.endOffset) - start;
      if (to <= from || !range.toString()) return done(0); // nothing but pictures or line breaks
      return outcome(CS.door.replace([first, last], (view) => { CS.char.setSize(view, from, to, pt); }, { content, units: true }));
    },
  });

  register("para.space", {
    level: "C",
    run({ beforePt, afterPt }, { range, cells }) {
      const valid = (v) => Number.isFinite(v) && v >= 0 && v <= 400;
      if (!valid(beforePt) || !valid(afterPt)) return fail("bad-argument");
      const ranges = cells ? cells.map((cell) => {
        const inside = document.createRange();
        inside.selectNodeContents(cell);
        return inside;
      }) : [range];
      // blocks, and lines of loose text (arrays of nodes) that become paragraphs
      const found = ranges.flatMap((r) => CS.para.paragraphsIn(document.body, r)).filter((p) => Array.isArray(p) || !p.querySelector(CS.island.FENCE));
      if (!found.length) return fail("no-block");
      const nodes = found.flat(), run = document.createRange();
      run.setStartBefore(nodes[0]);
      run.setEndAfter(nodes[nodes.length - 1]);
      const where = CS.island.of(document, run);
      if (!where.ok) return fail("fence");
      return outcome(CS.door.replace(where.target, (view, map) => {
        const copies = found.map((p) => (Array.isArray(p) ? p.map(map) : map(p)));
        const blocks = copies.map((p) => (Array.isArray(p) ? CS.para.wrapLine(p) : p));
        CS.para.setSpace(blocks, beforePt, afterPt);
      }));
    },
  });

  CS.commands = { register, run, isPlainText, setPlainText, has: (id) => registry.has(id) };
})((globalThis.CS = globalThis.CS || {}));
