/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The format painter in the message: the commands painter.{pick,apply,click,dblclick,stop}, painting
// what is selected with the mouse while the painter is on, and Escape.
//   painter.pick      takes the formatting at the start of the selection ("Copy formatting")
//   painter.apply     puts it on the selection, one undo step ("Paste formatting")
//   painter.click     the button: on once (the next selection gets the formatting), or off; also off
//                     with typing and when the popup closes
//   painter.dblclick  the button: on until Escape or the button
// The formatting taken is sent to the background page, which hands it to the other compose windows.
// Needs engine/{css-text,island,para,style,painter}.js, compose/{selection,replace,commands,state}.js.
(function (CS) {
  "use strict";
  if (CS.paint) return; // loaded a second time: one set of listeners serves

  const LARGE = 300000; // characters of HTML from which painting takes a while
  let armed = { mode: "idle", format: null }; // the state of CS.painter.machine
  let pressed = false; // the left button went down in the message
  let picked = null; // the last formatting taken, here or in another compose window

  const fail = (error) => ({ ok: false, steps: 0, notice: null, error });
  const done = (notice = null, steps = 0) => ({ ok: true, steps, notice, error: null });
  const send = (message) => CS.commands.send(message).catch(() => null);

  // ---- what the message declares ---------------------------------------------------
  // Nothing here asks what the window shows: its colours and its font are the writer's own, and a
  // value of theirs in the message would be wrong for everybody else.

  // What the message's own style sheets (a <style> of a quoted or pasted message) declare for an
  // element, as a style text. Rules inside @media and the like are left out: they depend on the reader.
  function ruleReader() {
    const found = [];
    for (const sheet of document.styleSheets) {
      if (sheet.ownerNode?.localName !== "style" || (sheet.media.length && !/^(all|screen)$/i.test(sheet.media.mediaText))) continue;
      let list = [];
      try {
        list = [...sheet.cssRules];
      } catch {
        // a sheet that cannot be read says nothing
      }
      const all = list.flatMap((rule) => (typeof CSSScopeRule === "function" && rule instanceof CSSScopeRule
        ? [...rule.cssRules].map((inner) => [inner, scopeOf(rule, sheet.ownerNode)]) : [[rule, null]]));
      for (const [rule, inScope] of all) {
        if (rule.selectorText === undefined) continue;
        const names = [...rule.style], text = (level) => names.filter((name) => rule.style.getPropertyPriority(name) === level)
          .map((name) => `${name}: ${rule.style.getPropertyValue(name)}`).join("; ");
        found.push({ inScope, selectors: CS.cssText.splitValue(rule.selectorText, ","), normal: text(""), important: text("important"), at: found.length });
      }
    }
    const seen = new Map();
    return (el) => {
      if (!found.length) return "";
      if (!seen.has(el)) seen.set(el, declarationsFor(el, found));
      return seen.get(el);
    };
  }
  // How much a selector weighs: ids, then classes, attributes and states, then names.
  // The mail program puts the sheet of a quoted message into an @scope: it holds in the element round
  // the <style>, or from one selector down to another.
  function scopeOf({ start, end }, style) {
    return (el) => {
      try {
        const root = start ? el.closest(start) : style.parentElement;
        return !!root?.contains(el) && !(end && root.contains(el.closest(end)));
      } catch {
        return false;
      }
    };
  }
  function weight(selector) {
    const bare = selector.replace(/:where\([^)]*\)/gi, "").replace(/:(not|is|has)\(/gi, "(");
    const count = (pattern) => (bare.match(pattern) || []).length;
    return count(/#[\w-]+/g) * 1e6 + count(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g) * 1e3 + count(/(?:^|[\s>+~(])[a-z][\w-]*/gi);
  }
  function declarationsFor(el, found) {
    const hits = [];
    for (const rule of found) {
      if (rule.inScope && !rule.inScope(el)) continue;
      const matching = rule.selectors.filter((selector) => {
        try {
          return el.matches(selector);
        } catch {
          return false;
        }
      });
      if (matching.length) hits.push({ ...rule, weight: Math.max(...matching.map(weight)) });
    }
    hits.sort((x, y) => x.weight - y.weight || x.at - y.at);
    return [...hits.map((rule) => rule.normal), ...hits.map((rule) => rule.important)].filter(Boolean).join("; ");
  }

  // The space that every mail program gives a block which declares none, in pt of a 12 pt text.
  const SPACE = { P: 12, PRE: 12, UL: 12, OL: 12, DL: 12, BLOCKQUOTE: 12, H1: 16.08, H2: 14.94, H3: 14.04, H4: 15.96, H5: 16.63, H6: 18.71 };
  const spaceOf = (el) => (el.parentElement?.closest("li") ? 0 : SPACE[el.nodeName] ?? 0);

  // ---- taking the formatting ---------------------------------------------------------

  // The formatting at the start of the selection, or null.
  function pickHere() {
    const { ranges } = CS.sel.current();
    if (!ranges.length) return null;
    const range = CS.sel.rangeOf(ranges[0]);
    let node = range.startContainer, offset = range.startOffset;
    // a selection that starts at the end of a text starts with the next one
    if (!range.collapsed && node.nodeType === 3 && offset === node.data.length) {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      walker.currentNode = node;
      const next = walker.nextNode();
      if (next) [node, offset] = [next, 0];
    }
    const source = { startNode: range.startContainer, startOffset: range.startOffset, endNode: range.endContainer, endOffset: range.endOffset };
    const checked = CS.painter.validate(CS.painter.pick(node, offset, document.body, CS.painter.UNDECLARED, source, ruleReader()));
    return checked.ok ? checked.format : null;
  }

  function keep(format) {
    picked = format;
    send({ cs: "painted-format", format });
  }

  // The formatting of another window.
  function receive(format) {
    const checked = CS.painter.validate(format);
    if (checked.ok) picked = checked.format;
  }

  // ---- putting it on -------------------------------------------------------------------

  const contentsOf = (cell) => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    return range;
  };

  // The island the paint goes into: {target, content}, or null when it reaches a closed part.
  function islandOf(format, range, cells) {
    if (!cells) {
      const block = CS.commands.singleBlock(range);
      // a paragraph, item or cell that itself declares what is to go changes too, with its table or list
      const around = block && CS.painter.mustGo(block, format) ? CS.island.of(document, block) : null;
      if (around?.ok) return { target: around.target, content: false };
      // a part of one paragraph: the paragraph itself stays as it is
      if (block && !range.collapsed && range.toString() !== block.textContent) return { target: block, content: true };
    }
    let around = range;
    if (cells) {
      around = document.createRange();
      around.setStartBefore(cells[0]);
      around.setEndAfter(cells[cells.length - 1]);
    }
    const where = CS.island.of(document, around);
    return where.ok ? { target: where.target, content: false } : null;
  }

  const NOTICES = [["fence", "fence"], ["kept", "painter-kept"], ["style-set", "painter-style-set"], ["no-word", "painter-no-word"]];

  function paint(format, range, cells) {
    const ranges = cells ? cells.map(contentsOf) : [range].flat();
    const island = islandOf(format, cells ? ranges[0] : CS.commands.tools.hullOf(ranges), cells);
    if (!island) return fail("fence");
    const { target, content } = island;
    const first = Array.isArray(target) ? target[0] : target;
    const parent = content ? first : first.parentNode;
    const base = CS.painter.declaredAt(parent, document.body, ruleReader()), set = CS.style?.builtins() ?? null;
    let warnings = [], refused = false;
    const report = CS.door.replace(target, (view, map) => {
      warnings = [];
      // the place in the copy of a place in the message
      const place = (node, offset) => {
        if (content && node === first) return [view, offset];
        const copy = map(node);
        if (copy && view.contains(copy)) return [copy, offset];
        const before = node === parent ? offset - Array.prototype.indexOf.call(parent.childNodes, first) : offset;
        return [view, Math.max(0, Math.min(before, view.childNodes.length))];
      };
      const places = ranges.map((r) => [...place(r.startContainer, r.startOffset), ...place(r.endContainer, r.endOffset)]);
      const options = {
        base,
        set,
        margins: (block) => ({ topPt: spaceOf(block), bottomPt: spaceOf(block) }),
      };
      let changed = false;
      // parts of the text from the last to the first: the places of the others stay right
      for (const [startNode, startOffset, endNode, endOffset] of cells ? places : places.reverse()) {
        const result = CS.painter.apply(view, { startNode, startOffset, endNode, endOffset }, format, options);
        if (!result || !Array.isArray(result.warnings)) {
          refused = true;
          return false;
        }
        warnings.push(...result.warnings);
        changed ||= result.changed;
      }
      return changed ? undefined : false;
    }, { units: true, content });
    if (refused || warnings.includes("format") || warnings.includes("range")) return fail("not-applied");
    if (!report.ok) return fail(report.error);
    return done(NOTICES.find(([warning]) => warnings.includes(warning))?.[1] ?? null, report.unchanged ? 0 : 1);
  }

  // ---- the button and the mouse -----------------------------------------------------

  // One event for the machine; answers what there is to do.
  function act(event) {
    const answer = CS.painter.machine.next(armed, event);
    armed = answer.state;
    return answer.effects;
  }

  function button(type) {
    const idle = armed.mode === "idle";
    const format = idle ? pickHere() : null;
    const effects = act({ type, format });
    if (effects.some((effect) => effect.type === "notice")) return fail("no-selection");
    if (idle && armed.mode !== "idle") keep(armed.format);
    return done();
  }

  CS.commands.register("painter.pick", {
    whole: true,
    run() {
      const format = pickHere();
      if (!format) return fail("no-selection");
      keep(format);
      return done("painter-picked");
    },
  });
  CS.commands.register("painter.apply", {
    level: "C",
    many: true,
    run({ format } = {}, { range, cells }) {
      const checked = format ? CS.painter.validate(format) : null;
      const wanted = checked ? (checked.ok ? checked.format : null) : picked;
      return wanted ? paint(wanted, range, cells) : fail("no-format");
    },
  });
  CS.commands.register("painter.click", { whole: true, run: () => button("click") });
  CS.commands.register("painter.dblclick", { whole: true, run: () => button("dblclick") });
  CS.commands.register("painter.stop", {
    whole: true,
    run() {
      act({ type: "esc" });
      return done();
    },
  });

  // Runs `work`; for a large message the panel is told first and has the time to show it.
  async function during(work) {
    if (document.body.innerHTML.length <= LARGE) return work();
    await send({ cs: "working", on: true });
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    try {
      return work();
    } finally {
      send({ cs: "working", on: false });
    }
  }

  const isPicture = (selection) => {
    const { startContainer: a, startOffset: ao, endContainer: b, endOffset: bo } = selection.getRangeAt(0);
    return a === b && a.nodeType === 1 && bo - ao === 1 && a.childNodes[ao].nodeName === "IMG";
  };

  // A selection made with the mouse while the painter is on.
  async function selected() {
    const selection = getSelection();
    if (armed.mode === "idle" || !selection.rangeCount || isPicture(selection)) return;
    const before = armed;
    const paintNow = act({ type: "selected" }).find((effect) => effect.type === "apply");
    if (!paintNow) return;
    const result = await during(() => CS.commands.run("painter.apply", { format: paintNow.format }));
    // nothing was painted (a quote, no word at the click): the next selection still counts
    if (before.mode === "once" && armed.mode === "idle" && (!result.ok || result.notice === "painter-no-word")) armed = before;
    await send({ cs: "report", result });
  }

  // The click that goes back into the message closes the popup too: a selection that has begun counts.
  function popupClosed() {
    if (armed.mode === "once" && !pressed) act({ type: "popup-closed" });
  }

  const TYPES = /^(.|Enter|Backspace|Delete|Tab|Process)$/u;
  if (typeof document !== "undefined") {
    document.addEventListener("mousedown", (event) => { pressed = event.button === 0; }, true);
    document.addEventListener("mouseup", (event) => {
      if (event.button !== 0 || !pressed) return;
      pressed = false;
      // the selection is not final before the event has been handled
      if (armed.mode !== "idle") setTimeout(selected, 0);
    }, true);
    document.addEventListener("keydown", (event) => {
      // while an input method composes, every key is its own
      if (armed.mode === "idle" || event.isComposing) return;
      if (event.key === "Escape") {
        event.preventDefault();
        act({ type: "esc" });
      } else if (TYPES.test(event.key) && !event.ctrlKey && !event.altKey && !event.metaKey) act({ type: "typed" });
    }, true);
  }

  CS.paint = { during, receive, popupClosed, mode: () => armed.mode };
})((globalThis.CS = globalThis.CS || {}));
