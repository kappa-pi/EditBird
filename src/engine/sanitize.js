/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.sanitize: the one way foreign HTML gets into a message.
// Needs vendor/purify.min.js and engine/css-text.js loaded first.
(function (CS) {
  "use strict";

  const ADD_ATTR = [
    "hspace", "vspace", "align", "valign", "bgcolor", "border", "cellpadding", "cellspacing",
    "width", "height", "nowrap", "colspan", "rowspan", "start", "type", "value", "color",
    "face", "size", "data-cs-style", "data-cs-num", "data-cs-table-style",
  ];

  // Our own attributes: names and settings, no addresses.
  const MARKERS = new Set(["data-cs-style", "data-cs-num", "data-cs-table-style"]);

  const FORBID_TAGS = [
    "style", "form", "input", "button", "select", "textarea", "svg", "math", "audio", "video",
    // Nobody sees what is in them, but it would be sent.
    "template", "title",
  ];

  const SIDES = ["top", "right", "bottom", "left"];
  const BORDER_PARTS = ["width", "style", "color"];

  const STYLE_PROPERTIES = new Set([
    "font-family", "font-size", "font-weight", "font-style", "font-variant",
    "text-decoration", "text-decoration-line", "text-transform", "color", "background-color",
    "line-height", "mso-line-height-rule",
    "margin", ...SIDES.map((s) => `margin-${s}`),
    "padding", ...SIDES.map((s) => `padding-${s}`),
    "width", "height",
    "border", ...SIDES.map((s) => `border-${s}`),
    ...BORDER_PARTS.map((p) => `border-${p}`),
    ...SIDES.flatMap((s) => BORDER_PARTS.map((p) => `border-${s}-${p}`)),
    "border-collapse", "border-spacing",
    "text-align", "vertical-align", "text-indent", "list-style-type", "white-space", "direction",
    "float", "border-radius", "box-shadow",
  ]);

  const URL_ATTRIBUTES = new Set([
    "href", "src", "srcset", "background", "poster", "cite", "longdesc", "usemap",
    "action", "formaction", "xlink:href",
  ]);

  const SCHEMES = new Set(["http", "https", "mailto", "tel", "cid"]);
  // Not even keepUrls lets these through. data: still has to pass the picture rule.
  const NEVER_KEPT = /^(?:javascript|vbscript|file|blob|data):/i;
  const RASTER_DATA = /^data:image\/(?:png|jpeg|jpg|gif|bmp|webp)(?:;[a-z0-9=._-]+)*,/i;
  // Characters a browser ignores inside an address.
  // eslint-disable-next-line no-control-regex
  const IGNORED = /[\u0000-\u0020\u00a0\u1680\u180e\u2000-\u2029\u205f\u3000]/g;

  function addressAllowed(tag, attribute, value, keep) {
    const compact = value.replace(IGNORED, "");
    if (compact === "") return true;
    // Before keepUrls: every address of the list is looked at by itself.
    if (attribute === "srcset") {
      return value.split(",").every((entry) => {
        const url = entry.trim().split(/\s+/)[0];
        return url === "" || addressAllowed(tag, "src-candidate", url, keep);
      });
    }
    if (keep.has(value) && !NEVER_KEPT.test(compact)) return true;
    if (attribute === "usemap" && compact.startsWith("#")) return true;
    // A link to a place inside the message.
    if (attribute === "href" && /^#./.test(compact)) return true;
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(compact);
    if (!scheme) return false;
    const name = scheme[1].toLowerCase();
    if (name === "data") return tag === "img" && attribute === "src" && RASTER_DATA.test(compact);
    // Thunderbird names the quoted message with cite="mid:...".
    if (name === "mid") return attribute === "cite";
    return SCHEMES.has(name);
  }

  // The value without its quoted parts; null when a quote never closes.
  function quotedPartsRemoved(value) {
    let out = "", from = 0;
    for (let i = 0; i < value.length; i += 1) {
      const quote = value[i];
      if (quote !== '"' && quote !== "'") continue;
      out += value.slice(from, i);
      for (i += 1; value[i] !== quote; i += 1) {
        if (value[i] === "\\") {
          i += 1;
          if (/[\n\r\u2028\u2029]/.test(value[i] ?? "")) return null;
        }
        if (i >= value.length) return null;
      }
      from = i + 1;
    }
    return out + value.slice(from);
  }

  // The only functions a value may use. Everything else could load a picture,
  // now or in a later version of CSS.
  const FUNCTIONS = new Set(["rgb", "rgba", "hsl", "hsla", "calc"]);

  function functionsAllowed(bare) {
    // the word before each "("
    return bare.split("(").slice(0, -1).map((part) => part.split(/[\s),/*+]/).pop())
      .every((name) => name === "" || FUNCTIONS.has(name.toLowerCase()));
  }

  function valueAllowed(value) {
    const bare = quotedPartsRemoved(value);
    if (bare === null || /["'\\{}<]/.test(bare)) return false;
    let depth = 0;
    for (const c of bare) {
      if (c === "(") depth += 1;
      else if (c === ")") depth -= 1;
      if (depth < 0) return false;
    }
    return depth === 0 && functionsAllowed(bare)
      && !/url\s*\(|expression\s*\(|javascript:|-moz-binding/i.test(bare);
  }

  // Text of size 0 is not seen by the writer, but it would be sent.
  const ZERO_SIZE = /^(?:[+-]?(?:0+(?:\.0*)?|\.0+)(?:e[+-]?\d+)?(?:[a-z]+|%)?|calc\([^1-9]*\))$/i;

  // Returns null when the text may stay exactly as written.
  function filterStyle(text, report) {
    const { decls, clean, dropped } = CS.cssText.scan(text);
    const kept = [];
    for (const d of decls) {
      if (STYLE_PROPERTIES.has(d.name) && valueAllowed(d.value)
          && !(d.name === "font-size" && ZERO_SIZE.test(d.value))) kept.push(d);
      else report("style", d.name);
    }
    for (let i = 0; i < dropped; i += 1) report("style", "(unreadable)");
    if (clean && kept.length === decls.length) return null;
    return CS.cssText.serializeDecls(kept);
  }

  // The value that counts: the last one, unless another one is !important.
  function effective(decls, name) {
    const own = decls.filter((d) => d.name === name);
    const last = own.filter((d) => d.important).pop() || own.pop();
    return last ? last.value.toLowerCase() : null;
  }

  // Hidden in the mail program of the writer. mso-hide alone does not hide
  // anything there, so it does not count.
  function isHidden(style, hiddenAttribute) {
    const { decls } = CS.cssText.scan(style);
    const display = effective(decls, "display");
    if (display === null ? hiddenAttribute : display === "none") return true;
    return ["hidden", "collapse"].includes(effective(decls, "visibility"));
  }

  // What the mail program marks a quote, a reply line, a forwarded message and a signature with. In
  // the writer's own text such a mark would make it a part of others, which no command changes.
  const FENCE_CLASSES = new Set(["moz-signature", "moz-cite-prefix", "moz-forward-container"]);
  const unmarked = (value) => value.split(/\s+/).filter((c) => c && !FENCE_CLASSES.has(c.toLowerCase())).join(" ");

  const instances = new WeakMap();

  function instanceFor(window) {
    let entry = instances.get(window);
    if (entry) return entry;
    const factory = globalThis.DOMPurify;
    if (!factory) throw new Error("vendor/purify.min.js is not loaded");
    const purify = factory(window);
    if (!purify.isSupported) throw new Error("This window cannot run the sanitiser");
    entry = { purify, call: null };
    // Taken from the prototype: a form control named "remove" must not get in the way.
    const { getAttribute, hasAttribute, remove, replaceChildren } = window.Element.prototype;
    purify.addHook("uponSanitizeElement", (node, data) => {
      if (node.nodeType !== 1) return;
      const style = getAttribute.call(node, "style") || "";
      if (!isHidden(style, hasAttribute.call(node, "hidden"))) return;
      // The properties that hide are not on the list. Without them the text would
      // show up in the message, so it goes with its element.
      entry.call.report("hidden", data.tagName);
      if (data.tagName === "body") replaceChildren.call(node);
      else remove.call(node);
    });
    purify.addHook("uponSanitizeAttribute", (node, data) => {
      const { report, keep, handled, ours } = entry.call;
      const name = data.attrName;
      const own = () => {
        if (!handled.has(node)) handled.set(node, new Set());
        handled.get(node).add(name);
      };
      if (ours && ((name === "class" && unmarked(data.attrValue) !== data.attrValue.split(/\s+/).filter(Boolean).join(" "))
          || (name === "type" && node.nodeName.toLowerCase() === "blockquote" && data.attrValue.toLowerCase() === "cite"))) {
        report("mark", name);
        const rest = name === "class" ? unmarked(data.attrValue) : "";
        if (rest) data.attrValue = rest;
        else {
          own();
          data.keepAttr = false;
        }
      } else if (name === "style") {
        const filtered = filterStyle(data.attrValue, report);
        if (filtered === null) {
          data.forceKeepAttr = true;
        } else if (filtered === "") {
          own();
          data.keepAttr = false;
        } else {
          data.attrValue = filtered;
        }
      } else if (name === "hidden") {
        // Still here, so display made the element visible. It must stay visible.
        data.keepAttr = false;
      } else if (MARKERS.has(name)) {
        // Our own markers are names, not addresses: a colon in one is harmless.
        data.forceKeepAttr = true;
      } else if (name === "moz-do-not-send") {
        // The mail program's own mark on a picture: linked (true) or sent with the message (false).
        if (node.nodeName.toLowerCase() === "img" && /^(?:true|false)$/.test(getAttribute.call(node, name))) {
          data.forceKeepAttr = true;
        }
      } else if (URL_ATTRIBUTES.has(name) && data.allowedAttributes[name]) {
        const tag = node.nodeName.toLowerCase();
        if (addressAllowed(tag, name, data.attrValue, keep)) {
          data.forceKeepAttr = true;
        } else {
          report("address", name);
          own();
          data.keepAttr = false;
        }
      }
    });
    instances.set(window, entry);
    return entry;
  }

  // options: window; keepUrls: addresses that may stay; own: the HTML becomes the writer's own text, so
  // the marks of a quote, a reply line, a forwarded message and a signature go (their elements stay).
  function clean(html, options) {
    const { window, keepUrls, own } = options || {};
    if (!window) throw new TypeError("clean() needs a window");
    const entry = instanceFor(window);
    const counts = new Map();
    const report = (kind, name) => {
      const key = `${kind} ${name}`;
      if (!counts.has(key)) counts.set(key, { kind, name, count: 0 });
      counts.get(key).count += 1;
    };
    const handled = new Map();
    entry.call = { report, keep: new Set(keepUrls || []), handled, ours: own === true };
    const input = String(html ?? "");
    let result;
    try {
      result = entry.purify.sanitize(input, {
        ALLOW_DATA_ATTR: false,
        ADD_ATTR,
        FORBID_TAGS,
        // Leading <style> or <meta> must be seen and reported, not lost unseen.
        FORCE_BODY: true,
      });
      entry.purify.removed.forEach((item, index) => {
        if (item.element) {
          const name = item.element.nodeName.toLowerCase();
          // The first entry is the marker FORCE_BODY puts in and takes out.
          if (index === 0 && name === "remove") return;
          if (name === "#comment") report("comment", name);
          else report("tag", name);
        } else if (item.attribute) {
          const name = item.attribute.name.toLowerCase();
          if (!handled.get(item.from)?.has(name)) report("attribute", name);
        }
      });
    } finally {
      entry.call = null;
    }
    return { html: result, removed: [...counts.values()] };
  }

  CS.sanitize = {
    clean,
    styleProperties: () => [...STYLE_PROPERTIES],
  };
})((globalThis.CS = globalThis.CS || {}));
