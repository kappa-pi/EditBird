/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.settingsIo: what the writer set up, out to a file and back. Pure: it reads and writes no
// storage. A file is not trusted: every entry is checked by the engine that uses it, and only
// what passes comes into storage. Nothing here throws. The rules are listed in docs/settings-io.md.
// A classic script like the engine. It needs engine/css-text.js, output-rules.js, style.js,
// table-model.js, table.js, table-style.js, table-models.js, picture.js and blocks.js, and the
// check of the options (ui/shared/settings.js), which the caller hands over.
(function (CS) {
  "use strict";

  const FORMAT = "compose-studio-settings";
  const VERSION = 1;
  // The parts of a file, and the keys of storage.local they are read from and written to.
  const PARTS = ["settings", "styles", "tableStyles", "tables", "borderStyles", "blocks"];
  const MODES = ["merge", "replace", "skip"];
  const CHOICES = ["keep", "replace", "both"];
  // Entries of a list whose engine sets no number: as many as CS.style takes beside its own.
  const MOST = 200;
  const LIMITS = Object.freeze({
    list: MOST,
    // Entries of a part that are left out and named, and the characters of a name said.
    refused: 100,
    name: 100,
    // Characters of a file: a full store of blocks and a full list of saved tables of 300 kB.
    file: (30 + 60) * 1024 * 1024,
    // Texts, lists and objects in a file, and how deep they may be in each other.
    parts: 3000000,
    depth: 64,
    // Characters of the HTML of all blocks of a file that are looked at for addresses, the
    // addresses of a block that are named, and the characters of each.
    looked: 3000000,
    addresses: 100,
    address: 300,
  });
  const ERRORS = {
    "not-text": "settingsIoNotText",
    "too-large": "settingsIoTooLarge",
    "not-json": "settingsIoNotJson",
    "not-settings": "settingsIoNotSettings",
    "newer-version": "settingsIoNewerVersion",
    "bad-part": "settingsIoBadPart",
    "newer-part": "settingsIoNewerPart",
    "nothing-usable": "settingsIoNothingUsable",
    "no-validator": "settingsIoNoValidator",
    "store-full": "settingsIoStoreFull",
    "too-many": "settingsIoTooMany",
  };

  const isObject = (value) => Object.prototype.toString.call(value) === "[object Object]";
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const own = (object, key) => (isObject(object) && Object.hasOwn(object, key) ? object[key] : undefined);

  // The same text for the same data, whatever the order of the entries.
  function canonical(value) {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (!isObject(value)) return JSON.stringify(value) ?? "null";
    return `{${Object.keys(value).filter((k) => value[k] !== undefined && value[k] !== null).sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  }

  // ---- one entry -------------------------------------------------------------
  // Each answers { value, fields } or { value: null }: value passes the check of its engine,
  // fields counts what was left out of the entry.

  const NONE = Object.freeze({ value: null, fields: 0 });
  const compact = (object) => Object.fromEntries(Object.entries(object).filter(([, v]) => v !== null));

  // A paragraph or character style. A field the engine does not take is left out, unless the
  // style cannot do without it.
  function paragraphStyle(raw) {
    if (!isObject(raw)) return NONE;
    const entry = { ...raw };
    let result = CS.style.validate(entry);
    let fields = 0;
    if (!result.ok) {
      if (result.errors.some((f) => f === "id" || f === "name" || f === "kind")) return NONE;
      for (const field of new Set(result.errors)) {
        if (!Object.hasOwn(entry, field)) return NONE;
        delete entry[field];
        fields += 1;
      }
      result = CS.style.validate(entry);
    }
    if (!result.ok) return NONE;
    const value = compact(result.def);
    // A built-in style cannot be of the other kind.
    const other = CS.style.validateSet([value]).errors.some((e) => e.field === "kind");
    return other ? NONE : { value, fields };
  }

  // Takes out of `entry` what a list of faults calls unknown; counts it. 0 when a fault is
  // of another kind, so that the entry is refused.
  function dropUnknown(entry, faults) {
    let count = 0;
    for (const fault of faults) {
      const style = /^(?:style|model): unknown entry (.*)$/s.exec(fault);
      const part = /^parts: unknown part (.*)$/s.exec(fault);
      const inPart = /^parts\.(\w+): unknown entry (.*)$/s.exec(fault);
      const side = /^parts\.(\w+)\.borders: unknown side (.*)$/s.exec(fault);
      if (style) delete entry[style[1]];
      else if (part) delete entry.parts[part[1]];
      else if (inPart) delete entry.parts[inPart[1]][inPart[2]];
      else if (side) delete entry.parts[side[1]].borders[side[2]];
      else return 0;
      count += 1;
    }
    return count;
  }

  function checked(raw, validate) {
    if (!isObject(raw)) return NONE;
    let entry = raw;
    let faults = validate(entry);
    let fields = 0;
    if (faults.length > 0) {
      entry = copy(raw);
      fields = dropUnknown(entry, faults);
      if (fields === 0) return NONE;
      faults = validate(entry);
    }
    return faults.length === 0 ? { value: copy(entry), fields } : NONE;
  }

  // In a list a table style is told by its name.
  function tableStyle(raw) {
    const out = checked(raw, CS.table.style.validate);
    return out.value && typeof out.value.name === "string" && out.value.name.trim() !== "" ? out : NONE;
  }

  const savedTable = (raw) => checked(raw, CS.table.model.validate);

  // The line of a border as the picture engine writes it, or null when the engine would
  // write another one than the one given.
  function pictureBorder(border) {
    if (!isObject(border) || typeof border.width !== "number" || typeof border.color !== "string") {
      return null;
    }
    const { style } = CS.picture.attributes({ border });
    const written = CS.cssText.splitValue(CS.cssText.getProp(style, "border") ?? "");
    if (written.length !== 3) return null;
    const [width, line, color] = written;
    const pt = CS.cssText.toPt(width);
    const same = Math.abs(pt - border.width) < 0.01 && line === border.style
      && color === CS.cssText.normalizeColor(border.color);
    return same ? { width: pt, style: line, color } : null;
  }

  // A saved border of pictures: { name, border: { width, style, color } }. The name is held
  // to the rule of the names of styles.
  function borderStyle(raw) {
    if (!isObject(raw)) return NONE;
    const named = CS.style.validate({ id: "border", kind: "paragraph", name: own(raw, "name") });
    const border = pictureBorder(own(raw, "border"));
    if (!named.ok || !border) return NONE;
    const fields = Object.keys(raw).filter((k) => k !== "name" && k !== "border").length
      + Object.keys(raw.border).filter((k) => !["width", "style", "color"].includes(k)).length;
    return { value: { name: named.def.name, border }, fields };
  }

  // A block, as the rules of CS.blocks take it: one of which only the shortcut is bad comes
  // without it. `lost` names the fields that are gone.
  function quickPart(raw) {
    const { store, changed } = CS.blocks.validateStore(asStored("blocks", [raw]));
    const [value] = store.blocks;
    if (!value) return NONE;
    const fields = Object.keys(raw).filter((k) => !Object.hasOwn(value, k)).length;
    return { value, fields, lost: changed.map((c) => c.field) };
  }

  // ---- the lists ---------------------------------------------------------------

  // check: one entry. id: entries have one. nameMax: characters of a name. group: entries of
  // different groups may have the same name. read: entries of a file that are looked at.
  // room: entries of one's own a list has room for.
  const LISTS = {
    styles: { check: paragraphStyle, id: true, nameMax: 100, group: (v) => v.kind },
    tableStyles: { check: tableStyle, id: false, nameMax: 60 },
    tables: { check: savedTable, id: false, nameMax: 100 },
    borderStyles: { check: borderStyle, id: false, nameMax: 100 },
    blocks: {
      check: quickPart, id: true, nameMax: 100, read: () => CS.blocks.LIMITS.entries, room: () => CS.blocks.LIMITS.blocks,
    },
  };

  const asStored = (part, list) => (part === "blocks" ? { version: CS.blocks.VERSION, blocks: list } : list);

  // The entries of a part as they are written: { raws } or { error }.
  function rawsOf(part, raw) {
    if (part !== "blocks") return Array.isArray(raw) ? { raws: raw } : { error: "bad-part" };
    if (!isObject(raw) || !Array.isArray(raw.blocks)) return { error: "bad-part" };
    if (Number.isInteger(raw.version) && raw.version > CS.blocks.VERSION) return { error: "newer-part" };
    return raw.version === CS.blocks.VERSION ? { raws: raw.blocks } : { error: "bad-part" };
  }

  // Every entry as { raw, index, value, fields, lost }, value null for one that cannot be used.
  function readEntries(part, raws) {
    const { check, id } = LISTS[part];
    const ids = new Set();
    return Array.from(raws, (raw, index) => {
      let entry = NONE;
      try {
        entry = check(raw);
      } catch {
        // An entry that cannot even be read.
      }
      if (!entry.value) entry = { ...NONE, why: "invalid" };
      else if (id && ids.has(entry.value.id)) entry = { ...NONE, why: "same-id" };
      else if (id) ids.add(entry.value.id);
      return { ...entry, raw, index };
    });
  }

  // Built-in styles nobody changed are not the writer's own: a function that tells them.
  function unchangedIn(part, defaults) {
    if (part !== "styles") return () => false;
    const given = new Map(CS.style.builtins(defaults).map((def) => [def.id, canonical(compact(def))]));
    return (value) => given.get(value.id) === canonical(value);
  }

  // What is left out, to be named: { name, reason }, at most LIMITS.refused of a part. reason:
  // "invalid", "same-id", "not-read" (beyond what is looked at), "no-room", "option".
  const nameOf = (raw) => {
    const name = own(raw, "name");
    return typeof name === "string" ? name.slice(0, LIMITS.name) : "";
  };
  function refuse(report, list) {
    for (const one of list) {
      if (report.refused.length >= LIMITS.refused) return;
      report.refused.push(one);
    }
  }

  // The entries of a file that can be used, and what of it cannot: { list, dropped, fields, refused }.
  function readFile(part, raws, defaults) {
    const read = LISTS[part].read?.() ?? LIMITS.list * 4;
    const entries = readEntries(part, raws.slice(0, read));
    const usable = entries.filter((e) => e.value);
    const unchanged = unchangedIn(part, defaults);
    return {
      list: usable.filter((e) => !unchanged(e.value)),
      dropped: raws.length - usable.length,
      fields: usable.reduce((sum, e) => sum + e.fields, 0),
      refused: [
        ...entries.filter((e) => !e.value).slice(0, LIMITS.refused).map((e) => ({ name: nameOf(e.raw), reason: e.why })),
        ...raws.slice(read, read + LIMITS.refused).map((raw) => ({ name: nameOf(raw), reason: "not-read" })),
      ],
    };
  }

  const available = {
    styles: () => Boolean(CS.style),
    tableStyles: () => Boolean(CS.table?.style),
    tables: () => Boolean(CS.table?.model),
    borderStyles: () => Boolean(CS.picture && CS.style),
    blocks: () => Boolean(CS.blocks),
  };
  const optionsCheck = (opts) => opts?.validators?.settings ?? CS.settings?.validSettings;

  // ---- export -------------------------------------------------------------------

  // storageSnapshot: what storage.local.get() answers. opts: { parts: { blocks: false, ... },
  // validators: { settings }, defaults: { font, sizePt } of the built-in styles }.
  // Answers { json, counts }: counts has the number of entries of every part in the file and
  // `dropped`, the entries of storage that do not pass their check. A part without an entry is
  // left out, so that a file never empties a list.
  function exportAll(storageSnapshot, opts) {
    const parts = {};
    const counts = { dropped: 0 };
    for (const part of PARTS) {
      try {
        const raw = own(storageSnapshot, part);
        if (opts?.parts?.[part] === false || raw === undefined) continue;
        if (part === "settings") {
          const check = optionsCheck(opts);
          if (!check || !isObject(raw)) continue;
          parts.settings = check(raw);
          counts.settings = 1;
          continue;
        }
        if (!available[part]()) continue;
        const { raws, error } = rawsOf(part, raw);
        if (error) {
          counts.dropped += 1;
          continue;
        }
        const usable = readEntries(part, raws).filter((e) => e.value).map((e) => e.value);
        counts.dropped += raws.length - usable.length;
        const unchanged = unchangedIn(part, opts?.defaults);
        const list = usable.filter((value) => !unchanged(value));
        if (list.length === 0) continue;
        counts[part] = list.length;
        parts[part] = asStored(part, list);
      } catch {
        counts.dropped += 1;
      }
    }
    return { json: `${JSON.stringify({ format: FORMAT, version: VERSION, parts })}\n`, counts };
  }

  // ---- import -------------------------------------------------------------------

  // Whether a text has more texts, lists and objects, or deeper ones, than a file can have:
  // looked at before it is parsed, so that a hostile one does not use up the memory.
  function isTooMuch(json) {
    let depth = 0;
    let count = 0;
    for (let i = 0; i < json.length; i += 1) {
      const c = json.charCodeAt(i);
      if (c === 34 || c === 91 || c === 123 || c === 44) count += 1;
      if (count > LIMITS.parts) return true;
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

  const nameKey = (part, value) => (typeof value.name === "string" && value.name !== ""
    ? `${LISTS[part].group?.(value) ?? ""}\n${value.name.normalize("NFC").trim().toLowerCase()}`
    : null);

  // Whether two entries say the same; the id and the times of a block do not count.
  function content(value) {
    const rest = { ...value };
    delete rest.id;
    delete rest.created;
    delete rest.changed;
    return canonical(rest);
  }

  function freshId(id, taken) {
    let n = 2;
    while (taken.has(`${id.slice(0, 56)}-${n}`)) n += 1;
    return `${id.slice(0, 56)}-${n}`;
  }

  // A name with a number is this one and " (2)", " (3)" ...
  const numbered = (part, value) => value.name.slice(0, LISTS[part].nameMax - 6).trim();

  function freshName(part, value, taken) {
    const base = numbered(part, value);
    let n = 2;
    while (taken.has(nameKey(part, { ...value, name: `${base} (${n})` }))) n += 1;
    return `${base} (${n})`;
  }

  function choiceOf(sameName, part, name, conflict) {
    try {
      const choice = typeof sameName === "function" ? sameName(part, name, conflict) : sameName;
      return CHOICES.includes(choice) ? choice : "keep";
    } catch {
      return "keep";
    }
  }

  // Which entry of `there` each entry of a file meets: a Map of the entry to { at, by }. First
  // one of the same name that says the same (by "same"), then the one with its id, then one with
  // its name.
  function meet(part, there, incoming) {
    const group = (value) => LISTS[part].group?.(value);
    const byId = new Map();
    const byName = new Map();
    const said = new Map();
    const contentOf = (value) => {
      if (!said.has(value)) said.set(value, content(value));
      return said.get(value);
    };
    there.forEach(({ value, builtIn }, i) => {
      if (!value) return;
      if (LISTS[part].id && !builtIn) byId.set(value.id, i);
      const key = nameKey(part, value);
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(i);
    });
    const taken = new Set();
    const out = new Map();
    const pair = (entry, at, by) => {
      if (at === undefined) return;
      out.set(entry, { at, by });
      taken.add(at);
    };
    for (const entry of incoming) {
      const equal = (byName.get(nameKey(part, entry.value)) ?? [])
        .filter((i) => contentOf(there[i].value) === contentOf(entry.value));
      pair(entry, equal.find((i) => there[i].value.id === entry.value.id) ?? equal[0], "same");
    }
    for (const entry of incoming) {
      const at = out.has(entry) ? undefined : byId.get(entry.value.id);
      if (!taken.has(at) && at !== undefined && group(there[at].value) === group(entry.value)) pair(entry, at, "id");
    }
    for (const entry of incoming) {
      const key = nameKey(part, entry.value);
      if (!out.has(entry) && key !== null) pair(entry, byName.get(key)?.find((i) => !taken.has(i)), "name");
    }
    return out;
  }

  // The fields by which styles name each other.
  const REFERENCES = ["basedOn", "next"];

  // What a copy may have lost, and what is looked at apart.
  const LOOSE = { blocks: ["shortName", "key"], styles: REFERENCES };

  // Whether a stored entry is what "both" made of one of a file: its name may have a number, a
  // block may have lost its short name or shortcut. The references of styles are not looked at.
  // rest: the content of an entry without all these.
  function isCopy(part, value, stored, rest) {
    const base = numbered(part, value);
    if (stored.name !== value.name
        && !(stored.name?.startsWith(`${base} (`) && /^\d+\)$/.test(stored.name.slice(base.length + 2)))) return false;
    if (part === "blocks"
        && LOOSE.blocks.some((field) => stored[field] !== "" && stored[field] !== value[field])) return false;
    return rest(stored) === rest(value);
  }

  // The copies that an earlier import with "both" made of `asked`: a Map of each entry that has
  // one to it. Styles that name each other have to name the copies of each other: a guess
  // that does not hold is taken back until all hold.
  function copiesOf(part, there, asked, renamed) {
    const guess = new Map();
    const byId = new Map();
    const said = new Map();
    const rest = (value) => {
      if (!said.has(value)) {
        const without = Object.fromEntries((LOOSE[part] ?? []).map((field) => [field, null]));
        said.set(value, content({ ...value, name: null, ...without }));
      }
      return said.get(value);
    };
    for (const one of asked) {
      if (one.how !== "both") continue;
      byId.set(one.value.id, one);
      const found = there.filter((e) => e.value && !e.builtIn && isCopy(part, one.value, e.value, rest));
      if (found.length > 0) guess.set(one, found.map((e) => e.value));
    }
    const names = (id, storedId) => (id && byId.has(id)
      ? Boolean(guess.get(byId.get(id))?.some((v) => v.id === storedId))
      : (renamed.get(id) ?? id ?? null) === (storedId ?? null));
    for (let again = part === "styles"; again;) {
      again = false;
      for (const [one, list] of [...guess]) {
        const left = list.filter((v) => REFERENCES.every((f) => names(one.value[f], v[f])));
        if (left.length === list.length) continue;
        again = true;
        if (left.length > 0) guess.set(one, left);
        else guess.delete(one);
      }
    }
    return new Map([...guess].map(([one, list]) => [one, list[0]]));
  }

  // What a file does to a list. there: the stored entries, then the built-in styles that are not
  // stored. room: how many entries may be added. Answers { writes, same, kept, dropped }, writes:
  // [{ at, how, value, entry }], `at` the place in `there` of the entry that is replaced, else -1.
  function merge(part, there, incoming, room, opts, conflicts) {
    const useId = LISTS[part].id;
    const out = { writes: [], same: 0, kept: 0, dropped: 0, refused: [] };
    const partners = meet(part, there, incoming);
    // Ids of the file that are another id here: styles name each other by id.
    const renamed = new Map();
    const side = ({ id, name }) => ({ ...(useId ? { id } : {}), name: name ?? "" });
    const asked = incoming.map((entry) => {
      const { value } = entry;
      const { at = -1, by } = partners.get(entry) ?? {};
      if (at < 0) return { entry, value, at, how: "add" };
      const mine = there[at].value;
      if (useId && mine.id !== value.id) renamed.set(value.id, mine.id);
      if (by === "same") return { entry, value, at, how: "same" };
      const name = value.name ?? mine.name ?? "";
      const conflict = { part, name, by, index: entry.index, mine: side(mine), theirs: side(value) };
      const how = choiceOf(opts?.sameName, part, name, { ...conflict });
      conflicts.push({ ...conflict, choice: how });
      return { entry, value, at, how };
    });
    for (const [one, copyThere] of copiesOf(part, there, asked, renamed)) {
      one.how = "same";
      renamed.set(one.value.id, copyThere.id);
    }

    const ids = new Set(there.map((e) => (e.builtIn ? null : own(e.raw, "id"))));
    const names = new Set(there.filter((e) => e.value).map((e) => nameKey(part, e.value)));
    for (const { entry, value, at, how } of asked) {
      if (how === "same" || how === "keep") {
        out[how === "same" ? "same" : "kept"] += 1;
        continue;
      }
      const next = { ...value };
      if (how === "replace") {
        if (useId) next.id = there[at].value.id;
        ids.add(next.id);
      } else {
        if (useId && ids.has(next.id)) next.id = freshId(next.id, ids);
        if (!isBuiltIn(part, next)) {
          if (room <= 0) {
            out.dropped += 1;
            out.refused.push({ name: nameOf(value), reason: "no-room" });
            continue;
          }
          room -= 1;
        }
        if (how === "both" && names.has(nameKey(part, next))) next.name = freshName(part, next, names);
        // What the file names by this id means this entry.
        if (useId) renamed.set(value.id, next.id);
        ids.add(next.id);
        names.add(nameKey(part, next));
      }
      out.writes.push({ at: how === "replace" ? at : -1, how, value: next, entry });
    }
    if (part === "styles") {
      for (const { value } of out.writes) {
        for (const field of REFERENCES) if (renamed.has(value[field])) value[field] = renamed.get(value[field]);
      }
    }
    return out;
  }

  const isBuiltIn = (part, value) => part === "styles" && CS.style.builtins().some((d) => d.id === value.id);

  // Short names are compared as CS.blocks does it.
  const foldShort = (text) => text.normalize("NFC").toLowerCase().replace(/\u03c2/g, "\u03c3")
    .normalize("NFD").replace(/\p{M}/gu, "");

  // A short name or shortcut that a block of the writer's has stays with it: the block of the file
  // comes in without. Of two blocks of the file the first keeps it.
  function giveWay(kept, writes, report) {
    const taken = { shortName: new Set(), key: new Set() };
    const folded = (field, value) => (field === "shortName" ? foldShort(value.shortName) : value.key);
    for (const { value } of kept) for (const field of Object.keys(taken)) taken[field].add(folded(field, value));
    for (const { value, entry } of writes) {
      const lost = [...entry.lost ?? []];
      for (const field of Object.keys(taken)) {
        if (value[field] === "") continue;
        if (taken[field].has(folded(field, value))) {
          lost.push(field);
          value[field] = "";
        } else taken[field].add(folded(field, value));
      }
      if (lost.length === 0) continue;
      report.changed += 1;
      report.lost.push({ id: value.id, name: value.name, fields: lost });
    }
  }

  // The characters a block takes in a store, as CS.blocks counts them.
  const sizeOf = (block) => JSON.stringify({
    ...block, pictures: block.pictures.map(({ cid, data = "" }) => ({ cid, data })),
  }).length;

  // The last check of a list as a whole. kept: the stored entries that stay. Changes only what the
  // file brings. Answers { error } when the list as a whole does not fit.
  function fit(part, kept, writes, report, defaults) {
    if (part === "blocks") {
      giveWay(kept, writes, report);
      const limit = CS.blocks.LIMITS.store;
      const needed = [...kept, ...writes].reduce((sum, { value }) => sum + sizeOf(value), 0);
      const mega = 1024 * 1024;
      if (needed > limit) {
        return { error: "store-full", needed, limit, subs: [Math.ceil(needed / mega), Math.floor(limit / mega)] };
      }
    }
    if (part === "styles") {
      // A style that names one that is not there names Normal instead. Those of the file stand
      // first: in a ring of styles it is one of them that is changed.
      const all = [...writes, ...kept].map((e) => e.value);
      const { set, errors } = CS.style.validateSet(all, defaults);
      if (errors.some((e) => e.field === "set")) return { error: "too-many" };
      const byId = new Map(set.map((def) => [def.id, compact(def)]));
      const mine = new Set(writes.map((w) => w.value.id));
      report.repaired += errors.filter((e) => mine.has(e.id)).length;
      for (const one of writes) one.value = byId.get(one.value.id);
    }
    return {};
  }

  // Whether the store of blocks reads as it should: what could be read before is read as it was,
  // and so is all that the file brings.
  function holds(raws, next, writes) {
    const read = (list) => new Map(CS.blocks.validateStore(asStored("blocks", list)).store.blocks.map((b) => [b.id, b]));
    const after = read(next);
    const wanted = new Map([...read(raws), ...writes.map((w) => [w.value.id, w.value])]);
    return [...wanted].every(([id, block]) => after.has(id) && canonical(after.get(id)) === canonical(block));
  }

  const newReport = (mode) => ({
    mode, added: 0, replaced: 0, kept: 0, same: 0, removed: 0, dropped: 0, fields: 0, changed: 0, lost: [],
    repaired: 0, unreadable: 0, error: null, key: null, refused: [],
  });

  // ---- addresses of other computers ----------------------------------------------

  const LOADED = new Set(["src", "background", "poster", "data", "href", "xlink:href", "lowsrc", "dynsrc"]);
  const REMOTE = /^(?:(?:https?|ftp|wss?):|\/\/)/i;
  // Characters a browser ignores in an address, and backslashes, which it reads as slashes.
  // eslint-disable-next-line no-control-regex
  const isRemote = (value) => REMOTE.test(value.replace(/[\u0000-\u0020]+/g, "").replace(/\\/g, "/"));

  // Every address in a text that names another computer. The data of pictures can hold "//".
  const addressesOf = (text) => text.replace(/data:[^"')\s]*/gi, "")
    .match(/(?:\b(?:https?|ftp|wss?):|[/\\]{2}(?!\*))[^\s"'()<>;,]+/gi) ?? [];

  // The same for a style sheet or style attribute, where a character can be written as its number.
  // Comments are looked at too: what only looks like one must not hide an address.
  const addressesInCss = (css) => addressesOf(css.replace(/\\([0-9a-f]{1,6})\s?/gi, (all, hex) => {
    const code = parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  }));

  function addressesIn(html, Parser) {
    // Without an attribute or a style sheet nothing is loaded.
    if (!/=|<style/i.test(html)) return [];
    const doc = new Parser().parseFromString(html, "text/html");
    const found = new Set();
    for (const element of doc.querySelectorAll("*")) {
      const tag = element.localName;
      if (tag === "style") addressesInCss(element.textContent).forEach((a) => found.add(a));
      for (const { name, value } of element.attributes) {
        if (name === "style") addressesInCss(value).forEach((a) => found.add(a));
        else if (name === "srcset") addressesOf(value).forEach((a) => found.add(a));
        // A link is followed only when the reader clicks it.
        else if (LOADED.has(name) && !(name === "href" && (tag === "a" || tag === "area"))
          && isRemote(value)) found.add(value.trim());
      }
    }
    return [...found];
  }

  // For every block of a file that has any: the addresses a mail with it would load from, for the
  // writer to see before the import is confirmed. null when it cannot be told here. A block beyond
  // the HTML that is looked at in one file is named with the count null.
  function remoteOf(entries, opts) {
    const Parser = opts?.window?.DOMParser ?? globalThis.DOMParser;
    if (typeof Parser !== "function") return null;
    const out = [];
    let room = LIMITS.looked;
    for (const { value, index } of entries) {
      room -= value.html.length;
      if (room < 0) {
        out.push({ index, name: value.name, count: null, addresses: [] });
        continue;
      }
      const found = addressesIn(value.html, Parser);
      if (found.length === 0) continue;
      const addresses = found.slice(0, LIMITS.addresses).map((a) => a.slice(0, LIMITS.address));
      out.push({ index, name: value.name, count: found.length, addresses });
    }
    return out;
  }

  // ---- one part ------------------------------------------------------------------

  function importOptions(raw, current, mode, opts, report) {
    const check = optionsCheck(opts);
    if (!check) return { error: "no-validator" };
    if (!isObject(raw)) return { error: "bad-part" };
    const clean = check(raw);
    const taken = {};
    for (const name of Object.keys(raw)) {
      if (Object.hasOwn(clean, name) && clean[name] === raw[name]) taken[name] = raw[name];
      else {
        report.fields += 1;
        refuse(report, [{ name: name.slice(0, LIMITS.name), reason: "option" }]);
      }
    }
    if (Object.keys(taken).length === 0) return { error: "nothing-usable" };
    const before = check(current);
    const next = check(mode === "merge" ? { ...before, ...taken } : taken);
    const differ = Object.keys(next).filter((name) => next[name] !== before[name]).length;
    report.replaced = differ;
    report.same = Object.keys(taken).filter((name) => before[name] === taken[name]).length;
    return { value: differ > 0 || mode === "replace" ? next : undefined };
  }

  function importList(part, raw, current, mode, opts, report, conflicts) {
    if (!available[part]()) return { error: "no-validator" };
    const given = rawsOf(part, raw);
    if (given.error) return given;
    // What is stored cannot be read as a whole: it is not touched. Only what is no store of any
    // version may be replaced.
    const before = current === undefined ? { raws: [] } : rawsOf(part, current);
    if (before.error && (mode === "merge" || before.error === "newer-part")) return before;
    const raws = before.raws ?? [];
    const stored = readEntries(part, raws);
    report.unreadable = stored.filter((e) => !e.value).length;

    const file = readFile(part, given.raws, opts?.defaults);
    report.dropped = file.dropped;
    report.fields = file.fields;
    refuse(report, file.refused);
    // A file whose entries are all bad does not empty a list.
    if (file.list.length === 0 && file.dropped > 0) return { error: "nothing-usable" };
    if (part === "blocks") report.remote = remoteOf(file.list, opts);
    const most = LISTS[part].room?.() ?? LIMITS.list;
    const isOwn = (entry) => !isBuiltIn(part, { id: own(entry.raw, "id") });

    if (mode === "replace") {
      const { writes, dropped, refused } = merge(part, [], file.list, most, opts, conflicts);
      refuse(report, refused);
      const partners = meet(part, stored, file.list);
      const by = (one) => partners.get(one.entry)?.by;
      const unchanged = unchangedIn(part, opts?.defaults);
      const met = new Set([...partners.values()].map((p) => p.at));
      report.dropped += dropped;
      report.same = writes.filter((w) => by(w) === "same").length;
      report.replaced = writes.filter((w) => by(w) === "id" || by(w) === "name").length;
      report.added = writes.length - report.same - report.replaced;
      report.removed = stored.filter((e, i) => !met.has(i) && !(e.value && unchanged(e.value))).length;
      const answer = fit(part, [], writes, report, opts?.defaults);
      return answer.error ? answer : { value: asStored(part, writes.map((w) => w.value)) };
    }

    const known = new Set([...stored.map((e) => own(e.raw, "id")), ...file.list.map((e) => e.value.id)]);
    const builtIns = part !== "styles" ? [] : CS.style.builtins(opts?.defaults)
      .filter((def) => !known.has(def.id)).map((def) => ({ value: compact(def), builtIn: true }));
    const merged = merge(part, [...stored, ...builtIns], file.list, most - stored.filter(isOwn).length, opts, conflicts);
    const { writes } = merged;
    report.dropped += merged.dropped;
    refuse(report, merged.refused);
    Object.assign(report, {
      same: merged.same,
      kept: merged.kept,
      replaced: writes.filter((w) => w.how === "replace").length,
      added: writes.filter((w) => w.how !== "replace").length,
    });
    // Nothing new: storage is left as it is.
    if (writes.length === 0) return { value: undefined };
    const replaced = new Set(writes.map((w) => w.at));
    const answer = fit(part, stored.filter((e, i) => e.value && !replaced.has(i)), writes, report, opts?.defaults);
    if (answer.error) return answer;
    // The stored entries themselves, not what the check made of them.
    const next = [...raws];
    for (const { at, value } of writes) {
      if (at >= 0 && at < raws.length) next[at] = value;
      else next.push(value);
    }
    if (part === "blocks" && !holds(raws, next, writes)) return { error: "too-many" };
    return { value: asStored(part, next) };
  }

  // A mode that is none of the three is skip: nothing is written that was not asked for.
  const modeOf = (opts, part) => {
    let mode = opts?.mode;
    if (isObject(mode)) mode = own(mode, part);
    if (mode === undefined) return "merge";
    return MODES.includes(mode) ? mode : "skip";
  };

  function parse(text) {
    if (typeof text !== "string") return { error: "not-text" };
    if (text.length > LIMITS.file || isTooMuch(text)) return { error: "too-large" };
    let data;
    try {
      data = JSON.parse(text.replace(/^\ufeff/, ""));
    } catch {
      return { error: "not-json" };
    }
    if (own(data, "format") !== FORMAT) return { error: "not-settings" };
    const version = own(data, "version");
    if (Number.isInteger(version) && version > VERSION) return { error: "newer-version" };
    if (version !== VERSION || !isObject(own(data, "parts"))) return { error: "not-settings" };
    return { data };
  }

  // text: a file of exportAll(). current: what storage.local.get() answers now.
  // opts: { mode: "merge" | "replace" | "skip", or one for each part; sameName: "keep" |
  // "replace" | "both" or (part, name, conflict) => one of them, for entries of the same id or
  // name that differ; validators: { settings }, defaults, window: whose DOMParser is used }.
  // Answers { next, report }: next has the keys of storage that are to be written and no others.
  // A stored entry that no conflict names is in it as it was, at its place.
  function importAll(text, current, opts) {
    const report = {
      ok: false, error: null, key: null, parts: {}, conflicts: [], unknownParts: 0, unknownFields: 0,
    };
    const next = {};
    const stop = (error) => ({ next: {}, report: { ...report, ok: false, error, key: ERRORS[error] } });
    try {
      const { data, error } = parse(text);
      if (error) return stop(error);
      report.unknownFields = Object.keys(data)
        .filter((k) => !["format", "version", "parts"].includes(k)).length;
      report.unknownParts = Object.keys(data.parts).filter((k) => !PARTS.includes(k)).length;
      for (const part of PARTS) {
        const raw = own(data.parts, part);
        if (raw === undefined) continue;
        const mode = modeOf(opts, part);
        const found = newReport(mode);
        report.parts[part] = found;
        if (mode === "skip") continue;
        let answer;
        const conflicts = [];
        try {
          const there = own(current, part);
          answer = part === "settings" ? importOptions(raw, there, mode, opts, found)
            : importList(part, raw, there, mode, opts, found, conflicts);
        } catch {
          answer = { error: "bad-part" };
        }
        if (answer.error) {
          // Nothing of this part is written.
          Object.assign(found, {
            added: 0, replaced: 0, removed: 0, changed: 0, lost: [], repaired: 0, ...answer, key: ERRORS[answer.error],
          });
          continue;
        }
        report.conflicts.push(...conflicts);
        if (answer.value !== undefined) next[part] = answer.value;
      }
      report.ok = true;
      return { next, report };
    } catch {
      return stop("not-settings");
    }
  }

  CS.settingsIo = { exportAll, importAll, FORMAT, VERSION, LIMITS, PARTS: Object.freeze([...PARTS]) };
})((globalThis.CS = globalThis.CS || {}));
