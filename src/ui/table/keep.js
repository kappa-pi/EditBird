/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Only what an action is about changes. The engine brings the whole table into one form before
// every operation (CS.table.normalize); here everything that the action itself did not change
// goes back to what the message had, byte for byte: tags, attributes, hidden rows, classes.
// How: the table before (`was`), the same in the engine's form (`plain`), and the engine's result.
// A tag gets the difference between the last two on top of what it was. In the end the engine's
// form of the outcome must be the engine's result again; where it is not, the difference goes on
// the cell. New cells are written in the form every mail program shows, see safe.js.

import { makeSafe } from "./safe.js";

const CS = () => globalThis.CS;
const MARK = "data-tw-mark";
const SIDES = ["top", "right", "bottom", "left"];
const BORDER = /^border(-(top|right|bottom|left))?(-(width|style|color))?$/;
const isCell = (el) => el.localName === "td" || el.localName === "th";
const isCol = (el) => el.localName === "col" || el.localName === "colgroup";
const isBare = (el) => !el.firstElementChild && /^[ \t\r\n\f]*$/.test(el.textContent);

// The elements of a table itself, in order; not those of a table inside a cell.
function ownElements(table) {
  const out = [table];
  for (const child of table.children) {
    out.push(child);
    if (child.localName === "caption") continue;
    if (child.localName === "tr") {
      out.push(...Array.from(child.children).filter(isCell));
      continue;
    }
    for (const inner of child.children) {
      out.push(inner);
      if (inner.localName === "tr") out.push(...Array.from(inner.children).filter(isCell));
    }
  }
  return out;
}

// What a tag says, one entry for each thing an action can change. Many cells say the same, and
// reading a style is what costs the time. Nobody changes a Map that this gives.
const read = new Map();
function factsOf(el) {
  const M = CS().tableModel;
  const key = Array.from(el.attributes, (a) => (a.name === MARK ? "" : `${a.name}=${a.value}`)).join("\n");
  if (read.has(key)) return read.get(key);
  const facts = new Map();
  if (read.size > 1000) read.clear();
  read.set(key, facts);
  for (const { name, value } of el.attributes) {
    if (name !== "style" && name !== MARK) facts.set(`attr ${name}`, value);
  }
  const text = M.styleOf(el);
  if (text === "") return facts;
  for (const { name, value } of CS().cssText.parseDecls(text)) {
    if (name.startsWith("mso-") || BORDER.test(name)) continue;
    if (name === "padding") {
      const parts = CS().cssText.splitValue(value);
      SIDES.forEach((side, i) => facts.set(`pad ${side}`, parts[i] ?? parts[i - 2] ?? parts[0]));
    } else if (/^padding-(top|right|bottom|left)$/.test(name)) facts.set(`pad ${name.slice(8)}`, value);
    else facts.set(`css ${name}`, value);
  }
  for (const [side, border] of Object.entries(M.sidesOf(el))) {
    if (border) facts.set(`line ${side}`, M.formatBorder(border));
  }
  return facts;
}

function difference(from, to) {
  const out = new Map();
  for (const [key, value] of to) if (from.get(key) !== value) out.set(key, value);
  for (const key of from.keys()) if (!to.has(key)) out.set(key, null);
  return out;
}

// What Word writes beside a value and would show in its place.
const SHADOWS = [
  [/^line /, /^mso-border/], [/^pad /, /^mso-padding/],
  [/^(css background|attr bgcolor)/, /^mso-(shading|pattern|background)/],
  [/^(css|attr) width/, /^mso-width/], [/^(css|attr) height/, /^mso-height/],
];

function dropShadows(el, keys) {
  const M = CS().tableModel;
  const gone = SHADOWS.filter(([key]) => keys.some((k) => key.test(k))).map(([, name]) => name);
  if (gone.length === 0 || !/mso-/i.test(M.styleOf(el))) return;
  const names = CS().cssText.parseDecls(M.styleOf(el)).map((d) => d.name)
    .filter((name) => gone.some((pattern) => pattern.test(name)));
  if (names.length > 0) M.setStyle(el, Object.fromEntries(names.map((name) => [name, null])));
}

// Puts a difference on a tag; `whole` are all the facts it comes from.
function putOn(el, changes, whole) {
  const M = CS().tableModel;
  const css = {};
  const lines = {};
  for (const [key, value] of changes) {
    const at = key.indexOf(" ");
    const [kind, name] = [key.slice(0, at), key.slice(at + 1)];
    if (kind === "attr") {
      if (value === null) el.removeAttribute(name);
      else el.setAttribute(name, value);
    } else if (kind === "line") {
      lines[name] = value === null ? null : M.sidesOfText(`border: ${value}`).top;
    } else if (kind === "css") {
      if (/^background/.test(name)) css.background = null;
      css[name] = value;
    }
  }
  if ([...changes.keys()].some((key) => key.startsWith("pad "))) {
    const four = SIDES.map((side) => whole.get(`pad ${side}`) ?? null);
    for (const side of SIDES) css[`padding-${side}`] = null;
    css.padding = null;
    M.setStyle(el, css);
    if (four.every((v) => v !== null)) {
      css.padding = four.every((v) => v === four[0]) ? four[0] : four.join(" ");
    } else SIDES.forEach((side, i) => { css[`padding-${side}`] = four[i]; });
  }
  if (Object.keys(css).length > 0) M.setStyle(el, css);
  if (Object.keys(lines).length > 0) M.setSides(el, lines);
  dropShadows(el, [...changes.keys()]);
}

function takeAttributes(el, from) {
  for (const { name } of Array.from(el.attributes)) el.removeAttribute(name);
  for (const attribute of from.attributes) el.setAttributeNode(attribute.cloneNode());
}

// The same cells at the same places; a place without a cell stands for a cell of one place.
function sameGrid(a, b) {
  if (a.rowCount !== b.rowCount || a.colCount !== b.colCount) return false;
  return a.cells.length === b.cells.length && a.cells.every((c, i) => {
    const d = b.cells[i];
    return c.row === d.row && c.col === d.col && c.rowspan === d.rowspan && c.colspan === d.colspan;
  });
}

// The column widths in px, or null when one is not known in px.
function widthsPx(table) {
  const widths = CS().tableModel.columnWidths(CS().tableModel.read(table));
  return widths.length > 0 && widths.every((w) => w && w.u === "px" && w.v > 0)
    ? widths.map((w) => w.v) : null;
}

// The new cells, rows and columns of a table that is in the engine's form already.
function cleanNew(table, before) {
  for (const el of ownElements(table)) if (!before.has(el)) makeSafe(el);
}

// Runs work(table), a call of the engine that answers { ok, ... }, on the table in place.
// options: what every call of the engine gets.
export function keeping(table, work, options) {
  const M = CS().tableModel;
  const was = table.cloneNode(true);
  const plain = table.cloneNode(true);
  if (!CS().table.normalize(plain, options).ok) return work(table);
  if (plain.outerHTML === was.outerHTML) {
    const before = new Set(ownElements(table));
    const result = work(table);
    if (result.ok) {
      // A header switch replaces a cell by another element: that is no new cell.
      if (ownElements(table).length !== before.size) cleanNew(table, before);
    }
    return { ...result, measured: widthsPx(table) };
  }

  // Marks tell which tag of the result was which before. Missing cells are filled first, so that
  // they are told from the cells the action makes.
  const wasOwn = ownElements(was);
  const own = ownElements(table);
  own.forEach((el, i) => el.setAttribute(MARK, `o${i}`));
  const bare = new Map();
  wasOwn.forEach((el, i) => {
    if (isCell(el) && (isBare(el) || Array.from(el.querySelectorAll("td, th")).some(isBare))) {
      bare.set(`o${i}`, el);
    }
  });
  M.open(table);
  const known = new Map(own.map((el, i) => [`o${i}`, el]));
  const colsBefore = Array.from(was.children).filter(isCol);
  let fill = 0;
  const old = new Set(own);
  for (const el of ownElements(table)) {
    if (old.has(el)) continue;
    const name = `f${fill}`;
    fill += 1;
    el.setAttribute(MARK, name);
    known.set(name, el);
  }
  const start = table.cloneNode(true);
  CS().table.normalize(start, options);
  const inForm = new Map(ownElements(start).map((el) => [el.getAttribute(MARK), el]));

  const result = work(table);
  if (!result.ok) return result;
  const goal = table.cloneNode(true);

  // ---- tags and contents back
  const taken = new Set();
  const place = (el) => {
    const mark = el.getAttribute(MARK);
    const first = known.get(mark);
    if (!first || taken.has(mark)) return null;
    // A header switch makes a new element of a cell; a copy stands beside its original.
    if (first !== el && table.contains(first)) return null;
    taken.add(mark);
    return mark;
  };
  const fresh = [];
  const fillers = new Set();
  const goalOwn = ownElements(goal);
  // The line between an old cell and a new one is the new one's to say; when that is not enough
  // the check at the end finds it.
  const grown = goalOwn.length > known.size;
  for (const [at, el] of ownElements(table).entries()) {
    if (isCol(el)) continue;
    const mark = place(el);
    if (mark === null) {
      fresh.push([el, goalOwn[at]]);
      continue;
    }
    const facts = factsOf(el);
    const changes = difference(factsOf(inForm.get(mark)), facts);
    if (grown && isCell(el)) {
      for (const side of SIDES) changes.delete(`line ${side}`);
    }
    const sameTag = inForm.get(mark).localName === el.localName;
    if (mark[0] === "f") {
      fresh.push([el, goalOwn[at]]);
      if (changes.size === 0 && sameTag) fillers.add(el);
      continue;
    }
    takeAttributes(el, wasOwn[Number(mark.slice(1))]);
    if (changes.size > 0) putOn(el, changes, facts);
    else if (sameTag && bare.has(mark) && el.innerHTML === inForm.get(mark).innerHTML) {
      el.replaceChildren(...bare.get(mark).cloneNode(true).childNodes);
    }
  }
  for (const [el] of fresh) el.removeAttribute(MARK);
  for (const [el, inGoal] of fresh) {
    makeSafe(el);
    takeAttributes(inGoal, el);
  }

  // ---- <col>: as they were when the action did not change them
  const cols = (root) => Array.from(root.children).filter(isCol);
  const textOf = (root) => cols(root).map((el) => el.outerHTML).join("");
  if (textOf(goal) === textOf(start)) {
    cols(table).forEach((el) => el.remove());
    const next = Array.from(table.children).find((el) => el.localName !== "caption");
    for (const el of colsBefore) table.insertBefore(el.cloneNode(true), next ?? null);
  } else {
    for (const el of cols(table)) {
      for (const one of [el, ...el.querySelectorAll("col")]) {
        one.removeAttribute(MARK);
        makeSafe(one);
      }
    }
  }

  // ---- cells that only filled a short row go again, from the end of the row
  const dropped = [];
  for (const tr of M.rowsOf(table)) {
    for (let el = tr.lastElementChild; el && fillers.has(el); el = tr.lastElementChild) {
      el.remove();
      dropped.push([tr, el]);
    }
  }
  const wanted = M.read(goal);
  const missing = (model) => new Set(model.cells.filter((c) => !c.el).map((c) => `${c.row} ${c.col}`));
  if (!sameGrid(M.read(table), wanted)) {
    // Spans the old table wrote longer than they counted.
    let now = 0;
    const kept = M.rowsOf(table).flatMap((tr) => Array.from(tr.children).filter(isCell));
    const gone = new Set(dropped.map(([, el]) => el));
    const goalCells = wanted.cells.filter((c) => c.el);
    const all = M.rowsOf(table).flatMap((tr) => [...Array.from(tr.children).filter(isCell),
      ...dropped.filter(([row]) => row === tr).map(([, el]) => el).reverse()]);
    for (const el of all) {
      const { rowspan, colspan } = goalCells[now];
      now += 1;
      if (gone.has(el) || !kept.includes(el)) continue;
      for (const [name, n] of [["rowspan", rowspan], ["colspan", colspan]]) {
        if ((parseInt(el.getAttribute(name), 10) || 1) === n && el.getAttribute(name) !== "0") continue;
        if (n > 1) el.setAttribute(name, String(n));
        else el.removeAttribute(name);
      }
    }
    if (!sameGrid(M.read(table), wanted)) {
      for (const [tr, el] of dropped.reverse()) tr.append(el);
    }
  }

  // ---- the outcome in the engine's form must be the engine's result
  const goalFacts = wanted.cells.map((c) => (c.el ? factsOf(c.el) : null));
  const measured = widthsPx(goal) ?? options?.measured;
  for (let round = 0; round < 3; round += 1) {
    const now = M.read(table);
    const form = table.cloneNode(true);
    CS().table.normalize(form, { measured });
    const formed = M.read(form);
    const holes = missing(now);
    let open = 0;
    let lines = false;
    formed.cells.forEach((c, i) => {
      if (!c.el || !goalFacts[i] || holes.has(`${c.row} ${c.col}`)) return;
      const changes = difference(factsOf(c.el), goalFacts[i]);
      for (const key of [...changes.keys()]) {
        // Spans are settled; a class or a name of a new cell is left out on purpose.
        if (/^attr (rowspan|colspan|class|id|lang|dir|x:|scope|headers|abbr|axis|char)/.test(key)
          || !/^(line|pad|attr|css (width|height|background|color|font-weight|text-align|vertical-align))/
            .test(key)) changes.delete(key);
      }
      if (changes.size === 0) return;
      open += 1;
      if ([...changes.keys()].some((key) => key.startsWith("line "))) lines = true;
      putOn(now.cells[i].el, changes, goalFacts[i]);
    });
    if (open === 0) break;
    if (round > 0 && lines) linesDown(table, now, goalFacts);
  }
  return { ...result, measured: widthsPx(goal) };
}

// Lines that <table> itself draws cannot be taken off one cell: they go onto all the cells, as
// the engine wrote them.
function linesDown(table, model, goalFacts) {
  const M = CS().tableModel;
  for (const name of ["border", "bordercolor", "frame", "rules"]) table.removeAttribute(name);
  if (SIDES.some((side) => M.sidesOf(table)[side])) {
    M.setSides(table, { top: null, right: null, bottom: null, left: null });
  }
  dropShadows(table, ["line top"]);
  model.cells.forEach((c, i) => {
    if (!c.el || !goalFacts[i]) return;
    const sides = SIDES.map((side) => [`line ${side}`, goalFacts[i].get(`line ${side}`) ?? null]);
    putOn(c.el, new Map(sides), goalFacts[i]);
  });
}
