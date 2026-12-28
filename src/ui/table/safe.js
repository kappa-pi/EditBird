/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The look of a new cell, row or column. The engine copies it from the neighbour with everything
// that stands there; what a mail program may not show, or shows only with a style sheet that does
// not travel, is taken out here: classes, Office properties, what hides, sizes and colours in a
// form the output rules (CS.out) name. Changes the element and what is in it, in place.

const CS = () => globalThis.CS;

const BOXES = new Set(["table", "thead", "tbody", "tfoot", "tr", "td", "th", "col", "colgroup"]);
const ATTRIBUTES = new Set(["style", "align", "valign", "bgcolor", "width", "height", "nowrap", "dir",
  "color", "face", "rowspan", "colspan", "span", "data-cs-style"]);
const LENGTH = /^(font-size|text-indent|(margin|padding)(-top|-right|-bottom|-left)?)$/;
const BORDER = /^border(-(top|right|bottom|left))?(-(width|style|color))?$/;
const PLAIN = new Set(["font-weight", "font-style", "font-family", "font-variant", "text-align",
  "vertical-align", "text-decoration", "text-decoration-line", "text-transform", "white-space",
  "direction", "line-height", "mso-line-height-alt"]);
// <font size="1"> to "7".
const FONT_SIZES = ["7.5pt", "10pt", "12pt", "13.5pt", "18pt", "24pt", "36pt"];

// One declaration in the form the output rules ask for, or null.
function plainValue(el, name, value) {
  const { toPt, fmtPt, splitValue, normalizeColor } = CS().cssText;
  if (name === "color" || name === "background-color") return normalizeColor(value);
  if (name === "font-family") return CS().table.model.fontStack(value);
  if (LENGTH.test(name)) {
    const parts = splitValue(value).map((token) => {
      if (/^auto$/i.test(token) && name.startsWith("margin")) return "auto";
      const pt = toPt(token);
      return pt === null || (pt < 0 && name !== "text-indent") ? null : fmtPt(pt);
    });
    return parts.length === 0 || parts.includes(null) ? null : parts.join(" ");
  }
  return PLAIN.has(name) ? value : null;
}

const known = new Map();
// The style text of an element of this kind, cleaned.
function plainStyle(el) {
  const M = CS().tableModel;
  const { parseDecls, serializeDecls } = CS().cssText;
  const text = M.styleOf(el);
  const tag = el.localName;
  const key = `${tag} ${el.hasAttribute("class")} ${text}`;
  if (known.has(key)) return known.get(key);
  const probe = el.ownerDocument.createElement(tag);
  const count = (style) => {
    probe.setAttribute("style", style);
    return CS().out.lintTree(probe).filter((f) => !["cell-width", "table-attrs", "cell-bgcolor",
      "margin-both"].includes(f.rule)).length;
  };
  const kept = [];
  const box = BOXES.has(tag);
  let lined = false;
  for (const d of parseDecls(text)) {
    if (BORDER.test(d.name)) {
      lined = true;
      continue;
    }
    if (d.name === "width" || d.name === "height") {
      const size = box ? M.parseSize(d.value) : null;
      if (size) kept.push({ name: d.name, value: `${size.v}${size.u}` });
      continue;
    }
    const name = d.name === "background" ? "background-color" : d.name;
    const value = plainValue(el, name, d.value);
    if (value === null) continue;
    if (name === d.name && value === d.value) kept.push(d);
    else kept.push({ name, value });
  }
  let good = kept.filter((d) => count(serializeDecls([d])) === 0);
  // Word's paragraphs have no space around them: their class says so, which does not stay.
  if (["p", "h1", "h2", "h3", "h4", "h5", "h6", "div"].includes(tag)) {
    const margins = good.filter((d) => d.name.startsWith("margin"));
    if (!margins.some((d) => d.name === "margin")
      && (margins.length > 0 || (tag === "p" && /^Mso/.test(el.getAttribute("class") ?? "")))) {
      for (const name of ["margin-top", "margin-bottom"]) {
        if (!margins.some((d) => d.name === name)) good = [...good, { name, value: "0pt" }];
      }
    }
  }
  probe.setAttribute("style", serializeDecls(good));
  if (lined && box) M.setSides(probe, Object.fromEntries(Object.entries(M.sidesOf(el))
    .map(([side, line]) => [side, line && { ...line, width: Math.min(line.width ?? 2.25, 6) }])));
  if (known.size > 500) known.clear();
  known.set(key, probe.getAttribute("style") ?? "");
  return known.get(key);
}

export function makeSafe(root) {
  const M = CS().tableModel;
  for (const el of [root, ...root.querySelectorAll("*")]) {
    const style = plainStyle(el);
    const same = style === CS().cssText.serializeDecls(CS().cssText.parseDecls(M.styleOf(el)));
    if (!same) {
      if (style === "") el.removeAttribute("style");
      else el.setAttribute("style", style);
    }
    if (el.localName === "font") {
      const size = FONT_SIZES[Number(el.getAttribute("size")) - 1];
      if (size && M.getStyle(el, "font-size") === null) M.setStyle(el, { "font-size": size });
      if (el.hasAttribute("face")) {
        el.setAttribute("face", CS().table.model.fontStack(el.getAttribute("face")));
      }
    }
    for (const { name } of Array.from(el.attributes)) {
      if (!ATTRIBUTES.has(name)) el.removeAttribute(name);
    }
    for (const name of ["color", "bgcolor"]) {
      if (!el.hasAttribute(name)) continue;
      const value = CS().cssText.normalizeColor(el.getAttribute(name));
      if (value) el.setAttribute(name, value);
      else el.removeAttribute(name);
    }
    if (["tr", "td", "th"].includes(el.localName)) {
      // A fill says the same as attribute and as CSS.
      const fill = CS().tableOps.paintOf(el);
      if (fill !== (el.getAttribute("bgcolor") ?? null) || fill !== M.getStyle(el, "background-color")) {
        CS().tableOps.paint(el, fill);
      }
      for (const name of ["width", "height"]) {
        if (el.hasAttribute(name) && !M.parseSize(el.getAttribute(name))) el.removeAttribute(name);
      }
      if (el.getAttribute("style") === "") el.removeAttribute("style");
    }
  }
}
