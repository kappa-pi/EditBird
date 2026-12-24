/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// What the picture window holds: the edits of one picture, its undo and redo, and what follows from
// them (the size in the message, the job of the drawing adapter, the warnings). Pure; needs
// engine/picture.js and engine/css-text.js on globalThis.CS.
//
// picture: {natural: {width, height} | null, real, pixels, type, bytes}
//   natural  the size of the source; real: it is the source's own, not only what the message says
//   pixels   the source can be drawn (the window has its bytes)

import { full, inside, isFull, mirrored, move, resize, setField, turned, withRatio } from "./frame.js";

export const MAX_PX = 10000;
export const RATIOS = Object.freeze(["free", "original", "1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3"]);
export const PRESETS = Object.freeze(["all", "96", "192"]);
export const FORMATS = Object.freeze(["keep", "png", "jpeg"]);
export const ALIGNS = Object.freeze(["inline", "left", "center", "right"]);
export const BORDER_STYLES = Object.freeze(["solid", "dashed", "dotted", "double"]);
export const HISTORY_MOST = 200;
// A shadow that is drawn into the picture, in px of the shown size; it lies inside the size.
const PAD = Object.freeze({ left: 2, top: 2, right: 8, bottom: 8 });
const SHADOW = Object.freeze({ blur: 6, offset: 3 });

const clamp = (n, least, most) => Math.min(most, Math.max(least, n));
const whole = (n, least, most) => clamp(Math.round(n), least, most);
const turnedRatio = (ratio) => (ratio.includes(":") ? ratio.split(":").reverse().join(":") : ratio);

export const shownNatural = (natural, rotation) => (rotation % 180 === 0
  ? { width: natural.width, height: natural.height }
  : { width: natural.height, height: natural.width });

function ratioValue(ratio, bounds) {
  if (ratio === "original") return bounds.width / bounds.height;
  const [w, h] = String(ratio).split(":").map(Number);
  return w > 0 && h > 0 ? w / h : null;
}

// The state of a picture as it is opened. given: {width, height} in px as the message shows it (one
// or both may be null) and the settings that are not geometry.
export function initialState(picture, given = {}) {
  const natural = picture.natural;
  let scale = { x: 1, y: 1 };
  if (natural) {
    const width = given.width || (given.height ? (given.height * natural.width) / natural.height : natural.width);
    const height = given.height || (given.width ? (given.width * natural.height) / natural.width : natural.height);
    scale = { x: width / natural.width, y: height / natural.height };
  }
  return {
    rotation: 0,
    flip: { horizontal: false, vertical: false },
    crop: natural ? full(natural) : null,
    ratio: "free",
    scale,
    lock: true,
    enlarge: !picture.real || scale.x > 1 || scale.y > 1,
    preset: "all",
    format: "keep",
    quality: 90,
    align: ALIGNS.includes(given.align) ? given.align : "inline",
    wrap: !!given.wrap,
    hspace: given.hspace ?? 12,
    vspace: given.vspace ?? 6,
    borderWidth: given.border?.width ?? 0,
    borderStyle: given.border?.style ?? "solid",
    borderColor: given.border?.color ?? "#000000",
    shadow: !!given.shadow,
    radius: given.radius ?? 0,
    // Drawn into the picture unless the message has the effect as a style already.
    effect: given.shadow || given.radius ? "style" : picture.pixels ? "burn" : "style",
    alt: given.alt ?? "",
    caption: given.caption ?? "",
    link: given.link ?? "",
  };
}

// The size in the message, in px; null when nothing tells the size.
export function sizeOf(state, picture) {
  if (!picture.natural || !state.crop) return null;
  return {
    width: whole(state.crop.width * state.scale.x, 1, MAX_PX),
    height: whole(state.crop.height * state.scale.y, 1, MAX_PX),
  };
}

export const percentOf = (state) => Math.round(state.scale.x * 100);

// sx, sy with neither side above the limit of the engine.
function limited(state, sx, sy) {
  const k = Math.min(1, MAX_PX / (state.crop.width * sx), MAX_PX / (state.crop.height * sy));
  return { x: sx * k, y: sy * k };
}

function resized(state, side, value) {
  if (!Number.isFinite(value) || value <= 0 || (side !== "width" && side !== "height")) return state;
  const axis = side === "width" ? "x" : "y", other = axis === "x" ? "y" : "x";
  const most = state.enlarge ? MAX_PX : Math.min(MAX_PX, state.crop[side]);
  const scale = { ...state.scale, [axis]: whole(value, 1, most) / state.crop[side] };
  // The locked ratio is the one that is shown, also when the picture was opened distorted.
  if (state.lock) scale[other] = state.scale[other] * (scale[axis] / state.scale[axis]);
  if (state.lock && !state.enlarge && scale[other] > 1) {
    scale[axis] /= scale[other];
    scale[other] = 1;
  }
  return { ...state, scale: limited(state, scale.x, scale.y) };
}

const inRange = (least, most) => (v) => (Number.isFinite(v) ? clamp(v, least, most) : undefined);
const oneOf = (list) => (v) => (list.includes(v) ? v : undefined);
const flag = (v) => (typeof v === "boolean" ? v : undefined);
// The longest texts, in characters.
export const MAX_TEXT = Object.freeze({ alt: 2000, caption: 500, link: 4000 });
// Cut without leaving half of a character.
const text = (most) => (v) => (typeof v === "string" ? v.slice(0, most).replace(/[\ud800-\udbff]$/, v.length > most ? "" : "$&") : undefined);
// What {type: "set"} may change, and how a value is checked; undefined refuses it.
const SETTABLE = {
  preset: oneOf(PRESETS),
  format: oneOf(FORMATS),
  quality: inRange(1, 100),
  align: oneOf(ALIGNS),
  wrap: flag,
  hspace: inRange(0, 200),
  vspace: inRange(0, 200),
  // The engine takes a border below 0.25 pt for none.
  borderWidth: (v) => (Number.isFinite(v) ? (v < MIN_BORDER ? 0 : Math.min(6, Math.round(v * 100) / 100)) : undefined),
  borderStyle: oneOf(BORDER_STYLES),
  borderColor: (v) => (/^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : undefined),
  shadow: flag,
  radius: (v) => (Number.isFinite(v) ? whole(v, 0, 500) : undefined),
  effect: oneOf(["burn", "style"]),
  alt: text(MAX_TEXT.alt),
  caption: text(MAX_TEXT.caption),
  link: text(MAX_TEXT.link),
};

// Actions that need the pixels of the source.
const PIXEL = new Set(["turn", "mirror", "move", "drag", "cropField", "ratio"]);

// The state after one action; the same object when the action changes nothing.
export function reduce(state, picture, action) {
  if (PIXEL.has(action.type) && !picture.pixels) return state;
  const bounds = picture.natural && shownNatural(picture.natural, state.rotation);
  const ratio = bounds ? ratioValue(state.ratio, bounds) : null;
  let next = state;
  switch (action.type) {
    case "turn": {
      const angle = action.angle === -90 ? -90 : 90;
      next = {
        ...state,
        rotation: (state.rotation + angle + 360) % 360,
        // Turning what is mirrored: the mirror goes to the other axis.
        flip: { horizontal: state.flip.vertical, vertical: state.flip.horizontal },
        crop: turned(state.crop, angle, bounds),
        ratio: turnedRatio(state.ratio),
        scale: { x: state.scale.y, y: state.scale.x },
      };
      break;
    }
    case "mirror": {
      const axis = action.axis === "vertical" ? "vertical" : "horizontal";
      next = { ...state, flip: { ...state.flip, [axis]: !state.flip[axis] }, crop: mirrored(state.crop, axis, bounds) };
      break;
    }
    case "move":
      next = { ...state, crop: move(state.crop, action.dx, action.dy, bounds) };
      break;
    case "drag":
      next = { ...state, crop: resize(state.crop, action.handle, action.dx, action.dy, bounds, ratio) };
      break;
    case "cropField":
      next = { ...state, crop: setField(state.crop, action.field, action.value, bounds, ratio) };
      break;
    case "ratio":
      if (!RATIOS.includes(action.value)) break;
      next = { ...state, ratio: action.value, crop: withRatio(inside(state.crop, bounds), ratioValue(action.value, bounds), bounds) };
      break;
    case "size":
      if (picture.natural) next = resized(state, action.side, action.value);
      break;
    case "percent": {
      if (!picture.natural || !picture.real || !(action.value > 0)) break;
      const s = clamp(action.value / 100, 0, state.enlarge ? MAX_PX : 1);
      next = { ...state, scale: limited(state, s, s) };
      break;
    }
    case "lock":
      next = { ...state, lock: !!action.value };
      break;
    case "enlarge": {
      const enlarge = !!action.value || !picture.real;
      const k = enlarge ? 1 : Math.min(1, 1 / state.scale.x, 1 / state.scale.y);
      next = { ...state, enlarge, scale: { x: state.scale.x * k, y: state.scale.y * k } };
      break;
    }
    case "set": {
      const value = Object.hasOwn(SETTABLE, action.name) ? SETTABLE[action.name](action.value) : undefined;
      if (value !== undefined) next = { ...state, [action.name]: value };
      break;
    }
    default:
  }
  return next === state || JSON.stringify(next) === JSON.stringify(state) ? state : next;
}

// What may be typed for a number now, [least, most]: crop and size in px, the border in pt, "percent"
// and "quality" as they are. null where nothing can be typed. A value inside is taken as it is.
const MIN_BORDER = 0.25;
const FIXED = { quality: [1, 100], hspace: [0, 200], vspace: [0, 200], radius: [0, 500], borderWidth: [MIN_BORDER, 6] };
export function limits(state, picture, name) {
  if (Object.hasOwn(FIXED, name)) return FIXED[name];
  if (!picture.natural || !state.crop) return null;
  const { crop, scale } = state, bounds = shownNatural(picture.natural, state.rotation), ratio = ratioValue(state.ratio, bounds);
  const mostOf = (side) => (state.enlarge ? MAX_PX : Math.min(MAX_PX, crop[side]));
  switch (name) {
    case "crop-x": return [0, bounds.width - crop.width];
    case "crop-y": return [0, bounds.height - crop.height];
    case "crop-width": return [1, Math.max(1, Math.round(ratio ? Math.min(bounds.width, bounds.height * ratio) : bounds.width))];
    case "crop-height": return [1, Math.max(1, Math.round(ratio ? Math.min(bounds.height, bounds.width / ratio) : bounds.height))];
    case "size-width":
    case "size-height": {
      const [side, other] = name === "size-width" ? ["width", "height"] : ["height", "width"];
      const share = (crop[side] * scale[side === "width" ? "x" : "y"]) / (crop[other] * scale[side === "width" ? "y" : "x"]);
      return [1, Math.max(1, Math.round(state.lock ? Math.min(mostOf(side), mostOf(other) * share) : mostOf(side)))];
    }
    case "percent": return [1, state.enlarge ? Math.max(1, Math.floor((MAX_PX * 100) / Math.max(crop.width, crop.height))) : 100];
    default: return null;
  }
}

// ---- undo and redo ----
export function history(first) {
  let states = [first], at = 0;
  return {
    present: () => states[at],
    push(state) {
      if (state === states[at]) return;
      states = states.slice(0, at + 1);
      states.push(state);
      // The state the picture was opened in stays.
      if (states.length > HISTORY_MOST) states.splice(1, 1);
      at = states.length - 1;
    },
    undo() { at = Math.max(0, at - 1); return states[at]; },
    redo() { at = Math.min(states.length - 1, at + 1); return states[at]; },
    canUndo: () => at > 0,
    canRedo: () => at < states.length - 1,
  };
}

// "Reset picture": crop, turn, mirror, size, resolution and effects as the picture was opened; its
// placing and its texts stay. The same object when there is nothing to put back.
const NOT_RESET = ["align", "wrap", "hspace", "vspace", "alt", "caption", "link"];
export function resetPicture(state, first) {
  const next = { ...first, ...Object.fromEntries(NOT_RESET.map((name) => [name, state[name]])) };
  return JSON.stringify(next) === JSON.stringify(state) ? state : next;
}

// ---- what follows ----
export const burns = (state, picture) => picture.pixels && state.effect === "burn" && (state.shadow || state.radius > 0);

// {size, encode, type, job}: size in the message; encode: the picture has to be written anew, then
// job is what the drawing adapter is handed:
//   {source: {x, y, width, height} in pixels of the source, rotation, flip: {horizontal, vertical},
//    width, height of the result, rect: {x, y, width, height} of the picture in it, radius,
//    border: {width, style, color} | null, shadow: {blur, offset} | null, type, quality}
export function plan(state, picture) {
  const size = sizeOf(state, picture);
  if (!picture.pixels || !size) return { size, encode: false, type: picture.type ?? null, job: null };
  const natural = picture.natural;
  const source = globalThis.CS.picture.cropRect(natural, state.crop, state.rotation, state.flip);
  const bounds = shownNatural(natural, state.rotation);
  const cut = { width: source.outWidth, height: source.outHeight };
  const output = state.preset === "all"
    ? globalThis.CS.picture.fit(cut, { width: MAX_PX, height: MAX_PX })
    : globalThis.CS.picture.outputSize(bounds, cut, size, Number(state.preset));
  const burn = burns(state, picture);
  const encode = burn || !isFull(state.crop, bounds) || state.rotation !== 0 || state.flip.horizontal
    || state.flip.vertical || state.format !== "keep"
    || (state.preset !== "all" && (output.width !== cut.width || output.height !== cut.height));
  // A photo with a drawn shadow stays a JPEG, on white; round corners need a type that has transparency.
  const type = state.format !== "keep" ? `image/${state.format}`
    : !encode ? picture.type
      : picture.type === "image/jpeg" && !(burn && state.radius > 0) ? "image/jpeg" : "image/png";
  if (!encode) return { size, encode, type, job: null };

  const k = output.width / size.width;
  const px = (n) => Math.round(n * k);
  let rect = { x: 0, y: 0, width: output.width, height: output.height };
  if (burn && state.shadow) {
    const x = Math.min(px(PAD.left), Math.floor((output.width - 1) / 2));
    const y = Math.min(px(PAD.top), Math.floor((output.height - 1) / 2));
    rect = { x, y, width: Math.max(1, output.width - x - px(PAD.right)), height: Math.max(1, output.height - y - px(PAD.bottom)) };
  }
  return {
    size, encode, type,
    job: {
      source: { x: source.x, y: source.y, width: source.width, height: source.height },
      rotation: source.rotation,
      flip: source.flip,
      width: output.width,
      height: output.height,
      rect,
      radius: burn ? Math.min(px(state.radius), Math.floor(Math.min(rect.width, rect.height) / 2)) : 0,
      border: burn && state.borderWidth > 0
        ? { width: Math.max(1, px(state.borderWidth / 0.75)), style: state.borderStyle, color: state.borderColor } : null,
      shadow: burn && state.shadow ? { blur: px(SHADOW.blur), offset: px(SHADOW.offset) } : null,
      type,
      quality: type === "image/jpeg" ? state.quality / 100 : undefined,
    },
  };
}

// Names of the messages that warn about the picture as it would be sent. bytes may be null.
export function warnings(state, picture, planned, bytes) {
  const out = [];
  const CS = globalThis.CS;
  if (planned.size && bytes && CS.picture.needsCompress(bytes, planned.size)) out.push("pictureWinWarnHeavy");
  const natural = picture.natural;
  if ((natural && (natural.width > MAX_PX || natural.height > MAX_PX))
    || (planned.size && (planned.size.width >= MAX_PX || planned.size.height >= MAX_PX))) out.push("pictureWinWarnLimit");
  if (planned.encode && picture.type === "image/gif") out.push("pictureWinWarnGif");
  const burn = burns(state, picture), jpeg = planned.type === "image/jpeg", photo = picture.type === "image/jpeg";
  if (planned.encode && jpeg && (!photo || (burn && state.radius > 0))) out.push("pictureWinWarnAlpha");
  if (planned.type === "image/webp") out.push("pictureWinWarnWebp");
  // The shadow is cast by a white shape under the picture.
  if (burn && state.shadow && !jpeg && !photo) out.push("pictureWinWarnShadowGround");
  if (burn) out.push("pictureWinWarnBurn");
  return out;
}
