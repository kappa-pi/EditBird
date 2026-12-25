/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.blocks: Quick Parts. A block is plain data that can be kept in storage and written to a file.
// What comes back from storage or from a file is not trusted: validate() checks every entry, and
// the HTML goes through the sanitiser each time it is inserted. Stores are never changed in place.
// Nothing here throws: what cannot be done is refused with a reason.
// The rules are listed in docs/blocks.md. toInsert() and fromSelection() need
// engine/sanitize.js and engine/fields.js.
(function (CS) {
  "use strict";

  const VERSION = 1;
  const FORMAT = "compose-studio-blocks";
  const LIMITS = Object.freeze({
    blocks: 500,
    name: 100,
    shortName: 40,
    key: 40,
    category: 60,
    html: 500000,
    text: 100000,
    // The HTML of a selection, without the data: addresses in it.
    selection: 2000000,
    pictures: 20,
    cid: 200,
    pictureData: 8 * 1024 * 1024,
    // The blocks of a store as they are written to a file, and a file to import, in characters.
    // The file is larger than the store by its indents only, so every store can be read back.
    store: 25 * 1024 * 1024,
    file: 30 * 1024 * 1024,
    // Entries of a store or file that are read, and entries of the report on them.
    entries: 700,
    report: 200,
    // Texts, lists and objects in a file to import, and how deep they may be in each other.
    parts: 200000,
    depth: 50,
  });
  // The addresses of lost pictures that are named, and the characters of each.
  const MAX_LOST = 20;
  const MAX_ADDRESS = 200;
  const MAX_QUERY = 200;
  // How far before the caret a short name is looked for.
  const MAX_TYPED = 200;

  const ID = /^[A-Za-z0-9_-]{1,64}$/;
  const CID = /^[^\s"'<>\\]+$/;
  const PICTURE_DATA = /^data:image\/(?:png|jpeg|gif|bmp|webp)(?:;[a-z0-9=._%!~*'()-]+)*;base64,[A-Za-z0-9+/]+={0,2}$/i;
  // In the order in which a key is kept.
  const MODIFIERS = ["Ctrl", "MacCtrl", "Command", "Alt", "Shift"];
  const FUNCTION_KEY = /^F(?:[1-9]|1[0-2])$/;
  // Keys that the editor or the mail program has: with Ctrl, Command or MacCtrl every letter and
  // these; with Shift as well these letters; and function keys alone or with Shift.
  const TAKEN = new Set(["0", "F4", "F6"]);
  const TAKEN_SHIFT = new Set([..."ABCIJKMOPRSVXYZ", "0", "F4", "F6"]);
  const TAKEN_ALONE = new Set(["F1", "F3", "F5", "F6", "F7", "F10", "F11"]);
  // What may stand before a short name: the start, white space or an opening mark.
  const BEFORE_SHORT = /[\s([{"'\u00ab\u2018\u201a\u201c\u201e/-]$/u;
  // Placeholder address of a picture that a block keeps in its list.
  const OWN_CID = "csb-";
  // The classes by which the mail program and the add-on know a quote, a forwarded message or a
  // signature. A page without a doctype, as a message is, compares them without case.
  const PART_CLASS = /^(?:moz-signature|moz-cite-prefix|moz-forward-container)$/i;

  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  // eslint-disable-next-line no-control-regex
  const oneLine = (value) => value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").trim();

  const lower = (value) => value.normalize("NFC").toLowerCase().replace(/\u03c2/g, "\u03c3");
  // For searching, accents do not count.
  const fold = (value) => lower(value).normalize("NFD").replace(/\p{M}/gu, "");

  // Any value as text; "" for one that cannot be read.
  function safeText(value) {
    try {
      return String(value ?? "");
    } catch {
      return "";
    }
  }

  const dataSize = (block) => block.pictures.reduce((sum, p) => sum + (p.data?.length ?? 0), 0);

  // The characters a block takes in a file. Picture data has nothing to escape.
  const sizeOf = (block) => dataSize(block)
    + JSON.stringify({ ...block, pictures: block.pictures.map(({ cid }) => ({ cid, data: "" })) }).length;

  // A shortcut in the form it is kept in, or null: with Ctrl, Alt, Command or MacCtrl, or a
  // function key, each modifier once, and none that types a character or that is taken.
  function keyOf(value) {
    const parts = value.split("+");
    const key = parts.pop();
    const modifiers = MODIFIERS.filter((one) => parts.includes(one));
    const isFunction = FUNCTION_KEY.test(key);
    if (modifiers.length !== parts.length || modifiers.length > 3) return null;
    if (!isFunction && !/^(?:[A-Z0-9]|Comma|Period)$/.test(key)) return null;
    const main = modifiers.filter((one) => one === "Ctrl" || one === "MacCtrl" || one === "Command");
    const alt = modifiers.includes("Alt");
    const shift = modifiers.includes("Shift");
    if (main.length === 0 && !alt && (!isFunction || TAKEN_ALONE.has(key))) return null;
    if (main.length === 0 && alt && key === "F4") return null;
    if (main.length === 1 && !alt && (shift ? TAKEN_SHIFT.has(key) : TAKEN.has(key) || /^[A-Z]$/.test(key))) return null;
    // Ctrl+Alt is AltGr, which types a character on many keyboards.
    if (main.includes("Ctrl") && alt && !isFunction) return null;
    return [...modifiers, key].join("+");
  }

  function newId(now) {
    return `b${Math.floor(now).toString(36)}-${Math.floor(Math.random() * 0x100000000).toString(36)}`;
  }

  // One line of text of at most `max` characters; "" when the field is missing.
  function line(source, field, max, errors) {
    const value = source[field] ?? "";
    if (typeof value !== "string") {
      errors.push({ field, reason: "not-text" });
      return "";
    }
    // White space around the text does not count, but a text far too long is not looked at.
    const clean = oneLine(value.slice(0, 10 * max));
    if (clean.length > max || value.length > 10 * max) errors.push({ field, reason: "too-long" });
    return clean;
  }

  function longText(source, field, max, errors) {
    const value = source[field] ?? "";
    if (typeof value !== "string") {
      errors.push({ field, reason: "not-text" });
      return "";
    }
    if (value.length > max) errors.push({ field, reason: "too-long" });
    return value;
  }

  const time = (value) => (Number.isFinite(value) && value >= 0 && value <= 8.64e15 ? value : 0);

  function pictures(value, errors) {
    if (value === undefined || value === null) return [];
    const bad = (reason) => {
      errors.push({ field: "pictures", reason });
      return [];
    };
    if (!Array.isArray(value)) return bad("not-a-list");
    if (value.length > LIMITS.pictures) return bad("too-many");
    if (value.reduce((sum, p) => sum + (typeof p?.data === "string" ? p.data.length : 0), 0) > LIMITS.store) {
      return bad("too-large");
    }
    const out = [];
    for (const item of value) {
      if (!isObject(item)) return bad("bad-picture");
      const picture = {};
      if (item.cid !== undefined) {
        if (typeof item.cid !== "string" || item.cid.length > LIMITS.cid || !CID.test(item.cid)) {
          return bad("bad-cid");
        }
        picture.cid = item.cid;
      }
      if (item.data !== undefined) {
        if (typeof item.data !== "string") return bad("bad-data");
        if (item.data.length > LIMITS.pictureData) return bad("too-large");
        if (!PICTURE_DATA.test(item.data)) return bad("bad-data");
        picture.data = item.data;
      }
      if (picture.cid === undefined && picture.data === undefined) return bad("bad-picture");
      out.push(picture);
    }
    return out;
  }

  // { ok, block, errors }. block is a copy with the known fields only, null when ok is false.
  // errors: [{ field, reason }].
  function validate(block) {
    const errors = [];
    if (!isObject(block)) return { ok: false, block: null, errors: [{ field: "", reason: "not-a-block" }] };
    const out = {
      id: typeof block.id === "string" && ID.test(block.id) ? block.id : "",
      name: line(block, "name", LIMITS.name, errors),
      shortName: line(block, "shortName", LIMITS.shortName, errors),
      key: line(block, "key", LIMITS.key, errors),
      category: line(block, "category", LIMITS.category, errors),
      html: longText(block, "html", LIMITS.html, errors),
      text: longText(block, "text", LIMITS.text, errors),
      pictures: pictures(block.pictures, errors),
      created: time(block.created),
      changed: time(block.changed),
    };
    if (out.id === "") errors.push({ field: "id", reason: "bad-id" });
    if (out.name === "") errors.push({ field: "name", reason: "missing" });
    if (/\s/u.test(out.shortName)) errors.push({ field: "shortName", reason: "white-space" });
    if (out.key !== "") {
      out.key = keyOf(out.key) ?? "";
      if (out.key === "") errors.push({ field: "key", reason: "bad-key" });
    }
    if (out.html === "" && out.text === "") errors.push({ field: "html", reason: "empty" });
    return { ok: errors.length === 0, block: errors.length ? null : out, errors };
  }

  // The same for what comes from storage or a file: a block of which only the shortcut is bad is
  // taken without it. { block, errors, lost }, lost the reason why the shortcut is gone.
  function validateForeign(raw) {
    const first = validate(raw);
    if (first.ok || !first.errors.every((e) => e.field === "key")) return { ...first, lost: null };
    return { ...validate({ ...raw, key: "" }), lost: first.errors[0].reason };
  }

  const emptyStore = () => ({ version: VERSION, blocks: [] });

  // Why this valid block cannot stand beside the others, or null.
  function clash(block, others) {
    if (others.some((o) => o.id === block.id)) return { field: "id", reason: "duplicate" };
    const short = fold(block.shortName);
    if (short && others.some((o) => fold(o.shortName) === short)) {
      return { field: "shortName", reason: "duplicate" };
    }
    if (block.key && others.some((o) => o.key === block.key)) return { field: "key", reason: "duplicate" };
    return null;
  }

  const isBlock = (value) => isObject(value) && Array.isArray(value.pictures) && value.pictures.every(isObject)
    && ["id", "name", "shortName", "key", "category", "html", "text"].every((field) => typeof value[field] === "string");

  // The blocks of a store that can be read.
  const listOf = (store) => (isObject(store) && Array.isArray(store.blocks) ? store.blocks.filter(isBlock) : []);

  // The blocks of a store that may be changed; no store is an empty one. null for a store that
  // validateStore() has not been over: a change would lose what cannot be read in it.
  function toChange(store) {
    if (store === undefined || store === null) return [];
    const blocks = listOf(store);
    return store.version === VERSION && Array.isArray(store.blocks) && blocks.length === store.blocks.length ? blocks : null;
  }

  // Takes the short name and the shortcut that another block has away from this one; note() is
  // told of each.
  function giveWay(block, others, note) {
    for (const field of ["shortName", "key"]) {
      if (block[field] && clash({ id: "", shortName: "", key: "", [field]: block[field] }, others)) {
        note(field, "in-use");
        block[field] = "";
      }
    }
  }

  // The two lists of a report, each with a limit; omitted counts what is not named.
  function newReport(raws) {
    const out = { skipped: [], changed: [], omitted: Math.max(0, raws.length - LIMITS.entries) };
    const noteIn = (list) => (index, field, reason) => {
      if (list.length < LIMITS.report) list.push(skip(index, raws[index], field, reason));
      else out.omitted += 1;
    };
    return { out, skipped: noteIn(out.skipped), changed: noteIn(out.changed) };
  }

  // A store from storage: { store, skipped, changed, omitted }. skipped: [{ index, id, name, field,
  // reason }], the blocks that did not come in; changed the same for those that came in without
  // their short name or key; omitted how many entries are in neither list.
  function validateStore(store) {
    const result = emptyStore();
    const nothing = (skipped) => ({ store: result, skipped, changed: [], omitted: 0 });
    if (!isObject(store) || !Array.isArray(store.blocks)) {
      return nothing(store === undefined || store === null ? [] : [skip(-1, null, "", "not-a-store")]);
    }
    if (store.version !== VERSION) return nothing([skip(-1, null, "version", "unknown-version")]);
    const report = newReport(store.blocks);
    let size = 0;
    store.blocks.slice(0, LIMITS.entries).forEach((raw, index) => {
      const out = (field, reason) => report.skipped(index, field, reason);
      if (result.blocks.length >= LIMITS.blocks) return out("", "too-many");
      if (size >= LIMITS.store) return out("", "store-full");
      const { block, errors, lost } = validateForeign(raw);
      if (!block) return out(errors[0].field, errors[0].reason);
      if (result.blocks.some((b) => b.id === block.id)) return out("id", "duplicate");
      const own = sizeOf(block);
      if (size + own > LIMITS.store) return out("", "store-full");
      const change = (field, reason) => report.changed(index, field, reason);
      if (lost) change("key", lost);
      giveWay(block, result.blocks, change);
      size += own;
      result.blocks.push(block);
      return undefined;
    });
    return { store: result, ...report.out };
  }

  // What names a block in a report; a hostile name is cut.
  function skip(index, raw, field, reason) {
    const text = (value) => (typeof value === "string" ? oneLine(value.slice(0, LIMITS.name)) : "");
    return { index, id: text(raw?.id), name: text(raw?.name), field, reason };
  }

  const answer = (ok, store, block, errors = []) => ({ ok, store, block, errors });
  const refuse = (store, field, reason) => answer(false, store, null, [{ field, reason }]);

  function put(store, raw, others) {
    const { block, errors } = validate(raw);
    if (!block) return answer(false, store, null, errors);
    const other = clash(block, others);
    if (other) return refuse(store, other.field, other.reason);
    if (others.reduce((sum, b) => sum + sizeOf(b), sizeOf(block)) > LIMITS.store) {
      return refuse(store, "", "store-full");
    }
    return block;
  }

  const nowOf = (opts) => (Number.isFinite(opts?.now) && opts.now >= 0 ? time(opts.now) : Date.now());

  // opts: { now, id }. The answer is { ok, store, block, errors }.
  function add(store, block, opts) {
    const blocks = toChange(store);
    if (!blocks) return refuse(store, "", "bad-store");
    if (blocks.length >= LIMITS.blocks) return refuse(store, "", "too-many");
    if (!isObject(block)) return refuse(store, "", "not-a-block");
    const now = nowOf(opts);
    const next = put(store, { ...block, id: opts?.id ?? newId(now), created: now, changed: now }, blocks);
    if (next.ok === false) return next;
    return answer(true, { version: VERSION, blocks: [...blocks, next] }, next);
  }

  // changes: the fields that get a new value; id and created stay.
  function update(store, id, changes, opts) {
    const blocks = toChange(store);
    if (!blocks) return refuse(store, "", "bad-store");
    const at = blocks.findIndex((b) => b.id === id);
    if (at < 0) return refuse(store, "id", "not-found");
    if (!isObject(changes)) return refuse(store, "", "not-a-block");
    const old = blocks[at];
    const raw = { ...old, ...changes, id: old.id, created: old.created, changed: nowOf(opts) };
    const next = put(store, raw, blocks.filter((_, i) => i !== at));
    if (next.ok === false) return next;
    return answer(true, { version: VERSION, blocks: blocks.map((b, i) => (i === at ? next : b)) }, next);
  }

  function remove(store, id) {
    const blocks = toChange(store);
    if (!blocks) return refuse(store, "", "bad-store");
    const block = blocks.find((b) => b.id === id);
    if (!block) return refuse(store, "id", "not-found");
    return answer(true, { version: VERSION, blocks: blocks.filter((b) => b !== block) }, block);
  }

  // Every word of the query has to stand in the name, the short name or the category. The block
  // whose short name is the query comes first, then those whose name starts with it, then by name.
  function find(store, query) {
    const wanted = fold(safeText(query).slice(0, MAX_QUERY)).trim();
    const words = wanted.split(/\s+/).filter(Boolean);
    const rank = (block) => (wanted && fold(block.shortName) === wanted ? 0
      : wanted && fold(block.name).startsWith(wanted) ? 1 : 2);
    return listOf(store)
      .filter((block) => {
        const text = fold(`${block.name}\n${block.shortName}\n${block.category}`);
        return words.every((word) => text.includes(word));
      })
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }

  // The block whose short name ends the text before the caret: { block, typed }, typed the part of
  // the text that the block replaces. null when there is none. The longest short name wins. Case
  // and accents do not count.
  function byShortName(store, textBeforeCaret) {
    const text = safeText(textBeforeCaret).slice(-MAX_TYPED - 1);
    // The ends of the text that may be a short name, compared as find() does it.
    const ends = new Map();
    for (let at = text.length - 1; at >= 0; at -= 1) {
      // Not from the middle of a letter with an accent or of a pair.
      if (/^[\p{M}\udc00-\udfff]/u.test(text.slice(at))) continue;
      if (at === 0 ? text.length <= MAX_TYPED : BEFORE_SHORT.test(text.slice(0, at))) ends.set(fold(text.slice(at)), at);
    }
    let found = null;
    for (const block of listOf(store)) {
      const at = block.shortName === "" ? undefined : ends.get(fold(block.shortName));
      if (at === undefined || (found && text.length - at <= found.typed.length)) continue;
      found = { block, typed: text.slice(at) };
    }
    return found;
  }

  function exportJson(store) {
    const { store: valid } = validateStore(store);
    return `${JSON.stringify({ format: FORMAT, version: VERSION, blocks: valid.blocks }, null, 2)}\n`;
  }

  // Whether a file has more texts, lists and objects, or deeper ones, than a file of blocks can have.
  function isTooMuch(json) {
    let depth = 0;
    let parts = 0;
    for (let i = 0; i < json.length; i += 1) {
      const c = json.charCodeAt(i);
      if (c === 34 || c === 91 || c === 123) parts += 1;
      if (parts > LIMITS.parts) return true;
      if (c === 34) {
        // To the end of the text: a quote with an even number of backslashes before it.
        let slashes;
        do {
          i = json.indexOf("\"", i + 1);
          if (i < 0) return false;
          slashes = 0;
          while (json.charCodeAt(i - 1 - slashes) === 92) slashes += 1;
        } while (slashes % 2 === 1);
      } else if (c === 91 || c === 123) {
        depth += 1;
        if (depth > LIMITS.depth) return true;
      } else if (c === 93 || c === 125) depth -= 1;
    }
    return false;
  }

  // Adds the blocks of an exported file to opts.store. A block whose id is in the store stays out,
  // unless opts.merge is "replace": then the newer one of the two is kept. The answer is
  // { ok, error, store, added, replaced, skipped, changed, omitted }: skipped lists the blocks that
  // did not come in, changed those that came in without their short name or key, omitted counts
  // the entries that are in neither list. A store that cannot be read whole is refused.
  function importJson(text, opts) {
    const given = opts?.store ?? emptyStore();
    const fail = (error) => ({
      ok: false, error, store: given, added: 0, replaced: 0, skipped: [], changed: [], omitted: 0,
    });
    const blocks = toChange(given)?.slice();
    if (!blocks) return fail("bad-store");
    if (typeof text !== "string") return fail("not-text");
    if (text.length > LIMITS.file || isTooMuch(text)) return fail("too-large");
    let data;
    try {
      data = JSON.parse(text.replace(/^\ufeff/, ""));
    } catch {
      return fail("not-json");
    }
    if (!isObject(data) || data.format !== FORMAT || !Array.isArray(data.blocks)) return fail("not-blocks");
    if (data.version !== VERSION) return fail("unknown-version");

    const report = newReport(data.blocks);
    let added = 0;
    let replaced = 0;
    let read = 0;
    let size = blocks.reduce((sum, b) => sum + sizeOf(b), 0);
    const seen = new Set();
    data.blocks.slice(0, LIMITS.entries).forEach((raw, index) => {
      const out = (field, reason) => report.skipped(index, field, reason);
      const { block, errors, lost } = validateForeign(raw);
      if (!block) return out(errors[0].field, errors[0].reason);
      read += 1;
      if (seen.has(block.id)) return out("id", "duplicate");
      seen.add(block.id);
      const at = blocks.findIndex((b) => b.id === block.id);
      if (at >= 0 && opts?.merge !== "replace") return out("id", "exists");
      if (at >= 0 && blocks[at].changed >= block.changed) return out("changed", "not-newer");
      if (at < 0 && blocks.length >= LIMITS.blocks) return out("", "too-many");
      const after = size + sizeOf(block) - (at >= 0 ? sizeOf(blocks[at]) : 0);
      if (after > LIMITS.store) return out("", "store-full");
      const change = (field, reason) => report.changed(index, field, reason);
      if (lost) change("key", lost);
      giveWay(block, blocks.filter((_, i) => i !== at), change);
      size = after;
      if (at >= 0) {
        blocks[at] = block;
        replaced += 1;
      } else {
        blocks.push(block);
        added += 1;
      }
      return undefined;
    });
    if (read === 0 && data.blocks.length > 0) return { ...fail("nothing-usable"), ...report.out };
    return { ok: true, error: null, store: { version: VERSION, blocks }, added, replaced, ...report.out };
  }

  // The addresses of pictures that are left out.
  function newLost() {
    const lost = [];
    return {
      lost,
      count: 0,
      drop(img, src) {
        this.count += 1;
        if (lost.length < MAX_LOST) lost.push(src.slice(0, MAX_ADDRESS));
        img.remove();
      },
    };
  }

  // Takes away the ids and anchor names no link of the block goes to: a block that is inserted
  // twice would have them twice.
  function dropIds(body) {
    const wanted = new Set();
    for (const link of body.querySelectorAll("a[href^=\"#\"]")) {
      const name = link.getAttribute("href").slice(1);
      wanted.add(name);
      try {
        wanted.add(decodeURIComponent(name));
      } catch {
        // Not encoded.
      }
    }
    for (const element of body.querySelectorAll("[id], a[name]")) {
      for (const name of ["id", "name"]) {
        if (element.hasAttribute(name) && !wanted.has(element.getAttribute(name))) element.removeAttribute(name);
      }
    }
  }

  // Takes away what marks a part of a message that is not the writer's own. The part itself and
  // its look stay: a block is always his own text. The addresses of forms go too.
  function dropPartMarks(body) {
    for (const element of body.querySelectorAll("[class]")) {
      const names = element.getAttribute("class").split(/[ \t\n\f\r]+/).filter(Boolean);
      const kept = names.filter((name) => !PART_CLASS.test(name));
      if (kept.length === names.length) continue;
      if (kept.length) element.setAttribute("class", kept.join(" "));
      else element.removeAttribute("class");
    }
    for (const quote of body.querySelectorAll("blockquote")) {
      quote.removeAttribute("type");
      quote.removeAttribute("cite");
    }
    // Where a form would send to. The sanitiser takes a form away, but leaves these on other elements.
    for (const element of body.querySelectorAll("[action], [formaction]")) {
      element.removeAttribute("action");
      element.removeAttribute("formaction");
    }
  }

  // The text of the block as plain text, a line for each block element and <br>.
  function textOf(body) {
    let text = "";
    const newLine = () => {
      if (text !== "" && !text.endsWith("\n")) text += "\n";
    };
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) text += child.data.replace(/[ \t\r\n]+/g, " ");
        else if (child.nodeType !== 1) continue;
        else if (child.localName === "br") text += "\n";
        else {
          const block = /^(address|blockquote|div|h[1-6]|li|ol|p|pre|table|tr|ul)$/.test(child.localName);
          if (block) newLine();
          walk(child);
          if (/^(td|th)$/.test(child.localName)) text += "\t";
          if (block) newLine();
        }
      }
    };
    walk(body);
    return text.replace(/[ \t]+$/gm, "").replace(/\n+$/, "").slice(0, LIMITS.text);
  }

  // The plain text of the HTML of a block, with its placeholders; "" for HTML that is refused.
  // opts: { window }.
  function plainText(html, opts) {
    const { body } = CS.fields.parse(html, opts);
    return body ? textOf(body) : "";
  }

  // The parts of a new block from the HTML of a selection: { ok, block: { html, text, pictures },
  // removed, warnings, lost }. opts: { window, pictures, literal }, pictures a Map or object from a
  // picture address of the selection (cid:, file:) to its data: address. Picture data goes into the
  // list of the block; a picture without data is left out, with the warning "picture-lost" and its
  // address in lost. With literal, {{name}} in the selection stays text and is no field. A selection
  // that is refused has block null and the reason in warnings.
  function fromSelection(html, opts) {
    const window = opts?.window;
    const refused = (warnings, removed = [], lost = []) => ({ ok: false, block: null, removed, warnings, lost });
    const input = safeText(html);
    if (input.length > LIMITS.file) return refused(["too-large"]);
    let data = 0;
    for (const m of input.matchAll(/data:image\/[^\s"'<>]*/gi)) data += m[0].length;
    if (input.length - data > LIMITS.selection) return refused(["too-large"]);
    const { reason, body: source } = CS.fields.parse(input, { window });
    if (!source) return refused([reason]);
    const known = opts.pictures instanceof Map ? opts.pictures : new Map(Object.entries(opts.pictures ?? {}));
    const list = [];
    const byData = new Map();
    const checked = new Map();
    const isPicture = (value) => {
      if (!checked.has(value)) checked.set(value, PICTURE_DATA.test(value));
      return checked.get(value);
    };
    const lost = newLost();
    let room = LIMITS.store - LIMITS.html;
    for (const img of source.querySelectorAll("img")) {
      const src = img.getAttribute("src") || "";
      const data = known.get(src) ?? src;
      if (typeof data === "string" && data.length <= LIMITS.pictureData
          && (byData.has(data) || (list.length < LIMITS.pictures && data.length <= room)) && isPicture(data)) {
        if (!byData.has(data)) {
          room -= data.length;
          byData.set(data, `${OWN_CID}${list.length + 1}`);
          list.push({ cid: byData.get(data), data });
        }
        img.setAttribute("src", `cid:${byData.get(data)}`);
        img.removeAttribute("srcset");
      } else if (!/^https?:/i.test(src)) lost.drop(img, src);
    }
    dropIds(source);
    dropPartMarks(source);
    const cleaned = CS.sanitize.clean(source.innerHTML, { window });
    const own = opts.literal ? CS.fields.escape(cleaned.html, { window }) : { reason: null, html: cleaned.html };
    const { body } = CS.fields.parse(own.html, { window });
    const warnings = lost.count ? ["picture-lost"] : [];
    if (own.reason || !body) return refused([...warnings, own.reason ?? "too-deep"], cleaned.removed, lost.lost);
    const text = textOf(body);
    if (text === "" && !body.querySelector("img, hr, table")) {
      return refused([...warnings, "empty"], cleaned.removed, lost.lost);
    }
    if (own.html.length > LIMITS.html) return refused([...warnings, "too-large"], cleaned.removed, lost.lost);
    return {
      ok: true, block: { html: own.html, text, pictures: list }, removed: cleaned.removed, warnings, lost: lost.lost,
    };
  }

  // Text as HTML, line by line. Indents, tabs and runs of spaces show as they were typed.
  const htmlOf = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/\t/g, "    ")
    .replace(/^ +/gm, (run) => "\u00a0".repeat(run.length))
    .replace(/ {2,}/g, (run) => `${"\u00a0".repeat(run.length - 1)} `)
    .replace(/\r\n?|\n/g, "<br>");

  // HTML that is ready for the door: sanitised, pictures as data: addresses, fields filled.
  // values: { name: text }, see CS.fields. The answer is { ok, html, unknown, removed, warnings,
  // lost, errors }; lost has the addresses of the pictures that are left out. The caller has to ask
  // or stop when unknown is not empty. A block without HTML gives its text, line by line.
  function toInsert(block, values, opts) {
    const window = opts?.window;
    const refused = (errors) => ({
      ok: false, html: "", unknown: [], removed: [], warnings: [], lost: [], errors,
    });
    if (typeof window?.DOMParser !== "function") return refused([{ field: "window", reason: "missing" }]);
    const valid = validate(block);
    if (!valid.block) return refused(valid.errors);
    const own = valid.block;
    const field = own.html !== "" ? "html" : "text";
    const html = field === "html" ? own.html : htmlOf(own.text);
    const tooMuch = CS.fields.checkHtml(html);
    if (tooMuch) return refused([{ field, reason: tooMuch }]);
    const first = CS.sanitize.clean(html, { window });
    const { reason, body } = CS.fields.parse(first.html, { window });
    if (!body) return refused([{ field, reason }]);
    dropPartMarks(body);

    const data = new Map(own.pictures.filter((p) => p.cid && p.data).map((p) => [`cid:${p.cid}`, p.data]));
    const lost = newLost();
    let room = LIMITS.store;
    for (const img of body.querySelectorAll("img")) {
      const src = img.getAttribute("src") || "";
      const size = data.get(src)?.length;
      if (size !== undefined && size <= room) room -= size;
      else if (size !== undefined || src === "" || /^cid:/i.test(src)) lost.drop(img, src);
    }

    // Filled first, then sanitised again: a value may end up in an address. The picture data, which
    // validate() has checked, comes in last, so that it is not read again and again.
    const filled = CS.fields.fill(body.innerHTML, values, { window });
    if (!filled.ok) return refused([{ field, reason: filled.reason }]);
    const last = CS.sanitize.clean(filled.html, { window });
    const done = new window.DOMParser().parseFromString(`<!DOCTYPE html><body>${last.html}`, "text/html").body;
    for (const img of done.querySelectorAll("img")) {
      const src = img.getAttribute("src") || "";
      if (data.has(src)) img.setAttribute("src", data.get(src));
    }
    return {
      ok: true,
      html: done.innerHTML,
      unknown: filled.unknown,
      removed: [...first.removed, ...last.removed],
      warnings: lost.count ? ["picture-lost"] : [],
      lost: lost.lost,
      errors: [],
    };
  }

  CS.blocks = {
    VERSION,
    LIMITS,
    emptyStore,
    validate,
    validateStore,
    add,
    update,
    remove,
    find,
    byShortName,
    exportJson,
    importJson,
    fromSelection,
    plainText,
    toInsert,
  };
})((globalThis.CS = globalThis.CS || {}));
