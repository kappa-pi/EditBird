/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.sourceWindow: the compose side of the HTML source window, after the contract in
// docs/source-window.md. Answers {cs: "source.read"} and {cs: "source.apply"} and registers the
// command source.window. The message changes only through CS.door, one undo step for each run that is
// replaced; a part the writer did not write only after he agreed, and there only what he changed.
// The mail program stops a script that runs for long, so the work before and after a change is done in
// slices with a pause between them.
// Needs engine/{css-text,output-rules,sanitize,island,source}.js and
// compose/{selection,replace,commands}.js.
(function (CS) {
  "use strict";
  if (CS.sourceWindow) return; // the scripts may come twice into a window that was open before

  const KEPT = 8;
  const SLICE_MS = 100; // of work between two pauses
  // One call of the editor cannot be cut into slices: the elements it may take out and put in, and the
  // places of one change.
  const DOOR_ELEMENTS = 40000, DOOR_PLACES = 50;
  const records = new Map(); // token id -> {scope, snapshot, held}, the last ones used at the end
  let next = 1;

  const run = (first, last) => (first ? CS.island.run(first, last) : []);
  const whole = () => ({ first: document.body.firstChild, last: document.body.lastChild });
  const no = (error, more) => ({ ok: false, error, ...more });

  const excerpt = (nodes) => nodes.map((n) => {
    if (n.nodeType !== 1) return n.nodeType === 3 ? n.data : "";
    if (n.localName === "style" || n.localName === "script") return "";
    const copy = n.cloneNode(true);
    for (const e of copy.querySelectorAll("style, script, title")) e.remove();
    return copy.textContent;
  }).join(" ").replace(/\s+/g, " ").trim().slice(0, 80);

  // Not a timer: those wait a second and longer in a window that is covered.
  const pause = () => new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(0);
  });
  async function inSlices(steps) {
    let since = performance.now(), step = steps.next();
    while (!step.done) {
      if (performance.now() - since > SLICE_MS) {
        await pause();
        since = performance.now();
      }
      step = steps.next();
    }
    return step.value;
  }

  const isToken = (token) => !!token && typeof token === "object" && Number.isSafeInteger(token.id);
  function tokenFor(scope, found) {
    const id = next;
    next += 1;
    records.set(id, { scope, snapshot: CS.source.snapshot(document.body, found), held: CS.source.hold(document.body, found) });
    if (records.size > KEPT) records.delete(records.keys().next().value);
    return { id };
  }
  function recordOf(token) {
    const record = records.get(token.id);
    if (!record) return null;
    records.delete(token.id);
    records.set(token.id, record);
    return record;
  }

  const isEmpty = (nodes) => !excerpt(nodes) && !nodes.some((n) => n.nodeType === 1
    && (n.matches("img, hr, table") || n.querySelector("img, hr, table")));

  // A fresh read of one run.
  function state(scope, found) {
    const made = CS.source.toText(run(found.first, found.last));
    if (made.text === null) return no("too-large", { problems: made.problems });
    const parts = CS.source.parts(document.body).map((p) => {
      const nodes = run(p.first, p.last);
      return {
        kind: p.kind, readOnly: p.readOnly, ...(p.holds ? { holds: true } : {}),
        blocks: nodes.filter((n) => n.nodeType === 1).length, excerpt: excerpt(nodes),
        edited: scope === "own" && !!found.first && nodes.includes(found.first), ...(isEmpty(nodes) ? { empty: true } : {}),
      };
    });
    const folded = new Set(made.folds.map((f) => f.value));
    return {
      ok: true, scope, text: made.text, folds: made.folds, parts, token: tokenFor(scope, found),
      addresses: [...CS.source.known(document.body)].filter((a) => !folded.has(a)),
    };
  }

  // Why the message cannot be read or changed, or null.
  function unfit() {
    if (CS.commands.isPlainText() === null || !document.body) return "not-ready";
    return CS.commands.isPlainText() ? "plain-text" : null;
  }

  // The node where the selection of the message starts, or null.
  function caret() {
    const { ranges } = CS.sel.current();
    return ranges.length ? CS.island.nodeAt(ranges[0][0], ranges[0][1], false) : null;
  }

  // Where in the text of the run the caret of the message is, or the start of its selection, so that
  // the window opens there; undefined when it is not in the run. What is read is counted, not the
  // signs that hold it: tags, comments and the content of style are passed over, an entity is one,
  // white space is not counted.
  function placeIn(text, nodes) {
    const { ranges } = CS.sel.current();
    if (!ranges.length || !nodes.length) return undefined;
    const at = CS.sel.rangeOf(ranges[0]), span = document.createRange();
    span.setStartBefore(nodes[0]);
    span.setEndAfter(nodes[nodes.length - 1]);
    if (span.comparePoint(at.startContainer, at.startOffset) !== 0) return undefined;
    span.setEnd(at.startContainer, at.startOffset);
    const before = span.cloneContents();
    for (const e of before.querySelectorAll("style, script, title")) e.remove();
    const count = before.textContent.replace(/[ \t\r\n\f]/g, "").length;
    let block = at.startContainer;
    while (block !== document.body && !CS.island.isBlock(block)) block = block.parentNode;
    span.setStart(at.startContainer, at.startOffset);
    span.setEnd(block, block.childNodes.length);
    const ahead = /^[^ \t\r\n\f]/.test(span.toString());
    const sign = /<!--[\s\S]*?-->|<(style|script|title)\b[\s\S]*?<\/\1\s*>|<(?:[^>"']|"[^"]*"|'[^']*')*>|&#?\w+;|[^ \t\r\n\f]/gi;
    let seen = 0, end = 0, found;
    while (seen < count && (found = sign.exec(text))) {
      if (found[0][0] === "<") continue;
      seen += 1;
      end = sign.lastIndex;
    }
    while (ahead && (found = sign.exec(text))) if (found[0][0] !== "<") return found.index;
    return end;
  }

  function read({ scope, token }) {
    if (scope !== "own" && scope !== "whole") return no("bad-argument");
    if (token !== undefined && !isToken(token)) return no("bad-argument");
    const record = token && recordOf(token);
    if (record && record.scope !== scope) return no("bad-argument");
    const why = unfit();
    if (why) return no(why);
    const answer = (found, part) => {
      const made = state(scope, found);
      if (!made.ok) return made;
      if (token !== undefined) return { ...made, part };
      const at = placeIn(made.text, run(found.first, found.last));
      return at === undefined ? made : { ...made, at };
    };
    if (scope === "whole") return answer(whole(), "same-part");
    // the part the token stood for, when that is certain
    const same = record && CS.source.heldRun(document.body, record.held);
    if (same) return answer(same, "same-part");
    if (!document.body.firstChild) return answer(whole(), "other");
    const found = CS.source.startRun(document.body, caret());
    return found ? answer(found, "other") : no("no-own");
  }

  // Whether nodes come out of the editor as they went in: it fills empty cells, does not take empty items,
  // drops an empty span at the top of a run and mends what HTML cannot say, such as a paragraph in a
  // paragraph. inside: the nodes stand in an element that is replaced as a whole.
  function survives(nodes, inside = false) {
    const holder = document.createElement("div");
    holder.append(...nodes.map((n) => n.cloneNode(true)));
    const html = holder.innerHTML;
    if (CS.door.fillCells(holder) || CS.door.normalise(holder) || (!inside && nodes.some((n) => n.nodeName === "SPAN" && !n.firstChild))) return false;
    if ([...holder.querySelectorAll("li, dd, dt")].some((e) => !e.textContent.trim() && !e.querySelector("img, br, hr, table"))) return false;
    return new DOMParser().parseFromString(`<!DOCTYPE html><body>${html}`, "text/html").body.innerHTML === html;
  }

  // What the door will do for a change, from its first place to its last: {places} with the places as paths,
  // since a step may put copies in place of the nodes beside its run, or {error, ...}.
  function placesOf(change) {
    const root = document.body, places = [];
    let size = 0;
    const where = (entry, nodes) => ({ kind: entry.part || "own", excerpt: excerpt(nodes) });
    for (const entry of change) {
      if (entry.kind === "insert") {
        const at = entry.anchor ? CS.island.pathOf(entry.anchor, root) : [0];
        if (!at) return { error: "changed" };
        const from = at[0] + (entry.anchor && entry.where === "after" ? 1 : 0);
        size += CS.source.countOf(entry.nodes);
        places.push({ entry, parent: [], from, to: from, nodes: entry.nodes, where: where(entry, entry.nodes) });
        continue;
      }
      for (const { first, last, nodes } of entry.spots) {
        const path = CS.island.pathOf(first, root), end = CS.island.pathOf(last, root);
        if (!path || !end) return { error: "changed" };
        const old = CS.island.run(first, last), island = CS.island.expand(first, last);
        size += CS.source.countOf(CS.island.run(island.first, island.last)) + CS.source.countOf(nodes);
        places.push({ entry, parent: path.slice(0, -1), from: path.at(-1), to: end.at(-1) + 1, nodes, where: where(entry, old) });
      }
    }
    if (size > DOOR_ELEMENTS) return { error: "part-too-large", size, limit: DOOR_ELEMENTS };
    if (places.length > DOOR_PLACES) return { error: "too-many-places", size: places.length, limit: DOOR_PLACES };
    return { places };
  }

  // The same change with more around it, for a place that the editor does not take: behind a comment, or
  // in a parent where nothing but blanks is left. First the element before it, then the one behind it,
  // then the parent. null when there is no more, or when the editor would change what is taken in.
  function widened(place) {
    const { entry, parent: path, from, to, nodes, tries = 0 } = place;
    const parent = CS.island.resolve(path, document.body), all = [...parent.childNodes];
    const may = (list, inside) => (entry.kind === "fence" ? survives(list, inside) : !list.some((n) => CS.island.touchesFence(n, n)));
    const element = (i, by) => {
      while (all[i] && all[i].nodeType !== 1) i += by;
      return all[i] ? i : null;
    };
    if (tries < 2) {
      const start = tries ? from : element(from - 1, -1) ?? from, end = tries ? (element(to, 1) ?? to - 1) + 1 : to;
      const before = all.slice(start, from), after = all.slice(to, end);
      const more = { ...place, tries: tries + 1 };
      if (!before.length && !after.length) return widened(more);
      return may([...before, ...after]) ? { ...more, from: start, to: end, nodes: [...before, ...nodes, ...after] } : widened(more);
    }
    const before = all.slice(0, from), after = all.slice(to);
    if (!path.length || !may([...before, ...after], true) || CS.source.countOf([parent]) > DOOR_ELEMENTS) return null;
    const copy = parent.cloneNode(false);
    copy.append(...[...before, ...nodes, ...after].map((n) => document.importNode(n, true)));
    const at = path.at(-1);
    const outer = { ...place, parent: path.slice(0, -1), from: at, to: at + 1, nodes: [copy], tries: 0 };
    return CS.island.solid(parent.parentNode) ? outer : widened({ ...outer, tries: 2 });
  }

  // What stands before and behind a place in its parent, as text.
  function besides({ parent: path, from, to }) {
    const all = [...CS.island.resolve(path, document.body).childNodes];
    const text = (nodes) => {
      const holder = document.createElement("div");
      holder.append(...nodes.map((n) => n.cloneNode(true)));
      return holder.innerHTML;
    };
    return { path, before: text(all.slice(0, from)), after: text(all.slice(to)) };
  }

  // One call of the door. kept: what must stand beside the place afterwards. The door takes neighbours
  // in, and the editor fills some that are empty: that is taken back.
  function attempt({ entry, parent: path, from, to, nodes }, kept) {
    const root = document.body, parent = CS.island.resolve(path, root);
    const fresh = nodes.map((n) => document.importNode(n, true));
    if (from === to) return CS.door.insert(parent, from, fresh);
    const first = parent.childNodes[from], last = parent.childNodes[to - 1];
    const html = root.innerHTML;
    const rep = CS.door.replace([first, last], (view) => { view.replaceChildren(...fresh); }, { fence: entry.kind === "fence" });
    if (!rep.ok || rep.unchanged || !kept) return rep;
    const now = CS.island.resolve(kept.path, root)?.innerHTML ?? "";
    if (now.startsWith(kept.before) && now.endsWith(kept.after)) return rep;
    const { messageRestored } = CS.door.undo(() => root.innerHTML === html, 1, 1);
    return { ok: false, error: messageRestored ? "not-applied" : "not-restored", diff: "beside" };
  }

  // Each place is one undo step: {steps, error, where}. From the last place to the first, so that the
  // paths of those still to come stay right. One that fails takes the ones before it back.
  function put(places) {
    const root = document.body;
    const before = root.innerHTML;
    let steps = 0;
    const giveUp = (error, where) => {
      if (error !== "not-restored" && steps) {
        if (!CS.door.undo(() => root.innerHTML === before, steps, steps).messageRestored) return { steps, error: "not-restored" };
        steps = 0;
      }
      return { steps, error, where };
    };
    try {
      for (const first of [...places].reverse()) {
        const kept = first.entry.kind === "fence" ? besides(first) : null;
        let place = first, rep = null;
        while (place) {
          rep = attempt(place, kept);
          place = ["not-applied", "hidden-style"].includes(rep.error) && place.from !== place.to ? widened(place) : null;
        }
        if (!rep.ok) {
          console.warn("source.apply: the editor did not take a change", first.entry.kind, rep.error, rep.diff);
          return giveUp({ fence: "refused", exception: "command-failed" }[rep.error] || rep.error, first.where);
        }
        if (!rep.unchanged) steps += 1;
      }
    } catch (e) {
      console.error(e);
      return giveUp("command-failed");
    }
    return { steps, error: null };
  }

  // The run of a token when the message is as it was read: the same text in the same place, and the
  // same part.
  function runOf(record) {
    const found = CS.source.target(document.body, record.snapshot);
    const held = CS.source.heldRun(document.body, record.held);
    return found && held && found.first === held.first && found.last === held.last ? found : null;
  }

  async function apply({ scope, token, text, folds, agreed }) {
    if (typeof text !== "string" || !Array.isArray(folds) || (scope !== "own" && scope !== "whole") || !isToken(token)) return no("bad-argument");
    const why = unfit();
    if (why) return no(why);
    const record = recordOf(token);
    if (!record) return no("changed", { steps: 0 });
    if (record.scope !== scope) return no("bad-argument");
    const body = document.body;
    const run = runOf(record);
    if (!run) return no("changed", { steps: 0 });
    await pause();
    const door = { solid: CS.island.solid, survives: (nodes) => survives(nodes), limit: DOOR_ELEMENTS };
    const made = await inSlices(CS.source.prepareSteps(text, folds, { window, root: body, run, known: CS.source.known(body), door }));
    if (made.problems.some((p) => p.line === 0 && /^the (text|message) is too large/.test(p.message))) {
      return no("too-large", { steps: 0, problems: made.problems });
    }
    if (made.problems.length) return no("problems", { steps: 0, problems: made.problems });
    if (made.removed.length && !agreed?.removed) return no("removed", { steps: 0, removed: made.removed });
    const fence = (made.change || []).filter((e) => e.kind === "fence").map((e) => e.part);
    if (fence.length && !agreed?.fence) return no("fence", { steps: 0, fence });

    // The writer may have typed in the pauses. From here to the end of the change there is none.
    await pause();
    const now = unfit() ? null : runOf(record);
    if (!now || now.first !== run.first || now.last !== run.last) return no("changed", { steps: 0 });
    if (!made.change) return { ...state(scope, now), steps: 0 };
    const plan = placesOf(made.change);
    if (plan.error) return no(plan.error, { steps: 0, where: plan.where, size: plan.size, limit: plan.limit });
    const total = body.childNodes.length, { start, count } = record.snapshot;
    const { steps, error, where } = put(plan.places);
    if (error) return no(error, { steps, where });

    const left = count + body.childNodes.length - total;
    const held = scope === "own" && left > 0
      ? CS.source.hold(body, { first: body.childNodes[start], last: body.childNodes[start + left - 1] }) : null;
    await pause();
    let fresh = null;
    if (!body.firstChild || scope === "whole") fresh = whole();
    else if (held) fresh = CS.source.heldRun(body, held);
    const answer = fresh && state(scope, fresh);
    // a part that cannot be read any more is answered like one that is gone
    return answer?.ok ? { ...answer, steps } : { ok: true, steps, scope, text: "", folds: [], parts: [], token: null, addresses: [] };
  }

  // One after the other: a call waits until the one before it has ended.
  let last = Promise.resolve();
  function answered(call, message) {
    last = last.then(() => call(message)).catch((e) => {
      console.error(e);
      return no("command-failed");
    });
    return last;
  }
  const handle = (message) => {
    if (message?.cs === "source.read") return answered(read, message);
    if (message?.cs === "source.apply") return answered(apply, message);
    return undefined;
  };

  // The window of the message is opened by the background page.
  CS.commands.register("source.window", {
    whole: true,
    run: () => {
      browser.runtime.sendMessage({ cs: "source.open" }).catch((e) => console.error(e));
      return { ok: true, steps: 0, notice: null, error: null };
    },
  });

  CS.sourceWindow = { handle };

  if (typeof browser === "undefined" || !browser.runtime?.onMessage) return;
  browser.runtime.onMessage.addListener((message, sender) => {
    if (message?.cs !== "source.read" && message?.cs !== "source.apply") return undefined;
    // only the source window of this compose window reads and changes
    return CS.fromOwnWindow(sender, "ui/source/source.html").then((own) => (own ? handle(message) : no("gone")));
  });
})((globalThis.CS = globalThis.CS || {}));
