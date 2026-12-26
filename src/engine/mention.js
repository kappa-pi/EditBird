/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.mention: the pure parts of "@name" in a message: find the "@" being typed, order the matching
// contacts, write and shorten the link, say which recipients a deleted mention had added.
// See docs/mentions.md. Needs engine/output-rules.js (and css-text.js) loaded first.
(function (CS) {
  "use strict";

  const MAX_QUERY = 60;
  // Far above any real name or address. No more of one is searched: taking the accents off a very
  // long run of them takes long.
  const SEARCHED_MAX = 1000;
  const WORD = "[\\p{L}\\p{N}][\\p{L}\\p{M}\\p{N}_.'’-]*";
  // Up to three words with one space between, and the space after a word just finished.
  const QUERY = new RegExp(`^(?:${WORD}(?:[ \\u00a0]${WORD}){0,2}[ \\u00a0]?)?$`, "u");
  // What may stand before an "@" that starts a mention. After anything else (a letter, a digit,
  // ".", "/", "@") it is part of an address, a link or a word.
  const OPENING = /[\s\u200b([{«“„‘]/;
  // After these too, unless a link has gone before without a space.
  const MARK = /[,;:–—]/;
  const LINK = /\/\/|^mailto:|^www\./i;
  // These open a word or end one: what stands before them decides.
  const EITHER = /["'-]/;

  function startsWord(line, start) {
    let at = start;
    while (at > 0 && EITHER.test(line[at - 1])) at -= 1;
    if (at === 0 || OPENING.test(line[at - 1])) return true;
    if (!MARK.test(line[at - 1])) return false;
    let from = at;
    while (from > 0 && !/\s/.test(line[from - 1])) from -= 1;
    return !LINK.test(line.slice(from, at));
  }

  // input: the text up to and around the caret (of one text node or one line). The caller leaves
  // out links, quotes and the signature, which text alone does not show.
  // -> {query, start} (start: the position of the "@") or null.
  function match(input, caretOffset) {
    const line = text(input);
    if (!Number.isInteger(caretOffset) || caretOffset < 1 || caretOffset > line.length) return null;
    const start = line.lastIndexOf("@", caretOffset - 1);
    if (start < 0 || caretOffset - start - 1 > MAX_QUERY) return null;
    const query = line.slice(start + 1, caretOffset);
    if (!QUERY.test(query) || !startsWord(line, start)) return null;
    return { query: query.replace(/\u00a0/g, " "), start };
  }

  // Text out of any value. An object has none.
  const text = (value) => (typeof value === "string" ? value
    : typeof value === "number" || typeof value === "boolean" ? String(value) : "");
  // The controls that turn the writing direction of what follows, so that a name reads reversed.
  const TURNING = /[\u202a-\u202e\u2066-\u2069]/g;
  // One line of plain text out of any value: no control characters, no line breaks.
  const plain = (value) => text(value).replace(TURNING, "").replace(/[\p{Cc}\s]+/gu, " ").trim();

  // Letters that have no accent to take off.
  const LETTERS = { ł: "l", ø: "o", đ: "d", ß: "ss", æ: "ae" };
  // Lower case, no accents, one sigma, one apostrophe.
  const fold = (value) => plain(value).slice(0, SEARCHED_MAX).toLowerCase()
    .normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[łøđßæ]/g, (c) => LETTERS[c]).replace(/ς/g, "σ").replace(/[’‘ʼ]/g, "'").trim();
  const withoutApostrophes = (folded) => folded.replace(/'/g, "");
  const wordsOf = (text) => text.split(/[\s,.()"'’-]+/).filter(Boolean);

  // ---- Latin letters for Greek names and Greek letters for Latin ones, for the search only ----
  const GREEK = /\p{Script=Greek}/u;
  const LATIN = /\p{Script=Latin}/u;
  const ROMAN = { α: "a", β: "v", γ: "g", δ: "d", ε: "e", ζ: "z", η: "i", θ: "th", ι: "i", κ: "k", λ: "l", μ: "m",
    ν: "n", ξ: "ks", ο: "o", π: "p", ρ: "r", σ: "s", τ: "t", υ: "i", φ: "f", χ: "h", ψ: "ps", ω: "o" };
  // folded Greek letter by letter; "υ" after α, ε and ο is the second half of a sound
  const roman = (folded) => folded.replace(/([αεο])υ/g, "$1u").replace(/\p{Script=Greek}/gu, (c) => ROMAN[c] ?? c);
  // One spelling for the ways one sound is written in Latin letters. Both sides go through it.
  const SOUNDS = [[/th/g, "þ"], [/ph/g, "f"], [/ch|kh/g, "h"], [/[cq]/g, "k"], [/x/g, "ks"], [/y(?=i)/g, "g"], [/y(?=[aeou])/g, "gi"],
    [/[yj]/g, "i"], [/w/g, "o"], [/ou/g, "u"], [/ei|oi/g, "i"], [/ai/g, "e"], [/a[uf]/g, "av"], [/e[uf]/g, "ev"],
    [/mp/g, "b"], [/nt/g, "d"], [/ng|gk|gh/g, "g"], [/dh/g, "d"], [/(\p{L})\1+/gu, "$1"]];
  const sounds = (latin) => SOUNDS.reduce((out, [from, to]) => out.replace(from, to), latin);
  // A Latin letter that Greek writers use for another sound too: h for η, x for χ, b for β.
  const READINGS = [[/x/g, "h"], [/b/g, "v"]];
  // Every h may be η, also in "th", "kh", "ph", "gh" and "dh", which are one sound or two ("dhmhtrhs",
  // "nikh"); not in "ch". So many of them are read both ways, those behind them the likelier one.
  const BOTH_WAYS = 3, ETA = /(?<!c)h/g;
  function readings(latin) {
    const count = 2 ** Math.min(BOTH_WAYS, latin.match(ETA)?.length ?? 0);
    const all = Array.from({ length: count }, (_, ways) => {
      let n = -1;
      return latin.replace(ETA, (h, at) => {
        n += 1;
        return (n < BOTH_WAYS ? (ways >> n) % 2 === 1 : !/[gkptd]/.test(latin[at - 1] ?? "")) ? "i" : h;
      });
    });
    return READINGS.reduce((forms, [from, to]) => [...new Set(forms.flatMap((one) => [one, one.replace(from, to)]))], all);
  }
  // What is searched for in names of the other script: as typed, and, when the last letter may be the
  // first of two that make one sound, also without it (and a "t" also as θ).
  function otherScript(wanted) {
    const greek = GREEK.test(wanted);
    if (greek === LATIN.test(wanted)) return null; // both scripts, or neither
    const forms = (greek ? [roman(wanted)] : readings(wanted)).flatMap((typed) => [typed,
      ...(typed.length > 2 && /[oaepcknmtgd]$/.test(typed) ? [typed.slice(0, -1)] : []),
      ...(typed.endsWith("t") ? [`${typed}h`] : [])].map(sounds));
    return { forms: [...new Set(forms)].map((form) => ({ form, words: wordsOf(form) })), greek };
  }

  // Every word typed starts a word of its own of the name.
  function wordsStart(typed, words) {
    const left = [...words];
    return [...typed].sort((a, b) => b.length - a.length).every((part) => {
      const at = left.findIndex((word) => word.startsWith(part));
      if (at >= 0) left.splice(at, 1);
      return at >= 0;
    });
  }

  // 0: the name starts so; 1: a later word of it does, or each word typed starts a word of it;
  // 2: the address starts so; 3: it is inside the name; 4: inside the address before its "@" (the
  // domain says nothing about a person, and "@example" may be plain text); -1: no match.
  // All folded; query and typed without apostrophes.
  function tierOf(query, typed, { names, words, address }) {
    if (query === "") return 0;
    if (names[0].startsWith(query)) return 0;
    if (names.some((one) => one.startsWith(query))) return 1;
    if (typed.length && wordsStart(typed, words)) return 1;
    if (address.startsWith(query)) return 2;
    if (names.some((one) => one.includes(query))) return 3;
    return address.split("@")[0].includes(query) ? 4 : -1;
  }

  const displayName = (contact) => plain(contact?.name)
    || plain(`${plain(contact?.firstName)} ${plain(contact?.lastName)}`) || plain(contact?.email);

  // What tierOf() reads of a name, its first and last part and the address, all folded.
  function keyed([name, first, last, email]) {
    const names = [name, first, last, `${first} ${last}`.trim(), `${last} ${first}`.trim()]
      .map(withoutApostrophes);
    // "O'Brien" is the word "obrien", and also "o" and "brien"
    const all = `${name} ${first} ${last}`;
    const words = [...new Set([...wordsOf(withoutApostrophes(all)), ...wordsOf(all)])];
    return { names, words, address: withoutApostrophes(email) };
  }

  // What a contact is searched by, worked out once for each contact object: typed (the letters of its
  // names), greek and latin (its Greek parts spelled in Latin letters, for a Latin query, and its
  // other parts spelled by sound, for a Greek one; null or none where there is no such part).
  const searched = new WeakMap();
  function keysOf(contact) {
    let keys = searched.get(contact);
    if (keys) return keys;
    const address = text(contact.email).trim().toLowerCase();
    const parts = [fold(displayName(contact)), fold(contact.firstName), fold(contact.lastName), fold(address)];
    const greek = [], some = parts.some((part) => GREEK.test(part));
    if (some) {
      const spell = (list) => keyed(list.map((part) => (GREEK.test(part) ? sounds(roman(part)) : "")));
      greek.push(spell(parts));
      // "Economou": a name that starts with οικ is written with an E too
      const other = parts.map((part) => part.replace(/(^|[ '-])οικ/g, "$1εκ"));
      if (other.some((part, i) => part !== parts[i])) greek.push(spell(other));
    }
    const latin = parts.some((part) => part && !GREEK.test(part))
      ? keyed(parts.map((part) => (GREEK.test(part) ? "" : sounds(part)))) : null;
    keys = { address, name: parts[0], typed: keyed(parts), greek, latin };
    searched.set(contact, keys);
    return keys;
  }
  // Works the keys out when the address books are read, so that no search has to.
  function prepare(contacts) {
    for (const contact of contacts) if (contact && typeof contact === "object") keysOf(contact);
  }

  // contacts: [{name, firstName, lastName, email}]. opts: recent (addresses, the last used first),
  // limit (8). Returns the matching contacts themselves, each address once: by how they match,
  // among equals the recently used ones first, then by name. A query match() would not give (too
  // long, or signs only) has no result.
  function rank(contacts, query, opts) {
    const asked = text(query);
    if (asked.length > MAX_QUERY) return [];
    const wanted = withoutApostrophes(fold(asked)).trim();
    if (wanted === "" && plain(asked) !== "") return [];
    const typed = wordsOf(wanted);
    const other = otherScript(wanted);
    const recent = new Map();
    for (const address of Array.isArray(opts?.recent) ? opts.recent : []) {
      const key = text(address).trim().toLowerCase();
      if (!recent.has(key)) recent.set(key, recent.size);
    }
    const limit = Number.isInteger(opts?.limit) && opts.limit > 0 ? opts.limit : 8;
    const found = [];
    for (const contact of Array.isArray(contacts) ? contacts : []) {
      if (!ADDRESS.test(text(contact?.email).trim())) continue; // html() would refuse it
      const keys = keysOf(contact), { address, name } = keys;
      let tier = tierOf(wanted, typed, keys.typed);
      // a match in the letters of the other script stands behind every match as typed
      if (tier < 0 && other) {
        for (const spelled of other.greek ? [keys.latin] : keys.greek) {
          if (!spelled) continue;
          for (const { form, words } of other.forms) {
            const at = tierOf(form, words, spelled);
            if (at >= 0 && (tier < 0 || at + 5 < tier)) tier = at + 5;
          }
        }
      }
      if (tier < 0) continue;
      found.push({ contact, address, name, tier, used: recent.get(address) ?? recent.size });
    }
    found.sort((a, b) => a.tier - b.tier || a.used - b.used
      || a.name.localeCompare(b.name) || a.address.localeCompare(b.address));
    const seen = new Set();
    return found.filter((item) => !seen.has(item.address) && seen.add(item.address))
      .slice(0, limit).map((item) => item.contact);
  }

  // Folded, without full stops: what stands before a first name, and after a whole name.
  const TITLES = new Set(["dr", "mr", "mrs", "ms", "prof", "δρ", "κ", "κα", "κοσ", "καθ"]);
  const SUFFIXES = new Set(["phd", "md", "msc", "bsc", "ma", "ba", "mba", "jr", "sr", "ii", "iii", "esq"]);

  // Words that start a family name of several words ("van der Test, Jan").
  const PARTICLES = new Set(["de", "da", "del", "della", "di", "van", "von", "der", "den", "la", "le",
    "bin", "al", "el"]);
  const isTitle = (word) => TITLES.has(fold(word).replace(/\.$/, ""));

  // The first name in a display name, a guess. A comma can stand in "Last, First" and in "First
  // Last, something": several words before it are a whole name, unless a particle starts them; one
  // word before it is the family name, unless a degree follows. Titles are skipped.
  function firstOf(name) {
    const [before, after = ""] = name.split(",", 2).map((part) => part.trim());
    const isSuffix = SUFFIXES.has(fold(after).replace(/[. ]/g, ""));
    const named = before.split(" ").filter((word) => word && !isTitle(word));
    const whole = named.length > 1 && !PARTICLES.has(fold(named[0]));
    const words = (after && !isSuffix && !whole ? after : before).split(" ").filter(Boolean);
    return words.find((word) => !word.endsWith(".") && !TITLES.has(fold(word))) || words[0] || "";
  }

  const escapeHtml = (text) => text.replace(/[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[c]);
  const link = (href, name) => `<a href="${escapeHtml(href)}">@${escapeHtml(name)}</a>`;

  // Characters that would end the address or add fields to a mailto: link are encoded. Controls, those
  // that turn the reading direction too, are in no address.
  const ADDRESS = /^[^\s\p{Cc}\p{Cf}<>()[\]\\,;:"@]+@[^\s\p{Cc}\p{Cf}<>()[\]\\,;:"@?#&=/%]+$/u;
  const mailto = (address) => "mailto:" + encodeURIComponent(address.toWellFormed())
    .replace(/%40/g, "@").replace(/%2B/g, "+");

  // The link of a mention, or null when the contact has no usable address. opts.form: "full"
  // (default) or "first".
  function html(contact, opts) {
    const address = text(contact?.email).trim();
    if (!ADDRESS.test(address)) return null;
    const full = displayName(contact);
    const first = opts?.form === "first" ? plain(contact.firstName) || firstOf(full) : "";
    return link(mailto(address), first || full);
  }

  const isMention = (element) => element?.nodeType === 1 && element.localName === "a"
    && /^mailto:/i.test(element.getAttribute("href") || "") && element.textContent.startsWith("@");

  // Backspace behind a mention: the HTML of the same link with the first name only, or null when
  // this is no mention or there is nothing to cut. opts.firstName: the contact's, when known; it is
  // taken whatever the order of the name in the link. Without it the first name is a guess.
  function shorten(element, opts) {
    if (!isMention(element)) return null;
    const name = plain(element.textContent.slice(1));
    const first = plain(opts?.firstName) || firstOf(name);
    return first.length < name.length && first ? link(element.getAttribute("href"), first) : null;
  }

  function addressOfLink(element) {
    const raw = element.getAttribute("href").slice("mailto:".length).split("?")[0];
    try {
      return decodeURIComponent(raw).toLowerCase();
    } catch (error) {
      if (!(error instanceof URIError)) throw error;
      return raw.toLowerCase();
    }
  }

  // The addresses mentioned in the writer's own text under `root`. Reads only. No tree: none.
  function mentionsIn(root) {
    if (typeof root?.querySelectorAll !== "function") return [];
    return [...root.querySelectorAll("a[href]")]
      .filter((element) => isMention(element) && !element.closest(CS.out.fenced))
      .map(addressOfLink);
  }

  const addressOfEntry = (entry) => {
    const line = entry.trim();
    const m = /<([^<>]*)>$/.exec(line);
    return (m ? m[1] : line).trim().toLowerCase();
  };
  const FIELDS = ["to", "cc", "bcc"];

  // before: {mentions, added}: the addresses mentioned before the change (mentionsIn) and the
  //         recipients that mentions put in, [{field: "to"|"cc"|"bcc", entry}], each entry as
  //         getComposeDetails() gave it after it was added.
  // after:  {mentions, to, cc, bcc}: the addresses mentioned now and the recipient fields now.
  // -> those of `added` whose last mention is gone and whose entry is still as it was. None when
  //    one of the three lists is not a list: a recipient is never taken out on broken data.
  function recipientsAfterDelete(before, after) {
    if (![before?.mentions, before?.added, after?.mentions].every(Array.isArray)) return [];
    const lower = (list) => new Set(list.map((address) => text(address).toLowerCase()));
    const was = lower(before.mentions), is = lower(after.mentions);
    const now = new Map(FIELDS.map((field) => [field, new Set([after[field]].flat())]));
    return before.added.filter((item) => {
      if (typeof item?.entry !== "string" || !now.get(item.field)?.has(item.entry)) return false;
      const address = addressOfEntry(item.entry);
      return was.has(address) && !is.has(address);
    });
  }

  CS.mention = { match, rank, prepare, html, shorten, mentionsIn, recipientsAfterDelete };
})((globalThis.CS = globalThis.CS || {}));
