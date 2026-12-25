/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The controls of an existing table, in tabs: they send actions of ops.js and show the state of
// state.js. They decide nothing about the table.

import { msg } from "../shared/i18n.js";
import { parseColor, parseNumber, pressed, showNumber } from "../shared/view.js";
import { addRecent, validRecent } from "../shared/settings.js";
import { button, field, group, h, list, row, show } from "./dom.js";
import { parseCount } from "./newtable.js";
import { SIDE_GROUPS } from "./state.js";
import { LINE_STYLES, LINE_WIDTHS, PALETTE, parseLength, showPx, toPx } from "./values.js";

const SIDE_KEYS = Object.freeze({
  top: "tableWinSideTop", bottom: "tableWinSideBottom", left: "tableWinSideLeft",
  right: "tableWinSideRight", insideH: "tableWinSideInsideH", insideV: "tableWinSideInsideV",
  all: "tableWinSideAll", outside: "tableWinSideOutside",
});
const LINE_KEYS = Object.freeze({ solid: "tableWinLineSolid", dashed: "tableWinLineDashed",
  dotted: "tableWinLineDotted", double: "tableWinLineDouble" });
export const STYLE_KEYS = Object.freeze({
  "Plain": "tableWinStylePlain", "Grid": "tableWinStyleGrid", "Header": "tableWinStyleHeader",
  "Banded": "tableWinStyleBanded", "Banded columns": "tableWinStyleBandedColumns",
  "List": "tableWinStyleList", "Accent 1": "tableWinStyleAccent1",
  "Accent 1 banded": "tableWinStyleAccent1Banded", "Accent 1 list": "tableWinStyleAccent1List",
  "Accent 2": "tableWinStyleAccent2", "Accent 3": "tableWinStyleAccent3",
});
export const PRESET_KEYS = Object.freeze({
  grid: "tableWinPresetGrid", plain: "tableWinPresetPlain", header: "tableWinPresetHeader",
  banded: "tableWinPresetBanded", price: "tableWinPresetPrice", none: "tableWinPresetNone",
});
export const FAULT_KEYS = Object.freeze({ font: "tableWinModelFont", width: "tableWinModelWidth",
  other: "tableWinModelBad" });

// The options of a list of styles and plain presets; their values are "style:Name", "preset:name".
export function styleOptions() {
  const T = globalThis.CS.table;
  return [
    ...T.style.names().map((name) => [`style:${name}`, STYLE_KEYS[name], name]),
    ...T.presets().map((name) => [`preset:${name}`, PRESET_KEYS[name], name]),
  ];
}

// api: { act(name, args), sort(), mark() -> the decimal mark, seen(), models, say(key) }
export function createControls(api) {
  const act = (name, args) => api.act(name, args);
  let state = null;
  let recent = [];
  const pen = { width: 1, color: "#000000", style: "solid" };
  const shows = [];
  const onState = (fn) => shows.push(fn);

  function command(key, name, args, enabled, props = {}) {
    const element = button(key, () => act(name, typeof args === "function" ? args() : args), props);
    if (enabled) onState((s) => { element.disabled = !enabled(s); });
    return element;
  }

  function toggle(key, read, click, props = {}) {
    const element = button(key, () => click(read(state)), props);
    onState((s) => {
      const value = read(s);
      element.setAttribute("aria-pressed", value === "mixed" ? "mixed" : pressed(value === true));
    });
    return element;
  }

  // A row of colour swatches, a row of recent ones and a field for a typed value.
  function colors(prefix, label, take, { none = false, read }) {
    const swatch = (value, key, text) => {
      const element = h("button", { "type": "button", "class": "swatch",
        "data-i18n-title": key, "title": text, "aria-label": text, "data-color": value,
        "onclick": () => take(value) });
      element.style.setProperty("--swatch", value);
      onState((s) => element.setAttribute("aria-pressed", String(read(s) === value)));
      return element;
    };
    const palette = row(label, PALETTE.map(([value, key]) => swatch(value, key)),
      { cls: "row swatches" });
    const recentRow = row("tableWinRecentColors", [], { cls: "row swatches" });
    const showRecent = () => {
      recentRow.replaceChildren(...recent.map((value) => {
        const text = `${msg("tableWinRecentColor")} ${value}`;
        const element = h("button", { "type": "button", "class": "swatch", "title": text,
          "aria-label": text, "onclick": () => take(value) });
        element.style.setProperty("--swatch", value);
        return element;
      }));
      recentRow.hidden = recent.length === 0;
    };
    onState(showRecent);
    const hex = field(`${prefix}-hex`, "tableWinHexColor", (text) => {
      const value = parseColor(text);
      if (!value) api.say("tableWinBadColor");
      else {
        recent = addRecent(recent, value);
        api.saveRecent(recent);
        take(value);
      }
    }, { "class": "hex" });
    onState((s) => {
      const value = read(s);
      show(hex, value === "mixed" || value === "none" || !value ? "" : value);
    });
    const extra = none ? row(label, [button("tableWinNoColor", () => take("none"))]) : null;
    return [palette, recentRow, h("div", { "class": "row" }, hex, extra)];
  }

  const layout = () => {
    const splitRows = h("input", { id: "split-rows", "type": "text", "inputmode": "numeric",
      "class": "number", "maxlength": "5", "data-i18n-title": "tableWinSplitRows", "value": "1" });
    const splitCols = h("input", { id: "split-cols", "type": "text", "inputmode": "numeric",
      "class": "number", "maxlength": "5", "data-i18n-title": "tableWinSplitColumns", "value": "2" });
    const doSplit = () => {
      const rows = parseCount(splitRows.value, 50);
      const cols = parseCount(splitCols.value, 63);
      if (!rows || !cols || rows * cols < 2) api.say("tableWinBadNumber");
      else act("split", { rows, cols });
    };
    for (const input of [splitRows, splitCols]) {
      input.addEventListener("keydown", (event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        event.stopPropagation();
        doSplit();
      });
    }
    const split = button("tableWinSplit", doSplit);
    onState((s) => { split.disabled = !s.canSplit; });
    const sort = button("tableWinSort", () => api.sort(), { "id": "sort", "aria-haspopup": "dialog" });
    onState((s) => { sort.disabled = s.rowCount < 2; });
    return [
      group("tableWinRows", row("tableWinRows", [
        command("tableWinInsertAbove", "insertRows", { where: "above" }),
        command("tableWinInsertBelow", "insertRows", { where: "below" }),
        command("tableWinDeleteRows", "deleteRows", {}, (s) => s.rows < s.rowCount),
        command("tableWinDistributeRows", "distributeRows",
          () => ({ seen: api.seen() }), (s) => s.rowCount > 1),
      ])),
      group("tableWinColumns", row("tableWinColumns", [
        command("tableWinInsertLeft", "insertColumns", { where: "left" }),
        command("tableWinInsertRight", "insertColumns", { where: "right" }),
        command("tableWinDeleteColumns", "deleteColumns", {}, (s) => s.cols < s.colCount),
        command("tableWinDistributeColumns", "distributeColumns", {}, (s) => s.colCount > 1),
      ])),
      group("tableWinCells",
        row("tableWinCells", [
          command("tableWinMerge", "merge", {}, (s) => s.canMerge),
          command("tableWinUnmerge", "split", {}, (s) => s.merged),
        ]),
        h("div", { "class": "row" },
          h("label", { "for": "split-rows", "data-i18n": "tableWinSplitRows" }), splitRows,
          h("label", { "for": "split-cols", "data-i18n": "tableWinSplitColumns" }), splitCols,
          row("tableWinSplit", [split], { cls: "inline" }))),
      group("tableWinHeadings", row("tableWinHeadings", [
        toggle("tableWinHeaderRow", (s) => s.headerRow,
          (value) => act("headerRow", { on: value !== true })),
        toggle("tableWinHeaderCell", (s) => s.headerCell,
          (value) => act("headerCell", { on: value !== true })),
      ])),
      row("tableWinSortTitle", [sort]),
      row("tableWinDeleteTable", [command("tableWinDeleteTable", "deleteTable", {}, null)]),
    ];
  };

  const cells = () => {
    const align = (value, key, name) => toggle(key,
      (s) => (s[name] === "mixed" ? "mixed" : s[name] === value),
      (on) => act(name, { value: on === true ? null : value }));
    const padding = field("padding", "tableWinPadding", (text) => {
      const pt = parseNumber(text);
      if (!(pt >= 0 && pt <= 100)) api.say("tableWinBadNumber");
      else act("padding", { pt });
    }, { "class": "number", "inputmode": "decimal" });
    onState((s) => show(padding, typeof s.padding === "number"
      ? showNumber(s.padding, api.mark()) : ""));
    return [
      group("tableWinShading", ...colors("shading", "tableWinShading",
        (color) => act("shading", { color }), { none: true, read: (s) => s.shading })),
      group("tableWinAlignment",
        row("tableWinAlignment", [align("left", "tableWinAlignLeft", "align"),
          align("center", "tableWinAlignCenter", "align"),
          align("right", "tableWinAlignRight", "align"),
          align("justify", "tableWinAlignJustify", "align")]),
        row("tableWinVertical", [align("top", "tableWinAlignTop", "valign"),
          align("middle", "tableWinAlignMiddle", "valign"),
          align("bottom", "tableWinAlignBottom", "valign")])),
      h("div", { "class": "row" },
        h("label", { "for": "padding", "data-i18n": "tableWinPadding" }), padding,
        h("span", { "data-i18n": "tableWinUnitPt" })),
    ];
  };

  // What a pen field shows: the common value of the lines, empty when they differ, else the pen.
  const penValue = (s, key) => (s.borders[key] === "mixed" ? "" : String(s.borders[key] ?? pen[key]));
  const penNow = () => {
    const of = (key) => (state.borders[key] === "mixed" ? pen[key] : state.borders[key] ?? pen[key]);
    return { width: of("width"), color: of("color"), style: of("style") };
  };
  // A changed pen acts on the sides that have a line everywhere.
  function changePen(key, value) {
    pen[key] = value;
    const sides = ["top", "bottom", "left", "right", "insideH", "insideV"]
      .filter((side) => state.borders.sides[side] === true);
    if (sides.length > 0) act("borders", { ...penNow(), [key]: value, sides });
    else api.refresh();
  }

  const borders = () => {
    const sides = Object.keys(SIDE_GROUPS).map((name) => toggle(SIDE_KEYS[name],
      (s) => s.borders.sides[name],
      (value) => act("borders", { ...penNow(), sides: [...SIDE_GROUPS[name]],
        ...(value === true ? { style: "none" } : {}) })));
    onState((s) => Object.keys(SIDE_GROUPS).forEach((name, i) => {
      sides[i].disabled = s.borders.sides[name] === null;
    }));
    const none = button("tableWinSideNone",
      () => act("borders", { ...penNow(), sides: [...SIDE_GROUPS.all], style: "none" }));
    const width = list("border-width", "tableWinLineWidth",
      [["", null, ""], ...LINE_WIDTHS.map((w) => [String(w), null, w])],
      (value) => value && changePen("width", Number(value)));
    onState((s) => {
      for (const option of width.options) {
        if (option.value) option.textContent = `${showNumber(Number(option.value), api.mark())} ${msg("tableWinUnitPt")}`;
      }
      show(width, penValue(s, "width"));
    });
    const style = list("border-style", "tableWinLineStyle",
      [["", null, ""], ...LINE_STYLES.map((name) => [name, LINE_KEYS[name]])],
      (value) => value && changePen("style", value));
    onState((s) => show(style, penValue(s, "style")));
    const sample = h("div", { "class": "sample", "role": "img",
      "data-i18n-label": "tableWinBorderPreview" }, h("span"), h("span"), h("span"), h("span"));
    onState((s) => {
      const line = penNow();
      const css = `${Math.max(1, Math.round((line.width * 4) / 3))}px ${line.style} ${line.color}`;
      const look = (on) => (on === true ? css : on === "mixed" ? "1px dashed #8a8a94" : "1px dotted #c8c8d0");
      for (const side of ["top", "bottom", "left", "right"]) {
        sample.style.setProperty(`border-${side}`, look(s.borders.sides[side]));
      }
      sample.children[0].style.borderBottom = look(s.borders.sides.insideH);
      sample.children[0].style.borderRight = look(s.borders.sides.insideV);
      sample.children[1].style.borderBottom = look(s.borders.sides.insideH);
      sample.children[2].style.borderRight = look(s.borders.sides.insideV);
    });
    return [
      group("tableWinSides", row("tableWinSides", [...sides, none])),
      h("div", { "class": "row" },
        h("label", { "for": "border-width", "data-i18n": "tableWinLineWidth" }), width,
        h("label", { "for": "border-style", "data-i18n": "tableWinLineStyle" }), style, sample),
      group("tableWinLineColor", ...colors("border", "tableWinLineColor",
        (color) => changePen("color", color), { read: (s) => penValue(s, "color") })),
    ];
  };

  // A length with its unit. units: those offered. take(value or null for an empty field).
  function length(id, key, units, read, take) {
    const unit = list(`${id}-unit`, "tableWinUnit", units.map((u) => [u,
      { cm: "tableWinUnitCm", pt: "tableWinUnitPt", "%": "tableWinUnitPercent" }[u]]));
    const input = field(id, key, (text) => {
      if (text.trim() === "") take(null);
      else {
        const found = parseLength(text, unit.value);
        if (!found || !units.includes(found.unit) || !(found.value > 0)) api.say("tableWinBadNumber");
        else {
          unit.value = found.unit;
          take(found.unit === "%" ? { value: found.value, unit: "%" }
            : { value: Math.round(toPx(found.value, found.unit)), unit: "px" });
        }
      }
    }, { "class": "number", "inputmode": "decimal" });
    const paint = () => {
      const size = read(state);
      if (!size || size === "mixed") show(input, "");
      else if (size.u === "%") {
        if (units.includes("%")) unit.value = "%";
        show(input, showNumber(size.v, api.mark()));
      } else {
        if (unit.value === "%") unit.value = units[0];
        show(input, showPx(size.v, unit.value, api.mark()));
      }
    };
    unit.addEventListener("change", paint);
    onState(paint);
    return h("div", { "class": "row" },
      h("label", { "for": id, "data-i18n": key }), input, unit);
  }

  const size = () => [
    length("column-width", "tableWinColumnWidth", ["cm", "pt", "%"], (s) => s.columnWidth,
      (value) => value && act("columnWidth", value)),
    length("table-width", "tableWinTableWidth", ["cm", "pt", "%"], (s) => s.tableWidth,
      (value) => value && act("tableWidth", value)),
    length("row-height", "tableWinRowHeight", ["cm", "pt"],
      (s) => (typeof s.rowHeight === "number" ? { v: s.rowHeight, u: "px" } : s.rowHeight),
      (value) => act("rowHeight", { px: value?.value ?? null })),
    group("tableWinPosition", row("tableWinPosition",
      [["left", "tableWinAlignLeft"], ["center", "tableWinAlignCenter"],
        ["right", "tableWinAlignRight"]].map(([where, key]) => toggle(key,
        (s) => s.position === where, () => act("position", { where }))))),
  ];

  const styles = () => {
    const pick = list("style", "tableWinTableStyle",
      [["", "tableWinNoStyle"], ...styleOptions()],
      (value) => {
        const [kind, name] = value.split(":");
        if (name) act(kind, { name });
      });
    onState((s) => show(pick, s.style?.name ? `style:${s.style.name}` : ""));
    const flag = (name, key) => {
      const element = toggle(key, (s) => Boolean(s.style?.[name]),
        (on) => act("switch", { flag: name, on: !on }));
      onState((s) => { element.disabled = !s.style; });
      return element;
    };
    return [
      h("div", { "class": "row" },
        h("label", { "for": "style", "data-i18n": "tableWinTableStyle" }), pick),
      row("tableWinStyleSwitches", [flag("header", "tableWinHeaderRow"),
        flag("total", "tableWinTotalRow"), flag("bandRows", "tableWinBandedRows"),
        flag("firstColumn", "tableWinFirstColumn")]),
      row("tableWinTableStyle", [
        command("tableWinApplyAgain", "applyAgain", {}, (s) => Boolean(s.style)),
        command("tableWinClearStyle", "clearStyle", {}, (s) => Boolean(s.style)),
      ]),
      api.models,
    ];
  };

  const TABS = [["layout", "tableWinTabLayout", layout], ["cells", "tableWinTabCells", cells],
    ["borders", "tableWinTabBorders", borders], ["size", "tableWinTabSize", size],
    ["styles", "tableWinTabStyles", styles]];
  const panels = TABS.map(([id, , build]) => h("div",
    { "role": "tabpanel", "id": `panel-${id}`, "aria-labelledby": `tab-${id}` }, ...build()));
  const tabs = TABS.map(([id, key], i) => button(key, () => choose(i),
    { "role": "tab", "id": `tab-${id}`, "aria-controls": `panel-${id}` }));
  function choose(index) {
    tabs.forEach((tab, i) => {
      tab.setAttribute("aria-selected", String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
  }
  const tablist = h("div", { "role": "tablist", "data-i18n-label": "tableWinTabs" }, ...tabs);
  tablist.addEventListener("keydown", (event) => {
    const at = tabs.indexOf(event.target);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (at < 0 || to === undefined) return;
    event.preventDefault();
    const next = (to + tabs.length) % tabs.length;
    choose(next);
    tabs[next].focus();
  });
  choose(0);

  return {
    element: h("div", { "class": "controls" }, tablist, ...panels),
    setRecent(value) { recent = validRecent(value); },
    // described: describe() of state.js
    update(described) {
      state = described;
      for (const paint of shows) paint(state);
    },
  };
}
