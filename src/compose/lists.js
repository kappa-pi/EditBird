/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The commands for lists (list.*) and for legal numbering (legal.*), the state the panel shows for
// both ({cs: "lists"}), and the mail program's own list buttons, which run the add-on's command.
// The lists are changed by CS.list and the typed numbers by CS.legal, on the door's copy of the
// message: each command is one insert, so one undo step.
// Needs engine/{css-text,island,para,list,legal}.js and compose/{selection,replace,commands}.js.
(function (CS) {
  "use strict";
  if (!CS.commands?.tools) return;
  const { fail, done, outcome, ownRuns } = CS.commands.tools;
  const register = CS.commands.register;

  const TAG = { bullet: "UL", number: "OL" };
  // The style of each level where the add-on makes a list: 1. / a. / i. and the bullets of Word.
  const PER_LEVEL = { bullet: ["disc", "circle", "square"], number: ["decimal", "lower-alpha", "lower-roman"] };
  const ERRORS = {
    "selection": "no-block", "not-a-paragraph": "no-block", "value": "bad-argument", "first-item": "first-item",
    "too-deep": "too-deep-list", "no-previous": "no-previous", "not-numbered": "not-numbered", "level": "level",
    "nothing": "no-block",
  };
  const CELL = /^(TD|TH|BLOCKQUOTE|CAPTION|BODY)$/;
  const SCOPES = "td, th, blockquote, caption, body";
  const PARAGRAPH = "p,div,h1,h2,h3,h4,h5,h6";

  const order = (a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1);
  const fenced = (node) => !!CS.island.fenceOf(node);
  const holdsFence = (node) => node.nodeType === 1 && !!node.querySelector(CS.island.FENCE);

  // The list item a node belongs to, inside its cell or quote; null outside a list.
  function itemOf(node) {
    for (let n = node; n && !CELL.test(n.nodeName); n = n.parentNode) {
      if (n.nodeName === "LI" && /^(UL|OL)$/.test(n.parentNode.nodeName)) return n;
    }
    return null;
  }
  // The outermost list around an item.
  function topOf(item) {
    let top = item.parentNode;
    for (let n = top; n && !CELL.test(n.nodeName); n = n.parentNode) if (/^(UL|OL)$/.test(n.nodeName)) top = n;
    return top;
  }
  function depthOf(list) {
    let level = 0;
    for (let n = list; n && !CELL.test(n.nodeName); n = n.parentNode) if (/^(UL|OL)$/.test(n.nodeName)) level++;
    return level;
  }
  const itemsIn = (list) => [...list.children].filter((child) => child.nodeName === "LI");
  // The number each item of a list shows.
  function numbersOf(list) {
    let next = parseInt(list.getAttribute("start"), 10);
    if (!Number.isInteger(next)) next = 1;
    return itemsIn(list).map((item) => {
      const own = parseInt(item.getAttribute("value"), 10);
      const value = Number.isInteger(own) ? own : next;
      next = value + 1;
      return value;
    });
  }
  const styleOf = (list) => CS.list.read(list.cloneNode(true)).lists[0]?.style ?? null;

  // The items and the paragraphs (blocks, or lines of loose text) the ranges touch, of the writer's own.
  function picked(ranges) {
    const items = new Set(), paras = [], seen = new Set();
    for (const range of ranges) {
      for (const p of CS.para.paragraphsIn(document.body, range)) {
        const node = Array.isArray(p) ? p[0] : p;
        if (fenced(node) || (!Array.isArray(p) && holdsFence(p))) continue;
        const item = itemOf(node);
        if (item) items.add(item);
        else if (!seen.has(node)) {
          seen.add(node);
          paras.push(p);
        }
      }
    }
    return { items: [...items].sort(order), paras };
  }
  const rangeIn = (cell) => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    return range;
  };
  const rangesOf = ({ range, cells }) => (cells ? cells.map(rangeIn) : [range].flat());

  // The range from the first to the last of these nodes.
  function around(nodes) {
    const sorted = [...new Set(nodes)].sort(order), range = document.createRange();
    range.setStartBefore(sorted[0]);
    range.setEndAfter(sorted[sorted.length - 1]);
    return range;
  }

  // One insert for these nodes: work(view, map) changes the copy. A result {ok: false, reason}
  // of an engine leaves the message as it is; {point: [node, offset]} puts the caret there.
  function edit(nodes, work) {
    const where = CS.island.of(document, around(nodes));
    if (!where.ok) return fail("fence");
    let refused = null;
    const report = CS.door.replace(where.target, (view, map) => {
      const result = work(view, map);
      refused = result?.ok === false ? result.reason : null;
      if (refused) return false;
      return result?.point;
    });
    return refused ? fail(ERRORS[refused] ?? "not-applied") : outcome(report);
  }

  // ---- lists ----------------------------------------------------------------------

  // The first element beside a node, over white space.
  function beside(node, side) {
    let n = node[side];
    while (n && CS.island.isWs(n)) n = n[side];
    return n;
  }

  // The paragraphs become a list. A list of the same kind right before takes them as further items;
  // one right behind with the same style and no number of its own is taken in.
  function listFrom(paras, map, { kind, style }) {
    const blocks = paras.map((p) => (Array.isArray(p) ? CS.para.wrapLine(p.map(map)) : map(p)))
      .filter((block) => /^(P|DIV|H[1-6])$/.test(block.nodeName));
    if (!blocks.length) return { ok: false, reason: "not-a-paragraph" };
    const made = CS.list.fromParagraphs(blocks, { kind, style: style ?? PER_LEVEL[kind][0] });
    if (!made.ok) return made;
    for (const list of new Set(made.selection.map((item) => item.parentNode))) {
      let into = list;
      const before = beside(list, "previousSibling");
      if (before?.nodeName === TAG[kind] && (!style || styleOf(before) === style)
        && CS.list.continuePrevious(list).ok) into = before;
      const behind = beside(into, "nextSibling");
      if (behind?.nodeName === TAG[kind] && styleOf(behind) === styleOf(into) && !behind.hasAttribute("start")
        && !itemsIn(behind)[0]?.hasAttribute("value")) CS.list.continuePrevious(behind);
    }
    return made;
  }
  // The lists that stand right before and behind the paragraphs, so that listFrom sees them.
  function neighbours(paras, kind) {
    return paras.flatMap((p) => {
      const nodes = Array.isArray(p) ? p : [p];
      return [beside(nodes[0], "previousSibling"), beside(nodes[nodes.length - 1], "nextSibling")]
        .filter((n) => n?.nodeName === TAG[kind] && !fenced(n) && !holdsFence(n));
    });
  }

  // The lists of the items, the outer ones first, each with the type it is to get.
  function retype(items, map, type) {
    const lists = [...new Set(items.map((item) => map(item).parentNode))].sort((a, b) => depthOf(a) - depthOf(b));
    for (const list of lists) {
      const wanted = type(list);
      if (!wanted) continue;
      const result = CS.list.setType(list, wanted);
      if (!result.ok) return result;
    }
    return { ok: true };
  }

  // Makes items and paragraphs into lists of one kind; with a style, of that style. Typed legal
  // numbers go first, and the ones behind them, up to a quote, are counted again in the same insert.
  function toList(items, paras, kind, style) {
    const nodes = [...items.map(topOf), ...paras.flat(), ...neighbours(paras, kind)];
    const make = (view, map) => {
      CS.list.normalize(view);
      const changed = retype(items, map, (list) => {
        if (style) return { kind, style };
        return list.nodeName === TAG[kind] ? null : { kind, style: PER_LEVEL[kind][(depthOf(list) - 1) % 3] };
      });
      if (!changed.ok || !paras.length) return changed;
      return listFrom(paras, map, { kind, style });
    };
    const numbered = paras.filter((p) => !Array.isArray(p) && isNumbered(p));
    if (!numbered.length) return edit(nodes, make);
    const scope = scopeOf(numbered[0]);
    const behind = counted().filter((el) => isNumbered(el) && scopeOf(el) === scope && order(el, numbered[0]) > 0
      && !numbered.includes(el) && !fenceBetween(numbered[0], el));
    return legalEdit(numbered, [...nodes, ...behind].sort(order), scope, (copies, spacing, view, map) => {
      const off = CS.legal.remove(copies);
      return off.ok ? make(view, map) : off;
    });
  }

  for (const [id, kind] of [["list.bullets", "bullet"], ["list.numbers", "number"]]) {
    register(id, {
      level: "C",
      many: true,
      // one direction for every part of the selection: off when all of it is such a list already
      begin(ranges) {
        const { items, paras } = picked(ranges);
        return { off: items.length > 0 && !paras.length && items.every((item) => item.parentNode.nodeName === TAG[kind]) };
      },
      run(args, context) {
        const { items, paras } = picked(rangesOf(context));
        if (!items.length && !paras.length) return fail("no-block");
        if (!context.begun?.off) return toList(items, paras, kind);
        return edit(items.map(topOf), (view, map) => {
          CS.list.normalize(view);
          return CS.list.toParagraphs(items.map(map));
        });
      },
    });
  }

  register("list.type", {
    level: "C",
    many: true,
    run({ style } = {}, context) {
      const kind = CS.list.kindOfStyle(style);
      if (!kind) return fail("bad-argument");
      const { items, paras } = picked(rangesOf(context));
      if (!items.length && !paras.length) return fail("no-block");
      return toList(items, paras, kind, style);
    },
  });

  // A command on the list items of the selection; work(items as copies, items) runs the engine.
  const onItems = (context, work, target = (items) => items.map(topOf)) => {
    const { items } = picked(rangesOf(context));
    if (!items.length) return fail("not-in-list");
    return edit(target(items), (view, map) => {
      CS.list.normalize(view);
      return work(items.map(map), items);
    });
  };

  // An item that went a level up and comes back finds the kind of list it had there, such as the bullets
  // below a number of a pasted list: what it left, by the item, the last one last. Any other change of
  // the list makes new items, which know nothing of it.
  const left = new WeakMap();
  const pickedIn = () => picked(CS.sel.current().ranges.map(CS.sel.rangeOf)).items;
  // known: what is to be known of the items afterwards. The command keeps the selection, so they are
  // the items there.
  function leave(result, known) {
    const items = result.ok && result.steps ? pickedIn() : [];
    if (items.length === known.length) items.forEach((item, i) => { if (known[i].length) left.set(item, known[i]); });
    return result;
  }

  register("list.outdent", {
    level: "C",
    many: true,
    run(args, context) {
      const known = picked(rangesOf(context)).items.map((item) => {
        const list = item.parentNode;
        return depthOf(list) > 1 ? [...(left.get(item) ?? []), { kind: list.nodeName === "OL" ? "number" : "bullet", style: styleOf(list) }] : [];
      });
      return leave(onItems(context, (copies) => CS.list.outdent(copies)), known);
    },
  });
  register("list.indent", {
    level: "C",
    many: true,
    run(args, context) {
      const known = picked(rangesOf(context)).items.map((item) => left.get(item) ?? []);
      return leave(onItems(context, (copies) => CS.list.indent(copies, { typeOf: (copy) => known[copies.indexOf(copy)]?.at(-1) })),
        known.map((types) => types.slice(0, -1)));
    },
  });

  register("list.scheme", {
    level: "C",
    many: true,
    run({ scheme } = {}, context) {
      if (!CS.list.schemes().includes(scheme)) return fail("bad-argument");
      return onItems(context, (copies) => {
        const seen = new Set();
        for (const item of copies) {
          let top = item.parentNode;
          for (let n = top; n; n = n.parentNode) if (/^(UL|OL)$/.test(n.nodeName)) top = n;
          if (seen.has(top)) continue;
          const result = CS.list.scheme(top, scheme);
          if (!result.ok) return result;
          seen.add(result.selection[0]);
        }
        return { ok: true };
      });
    },
  });

  register("list.start", {
    level: "C",
    once: true,
    run({ start } = {}, context) {
      if (!Number.isInteger(start) || start < 0) return fail("bad-argument");
      return onItems(context, (copies) => CS.list.setStart(copies[0].parentNode, start));
    },
  });

  register("list.restart", {
    level: "C",
    once: true,
    run({ value = 1 } = {}, context) {
      if (!Number.isInteger(value) || value < 0) return fail("bad-argument");
      return onItems(context, (copies) => CS.list.restart(copies[0], value));
    },
  });

  // The list before this one that has its kind and level, in the same cell or quote (the engine's
  // rule, looked up in the whole message: the copy of an insert holds less).
  function previousList(list) {
    const scope = list.parentNode.closest(SCOPES), level = depthOf(list);
    let found = null;
    for (const other of scope.querySelectorAll("ul, ol")) {
      if (other === list) break;
      if (other.nodeName === list.nodeName && !other.contains(list) && depthOf(other) === level && !fenced(other)
        && other.parentNode.closest(SCOPES) === scope && itemsIn(other).length) found = other;
    }
    return found;
  }

  // Joined with the list before when nothing stands between them, else it numbers on from it.
  register("list.continue", {
    level: "C",
    once: true,
    run(args, context) {
      const { items } = picked(rangesOf(context));
      if (!items.length) return fail("not-in-list");
      const list = items[0].parentNode, previous = previousList(list);
      if (!previous) return fail("no-previous");
      const joined = beside(previous, "nextSibling") === list;
      if (!joined && list.nodeName !== "OL") return fail("not-numbered");
      const next = joined ? null : numbersOf(previous).at(-1) + 1;
      return edit(joined ? [topOf(items[0]), previous] : [topOf(items[0])], (view, map) => {
        CS.list.normalize(view);
        const copy = map(items[0]).parentNode;
        return joined ? CS.list.continuePrevious(copy) : CS.list.setStart(copy, next);
      });
    },
  });

  // ---- legal numbering --------------------------------------------------------------

  const isHeading = (el) => /^H[1-6]$/.test(el.nodeName);
  const isNumbered = (el) => [...el.querySelectorAll("span[data-cs-num]")].some((span) => span.closest(PARAGRAPH) === el);
  const scopeOf = (el) => el.parentNode.closest(SCOPES) ?? document.body;
  // The paragraphs that counting looks at: the numbered ones and the headings, in document order.
  const counted = () => [...document.body.querySelectorAll(PARAGRAPH)]
    .filter((el) => !fenced(el) && !holdsFence(el) && !itemOf(el) && (isHeading(el) || isNumbered(el)));
  const fenceBetween = (a, b) => !!around([a, b]).cloneContents().querySelector(CS.island.FENCE);

  // The space above and below that a paragraph shows, in pt, to the half point: what is shown comes
  // from the screen's pixels.
  function spaceOf(el) {
    const style = getComputedStyle(el);
    const points = (value) => Math.min(400, Math.max(0, Math.round(parseFloat(value) * 1.5) / 2 || 0));
    return { before: points(style.marginTop), after: points(style.marginBottom) };
  }

  // Runs op(copies, spacing, view, map) of the engine on one stretch of own text. The paragraphs outside
  // the stretch that are counted with it stand in the copy while it counts, and go again.
  function legalEdit(chosen, nodes, scope, op) {
    const target = around(nodes);
    const inside = (el) => target.intersectsNode(el);
    const others = counted().filter((el) => scopeOf(el) === scope && !inside(el));
    const before = others.filter((el) => order(el, nodes[0]) < 0), behind = others.filter((el) => order(el, nodes[0]) > 0);
    return edit(nodes, (view, map) => {
      const spacing = new Map();
      const copies = chosen.map((p) => {
        const copy = Array.isArray(p) ? CS.para.wrapLine(p.map(map)) : map(p);
        spacing.set(copy, Array.isArray(p) ? { before: 0, after: 0 } : spaceOf(p));
        return copy;
      });
      const pre = before.map((el) => el.cloneNode(true)), post = behind.map((el) => el.cloneNode(true));
      view.prepend(...pre);
      view.append(...post);
      const result = op(copies, spacing, view, map);
      for (const node of [...pre, ...post]) node.remove();
      return result;
    });
  }

  // op runs on the chosen paragraphs; the numbers behind them are counted again. from: whether the
  // numbered paragraphs before them change too. A quote between two numbered paragraphs stays as it
  // is, and the stretch behind it is an insert of its own.
  function legal(chosen, op, { from = false, after = true } = {}) {
    const firsts = chosen.map((p) => (Array.isArray(p) ? p[0] : p));
    const scope = scopeOf(firsts[0]);
    if (firsts.some((el) => scopeOf(el) !== scope)) return fail("not-together");
    const same = counted().filter((el) => scopeOf(el) === scope && isNumbered(el));
    const start = firsts[0];
    const wanted = [...new Set([...chosen.flat(), ...same.filter((el) => (from || order(el, start) > 0)
      && (after || order(el, firsts[firsts.length - 1]) < 0))])].sort(order);
    const stretches = [[wanted[0]]];
    for (const node of wanted.slice(1)) {
      const last = stretches[stretches.length - 1];
      if (fenceBetween(last[last.length - 1], node)) stretches.push([node]);
      else last.push(node);
    }
    const holding = stretches.filter((s) => s.some((n) => firsts.includes(n)));
    if (holding.length > 1) return fail("fence");
    let steps = 0;
    for (const stretch of [...holding, ...stretches.filter((s) => s !== holding[0])]) {
      const own = stretch === holding[0];
      const result = legalEdit(own ? chosen : [], stretch, scope, own ? op : (copies, spacing, view) => CS.legal.renumber(view));
      if (!result.ok) return fail(result.error, steps);
      steps += result.steps;
    }
    return { ...done(steps), notice: stretches.length > 1 ? "fence" : null };
  }

  // The paragraphs of the selection that can have a number.
  function legalPicked(context) {
    const { paras } = picked(rangesOf(context));
    return paras.filter((p) => Array.isArray(p) || (p.matches(PARAGRAPH) && !p.querySelector("p,div,table,ul,ol,blockquote,pre")));
  }
  const numberedPicked = (context) => legalPicked(context).filter((p) => !Array.isArray(p) && isNumbered(p));

  register("legal.apply", {
    level: "C",
    many: true,
    run({ level, scheme } = {}, context) {
      const chosen = legalPicked(context);
      if (!chosen.length) return fail("no-block");
      return legal(chosen, (copies, spacing) => CS.legal.apply(copies, { level, scheme, spacing }), { from: scheme !== undefined });
    },
  });

  register("legal.level", {
    level: "C",
    many: true,
    run({ by } = {}, context) {
      if (by !== 1 && by !== -1) return fail("bad-argument");
      const chosen = numberedPicked(context);
      if (!chosen.length) return fail("not-legal");
      return legal(chosen, (copies, spacing) => CS.legal[by > 0 ? "demote" : "promote"](copies, { spacing }));
    },
  });

  register("legal.remove", {
    level: "C",
    many: true,
    run(args, context) {
      const chosen = numberedPicked(context);
      if (!chosen.length) return fail("not-legal");
      return legal(chosen, (copies) => CS.legal.remove(copies));
    },
  });

  // Counts again: with a selection the numbered paragraphs in it, else the whole message.
  register("legal.renumber", {
    level: "C",
    whole: true,
    run() {
      const { ranges } = CS.sel.current();
      if (ranges.length && ranges.some(([a, ao, b, bo]) => a !== b || ao !== bo)) {
        const chosen = numberedPicked({ cells: null, range: CS.sel.rangeOf(ranges[0]) });
        if (!chosen.length) return fail("not-legal");
        return legal(chosen, (copies, spacing, view) => CS.legal.renumber(view), { after: false });
      }
      const all = counted().filter(isNumbered);
      if (!all.length) return fail("not-legal");
      let steps = 0;
      // the last stretch first; each insert makes new nodes, so they are looked up again
      for (let i = ownRuns(document.body).length - 1; i >= 0; i--) {
        const run = ownRuns(document.body)[i];
        if (!run) continue;
        const nodes = counted().filter((el) => isNumbered(el) && run.some((n) => n === el || n.contains?.(el)));
        if (!nodes.length) continue;
        const result = legalEdit([], nodes, document.body, (copies, spacing, view) => CS.legal.renumber(view));
        if (!result.ok) return fail(result.error, steps);
        steps += result.steps;
      }
      return done(steps);
    },
  });

  // ---- what the panel shows -----------------------------------------------------------

  // {inList, kind, style, level, start, number, legal}: kind and style null when they differ
  // within the selection; legal {level, number} of the numbered paragraph at the selection.
  function state() {
    if (CS.commands.isPlainText() !== false) return null;
    const { ranges } = CS.sel.current();
    if (!ranges.length) return null;
    const { items, paras } = picked([CS.sel.rangeOf(ranges[0])]);
    const out = { inList: items.length > 0, kind: null, style: null, level: null, start: null, number: null, legal: null };
    if (items.length) {
      const list = items[0].parentNode;
      const one = (values) => (values.every((v) => v === values[0]) ? values[0] : null);
      if (!paras.length) {
        out.kind = one(items.map((item) => (item.parentNode.nodeName === "OL" ? "number" : "bullet")));
        out.style = one([...new Set(items.map((item) => item.parentNode))].map(styleOf));
      }
      out.level = depthOf(list);
      if (list.nodeName === "OL") {
        const numbers = numbersOf(list);
        out.start = numbers[0] ?? null;
        out.number = numbers[itemsIn(list).indexOf(items[0])] ?? null;
      }
    }
    const marked = paras.find((p) => !Array.isArray(p) && p.matches(PARAGRAPH) && isNumbered(p));
    if (marked) {
      const span = marked.querySelector("span[data-cs-num]");
      out.legal = {
        level: Number(/(?:^| )l([1-9])(?: |$)/.exec(span.getAttribute("data-cs-num"))?.[1] ?? 1),
        number: span.textContent.trim(),
      };
    }
    return out;
  }

  CS.lists = { state, itemOf, picked, edit, isNumbered };
  // The background page may put the scripts into an open window a second time: the commands are
  // registered again (commands.js begins with none), the listeners stay as they are.
  if (typeof document === "undefined" || CS.listsListening) return;
  CS.listsListening = true;

  // The mail program's own "bulleted list" and "numbered list", and its indent commands in list items
  // (toolbar, Format menu, Ctrl+] and Ctrl+[): the command of the add-on runs instead. The editor
  // would put a list straight into a list, or join an item with the one that holds it. In a quote or
  // a signature they run as they are.
  const OWN = {
    insertUnorderedList: "list.bullets", insertOrderedList: "list.numbers", formatIndent: "list.indent", formatOutdent: "list.outdent",
  };
  document.addEventListener("beforeinput", (event) => {
    if (!Object.hasOwn(OWN, event.inputType) || !event.cancelable || CS.commands.isPlainText() !== false) return;
    const id = OWN[event.inputType], selection = window.getSelection();
    if (!CS.commands.has(id) || !selection.rangeCount || fenced(selection.getRangeAt(0).startContainer)) return;
    if (/^format/.test(event.inputType)) {
      const ranges = Array.from({ length: selection.rangeCount }, (x, i) => selection.getRangeAt(i));
      if (!picked(ranges).items.length) return;
    }
    event.preventDefault();
    // the editor takes no command while it asks
    setTimeout(() => {
      CS.commands.say(CS.commands.run(id));
    }, 0);
  }, true);

  if (typeof browser !== "undefined" && browser.runtime?.onMessage) {
    browser.runtime.onMessage.addListener((message) => (message?.cs === "lists" ? Promise.resolve(CS.lists.state()) : undefined));
  }
})((globalThis.CS = globalThis.CS || {}));
