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
    "line-height", "mso-line-height-rule", "mso-line-height-alt",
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
    "href", "src", "poster", "cite", "longdesc", "usemap", "xlink:href",
  ]);
  // Never kept, whatever their address: further pictures the writer does not see, and targets of
  // forms. The colour form of a background is bgcolor and stays.
  const REMOVED_ATTRIBUTES = new Set(["srcset", "background", "action", "formaction"]);

  const SCHEMES = new Set(["http", "https", "mailto", "tel", "cid"]);
  // Not even keepUrls lets these through. data: still has to pass the picture rule.
  const NEVER_KEPT = /^(?:javascript|vbscript|file|blob|data):/i;
  // The mail program writes the file name of a picture as a parameter, percent encoded.
  const RASTER_DATA = /^data:image\/(?:png|jpeg|jpg|gif|bmp|webp)(?:;[a-z0-9=._%!~*'()-]+)*,/i;
  // Characters a browser ignores inside an address.
  // eslint-disable-next-line no-control-regex
  const IGNORED = /[\u0000-\u0020\u00a0\u1680\u180e\u2000-\u2029\u205f\u3000]/g;

  function addressAllowed(tag, attribute, value, keep, messagePictures) {
    const compact = value.replace(IGNORED, "");
    if (compact === "") return true;
    // Before keepUrls: every address of the list is looked at by itself.
    if (keep.has(value) && !NEVER_KEPT.test(compact)) return true;
    if (attribute === "usemap" && compact.startsWith("#")) return true;
    // A link to a place inside the message.
    if (attribute === "href" && /^#./.test(compact)) return true;
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(compact);
    if (!scheme) return false;
    const name = scheme[1].toLowerCase();
    // A picture of a stored message, as the mail program's own paste leaves it.
    if (messagePictures && tag === "img" && attribute === "src" && (name === "mailbox" || name === "imap")) return true;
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
  const isMarked = (value) => value.split(/\s+/).some((c) => FENCE_CLASSES.has(c.toLowerCase()));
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
      if (ours && ((name === "class" && isMarked(data.attrValue))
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
      } else if (REMOVED_ATTRIBUTES.has(name)) {
        report("address", name);
        own();
        data.keepAttr = false;
      } else if (URL_ATTRIBUTES.has(name) && data.allowedAttributes[name]) {
        const tag = node.nodeName.toLowerCase();
        if (addressAllowed(tag, name, data.attrValue, keep, entry.call.messagePictures)) {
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
    const { window, keepUrls, messagePictures, own } = options || {};
    if (!window) throw new TypeError("clean() needs a window");
    const entry = instanceFor(window);
    const counts = new Map();
    const report = (kind, name) => {
      const key = `${kind} ${name}`;
      if (!counts.has(key)) counts.set(key, { kind, name, count: 0 });
      counts.get(key).count += 1;
    };
    const handled = new Map();
    entry.call = { report, keep: new Set(keepUrls || []), messagePictures, handled, ours: own === true };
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

  // ---- the safety pass ----
  // For HTML that is the writer's message already, a table of it as the table window sends it back.
  // Only what can act is taken out: scripts and other active elements, event attributes and unsafe
  // addresses. Hidden content, classes, styles, Office properties, comments and our own marks stay.
  // What the reader of the message sees and what cannot stay is not dropped unsaid: `refused` names it.

  // Gone with all that is in them: it runs, loads or embeds something, or is never shown.
  const ACTIVE = new Set(["script", "iframe", "frame", "frameset", "object", "embed", "applet", "param",
    "base", "meta", "link", "template", "noembed", "noframes", "portal", "source", "track", "svg"]);
  // The element goes, its content stays.
  const UNWRAPPED = new Set(["noscript", "audio", "video", "plaintext"]);
  // Of these the ones that show something.
  const SHOWN = new Set(["object", "embed", "applet", "svg", "audio", "video"]);
  // Harmless as long as they have no address to send to or to load from.
  const CONTROLS = new Set(["form", "input", "button", "select", "optgroup", "option", "textarea"]);
  // Attributes that hold an address, under any namespace prefix (o:href, v:src).
  const ADDRESS = /^(?:(?:[a-z0-9-]+:)?(?:href|src)|srcset|background|poster|cite|longdesc|usemap|action|formaction|ping|data|codebase|dynsrc|lowsrc|archive|classid|manifest|profile)$/;
  // Any picture type: an image in <img> or behind a cell runs nothing and loads nothing more, also svg.
  const PICTURE_DATA = /^data:image\/[a-z0-9.+-]+[;,]/i;
  // On this computer: a picture that the writer put in, or a link. It may stay when it was there.
  const HERE = /^(?:file|blob):/i;
  const RUNS = /(?:javascript|vbscript):/i;

  function safeAddress(tag, name, value, keep) {
    const compact = value.replace(IGNORED, "");
    if (((tag === "img" && name === "src") || name === "background") && PICTURE_DATA.test(compact)) return true;
    if (keep.has(value)) {
      if (((tag === "img" && name === "src") || name === "background" || name === "href") && HERE.test(compact)) return true;
      if (tag === "img" && name === "srcset" && !RUNS.test(compact)) return true;
    }
    return addressAllowed(tag, name, value, keep);
  }

  // What the writer can tell a picture by.
  function pictureName(el, address) {
    const text = (el.getAttribute("alt") || el.getAttribute("title") || address).trim();
    return text.length > 60 ? `${text.slice(0, 60)}\u2026` : text;
  }

  // Takes the marks of a quote, a reply line, a forwarded message and a signature off an element.
  function unmark(el, report) {
    const names = el.getAttribute("class");
    if (names && isMarked(names)) {
      report("mark", "class");
      if (unmarked(names)) el.setAttribute("class", unmarked(names));
      else el.removeAttribute("class");
    }
    if (el.localName === "blockquote" && el.getAttribute("type")?.toLowerCase() === "cite") {
      report("mark", "type");
      el.removeAttribute("type");
    }
  }

  function takeOut(root, keep, report, refuse, own) {
    // the list is taken first: unwrapping moves nodes, which stay in the list
    for (const el of [...root.querySelectorAll("*")]) {
      const tag = el.localName;
      // one inside another that goes with it, as <embed> in <object>, is named by the outer one
      if (SHOWN.has(tag) && root.contains(el)) refuse("content", tag);
      if (ACTIVE.has(tag)) {
        report("tag", tag);
        el.remove();
        continue;
      }
      if (own) unmark(el, report);
      for (const { name } of [...el.attributes]) {
        const plain = name.toLowerCase();
        if (/^on/.test(plain) || plain === "srcdoc" || plain === "http-equiv" || plain === "autofocus") {
          report("attribute", plain);
          el.removeAttribute(name);
          continue;
        }
        if (!ADDRESS.test(plain)) continue;
        const value = el.getAttribute(name), bare = plain.replace(/^.*:/, "");
        const acts = CONTROLS.has(tag) && value.trim() !== "";
        if (!acts && safeAddress(tag, bare, value, keep)) continue;
        report("address", plain);
        el.removeAttribute(name);
        if (acts) refuse("content", tag);
        else if (tag === "img" && (bare === "src" || bare === "srcset")) refuse("picture", pictureName(el, value));
      }
      if (UNWRAPPED.has(tag)) {
        report("tag", tag);
        el.replaceWith(...el.childNodes);
      }
    }
  }

  // The parser drops a line break that comes right after these start tags, and the HTML of a node may
  // be written without a second one: each time it is written and read an empty line would go.
  const DROPS_BREAK = "pre,textarea,listing";
  const textStart = (el) => {
    let n = el.firstChild;
    while (n && n.nodeType === 3 && n.data === "") n = n.nextSibling;
    return n && n.nodeType === 3 ? n : null;
  };
  const breaksOf = (root) => [...(root.matches?.(DROPS_BREAK) ? [root] : []), ...root.querySelectorAll(DROPS_BREAK)]
    .map(textStart).filter((n) => n && n.data.startsWith("\n"));

  // The HTML of an element, or with inner of what is in it, that gives the same nodes when it is parsed.
  function markup(root, inner = false) {
    let from = root;
    if (breaksOf(root).length > 0) {
      const probe = root.ownerDocument.createElement("pre");
      probe.textContent = "\n";
      if (probe.innerHTML === "\n" && probe.outerHTML === "<pre>\n</pre>") {
        from = root.cloneNode(true);
        for (const n of breaksOf(from)) n.data = `\n${n.data}`;
      }
    }
    return inner ? from.innerHTML : from.outerHTML;
  }

  // The result is parsed again until nothing changes any more, so that what the editor parses is
  // what was looked at. html is null when it never settles, or when
  // rows or cells are lost on the way: broken HTML can do that. It is parsed in quirks mode, as the
  // message is: there a paragraph can hold a table.
  // own: as for clean(), the marks of the parts of others go.
  // refused: [{kind: "picture" | "content", name}], what was taken out and is seen in the message.
  const CELLS = "tr,td,th";
  function safe(html, options) {
    const { window, keepUrls, own } = options || {};
    if (!window) throw new TypeError("safe() needs a window");
    const counts = new Map();
    const report = (kind, name) => {
      const key = `${kind} ${name}`;
      if (!counts.has(key)) counts.set(key, { kind, name, count: 0 });
      counts.get(key).count += 1;
    };
    const refused = [];
    const refuse = (kind, name) => refused.push({ kind, name });
    const keep = new Set(keepUrls || []);
    const parser = new window.DOMParser();
    let text = String(html ?? "");
    let cells = null; // rows and cells that the next parse has to find again
    for (let round = 0; round < 5; round += 1) {
      const { body } = parser.parseFromString(`<body>${text}`, "text/html");
      const read = body.querySelectorAll(CELLS).length;
      if (cells !== null && read !== cells) break;
      takeOut(body, keep, report, refuse, own === true);
      cells = body.querySelectorAll(CELLS).length;
      const next = markup(body, true);
      if (next === text) return { html: next, removed: [...counts.values()], refused };
      text = next;
    }
    return { html: null, removed: [...counts.values()], refused };
  }

  CS.sanitize = {
    clean,
    safe,
    markup,
    styleProperties: () => [...STYLE_PROPERTIES],
  };
})((globalThis.CS = globalThis.CS || {}));
