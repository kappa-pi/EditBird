/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The saved tables in storage.local: tableModels = [{ id, name, model }]. Every model is checked
// when it is read (CS.table.model.validate); one that is refused stays in the list with its
// reason, so that it can be deleted and is not lost unseen. Pure.
// Two windows can change the list. So a change is always made on the value that is stored at that
// moment, for one entry known by its id, and everything else in the value stays as it is, also
// what this version cannot read.

export const STORE = "tableModels";
export const MOST_MODELS = 50;
export const MOST_NAME = 100;

const Models = () => globalThis.CS.table.model;
const clean = (name) => (typeof name === "string" ? name.trim().slice(0, MOST_NAME) : "");
const nameOf = (entry) => clean(entry?.name);
const idOf = (entry) => (typeof entry.id === "string" && entry.id !== "" ? entry.id
  : `name:${nameOf(entry)}`);
const entriesOf = (value) => (Array.isArray(value) ? value : []);

function faultOf(model) {
  try {
    const errors = Models().validate(model);
    return errors.length === 0 ? null : Models().reason(errors);
  } catch (error) {
    console.error(error);
    return "other";
  }
}

// [{ id, name, model, fault: null | "font" | "width" | "other" }], in the order of the names.
export function readModels(value) {
  const names = new Set();
  const out = [];
  for (const entry of entriesOf(value)) {
    const name = nameOf(entry);
    if (!name || names.has(name) || out.length >= MOST_MODELS) continue;
    names.add(name);
    out.push({ id: idOf(entry), name, model: entry.model, fault: faultOf(entry.model) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// How many entries readModels() leaves out.
export const skippedModels = (value) => entriesOf(value).length - readModels(value).length;

// The answers of a change: { ok, reason, value: what to store, id: the entry it is about }.
const answer = (value, id) => ({ ok: true, reason: null, value, id });
const refused = (value, reason, id = null) => ({ ok: false, reason, value, id });
const named = (value, name) => entriesOf(value).find((entry) => nameOf(entry) === name);

// The table as a model under this name. replace: the id of the entry the writer agreed to replace.
// Reasons: "name", "exists" (id: the entry that has the name), "full", and for a table that
// cannot be kept "font", "width" or "table".
export function saveModel(value, name, table, { text = false, measured, replace = null } = {}) {
  const own = clean(name);
  if (!own) return refused(value, "name");
  const there = named(value, own);
  if (there && idOf(there) !== replace) return refused(value, "exists", idOf(there));
  if (!there && entriesOf(value).length >= MOST_MODELS) return refused(value, "full");
  let model;
  try {
    model = Models().save(table, { text, name: own, measured: measured ?? undefined });
  } catch (error) {
    const found = Models().reason([String(error.message)]);
    return refused(value, found === "other" ? "table" : found);
  }
  const id = crypto.randomUUID();
  return answer([...entriesOf(value).filter((entry) => entry !== there), { id, name: own, model }], id);
}

// Reason "gone": another window deleted or replaced the entry.
export function renameModel(value, id, to) {
  const own = clean(to);
  if (!own) return refused(value, "name");
  const entry = entriesOf(value).find((e) => nameOf(e) && idOf(e) === id);
  if (!entry) return refused(value, "gone");
  const other = named(value, own);
  if (other && other !== entry) return refused(value, "exists", idOf(other));
  const model = entry.model && typeof entry.model === "object"
    ? { ...entry.model, name: own } : entry.model;
  return answer(entriesOf(value).map((e) => (e === entry ? { ...e, id, name: own, model } : e)), id);
}

export const removeModel = (value, id) => answer(
  entriesOf(value).filter((entry) => !nameOf(entry) || idOf(entry) !== id), null);
