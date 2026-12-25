/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Stand-ins for the tests of the picture window: a drawing adapter that records its calls (there is
// no canvas here), a compose side that follows docs/picture-window.md, and the page in jsdom.

import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { JSDOM } from "jsdom";

const src = (path) => new URL(`../../../src/${path}`, import.meta.url);
const EN = JSON.parse(readFileSync(src("_locales/en/messages.json"), "utf8"));

// A data: address whose "bytes" are as many as asked.
export const dataUrl = (bytes, type = "image/png") => `data:${type};base64,${"A".repeat(Math.ceil(bytes / 3) * 4)}`;

export function fakeAdapter(sizes = {}) {
  const calls = { decode: [], view: [], encode: [] };
  return {
    calls,
    async decode(url) {
      calls.decode.push(url);
      if (!sizes[url]) throw new Error("cannot be read");
      return { ...sizes[url], image: url };
    },
    view(canvas, decoded, rotation, flip) {
      calls.view.push({ rotation, flip: { ...flip } });
    },
    async encode(decoded, job) {
      calls.encode.push(structuredClone(job));
      const url = dataUrl(Math.ceil((job.width * job.height) / 10), job.type);
      return { dataUrl: url, bytes: globalThis.CS.picture.dataUrlBytes(url) };
    },
  };
}

// The <img> after a picture-apply, as docs/picture-window.md says; null when the request is not of the
// form that is taken.
const ATTRS = ["src", "width", "height", "align", "hspace", "vspace", "border", "alt", "srcset", "sizes", "moz-do-not-send"];
const STYLE = /^(width|height|float|display|margin(-(top|right|bottom|left))?|border(-(top|right|bottom|left))?(-(width|style|color))?|border(-(top|bottom)-(left|right))?-radius|box-shadow)$/;
const RASTER = /^data:image\/(png|jpeg|jpg|gif|bmp|webp)(;[a-z0-9=._-]+)*,/i;
const parser = new JSDOM("").window;
export const imgOf = (html) => new parser.DOMParser().parseFromString(html, "text/html").querySelector("img");
export function changedImg(html, { attrs, style }) {
  const { cssText, sanitize } = globalThis.CS;
  const names = Object.keys(attrs), props = Object.keys(style), given = (part) => Object.entries(part).filter(([, value]) => value !== null);
  if (names.some((name) => !ATTRS.includes(name)) || props.some((name) => !STYLE.test(name))) return null;
  if ("src" in attrs && !RASTER.test(attrs.src)) return null;
  const blank = parser.document.createElement("img");
  for (const [name, value] of given(attrs)) blank.setAttribute(name, value);
  blank.setAttribute("style", given(style).map(([name, value]) => `${name}: ${value}`).join("; "));
  const clean = imgOf(sanitize.clean(blank.outerHTML, { window: parser }).html), img = imgOf(html);
  if (attrs.alt) clean.setAttribute("alt", attrs.alt); // it is text
  for (const name of names) {
    if (clean.hasAttribute(name)) img.setAttribute(name, clean.getAttribute(name));
    else img.removeAttribute(name);
  }
  const kept = cssText.parseDecls(img.getAttribute("style") ?? "").filter((d) => !props.includes(d.name));
  const text = cssText.serializeDecls([...kept, ...cssText.parseDecls(clean.getAttribute("style") ?? "")]);
  if (text) img.setAttribute("style", text);
  else img.removeAttribute("style");
  return img.outerHTML;
}

// The message and the compose side of it. picture: {html, data, natural, paragraphAlign, link,
// caption, place, quoted, canApply, shown, insert}.
export function fakeCompose(picture) {
  const message = { paragraphAlign: null, link: "", caption: "", place: null, ...picture };
  let version = 0;
  const read = new Map();
  const snapshot = () => JSON.stringify([message.html, message.paragraphAlign, message.link, message.caption, message.place]);
  const token = () => {
    version += 1;
    read.set(`t${version}`, snapshot());
    return `t${version}`;
  };
  const compose = {
    message,
    log: [],
    // what the next picture-apply answers instead
    fail: null,
    answer(request) {
      compose.log.push(structuredClone(request));
      if (request.cs === "picture-read") {
        if (!message.html) return { ok: false, error: "no-picture" };
        const { html, data = null, natural = null, shown = null, paragraphAlign, link, caption, place, quoted = false, insert = false } = message;
        return { ok: true, token: token(), html, data, natural, shown, paragraphAlign, link, caption, place, quoted, canApply: message.canApply ?? !quoted, insert };
      }
      if (request.cs !== "picture-apply") return undefined;
      if (compose.fail) {
        const error = compose.fail;
        compose.fail = null;
        return { ok: false, error };
      }
      if (message.quoted && message.canApply !== true) return { ok: false, error: "fence" };
      if (!message.html) return { ok: false, error: "gone" };
      if (!request.force && read.get(request.token) !== snapshot()) return { ok: false, error: "changed", possible: true, token: token() };
      const html = changedImg(message.html, request);
      if (!html) return { ok: false, error: "bad-argument" };
      message.html = html;
      if (request.paragraph !== "keep") message.paragraphAlign = request.paragraph === "none" ? null : request.paragraph;
      if (request.link !== null) message.link = request.link;
      if (request.caption === "") Object.assign(message, { caption: "", place: null });
      else if (request.caption) {
        const { text, ...place } = request.caption;
        Object.assign(message, { caption: text ?? message.caption, place });
      }
      return { ok: true, steps: 1, token: token() };
    },
  };
  return compose;
}

// Loads picture.html with its classic scripts and starts its module with the fake adapter.
export async function openPage({ compose, adapter, query = "?tab=7", answers = true, stored = {}, mark = "." }) {
  const html = readFileSync(src("ui/picture/picture.html"), "utf8");
  const dom = new JSDOM(html, { url: `https://page.invalid/ui/picture/picture.html${query}`, pretendToBeVisual: true });
  const { window } = dom;
  const closed = { count: 0 }, focused = { count: 0 };
  let listener = null;
  Object.assign(globalThis, {
    window, document: window.document, location: window.location,
    messenger: {
      i18n: {
        getMessage: (name, subs = []) => (name === "decimalMark" ? mark : [name, ...subs].join(" ")),
        getUILanguage: () => "en",
      },
      runtime: { getURL: (path) => path, onMessage: { addListener: (run) => { listener = run; } } },
      storage: { local: { get: async () => stored, set: async (value) => { Object.assign(stored, value); } } },
      tabs: {
        sendMessage: async (id, request) => {
          if (!answers) throw new Error("Could not establish connection");
          return structuredClone(compose.answer(request));
        },
      },
      windows: { getCurrent: async () => ({ id: 1 }), remove: async () => { closed.count += 1; }, update: async () => { focused.count += 1; } },
    },
  });
  for (const script of window.document.querySelectorAll("script[src]")) {
    if (script.type !== "module") await import(src(`ui/picture/${script.getAttribute("src")}`));
  }
  const { start } = await import(src("ui/picture/picture.js"));
  await start({ adapter });

  const $ = (id) => window.document.getElementById(id);
  const fire = (target, type, init = {}) => {
    const Kind = type.startsWith("key") ? window.KeyboardEvent : type.startsWith("pointer") ? window.MouseEvent : window.Event;
    const event = new Kind(type, { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };
  return {
    window, $, fire, closed, focused, stored,
    // a message from the background
    receive: (message) => listener(message),
    key: (id, key, more = {}) => fire(typeof id === "string" ? $(id) : id, "keydown", { key, ...more }),
    // A value typed into a field and taken as the field is left.
    type(id, value) {
      $(id).value = value;
      fire($(id), "input");
      fire($(id), "change");
    },
    choose(id, value) {
      $(id).value = value;
      fire($(id), "change");
    },
    tick: (id) => $(id).click(),
    // Past the pause after which the picture is written, and the promises behind it.
    settle: () => sleep(20),
    written: () => sleep(350),
  };
}

export const textsOfTheAddOn = EN;
