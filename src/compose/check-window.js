/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The compose side of the window "Check for Outlook": answers {cs: "checkWin.read" |
// "checkWin.show" | "checkWin.picture" | "checkWin.fix" | "checkWin.fixAll"} as docs/check-window.md says. Fixes are
// tried on a copy of the message; what they changed is put into the message through CS.door, one undo
// step for each run of the writer's text. Quoted, forwarded and signature text is never replaced.
// Needs engine/{css-text,island,table-model,table,list,picture,check,check-report}.js and
// compose/{selection,replace,commands,picture,picture-window}.js.
(function (CS) {
  "use strict";
  if (CS.checkWin) return;

  // Characters of the message without its pictures, above which it is not checked.
  const MOST = Object.freeze({ bytes: 3000000 });
  const STALE = "checkReportFixStale";
  const DOOR_ERRORS = { "not-applied": "not-applied", "not-restored": "not-restored", "hidden-style": "hidden-style" };

  // ---- the command of the list: opens the window ----
  CS.commands.register("check.window", {
    whole: true,
    run() {
      CS.commands.send({ cs: "checkWin.open" }).catch((e) => console.error(e));
      return CS.commands.tools.done(0);
    },
  });

  // ---- what stands where ----
  const refuse = (error, more = {}) => ({ ok: false, error, ...more });
  const refused = (key) => refuse("refused", { key: key ?? STALE });
  const elementAt = (root, path) => path.reduce((node, index) => node?.childNodes[index], root);

  // What is compared to tell whether the message is the one of the last report. The editor's own
  // attributes come and go with the selection.
  const textOf = () => document.body.innerHTML.replace(/ _moz[-\w]*="[^"]*"/g, "");

  // The element a fix changes: that of the finding, or one above it.
  function fixElement(item, element) {
    let node = element;
    for (let up = item.path.length - item.fix.path.length; up > 0; up -= 1) node = node?.parentNode;
    return node;
  }

  const holdsFence = (node) => node.nodeType === 1 && (node.matches(CS.island.FENCE) || !!node.querySelector(CS.island.FENCE));
  // The fenced parts of root and all that hold one, read once for the many findings of a message.
  function holders(root) {
    const out = new Set();
    for (const part of root.querySelectorAll(CS.island.FENCE)) {
      for (let n = part; n && n !== root && !out.has(n); n = n.parentNode) out.add(n);
    }
    return out;
  }

  // Where a replacement of this element can be made: the run of siblings between the fenced parts
  // around it, as { container, block }. null for one that cannot be replaced: the message body
  // itself, fenced text, and what holds fenced text.
  function segmentOf(root, element, fenced) {
    if (!element || element === root || !root.contains(element) || CS.island.fenceOf(element) || fenced.has(element)) return null;
    let top = element;
    while (top.parentNode !== root && !fenced.has(top.parentNode)) top = top.parentNode;
    let block = 0;
    for (let n = top.previousSibling; n; n = n.previousSibling) if (holdsFence(n)) block += 1;
    return { container: top.parentNode, block };
  }

  // What a fix does, without the place.
  const deed = (item) => JSON.stringify([item.fix.call, item.fix.args, item.fix.needs, item.path.length - item.fix.path.length]);

  // The item of this report that is the given one on the given element, or nothing.
  function sameItem(items, root, element, wanted) {
    const path = element && CS.island.pathOf(element, root);
    if (!path) return undefined;
    const key = path.join(".");
    return items.find((o) => !o.fenced && o.fix && o.id === wanted.id && o.path.join(".") === key && deed(o) === deed(wanted));
  }

  // The size in pt of the text round a table as it is shown, or null.
  function sizeOf(table) {
    const px = table?.parentElement ? parseFloat(getComputedStyle(table.parentElement).fontSize) : NaN;
    return Number.isFinite(px) ? Math.round(px * 75) / 100 : null;
  }

  // ---- the report ----
  // last: { token, html, items, elements }: what the window was told.
  let last = null, serial = 0;

  function report() {
    const { body } = document;
    if (CS.out.messageBytes(body.innerHTML) > MOST.bytes) return refuse("too-large");
    const built = CS.checkReport.build(body, { sizeOf });
    const elements = built.items.map((item) => elementAt(body, item.path));
    // A fix that would have to replace the message as a whole, or fenced text, is not offered: noFix says why.
    const fenced = holders(body);
    built.items.forEach((item, i) => {
      if (!item.fix) return;
      const element = fixElement(item, elements[i]);
      if (item.fix.needs === "quote" || segmentOf(body, element, fenced)) return;
      item.fix = null;
      item.noFix = element === body ? "body" : "fenced";
    });
    // Not to be guessed by a page that did not get it.
    const [mark] = crypto.getRandomValues(new Uint32Array(1));
    serial += 1;
    last = { token: `t${serial}-${mark.toString(36)}`, html: textOf(), items: built.items, elements };
    return { ok: true, token: last.token, items: built.items, counts: built.counts };
  }

  // ---- show ----
  async function show({ token, index }) {
    if (!last || token !== last.token) return refuse("changed", { possible: false });
    const element = Number.isInteger(index) ? last.elements[index] : undefined;
    if (element === undefined) return refuse("failed");
    const { body } = document;
    if (element !== body && !body.contains(element)) return refuse("changed", { possible: false });
    await browser.runtime.sendMessage({ cs: "checkWin.focus" }).catch((e) => console.error(e));
    window.focus();
    body.focus();
    if (element === body) {
      // A finding about the whole message: the caret goes to its start, nothing is selected.
      CS.sel.set([[body, 0, body, 0]], false);
      scrollTo(0, 0);
    } else {
      const parent = element.parentNode, at = Array.prototype.indexOf.call(parent.childNodes, element);
      CS.sel.set([[parent, at, parent, at + 1]], false);
      element.scrollIntoView({ block: "center", inline: "nearest" });
    }
    return { ok: true };
  }

  // ---- measuring, for the fixes that need it ----
  // The width of every column in px, from the cells that are drawn.
  function columnWidths(table) {
    const model = CS.tableModel.read(table);
    const widths = new Array(model.colCount).fill(0);
    const boxes = model.cells.filter((c) => c.el).map((c) => ({ ...c, px: c.el.getBoundingClientRect().width }))
      .filter((c) => c.px > 0).sort((a, b) => a.colspan - b.colspan);
    for (const { col, colspan, px } of boxes) {
      const open = [];
      let known = 0;
      for (let c = col; c < col + colspan; c += 1) {
        if (widths[c]) known += widths[c];
        else open.push(c);
      }
      for (const c of open) widths[c] = Math.max(1, (px - known) / open.length);
    }
    const share = Math.max(1, (table.getBoundingClientRect().width || 0) / (model.colCount || 1));
    return widths.map((w) => Math.round((w || share) * 100) / 100);
  }

  // element: the element of the fix as it is drawn in the message. Nothing when it cannot be told.
  function measure(needs, element) {
    if (!needs || !element) return undefined;
    try {
      if (needs === "columns") return columnWidths(element);
      // a picture that has no size gets the one it is shown at, as the send check writes it; one that did
      // not load gets none
      const { naturalWidth: width, naturalHeight: height } = element;
      if (!(width > 0 && height > 0)) return undefined;
      return CS.pictureCommands?.fittedSize(element) ?? { width, height };
    } catch (e) {
      console.error(e);
      return undefined;
    }
  }

  // What the window needs to draw the border of a picture into it: { data, shown, border }. A picture that
  // moves is left alone: the canvas would hold only its first image.
  async function picture({ token, index }) {
    if (!last || token !== last.token) return refuse("changed", { possible: false });
    const img = Number.isInteger(index) && last.items[index]?.fix?.needs === "drawn" ? last.elements[index] : null;
    if (!img) return refused(STALE);
    const src = img.getAttribute("src") ?? "";
    const data = /^data:/i.test(src) ? src : await CS.pictureWindow.bytesOf(img);
    if (!document.body.contains(img)) return refuse("changed", { possible: false });
    const shown = CS.pictureCommands.shownSize(img), { border } = CS.picture.read(img);
    if (!border || !(img.naturalWidth > 0 && shown.width > 0 && shown.height > 0)
      || !/^data:image\/(png|jpe?g|bmp|webp)[;,]/i.test(data ?? "")) return refused("checkReportFixRefused");
    return { ok: true, data, shown, border };
  }

  // ---- fix ----
  // A copy of the body, and which node of it stands for which.
  function copyOf(body) {
    const copy = body.cloneNode(true), there = new Map(), back = new Map();
    const pair = (a, b) => {
      there.set(a, b);
      back.set(b, a);
      for (let x = a.firstChild, y = b.firstChild; x; x = x.nextSibling, y = y.nextSibling) pair(x, y);
    };
    pair(body, copy);
    return { copy, there, back };
  }

  // Makes the children of `node` read as `wanted`, keeping the nodes that can be kept, so that
  // the selection stays where it was.
  function follow(node, wanted) {
    const have = [...node.childNodes];
    let start = 0, end = 0;
    if (have.length !== wanted.length) {
      while (start < have.length && start < wanted.length && have[start].isEqualNode(wanted[start])) start += 1;
      while (end < have.length - start && end < wanted.length - start
        && have[have.length - 1 - end].isEqualNode(wanted[wanted.length - 1 - end])) end += 1;
      const next = have[have.length - end] ?? null;
      for (const old of have.slice(start, have.length - end)) old.remove();
      for (const made of wanted.slice(start, wanted.length - end)) node.insertBefore(made.cloneNode(true), next);
      return;
    }
    have.forEach((child, i) => followNode(child, wanted[i]));
  }
  function followNode(node, wanted) {
    if (node.isEqualNode(wanted)) return;
    if (node.nodeType === 3 && wanted.nodeType === 3) {
      node.data = wanted.data;
    } else if (node.nodeType === 1 && wanted.nodeType === 1 && node.nodeName === wanted.nodeName) {
      for (const { name } of [...node.attributes]) if (!wanted.hasAttribute(name)) node.removeAttribute(name);
      for (const { name, value } of wanted.attributes) if (node.getAttribute(name) !== value) node.setAttribute(name, value);
      follow(node, [...wanted.childNodes]);
    } else node.replaceWith(wanted.cloneNode(true));
  }

  // The children of a container between its fenced parts, in order: one list for each block of segmentOf.
  function runsOf(container) {
    const runs = [[]];
    for (const node of container.childNodes) {
      if (holdsFence(node)) runs.push([]);
      else runs.at(-1).push(node);
    }
    return runs;
  }

  // Puts what the siblings `b` of the copy read into the siblings `a` of the message, as one
  // replacement of those that differ. Answers null, or the error.
  function put(a, b) {
    let start = 0, end = 0;
    while (start < a.length && start < b.length && a[start].isEqualNode(b[start])) start += 1;
    while (end < a.length - start && end < b.length - start && a[a.length - 1 - end].isEqualNode(b[b.length - 1 - end])) end += 1;
    if (start + end >= a.length && start + end >= b.length) return "refused";
    // Nodes that are only added or only taken away: one neighbour is taken along.
    if (a.length - start - end === 0 || b.length - start - end === 0) {
      if (start > 0) start -= 1;
      else end -= 1;
    }
    const run = a.slice(start, a.length - end);
    if (!run.length || end < 0) return "refused";
    const wanted = b.slice(start, b.length - end);
    const done = CS.door.replace([run[0], run[run.length - 1]], (view) => { follow(view, wanted); });
    if (!done.ok) return DOOR_ERRORS[done.error] ?? (done.error === "fence" ? "refused" : "failed");
    return done.unchanged ? "refused" : null;
  }

  // The fix that writes into quoted text: every quote that loses something, from the first to the last in
  // one replacement, one undo step. Only the window's own question comes before it, so "Fix all" never makes it.
  function fixQuote() {
    const parts = CS.out.quotesIn(document.body).filter((part) => CS.out.quoteStyles(part)?.size);
    if (!parts.length) return refused(STALE);
    const [first, last] = [parts[0], parts.at(-1)];
    let holder = first.parentNode;
    while (!holder.contains(last)) holder = holder.parentNode;
    const topOf = (node) => { while (node.parentNode !== holder) node = node.parentNode; return node; };
    const done = CS.door.replace([topOf(first), topOf(last)], (view) => { CS.out.writeQuoteStyles(view); }, { fence: true });
    if (!done.ok) return refuse(DOOR_ERRORS[done.error] ?? "failed");
    if (done.unchanged) return refused("checkReportFixRefused");
    const next = report();
    return { ...(next.ok ? next : { ok: true }), steps: 1, fixed: 1, left: 0 };
  }

  // all: "Fix all"; without an index of every fix that needs no measuring, else of the kind of
  // that item.
  // drawn: for the fix that needs it, the picture as the window has drawn it.
  function fix({ token, index, force, drawn }, all) {
    const { body } = document;
    if (!last || token !== last.token) return refuse("changed", { possible: false });
    if (CS.out.messageBytes(body.innerHTML) > MOST.bytes) return refuse("too-large");
    const given = index !== undefined && index !== null;
    const chosen = given && Number.isInteger(index) ? last.items[index] : undefined;
    if ((given && !chosen?.fix) || (!given && !all)) return refused(STALE);
    const isAsked = (item) => !!item.fix && !item.fenced && (chosen ? item.id === chosen.id : item.fix.needs === null);
    if (!last.items.some(isAsked)) return refused(STALE);
    const single = all ? null : last.elements[index];

    if (textOf() !== last.html && force !== true) {
      // "possible": asked again for the message as it is now, this would be done.
      const now = CS.checkReport.build(body, { sizeOf }).items;
      if (!all) return refuse("changed", { possible: !!sameItem(now, body, single, chosen) });
      // "unseen": how many of the findings it would fix are not in the list of the window.
      const nameOf = (item, path) => `${path.join(".")} ${item.id} ${deed(item)}`;
      const known = new Set(last.items.map((item, i) => isAsked(item) && body.contains(last.elements[i])
        && nameOf(item, CS.island.pathOf(last.elements[i], body))));
      const fenced = holders(body);
      const found = now.filter((item) => isAsked(item) && segmentOf(body, elementAt(body, item.fix.path), fenced));
      return refuse("changed", { possible: found.length > 0, unseen: found.filter((item) => !known.has(nameOf(item, item.path))).length });
    }

    if (chosen?.fix.needs === "quote") {
      const now = all ? null : sameItem(CS.checkReport.build(body, { sizeOf }).items, body, single, chosen);
      return now ? fixQuote() : refused(STALE);
    }

    const { copy, there, back } = copyOf(body);
    const held = holders(copy), tried = new Set(), shown = { sizeOf: (table) => sizeOf(back.get(table)) };
    // What was done in each run of the writer's text between fenced parts: { container, block, fixed, left }.
    const places = [];
    const placeOf = ({ container, block }) => {
      let place = places.find((p) => p.container === container && p.block === block);
      if (!place) places.push(place = { container, block, fixed: 0, left: 0 });
      return place;
    };
    let refusal = null;
    for (let turn = 0; turn <= last.items.length + 1; turn += 1) {
      const { items } = CS.checkReport.build(copy, shown);
      const todo = all ? items.filter(isAsked) : [sameItem(items, copy, there.get(single), chosen)].filter(Boolean);
      // Findings can share one fix: it is run once.
      const open = new Map();
      for (const one of todo) {
        const key = JSON.stringify(one.fix);
        if (tried.has(key) || open.has(key)) continue;
        const segment = segmentOf(copy, elementAt(copy, one.fix.path), held);
        if (segment) open.set(key, { fix: one.fix, place: placeOf(segment) });
      }
      const keys = [...open.keys()];
      const answers = CS.checkReport.applyFixes(copy, keys.map((key) => open.get(key).fix),
        (needs, element) => (needs === "drawn" ? (all ? undefined : drawn) : measure(needs, back.get(element))), shown);
      let progress = 0;
      answers.forEach((done, i) => {
        // "not-offered", "later": another fix of this turn came first; the next turn sees it anew.
        if (!done.ok && (done.reason === "not-offered" || done.reason === "later")) return;
        const { place } = open.get(keys[i]);
        if (done.ok) place.fixed += 1;
        else {
          place.left += 1;
          refusal = done.key;
        }
        progress += 1;
        tried.add(keys[i]);
      });
      if (!all || !progress) break;
    }

    // One replacement, so one undo step, for each run that has a fix; the last run first.
    const runs = new Map();
    const runOf = (container, block) => {
      if (!runs.has(container)) runs.set(container, runsOf(container));
      return runs.get(container)[block];
    };
    const jobs = places.filter((place) => place.fixed)
      .map((place) => ({ place, live: runOf(back.get(place.container), place.block), made: runOf(place.container, place.block) }));
    let steps = 0, fixed = 0, left = places.reduce((sum, place) => sum + place.left, 0), failed = null;
    for (const { place, live, made } of jobs.reverse()) {
      const error = put(live, made);
      if (error === "not-restored") return refuse(error);
      if (error) {
        failed = error;
        left += place.fixed;
      } else {
        steps += 1;
        fixed += place.fixed;
      }
    }
    if (!steps) return failed && failed !== "refused" ? refuse(failed) : refused(failed ? "checkReportFixRefused" : refusal);
    const next = report();
    return { ...(next.ok ? next : { ok: true }), steps, fixed, left };
  }

  // ---- messages ----
  const HANDLERS = {
    "checkWin.read": () => report(),
    "checkWin.show": (message) => show(message),
    "checkWin.picture": (message) => picture(message),
    "checkWin.fix": (message) => fix(message, false),
    "checkWin.fixAll": (message) => fix(message, true),
  };

  async function answer(message) {
    try {
      const plain = CS.commands.isPlainText();
      if (plain === null) return refuse("not-ready");
      if (plain) return refuse("plain-text");
      return await HANDLERS[message.cs](message);
    } catch (e) {
      console.error(e);
      return refuse("failed");
    }
  }

  if (typeof browser !== "undefined" && browser.runtime?.onMessage) {
    browser.runtime.onMessage.addListener((message, sender) => {
      if (!Object.hasOwn(HANDLERS, message?.cs ?? "")) return undefined;
      // only the check window of this compose window reads and changes
      return CS.fromOwnWindow(sender, "ui/check/check.html")
        .then((own) => (own ? answer(message) : { ok: false, error: "gone" }));
    });
  }

  CS.checkWin = { answer };
})((globalThis.CS = globalThis.CS || {}));
