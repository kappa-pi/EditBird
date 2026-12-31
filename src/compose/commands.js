/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.commands: the one way every surface changes the message. Level A is a plain execCommand,
// level C the door (level B, one block, is its content mode). Character commands on a caret and on a
// selection are level B; only the toggles at a caret are the editor's own.
// Needs engine/{css-text,output-rules,island,char,para}.js, compose/selection.js and
// compose/replace.js; when a command runs, compose/state.js too.
(function (CS) {
  "use strict";
  // Put in a second time: files that serve once do not register again, so the commands that are there stay.
  if (CS.commands) return;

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

  // The ranges to run a command on, as [first, last] of the selection's. Paragraph commands take
  // ranges that share a paragraph as one: an indent must not come twice.
  function rangesFor(command, ranges) {
    const out = [];
    let last = null;
    ranges.forEach((range, i) => {
      const found = command.level === "C" && ranges.length > 1 ? CS.para.paragraphsIn(document.body, CS.sel.rangeOf(range)).map((p) => (Array.isArray(p) ? p[0] : p)) : [];
      if (last && found[0] === last) out[out.length - 1][1] = i;
      else out.push([i, i]);
      last = found[found.length - 1] || null;
    });
    return command.once ? out.slice(-1) : out;
  }

  // Runs a command on the selection: once on every part of it that is the writer's own, each its own
  // undo step; of several ranges (Ctrl and drag) the last first. many: the command takes several parts in one
  // go, so one step does where no quote lies between them; it answers "parts" when it cannot after all.
  // once: an insertion, made at the last part or cell only. whole: the command takes the
  // whole message, not the selection. notice "fence": the selection also covers a quote, a forwarded message or a signature,
  // which stays as it is; "block-format": the format at the caret is that of the whole block, and nothing was
  // written. A failure after the first part gives the steps made before it.
  //   command.run(args, {range, cells, parts}) -> {ok, steps, error}
  //     range   the part, a live Range, or a list of them for a command with "many"; null for a cell selection
  //     cells   the selected table cells, or null
  //     begun   what command.begin(ranges) gave: called once, with all parts or cells as ranges, before
  //             anything is changed, for a command that must do the same to each
  function run(id, args = {}) {
    const command = registry.get(id);
    if (!command) return fail("unknown-command");
    if (plainText === null) return fail("not-ready");
    if (command.anyMode) return command.run(args); // one that also serves a plain-text message
    if (plainText) return fail("plain-text");
    let steps = 0;
    try {
      if (command.whole) return command.run(args);
      const { ranges } = CS.sel.current();
      if (!ranges.length) return fail("no-selection");
      if (ranges.length > 1 && ranges.some(([c, o]) => CS.island.fenceOf(CS.island.nodeAt(c, o, false)))) return fail("fence");
      const cells = selectedCells(ranges);
      if (cells) return command.run(args, { range: null, cells: command.once ? cells.slice(-1) : cells, begun: command.begin?.(cells.map(rangeIn)) });
      const list = rangesFor(command, ranges);
      const ownOf = (now, [i, j]) => CS.island.own(document, CS.sel.rangeOf([now[i][0], now[i][1], now[j][2], now[j][3]]));
      const all = list.flatMap((pair) => ownOf(ranges, pair).ranges);
      const shared = { cells: null, begun: all.length ? command.begin?.(all) : null };
      if (command.many && all.length > 1 && !all.some((range) => range.collapsed) && !holdsFence(hullOf(all))) {
        const joined = command.run(args, { ...shared, range: all });
        if (joined.ok || !APART.has(joined.error)) return joined;
      }
      let failed = all.length ? null : "fence", any = false, notice = null;
      for (const pair of list.reverse()) {
        const now = CS.sel.current().ranges; // a change makes new nodes
        if (now.length !== ranges.length) return fail("not-applied", steps);
        const own = ownOf(now, pair);
        if (own.crossed) notice = "fence";
        for (const range of command.once ? own.ranges.slice(-1) : own.ranges) {
          const result = command.run(args, { ...shared, range });
          steps += result.steps;
          notice ??= result.notice;
          if (result.ok) any = true;
          else if (result.error === "no-block" || result.error === "fence") failed = failed || result.error;
          else return fail(result.error, steps);
        }
      }
      return any ? { ...done(steps), notice } : fail(failed);
    } catch (e) {
      console.error(e);
      return fail("exception", steps);
    }
  }

  // Errors of several parts in one go after which each is tried alone: nothing has been changed.
  const APART = new Set(["parts", "fence", "no-block", "not-together", "not-applied", "hidden-style"]);
  // From the start of the first to the end of the last of these ranges, which follow each other.
  const hullOf = (ranges) => {
    const hull = ranges[0].cloneRange(), last = ranges.at(-1);
    hull.setEnd(last.endContainer, last.endOffset);
    return hull;
  };
  function holdsFence(range) {
    const own = CS.island.own(document, range);
    return own.crossed || own.ranges.length !== 1;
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

  // The editor's own toggles; at a caret it writes nothing, but remembers them for the text typed next.
  const EDITOR = { bold: "bold", italic: "italic", underline: "underline", strike: "strikeThrough", sub: "subscript", sup: "superscript" };
  function editorToggle(name) {
    const css = document.queryCommandState("styleWithCSS");
    document.execCommand("styleWithCSS", false, false);
    const { ok, steps, error } = CS.door.native(EDITOR[name]);
    document.execCommand("styleWithCSS", false, css);
    return ok ? done(steps) : fail(error);
  }

  // Puts an empty span at the caret, the caret in it, for the text typed next. write(span, view) gives
  // it its style: "none" when there is nothing to write, "block" when that is for the whole block,
  // "done-block" when it is written and the block keeps a format of its own.
  // A span that ends up without a style does not stay; the caret stands in its place.
  // What the editor remembers is lost when the caret is put anew, so the span gets it, as far as it
  // differs from the text there. keep: false when it has to go; flip: a format to switch over in it.
  function atCaret(range, target, write, { keep = true, flip } = {}) {
    const { startContainer, startOffset } = range, parent = target.first.parentNode;
    const { shown, typed } = CS.state.atCaret(range), want = { ...(keep ? typed : shown) };
    if (flip) {
      want[flip] = !want[flip];
      if (want[flip] && flip === "sub") want.sup = false;
      if (want[flip] && flip === "sup") want.sub = false;
    }
    let result = null;
    const rep = CS.door.replace([target.first, target.last], (view, map) => {
      let at = map(startContainer), offset = startOffset;
      if (!at && startContainer === parent) {
        at = view;
        offset -= Array.prototype.indexOf.call(parent.childNodes, target.first);
      }
      const span = at && CS.char.emptySpan(view, at, offset);
      result = span ? write(span, view) : null;
      if (result !== "done" && result !== "done-block") return false;
      for (const name of Object.keys(want)) if (want[name] !== shown[name]) CS.char.typeFormat(span, view, name, want[name]);
      return CS.char.isBare(span) ? CS.char.leaveSpan(span) : span;
    }, { content: target.content });
    if (!rep.ok || result === "done") return outcome(rep);
    // the formats round the caret are gone, the block's own stays
    if (result === "done-block") return { ...outcome(rep), notice: "block-format" };
    if (result !== "none" && result !== "block") return fail("not-applied");
    if (!keep) for (const name of Object.keys(typed)) if (typed[name] !== shown[name]) editorToggle(name);
    return result === "block" ? { ...done(0), notice: "block-format" } : done(0);
  }

  // Formats the text of a part of the selection, or of the selected cells, with one door call.
  //   plan(base, start, from, to, nodes) -> edit(copy): changes the units from `from` to `to` of a copy.
  //     base, start: where the units are counted from in the message; nodes: what is copied
  //   concerns(block): the block's own style is concerned, so the block itself is replaced
  //   own(cell): what a cell that is selected whole needs for itself
  function onText(range, cells, plan, { concerns, own } = {}) {
    if (cells) {
      const where = CS.island.of(document, cells[0]);
      if (!where.ok) return fail("fence");
      const edits = cells.map((cell) => plan(cell, 0, 0, CS.char.units(cell), [cell]));
      return outcome(CS.door.replace(where.target, (view, map) => {
        cells.forEach((cell, i) => {
          const copy = map(cell);
          if (!copy) return;
          edits[i](copy);
          if (own) own(copy);
        });
      }));
    }
    const ranges = [range].flat(), target = targetOf(hullOf(ranges));
    if (!target) return fail("fence");
    let { first, last, content } = target;
    if (content && concerns && concerns(first)) content = false;
    const root = first.parentNode, start = CS.char.offsetOf(root, root, Array.prototype.indexOf.call(root.childNodes, first));
    const edits = [];
    for (const part of ranges) {
      const from = Math.max(0, CS.char.offsetOf(root, part.startContainer, part.startOffset) - start);
      const to = CS.char.offsetOf(root, part.endContainer, part.endOffset) - start;
      // the last part goes first: the places of the others stay right
      if (to > from && part.toString()) edits.unshift(plan(root, start, from, to, CS.island.run(first, last)));
    }
    if (!edits.length) return done(0); // nothing but pictures or line breaks
    return outcome(CS.door.replace([first, last], (view) => { for (const edit of edits) edit(view); }, { content, units: true }));
  }

  // ---- the toggles ----
  // On a selection the editor's own commands leave the message half changed, and undo with it, when
  // the text holds an element that has the format already. So the door does it: the format goes when
  // all the selected text has it, else all of it gets the format.
  // At a caret it is the editor's own command, with tags. For strike it would write <strike>: a span of
  // ours instead.
  function toggleAtCaret(name, range) {
    const target = targetOf(range);
    if (name === "strike") return target ? atCaret(range, target, CS.char.toggleStrike) : fail("fence");
    // in an empty element of ours the editor would type beside it
    const host = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentNode;
    const ours = /^(SPAN|B|I|U|SUB|SUP)$/.test(host.nodeName) && !host.textContent && !host.firstElementChild;
    return target && ours ? atCaret(range, target, () => "done", { flip: name }) : editorToggle(name);
  }

  for (const name of ["bold", "italic", "underline", "strike", "sub", "sup"]) {
    register(`font.${name}`, {
      level: "B",
      many: true,
      begin: (ranges) => (ranges[0].collapsed ? null : CS.state.has(ranges, name)),
      run(args, { range, cells, begun }) {
        if (range && range.collapsed) return toggleAtCaret(name, range);
        if (begun === null) return done(0); // pictures, or a link, which is underlined by itself
        const on = !begun;
        return onText(range, cells, (base, start, from, to) => {
          const has = CS.state.shows(base, name);
          return (copy) => CS.char.setFormat(copy, from, to, name, on, has);
        }, {
          concerns: on ? null : (block) => CS.char.drawsOwn(block, name),
          own: on ? null : (cell) => CS.char.dropOwnLine(cell, name),
        });
      },
    });
  }

  // ---- size, font, colour ----
  // A character property on the selection, or for the text typed at a caret.
  function setProp(range, cells, prop, value) {
    if (range && range.collapsed) {
      const target = targetOf(range);
      return target ? atCaret(range, target, (span) => CS.char.propSpan(span, prop, value)) : fail("fence");
    }
    return onText(range, cells, (base, start, from, to) => (copy) => CS.char.setRun(copy, from, to, prop, value));
  }
  // The same property taken away: "auto" and "none".
  function dropProp(range, cells, prop) {
    if (range && range.collapsed) {
      const target = targetOf(range);
      return target ? atCaret(range, target, (span, view) => CS.char.dropAtCaret(span, view, prop)) : fail("fence");
    }
    // a block's background is its shading, not a highlight
    const block = prop !== "background-color";
    return onText(range, cells, (base, start, from, to) => (copy) => CS.char.dropRun(copy, from, to, prop), {
      concerns: block ? (el) => !!el.style.getPropertyValue(prop) : null,
      own: block ? (cell) => CS.char.dropOwn(cell, prop) : null,
    });
  }

  register("font.size", {
    level: "B",
    many: true,
    run({ pt }, { range, cells }) {
      if (!Number.isFinite(pt) || pt < 1 || pt > 400) return fail("bad-argument");
      return setProp(range, cells, "font-size", CS.cssText.fmtPt(pt));
    },
  });

  // Something is left of the name once the characters are gone that a style cannot hold.
  const isFontName = (name) => typeof name === "string" && /[^\s"'\\;:{}<>(),]/.test(name);
  register("font.name", {
    level: "B",
    many: true,
    run({ name }, { range, cells }) {
      if (!isFontName(name)) return fail("bad-argument");
      return setProp(range, cells, "font-family", CS.out.fontStack(name));
    },
  });

  const HEX = /^#[0-9a-f]{6}$/i;
  for (const [id, prop, none] of [["font.color", "color", "auto"], ["font.highlight", "background-color", "none"]]) {
    register(id, {
      level: "B",
      many: true,
      run({ color }, { range, cells }) {
        if (color === none) return dropProp(range, cells, prop);
        if (typeof color !== "string" || !HEX.test(color)) return fail("bad-argument");
        return setProp(range, cells, prop, color.toLowerCase());
      },
    });
  }

  // Each run of one size moves one step. The places are counted along the way: one walk.
  const stepPlan = (up) => (base, start, from, to, nodes) => {
    const runs = [], sizeOf = CS.state.sizes();
    let at = 0;
    const walk = (node) => {
      if (node.nodeType === 1 && node.firstChild) {
        for (const child of node.childNodes) walk(child);
        return;
      }
      const a = Math.max(from, at), b = Math.min(to, at + CS.char.units(node));
      at += CS.char.units(node);
      if (node.nodeType !== 3 || a >= b) return;
      const now = sizeOf(node), pt = CS.char.stepSize(now, up), last = runs[runs.length - 1];
      if (pt === now) return;
      if (last && last.to === a && last.pt === pt) last.to = b;
      else runs.push({ from: a, to: b, pt });
    };
    nodes.forEach(walk);
    return (copy) => { for (const r of runs) CS.char.setSize(copy, r.from, r.to, r.pt); };
  };
  for (const [id, up] of [["font.grow", true], ["font.shrink", false]]) {
    register(id, {
      level: "B",
      many: true,
      run(args, { range, cells }) {
        if (range && range.collapsed) {
          const target = targetOf(range);
          if (!target) return fail("fence");
          const now = CS.state.sizes()(CS.state.typedIn(range));
          const pt = CS.char.stepSize(now, up);
          return pt === now ? done(0) : atCaret(range, target, (span) => CS.char.sizeSpan(span, pt));
        }
        return onText(range, cells, stepPlan(up));
      },
    });
  }

  register("font.clear", {
    level: "B",
    many: true,
    run(args, { range, cells }) {
      if (range && range.collapsed) {
        const target = targetOf(range);
        return target ? atCaret(range, target, CS.char.clearAtCaret, { keep: false }) : fail("fence");
      }
      return onText(range, cells, (base, start, from, to) => (copy) => CS.char.clear(copy, from, to),
        { concerns: CS.char.hasCharFormat, own: CS.char.clearOwn });
    },
  });

  // The word at a caret as a range, or null.
  function wordRange(range) {
    const target = targetOf(range);
    if (!target) return null;
    const root = target.content ? target.first : target.first.parentNode;
    const word = CS.char.wordAt(root, CS.char.offsetOf(root, range.startContainer, range.startOffset));
    return word && CS.sel.rangeOf([...CS.char.pointAt(root, word[0], false), ...CS.char.pointAt(root, word[1], true)]);
  }
  // Letter case changes the text alone: at a caret that of the word there.
  register("font.case", {
    level: "B",
    many: true,
    run({ mode }, { range, cells }) {
      if (!["upper", "lower", "sentence", "title", "toggle"].includes(mode)) return fail("bad-argument");
      const text = range && range.collapsed ? wordRange(range) : range;
      if (!text && !cells) return done(0);
      return onText(text, cells, (base, start, from, to) => (copy) => CS.char.changeCase(copy, from, to, mode));
    },
  });

  // ---- paragraphs ----
  const rangeIn = (cell) => {
    const inside = document.createRange();
    inside.selectNodeContents(cell);
    return inside;
  };
  // The margins a block is shown with, in pt.
  function shownMargins(el) {
    const style = getComputedStyle(el), pt = (v) => Math.max(0, Number((parseFloat(v) * 0.75).toFixed(2)) || 0);
    return { top: pt(style.marginTop), bottom: pt(style.marginBottom), left: pt(style.marginLeft) };
  }

  // Changes the paragraphs of the selection, or of the selected cells, with one door call.
  // edit(blocks, shown): blocks are the copies, lines of loose text already made paragraphs;
  // shown[i] = {wrapped, top, bottom, left, align} says how block i looked. A line that became a paragraph
  // has no margins, so that it looks as before. check(shown) gives an error or nothing.
  function onBlocks(range, cells, edit, check) {
    const ranges = cells ? cells.map(rangeIn) : [range].flat();
    // blocks, and lines of loose text (arrays of nodes) that become paragraphs
    const found = ranges.flatMap((r) => CS.para.paragraphsIn(document.body, r)).filter((p) => Array.isArray(p) || !p.querySelector(CS.island.FENCE));
    if (!found.length) return fail("no-block");
    const alignAt = (el) => CS.para.alignOf(getComputedStyle(el));
    const shown = found.map((p) => (Array.isArray(p)
      ? { wrapped: true, top: 0, bottom: 0, left: 0, align: alignAt(p[0].parentNode) }
      : { wrapped: false, ...shownMargins(p), align: alignAt(p) }));
    const wrong = check && check(shown, found);
    if (wrong) return fail(wrong);
    const nodes = found.flat(), run = document.createRange();
    run.setStartBefore(nodes[0]);
    run.setEndAfter(nodes[nodes.length - 1]);
    const where = CS.island.of(document, run);
    if (!where.ok) return fail("fence");
    return outcome(CS.door.replace(where.target, (view, map) => {
      const copies = found.map((p) => (Array.isArray(p) ? p.map(map) : map(p)));
      const lines = [];
      const blocks = copies.map((p) => (Array.isArray(p) ? lines[lines.push(CS.para.wrapLine(p)) - 1] : p));
      if (edit(blocks, shown) === false) return false;
      for (const p of lines) {
        const missing = {};
        for (const side of ["top", "bottom"]) if (CS.para.marginOf(p, side) === null) missing[side] = "0pt";
        CS.para.setMargins(p, missing);
      }
      return undefined;
    }));
  }

  // Character formatting of the text selected and the formatting of its paragraphs, in one step; at a
  // caret the whole paragraph. Nothing is written instead: what shows then is the reader's own look.
  register("format.clearAll", {
    level: "C",
    many: true,
    run(args, { range, cells }) {
      const ranges = cells ? cells.map(rangeIn) : [range].flat();
      const found = ranges.flatMap((r) => CS.para.paragraphsIn(document.body, r));
      const nodes = found.flat();
      if (!nodes.length) return fail("no-block");
      const run = document.createRange();
      run.setStartBefore(nodes[0]);
      run.setEndAfter(nodes[nodes.length - 1]);
      const where = CS.island.of(document, run);
      if (!where.ok) return fail("fence");
      const blocks = found.filter((p) => !Array.isArray(p));
      // the text, counted from the start of what is replaced
      const [first] = where.target, parent = first.parentNode;
      const at = (node, offset) => CS.char.offsetOf(parent, node, offset);
      const start = at(parent, Array.prototype.indexOf.call(parent.childNodes, first));
      const texts = ranges.map((r) => {
        if (!r.collapsed) return [at(r.startContainer, r.startOffset) - start, at(r.endContainer, r.endOffset) - start];
        const all = document.createRange();
        all.setStartBefore(nodes[0]);
        all.setEndAfter(nodes[nodes.length - 1]);
        return [at(all.startContainer, all.startOffset) - start, at(all.endContainer, all.endOffset) - start];
      });
      return outcome(CS.door.replace(where.target, (view, map) => {
        const before = view.innerHTML, copies = blocks.map(map);
        for (const [from, to] of texts) CS.char.clear(view, Math.max(0, from), to);
        for (const span of view.querySelectorAll("span[data-cs-style]")) {
          // the mark of a character style whose look is gone
          if (!span.getAttribute("style")) span.replaceWith(...span.childNodes);
        }
        for (const copy of copies) if (copy) CS.para.clearOwn(copy);
        return view.innerHTML === before ? false : undefined;
      }, { units: true }));
    },
  });

  register("para.space", {
    level: "C",
    many: true,
    run({ beforePt, afterPt }, { range, cells }) {
      const valid = (v) => Number.isFinite(v) && v >= 0 && v <= 400;
      if (!valid(beforePt) || !valid(afterPt)) return fail("bad-argument");
      return onBlocks(range, cells, (blocks) => { CS.para.setSpace(blocks, beforePt, afterPt); });
    },
  });

  // Nothing is written when every paragraph shows the alignment already.
  register("para.align", {
    level: "C",
    many: true,
    run({ value }, { range, cells }) {
      if (!["left", "center", "right", "justify"].includes(value)) return fail("bad-argument");
      return onBlocks(range, cells, (blocks, shown) => {
        if (shown.every((s) => s.align === value)) return false;
        return CS.para.setAlign(blocks, value);
      });
    },
  });

  register("para.lineSpacing", {
    level: "C",
    many: true,
    run(args, { range, cells }) {
      const spacing = CS.para.lineSpacing(args);
      if (!spacing) return fail("bad-argument");
      return onBlocks(range, cells, (blocks) => {
        const has = (el) => Object.keys(spacing).some((name) => CS.cssText.getProp(el.getAttribute("style") || "", name) !== null);
        if (args.clear && !blocks.some(has)) return false;
        return CS.para.setLineSpacing(blocks, spacing);
      });
    },
  });

  // The pt of a block's declared left margin or first line, else the fallback.
  const declaredPt = (value, fallback) => (value === null ? fallback : CS.cssText.toPt(value) ?? fallback);
  const leftOf = (el, shown) => declaredPt(CS.para.marginOf(el, "left"), shown.left);
  const firstOf = (el) => declaredPt(CS.cssText.getProp(el.getAttribute("style") || "", "text-indent"), 0);

  // A negative first line (hanging) needs a left margin at least as large.
  register("para.indent", {
    level: "C",
    many: true,
    run({ leftPt, rightPt, firstLinePt }, { range, cells }) {
      const given = [leftPt, rightPt, firstLinePt].filter((v) => v !== undefined);
      const bad = !given.length || !given.every((v) => Number.isFinite(v) && Math.abs(v) <= 1000)
        || leftPt < 0 || rightPt < 0 || (firstLinePt < 0 && leftPt !== undefined && leftPt < -firstLinePt);
      if (bad) return fail("bad-argument");
      const values = { leftPt, rightPt, firstLinePt };
      return onBlocks(range, cells, (blocks, shown) => {
        blocks.forEach((el, i) => CS.para.setIndent(el, values, shown[i]));
      }, (shown, found) => {
        const hangs = found.some((p, i) => {
          const left = leftPt ?? (shown[i].wrapped ? 0 : leftOf(p, shown[i]));
          const first = firstLinePt ?? (shown[i].wrapped ? 0 : firstOf(p));
          return left + first < 0;
        });
        return hangs ? "bad-argument" : null;
      });
    },
  });

  const INDENT_STEP = 18;
  for (const [id, step] of [["para.indentMore", INDENT_STEP], ["para.indentLess", -INDENT_STEP]]) {
    register(id, {
      level: "C",
      many: true,
      run: (args, { range, cells }) => onBlocks(range, cells, (blocks, shown) => {
        let changed = false;
        blocks.forEach((el, i) => {
          const left = leftOf(el, shown[i]), least = Math.max(0, -firstOf(el));
          const next = step > 0 ? left + step : Math.min(left, Math.max(least, left + step));
          if (next === left) return;
          CS.para.setIndent(el, { leftPt: next }, shown[i]);
          changed = true;
        });
        return changed;
      }),
    });
  }

  // ---- horizontal line ----
  const onlySpace = (node) => {
    for (let n = node; n; n = n.nextSibling) if (!CS.island.isWs(n)) return false;
    return true;
  };

  // The line goes behind the paragraph that holds the end of the selection, in front of it when the
  // caret stands at its start; behind the whole list from inside one. At the very end an empty
  // paragraph follows, with the caret in it.
  register("insert.hr", {
    level: "B",
    once: true,
    run(args, { range, cells }) {
      const chosen = cells ? rangeIn(cells[0]) : range, caret = chosen.cloneRange();
      caret.collapse(false);
      // a selection can end between blocks: the last paragraph of the writer's own that it holds
      const found = CS.para.paragraphsIn(document.body, chosen)
        .filter((x) => !CS.island.fenceOf(Array.isArray(x) ? x[0] : x) && (Array.isArray(x) || !x.querySelector(CS.island.FENCE)));
      let p = found[found.length - 1];
      if (!p) return fail("no-block");
      if (!Array.isArray(p)) {
        for (let n = p; n && n !== document.body; n = n.parentNode) if (CS.island.isList(n)) p = n;
      }
      const nodes = Array.isArray(p) ? [...p] : [p];
      const inside = caret.cloneRange();
      inside.setStartBefore(nodes[0]);
      const before = !cells && range.collapsed && !inside.toString() && nodes.some((n) => /[^ \t\r\n]/.test(n.textContent));
      if (CS.island.isBr(nodes[nodes.length - 1].nextSibling)) nodes.push(nodes[nodes.length - 1].nextSibling);
      const first = nodes[0], last = nodes[nodes.length - 1];
      const atEnd = !before && onlySpace(last.nextSibling);
      // the caret goes into the paragraph behind the line: the new one, or the one that is there
      let next = before || atEnd ? null : last.nextSibling;
      while (next && CS.island.isWs(next)) next = next.nextSibling;
      if (next && !(/^(P|DIV|H[1-6])$/.test(next.nodeName) && !CS.island.isFence(next) && !next.querySelector(CS.island.FENCE))) next = null;
      const where = next ? CS.island.of(document, rangeBetween(first, next)) : CS.island.of(document, rangeBetween(first, last));
      if (!where.ok) return fail("fence");
      return outcome(CS.door.replace(where.target, (view, map) => {
        const hr = CS.para.rule(document), end = map(last);
        if (before) map(first).before(hr);
        else end.after(hr);
        if (atEnd) {
          const empty = document.createElement("p");
          empty.append(document.createElement("br"));
          hr.after(empty);
          return empty;
        }
        return next ? map(next) : undefined;
      }));
    },
  });
  function rangeBetween(first, last) {
    const r = document.createRange();
    r.setStartBefore(first);
    r.setEndAfter(last);
    return r;
  }

  // ---- the whole message ----
  // The runs of sibling nodes that are the writer's own: between quotes and signatures.
  function ownRuns(parent) {
    const runs = [];
    let run = [];
    const flush = () => {
      if (run.some((n) => n.nodeType === 1 || (n.nodeType === 3 && !CS.island.isWs(n)))) runs.push(run);
      run = [];
    };
    for (const child of parent.childNodes) {
      if (CS.island.isFence(child)) flush();
      else if (child.nodeType === 1 && child.querySelector(CS.island.FENCE)) {
        flush();
        runs.push(...ownRuns(child));
      } else run.push(child);
    }
    flush();
    return runs;
  }

  register("message.format", {
    level: "C",
    whole: true,
    run({ fontName, sizePt, lineSpacing } = {}) {
      const given = (v) => v !== undefined && v !== null;
      const format = {
        family: given(fontName) && isFontName(fontName) ? CS.out.fontStack(fontName) : null,
        size: given(sizePt) && Number.isFinite(sizePt) && sizePt >= 1 && sizePt <= 400 ? CS.cssText.fmtPt(sizePt) : null,
        spacing: given(lineSpacing) ? CS.para.lineSpacing(typeof lineSpacing === "number" ? { multiple: lineSpacing } : lineSpacing) : null,
      };
      const wrong = [[fontName, format.family], [sizePt, format.size], [lineSpacing, format.spacing]].some(([a, v]) => given(a) && !v);
      if (wrong || !(format.family || format.size || format.spacing)) return fail("bad-argument");
      const fenced = !!document.body.querySelector(CS.island.FENCE);
      let steps = 0;
      // the last run first; the runs are looked up again, as an insert makes new nodes
      for (let i = ownRuns(document.body).length - 1; i >= 0; i--) {
        const run = ownRuns(document.body)[i];
        if (!run) continue;
        const rep = CS.door.replace([run[0], run[run.length - 1]], (view) => { CS.para.formatAll(view, format); });
        if (!rep.ok && rep.error !== "fence") return fail(rep.error, steps);
        steps += outcome(rep).steps;
      }
      // text on both sides of a quote is one step a run: said, so that one Ctrl+Z is not taken for all
      return { ...done(steps), notice: fenced ? "fence" : null, ...(steps > 1 ? { warnings: ["format-steps"] } : {}) };
    },
  });

  // ---- to the background page ----
  // The page rests when it has had nothing to do for a while. A message that reaches it just then is lost
  // with this error, and the next one wakes it: so the message is sent again.
  const LOST = /Receiving end does not exist/;
  async function send(message, waits = [100, 500]) {
    try {
      return await browser.runtime.sendMessage(message);
    } catch (error) {
      if (!waits.length || !LOST.test(error?.message)) throw error;
    }
    await new Promise((resolve) => { setTimeout(resolve, waits[0]); });
    return send(message, waits.slice(1));
  }
  // What came of a command that no panel sent: the button of the add-on says it.
  const say = (result) => send({ cs: "report", result }).catch((e) => console.error(e));

  // ---- a selected table that is deleted ----

  // A table on the right stands in a block of its own for Word (CS.table.seat), which goes with it
  // (compose/table-window.js). Here the two cases in which the editor would leave a line all the same: the
  // block has an id, or it holds other tables too. In a quote or a signature the editor does what it does by
  // itself.
  let isPassed = false; // the editor's own command below asks here once more
  function deleteByEditor(node) {
    const parent = node.parentNode, at = parent ? Array.prototype.indexOf.call(parent.childNodes, node) : -1;
    if (at < 0) return;
    getSelection().setBaseAndExtent(parent, at, parent, at + 1);
    isPassed = true;
    try {
      document.execCommand("delete");
    } finally {
      isPassed = false;
    }
  }
  function deleteTable(table) {
    const holder = table.parentNode;
    if (!holder?.isConnected || CS.door.replace(holder, (view, map) => { map(table).remove(); }).ok) return;
    deleteByEditor(table);
  }
  // The block with its only table. The caret goes to the start of the paragraph behind it, else to the end of
  // the one before; where there is none of the writer's own, the editor leaves a line for the caret.
  function deleteBlock(holder) {
    if (!holder.isConnected) return;
    const beside = (side) => {
      let node = holder[side];
      while (node && CS.island.isWs(node)) node = node[side];
      return node && /^(P|DIV|H[1-6])$/.test(node.nodeName) && !CS.island.touchesFence(node, node)
        && !node.querySelector("p,div,table,ul,ol,blockquote,pre,hr") ? node : null;
    };
    const next = beside("nextSibling"), place = next ?? beside("previousSibling");
    const report = place && CS.door.replace(next ? [holder, next] : [place, holder], (view, map) => {
      map(holder).remove();
      const text = map(place), count = text.childNodes.length;
      return [text, next ? 0 : count - Number(CS.island.isBr(text.lastChild))];
    });
    if (!report?.ok) deleteByEditor(holder);
  }
  function beforeDelete(event) {
    const selection = getSelection();
    if (isPassed || !/^deleteContent/.test(event.inputType) || selection.rangeCount !== 1) return;
    const { startContainer: holder, startOffset: at, endContainer, endOffset } = selection.getRangeAt(0);
    const table = holder.childNodes[at];
    if (endContainer !== holder || endOffset !== at + 1 || table?.nodeName !== "TABLE") return;
    if (holder.nodeName !== "DIV" || !/^(left|right)$/i.test(holder.getAttribute("align") ?? "")) return;
    if (CS.island.touchesFence(holder, holder)) return;
    const others = [...holder.childNodes].filter((n) => n !== table && !CS.island.isWs(n));
    if (others.length) {
      if (!event.cancelable || others.some((n) => n.nodeName !== "TABLE")) return;
      event.preventDefault();
      setTimeout(() => deleteTable(table), 0); // the editor takes no command while it asks
    } else if (event.cancelable && holder.id && [...holder.attributes].every(({ name }) => /^(align|id|_moz.*)$/.test(name))) {
      event.preventDefault();
      setTimeout(() => deleteBlock(holder), 0);
    }
  }
  // Once in a window, also when the scripts are put into it a second time.
  if (typeof document !== "undefined" && !CS.deleteListening) {
    CS.deleteListening = true;
    document.addEventListener("beforeinput", beforeDelete, true);
  }

  CS.commands = { register, run, send, say, isPlainText, setPlainText, has: (id) => registry.has(id), singleBlock, shownMargins };
  // For the commands that other files register.
  CS.commands.tools = { fail, done, outcome, ownRuns, onBlocks, wordRange, hullOf };
})((globalThis.CS = globalThis.CS || {}));
