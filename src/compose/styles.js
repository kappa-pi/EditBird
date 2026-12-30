/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The commands of styles and paragraph boxes, and what the panel shows of them. The engines are
// CS.style and CS.box; the message changes through the door only.
// Custom styles, and built-in ones whose look was changed, are kept in storage.local, key "styles".
// Needs engine/{island,para,style,box}.js and compose/{selection,replace,commands,state}.js.
//   style.apply {id}                    paragraph style: on the paragraphs; character style: on the text
//   style.clear                         back to Normal
//   style.newFromSelection {name}       a new style that looks like the first paragraph of the selection
//   style.change {id, match | def, again}  match: the look at the selection; def: fields; again (default
//                                       true): every paragraph with the style follows
//   style.rename {id, name}, style.delete {id}   custom styles only
//   style.followMail                    Normal is no style any more: it follows the mail program's font
//   box.apply {borders, fill, paddingPt, marginPt, widthPx}, box.clear
//   message {cs: "styles"} answers {list, current, char, box, inFence, plainText}
(function (CS) {
  "use strict";
  const { register } = CS.commands;
  const { fail, done, outcome, ownRuns, onBlocks, wordRange } = CS.commands.tools;
  const MARKER = "data-cs-style";
  const LOOK = ["font", "sizePt", "bold", "italic", "underline", "color", "align", "lineSpacing", "spaceBeforePt",
    "spaceAfterPt", "indentLeftPt", "indentRightPt", "firstLinePt"];
  const CHARACTER_LOOK = ["font", "sizePt", "bold", "italic", "underline", "color"];
  const MOST_CUSTOM = 200;

  // ---- the set ----
  let stored = [];
  const styleSet = () => CS.style.validateSet(stored).set;
  const builtinMap = () => new Map(CS.style.builtins().map((def) => [def.id, def]));
  // Until the writer changes Normal, it is the paragraph without a mark in the mail program's own
  // font. From then on it is a style like the others, also with the values it has built in.
  const ownNormal = () => stored.some((def) => def?.id === "normal" && def.kind === "paragraph" && CS.style.validate(def).ok);
  function save(set, changed) {
    const builtin = builtinMap(), keeps = changed === "normal" || ownNormal() ? "normal" : null;
    stored = set.filter((def) => !builtin.has(def.id) || def.id === keeps || JSON.stringify(def) !== JSON.stringify(builtin.get(def.id)));
    if (typeof browser !== "undefined" && browser.storage) browser.storage.local.set({ styles: stored }).catch((e) => console.error(e));
  }
  if (typeof browser !== "undefined" && browser.storage) {
    const take = (value) => { stored = Array.isArray(value) ? value : []; };
    browser.storage.local.get("styles").then((found) => take(found.styles)).catch((e) => console.error(e));
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.styles) take(changes.styles.newValue);
    });
  }

  // ---- the paragraphs ----
  const firstNode = (block) => (Array.isArray(block) ? block[0] : block);
  const rangeIn = (node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return range;
  };
  // Paragraphs and loose lines of the ranges that are the writer's own.
  const blocksAt = (ranges) => [...new Set(ranges.flatMap((r) => CS.para.paragraphsIn(document.body, r))
    .filter((b) => (Array.isArray(b) ? !CS.island.fenceOf(b[0]) : !CS.island.fenceOf(b) && !b.querySelector(CS.island.FENCE))))];
  const rangeRound = (first, last) => {
    const range = document.createRange();
    range.setStartBefore(first);
    range.setEndAfter(last);
    return range;
  };
  // A paragraph element that stands for a block, outside the message.
  function copyOf(block) {
    if (!Array.isArray(block)) return block.cloneNode(true);
    const p = document.createElement("p");
    p.append(...block.map((n) => n.cloneNode(true)));
    return p;
  }
  const flatMargins = (p) => {
    const missing = {};
    for (const side of ["top", "bottom"]) if (CS.para.marginOf(p, side) === null) missing[side] = "0pt";
    CS.para.setMargins(p, missing);
  };

  // Normal on blocks, as it is now: a style, or no style at all.
  function asNormal(result, set) {
    if (result.ok && !ownNormal()) CS.style.bare(result.blocks, set);
    return result;
  }
  const applied = (blocks, def, set) => {
    const result = CS.style.apply(blocks, def, { set });
    return def.id === "normal" ? asNormal(result, set) : result;
  };
  // A new Normal paragraph, empty or with a text.
  function normalParagraph(text = "") {
    const p = document.createElement("p"), set = styleSet();
    p.append(text || document.createElement("br"));
    return applied([p], set.find((d) => d.id === "normal"), set).blocks[0];
  }

  // ---- apply and clear ----
  function paragraphStyle(range, cells, write) {
    return onBlocks(range, cells, (blocks, shown) => {
      const before = blocks.map((el) => el.outerHTML);
      const result = write(blocks);
      if (!result.ok || result.blocks.every((el, i) => !shown[i].wrapped && el.outerHTML === before[i])) return false;
      return undefined;
    });
  }

  // The place of a range end in a block, in units of CS.char; null when it is not in the block.
  function unitsIn(block, container, offset) {
    const nodes = [block].flat(), root = Array.isArray(block) ? block[0].parentNode : block;
    if (!(Array.isArray(block) && container === root) && !nodes.some((n) => n === container || n.contains(container))) return null;
    const at = CS.char.offsetOf(root, container, offset);
    return Array.isArray(block) ? at - CS.char.offsetOf(root, root, Array.prototype.indexOf.call(root.childNodes, block[0])) : at;
  }

  // The same on several parts of the text. A line of loose text becomes a paragraph and loses its line
  // break, after which the selection behind it cannot be counted out: then each part goes alone.
  function characterStyles(def, set, ranges) {
    const parts = ranges.map((range) => ({ range, found: blocksAt([range]) })).filter(({ found }) => found.length).reverse();
    if (!parts.length) return fail("no-block");
    if (parts.some(({ found }) => found.some(Array.isArray))) return fail("parts");
    const nodes = parts.toReversed().flatMap(({ found }) => found.flat());
    const where = CS.island.of(document, rangeRound(nodes[0], nodes[nodes.length - 1]));
    if (!where.ok) return fail("fence");
    const jobs = parts.map(({ range, found }) => ({
      found, from: unitsIn(found[0], range.startContainer, range.startOffset), to: unitsIn(found[found.length - 1], range.endContainer, range.endOffset),
    }));
    return outcome(CS.door.replace(where.target, (view, map) => {
      for (const { found, from, to } of jobs) {
        if (!CS.style.apply(found.map(map), def, { set, from, to }).ok) return false;
      }
      return undefined;
    }, { units: true }));
  }

  function characterStyle(def, set, range, cells) {
    if (Array.isArray(range)) return characterStyles(def, set, range);
    const text = cells || !range.collapsed ? range : wordRange(range);
    if (!cells && !text) return done(0);
    const found = blocksAt(cells ? cells.map(rangeIn) : [text]);
    if (!found.length) return fail("no-block");
    const from = cells ? null : unitsIn(found[0], text.startContainer, text.startOffset);
    const to = cells ? null : unitsIn(found[found.length - 1], text.endContainer, text.endOffset);
    const nodes = found.flat(), where = CS.island.of(document, rangeRound(nodes[0], nodes[nodes.length - 1]));
    if (!where.ok) return fail("fence");
    return outcome(CS.door.replace(where.target, (view, map) => {
      const copies = found.map((b) => (Array.isArray(b) ? b.map(map) : map(b)));
      const result = CS.style.apply(copies, def, { set, from, to });
      if (!result.ok) return false;
      result.blocks.forEach((el, i) => { if (Array.isArray(found[i])) flatMargins(el); });
      return undefined;
    }, { units: true }));
  }

  register("style.apply", {
    level: "B",
    many: true,
    run({ id }, { range, cells }) {
      const set = styleSet(), def = set.find((d) => d.id === id);
      if (!def) return fail("bad-argument");
      if (def.kind === "character") return characterStyle(def, set, range, cells);
      return paragraphStyle(range, cells, (blocks) => applied(blocks, def, set));
    },
  });

  register("style.clear", {
    level: "B",
    many: true,
    run(args, { range, cells }) {
      const set = styleSet();
      return paragraphStyle(range, cells, (blocks) => asNormal(CS.style.clear(blocks, { set }), set));
    },
  });

  // ---- definitions ----
  const taken = (set, name, except) => set.some((d) => d.id !== except && d.name.toLowerCase() === name.toLowerCase());
  const nameOf = (value) => {
    const name = typeof value === "string" ? value.trim() : "";
    return name && name.length <= 100 ? name : null;
  };

  register("style.newFromSelection", {
    level: "B",
    once: true,
    run(args, { range, cells }) {
      const name = nameOf(args.name), set = styleSet(), builtin = builtinMap();
      if (!name || set.filter((d) => !builtin.has(d.id)).length >= MOST_CUSTOM) return fail("bad-argument");
      if (taken(set, name)) return fail("name-taken");
      const at = document.createRange();
      if (cells) at.selectNodeContents(cells[0]);
      else at.setStart(range.startContainer, range.startOffset);
      at.collapse(true);
      const block = blocksAt([at])[0];
      if (!block) return fail("no-block");
      let n = 1;
      while (set.some((d) => d.id === `custom-${n}`)) n++;
      const def = CS.style.fromSelection(copyOf(block), { set, id: `custom-${n}`, name });
      if (!def) return fail("bad-argument");
      const next = [...set, def];
      // the paragraph it was taken from gets the new style
      const result = paragraphStyle(at, null, (blocks) => CS.style.apply(blocks, def, { set: next }));
      if (result.ok) save(next);
      return result;
    },
  });

  // The look at the selection, as the fields of a definition: the whole paragraph for a paragraph
  // style, the selected text of its first paragraph (at a caret: the word) for a character style.
  function lookAt(range, block, def, set) {
    const copy = copyOf(block), fields = def.kind === "character" ? CHARACTER_LOOK : LOOK;
    if (def.kind === "character") {
      const text = range.collapsed ? wordRange(range) : range;
      if (!text) return null;
      const from = unitsIn(block, text.startContainer, text.startOffset) ?? 0;
      const to = unitsIn(block, text.endContainer, text.endOffset) ?? CS.char.units(copy);
      const cut = (a, b) => {
        const gone = document.createRange();
        gone.setStart(...CS.char.pointAt(copy, a, false));
        gone.setEnd(...CS.char.pointAt(copy, b, true));
        gone.deleteContents();
      };
      if (to < CS.char.units(copy)) cut(to, CS.char.units(copy));
      if (from > 0) cut(0, from);
    }
    const seen = CS.style.fromSelection(copy, { set, id: "seen", name: "seen" });
    if (!seen) return null;
    return Object.fromEntries(fields.map((field) => [field, seen[field]]));
  }

  // The marked elements of the writer's own that carry one of the ids.
  const marksIn = (nodes, ids) => nodes.filter((node) => node.nodeType === 1
    && ids.some((id) => node.getAttribute(MARKER) === id || node.querySelector(`[${MARKER}="${id}"]`)));
  // One door call for each run of the writer's own text that holds one of the ids, or `also`.
  // edit(view, map) changes the copy. Returns {ok, steps, error}; a run between quotes is its own step.
  function onMarked(ids, also, edit) {
    let steps = 0;
    for (let i = ownRuns(document.body).length - 1; i >= 0; i--) {
      const run = ownRuns(document.body)[i];
      if (!run) continue;
      const hit = marksIn(run, ids);
      for (const node of also ? [also].flat() : []) {
        const top = run.find((n) => n === node || n.contains(node));
        if (top && !hit.includes(top)) hit.push(top);
      }
      if (!hit.length) continue;
      hit.sort((a, b) => run.indexOf(a) - run.indexOf(b));
      const rep = CS.door.replace([hit[0], hit[hit.length - 1]], (view, map) => {
        const before = view.innerHTML;
        edit(view, map);
        return view.innerHTML === before ? false : undefined;
      });
      if (!rep.ok && rep.error !== "fence") return fail(rep.error, steps);
      steps += outcome(rep).steps;
    }
    return done(steps);
  }

  register("style.change", {
    level: "C",
    whole: true,
    run({ id, match, def: fields, again = true } = {}) {
      const set = styleSet(), old = set.find((d) => d.id === id);
      if (!old) return fail("bad-argument");
      let block = null, look = fields || {};
      if (match) {
        const ranges = CS.sel.current().ranges;
        if (!ranges.length) return fail("no-selection");
        const own = CS.island.own(document, CS.sel.rangeOf(ranges[0])).ranges[0];
        if (!own) return fail("fence");
        block = blocksAt([own])[0];
        look = block && lookAt(own, block, old, set);
        if (!look) return fail("no-block");
      }
      const checked = CS.style.validate({ ...old, ...look, id: old.id, kind: old.kind, name: old.name });
      if (!checked.ok) return fail("bad-argument");
      const first = id === "normal" && !ownNormal();
      // the look of a Normal paragraph that is no style yet is no change
      const next = set.map((d) => (d.id === id ? checked.def : d));
      if (first && match) {
        const bare = document.createElement("p");
        bare.textContent = "x";
        const none = CS.style.fromSelection(bare, { set, id: "seen", name: "seen" });
        if (Object.keys(look).every((field) => look[field] === none[field])) return done(0);
      }
      // the paragraphs that were Normal without a mark follow the first change
      const plain = first && again ? blocksAt([rangeIn(document.body)]).filter((b) => b.nodeName === "P"
        && !b.hasAttribute(MARKER) && !b.closest("td,th,li") && CS.style.read(b, set) === "normal") : [];
      // the style and all that are based on it: each element carries its own mark
      const ids = [id];
      for (let i = 0; i < ids.length; i++) for (const d of next) if (d.basedOn === ids[i] && !ids.includes(d.id)) ids.push(d.id);
      let result = done(0);
      if (again || block) {
        result = onMarked(again ? ids : [], [...[block ?? []].flat(), ...plain], (view, map) => {
          const copies = plain.map(map).filter(Boolean);
          if (copies.length) CS.style.apply(copies, checked.def, { set: next });
          if (again) for (const each of ids) CS.style.applyAgain(view, next, each, { was: set });
          // the paragraph the look was taken from gets the style, when it has it not
          const source = block && old.kind === "paragraph" && (Array.isArray(block) ? block.map(map) : map(block));
          if (source && (Array.isArray(source) ? source.every(Boolean) : source.getAttribute(MARKER) !== id)) {
            const styled = CS.style.apply([source], checked.def, { set: next });
            if (styled.ok && Array.isArray(block)) flatMargins(styled.blocks[0]);
          }
        });
      }
      if (result.ok) save(next, id);
      return { ...result, notice: again && document.body.querySelector(CS.island.FENCE) ? "fence" : null };
    },
  });

  register("style.rename", {
    level: "B",
    whole: true,
    run({ id, name: given } = {}) {
      const set = styleSet(), name = nameOf(given);
      if (!name || builtinMap().has(id)) return fail("bad-argument");
      if (taken(set, name, id)) return fail("name-taken");
      const renamed = CS.style.rename(set, id, name);
      if (!renamed.ok) return fail("bad-argument");
      save(renamed.set);
      return done(0);
    },
  });

  register("style.delete", {
    level: "C",
    whole: true,
    run({ id } = {}) {
      const set = styleSet(), gone = CS.style.remove(document.createElement("div"), set, id);
      if (!gone.ok) return fail("bad-argument");
      const result = onMarked([id], null, (view) => { CS.style.remove(view, set, id); });
      if (result.ok) save(gone.set);
      return result;
    },
  });

  // Back to before the writer changed Normal: what has the style loses its look and its mark, what
  // is based on it is written with the built-in Normal, and the stored Normal goes.
  register("style.followMail", {
    level: "C",
    whole: true,
    run() {
      if (!ownNormal()) return done(0);
      const set = styleSet(), next = set.map((d) => (d.id === "normal" ? builtinMap().get("normal") : d));
      const based = ["normal"];
      for (let i = 0; i < based.length; i++) for (const d of set) if (d.basedOn === based[i] && !based.includes(d.id)) based.push(d.id);
      const result = onMarked(based, null, (view) => {
        CS.style.bare([...view.querySelectorAll(`[${MARKER}="normal"]`)], set);
        for (const each of based.slice(1)) CS.style.applyAgain(view, next, each, { was: set });
      });
      if (result.ok) {
        stored = stored.filter((d) => d?.id !== "normal");
        save(next.filter((d) => d.id !== "normal"));
      }
      return { ...result, notice: document.body.querySelector(CS.island.FENCE) ? "fence" : null };
    },
  });

  // ---- boxes ----
  const BOX_ERRORS = { value: "bad-argument", empty: "bad-argument", fence: "fence" };
  // What stands for a block: the box it is in, else its own nodes.
  const unitsOf = (blocks) => [...new Set(blocks.flatMap((b) => CS.box.boxOf(firstNode(b)) || b))];
  function onUnits(found, engine) {
    const nodes = unitsOf(found), where = CS.island.of(document, rangeRound(nodes[0], nodes[nodes.length - 1]));
    return where.ok ? CS.door.replace(where.target, engine) : { ok: false, error: "fence" };
  }
  const onlyFiller = (node) => {
    for (let n = node; n; n = n.nextSibling) if (!CS.island.isWs(n) && !CS.island.isBr(n)) return false;
    return true;
  };

  register("box.apply", {
    level: "C",
    many: true,
    run(args, { range, cells }) {
      if (!CS.box.validate(args)) return fail("bad-argument");
      // several parts of the text get a box each, selected cells one
      const groups = Array.isArray(range) ? range.map((part) => blocksAt([part])).filter((group) => group.length)
        : [blocksAt(cells ? cells.map(rangeIn) : [range])];
      const found = groups.flat();
      if (!found.length) return fail("no-block");
      const units = unitsOf(found), last = units[units.length - 1];
      const fonts = groups.map((group) => CS.state.fontAt(unitsOf(group)[0].parentNode));
      // at the very end of the message an empty paragraph follows the box, for the text after it
      const atEnd = last.parentNode === document.body && onlyFiller(last.nextSibling);
      let refused = null;
      const rep = onUnits(found, (view, map) => {
        const before = view.innerHTML;
        for (const [i, group] of groups.entries()) {
          const result = CS.box.apply(group.map((b) => (Array.isArray(b) ? b.map(map) : map(b))), args, { font: fonts[i] });
          if (!result.ok) {
            refused = result.reason;
            return false;
          }
        }
        if (view.innerHTML === before) return false;
        if (atEnd) view.append(normalParagraph());
        return undefined;
      });
      if (refused) return fail(BOX_ERRORS[refused] || "not-together");
      return outcome(rep);
    },
  });

  register("box.clear", {
    level: "C",
    many: true,
    run(args, { range, cells }) {
      const found = blocksAt(cells ? cells.map(rangeIn) : [range].flat());
      const boxed = found.filter((b) => CS.box.boxOf(firstNode(b)));
      if (!boxed.length) return done(0);
      const boxes = unitsOf(boxed);
      return outcome(onUnits(boxed, (view, map) => {
        for (const box of boxes) CS.box.remove(map(box));
      }));
    },
  });

  // ---- what the panel shows ----
  function preview(set, def, normal) {
    const d = CS.style.resolve(set, def.id);
    return {
      fontFamily: CS.out.fontStack(d.font || normal.font),
      fontSize: `${d.sizePt ?? normal.sizePt}pt`,
      fontWeight: d.bold ? "bold" : "normal",
      fontStyle: d.italic ? "italic" : "normal",
      textDecoration: d.underline ? "underline" : "none",
      color: d.color && d.color !== "auto" ? d.color : "",
      backgroundColor: d.highlight && d.highlight !== "none" ? d.highlight : "",
      textAlign: d.align || "left",
    };
  }
  const single = (values) => (values.length && values.every((v) => v === values[0]) ? values[0] : null);
  const MOST = 500;
  // The character style of the text of the ranges; null when there is none or it differs.
  function characterAt(ranges, set) {
    const kinds = new Set(set.filter((d) => d.kind === "character").map((d) => d.id));
    const markAt = (node) => {
      for (let el = node.nodeType === 1 ? node : node.parentNode; el && el !== document.body; el = el.parentNode) {
        if (el.nodeName === "SPAN" && kinds.has(el.getAttribute(MARKER))) return el.getAttribute(MARKER);
      }
      return null;
    };
    const marks = [];
    for (const range of ranges) {
      if (range.collapsed) {
        marks.push(markAt(range.startContainer));
        continue;
      }
      const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
      for (let n = walker.currentNode.nodeType === 3 ? walker.currentNode : walker.nextNode(); n && marks.length < MOST; n = walker.nextNode()) {
        if (!range.intersectsNode(n) || CS.island.isWs(n) || (n === range.startContainer && range.startOffset >= n.data.length) || (n === range.endContainer && !range.endOffset)) continue;
        marks.push(markAt(n));
      }
    }
    return single(marks);
  }

  function state() {
    const set = styleSet(), builtin = builtinMap(), normal = CS.style.resolve(set, "normal");
    const order = [...builtin.keys()], place = (d) => (builtin.has(d.id) ? order.indexOf(d.id) : order.length);
    const list = [...set].sort((a, b) => place(a) - place(b)).map((d) => (
      { id: d.id, name: d.name, kind: d.kind, custom: !builtin.has(d.id), css: preview(set, d, normal) }));
    const selected = CS.sel.current().ranges.map(CS.sel.rangeOf);
    const parts = selected.flatMap((r) => CS.island.own(document, r).ranges);
    const found = blocksAt(parts).slice(0, MOST);
    const boxes = found.map((b) => CS.box.boxOf(firstNode(b)));
    // a paragraph without anything of its own is Normal as long as Normal is no style
    const own = ownNormal();
    const idOf = (el) => (own && el.nodeName === "P" && !el.hasAttribute("style") && !el.hasAttribute(MARKER) ? null : CS.style.read(el, set));
    return {
      list,
      ownNormal: own,
      current: single(found.map((b) => idOf(Array.isArray(b) ? copyOf(b) : b))),
      char: characterAt(parts, set),
      box: single(boxes) ? CS.box.read(boxes[0]) : null,
      inFence: selected.length > 0 && !parts.length,
      plainText: CS.commands.isPlainText(),
    };
  }
  CS.styles = { state, set: styleSet, ownNormal, normalParagraph };

  // The background page may put the scripts into an open window a second time.
  if (typeof browser !== "undefined" && browser.runtime?.onMessage && !CS.stylesListening) {
    CS.stylesListening = true;
    browser.runtime.onMessage.addListener((message) => (message?.cs === "styles" ? Promise.resolve(CS.styles.state()) : undefined));
  }
})((globalThis.CS = globalThis.CS || {}));
