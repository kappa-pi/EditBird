/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The messages of the picture window (docs/picture-window.md): what was read becomes a picture and
// its first state, and a state becomes the changes that are sent back: only what differs from what
// the message has. No DOM of the page is touched; needs engine/css-text.js, sanitize.js and
// picture.js on globalThis.CS.

import { burns, initialState, plan, sizeOf } from "./state.js";

const SHADOW_STYLE = "2pt 2pt 4pt #808080";
// The longest <img> that is read, in characters, without the bytes of data: addresses. The time of
// the parser grows with the square of the nesting: 8,192 characters of nested tags take 0.5 s in
// jsdom, 16,384 take 2.3 s.
export const MAX_HTML = 8192;
const DATA_BYTES = /"data:[^"<>]*"/gi;
// The form of a raster picture address. The mail program puts the file's name in it, percent-encoded.
const DATA_PICTURE = /^data:(image\/(?:png|jpeg|jpg|gif|bmp|webp))(?:;[a-z0-9=._%'()!*~-]+)*,/i;
const MAX_ADDRESS = 500;
// The largest side the engine takes for a picture.
const MAX_SIDE = 1000000;

const isText = (value) => typeof value === "string";
const positive = (n) => (Number.isFinite(n) && n > 0 && n <= MAX_SIDE ? Math.round(n) : null);
const sizePair = (value) => {
  const width = positive(value?.width), height = positive(value?.height);
  return width && height ? { width, height } : null;
};

export function typeOfData(url) {
  const found = DATA_PICTURE.exec(url ?? "");
  return found ? found[1].toLowerCase().replace("jpg", "jpeg") : null;
}

// The declarations of a style as {name: value}, the last one of a name counts.
function declarations(style) {
  const out = {};
  for (const { name, value, important } of globalThis.CS.cssText.parseDecls(style ?? "")) {
    delete out[name];
    out[name] = important ? `${value} !important` : value;
  }
  return out;
}

const PARAGRAPH = ["left", "center", "right", "justify"];

// The <img> of an answer, cleaned and without its addresses. window: the page's, for the parser and
// the sanitiser; nothing is loaded by either. {img, address, style, alt: as they were}
function element(html, window) {
  const parse = (text) => new window.DOMParser().parseFromString(text, "text/html").querySelector("img");
  const raw = parse(html);
  if (!raw) return null;
  raw.remove();
  const address = raw.getAttribute("src") ?? "", style = raw.getAttribute("style") ?? "", alt = raw.getAttribute("alt");
  // The address is not sent back, so it needs no check.
  for (const name of ["src", "srcset", "sizes"]) raw.removeAttribute(name);
  // The sanitiser takes "display" away: a picture its own style centres is known before that.
  const selfCentred = globalThis.CS.picture.read(raw).align === "center";
  const img = parse(globalThis.CS.sanitize.clean(raw.outerHTML, { window }).html);
  if (!img) return null;
  img.remove();
  return { img, address, style, alt, selfCentred };
}

// The answer to picture-read as {info, data}: data is the bytes of the picture as a data: address,
// or null. null for an answer that holds no picture, {error: name of a message} for one that is not
// taken.
export function readAnswer(answer, window) {
  if (!answer?.ok || !isText(answer.html)) return null;
  if (answer.html.replace(DATA_BYTES, "").length > MAX_HTML) return { error: "pictureWinErrLong" };
  const CS = globalThis.CS;
  const found = element(answer.html, window);
  if (!found) return null;
  const { img, address } = found;
  const attrs = {};
  for (const { name, value } of img.attributes) if (name !== "style") attrs[name] = value;
  // It is text: the sanitiser would drop one that holds the end of a tag.
  if (found.alt !== null) attrs.alt = found.alt;
  const style = declarations(img.getAttribute("style"));
  const display = CS.cssText.getProp(found.style, "display");
  if (display) style.display = display;

  const settings = CS.picture.read(img);
  const caption = isText(answer.caption) ? answer.caption.trim() : "";
  const paragraphAlign = PARAGRAPH.includes(answer.paragraphAlign) ? answer.paragraphAlign : null;
  // A picture with a caption stands as its table does.
  const place = caption ? answer.place ?? {} : settings.wrap ? settings
    : { align: found.selfCentred ? "center" : paragraphAlign === "justify" ? null : paragraphAlign };
  const wrap = place.wrap === true;
  const radius = CS.cssText.toPt(CS.cssText.splitValue(style["border-radius"] ?? "")[0] ?? "");
  const shadow = style["box-shadow"];
  const info = {
    token: isText(answer.token) ? answer.token : "",
    attrs,
    style,
    // to be shown only
    address: address.slice(0, MAX_ADDRESS),
    given: {
      width: settings.widthPx,
      height: settings.heightPx,
      align: place.align ?? "inline",
      wrap,
      hspace: wrap ? place.hspace : null,
      vspace: wrap ? place.vspace : null,
      border: settings.border,
      shadow: !!shadow && shadow !== "none",
      radius: radius ? Math.round(radius / 0.75) : 0,
      alt: attrs.alt ?? "",
      caption,
      link: isText(answer.link) ? answer.link : "",
    },
    paragraphAlign,
    selfCentred: found.selfCentred && !caption && !settings.wrap,
    natural: sizePair(answer.natural),
    shown: sizePair(answer.shown),
    quoted: answer.quoted === true,
    canApply: answer.canApply !== false,
    insert: answer.insert === true,
  };
  const percent = [attrs.width, attrs.height, style.width, style.height].some((side) => /%/.test(side ?? ""));
  if (info.shown && (percent || (!info.given.width && !info.given.height))) Object.assign(info.given, info.shown);
  const data = [answer.data, address].find((url) => typeOfData(url)) ?? null;
  return { info, data };
}

// The picture and its first state. decoded: {width, height} of the bytes, or null when the window
// has none or they cannot be drawn.
export function open(info, data, decoded) {
  const real = sizePair(decoded) ?? info.natural;
  const written = info.given.width && info.given.height ? { width: info.given.width, height: info.given.height } : null;
  const picture = {
    natural: real ?? written,
    real: !!real,
    pixels: !!sizePair(decoded),
    type: typeOfData(data),
    bytes: data ? globalThis.CS.picture.dataUrlBytes(data) : null,
  };
  return { picture, state: initialState(picture, info.given) };
}

// ---- links ----
const LABEL = "[\\p{L}\\p{N}\\p{M}_-]+";
const TAIL = "(?::\\d{1,5})?(?:[/?#][^\\s\\\\<>\"]*)?";
const WEB = new RegExp(`^https?://(?:${LABEL}(?:\\.${LABEL})*\\.?|\\[[0-9a-f:.]+\\])${TAIL}$`, "iu");
// Without a scheme: a name with a dot whose last part can be a domain, or the four numbers.
const BARE = new RegExp(`^(?:(?:${LABEL}\\.)+(?=[\\p{N}_-]*\\p{L})[\\p{L}\\p{N}\\p{M}_-]{2,}|\\d{1,3}(?:\\.\\d{1,3}){3})${TAIL}$`, "iu");
const ADDRESS = new RegExp(`^[^\\s@/:?#<>"\\\\]+@(?:${LABEL}\\.)+${LABEL}$`, "u");

// The address a picture's link gets: "" for none, null for one that is not taken. Characters that do
// not show (control, zero width, direction) are taken out; what comes back is taken again as it is.
export function normalizeLink(text) {
  const value = String(text ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  if (value === "") return "";
  if (/^#[^\s<>"]+$/.test(value) || WEB.test(value)) return value;
  if (BARE.test(value)) return `https://${value}`;
  if (ADDRESS.test(value)) return `mailto:${value}`;
  const [, scheme, rest] = /^(mailto|tel):(.*)$/i.exec(value) ?? [];
  if (!scheme || /[<>"\\]/.test(rest)) return null;
  if (scheme.toLowerCase() === "tel") {
    const number = rest.replace(/\s/g, "");
    return /^[-+\d().*#;=a-z]*$/i.test(number) && /\d/.test(number) ? `tel:${number}` : null;
  }
  const [, to, query = ""] = /^([^?]*)(\?.+)?$/.exec(rest) ?? [];
  if (to === undefined || /\s/.test(to.trim()) || !(to.trim() ? to.includes("@") : query)) return null;
  return `mailto:${to.trim()}${query.trim().replace(/\s/g, "%20")}`;
}

// ---- what is sent ----
// What the window writes, in groups that change together: the names of attributes and properties.
const SIDE = "(-(top|right|bottom|left))?";
const GROUPS = {
  size: { attrs: ["width", "height"], style: /^(width|height)$/ },
  place: { attrs: ["align", "hspace", "vspace"], style: new RegExp(`^(float|display|margin${SIDE})$`) },
  border: { attrs: ["border"], style: new RegExp(`^border${SIDE}(-(width|style|color))?$`) },
  radius: { attrs: [], style: /^border(-(top|bottom)-(left|right))?-radius$/ },
  shadow: { attrs: [], style: /^box-shadow$/ },
  alt: { attrs: ["alt"], style: /^$/ },
};
// What belongs to the picture that was replaced, and the mail program's mark for a linked picture.
const OLD_PICTURE = ["srcset", "sizes", "moz-do-not-send"];

const floats = (state) => state.wrap && (state.align === "left" || state.align === "right");
const captionOf = (state) => state.caption.trim();
const isFixed = (...sides) => sides.some((side) => /^\s*[.\d]/.test(side ?? ""));

// What the message has when `state` is applied: {attrs, style, paragraph, link, caption, job}. A
// group whose settings are those the picture was opened with (first) is as it was read. now: what the
// message has already, null before the first apply.
export function wanted(info, first, state, picture, now = null) {
  const { job, size } = plan(state, picture);
  const drawn = burns(state, picture), caption = captionOf(state);
  const same = (...names) => names.every((name) => state[name] === first[name]);
  const attrs = {}, style = {};
  const read = (name) => {
    for (const attr of GROUPS[name].attrs) attrs[attr] = info.attrs[attr] ?? null;
    for (const [prop, value] of Object.entries(info.style)) if (GROUPS[name].style.test(prop)) style[prop] = value;
  };
  // made: {attrs, style}, the new form of the group
  const write = (name, made = {}) => {
    for (const attr of GROUPS[name].attrs) attrs[attr] = made.attrs?.[attr] ?? null;
    for (const prop of Object.keys(info.style)) if (GROUPS[name].style.test(prop)) style[prop] = null;
    for (const [prop, value] of Object.entries(made.style ?? {})) {
      if (!GROUPS[name].style.test(prop)) continue;
      delete style[prop];
      style[prop] = value;
    }
  };
  const placed = !caption && floats(state);
  const form = globalThis.CS.picture.attributes({
    widthPx: size?.width, heightPx: size?.height, align: state.align, wrap: placed, hspace: state.hspace, vspace: state.vspace,
    border: state.borderWidth ? { width: state.borderWidth, style: state.borderStyle, color: state.borderColor } : null,
  }, "");
  const made = { attrs: form.attrs, style: declarations(form.style) };

  // A new picture has other pixels, a new caption block needs a width in px: then a width that is not
  // fixed is written.
  const sides = [info.attrs.width, info.style.width];
  const keepsSize = !info.insert && JSON.stringify(size) === JSON.stringify(sizeOf(first, picture)) && (!job || isFixed(...sides))
    && (!caption || !!captionOf(first) || (isFixed(...sides) && !/%/.test(sides.join())));
  if (!size || keepsSize) read("size");
  else write("size", made);

  // Its own margins stay unless the picture is or was wrapped, or was centred by them. "display"
  // cannot be written, so a picture that lost it is centred by its paragraph from then on.
  const lost = !!info.style.display && now?.style.display === null;
  const placing = (s) => (captionOf(s) ? "table" : floats(s) ? `${s.align} ${s.hspace} ${s.vspace}` : "");
  const selfCentred = info.selfCentred && !lost && state.align === "center" && !caption;
  if (placing(state) === placing(first) && (!info.selfCentred || selfCentred)) read("place");
  else write("place", made);
  if (lost) style.display = null;

  const line = (s) => (s.borderWidth > 0 ? [s.borderWidth, s.borderStyle, s.borderColor].join() : "");
  if (line(state) === line(first) && !(drawn && line(state))) read("border");
  else write("border", drawn ? {} : made);
  if (state.radius === first.radius && !drawn) read("radius");
  else write("radius", state.radius && !drawn ? { style: { "border-radius": `${state.radius}px` } } : {});
  if (state.shadow === first.shadow && !drawn) read("shadow");
  else write("shadow", state.shadow && !drawn ? { style: { "box-shadow": SHADOW_STYLE } } : {});
  if (state.alt === first.alt) read("alt");
  else write("alt", { attrs: { alt: state.alt } });

  // The alignment of the paragraph is changed only when the person chose one, or takes back the one
  // that was read from it. undefined: a caption block has the placing, the paragraph stays.
  let paragraph;
  if (caption) paragraph = undefined;
  else if (captionOf(first)) paragraph = floats(state) || state.align === "inline" ? null : state.align;
  else if (same("align", "wrap") && !(info.selfCentred && lost)) paragraph = info.paragraphAlign;
  else if (floats(state) || state.align === "inline") {
    paragraph = first.align !== "inline" && !floats(first) && !info.selfCentred ? null : info.paragraphAlign;
  } else paragraph = state.align;

  return {
    attrs, style, paragraph,
    // null: an address that is not taken
    link: state.link === first.link ? info.given.link : normalizeLink(state.link),
    caption: caption ? {
      text: caption, widthPx: size?.width ?? null, align: state.align, wrap: placed || floats(state),
      hspace: floats(state) ? state.hspace : null, vspace: floats(state) ? state.vspace : null,
    } : null,
    job: job && JSON.stringify(job),
  };
}

// The message picture-apply for going from `now` to `next` (both from wanted()). read: what the
// picture had when it was read. force: the message is not as it was, so everything that was changed
// since the picture was read is said again. data: the written picture, or the one that was read when
// `next` needs none (needsPicture()).
export const needsPicture = (now, next, force = false) => next.job !== now.job || (force && next.job !== null);
export function applyMessage(info, now, next, { read = now, data = null, force = false } = {}) {
  const differs = (get) => get(next) !== get(now) || (force && get(next) !== get(read));
  const message = { cs: "picture-apply", token: info.token, attrs: {}, style: {}, paragraph: "keep", link: null, caption: null };
  if (needsPicture(now, next, force)) {
    message.attrs.src = data;
    for (const name of OLD_PICTURE) message.attrs[name] = null;
  }
  for (const group of Object.values(GROUPS)) {
    for (const name of group.attrs) {
      if (differs((form) => form.attrs[name] ?? null)) message.attrs[name] = next.attrs[name];
    }
    // Shorthands and sides depend on each other: a group of properties goes as a whole.
    const names = [...new Set([next, now, read].flatMap((form) => Object.keys(form.style)))].filter((name) => group.style.test(name));
    const isKept = (name) => name === "display" && next.style.display;
    if (!names.some((name) => !isKept(name) && differs((form) => form.style[name] ?? null))) continue;
    for (const name of names) if (!isKept(name)) message.style[name] = next.style[name] ?? null;
  }
  if (next.paragraph !== undefined && differs((form) => form.paragraph)) message.paragraph = next.paragraph ?? "none";
  if (differs((form) => form.link)) message.link = normalizeLink(next.link);
  if (differs((form) => JSON.stringify(form.caption))) {
    const sameText = (form) => form.caption?.text === next.caption?.text;
    message.caption = next.caption ? { ...next.caption, text: sameText(now) && (!force || sameText(read)) ? null : next.caption.text } : "";
  }
  if (force) message.force = true;
  return message;
}

export const changesNothing = (message) => !Object.keys(message.attrs).length && !Object.keys(message.style).length
  && message.paragraph === "keep" && message.link === null && message.caption === null;

// The name of what keeps `next` from being sent, or null.
export function refusal(now, next) {
  if (next.link !== now.link && (next.link === null || normalizeLink(next.link) === null)) return "pictureWinErrLink";
  return next.caption && !next.caption.widthPx && JSON.stringify(next.caption) !== JSON.stringify(now.caption)
    ? "pictureWinErrCaptionSize" : null;
}

const ERRORS = {
  "no-picture": "pictureWinErrNoPicture",
  "gone": "pictureWinErrGone",
  "changed": "pictureWinErrChanged",
  "fence": "pictureWinErrFence",
  "plain-text": "pictureWinErrPlainText",
  "not-ready": "pictureWinErrNotReady",
  "not-applied": "pictureWinErrNotApplied",
  "not-restored": "pictureWinErrNotRestored",
  "bad-argument": "pictureWinErrBadArgument",
};
export const errorName = (code) => (Object.hasOwn(ERRORS, code) ? ERRORS[code] : "pictureWinErrUnknown");
