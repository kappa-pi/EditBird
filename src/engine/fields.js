/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.fields: {{name}} placeholders in blocks and templates. A value is only ever set as the data
// of a text node or as an attribute value, so it never becomes markup. The result of fill() has to
// pass the sanitiser before it goes into a message: CS.blocks.toInsert() does that. Nothing here
// throws: HTML that is nested too deep or has too many tags is refused before it is parsed.
// The rules are listed in docs/blocks.md.
(function (CS) {
  "use strict";

  const MAX_VALUE = 10000;
  // All values that one fill() puts in, in characters.
  const MAX_ADDED = 1000000;
  const MAX_RECIPIENTS = 1000;
  // What a piece of HTML may have: elements inside each other, tags, the sum of the depths at which
  // the tags stand, and attributes of one tag.
  const MAX_DEPTH = 500;
  const MAX_TAGS = 10000;
  const MAX_DEPTHS = 300000;
  const MAX_ATTRIBUTES = 500;
  // The tags it may have when it holds raw text and <svg>, <math> or <select>, in which raw text is
  // read in another way.
  const MAX_FOREIGN_TAGS = 200;
  const BUILT_IN = Object.freeze([
    "date", "time", "to.firstName", "to.fullName", "to.address", "to.all", "sender.name", "subject",
  ]);

  // "\{{" is a literal "{{"; else a name between the braces.
  const TOKEN = /\\\{\{|\{\{[ \t\u00a0]*(\p{L}[\p{L}\p{N}_.-]{0,59})[ \t\u00a0]*\}\}/gu;
  // Attributes that take a value. style, class and src stay as written.
  const ATTRIBUTES = ["href", "alt", "title"];
  // Text on the two sides of these does not form one placeholder.
  const BREAKS = new Set([
    "address", "blockquote", "br", "caption", "center", "dd", "div", "dl", "dt", "h1", "h2", "h3",
    "h4", "h5", "h6", "hr", "img", "li", "ol", "p", "pre", "table", "tbody", "td", "tfoot", "th",
    "thead", "tr", "ul",
  ]);
  // Elements whose content is raw text: no tags for the parser, no place for a value.
  const RAW = new Set(["iframe", "noembed", "noframes", "script", "style", "textarea", "title", "xmp"]);
  // Elements that have no content, or that the next one of their kind closes.
  const FLAT = new Set([
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source",
    "track", "wbr", "colgroup", "dd", "dt", "li", "option", "p", "tbody", "td", "tfoot", "th",
    "thead", "tr",
  ]);
  // Elements that stand for more than one level with the rows, cells and items in them.
  const LEVELS = new Map([["table", 4], ["ul", 2], ["ol", 2], ["dl", 2]]);
  // Elements the parser opens again in every following block when they are not closed.
  const FORMATTING = new Set([
    "a", "b", "big", "code", "em", "font", "i", "nobr", "s", "small", "strike", "strong", "tt", "u",
  ]);
  const TITLES = /^(?:mr|mrs|ms|miss|mx|dr|prof|eng|sir|\u03ba|\u03ba\u03b1|\u03b4\u03c1)\.?$/iu;
  // What may follow a comma without being a first name, without dots and in capitals.
  const DEGREES = new Set(["JR", "SR", "II", "III", "IV", "PHD", "MD", "MSC", "BSC", "MBA", "ESQ"]);
  const COMPANIES = new Set([
    "INC", "INCORPORATED", "LTD", "LIMITED", "LLC", "LLP", "LP", "PLC", "CORP", "CORPORATION", "CO",
    "COMPANY", "GMBH", "AG", "KG", "SA", "AE", "SAS", "SARL", "SRL", "SPA", "BV", "NV", "AB", "OY",
    "\u0391\u0395", "\u0395\u03a0\u0395", "\u0399\u039a\u0395", "\u039f\u0395", "\u0395\u0395",
  ]);
  const STYLES = ["full", "long", "medium", "short"];

  // Any value as text; "" for one that cannot be read.
  function safeText(value) {
    try {
      return String(value ?? "");
    } catch {
      return "";
    }
  }

  // ---- HTML that is safe to parse ----------------------------------------------

  const isBlank = (c) => c === " " || c === "\n" || c === "\t" || c === "\r" || c === "\f";

  // Reads the attributes of a tag from `at`: { end, count }, end the place behind ">". null when
  // the tag does not end, so that the parser drops it with all that follows.
  function readTag(html, at) {
    let i = at;
    let count = 0;
    while (i < html.length) {
      while (isBlank(html[i]) || html[i] === "/") i += 1;
      if (html[i] === ">") return { end: i + 1, count };
      count += 1;
      // A "=" at the start belongs to the name.
      i += 1;
      while (i < html.length && !isBlank(html[i]) && !"/>=".includes(html[i])) i += 1;
      while (isBlank(html[i])) i += 1;
      if (html[i] !== "=") continue;
      i += 1;
      while (isBlank(html[i])) i += 1;
      if (html[i] === "\"" || html[i] === "'") {
        i = html.indexOf(html[i], i + 1);
        if (i < 0) return null;
        i += 1;
      } else {
        while (i < html.length && !isBlank(html[i]) && html[i] !== ">") i += 1;
      }
    }
    return null;
  }

  // The place behind and before what `mark` finds from `at` on, or the end.
  function after(html, at, mark) {
    mark.lastIndex = at;
    return mark.test(html) ? mark.lastIndex : html.length;
  }
  function before(html, at, mark) {
    mark.lastIndex = at;
    return mark.exec(html)?.index ?? html.length;
  }

  // Why this HTML must not be parsed: "too-deep" or "too-large"; null when it may be. Reads the
  // text once, without a parser: with deep nesting the work of a parser grows with the square.
  function checkHtml(value) {
    const html = safeText(value);
    if (/<(?:svg|math|select)/i.test(html) && /<(?:iframe|noembed|noframes|script|style|textarea|title|xmp|!\[)/i.test(html)) {
      let tags = 0;
      for (let at = html.indexOf("<"); at >= 0; at = html.indexOf("<", at + 1)) {
        tags += 1;
        if (tags > MAX_FOREIGN_TAGS) return "too-large";
      }
    }
    const open = new Map();
    let depth = 0;
    let formatting = 0;
    let made = 0;
    let depths = 0;
    const name = /[a-z][^ \t\n\f\r/>]*/iy;
    for (let at = html.indexOf("<"); at >= 0; at = html.indexOf("<", at)) {
      if (html.startsWith("<!--", at)) {
        at = after(html, at + 2, /--!?>/g);
        continue;
      }
      const closing = html[at + 1] === "/";
      name.lastIndex = at + (closing ? 2 : 1);
      const found = name.exec(html);
      if (!found) {
        at = /[!?/]/.test(html[at + 1] ?? "") ? after(html, at + 1, />/g) : at + 1;
        continue;
      }
      const tag = readTag(html, name.lastIndex);
      if (!tag) return null;
      at = tag.end;
      if (tag.count > MAX_ATTRIBUTES) return "too-large";
      const element = found[0].slice(0, 20).toLowerCase();
      const count = open.get(element) ?? 0;
      if (closing) {
        if (count === 0) continue;
        open.set(element, count - 1);
        depth -= LEVELS.get(element) ?? 1;
        if (FORMATTING.has(element)) formatting -= 1;
        continue;
      }
      made += 1 + formatting;
      depths += depth;
      if (made > MAX_TAGS) return "too-large";
      if (depths > MAX_DEPTHS) return "too-deep";
      if (RAW.has(element)) at = before(html, at, new RegExp(`</${element}[ \\t\\n\\f\\r/>]`, "gi"));
      else if (!FLAT.has(element)) {
        open.set(element, count + 1);
        depth += LEVELS.get(element) ?? 1;
        if (FORMATTING.has(element)) formatting += 1;
        if (depth > MAX_DEPTH) return "too-deep";
      }
    }
    return null;
  }

  function isTooDeep(root) {
    let depth = 0;
    let node = root;
    while (node) {
      if (node.firstChild) {
        depth += 1;
        if (depth > MAX_DEPTH) return true;
        node = node.firstChild;
        continue;
      }
      while (node !== root && !node.nextSibling) {
        node = node.parentNode;
        depth -= 1;
      }
      node = node === root ? null : node.nextSibling;
    }
    return false;
  }

  // The body of a piece of HTML: { reason, body }, body null when there is a reason: "no-window",
  // "too-deep" or "too-large". opts: { window }.
  function parse(html, opts) {
    const window = opts?.window;
    if (typeof window?.DOMParser !== "function") return { reason: "no-window", body: null };
    const reason = checkHtml(html);
    if (reason) return { reason, body: null };
    const { body } = new window.DOMParser().parseFromString(`<!DOCTYPE html><body>${safeText(html)}`, "text/html");
    return isTooDeep(body) ? { reason: "too-deep", body: null } : { reason: null, body };
  }

  // ---- values --------------------------------------------------------------------

  // A value as one line of well formed text.
  function plain(value) {
    return safeText(value).slice(0, MAX_VALUE)
      .replace(/\r\n?|[\n\t\u2028\u2029]/g, " ")
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "")
      .replace(/\p{Surrogate}/gu, "\ufffd");
  }

  const valueOf = (values, name) => {
    if (!values || !Object.hasOwn(values, name)) return null;
    const value = values[name];
    return typeof value === "string" || Number.isFinite(value) ? plain(value) : null;
  };

  // What one filling has done so far. left is below 0 when a value did not fit any more.
  const newTally = () => ({ unknown: new Set(), filled: 0, left: MAX_ADDED });

  // The text for a placeholder, or null: it stays as written and is listed. form() makes the value
  // fit its place, or answers null.
  function take(name, values, tally, form = (value) => value) {
    const value = tally.left < 0 ? null : valueOf(values, name);
    const text = value === null ? null : form(value);
    if (text !== null) tally.left -= text.length;
    if (text === null || tally.left < 0) {
      tally.unknown.add(name);
      return null;
    }
    tally.filled += 1;
    return text;
  }

  // ---- placeholders ----------------------------------------------------------------

  // Runs of text nodes in which a placeholder may be split by formatting.
  function runsOf(root) {
    const runs = [[]];
    const cut = () => {
      if (runs.at(-1).length) runs.push([]);
    };
    const walk = (node) => {
      for (let child = node.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 3) runs.at(-1).push(child);
        else if (child.nodeType === 1 && !RAW.has(child.localName)) {
          const breaks = BREAKS.has(child.localName);
          if (breaks) cut();
          walk(child);
          if (breaks) cut();
        }
      }
    };
    walk(root);
    return runs.filter((run) => run.length);
  }

  const joinedText = (run) => run.map((node) => node.data).join("");

  // Puts text in place of parts of a run. parts: [{ from, to, text }] in order, places in the
  // joined text; the new text goes into the node in which the part starts.
  function replaceParts(run, text, parts) {
    let start = 0;
    let next = 0;
    for (const node of run) {
      const end = start + node.data.length;
      let at = start;
      let out = "";
      while (next < parts.length && parts[next].from < end) {
        const part = parts[next];
        if (part.from >= start) out += text.slice(at, part.from) + part.text;
        at = Math.min(part.to, end);
        if (part.to > end) break;
        next += 1;
      }
      out += text.slice(at, end);
      if (out !== node.data) node.data = out;
      start = end;
    }
  }

  // The placeholders of a piece of HTML, each name once: [{ name, count, builtIn }]. opts:
  // { window }. An empty list when the HTML is refused.
  function list(html, opts) {
    const { body } = parse(html, opts);
    if (!body) return [];
    const counts = new Map();
    const count = (text) => {
      for (const m of text.matchAll(TOKEN)) if (m[1]) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
    };
    for (const run of runsOf(body)) count(joinedText(run));
    for (const element of body.querySelectorAll("*")) {
      for (const name of ATTRIBUTES) count(element.getAttribute(name) ?? "");
    }
    return [...counts].map(([name, n]) => ({ name, count: n, builtIn: BUILT_IN.includes(name) }));
  }

  // A value that is a whole address: http, https, mailto or tel. A space in it is encoded behind
  // the host, and left out of a telephone number. null for any other value.
  function wholeAddress(value) {
    if (/["<>\\]/.test(value)) return null;
    if (/^tel:/i.test(value)) {
      const number = value.replace(/\s+/g, "");
      return number.length > 4 ? number : null;
    }
    const m = /^(https?:\/\/[^\s/?#]+|mailto:[^\s?]+)(?:$|([/?#].*)$)/i.exec(value);
    return m ? m[1] + (m[2] ?? "").replace(/\s/g, encodeURIComponent) : null;
  }

  // An address: a placeholder at its start must give a whole safe address, one further on is
  // percent encoded. What cannot be done safely stays as written.
  function fillAddress(address, values, tally) {
    return address.replace(TOKEN, (found, name, at) => {
      if (!name) return "{{";
      const form = at === 0 ? wholeAddress : (value) => encodeURIComponent(value).replace(/%40/g, "@");
      return take(name, values, tally, form) ?? found;
    });
  }

  const fillLine = (text, values, tally) => text
    .replace(TOKEN, (found, name) => (name ? take(name, values, tally) ?? found : "{{"));

  // { ok, reason, html, unknown, filled }: unknown lists the names that stay as written. HTML that
  // is refused comes back as it was. opts: { window }. To be used once on a text: "\{{" is "{{"
  // after it, which a second fill() would take for a placeholder.
  function fill(html, values, opts) {
    const { reason, body } = parse(html, opts);
    if (!body) return { ok: false, reason, html: safeText(html), unknown: [], filled: 0 };
    const tally = newTally();
    for (const element of body.querySelectorAll("*")) {
      for (const name of ATTRIBUTES) {
        const old = element.getAttribute(name);
        if (old === null || !old.includes("{{")) continue;
        const next = (name === "href" ? fillAddress : fillLine)(old, values, tally);
        if (next !== old) element.setAttribute(name, next);
      }
    }
    for (const run of runsOf(body)) {
      const text = joinedText(run);
      const parts = [];
      for (const m of text.matchAll(TOKEN)) {
        const value = m[1] ? take(m[1], values, tally) : "{{";
        if (value !== null) parts.push({ from: m.index, to: m.index + m[0].length, text: value });
      }
      replaceParts(run, text, parts);
    }
    return { ok: true, reason: null, html: body.innerHTML, unknown: [...tally.unknown], filled: tally.filled };
  }

  // The same HTML with "\" before all that fill() would change, so that fill() gives it back:
  // { ok, reason, html }. opts: { window }.
  function escape(html, opts) {
    const { reason, body } = parse(html, opts);
    if (!body) return { ok: false, reason, html: safeText(html) };
    for (const element of body.querySelectorAll("*")) {
      for (const name of ATTRIBUTES) {
        const old = element.getAttribute(name);
        if (old?.includes("{{")) element.setAttribute(name, old.replace(TOKEN, "\\$&"));
      }
    }
    for (const run of runsOf(body)) {
      const text = joinedText(run);
      replaceParts(run, text, [...text.matchAll(TOKEN)].map((m) => ({ from: m.index, to: m.index, text: "\\" })));
    }
    return { ok: true, reason: null, html: body.innerHTML };
  }

  // The same as fill() for a plain line, such as the subject of a template: { text, unknown }.
  function fillText(text, values) {
    const tally = newTally();
    const out = fillLine(safeText(text), values, tally);
    return { text: out, unknown: [...tally.unknown] };
  }

  // ---- built-in fields ----------------------------------------------------------------

  // "Name <address>", "address" or "name", as getComposeDetails gives recipients: { name, address }.
  // null for what is no text, such as a contact or a list given by its id.
  function parseMailbox(entry) {
    if (typeof entry !== "string") return null;
    const text = plain(entry).trim();
    if (text === "") return null;
    const angle = /^(.*)<([^<>]*)>$/.exec(text);
    let name = angle ? angle[1].trim() : "";
    let address = angle ? angle[2].trim() : "";
    if (!angle) {
      if (/^[^\s"<>]+@[^\s"<>]+$/.test(text)) address = text;
      else name = text;
    }
    const quoted = /^"(.*)"$/.exec(name);
    if (quoted) name = quoted[1].replace(/\\(.)/g, "$1").trim();
    const single = /^'(.+)'$/.exec(name);
    if (single) name = single[1].trim();
    // A name that is the address says nothing.
    if (name.toLowerCase() === address.toLowerCase()) name = "";
    return { name, address };
  }

  // The recipients of one string. A comma parts two of them when it stands outside quotes and
  // angle brackets, behind an address: "Doe, Jane <jane@example.com>" is one.
  function splitRecipients(entry) {
    if (typeof entry !== "string") return [];
    const text = plain(entry);
    const out = [];
    let start = 0;
    let inQuotes = false;
    let inAngle = false;
    let hasAddress = false;
    for (let i = 0; i < text.length; i += 1) {
      const c = text[i];
      if (c === "\\" && inQuotes) i += 1;
      else if (c === "\"") inQuotes = !inQuotes;
      else if (inQuotes) continue;
      else if (c === "<" || c === ">") inAngle = c === "<";
      else if (c === "@") hasAddress = true;
      else if (c === "," && !inAngle && hasAddress) {
        out.push(text.slice(start, i));
        start = i + 1;
        hasAddress = false;
      }
    }
    out.push(text.slice(start));
    return out;
  }

  const bare = (word) => word.replace(/[.\s]/g, "").toUpperCase();

  // The parts of a name: "Doe, Jane, PhD (ACME)" gives { words: ["Doe", "Jane"], tail: ", PhD
  // (ACME)" }; words has one entry when there is nothing to turn round.
  function partsOf(name) {
    const open = name.endsWith(")") ? name.lastIndexOf("(") : -1;
    let tail = open > 0 ? ` ${name.slice(open)}` : "";
    const words = (open > 0 ? name.slice(0, open) : name).split(",").map((word) => word.trim());
    const company = words.length > 1 && COMPANIES.has(bare(words.at(-1)));
    while (!company && words.length > 1 && DEGREES.has(bare(words.at(-1)))) tail = `, ${words.pop()}${tail}`;
    return { words, tail, company, turned: !company && words.length === 2 && words.every(Boolean) };
  }

  // The full name in reading order: "Doe, Jane" is written "Jane Doe", "ACME, Inc." stays.
  function fullName(name) {
    const { words, tail, turned } = partsOf(name);
    return turned ? `${words[1]} ${words[0]}${tail}` : name;
  }

  // The first name; the whole name of a company.
  function firstName(name) {
    const { words, company, turned } = partsOf(name);
    if (company) return name;
    const list = (turned ? words[1] : words[0]).split(/\s+/).filter(Boolean);
    while (list.length > 1 && TITLES.test(list[0])) list.shift();
    return list[0] ?? "";
  }

  // Date or time in the locale and time zone asked for. One that is not known gives way to that of
  // the reader, the other one is kept.
  function format(date, { locale, timeZone }, style) {
    for (const [language, zone] of [[locale, timeZone], [undefined, timeZone], [locale, undefined], []]) {
      try {
        return new Intl.DateTimeFormat(language || undefined, { ...style, timeZone: zone || undefined }).format(date);
      } catch {
        // The next one.
      }
    }
    return "";
  }

  // The time to show; undefined and null are now, what is no time gives NaN.
  function timeOf(now) {
    if (now === undefined || now === null) return Date.now();
    return typeof now === "number" || typeof now === "string" || now instanceof Date ? new Date(now).getTime() : Number.NaN;
  }

  // The values of the built-in fields that are known; the others are left out, so their
  // placeholders stay. context: { to: [], from, subject }, as getComposeDetails gives them.
  // opts: { now, locale, timeZone, dateStyle, timeStyle }.
  function values(context, opts) {
    const from = context ?? {};
    const given = opts ?? {};
    const out = {};
    const set = (name, value) => {
      if (value) out[name] = plain(value);
    };
    const now = timeOf(given.now);
    if (!Number.isNaN(now)) {
      const styleOf = (value, other) => (STYLES.includes(value) ? value : other);
      set("date", format(now, given, { dateStyle: styleOf(given.dateStyle, "long") }));
      set("time", format(now, given, { timeStyle: styleOf(given.timeStyle, "short") }));
    }
    const to = (Array.isArray(from.to) ? from.to.slice(0, MAX_RECIPIENTS) : [from.to])
      .flatMap(splitRecipients).slice(0, MAX_RECIPIENTS).map(parseMailbox).filter(Boolean);
    if (to.length) {
      set("to.fullName", fullName(to[0].name));
      set("to.firstName", firstName(to[0].name));
      set("to.address", to[0].address);
      set("to.all", to.map((one) => fullName(one.name) || one.address).join(", "));
    }
    const sender = parseMailbox(from.from);
    if (sender) set("sender.name", fullName(sender.name));
    if (typeof from.subject === "string") set("subject", from.subject);
    return out;
  }

  CS.fields = {
    BUILT_IN,
    checkHtml,
    parse,
    list,
    fill,
    escape,
    fillText,
    values,
    parseMailbox,
  };
})((globalThis.CS = globalThis.CS || {}));
