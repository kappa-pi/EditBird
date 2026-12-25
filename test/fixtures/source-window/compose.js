/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// A stand-in for the compose side of the source window, after the contract in
// docs/source-window.md. It applies the engine's change to the body it was given.
// caret: gives the node the caret stands in, or null.

export function composeSide({ CS, window, body, caret = () => null }) {
  const log = [];
  const KEPT = 8;
  const records = new Map(); // token id -> {scope, snapshot, held}, the last ones used at the end
  let next = 1;

  const excerpt = (nodes) => nodes.map((n) => {
    if (n.nodeType !== 1) return n.nodeType === 3 ? n.data : "";
    const copy = n.cloneNode(true);
    for (const e of copy.querySelectorAll("style, script, title")) e.remove();
    return n.localName === "style" ? "" : copy.textContent;
  }).join(" ").replace(/\s+/g, " ").trim().slice(0, 80);
  const run = (first, last) => (first ? CS.island.run(first, last) : []);
  const isToken = (token) => !!token && typeof token === "object" && Number.isSafeInteger(token.id);
  const isEmpty = (nodes) => !excerpt(nodes) && !nodes.some((n) => n.nodeType === 1
    && (n.matches("img, hr, table") || n.querySelector("img, hr, table")));
  const all = () => ({ first: body.firstChild, last: body.lastChild });

  function tokenFor(scope, found) {
    const id = next;
    next += 1;
    records.set(id, { scope, snapshot: CS.source.snapshot(body, found), held: CS.source.hold(body, found) });
    if (records.size > KEPT) records.delete(records.keys().next().value);
    return { id };
  }
  function recordOf(token) {
    const record = records.get(token?.id);
    if (!record) return null;
    records.delete(token.id);
    records.set(token.id, record);
    return record;
  }

  function state(scope, found) {
    const made = CS.source.toText(run(found.first, found.last));
    if (made.text === null) return { ok: false, error: "too-large", problems: made.problems };
    const parts = CS.source.parts(body).map((p) => {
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
      addresses: [...CS.source.known(body)].filter((a) => !folded.has(a)),
    };
  }

  function read({ scope, token }) {
    if ((scope !== "own" && scope !== "whole") || (token !== undefined && !isToken(token))) return { ok: false, error: "bad-argument" };
    const record = recordOf(token);
    if (record && record.scope !== scope) return { ok: false, error: "bad-argument" };
    const part = (which) => (token === undefined ? {} : { part: which });
    if (scope === "whole") return { ...state(scope, all()), ...part("same-part") };
    // the part the token stood for, when that is certain
    const same = record && CS.source.heldRun(body, record.held);
    if (same) return { ...state(scope, same), ...part("same-part") };
    if (!body.firstChild) return { ...state(scope, all()), ...part("other") };
    const found = CS.source.startRun(body, caret());
    return found ? { ...state(scope, found), ...part("other") } : { ok: false, error: "no-own" };
  }

  function apply({ scope, token, text, folds, agreed }) {
    if (typeof text !== "string" || !Array.isArray(folds) || (scope !== "own" && scope !== "whole") || !isToken(token)) return { ok: false, error: "bad-argument" };
    const record = recordOf(token);
    if (!record) return { ok: false, steps: 0, error: "changed" };
    if (record.scope !== scope) return { ok: false, error: "bad-argument" };
    // the same text in the same place, and the same part
    const found = CS.source.target(body, record.snapshot);
    const held = CS.source.heldRun(body, record.held);
    if (!found || !held || found.first !== held.first || found.last !== held.last) return { ok: false, steps: 0, error: "changed" };
    const made = CS.source.prepare(text, folds, { window, root: body, run: found, known: CS.source.known(body) });
    if (made.problems.some((p) => p.line === 0 && /^the (text|message) is too large/.test(p.message))) {
      return { ok: false, steps: 0, error: "too-large", problems: made.problems };
    }
    if (made.problems.length) return { ok: false, steps: 0, error: "problems", problems: made.problems };
    if (made.removed.length && !agreed?.removed) return { ok: false, steps: 0, error: "removed", removed: made.removed };
    if (!made.change) return { ...state(scope, found), steps: 0 };
    const fence = made.change.filter((e) => e.kind === "fence").map((e) => e.part);
    if (fence.length && !agreed?.fence) return { ok: false, steps: 0, error: "fence", fence };

    const total = body.childNodes.length, { start, count } = record.snapshot;
    for (const entry of made.change) {
      const nodes = entry.nodes.map((n) => body.ownerDocument.importNode(n, true));
      if (entry.kind === "insert") {
        if (!entry.anchor) body.append(...nodes);
        else entry.anchor[entry.where](...nodes);
      } else {
        const old = run(entry.first, entry.last);
        old[0].before(...nodes);
        for (const node of old) node.remove();
      }
    }
    const steps = made.change.length;
    const now = count + body.childNodes.length - total;
    if (!body.firstChild) return { ...state(scope, { first: null, last: null }), steps };
    if (now > 0) return { ...state(scope, { first: body.childNodes[start], last: body.childNodes[start + now - 1] }), steps };
    return { ok: true, steps, scope, text: "", folds: [], parts: [], token: null, addresses: [] };
  }

  return {
    log,
    records,
    // what the compose tab answers
    send(message) {
      log.push(message);
      const call = { "source.read": read, "source.apply": apply }[message.cs];
      // a message is copied on its way
      return Promise.resolve(call ? structuredClone(call(structuredClone(message))) : undefined);
    },
    sent: (name) => log.filter((m) => m.cs === name).length,
  };
}
