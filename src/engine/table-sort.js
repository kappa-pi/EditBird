/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.tableSort: sorts the body rows of a detached <table> by one to three columns. Rows are moved
// as they are; nothing inside them changes. What cannot be sorted rightly is refused with a reason
// and the table stays as it was. The rules are listed in docs/table-sort.md.
// Needs engine/css-text.js, engine/output-rules.js, engine/table-model.js, engine/table.js and
// engine/table-style.js loaded first.
(function (CS) {
  "use strict";

  const M = CS.tableModel;
  const MAX_KEYS = 3;
  const TYPES = ["auto", "text", "number", "date"];
  const DIRECTIONS = ["asc", "desc"];
  const FORMATS = ["auto", "comma", "point"];
  const HEADERS = ["auto", true, false];
  // A longer text is no number and no date.
  const MAX_VALUE = 64;
  const REASONS = {
    value: "tableSortValue",
    "no-column": "tableSortNoColumn",
    "row-span": "tableSortRowSpan",
    "number-format": "tableSortNumberFormat",
    "date-order": "tableSortDateOrder",
  };
  // Elements whose text does not run on into the text beside them.
  const BLOCKS = new Set(["address", "blockquote", "caption", "div", "h1", "h2", "h3", "h4",
    "h5", "h6", "li", "ol", "p", "pre", "table", "td", "th", "tr", "ul"]);

  // ---- the text of a cell -----------------------------------------------------

  function textOf(cell) {
    if (!cell) return "";
    const parts = [];
    // A loop: the elements of a pasted cell can be thousands deep in each other.
    for (let node = cell.firstChild; node;) {
      let inside = null;
      if (node.nodeType === 3) parts.push(node.data);
      else if (node.nodeType === 1) {
        const tag = node.localName;
        if (tag === "br" || BLOCKS.has(tag)) parts.push(" ");
        if (tag !== "style" && tag !== "script") inside = node.firstChild;
      }
      if (inside) {
        node = inside;
        continue;
      }
      while (node !== cell && !node.nextSibling) {
        node = node.parentNode;
        if (node !== cell && BLOCKS.has(node.localName)) parts.push(" ");
      }
      node = node === cell ? null : node.nextSibling;
    }
    // Marks that are not seen do not count.
    return parts.join("").replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, "").replace(/\s+/g, " ")
      .trim();
  }

  // ---- numbers ----------------------------------------------------------------

  // What may stand before and after the digits: brackets, a sign, a currency and percent.
  const MARKS_FIRST = /^(?:[(+\-\u2212%€$£¥\s]|EUR|USD|GBP|CHF)+/i;
  const MARKS_LAST = /(?:[)%€$£¥\s]|EUR|USD|GBP|CHF|ευρώ)+$/i;
  const SHAPE = {
    comma: /^(?:(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?|,\d+)$/,
    point: /^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?|\.\d+)$/,
  };

  // The number a text is under each of the two decimal marks: { comma, point }, a member null when
  // the text is not written that way; null when it is no number at all.
  function numberOf(text) {
    if (text.length > MAX_VALUE) return null;
    const first = MARKS_FIRST.exec(text)?.[0] ?? "";
    let s = text.slice(first.length);
    const last = MARKS_LAST.exec(s)?.[0] ?? "";
    s = s.slice(0, s.length - last.length);
    // In brackets, as accounts write a negative amount. One sign or one pair of brackets.
    const brackets = first.split("(").length - 1;
    const signs = first.match(/[+\-\u2212]/g) ?? [];
    if (last.split(")").length - 1 !== brackets || brackets + signs.length > 1) return null;
    const negative = brackets === 1 || (signs.length === 1 && signs[0] !== "+");
    const percent = (first + last).includes("%");
    // Thousands written apart with a space or an apostrophe.
    if (/^\d{1,3}(?:([ '\u2019])\d{3})(?:\1\d{3})*(?:[.,]\d+)?$/.test(s)) {
      s = s.replace(/[ '\u2019]/g, "");
    }
    const make = (plain) => {
      const n = Number(plain) / (percent ? 100 : 1);
      return negative ? -n : n;
    };
    const comma = SHAPE.comma.test(s) ? make(s.replace(/\./g, "").replace(",", ".")) : null;
    const point = SHAPE.point.test(s) ? make(s.replace(/,/g, "")) : null;
    return comma === null && point === null ? null : { comma, point };
  }

  // The decimal mark of the column: { format, by } or null when the values disagree.
  function formatOf(numbers, option, language) {
    if (option !== "auto") return { format: option, by: "option" };
    let onlyComma = false;
    let onlyPoint = false;
    for (const n of numbers) {
      if (n.point === null) onlyComma = true;
      else if (n.comma === null) onlyPoint = true;
      // "1,5" reads in both ways only as a group of three: "1,500".
    }
    if (onlyComma && onlyPoint) return null;
    if (onlyComma) return { format: "comma", by: "values" };
    if (onlyPoint) return { format: "point", by: "values" };
    const mark = new Intl.NumberFormat(language).format(1.5);
    return { format: mark.includes(",") ? "comma" : "point", by: "language" };
  }

  // ---- dates ------------------------------------------------------------------

  const fold = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

  const MONTHS = new Map();
  [
    "january jan ιανουαριος ιανουαριου ιαν",
    "february feb φεβρουαριος φεβρουαριου φεβ φεβρ",
    "march mar μαρτιος μαρτιου μαρ μαρτ",
    "april apr απριλιος απριλιου απρ",
    "may μαιος μαιου μαι",
    "june jun ιουνιος ιουνιου ιουν",
    "july jul ιουλιος ιουλιου ιουλ",
    "august aug αυγουστος αυγουστου αυγ",
    "september sep sept σεπτεμβριος σεπτεμβριου σεπ σεπτ",
    "october oct οκτωβριος οκτωβριου οκτ",
    "november nov νοεμβριος νοεμβριου νοε νοεμ",
    "december dec δεκεμβριος δεκεμβριου δεκ",
  ].forEach((names, i) => names.split(" ").forEach((name) => MONTHS.set(fold(name), i + 1)));

  const WEEKDAY = new RegExp("^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|"
    + "wed|thu|fri|sat|sun|δευτερα|τριτη|τεταρτη|πεμπτη|παρασκευη|σαββατο|κυριακη|δευ|τρι|τετ|"
    + "πεμ|παρ|σαβ|κυρ)(?:\\.?,\\s*|\\.?\\s+)");
  const TIME = /(?:\s*,\s*|\s+|t)(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm|πμ|μμ|π\.μ\.|μ\.μ\.)?$/;
  const ISO = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/;
  const DAY_FIRST = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})$/;
  const NAMED = /^(\d{1,2})(?:st|nd|rd|th|ης|η)?(?:\s+|\s*[-.]\s*)(\p{L}+)\.?(?:\s*[-,]\s*|\s+)(\d{4}|\d{2})$/u;
  const MONTH_DAY = /^(\p{L}+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*,\s*|\s+)(\d{4})$/u;
  const MONTH_YEAR = /^(\p{L}+)\.?\s+(\d{4})$/u;

  // Two digits of a year, as spreadsheets read them.
  const yearOf = (text) => (text.length === 4 ? Number(text) : Number(text) + (Number(text) < 30 ? 2000 : 1900));

  function stamp(year, month, day, clock) {
    if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day);
    if (date.getUTCDate() !== day) return null;
    return date.getTime() + clock;
  }

  // The time of day of a match of TIME in milliseconds; null for no time of day.
  function clockOf(match) {
    let hour = Number(match[1]);
    const minute = Number(match[2]);
    const second = Number(match[3] ?? 0);
    const half = match[4]?.replace(/\./g, "");
    if (half) {
      if (hour < 1 || hour > 12) return null;
      hour = (hour % 12) + (half === "pm" || half === "μμ" ? 12 : 0);
    }
    if (hour > 23 || minute > 59 || second > 59) return null;
    return ((hour * 60 + minute) * 60 + second) * 1000;
  }

  // The time a text stands for; "swapped" when it is a date only with the month written first;
  // null for no date.
  function dateOf(text) {
    if (text.length > MAX_VALUE) return null;
    let s = fold(text).replace(WEEKDAY, "");
    let clock = 0;
    const time = TIME.exec(s);
    if (time) {
      clock = clockOf(time);
      if (clock === null) return null;
      s = s.slice(0, time.index);
    }
    let m = ISO.exec(s);
    if (m) return stamp(Number(m[1]), Number(m[3]), Number(m[4]), clock);
    m = DAY_FIRST.exec(s);
    if (m) {
      const year = yearOf(m[4]);
      const found = stamp(year, Number(m[3]), Number(m[1]), clock);
      if (found !== null) return found;
      return Number(m[3]) > 12 && stamp(year, Number(m[1]), Number(m[3]), 0) !== null ? "swapped" : null;
    }
    m = NAMED.exec(s);
    if (m) return stamp(yearOf(m[3]), MONTHS.get(m[2]) ?? 0, Number(m[1]), clock);
    m = MONTH_DAY.exec(s);
    if (m) return stamp(Number(m[3]), MONTHS.get(m[1]) ?? 0, Number(m[2]), clock);
    m = MONTH_YEAR.exec(s);
    return m ? stamp(Number(m[2]), MONTHS.get(m[1]) ?? 0, 1, clock) : null;
  }

  // ---- the keys of a column ----------------------------------------------------

  // Whether a column guessed by itself is of a type: at least 80 % of its filled cells read so.
  // A few words between numbers ("n/a") do not make a text of the column.
  const isMost = (read, filled) => filled > 0 && read * 5 >= filled * 4;

  // texts: one for every row of the table that is sorted. Answers { type, format, by, values,
  // unread, empty } or { reason }. A value is null for an empty cell and undefined for a text
  // that cannot be read as the type of the column.
  function readColumn(texts, type, option, language) {
    const filled = texts.filter((t) => t !== "");
    const out = { type, format: null, by: null, empty: texts.length - filled.length, unread: 0 };
    let numbers = null;
    let dates = null;
    if (type === "number" || type === "auto") {
      numbers = texts.map((t) => (t === "" ? null : numberOf(t)));
      const read = numbers.filter((n) => n && (option === "auto" || n[option] !== null)).length;
      if (type === "auto" && isMost(read, filled.length)) out.type = "number";
    }
    if (type === "date" || (type === "auto" && out.type === "auto")) {
      dates = texts.map((t) => (t === "" ? null : dateOf(t)));
      const read = dates.filter((d) => d !== null).length;
      if (type === "auto" && isMost(read, filled.length)) out.type = "date";
    }
    if (out.type === "auto") out.type = "text";

    if (out.type === "number") {
      const read = numbers.filter(Boolean);
      const found = formatOf(read, option, language);
      if (!found) return { reason: "number-format" };
      out.format = found.format;
      out.by = found.by;
      out.values = texts.map((t, i) => (t === "" ? null : numbers[i]?.[found.format] ?? undefined));
    } else if (out.type === "date") {
      if (dates.includes("swapped")) return { reason: "date-order" };
      out.values = texts.map((t, i) => (t === "" ? null : dates[i] ?? undefined));
    } else {
      out.values = texts.map((t) => (t === "" ? null : t));
    }
    out.unread = out.values.filter((v) => v === undefined).length;
    return out;
  }

  // Cells that can be read come first, then those that cannot, by their text, then empty ones,
  // in both directions.
  function comparer(column, collator) {
    const { values, texts, sign } = column;
    const rank = (v) => (v === null ? 2 : v === undefined ? 1 : 0);
    return (a, b) => {
      const x = values[a];
      const y = values[b];
      const ranks = rank(x) - rank(y);
      if (ranks !== 0) return ranks;
      if (x === null) return 0;
      if (x === undefined) return sign * collator.compare(texts[a], texts[b]);
      if (column.type === "text") return sign * collator.compare(x, y);
      return sign * (x < y ? -1 : x > y ? 1 : 0);
    };
  }

  // ---- the rows ----------------------------------------------------------------

  const isHeading = (tr) => {
    const cells = Array.from(tr.children).filter((c) => c.localName === "td" || c.localName === "th");
    return cells.length > 0 && cells.every((c) => c.localName === "th");
  };

  // For every row of the model, why it stays where it is: "header", "total" or null.
  // header: "auto" keeps the rows of th cells, true the first row as well, false none of them.
  function fixedRows(model, header, headerRows) {
    const style = CS.table.style.read(model.table);
    const last = model.rowCount - 1;
    return model.trs.map((tr, row) => {
      const group = tr.parentNode.localName;
      if (group === "thead") return "header";
      if (group === "tfoot" || (style?.total && row === last && row > 0)) return "total";
      if (headerRows !== undefined) return row < headerRows ? "header" : null;
      if (header === false) return null;
      return isHeading(tr) || (header === true && row === 0) ? "header" : null;
    });
  }

  // Runs of rows that may change places: neighbours in one row group.
  function runsOf(model, fixed) {
    const runs = [];
    let run = null;
    model.trs.forEach((tr, row) => {
      if (fixed[row]) {
        run = null;
        return;
      }
      if (!run || model.trs[row - 1].parentNode !== tr.parentNode) runs.push(run = []);
      run.push(row);
    });
    return runs;
  }

  // Whether a cell ties a row that would move to another row.
  function spansRows(model, fixed) {
    return model.cells.some((c) => {
      if (!c.el) return false;
      // As written too: a span cut short at the end of its group would show after a move.
      const written = parseInt(c.el.getAttribute("rowspan"), 10);
      if (!fixed[c.row] && (written === 0 || written > 1)) return true;
      for (let row = c.row; c.rowspan > 1 && row < c.row + c.rowspan; row += 1) {
        if (!fixed[row]) return true;
      }
      return false;
    });
  }

  // Puts the rows of `order` where those of `run` are; what stands between rows stays.
  function move(trs, run, order) {
    const places = run.map((row) => {
      const mark = trs[row].ownerDocument.createTextNode("");
      trs[row].parentNode.insertBefore(mark, trs[row]);
      return mark;
    });
    order.forEach((row, i) => places[i].parentNode.insertBefore(trs[row], places[i]));
    for (const mark of places) mark.remove();
  }

  // ---- sort --------------------------------------------------------------------

  const refuse = (reason, column) => ({
    ok: false, reason, key: REASONS[reason], ...(column === undefined ? {} : { column }),
  });

  function keysOf(by) {
    if (!Array.isArray(by) || by.length < 1 || by.length > MAX_KEYS) return null;
    const keys = by.map((entry) => ({
      column: entry?.column,
      direction: entry?.direction ?? "asc",
      type: entry?.type ?? "auto",
    }));
    return keys.every((k) => Number.isInteger(k.column) && DIRECTIONS.includes(k.direction)
      && TYPES.includes(k.type)) ? keys : null;
  }

  function collatorOf(language) {
    try {
      // "accent": letters with other accents differ, upper and lower case do not.
      return new Intl.Collator(language, { sensitivity: "accent" });
    } catch {
      return null;
    }
  }

  // opts: { by: [{ column, direction: "asc" | "desc", type: "auto" | "text" | "number" | "date" }],
  // header: "auto" | true | false, or headerRows: how many rows at the top stay,
  // numberFormat: "auto" | "comma" | "point", language }. Answers
  // { ok, reason, key, rows, moved, header, total, styled, columns }.
  function sort(table, opts) {
    const { by, header = "auto", headerRows, numberFormat = "auto", language = "en" } = opts ?? {};
    const keys = keysOf(by);
    const collator = typeof language === "string" ? collatorOf(language) : null;
    if (table?.localName !== "table" || !keys || !collator || !FORMATS.includes(numberFormat)
        || !HEADERS.includes(header) || (headerRows !== undefined
          && !(header === "auto" && Number.isInteger(headerRows) && headerRows >= 0))) {
      return refuse("value");
    }
    const model = M.read(table);
    const missing = keys.find((k) => k.column < 0 || k.column >= model.colCount);
    if (missing) return refuse("no-column", missing.column);
    const fixed = fixedRows(model, header, headerRows);
    if (spansRows(model, fixed)) return refuse("row-span");

    const runs = runsOf(model, fixed);
    const rows = runs.flat();
    const columns = [];
    for (const key of keys) {
      const texts = rows.map((row) => textOf(model.grid[row][key.column].el));
      const read = readColumn(texts, key.type, numberFormat, language);
      if (read.reason) return refuse(read.reason, key.column);
      columns.push({ ...read, texts, column: key.column, sign: key.direction === "desc" ? -1 : 1 });
    }

    const comparers = columns.map((column) => comparer(column, collator));
    const at = new Map(rows.map((row, i) => [row, i]));
    const compare = (a, b) => {
      for (const by1 of comparers) {
        const found = by1(at.get(a), at.get(b));
        if (found !== 0) return found;
      }
      return a - b;
    };
    let moved = 0;
    for (const run of runs) {
      const order = [...run].sort(compare);
      const changed = order.filter((row, i) => row !== run[i]).length;
      if (changed > 0) move(model.trs, run, order);
      moved += changed;
    }
    return {
      ok: true,
      reason: null,
      key: null,
      rows: rows.length,
      moved,
      header: fixed.filter((why) => why === "header").length,
      total: fixed.filter((why) => why === "total").length,
      // The table has a table style: the caller lays it out again.
      styled: CS.table.style.read(table) !== null,
      columns: columns.map(({ column, type, format, by: how, unread, empty }) =>
        ({ column, type, format, by: how, unread, empty })),
    };
  }

  CS.tableSort = { sort, MAX_KEYS };
})((globalThis.CS = globalThis.CS || {}));
