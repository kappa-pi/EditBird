/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The commands on one picture of the message: picture.{border,shadow,corners,size}, each one undo
// step. The picture is the one under the context menu, else the one picture the selection holds.
//   picture.border   {width (pt), style, color} or {none: true}
//   picture.shadow   {on}; without it the other way round
//   picture.corners  {radius} in px, 0 for none; without it 8 or none
//   picture.size     {width, height, unit: "px" | "cm" | "mm" | "in" | "pt" | "%", lock (on unless
//                    false), original}; % is of the size of the file
// A size is written as the width and height attributes, with no CSS size against them. The rules of
// the <img> form are in docs/pictures.md.
// Needs engine/{css-text,island,picture}.js, compose/{selection,replace,commands}.js.
(function (CS) {
  "use strict";
  if (CS.pictureCommands) return; // loaded a second time: one set of listeners serves

  const SHADOW = "2pt 2pt 4pt #808080"; // as the picture window writes it
  const RADIUS = 8;
  const MAX_PX = 10000;
  const PX_PER = { px: 1, cm: 96 / 2.54, mm: 96 / 25.4, in: 96, pt: 96 / 72 };
  const BORDER = /^border(-(top|right|bottom|left))?(-(width|style|color))?$/;
  const CORNERS = /radius$/;
  const SIZES = /^((min|max)-)?(width|height)$/;
  const STYLES = ["solid", "dashed", "dotted", "double"];

  const fail = (error) => ({ ok: false, steps: 0, notice: null, error });
  const done = (notice = null, steps = 1) => ({ ok: true, steps, notice, error: null });
  const isPicture = (node) => node?.nodeType === 1 && node.localName === "img";

  let menuFresh = false; // the context menu was the last thing done in the message
  let cornersSaid = false;

  // The one picture a range holds, or null.
  function held(range) {
    const root = range.commonAncestorContainer;
    if (range.collapsed || root.nodeType !== 1) return null;
    const found = [...root.querySelectorAll("img")].filter((img) => range.intersectsNode(img)
      && range.comparePoint(img.parentNode, [...img.parentNode.childNodes].indexOf(img)) >= 0
      && range.comparePoint(img.parentNode, [...img.parentNode.childNodes].indexOf(img) + 1) <= 0);
    return found.length === 1 && !range.toString().trim() ? found[0] : null;
  }

  function target() {
    const clicked = menuFresh ? CS.sel.clicked() : null;
    if (isPicture(clicked) && document.body.contains(clicked)) return clicked;
    const { ranges } = CS.sel.current();
    return ranges.length ? held(CS.sel.rangeOf(ranges[0])) : null;
  }

  const styleOf = (img) => img.getAttribute("style") || "";
  // The style without the declarations `gone` names, and with `changes`.
  function restyle(img, gone, changes) {
    const kept = CS.cssText.parseDecls(styleOf(img)).filter((d) => !gone.test(d.name));
    const style = CS.cssText.setProps(CS.cssText.serializeDecls(kept), changes);
    if (style) img.setAttribute("style", style);
    else img.removeAttribute("style");
  }

  function island(element) {
    const range = document.createRange();
    range.selectNode(element);
    const where = CS.island.of(document, range);
    return where.ok ? where.target : null;
  }

  // Changes a copy of the picture through the door; also(copy of the block of its caption).
  function change(img, apply, also) {
    const caption = also ? CS.picture.captionOf(img)?.table ?? null : null;
    const where = island(caption ?? img);
    if (!where) return fail("fence");
    const index = [...document.body.querySelectorAll("img")].indexOf(img);
    const before = img.outerHTML + (caption?.outerHTML ?? "");
    const report = CS.door.replace(where, (view, map) => {
      const copy = map(img);
      if (!copy) return false;
      apply(copy);
      const table = caption && map(caption);
      if (table) also(table);
      return copy.outerHTML + (table?.outerHTML ?? "") === before ? false : undefined;
    });
    if (!report.ok) return fail(report.error);
    // the picture stays the one that is meant
    const now = document.body.querySelectorAll("img")[index];
    if (now) {
      const range = document.createRange();
      range.selectNode(now);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      menuFresh = false;
    }
    return done(null, report.unchanged ? 0 : 1);
  }

  function borderOf({ width, style = "solid", color = "#000000" }) {
    const wanted = CS.cssText.normalizeColor(String(color));
    if (!Number.isFinite(width) || width < 0.25 || width > 6 || !STYLES.includes(style) || !wanted) return null;
    return `${CS.cssText.fmtPt(Math.round(width * 100) / 100)} ${style} ${wanted}`;
  }

  // The size shown, in px.
  const shownSize = (img) => {
    const box = img.getBoundingClientRect(), style = getComputedStyle(img);
    const edge = (a, b) => ["border", "padding"].reduce((sum, what) => sum
      + (parseFloat(style.getPropertyValue(`${what}-${a}${what === "border" ? "-width" : ""}`)) || 0)
      + (parseFloat(style.getPropertyValue(`${what}-${b}${what === "border" ? "-width" : ""}`)) || 0), 0);
    return { width: Math.round(box.width - edge("left", "right")), height: Math.round(box.height - edge("top", "bottom")) };
  };

  // The size to write for a picture that has none: the width it is shown at, and the height that its
  // natural ratio gives that width, also where a max-width holds it narrow. One that is hidden has its
  // natural size. null for a picture that did not load: the box in its place says nothing about it.
  const fittedSize = (img) => {
    const { naturalWidth, naturalHeight } = img;
    if (!(naturalWidth > 0 && naturalHeight > 0)) return null;
    const { width } = shownSize(img);
    if (!(width > 0)) return { width: naturalWidth, height: naturalHeight };
    return { width, height: Math.max(1, Math.round((width * naturalHeight) / naturalWidth)) };
  };

  // The size the message gives a picture, in px, or null. A picture that did not load is drawn as a box
  // of some size, which says nothing about the picture.
  function declaredSize(img) {
    const side = (name) => {
      const written = CS.cssText.toPt(CS.cssText.getProp(styleOf(img), name) ?? "") / 0.75;
      return written > 0 ? written : Number(/^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/i.exec(img.getAttribute(name) ?? "")?.[1]);
    };
    const size = { width: side("width"), height: side("height") };
    return size.width > 0 && size.height > 0 ? size : null;
  }

  // The size asked for, in px, or null when a side is no number above 0, the unit is not known, or a
  // size is needed that nobody knows.
  function sizeFrom(img, { width, height, unit = "px", lock, original }) {
    const natural = img.naturalWidth > 0 && img.naturalHeight > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : null;
    if (original) return natural;
    const given = { width: width ?? null, height: height ?? null }, sides = Object.keys(given).filter((side) => given[side] !== null);
    if (!sides.length || !sides.every((side) => Number.isFinite(given[side]) && given[side] > 0)) return null;
    const scale = (side) => (unit === "%" ? natural && natural[side] / 100 : Object.hasOwn(PX_PER, unit) && PX_PER[unit]);
    if (!sides.every(scale)) return null;
    let [w, h] = ["width", "height"].map((side) => (given[side] === null ? null : given[side] * scale(side)));
    const known = natural ?? declaredSize(img), locked = lock !== false && known;
    // locked: the side that is given leads, and the width when both are
    if (locked) {
      if (w !== null) h = w * known.height / known.width;
      else w = h * known.width / known.height;
    } else if (w === null || h === null) {
      const now = natural ? shownSize(img) : declaredSize(img);
      if (!now) return null;
      w ??= now.width;
      h ??= now.height;
    }
    // too large: the ratio stays when it is locked
    const fit = locked ? Math.min(1, MAX_PX / w, MAX_PX / h) : 1;
    const px = (n) => Math.min(MAX_PX, Math.max(1, Math.round(n * fit)));
    const size = { width: px(w), height: px(h) };
    return Number.isFinite(size.width + size.height) ? size : null;
  }

  function sizeTo(img, size) {
    return change(img, (copy) => {
      copy.setAttribute("width", String(size.width));
      copy.setAttribute("height", String(size.height));
      restyle(copy, SIZES, {});
    }, (table) => {
      for (const element of [table, ...table.querySelectorAll("td")]) {
        element.setAttribute("width", String(size.width));
        element.setAttribute("style", CS.cssText.setProps(styleOf(element), { width: `${size.width}px` }));
      }
    });
  }

  function register(id, work) {
    CS.commands.register(id, {
      whole: true,
      run(args = {}) {
        const img = target();
        return img ? work(img, args ?? {}) : fail("no-picture");
      },
    });
  }

  register("picture.border", (img, args) => {
    const border = args.none ? null : borderOf(args);
    if (!args.none && !border) return fail("bad-argument");
    return change(img, (copy) => {
      copy.removeAttribute("border");
      restyle(copy, BORDER, border ? { border } : {});
    });
  });
  register("picture.shadow", (img, { on }) => {
    const wanted = on ?? !CS.cssText.getProp(styleOf(img), "box-shadow");
    return change(img, (copy) => restyle(copy, /^box-shadow$/, wanted ? { "box-shadow": SHADOW } : {}));
  });
  register("picture.corners", (img, { radius }) => {
    const asked = radius ?? (CS.cssText.getProp(styleOf(img), "border-radius") ? 0 : RADIUS);
    if (!Number.isFinite(asked) || asked < 0 || asked > 500) return fail("bad-argument");
    const wanted = Math.round(asked);
    const answer = change(img, (copy) => restyle(copy, CORNERS, wanted ? { "border-radius": `${wanted}px` } : {}));
    // said once for a window
    if (answer.ok && wanted && !cornersSaid) {
      cornersSaid = true;
      return { ...answer, notice: "picture-corners" };
    }
    return answer;
  });
  register("picture.size", (img, args) => {
    const size = sizeFrom(img, args);
    return size ? sizeTo(img, size) : fail("bad-argument");
  });

  // What the picture that is meant shows, or null without one.
  function state() {
    const img = target();
    if (!img) return null;
    const found = CS.picture.read(img);
    const radius = CS.cssText.toPt(CS.cssText.splitValue(CS.cssText.getProp(styleOf(img), "border-radius") || "")[0] ?? "");
    const shadow = CS.cssText.getProp(styleOf(img), "box-shadow");
    const shown = shownSize(img);
    return {
      width: shown.width || found.widthPx,
      height: shown.height || found.heightPx,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      border: found.border,
      shadow: !!shadow && shadow !== "none",
      radius: radius ? Math.round(radius / 0.75) : 0,
    };
  }

  if (typeof document !== "undefined") {
    document.addEventListener("contextmenu", () => { menuFresh = true; }, true);
    document.addEventListener("mousedown", (event) => { if (event.button === 0) menuFresh = false; }, true);
    document.addEventListener("keydown", () => { menuFresh = false; }, true);
  }

  CS.pictureCommands = { state, shownSize, fittedSize };
})((globalThis.CS = globalThis.CS || {}));
