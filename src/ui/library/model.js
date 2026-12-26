/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// What the Quick Parts window decides: search and order, what is kept of a block, what an insert
// needs, what an import does. Also loads under Node. It uses the engine on globalThis.CS (blocks,
// fields, sanitiser, output rules, paste), which has to be loaded before a function is called.
// No function writes anywhere: a store that is given is never changed.

const engine = () => globalThis.CS;

export const KEYS = Object.freeze({
  store: "quickParts", used: "quickPartsUsed", values: "quickPartsValues", unread: "quickPartsUnread",
});
const MAX_REMEMBERED = 200;
const MAX_REMEMBERED_VALUE = 1000;
const SNIPPET = 140;
// Times a content is brought into shape before it is refused.
const ROUNDS = 5;

// ---- what is stored beside the blocks ----

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
// The own entry of a table; a name such as "constructor" is not taken from its prototype.
export const entryOf = (table, name) => (Object.hasOwn(table, name) ? table[name] : undefined);

export function validUsed(value) {
  if (!isObject(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([id, at]) => /^[A-Za-z0-9_-]{1,64}$/.test(id) && Number.isFinite(at) && at > 0));
}

export function validValues(value) {
  if (!isObject(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([, text]) => typeof text === "string" && text !== "" && text.length <= MAX_REMEMBERED_VALUE)
    .slice(-MAX_REMEMBERED));
}

// The values that were typed, over those kept before; the last ones stay when there are too many.
export function remember(old, typed) {
  const out = new Map(Object.entries(validValues(old)));
  for (const [name, text] of Object.entries(validValues(typed))) {
    out.delete(name);
    out.set(name, text);
  }
  return Object.fromEntries([...out].slice(-MAX_REMEMBERED));
}

// A store from storage. damaged: not all of it could be read, so it must not be written over
// before a copy of it is kept. newer: a later version of the add-on wrote it, so it must not be
// written over at all.
export function loadStore(raw) {
  const { store, skipped, changed, omitted } = engine().blocks.validateStore(raw);
  const newer = isObject(raw) && Number.isInteger(raw.version) && raw.version > engine().blocks.VERSION;
  return { store, skipped, changed, omitted, newer, damaged: skipped.length + changed.length + omitted > 0 };
}

// ---- search, categories and order ----

// Lower case, without accents, one form of the Greek sigma.
export const fold = (value) => String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "")
  .toLowerCase().replace(/\u03c2/g, "\u03c3");

const texts = new WeakMap();

// The text of a block for the list and the search: the stored one, which was made from its HTML
// when it was stored. A block without HTML is its text.
export function blockText(block, window) {
  if (block.text) return block.text;
  let text = texts.get(block);
  if (text === undefined) {
    text = engine().blocks.plainText(block.html, { window });
    texts.set(block, text);
  }
  return text;
}

export const snippet = (block, window) => blockText(block, window).replace(/\s+/g, " ").trim().slice(0, SNIPPET);

const folded = new WeakMap();

// Every word of the query stands in the name, the short name or the text.
export function matches(block, query, window) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  let text = folded.get(block);
  if (text === undefined) {
    text = fold(`${block.name}\n${block.shortName}\n${blockText(block, window)}`);
    folded.set(block, text);
  }
  return words.every((word) => text.includes(word));
}

// Categories that differ only in case or accents are one.
const categoryKey = (category) => fold(category) || category;
export const sameCategory = (a, b) => categoryKey(a) === categoryKey(b);

// { all, none, list: [{ name, count }] }, the categories by name. A category that is written in
// several ways has the name most of its blocks give it, or the first of them.
export function categories(blocks, language) {
  const found = new Map();
  let none = 0;
  for (const { category } of blocks) {
    if (category === "") {
      none += 1;
      continue;
    }
    const key = categoryKey(category);
    if (!found.has(key)) found.set(key, new Map());
    const names = found.get(key);
    names.set(category, (names.get(category) ?? 0) + 1);
  }
  const list = [...found.values()].map((names) => {
    const [name] = [...names].reduce((best, one) => (one[1] > best[1] ? one : best));
    return { name, count: [...names.values()].reduce((sum, n) => sum + n, 0) };
  }).sort((a, b) => a.name.localeCompare(b.name, language));
  return { all: blocks.length, none, list };
}

// category: null is all, "" those without one. sort: "name" or "used" (the last used first; those
// never used follow by name).
export function visible(blocks, { category = null, query = "", sort = "name", used = {}, language, window } = {}) {
  const byName = (a, b) => a.name.localeCompare(b.name, language) || a.id.localeCompare(b.id);
  return blocks
    .filter((block) => (category === null || sameCategory(block.category, category)) && matches(block, query, window))
    .sort(sort === "used" ? (a, b) => (entryOf(used, b.id) ?? 0) - (entryOf(used, a.id) ?? 0) || byName(a, b) : byName);
}

// ---- what is kept of a content ----

const lintErrors = (html, window) => engine().out.lintHtml(html, { window, skipFenced: false })
  .filter((finding) => finding.severity === "error");

const LOADED = ["src", "srcset", "background"];
// The addresses on the internet that these attributes would load, each once.
export function remoteAddresses(root, attributes = LOADED) {
  const found = new Set();
  for (const name of attributes) {
    for (const element of root.querySelectorAll(`[${name}]`)) {
      const value = element.getAttribute(name);
      if (name === "srcset") for (const [address] of value.matchAll(/https?:\S+/gi)) found.add(address);
      else {
        // White space and control characters in an address do not count.
        // eslint-disable-next-line no-control-regex
        const address = value.replace(/[\u0000-\u0020]/g, "");
        if (/^https?:/i.test(address)) found.add(address);
      }
    }
  }
  return [...found];
}

// Why a content that passed the sanitiser is not kept, or "": an address that is loaded and stands
// for no picture one sees, or a part that is not shown as the reader will see it.
function refusedPart(html, window) {
  // Most contents have none of them and need no parsing. The HTML is written by the browser: name="value".
  if (!/ (?:srcset|background)=|<(?:dialog|details|marquee)[ >]/i.test(html)) return "";
  const { body } = engine().fields.parse(html, { window });
  if (!body) return "";
  if (remoteAddresses(body, ["srcset", "background"]).length) return "hidden-address";
  return body.querySelector("dialog, details, marquee") ? "rules" : "";
}

// The HTML with the pictures of the block at their places, for a step that does not know cid:.
function withPictures(html, pictures, window) {
  const data = new Map(pictures.filter((p) => p.cid && p.data).map((p) => [`cid:${p.cid}`, p.data]));
  if (data.size === 0) return html;
  const { body } = engine().fields.parse(html, { window });
  if (!body) return html;
  for (const img of body.querySelectorAll("img")) {
    const own = data.get(img.getAttribute("src"));
    if (own) img.setAttribute("src", own);
  }
  return body.innerHTML;
}

// Content as it may be stored: sanitised by the engine and without an error of the output rules.
// A content that follows the rules stays as it is; another one is brought into the output form by
// the paste engine first. What is stored goes through here unchanged, so that a file that was
// exported comes back as it was. The text is always made from the HTML, so that a message in plain
// text gets what the preview showed; only a block without HTML is its own text.
// pictures: address -> data: address. sizes: address -> { width, height }.
// { ok, html, text, pictures, lost } or { ok: false, reason, rule }.
export function storeForm({ html, text = "" }, { window, pictures, sizes } = {}) {
  if (!html) return text ? { ok: true, html: "", text, pictures: [], lost: 0 } : { ok: false, reason: "empty", rule: "" };
  let current = html;
  let data = pictures instanceof Map ? pictures : new Map(Object.entries(isObject(pictures) ? pictures : {}));
  let lost = 0;
  let rule = "";
  for (let round = 0; round < ROUNDS; round += 1) {
    const made = engine().blocks.fromSelection(current, { window, pictures: data });
    if (!made.ok) return { ok: false, reason: made.warnings.at(-1) ?? "empty", rule: "" };
    lost += made.lost.length;
    const { block } = made;
    const refused = refusedPart(block.html, window);
    if (refused) return { ok: false, reason: refused, rule: "" };
    const errors = lintErrors(block.html, window);
    if (errors.length === 0) {
      if (block.html === current) return { ok: true, html: block.html, text: block.text, pictures: block.pictures, lost };
      // Once more, to see that it stays as it is.
      data = new Map(block.pictures.map((p) => [`cid:${p.cid}`, p.data]));
      current = block.html;
      continue;
    }
    rule = errors[0].rule;
    current = engine().paste.run({ html: withPictures(block.html, block.pictures, window) },
      { window, mode: "keep", pictureSizes: sizes }).html;
    data = new Map();
    if (current === "") return { ok: false, reason: "empty", rule: "" };
  }
  return { ok: false, reason: "rules", rule };
}

// The content of a block from a validated one, a block of a file or of storage.
function storedBlock(block, window) {
  const data = new Map(block.pictures.filter((p) => p.cid && p.data).map((p) => [`cid:${p.cid}`, p.data]));
  const made = storeForm(block, { window, pictures: data });
  if (!made.ok) return made;
  const same = made.html === block.html;
  const out = { ...block, html: made.html, text: made.text, pictures: same ? block.pictures : made.pictures };
  const checked = engine().blocks.validate(out);
  return checked.ok ? { ok: true, block: checked.block, lost: made.lost }
    : { ok: false, reason: checked.errors[0].reason, rule: "" };
}

// The answer of block.selection as the content of a block.
export function fromSelection(answer, window) {
  const html = typeof answer?.html === "string" ? answer.html : "";
  const made = storeForm({ html }, { window, pictures: answer?.pictures, sizes: answer?.sizes });
  // the sanitiser keeps the address of no background: each one that was there is said, not dropped in silence
  return made.ok && hasBackground(html, window) ? { ...made, addressLost: true } : made;
}

// Whether an element has the address of a picture in "background" or in its style. A font may be named "url(x)".
function hasBackground(html, window) {
  const found = new window.DOMParser().parseFromString(html, "text/html").querySelectorAll("[background], [style]");
  return [...found].some((el) => el.getAttribute("background")?.trim()
    || engine().cssText.scan(el.getAttribute("style") ?? "").decls
      .some(({ name, value }) => /^(?:background|list-style)(?:-image)?$/.test(name) && /url\(\s*["']?[^"')\s]/i.test(value)));
}

// ---- changes of the store ----
// Each answers as CS.blocks does: { ok, store, block, errors }.

const content = (made) => ({ html: made.html, text: made.text, pictures: made.pictures });

export function addBlock(store, properties, made, opts) {
  if (!made.html && !made.text) return { ok: false, store, block: null, errors: [{ field: "html", reason: "empty" }] };
  return engine().blocks.add(store, { ...properties, ...content(made) }, opts);
}
// opts: { window, now }.
export function setProperties(store, id, { name, shortName, category, key }, opts) {
  const html = store.blocks.find((b) => b.id === id)?.html;
  const text = html ? { text: engine().blocks.plainText(html, opts) } : {};
  return engine().blocks.update(store, id, { name, shortName, category, key, ...text }, opts);
}
export const setContent = (store, id, made, opts) => engine().blocks.update(store, id, content(made), opts);

// A copy without short name and shortcut, which stand once in a store.
export function duplicate(store, id, name, opts, block = store.blocks.find((b) => b.id === id)) {
  if (!block) return { ok: false, store, block: null, errors: [{ field: "id", reason: "not-found" }] };
  const max = engine().blocks.LIMITS.name;
  return engine().blocks.add(store, { ...block, name: name.slice(0, max), shortName: "", key: "" }, opts);
}

const fileOf = (blocks) => JSON.stringify({ format: "compose-studio-blocks", version: 1, blocks });

// Puts a removed block back as it was. Its short name or shortcut is gone when another block
// has it meanwhile; lost says so.
export function restore(store, block) {
  const answer = engine().blocks.importJson(fileOf([block]), { store });
  return { ok: answer.ok && answer.added === 1, store: answer.store, block, lost: answer.changed.length > 0,
    errors: answer.skipped.length ? answer.skipped : [{ field: "", reason: answer.error }] };
}

// Brings back the content that setContent() replaced. old: the block before, made: what came in its
// place. When the content was changed again since, or the block is gone, the old one comes back as a
// block of its own; lost says that it is without its short name or shortcut.
export function restoreContent(store, old, made, opts) {
  const block = store.blocks.find((b) => b.id === old.id);
  if (!block) return restore(store, old);
  if (block.html === made.html && block.text === made.text && JSON.stringify(block.pictures) === JSON.stringify(made.pictures)) {
    return { ...setContent(store, old.id, old, opts), lost: false };
  }
  return { ...duplicate(store, old.id, old.name, opts, old), lost: old.shortName !== "" || old.key !== "" };
}

// ---- export and import ----

// The file of all blocks, or of those with these ids.
export function exportFile(store, ids) {
  const wanted = ids ? new Set(ids) : null;
  return engine().blocks.exportJson({ version: 1, blocks: store.blocks.filter((b) => !wanted || wanted.has(b.id)) });
}

const equal = (a, b) => ["name", "shortName", "key", "category", "html", "text"].every((f) => a[f] === b[f])
  && JSON.stringify(a.pictures) === JSON.stringify(b.pictures);

// What a block of a file is to the store: "add", "ask" (it can take the place of target, or only
// stand beside it when it is older: the same block, not changed later) or "refused".
function relation(store, block) {
  const short = fold(block.shortName);
  const named = short ? store.blocks.find((b) => fold(b.shortName) === short) : undefined;
  const target = named ?? store.blocks.find((b) => b.id === block.id);
  if (!target) return { status: "add" };
  if (equal(target, block)) return { status: "refused", field: "", reason: "same" };
  const older = !named && target.changed >= block.changed;
  return { status: "ask", target: target.id, targetName: target.name, shortName: !!named, older };
}

// Reads a file: { ok, error } when nothing of it can be used, else { ok, items, omitted }.
// items: [{ status, name, block, target, targetName, shortName, older, field, reason, rule, notes,
// lost }].
export function readImport(text, store, window) {
  const read = engine().blocks.importJson(text, {});
  const refused = read.skipped.map((s) => ({ status: "refused", name: s.name, field: s.field, reason: s.reason }));
  if (!read.ok) return { ok: false, error: read.error, items: refused, omitted: read.omitted };
  const notes = new Map();
  for (const change of read.changed) notes.set(change.id, [...(notes.get(change.id) ?? []), change]);
  const items = read.store.blocks.map((block) => {
    const made = storedBlock(block, window);
    if (!made.ok) return { status: "refused", name: block.name, field: "html", reason: made.reason, rule: made.rule };
    return { ...relation(store, made.block), name: made.block.name, block: made.block, lost: made.lost,
      notes: notes.get(block.id) ?? [] };
  });
  return { ok: true, error: null, items: [...items, ...refused], omitted: read.omitted };
}

// Does what was chosen. choose(item) for an item with status "ask": "replace", "copy" (comes in
// beside the other one, without its short name) or "skip". An older one never replaces.
// { store, added, replaced, refused: [{ name, field, reason }] }.
export function applyImport(store, items, choose) {
  let next = store;
  let replaced = 0;
  const refused = [];
  const adds = [];
  const ids = new Set(store.blocks.map((b) => b.id));
  const written = new Set(); // targets that already have their new content
  const keyTaken = (key, except) => key !== "" && next.blocks.some((b) => b.id !== except && b.key === key);
  for (const item of items) {
    if (!item.block) continue;
    let choice = item.status === "ask" ? choose(item) : item.status === "add" ? "copy" : "skip";
    if (choice === "replace" && item.older) choice = "skip";
    // Two entries of one file for the same block: the second does not write over the first.
    if (choice === "replace" && written.has(item.target)) choice = "copy";
    if (choice === "replace" && next.blocks.some((b) => b.id === item.target)) {
      const { name, shortName, category, html, text, pictures } = item.block;
      const key = keyTaken(item.block.key, item.target) ? "" : item.block.key;
      const answer = engine().blocks.update(next, item.target, { name, shortName, key, category, html, text, pictures },
        { now: item.block.changed });
      if (answer.ok) {
        next = answer.store;
        written.add(item.target);
        replaced += 1;
      } else refused.push({ name, ...answer.errors[0] });
    } else if (choice === "copy" || choice === "replace") {
      let { id } = item.block;
      for (let n = 1; ids.has(id); n += 1) id = `${item.block.id.slice(0, 56)}-${n}`;
      ids.add(id);
      adds.push({ ...item.block, id });
    }
  }
  if (adds.length === 0) return { store: next, added: 0, replaced, refused };
  const answer = engine().blocks.importJson(fileOf(adds), { store: next });
  refused.push(...answer.skipped.map(({ name, field, reason }) => ({ name, field, reason })));
  if (!answer.ok && answer.skipped.length === 0) refused.push({ name: "", field: "", reason: answer.error });
  return { store: answer.store, added: answer.added, replaced, refused };
}

// ---- insert ----

const escapeHtml = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// The fields of a block, in its order: [{ name, builtIn }].
export function fieldsOf(block, window) {
  return engine().fields.list(block.html || escapeHtml(block.text), { window });
}

// A person of the contract, { name, email }, in the form the engine reads; null for anything else.
function mailbox(person) {
  if (!isObject(person)) return null;
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  const name = text(person.name);
  const email = text(person.email).replace(/[<>\s]/g, "");
  if (!name && !email) return null;
  return `"${name.replace(/[\\"]/g, "\\$&")}" <${email}>`;
}

// What an insert needs. context: the answer of block.context. { values: known by the mail
// program, asked: [{ name, builtIn, last }] the fields to ask for }.
export function plan(block, context, { window, last = {}, locale, now } = {}) {
  const fields = fieldsOf(block, window);
  const to = (Array.isArray(context?.to) ? context.to : []).map(mailbox).filter(Boolean);
  const all = engine().fields.values({ to, from: mailbox(context?.from), subject: context?.subject }, { locale, now });
  const values = {};
  const asked = [];
  for (const { name, builtIn } of fields) {
    if (builtIn && Object.hasOwn(all, name)) values[name] = all[name];
    else asked.push({ name, builtIn, last: entryOf(last, name) ?? "" });
  }
  return { values, asked };
}

// The content of an insert: { ok, html, text, unknown, lost, errors }.
export function insertContent(block, values, window) {
  const made = engine().blocks.toInsert(block, values, { window });
  if (!made.ok) return { ok: false, html: "", text: "", unknown: [], lost: 0, errors: made.errors };
  // Not the stored text: what goes into a message in plain text is what the preview shows.
  const own = block.html ? engine().blocks.plainText(block.html, { window }) : block.text;
  const plain = engine().fields.fillText(own, values);
  return { ok: true, html: made.html, text: plain.text, unknown: made.unknown, lost: made.lost.length, errors: [] };
}

// ---- refusals ----

const REASONS = {
  "name:missing": "libraryWinErrNameMissing", "name:too-long": "libraryWinErrNameLong",
  "shortName:white-space": "libraryWinErrShortSpace", "shortName:too-long": "libraryWinErrShortLong",
  "shortName:duplicate": "libraryWinErrShortTaken", "key:bad-key": "libraryWinErrKeyBad",
  "key:duplicate": "libraryWinErrKeyTaken", "key:too-long": "libraryWinErrKeyBad",
  "category:too-long": "libraryWinErrCategoryLong",
  "html:too-long": "libraryWinErrTooBig", "text:too-long": "libraryWinErrTooBig", "too-large": "libraryWinErrTooBig",
  "too-deep": "libraryWinErrTooDeep", "empty": "libraryWinErrEmpty", "rules": "libraryWinErrRules",
  "hidden-address": "libraryWinErrHiddenAddress",
  "pictures:too-many": "libraryWinErrPictures", "pictures:too-large": "libraryWinErrPictureBig",
  "pictures:bad-data": "libraryWinErrPictureBad",
  "too-many": "libraryWinErrFull", "store-full": "libraryWinErrFull", "id:duplicate": "libraryWinErrTwice",
  "exists": "libraryWinErrSame", "same": "libraryWinErrSame",
  "not-found": "libraryWinErrGone", "newer-store": "libraryWinErrNewerStore",
};

// The name of the sentence for a refusal { field, reason, rule }.
export function refusal({ field = "", reason = "", rule = "" } = {}) {
  if (reason === "rules" && rule === "img-size") return "libraryWinErrPictureSize";
  return entryOf(REASONS, `${field}:${reason}`) ?? entryOf(REASONS, reason) ?? "libraryWinErrOther";
}

const FILE_ERRORS = {
  "not-text": "libraryWinFileNotJson", "too-large": "libraryWinFileTooLarge", "not-json": "libraryWinFileNotJson",
  "not-blocks": "libraryWinFileNotBlocks", "unknown-version": "libraryWinFileVersion",
  "nothing-usable": "libraryWinFileNothing",
};
export const fileRefusal = (error) => entryOf(FILE_ERRORS, error) ?? "libraryWinFileNotBlocks";

// A file of more bytes than this has more characters than a file of blocks may have: UTF-8 takes
// at most three bytes for one.
export const tooLargeToRead = (bytes) => bytes > 3 * engine().blocks.LIMITS.file;
