/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.source: the pure part of the HTML source window. It reads the message and never changes it.
// The calls and their order are described in docs/source-view.md.
// Needs vendor/purify.min.js and engine/{css-text,sanitize,output-rules,island}.js loaded first.
(function (CS) {
  "use strict";

  const BLOCKS = new Set(("address article aside blockquote body caption center col colgroup dd div dl dt "
    + "fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr legend li main nav ol p pre "
    + "section table tbody td tfoot th thead tr ul").split(" "));
  // White space directly inside these is never shown.
  const STRUCTURAL = new Set("colgroup dl ol table tbody tfoot thead tr ul".split(" "));
  // Elements that show nothing: they do not count as a neighbour of white space.
  const UNSEEN = new Set(["link", "meta", "script", "style", "title"]);
  const VOID = new Set("area base br col embed hr img input keygen link meta param source track wbr".split(" "));
  // The parser reads their content as it stands, without entities.
  const RAW = new Set(["iframe", "noembed", "noframes", "script", "style", "xmp"]);
  const PRESERVING = new Set(["listing", "plaintext", "pre", "textarea", "title", ...RAW]);
  // The parser drops a line break right behind these start tags.
  const EATS_NEWLINE = new Set(["listing", "pre", "textarea"]);
  const URL_ATTRIBUTES = ["href", "src", "srcset", "background", "poster", "cite", "longdesc", "usemap",
    "action", "formaction", "xlink:href"];

  // chars: of the text, with the values behind its stand-ins but without pictures; folded: of the
  // pictures behind its stand-ins; tags: elements and comments; space: white space characters in a
  // row; work: the depths of all elements and of every fifth word added up (a parser may walk up to
  // the root for each of them), five for each attribute, and more for the children of some elements
  // (see crowding).
  const LIMITS = {
    chars: 2000000, folded: 60000000, tags: 40000, depth: 300, attributes: 400, space: 2000, work: 1500000,
  };
  const FOLD_LIMIT = 1000;
  const DATA_LIMIT = 64;
  const MAX_INDENT = 24;
  const MAX_PROBLEMS = 50;

  // White space with a line break at the start of a text.
  const LEADING_BREAK = /^[ \t\f]*[\r\n][ \t\r\n\f]*/;
  // A whole run of white space; used with a test for the line break, which stays linear.
  const RUNS = /[ \t\r\n\f]+/g;

  const isElement = (n) => !!n && n.nodeType === 1;
  const SPACES = " \t\r\n\f";
  const isText = (n) => !!n && n.nodeType === 3;
  const isComment = (n) => !!n && n.nodeType === 8;
  const onlySpace = (s) => !/[^ \t\r\n\f]/.test(s);


  const HTML = "http://www.w3.org/1999/xhtml";
  const isHtml = (el) => el.namespaceURI === HTML;

  // Styles repeat and pictures are long: what was found out about one is kept for the time of one
  // call from outside (see guarded).
  let styles = new Map(), pictures = new Map(), hashes = new Map(), spans = new Map();
  function forget() {
    spans = new Map();
    styles = new Map();
    pictures = new Map();
    hashes = new Map();
  }
  function once(memory, text, find) {
    let found = memory.get(text);
    if (found === undefined) memory.set(text, found = find(text));
    return found;
  }

  // What a style says about display and white space.
  function styleFacts(el) {
    const text = el.getAttribute("style");
    if (!text) return null;
    let facts = styles.get(text);
    if (facts === undefined) {
      facts = null;
      const lower = text.toLowerCase();
      if (lower.includes("display") || lower.includes("white-space")) {
        facts = { display: null, space: null };
        for (const d of CS.cssText.parseDecls(text.replace(RUNS, " "))) {
          if (d.name === "display") facts.display = d.value.toLowerCase();
          else if (d.name === "white-space" || d.name === "white-space-collapse") facts.space = d.value.toLowerCase();
        }
      }
      styles.set(text, facts);
    }
    return facts;
  }

  function isBlock(n) {
    if (!isElement(n) || !BLOCKS.has(n.localName)) return false;
    const display = styleFacts(n)?.display;
    return !display || !/^(inline|contents|none|ruby)/.test(display);
  }

  // Whether white space inside the element is shown as written.
  function preserves(el, inherited) {
    const value = styleFacts(el)?.space;
    if (value && /^(pre|pre-wrap|pre-line|break-spaces|preserve|preserve-breaks|preserve-spaces)\b/.test(value)) {
      return true;
    }
    if (value && /^(normal|nowrap|collapse)\b/.test(value)) return PRESERVING.has(el.localName);
    return inherited || PRESERVING.has(el.localName);
  }
  function preservedAround(node) {
    const chain = [];
    for (let n = node; isElement(n); n = n.parentNode) chain.push(n);
    return chain.reduceRight((inherited, el) => preserves(el, inherited), false);
  }

  // A line break inside text that collapses shows as one space, so it is written as one.
  // Between two East Asian characters it shows as nothing, so it stays as it is there.
  function joinLines(data) {
    return data.replace(RUNS, (run, at) => {
      if (!/[\r\n\f]/.test(run)) return run;
      const before = data.charCodeAt(at - 1), after = data.charCodeAt(at + run.length);
      return before >= 0x2e80 && after >= 0x2e80 ? run : " ";
    });
  }

  // Without the white space at the end; lineBreak: only when it holds a line break.
  function trimEnd(data, lineBreak) {
    let i = data.length;
    while (i > 0 && SPACES.includes(data[i - 1])) i -= 1;
    return !lineBreak || /[\r\n]/.test(data.slice(i)) ? data.slice(0, i) : data;
  }

  // Siblings as the parser would see them: text nodes in a row are one, empty ones are none.
  function segments(list) {
    const out = [];
    for (const node of list) {
      if (isText(node)) {
        const last = out[out.length - 1];
        if (node.data === "") continue;
        if (last && last.text !== undefined) {
          last.text += node.data;
          last.nodes.push(node);
        } else out.push({ text: node.data, nodes: [node] });
      } else if (isElement(node) || isComment(node)) {
        out.push({ node, nodes: [node] });
      }
    }
    return out;
  }

  const unseen = (seg) => seg.node && (isComment(seg.node) || UNSEEN.has(seg.node.localName));
  const endsLine = (node) => isBlock(node) || (isElement(node) && node.localName === "br");

  // Which segments have the start or the end of a line right before them (left) or behind them
  // (right). White space there never shows. Blank text, comments and unseen elements are passed
  // over; prev and next are what stands outside the list, block says whether the parent is a block.
  function edges(segs, parent) {
    const side = (order, outer) => {
      const out = [];
      // looked at once for each neighbour: many segments may share one
      let ends = outer ? endsLine(outer) : parent.block;
      for (const i of order) {
        out[i] = ends;
        const seg = segs[i];
        if (!(unseen(seg) || (seg.text !== undefined && onlySpace(seg.text)))) ends = !!seg.node && endsLine(seg.node);
      }
      return out;
    };
    const order = segs.map((seg, i) => i);
    return { left: side(order, parent.prev), right: side([...order].reverse(), parent.next) };
  }

  // --- U1: DOM to text ---------------------------------------------------------------------------

  const FOLD_WORD = /(…[ \t\u00a0]{0,4}\[?[ \t\u00a0]{0,4})fold\b|\[fold(?= \d)|fold(?= \d+, \d+(?:\.\d+)? (?:B|kB|MB)\])/g;
  // Text that looks like a stand-in gets its "f" as an entity, so it is not taken for one.
  const notAStandIn = (s) => s.replace(FOLD_WORD, (m) => m.replace("fold", "&#102;old"));

  // The start of a stand-in: what stands right before a "…", up to a quote, a space or a tag.
  const PREFIX_END = " \t\r\n\f\"'<>&[]…";
  function prefixBefore(text, at) {
    let i = at;
    while (i > 0 && at - i < 200 && !PREFIX_END.includes(text[i - 1])) i -= 1;
    return text.slice(i, at);
  }
  const BASE64 = /^data:[^,]*;base64,/i;
  // Whether a value reads like a stand-in whose bracket was cut off, for some fold.
  function looksCut(value) {
    const at = value.indexOf("…");
    return at >= 8 && at < 200 && prefixBefore(value, at).length === at;
  }
  const looksLikeStandIn = (s) => new RegExp(FOLD_WORD.source).test(s) || looksCut(s);

  const INVISIBLE = /[\u00ad\u200b-\u200f\u2028\u2029\u2060\ufeff]/g;
  const escapeText = (s) => notAStandIn(s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/\u00a0/g, "&nbsp;").replace(/\r/g, "&#13;")
    .replace(INVISIBLE, (c) => `&#x${c.charCodeAt(0).toString(16).toUpperCase()};`));
  const escapeValue = (s) => escapeText(looksCut(s) ? s.replace("…", "\ufdd0") : s)
    .replace("\ufdd0", "&#8230;").replace(/"/g, "&quot;").replace(/\n/g, "&#10;");

  // Data the parser would not read back as it is: it goes into a fold.
  const commentBreaks = (data) => /^-?>|--!?>|<!-$|[\r\0]/.test(data);
  const rawBreaks = (tag, data) => /[\r\0]/.test(data) || data.toLowerCase().includes(`</${tag}`)
    || (tag === "script" && data.includes("<!--"));

  // Line breaks in a style attribute are white space between the parts of the CSS.
  const attributeValue = (name, value) => (name === "style"
    ? value.replace(RUNS, (run) => (/[\r\n\f]/.test(run) ? " " : run)) : value);
  const attributesOf = (el) => [...el.attributes].filter((a) => !a.name.startsWith("_moz"));

  // A picture or other data: address of plain characters. It is long, and no rule looks behind its comma.
  const isPicture = (value) => /^data:[^,<>"']{0,200},/i.test(value.slice(0, 210))
    && once(pictures, value, (v) => !/[^\w+/=%.~\s-]/.test(v.slice(v.indexOf(",") + 1)));

  function sizeOf(value) {
    const data = /^\s*data:[^,]*;\s*base64\s*,/i.exec(value);
    const bytes = data ? Math.floor(((value.length - data[0].length) * 3) / 4) : CS.out.utf8Length(value);
    return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} kB`;
  }

  function standInPrefix(value) {
    if (/^data:/i.test(value)) {
      const head = /^data:[^,\s"'<>&[\]…]{0,80},/i.exec(value);
      return head ? head[0] : value.slice(0, 5);
    }
    return /^[^\s"'<>&[\]…]{0,40}/.exec(value)[0];
  }

  function folder(options) {
    const folds = [];
    const known = new Map();
    const number = (given, value) => (Number.isFinite(given) && given >= 0 ? given : value);
    const limit = number(options.foldLimit, FOLD_LIMIT);
    const dataLimit = number(options.dataLimit, DATA_LIMIT);
    // value: what comes back. force: fold however short it is.
    const fold = (value, force) => {
      const data = /^data:/i.test(value);
      if (!force && value.length <= (data ? dataLimit : limit)) return null;
      let entry = known.get(value);
      if (!entry) {
        const id = folds.length + 1;
        entry = { id, standIn: `${standInPrefix(value)}…[fold ${id}, ${sizeOf(value)}]`, value };
        folds.push(entry);
        known.set(value, entry);
      }
      return entry.standIn;
    };
    return { folds, fold };
  }

  // opts: layout (line breaks and indent); fold (function or null); before (text to write before a
  // top-level segment); text, value (what to write for a text, for an attribute); guard (see cleanAll).
  function writeList(list, info, level, opts) {
    const segs = segments(list);
    const layout = opts.layout && !info.preserve;
    const hasBlock = layout && segs.some((s) => s.node && isBlock(s.node));
    const open = layout && (info.root || hasBlock);
    const around = open ? edges(segs, info) : null;
    const kept = !open ? segs : segs.filter((s, i) => s.text === undefined || !onlySpace(s.text)
      || !(info.structural || around.left[i] || around.right[i]));
    const at = layout ? edges(kept, info) : null;
    const breaks = kept.map((seg, i) => {
      if (!open || i === 0) return false;
      return (!!seg.node && isBlock(seg.node)) || at.left[i];
    });
    const wrap = open && !info.root && info.block && hasBlock;
    if (kept.length) breaks[0] = wrap;
    const indent = (n) => `\n${"  ".repeat(Math.min(n, MAX_INDENT))}`;
    let out = "";
    kept.forEach((seg, i) => {
      if (breaks[i]) out += indent(level);
      if (info.root && opts.before) out += opts.before(seg);
      if (seg.text !== undefined) {
        let data = seg.text;
        if (layout) {
          if (at.left[i]) data = data.replace(LEADING_BREAK, "");
          if (at.right[i]) data = trimEnd(data, true);
          if (breaks[i]) data = data.replace(/^[ \t\r\n\f]+/, "");
          if (i + 1 < kept.length ? breaks[i + 1] : wrap) data = trimEnd(data);
          data = joinLines(data);
        }
        out += opts.text ? opts.text(escapeText(data)) : escapeText(data);
      } else {
        out += writeNode(seg.node, info.preserve, level, opts);
      }
    });
    if (wrap && kept.length) out += indent(level - 1);
    return out;
  }

  function writeNode(node, inherited, level, opts) {
    if (isComment(node)) {
      const data = node.data, breaks = commentBreaks(data);
      const standIn = opts.fold && opts.fold(data, breaks || looksLikeStandIn(data));
      return `<!--${standIn || (breaks ? "" : data)}-->`;
    }
    if (isText(node)) return escapeText(node.data);
    const tag = node.localName;
    let out = `<${tag}`;
    for (const a of attributesOf(node)) {
      const value = attributeValue(a.name, a.value);
      const standIn = opts.fold ? opts.fold(value, false) : opts.value && opts.value(a.name, value);
      // a stand-in holds no character that would need an entity
      out += ` ${a.name}="${standIn || escapeValue(value)}"`;
    }
    out += ">";
    // outside HTML (in a drawing or a formula) the parser knows neither void nor raw elements
    if (isHtml(node)) {
      if (VOID.has(tag)) return out;
      if (RAW.has(tag)) {
        const data = node.textContent, breaks = rawBreaks(tag, data);
        const standIn = opts.fold && data !== "" && opts.fold(data, breaks || looksLikeStandIn(data));
        return `${out}${standIn || (breaks ? "" : data)}</${tag}>`;
      }
    }
    const preserve = opts.layout && preserves(node, inherited);
    const children = tag === "template" && node.content ? node.content.childNodes : node.childNodes;
    const inner = writeList(children, {
      preserve, block: opts.layout && isBlock(node), structural: STRUCTURAL.has(tag), root: false, prev: null, next: null,
    }, level + 1, opts);
    if (isHtml(node) && EATS_NEWLINE.has(tag)) {
      if (opts.guard) out += opts.guard;
      else if (inner.startsWith("\n")) out += "\n";
    }
    return `${out}${inner}</${tag}>`;
  }

  // The list of nodes as siblings in a message: prev and next are what stands outside of it.
  function rootInfo(nodes) {
    const first = nodes[0], last = nodes[nodes.length - 1];
    const parent = first && first.parentNode;
    return {
      preserve: !!parent && preservedAround(parent),
      block: true,
      structural: isElement(parent) && STRUCTURAL.has(parent.localName),
      root: true,
      prev: outside(first, "previousSibling"),
      next: outside(last, "nextSibling"),
    };
  }

  // The nearest sibling on one side that shows something.
  function outside(node, side) {
    let n = node && node[side];
    while (n && (isComment(n) || (isText(n) && onlySpace(n.data)) || (isElement(n) && UNSEEN.has(n.localName)))) {
      n = n[side];
    }
    return n || null;
  }

  // A refusal of the whole text or message: line 0.
  const refusal = (message) => ({ line: 0, column: 0, message });

  // options: foldLimit, dataLimit; before (see writeList).
  function write(list, options) {
    const { folds, fold } = folder(options);
    return { text: writeList(list, rootInfo(list), 0, { layout: true, fold, before: options.before }), folds };
  }

  function toText(nodes, opts) {
    const list = [...(nodes || [])];
    const options = opts || {};
    const limits = limitsOf(options.limits);
    const refused = (message) => ({ text: null, folds: [], problems: [refusal(message)] });
    const large = nodesTooLarge(list, limits);
    if (large) return refused(`the message is too large to edit: ${large}`);
    const { text, folds } = write(list, options);
    if (text.length > limits.chars) {
      return refused(`the message is too large to edit: more than ${limits.chars} characters`);
    }
    return { text, folds, problems: [] };
  }

  // The HTML of the nodes with all values in it and nothing added.
  const toHtml = (nodes, opts) => writeList(nodes, rootInfo([]), 0, { layout: false, fold: null, ...opts });

  // Long work is a generator: it gives control back between its parts, so that a caller may pause there.
  function toEnd(steps) {
    let step = steps.next();
    while (!step.done) step = steps.next();
    return step.value;
  }

  // --- Limits ------------------------------------------------------------------------------------

  const limitsOf = (given) => Object.fromEntries(Object.entries(LIMITS)
    .map(([name, value]) => [name, Number.isFinite(given?.[name]) && given[name] >= 0 ? given[name] : value]));

  const TOO = {
    chars: (n) => `more than ${n} characters`,
    folded: (n) => `its stand-ins stand for more than ${n} characters`,
    tags: (n) => `more than ${n} elements and comments`,
    depth: (n) => `elements nested more than ${n} deep`,
    attributes: (n) => `more than ${n} attributes on one element`,
    space: (n) => `more than ${n} white space characters in a row`,
    work: () => "its structure is too complex",
  };

  const ORDINARY = new Set(("a abbr address article aside b big blockquote body caption center cite code col colgroup dd "
    + "div dl dt em figcaption figure font footer h1 h2 h3 h4 h5 h6 header hr i ins kbd label legend li main mark nav nobr "
    + "ol p pre q s samp section small span strike strong sub sup table tbody td tfoot th thead tr tt u ul var").split(" "));
  // The work for the nth child of an element. The sanitiser takes away elements that are not ordinary
  // and moves each child out of them, a <form> looks through its fields for each, a <select> through
  // its options: that grows with the square.
  const crowding = (tag, n) => (ORDINARY.has(tag) ? 0 : n / (tag === "form" ? 1 : tag === "select" ? 5 : 15));

  // And for the nth <slot> of all: the parser compares them with each other.
  const slotWork = (n) => n / 8;

  // Every fifth word of a text; a run of white space counts like a word.
  function wordsIn(text, from = 0, to = text.length) {
    let n = 0, space = null;
    for (let i = from; i < to; i += 1) {
      const c = text.charCodeAt(i);
      const now = c === 32 || (c > 8 && c < 14);
      if (now !== space) {
        n += 1;
        space = now;
      }
    }
    return Math.floor(n / 5);
  }

  // Which limit a list of nodes passes, as words, or null. No recursion: any depth can be measured.
  function nodesTooLarge(nodes, limits) {
    let tags = 0, work = 0, chars = 0, folded = 0, slots = 0;
    const stack = [];
    for (const top of nodes) {
      stack.push([top, 1]);
      while (stack.length) {
        const [node, depth] = stack.pop();
        if (node !== top && node.nextSibling) stack.push([node.nextSibling, depth]);
        if (isElement(node)) {
          tags += 1;
          work += depth;
          if (node.localName === "slot") work += slotWork(slots += 1);
          if (depth > limits.depth) return TOO.depth(limits.depth);
          const { attributes } = node;
          if (attributes.length > limits.attributes) return TOO.attributes(limits.attributes);
          work += attributes.length * 5;
          for (const { value } of attributes) {
            if (value.length > DATA_LIMIT && isPicture(value)) folded += value.length;
            else chars += value.length;
          }
          const inner = node.localName === "template" && node.content ? node.content : node;
          if (inner.firstChild) {
            const n = inner.childNodes.length;
            work += (crowding(node.localName, n) * n) / 2;
            stack.push([inner.firstChild, depth + 1]);
          }
        } else {
          if (isComment(node)) tags += 1;
          else if (depth > 1) work += depth * wordsIn(node.data || "");
          chars += (node.data || "").length;
        }
        if (work > limits.work) return TOO.work();
        if (tags > limits.tags) return TOO.tags(limits.tags);
        if (chars > limits.chars) return TOO.chars(limits.chars);
        if (folded > limits.folded) return TOO.folded(limits.folded);
      }
    }
    return null;
  }

  const FORMATTING = new Set("a b big code em font i nobr s small strike strong tt u".split(" "));
  // An end tag does not reach past these.
  const SCOPES = new Set("annotation-xml applet caption desc foreignobject marquee mi mn mo ms mtext object table td template th title".split(" "));
  const SPECIAL = new Set(("address applet area article aside base basefont bgsound blockquote body br button caption center col "
    + "colgroup dd details dir div dl dt embed fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 "
    + "head header hgroup hr html iframe img input keygen li link listing main marquee menu meta nav noembed noframes "
    + "noscript object ol p param plaintext pre script search section select source style summary table tbody td "
    + "template textarea tfoot th thead title tr track ul wbr xmp").split(" "));
  // These close an open paragraph.
  const CLOSES_P = new Set(("address article aside blockquote center details dialog dir div dl dd dt fieldset figcaption figure "
    + "footer form h1 h2 h3 h4 h5 h6 header hgroup hr li listing main menu nav ol p plaintext pre search section "
    + "summary table ul xmp").split(" "));
  const TABLE_PARTS = new Set("caption col colgroup tbody td tfoot th thead tr".split(" "));
  const SECTIONS = new Set(["tbody", "tfoot", "thead"]);
  const IGNORED_TAGS = new Set(["body", "frame", "frameset", "head", "html"]);
  const FOREIGN = new Set(["math", "svg"]);
  // An HTML element among these ends a drawing or a formula.
  const BREAKS_OUT = new Set(("b big blockquote body br center code dd div dl dt em embed h1 h2 h3 h4 h5 h6 head hr i img li "
    + "listing menu meta nobr ol p pre ruby s small span strong strike sub sup table tt u ul var").split(" "));
  const HEADING = /^h[1-6]$/;
  const TEXT_ONLY = new Set([...RAW, "textarea", "title"]);

  // Which limit the text would pass when it is parsed, as words, or null. It follows the parser's
  // stack of open elements and its list of open formatting elements, because a parser given such a
  // text may need minutes: an end tag that is ignored, or <b> that comes back in every paragraph,
  // makes far more of a text than it looks. Where it differs from a parser it counts more, not less.
  // spans: takes the [start, end) of each attribute value, comment and text without entities.
  function textTooLarge(text, limits, spans) {
    const lower = text.toLowerCase();
    const stack = []; // {tag, fmt, n}: open elements, n: children so far
    const active = []; // {tag, key, open} or null for a marker: open formatting elements
    let tags = 0, work = 0, slots = 0, over = null;
    const cut = (length) => {
      while (length >= 0 && stack.length > length) {
        const { fmt } = stack.pop();
        if (fmt) fmt.open = false;
      }
    };
    const count = (depth) => {
      tags += 1;
      work += depth;
      const parent = stack[depth - 2];
      if (parent) work += crowding(parent.tag, parent.n += 1);
      if (tags > limits.tags) over = TOO.tags(limits.tags);
      else if (depth > limits.depth) over = TOO.depth(limits.depth);
      else if (work > limits.work) over = TOO.work();
    };
    const push = (tag, fmt = null) => {
      stack.push({ tag, fmt, n: 0 });
      if (fmt) fmt.open = true;
      count(stack.length);
    };
    // the place of an open element, seen from inside; -1 when there is none or something is between
    const find = (test, stop) => {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (test(stack[i].tag)) return i;
        if (stop(stack[i].tag)) return -1;
      }
      return -1;
    };
    const inScope = (tag) => find((t) => t === tag, (t) => SCOPES.has(t));
    const inTable = (test) => find(test, (t) => t === "table" || t === "template");
    const toMarker = () => {
      while (active.length && active.pop() !== null);
    };
    const reopen = () => {
      let i = active.length;
      while (i > 0 && active[i - 1] !== null && !active[i - 1].open) i -= 1;
      for (; i < active.length && !over; i += 1) push(active[i].tag, active[i]);
    };
    // the end of a formatting element, with the elements it leaves open inside a block
    const endFormatting = (tag) => {
      for (let round = 0; round < 8; round += 1) {
        let k = active.length - 1;
        while (k >= 0 && active[k] !== null && active[k].tag !== tag) k -= 1;
        if (k < 0 || active[k] === null) return false;
        const fmt = active[k];
        const at = stack.findIndex((e) => e.fmt === fmt);
        if (at < 0) {
          active.splice(k, 1);
          return true;
        }
        for (let i = stack.length - 1; i > at; i -= 1) if (SCOPES.has(stack[i].tag)) return true;
        let block = at + 1;
        while (block < stack.length && !SPECIAL.has(stack[block].tag)) block += 1;
        if (block === stack.length) {
          cut(at);
          active.splice(k, 1);
          return true;
        }
        const between = stack.slice(at + 1, block);
        const kept = between.filter((e) => e.fmt).slice(-3);
        for (const e of between) if (e.fmt && !kept.includes(e)) active.splice(active.indexOf(e.fmt), 1);
        for (let i = 0; i <= kept.length; i += 1) count(stack.length);
        stack.splice(at, block - at + 1, ...kept, stack[block], { tag, fmt, n: 0 });
      }
      return true;
    };
    const closeP = () => {
      const p = find((t) => t === "p", (t) => SCOPES.has(t) || t === "button");
      if (p >= 0) cut(p);
    };
    const foreignRoot = () => {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (FOREIGN.has(stack[i].tag)) return i;
        if (SCOPES.has(stack[i].tag)) return -1;
      }
      return -1;
    };
    const start = (tag, key, selfClosing) => {
      const foreign = foreignRoot();
      if (foreign >= 0) {
        if (!BREAKS_OUT.has(tag)) {
          if (selfClosing) count(stack.length + 1);
          else push(tag);
          return;
        }
        cut(foreign);
      }
      if (IGNORED_TAGS.has(tag)) return;
      if (tag === "slot") work += slotWork(slots += 1);
      if (TABLE_PARTS.has(tag)) {
        const table = find((t) => t === "table", (t) => t === "template");
        if (table < 0) {
          // in a template any part may stand; elsewhere it is ignored outside a table
          if (stack.some((e) => e.tag === "template")) push(tag);
          return;
        }
        const cell = tag === "td" || tag === "th";
        const section = inTable((t) => SECTIONS.has(t));
        const row = inTable((t) => t === "tr");
        if (inTable((t) => t === "td" || t === "th" || t === "caption") >= 0) toMarker();
        if (cell || tag === "tr") {
          cut(cell && row >= 0 ? row + 1 : section >= 0 ? section + 1 : table + 1);
          if (section < 0 && !(cell && row >= 0)) push("tbody");
          if (cell && row < 0) push("tr");
        } else if (tag === "col") {
          cut(table + 1);
          count(stack.length + 2);
          return;
        } else cut(table + 1);
        push(tag);
        if (cell || tag === "caption") active.push(null);
        return;
      }
      if (CLOSES_P.has(tag)) {
        if (tag === "li" || tag === "dd" || tag === "dt") {
          const same = tag === "li" ? (t) => t === "li" : (t) => t === "dd" || t === "dt";
          const item = find(same, (t) => SPECIAL.has(t) && t !== "address" && t !== "div" && t !== "p");
          if (item >= 0) cut(item);
        }
        closeP();
        if (HEADING.test(tag) && HEADING.test(stack[stack.length - 1]?.tag)) cut(stack.length - 1);
        if (tag === "table" && /^(table|tbody|tfoot|thead|tr)$/.test(stack[stack.length - 1]?.tag)) {
          cut(find((t) => t === "table", () => false));
        }
        if (tag === "hr") count(stack.length + 1);
        else push(tag);
        return;
      }
      if (tag === "button") {
        const button = inScope("button");
        if (button >= 0) cut(button);
      }
      if (tag === "a") {
        let k = active.length - 1;
        while (k >= 0 && active[k] !== null && active[k].tag !== "a") k -= 1;
        if (k >= 0 && active[k] !== null) {
          const fmt = active[k];
          endFormatting("a");
          if (active.includes(fmt)) active.splice(active.indexOf(fmt), 1);
        }
      }
      if ((tag === "option" || tag === "optgroup") && stack[stack.length - 1]?.tag === "option") cut(stack.length - 1);
      reopen();
      if (over) return;
      if (tag === "nobr" && inScope("nobr") >= 0) {
        endFormatting("nobr");
        reopen();
      }
      if (VOID.has(tag) || tag === "image") {
        count(stack.length + 1);
        return;
      }
      if (FORMATTING.has(tag)) {
        // the parser keeps three equal ones at most
        let equal = 0, first = -1;
        for (let i = active.length - 1; i >= 0 && active[i] !== null; i -= 1) {
          if (active[i].key === key) {
            equal += 1;
            first = i;
          }
        }
        if (equal >= 3) active.splice(first, 1);
        const fmt = { tag, key, open: true };
        active.push(fmt);
        push(tag, fmt);
        return;
      }
      push(tag);
      if (tag === "template" || tag === "object" || tag === "marquee" || tag === "applet") active.push(null);
    };
    const end = (tag) => {
      if (IGNORED_TAGS.has(tag)) return;
      if (tag === "br") {
        reopen();
        count(stack.length + 1);
        return;
      }
      if (tag === "p") {
        const p = find((t) => t === "p", (t) => SCOPES.has(t) || t === "button");
        if (p >= 0) cut(p);
        else count(stack.length + 1);
        return;
      }
      if (FORMATTING.has(tag) && foreignRoot() < 0 && endFormatting(tag)) return;
      let at;
      if (tag === "table" || TABLE_PARTS.has(tag)) at = inTable((t) => t === tag);
      else if (tag === "template") at = find((t) => t === "template", () => false);
      else if (HEADING.test(tag)) at = find((t) => HEADING.test(t), (t) => SCOPES.has(t));
      else if (tag === "li") at = find((t) => t === "li", (t) => SCOPES.has(t) || t === "ol" || t === "ul");
      else if (tag === "form") {
        at = inScope("form");
        if (at >= 0) stack.splice(at, 1);
        return;
      } else if (SPECIAL.has(tag)) at = inScope(tag);
      else at = find((t) => t === tag, (t) => SPECIAL.has(t));
      if (at < 0) return;
      cut(at);
      if (/^(td|th|caption|template|object|marquee|applet)$/.test(tag)) toMarker();
      else if (tag === "table") reopenAfterTable();
    };
    // a cell left open by </table> takes its marker with it
    const reopenAfterTable = () => {
      const cells = stack.reduce((n, e) => n + (/^(td|th|caption|template|object|marquee|applet)$/.test(e.tag) ? 1 : 0), 0);
      let markers = active.reduce((n, a) => n + (a === null ? 1 : 0), 0);
      for (; markers > cells; markers -= 1) toMarker();
    };

    const name = /\/?([a-z][^\s/>]*)/y;
    const gap = /[\s/]*/y, attribute = /[^\s/>][^\s/>=]*/y, equals = /\s*=\s*/y, bare = /[^\s>]*/y;
    const match = (pattern, at) => {
      pattern.lastIndex = at;
      return pattern.test(lower) ? pattern.lastIndex : at;
    };
    const words = (from, to) => {
      work += stack.length * wordsIn(lower, from, to);
      if (work > limits.work) over = TOO.work();
    };
    let done = 0;
    for (let i = lower.indexOf("<"); i >= 0 && !over; i = lower.indexOf("<", i)) {
      if (i > done) {
        reopen();
        words(done, i);
        done = i;
      }
      if (lower.startsWith("<!--", i)) {
        count(stack.length + 1);
        const abrupt = /-?>/y;
        abrupt.lastIndex = i + 4;
        if (abrupt.test(lower)) i = abrupt.lastIndex;
        else {
          const close = /--!?>/g;
          close.lastIndex = i + 4;
          const end = close.exec(lower);
          spans?.push([i + 4, end ? end.index : lower.length]);
          i = end ? close.lastIndex : lower.length;
        }
        done = i;
        continue;
      }
      name.lastIndex = i + 1;
      const found = name.exec(lower);
      if (!found) {
        // "<!x", "<?x" and "</ x" become comments up to the next ">"
        if ("!?/".includes(lower[i + 1] ?? " ")) {
          if (!lower.startsWith("</>", i)) count(stack.length + 1);
          const close = lower.indexOf(">", i);
          spans?.push([i + (lower[i + 1] === "?" ? 1 : 2), close < 0 ? lower.length : close]);
          i = close < 0 ? lower.length : close + 1;
          done = i;
        } else i += 1;
        continue;
      }
      const tag = found[1], closing = lower[i + 1] === "/";
      let j = name.lastIndex, attributes = 0;
      for (;;) {
        j = match(gap, j);
        if (j >= lower.length || lower[j] === ">") break;
        attributes += 1;
        j = match(attribute, j);
        const value = match(equals, j);
        if (value === j) continue;
        const quote = lower[value];
        if (quote === '"' || quote === "'") {
          const close = lower.indexOf(quote, value + 1);
          j = close < 0 ? lower.length : close + 1;
          spans?.push([value + 1, j - 1]);
        } else {
          j = match(bare, value);
          spans?.push([value, j]);
        }
      }
      if (j >= lower.length) break; // the text ends inside a tag: the parser drops it
      if (!closing && attributes > limits.attributes) return TOO.attributes(limits.attributes);
      const inForeign = !closing && TEXT_ONLY.has(tag) && foreignRoot() >= 0;
      if (closing) end(tag);
      else work += attributes * 5;
      if (!closing) start(tag, lower.slice(i, j), lower[j - 1] === "/");
      i = j + 1;
      done = i;
      if (closing) continue;
      if (tag === "plaintext") break;
      if (TEXT_ONLY.has(tag) && !inForeign) {
        const close = new RegExp(`</${tag}[\\s/>]`, "g");
        close.lastIndex = i;
        const from = i;
        i = close.test(lower) ? close.lastIndex - tag.length - 3 : lower.length;
        words(from, i);
        if (RAW.has(tag)) spans?.push([from, i]);
        done = i;
      }
    }
    if (!over) words(done, lower.length);
    return over;
  }

  // --- U1: text to DOM ---------------------------------------------------------------------------

  // Line and column of each problem; the positions are counted in one pass.
  function placed(text, problems) {
    const list = problems.sort((a, b) => a.at - b.at);
    const more = list.length > MAX_PROBLEMS;
    const shown = list.slice(0, MAX_PROBLEMS + (more ? 1 : 0));
    let line = 1, start = 0;
    return shown.map(({ at, message }, i) => {
      for (let n = text.indexOf("\n", start); n >= 0 && n < at; n = text.indexOf("\n", start)) {
        line += 1;
        start = n + 1;
      }
      return {
        line, column: at - start + 1,
        message: i < MAX_PROBLEMS ? message : `there are ${list.length - MAX_PROBLEMS} more problems from here on`,
      };
    });
  }

  // A fragment in a document of its own: nothing in it loads or runs.
  function parse(html, doc) {
    const inert = doc.implementation.createHTMLDocument("");
    const range = inert.createRange();
    range.selectNodeContents(inert.body);
    return range.createContextualFragment(html);
  }

  // Characters for private use that stand in none of the texts, not even as &#x...;. What the parser
  // gives back with one of them in it was put there by this file.
  function freeMarks(texts, howMany) {
    const taken = new Set();
    for (const text of texts) {
      for (const m of text.match(/[\ue000-\uf8ff]/g) || []) taken.add(m.charCodeAt(0));
      if (!text.includes("&#")) continue;
      for (const m of text.matchAll(/&#(?:x0*([0-9a-f]{1,6})|0*(\d{1,7}))/gi)) taken.add(m[1] ? parseInt(m[1], 16) : Number(m[2]));
    }
    const free = [];
    for (let c = 0xe000; c <= 0xf8ff && free.length < howMany; c += 1) if (!taken.has(c)) free.push(String.fromCharCode(c));
    return free.length === howMany ? free : null;
  }

  // Takes out the white space that a person (or toText) put in to lay out the text.
  function tidy(parent, info) {
    const segs = segments(parent.childNodes);
    if (!info.preserve && segs.some((s) => s.text !== undefined && /[\r\n]/.test(s.text))) {
      const around = edges(segs, info);
      segs.forEach((seg, i) => {
        if (seg.text === undefined) return;
        const left = around.left[i], right = around.right[i];
        let data = seg.text;
        if (onlySpace(data) && /[\r\n]/.test(data) && (info.structural || left || right)) data = "";
        if (left) data = data.replace(LEADING_BREAK, "");
        if (right) data = trimEnd(data, true);
        if (data === seg.text) return;
        const [head, ...rest] = seg.nodes;
        for (const n of rest) n.remove();
        if (data === "") head.remove();
        else head.data = data;
      });
    }
    for (const { node } of segs) {
      if (!isElement(node)) continue;
      const inner = node.localName === "template" && node.content ? node.content : node;
      if (inner.firstChild) tidy(inner, {
        preserve: preserves(node, info.preserve), block: isBlock(node),
        structural: STRUCTURAL.has(node.localName), root: false, prev: null, next: null,
      });
    }
  }

  // Every node below the root, without recursion; also what a template holds.
  function eachNode(root, visit) {
    const stack = [root];
    while (stack.length) {
      const node = stack.pop();
      if (node !== root) {
        if (node.nextSibling) stack.push(node.nextSibling);
        visit(node);
      }
      if (isElement(node) && node.localName === "template" && node.content?.firstChild) stack.push(node.content.firstChild);
      if (node.firstChild) stack.push(node.firstChild);
    }
  }

  const DAMAGED = "damaged stand-in: undo the change to it, or remove it together with its attribute, comment "
    + "or style sheet. In an attribute, a text of your own that looks like one is written with &#102;old for fold";
  const MISPLACED = "a stand-in must be a whole attribute value, comment or style sheet";
  const CANDIDATE = /…[ \t\u00a0]{0,4}\[?[ \t\u00a0]{0,4}fold\b(?:[ \t]{0,4}\d+)?|\[fold \d+|fold \d+, \d+(?:\.\d+)? (?:B|kB|MB)\]|…/g;

  // What looks like a stand-in in the text: {at, end, fold} for a good one, {at, message} for one that
  // would be damaged where stand-ins stand; prefix: only when the value starts with it.
  function standIns(source, folds) {
    const byId = new Map(folds.map((f) => [f.id, f]));
    const cut = new Set(folds.map((f) => f.standIn.slice(0, f.standIn.indexOf("[fold "))).filter((s) => s.length > 8));
    const out = [];
    const candidate = new RegExp(CANDIDATE.source, "g");
    let done = 0;
    for (let m = candidate.exec(source); m; m = candidate.exec(source)) {
      if (m[0] === "…") {
        const prefix = prefixBefore(source, m.index);
        if (cut.has(`${prefix}…`) || BASE64.test(prefix)) {
          out.push({ at: m.index, prefix, message: "damaged stand-in: part of it is missing" });
        }
        continue;
      }
      const id = /^…\[fold (\d+)/.exec(m[0]);
      const fold = id && byId.get(Number(id[1]));
      if (fold) {
        const start = m.index - fold.standIn.indexOf("…[fold ");
        if (start >= done && source.startsWith(fold.standIn, start)) {
          done = start + fold.standIn.length;
          out.push({ at: start, end: done, fold });
          candidate.lastIndex = done;
          continue;
        }
      }
      out.push({ at: m.index, message: id && !fold ? `unknown stand-in: there is no fold ${id[1]}` : DAMAGED });
      // one problem for one stand-in
      const close = source.slice(m.index, m.index + 40).indexOf("]");
      if (close >= 0) candidate.lastIndex = m.index + close + 1;
    }
    return out;
  }

  // What is wrong with them, by the place they stand in. spans: see textTooLarge. In a text and in a
  // name anything may stand that only looks like a stand-in.
  function misplaced(found, spans) {
    const problems = [];
    let n = 0;
    for (const p of found) {
      while (n < spans.length && spans[n][1] <= p.at) n += 1;
      const [from, to] = spans[n] || [Infinity, Infinity];
      if (p.fold) {
        if (from !== p.at || to !== p.end) problems.push({ at: p.at, message: MISPLACED });
      } else if (from <= p.at && (p.prefix === undefined || from === p.at - p.prefix.length)) {
        problems.push({ at: p.at, message: p.message });
      }
    }
    return problems;
  }

  const INLINE = new Set([...FORMATTING, ...("abbr bdi bdo cite del dfn ins kbd label mark q s samp span sub sup var").split(" ")]);

  // Inline elements that the text opens and never closes, as {at, tag, close}: the parser would let them
  // reach into the blocks behind. They end at `close`, before the next start or end of a block. A tag
  // counts as closed when its end tag comes before the end tag of an element around it.
  function unclosed(source) {
    const out = [], open = []; // open: {tag, inline, at, close}
    const name = /<(?:!--|(\/?)([a-z][^\s/>]*))/gi, rest = /(?:[^>"']|"[^"]*"|'[^']*')*>/y;
    const ends = (list) => {
      for (const e of list) if (e.inline) out.push({ at: e.at, tag: e.tag, close: e.close ?? source.length });
    };
    for (let m = name.exec(source); m; m = name.exec(source)) {
      if (!m[2]) {
        const end = source.indexOf("-->", m.index + 2);
        if (end < 0) break;
        name.lastIndex = end + 3;
        continue;
      }
      const tag = m[2].toLowerCase(), inline = INLINE.has(tag);
      rest.lastIndex = name.lastIndex;
      if (!rest.test(source)) break; // the text ends inside a tag
      name.lastIndex = rest.lastIndex;
      if (BLOCKS.has(tag)) {
        for (let i = open.length - 1; i >= 0 && open[i].close === undefined; i -= 1) if (open[i].inline) open[i].close = m.index;
      }
      if (m[1]) {
        let i = open.length - 1;
        while (i >= 0 && open[i].tag !== tag) i -= 1;
        if (i < 0) continue;
        if (inline) open.splice(i, 1);
        else ends(open.splice(i));
        continue;
      }
      if (TEXT_ONLY.has(tag)) {
        const close = new RegExp(`</${tag}[\\s/>]`, "gi");
        close.lastIndex = name.lastIndex;
        const found = close.exec(source);
        if (!found) break;
        name.lastIndex = found.index + tag.length + 2;
        continue;
      }
      if (!VOID.has(tag)) open.push({ tag, inline, at: m.index });
    }
    ends(open);
    return out.sort((a, b) => a.close - b.close || b.at - a.at);
  }

  // Parses the text with a mark at each stand-in and puts the folded values back. The mark holds a
  // character that the text does not have, so no value is ever taken for a stand-in by its looks.
  // Returns the fragment, and the stand-ins that the parser put in another place or dropped.
  // closing: from unclosed(), the end tags to put in.
  function parseMarked(source, places, mark, doc, closing) {
    const folds = [...new Set(places.map((p) => p.fold))];
    const numbers = new Map(folds.map((f, i) => [f, i]));
    let out = "", done = 0, next = 0;
    const upTo = (end) => {
      for (; next < closing.length && closing[next].close <= end; next += 1) {
        out += `${source.slice(done, closing[next].close)}</${closing[next].tag}>`;
        done = closing[next].close;
      }
    };
    for (const p of places) {
      upTo(p.at);
      out += `${source.slice(done, p.at)}${mark}${numbers.get(p.fold)}${mark}`;
      done = p.end;
    }
    upTo(source.length);
    const fragment = parse(out + source.slice(done), doc);
    if (!places.length) return { fragment, problems: [] };
    const whole = new RegExp(`^${mark}(\\d+)${mark}$`);
    const missing = new Map();
    for (const { fold } of places) missing.set(fold, (missing.get(fold) || 0) + 1);
    const lost = new Set();
    const value = (text, put) => {
      if (!text.includes(mark)) return;
      const one = whole.exec(text);
      if (one) {
        const fold = folds[one[1]];
        missing.set(fold, missing.get(fold) - 1);
        put(fold.value);
      } else for (const m of text.split(mark)) if (/^\d+$/.test(m) && folds[m]) lost.add(folds[m]);
    };
    eachNode(fragment, (node) => {
      if (isElement(node)) {
        for (const a of [...node.attributes]) value(a.value, (v) => { a.value = v; });
        if (isHtml(node) && RAW.has(node.localName)) value(node.textContent, (v) => { node.textContent = v; });
      } else if (isComment(node)) value(node.data, (v) => { node.data = v; });
      else if (node.data.includes(mark)) value(` ${node.data}`);
    });
    for (const [fold, count] of missing) if (count > 0) lost.add(fold);
    return { fragment, problems: [...lost].map((f) => ({ at: places.find((p) => p.fold === f).at, message: MISPLACED })) };
  }

  const validFolds = (folds) => (Array.isArray(folds) ? folds : []).filter((f) => f && typeof f.value === "string"
    && typeof f.standIn === "string" && f.standIn.includes("…[fold "));

  // fromText with its limits. checkSpace: the limit on white space counts too. closed: the inline
  // elements that were left open, with their places.
  function* readSteps(text, folds, doc, limits, checkSpace) {
    const source = String(text ?? "").replace(/\r\n?/g, "\n");
    const refused = (message) => ({ nodes: null, problems: [refusal(message)] });
    const large = (what) => refused(`the text is too large to apply: ${what}`);
    if (source.length > limits.chars) return large(TOO.chars(limits.chars));
    if (checkSpace) {
      for (let i = 0, run = 0; i < source.length; i += 1) {
        run = SPACES.includes(source[i]) ? run + 1 : 0;
        if (run > limits.space) return large(TOO.space(limits.space));
      }
    }
    const found = standIns(source, validFolds(folds));
    // a stand-in may be copied, and each copy brings its whole value back
    const pictures = new Map();
    let folded = 0, chars = source.length;
    for (const { fold } of found) {
      if (!fold) continue;
      if (!pictures.has(fold)) pictures.set(fold, isPicture(fold.value));
      if (pictures.get(fold)) folded += fold.value.length;
      else chars += fold.value.length;
    }
    if (folded > limits.folded) return large(TOO.folded(limits.folded));
    if (chars > limits.chars) return large(`${TOO.chars(limits.chars)} with the values its stand-ins stand for`);
    const spans = [];
    yield;
    const tooMuch = textTooLarge(source, limits, found.length ? spans : null);
    yield;
    if (tooMuch) return large(tooMuch);
    const wrong = misplaced(found, spans);
    if (wrong.length) return { nodes: null, problems: placed(source, wrong) };
    const good = found.filter((p) => p.fold);
    const [mark] = good.length ? freeMarks([source], 1) || [] : [""];
    if (mark === undefined) return refused("the text uses every character for private use, so its stand-ins cannot be marked");

    const closing = unclosed(source);
    const made = parseMarked(source, good, mark, doc, closing);
    yield;
    if (made.problems.length) return { nodes: null, problems: placed(source, made.problems) };
    const nodes = [...made.fragment.childNodes];
    const size = nodesTooLarge(nodes, { ...limits, chars: Infinity, folded: Infinity });
    if (size) return large(size);
    tidy(made.fragment, { preserve: false, block: true, structural: false, root: true, prev: null, next: null });
    const closed = !closing.length ? [] : placed(source, closing.map(({ at, tag }) => ({ at, message: tag })))
      .slice(0, MAX_PROBLEMS).map(({ line, column, message }) => ({ line, column, tag: message }));
    return { nodes: [...made.fragment.childNodes], problems: [], ...(closed.length ? { closed } : {}) };
  }
  const read = (...args) => toEnd(readSteps(...args));

  const fromText = (text, folds, doc) => read(text, folds, doc, LIMITS, false);

  // --- the same DOM ------------------------------------------------------------------------------

  // The text of a segment in the form in which two DOMs are compared.
  function canonText(seg, i, around, info) {
    if (info.preserve) return seg.text;
    let data = joinLines(seg.text);
    if (info.structural && onlySpace(data)) return "";
    if (around.left[i]) data = data.replace(/^[ \t\r\n\f]+/, "");
    return around.right[i] ? trimEnd(data) : data;
  }

  // A node as a flat list of strings: the same list means the same node. Built without recursion. Where
  // the elements inside stand in the list is kept: they are often asked for one after the other.
  function tokensOf(first, inherited) {
    const out = [];
    const todo = [{ node: first, inherited }];
    while (todo.length) {
      const job = todo.pop();
      if (typeof job === "string") {
        out.push(job);
        continue;
      }
      const { node } = job;
      if (job.from !== undefined) {
        out.push(">");
        spans.set(node, { list: out, from: job.from, to: out.length, inherited: job.inherited });
        continue;
      }
      if (isComment(node)) {
        out.push("!", node.data);
        continue;
      }
      const tag = node.localName;
      const attrs = attributesOf(node).sort((a, b) => (a.name < b.name ? -1 : 1));
      const from = out.length;
      out.push(`<${tag} ${attrs.length}`);
      for (const a of attrs) out.push(a.name, attributeValue(a.name, a.value));
      const preserve = preserves(node, job.inherited);
      const info = { preserve, block: isBlock(node), structural: STRUCTURAL.has(tag), prev: null, next: null };
      const segs = segments(tag === "template" && node.content ? node.content.childNodes : node.childNodes);
      const around = preserve ? null : edges(segs, info);
      todo.push({ node, from, inherited: job.inherited });
      for (let i = segs.length - 1; i >= 0; i -= 1) {
        if (segs[i].text === undefined) todo.push({ node: segs[i].node, inherited: preserve });
        else {
          const data = canonText(segs[i], i, around, info);
          if (data !== "") todo.push(`"${data}`);
        }
      }
    }
    return out;
  }

  // Siblings in the form in which two DOMs are compared: {tokens, hash, nodes, left, right} for each
  // that counts; left, right: it stands at the start or the end of a line.
  function canon(list, info) {
    const segs = segments(list);
    const around = edges(segs, info);
    const out = [];
    segs.forEach((seg, i) => {
      let tokens;
      if (seg.text !== undefined) {
        const data = canonText(seg, i, around, info);
        if (data === "") return;
        tokens = [`"${data}`];
      } else {
        const span = spans.get(seg.node);
        tokens = span && span.inherited === info.preserve ? span.list.slice(span.from, span.to) : tokensOf(seg.node, info.preserve);
      }
      out.push({ tokens, hash: hashOf(tokens), nodes: seg.nodes, left: around.left[i], right: around.right[i] });
    });
    return out;
  }

  // What has the same hash is compared token by token.
  function hashOf(tokens) {
    let hash = tokens.length;
    for (const t of tokens) hash = Math.imul(hash ^ (t.length > 1000 ? once(hashes, t, textHash) : textHash(t)), 0x01000193);
    return hash;
  }
  function textHash(text) {
    let hash = text.length;
    for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
    return hash;
  }

  const equalItem = (a, b) => a.hash === b.hash && a.tokens.length === b.tokens.length
    && a.tokens.every((t, i) => t === b.tokens[i]);
  const equalItems = (a, b) => a.length === b.length && a.every((x, i) => equalItem(x, b[i]));

  // Whether two lists of siblings are the same, but for white space that never shows.
  function same(a, b) {
    const one = [...(a || [])], two = [...(b || [])];
    return equalItems(canon(one, rootInfo(one)), canon(two, rootInfo(two)));
  }

  // --- U2: parts of the message ------------------------------------------------------------------

  const KINDS = [
    ["blockquote[type=cite]", "quote"], [".moz-cite-prefix", "prefix"],
    [".moz-forward-container", "forward"], [".moz-signature", "signature"],
  ];
  const kindOfFence = (el) => KINDS.find(([selector]) => el.matches(selector))[1];

  // Which of the nodes are, or hold, a part the writer did not write: node -> {kind, holds}.
  function fencesOf(nodes) {
    const out = new Map();
    const note = (top, fence) => {
      if (!out.has(top)) out.set(top, { kind: kindOfFence(fence), holds: fence !== top });
    };
    const parent = nodes.length ? nodes[0].parentNode : null;
    if (parent && nodes.every((n) => n.parentNode === parent)) {
      // one search for all of them
      const wanted = new Set(nodes);
      for (const fence of parent.querySelectorAll(CS.island.FENCE)) {
        let top = fence;
        while (top.parentNode !== parent) top = top.parentNode;
        if (wanted.has(top)) note(top, fence);
      }
      return out;
    }
    for (const node of nodes) {
      const fence = !isElement(node) ? null : CS.island.isFence(node) ? node : node.querySelector(CS.island.FENCE);
      if (fence) note(node, fence);
    }
    return out;
  }

  function parts(root) {
    const nodes = root ? [...root.childNodes] : [];
    const fences = fencesOf(nodes);
    const out = [];
    let waiting = null;
    for (const node of nodes) {
      // null for a node that goes with its neighbours
      const found = fences.get(node)
        || (isElement(node) || (isText(node) && !onlySpace(node.data)) ? { kind: "own", holds: false } : null);
      const last = out[out.length - 1];
      if (!found) {
        if (last) last.last = node;
        else waiting = waiting || node;
      } else if (last && last.kind === found.kind && !!last.holds === found.holds) {
        last.last = node;
      } else {
        out.push({
          kind: found.kind, first: waiting || node, last: node, readOnly: found.kind !== "own",
          ...(found.holds ? { holds: true } : {}),
        });
        waiting = null;
      }
    }
    if (waiting) out.push({ kind: "own", first: waiting, last: root.lastChild, readOnly: false });
    return out;
  }

  // The run of own blocks around `block` (any node below root). Without a block: the first run that
  // shows something. Null when the block is in a part the writer did not write.
  function ownRun(root, block) {
    const all = parts(root);
    if (!block || block === root) {
      const own = all.filter((p) => p.kind === "own");
      // text, a picture, a table or a line
      const content = "img,table,hr";
      const shows = (p) => CS.island.run(p.first, p.last).some((n) => !isComment(n)
        && (!onlySpace(n.textContent) || (isElement(n) && (n.matches(content) || !!n.querySelector(content)))));
      return own.find(shows) || own[0] || null;
    }
    let top = block;
    while (top && top.parentNode !== root) top = top.parentNode;
    return all.find((p) => p.kind === "own" && CS.island.run(p.first, p.last).includes(top)) || null;
  }

  // The run to open first: the own part with the caret in it (caret: any node below root); with the
  // caret in a part the writer did not write the nearest own part above it, else the first own part.
  // Without a caret the first own part that shows something. Null when nothing is the writer's own.
  function startRun(root, caret) {
    if (!root || !caret || caret === root) return ownRun(root, null);
    const found = ownRun(root, caret);
    if (found) return found;
    let top = caret;
    while (top && top.parentNode !== root) top = top.parentNode;
    let above = null;
    for (const p of parts(root)) {
      if (p.kind === "own") above = p;
      else if (top && CS.island.run(p.first, p.last).includes(top)) break;
    }
    return above || ownRun(root, null);
  }

  // --- U3: the smallest change -------------------------------------------------------------------

  const UNLIMITED = Object.fromEntries(Object.keys(LIMITS).map((name) => [name, Number.MAX_SAFE_INTEGER]));
  // What a message may grow to when its text is read again. More is a message no parser made.
  const REREAD = { ...UNLIMITED, tags: LIMITS.tags * 3, depth: LIMITS.depth * 2, work: LIMITS.work * 2 };

  // What the text of these nodes comes back as: the items and the text, or null.
  function* reread(nodes, doc, before) {
    const made = write(nodes, { before });
    yield;
    const back = yield* readSteps(made.text, made.folds, doc, REREAD, false);
    yield;
    return back.nodes && { nodes: back.nodes, text: made.text };
  }

  const matches = (unit, items, at, end) => at + unit.want.length <= end
    && unit.want.every((x, i) => equalItem(x, items[at + i]));

  // The run as units {items, want}: some items of the message, and what their text comes back as.
  // Mostly one item that comes back as it is. A DOM that HTML cannot write (a paragraph inside a
  // paragraph) comes back in another shape, sometimes together with its neighbours.
  // Null when nothing was edited, a string when the message cannot be read again.
  function* unitsOf(originals, orig, edit, info, doc) {
    const plain = () => orig.map((x) => ({ items: [x], want: [x] }));
    let from = 0, to = orig.length, b = edit.length;
    while (from < to && from < b && equalItem(orig[from], edit[from])) from += 1;
    if (from === to && from === b) return null;
    while (to > from && b > from && equalItem(orig[to - 1], edit[b - 1])) {
      to -= 1;
      b -= 1;
    }
    if (from === to) return plain();
    // only what differs has to be read again, when it comes back as it is
    const rest = CS.island.run(orig[from].nodes[0], orig[to - 1].nodes.at(-1));
    const alone = yield* reread(rest, doc);
    if (alone && equalItems(canon(alone.nodes, rootInfo(rest)), orig.slice(from, to))) return plain();

    yield;
    const all = yield* reread(originals, doc);
    if (!all) return "the message holds a structure that HTML cannot write";
    const back = canon(all.nodes, info);
    if (equalItems(back, edit)) return null;
    yield;
    return (yield* marked(originals, orig, back, all.text, info, doc)) || trimmed(orig, back);
  }

  // The units, found with a comment before each top-level node: what stands between two of them
  // in the result comes from what stood between them in the message.
  function* marked(originals, orig, back, text, info, doc) {
    const [mark] = freeMarks([text], 1) || [];
    if (!mark) return null;
    const numbers = new Map(segments(originals).map((seg, i) => [seg.nodes[0], i]));
    const made = yield* reread(originals, doc, (seg) => `<!--${mark}${numbers.get(seg.nodes[0])}${mark}-->`);
    if (!made) return null;
    const starts = [], groupOf = new Map();
    const all = new RegExp(`^${mark}(\\d+)${mark}$`);
    const numberOf = (node) => (isComment(node) ? Number(all.exec(node.data)?.[1] ?? -1) : -1);
    for (const node of made.nodes) {
      const n = numberOf(node);
      if (n >= 0) {
        if (n <= (starts.at(-1) ?? -1)) return null;
        starts.push(n);
      } else groupOf.set(node, Math.max(0, starts.length - 1));
    }
    const nodes = made.nodes.filter((n) => numberOf(n) < 0);
    const inside = [];
    for (const top of nodes) {
      eachNode(top, (n) => {
        if (numberOf(n) >= 0) inside.push(n);
      });
    }
    for (const n of inside) n.remove();
    const items = canon(nodes, info);
    if (!starts.length || !equalItems(items, back)) return null;

    const units = starts.map(() => ({ items: [], want: [] }));
    let g = 0;
    for (const x of orig) {
      while (g + 1 < starts.length && numbers.get(x.nodes[0]) >= starts[g + 1]) g += 1;
      units[g].items.push(x);
    }
    for (const x of items) {
      const own = groupOf.get(x.nodes[0]);
      // one text from two groups: they cannot be told apart
      if (x.nodes.some((n) => groupOf.get(n) !== own)) return null;
      units[own].want.push(x);
    }
    return units.some((u) => !u.items.length && u.want.length) ? null : units.filter((u) => u.items.length);
  }

  // The units when no better are found: all that does not come back as it is, is one.
  function trimmed(orig, back) {
    let from = 0, to = orig.length, b = back.length;
    while (from < to && from < b && equalItem(orig[from], back[from])) from += 1;
    while (to > from && b > from && equalItem(orig[to - 1], back[b - 1])) {
      to -= 1;
      b -= 1;
    }
    const one = (x) => ({ items: [x], want: [x] });
    const middle = { items: orig.slice(from, to), want: back.slice(from, b) };
    if (!middle.items.length) {
      // something came from nowhere: it belongs to a neighbour
      if (!middle.want.length) return orig.map(one);
      if (from > 0) from -= 1;
      else to += 1;
      middle.items = orig.slice(from, to);
      middle.want = back.slice(from, b + (from === 0 && to > 0 && b < back.length ? 1 : 0));
      if (back.length - (from + middle.want.length) !== orig.length - to) return [{ items: orig, want: back }];
    }
    return [...orig.slice(0, from).map(one), middle, ...orig.slice(to).map(one)];
  }

  // Of numbers that are all different, the places of a longest rising row.
  function risingRow(numbers) {
    const ends = [], before = [];
    numbers.forEach((n, i) => {
      let lo = 0, hi = ends.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (numbers[ends[mid]] < n) lo = mid + 1;
        else hi = mid;
      }
      before[i] = lo ? ends[lo - 1] : -1;
      ends[lo] = i;
    });
    const out = new Set();
    for (let i = ends.length ? ends.at(-1) : -1; i >= 0; i = before[i]) out.add(i);
    return out;
  }

  // Where the fenced units stand in the edited items [a, b): anchors {u, from, to, edited} in the
  // order of the message, edited: false, true or "removed". Null when one was moved.
  function anchorsOf(units, edit, from, to, a, b, editFences) {
    const at = new Map();
    for (let j = a; j < b; j += 1) {
      if (!at.has(edit[j].hash)) at.set(edit[j].hash, { list: [], next: 0 });
      at.get(edit[j].hash).list.push(j);
    }
    // equal ones are taken in their order
    const found = [];
    for (let u = from; u < to; u += 1) {
      const unit = units[u];
      const places = unit.fence && unit.want.length && at.get(unit.want[0].hash);
      while (places && places.next < places.list.length) {
        const j = places.list[places.next];
        places.next += 1;
        if (matches(unit, edit, j, b)) {
          found.push({ u, from: j, to: j + unit.want.length, edited: false });
          break;
        }
      }
    }
    const row = risingRow(found.map((x) => x.from));
    if (row.size < found.length) return null;

    // the others: an edited part of the same kind in the same gap, or none
    const out = [];
    let u = from, j = a;
    for (const stop of [...found, { u: to, from: b, to: b, last: true }]) {
      const queues = new Map();
      for (let k = j; k < stop.from; k += 1) {
        const kind = editFences[k];
        if (!kind) continue;
        if (!queues.has(kind)) queues.set(kind, []);
        queues.get(kind).push(k);
      }
      const heads = new Map();
      let wanted = 0; // items the units since the last anchor want
      for (; u < stop.u; u += 1) {
        const unit = units[u];
        if (!unit.fence) {
          wanted += unit.want.length;
          continue;
        }
        const queue = queues.get(unit.fence) || [];
        let head = heads.get(unit.fence) || 0;
        while (head < queue.length && queue[head] < j) head += 1;
        const k = queue[head];
        heads.set(unit.fence, head + 1);
        const place = k === undefined ? Math.min(j + wanted, stop.from) : k;
        out.push({ u, from: place, to: k === undefined ? place : k + 1, edited: k === undefined ? "removed" : true });
        j = out.at(-1).to;
        wanted = 0;
      }
      if (!stop.last) out.push(stop);
      u = stop.u + 1;
      j = stop.to;
    }
    return out;
  }

  const MOVED = "a part of the message that you did not write was moved: put it back where it was, and move your own text instead";

  // What differs between the run in the message and the edited nodes: null, {refused: why}, or
  // {entries, plain} in the order of the message. parts of an entry: {keep: nodes of the message} or
  // {edit: nodes, block: number of the first of them among the edited blocks}. plain: the message comes
  // back from its text as it is.
  function* compare(root, run, editedNodes, limits) {
    const editList = [...(editedNodes || [])];
    const from0 = run ? run.first : null;
    if (!root || (!from0 && root.firstChild)) return { refused: "the part of the message to change is missing" };
    if (!from0) {
      return canon(editList, rootInfo([])).length
        ? { entries: [{ kind: "insert", anchor: null, where: "inside", parts: [{ edit: editList, block: 1 }] }] } : null;
    }
    const originals = from0.parentNode === root ? CS.island.run(from0, run.last) : null;
    if (!originals) return { refused: "the part of the message to change is not in the message any more" };
    const large = nodesTooLarge(originals, limits);
    if (large) return { refused: `the message is too large to edit: ${large}` };
    const largeEdit = nodesTooLarge(editList, limits);
    if (largeEdit) return { refused: `the text is too large to apply: ${largeEdit}` };

    const info = rootInfo(originals);
    yield;
    const orig = canon(originals, info);
    yield;
    const edit = canon(editList, info);
    yield;
    const units = yield* unitsOf(originals, orig, edit, info, root.ownerDocument);
    if (units === null) return null;
    if (typeof units === "string") return { refused: units };

    const nameOf = (found) => found && `${found.kind}${found.holds ? " holds" : ""}`;
    const fences = fencesOf(originals), inEdit = fencesOf(editList);
    const fenceIn = (nodes, map) => nodes.map((n) => map.get(n)).find(Boolean);
    for (const unit of units) {
      unit.nodes = unit.items.flatMap((x) => x.nodes);
      unit.fence = nameOf(fenceIn(unit.nodes, fences));
    }
    const editFences = edit.map((x) => nameOf(fenceIn(x.nodes, inEdit)));

    // the numbers of the edited nodes, and of the blocks; comments are not counted as one
    const place = new Map(editList.map((n, i) => [n, i]));
    const block = [1];
    for (const x of edit) block.push(block.at(-1) + (x.nodes.some((n) => isElement(n) || isText(n)) ? 1 : 0));
    const piece = (j, k) => (j < k
      ? [{ edit: editList.slice(place.get(edit[j].nodes[0]), place.get(edit[k - 1].nodes.at(-1)) + 1), block: block[j] }] : []);
    const span = (u, v) => ({ first: units[u].nodes[0], last: units[v - 1].nodes.at(-1) });
    const kept = (u, v) => ({ keep: CS.island.run(units[u].nodes[0], units[v - 1].nodes.at(-1)) });

    let from = 0, a = 0, to = units.length, b = edit.length;
    while (from < to && matches(units[from], edit, a, b)) a += units[from++].want.length;
    while (to > from && b - units[to - 1].want.length >= a
        && matches(units[to - 1], edit, b - units[to - 1].want.length, b)) b -= units[--to].want.length;
    if (from === to && a === b) return null;
    if (!units.length) return { entries: [{ kind: "own", first: run.first, last: run.last, parts: piece(a, b) }] };

    // one stretch of own units against the edited items between the same two fenced parts
    const entries = [];
    const stretch = (u, v, j, k, prev, next) => {
      const low = prev ? prev.u + 1 : 0, high = next ? next.u : units.length;
      while (u < v && matches(units[u], edit, j, k)) j += units[u++].want.length;
      while (v > u && k - units[v - 1].want.length >= j
          && matches(units[v - 1], edit, k - units[v - 1].want.length, k)) k -= units[--v].want.length;
      if (u < v) {
        entries.push({ kind: "own", ...span(u, v), parts: piece(j, k) });
        return;
      }
      if (j === k) return;
      // only something new: an own neighbour goes with it as it is, so that a block is replaced
      const shows = (unit) => unit.nodes.some((n) => !isComment(n));
      let left = u - 1, right = v;
      while (left >= low && !shows(units[left])) left -= 1;
      while (right < high && !shows(units[right])) right += 1;
      if (left >= low) entries.push({ kind: "own", ...span(left, u), parts: [kept(left, u), ...piece(j, k)] });
      else if (right < high) entries.push({ kind: "own", ...span(v, right + 1), parts: [...piece(j, k), kept(v, right + 1)] });
      else if (prev) {
        const entry = { kind: "insert", anchor: units[prev.u].nodes.at(-1), where: "after", parts: piece(j, k) };
        // before the entry that replaces its anchor
        if (prev.edited) entries.splice(-1, 0, entry);
        else entries.push(entry);
      } else if (next) entries.push({ kind: "insert", anchor: units[next.u].nodes[0], where: "before", parts: piece(j, k) });
      else entries.push({ kind: "own", ...span(0, units.length), parts: [kept(0, units.length), ...piece(j, k)] });
    };

    const anchors = anchorsOf(units, edit, from, to, a, b, editFences);
    if (!anchors) return { refused: MOVED };
    // the fenced parts right before and behind the stretch that differs
    let prev = null, next = null;
    for (let u = from - 1; u >= 0 && !prev; u -= 1) if (units[u].fence) prev = { u, edited: false };
    for (let u = to; u < units.length && !next; u += 1) if (units[u].fence) next = { u, edited: false };
    let u = from, j = a;
    for (const anchor of anchors) {
      stretch(u, anchor.u, j, anchor.from, prev, anchor);
      if (anchor.edited) {
        const [part] = units[anchor.u].fence.split(" ");
        entries.push({
          kind: "fence", part, ...span(anchor.u, anchor.u + 1),
          parts: anchor.edited === "removed" ? [] : piece(anchor.from, anchor.to),
        });
      }
      prev = anchor;
      u = anchor.u + 1;
      j = anchor.to;
    }
    stretch(u, to, j, b, prev, next);
    return entries.length ? { entries, plain: units.every((x) => x.items.length === 1 && x.want[0] === x.items[0]) } : null;
  }

  const clones = (nodes) => nodes.map((n) => n.cloneNode(true));

  // An entry as the window gets it.
  function entryOf({ parts: list, ...entry }) {
    return { ...entry, nodes: list.flatMap((p) => (p.keep ? clones(p.keep) : p.edit)) };
  }

  function change(root, run, editedNodes) {
    const found = toEnd(compare(root, run, editedNodes, LIMITS));
    if (!found) return null;
    if (found.refused) return [{ kind: "refused", message: found.refused, nodes: [] }];
    return found.entries.map((entry) => entryOf(entry));
  }

  // --- U3: has the message changed ---------------------------------------------------------------

  function fingerprint(nodes) {
    let hash = 0x811c9dc5, length = 0;
    const add = (s) => {
      length += s.length + 1;
      for (let i = 0; i < s.length; i += 1) hash = Math.imul(hash ^ s.charCodeAt(i), 0x01000193);
      hash = Math.imul(hash ^ 0x1f, 0x01000193);
    };
    const stack = [...nodes].reverse();
    while (stack.length) {
      const node = stack.pop();
      if (node === null) add(">");
      else if (isElement(node)) {
        add(`<${node.localName}`);
        for (const a of attributesOf(node)) {
          add(a.name);
          add(a.value);
        }
        stack.push(null);
        for (let c = node.lastChild; c; c = c.previousSibling) stack.push(c);
      } else {
        add(`${node.nodeType}`);
        add(node.data || "");
      }
    }
    return `${(hash >>> 0).toString(16)}:${length}`;
  }

  // Taken together with the text. It holds no node of the message. An empty message has one too;
  // null when the run is not in the message.
  function snapshot(root, run) {
    if (!root) return null;
    const empty = !root.firstChild;
    const nodes = empty ? [] : run && run.first && run.first.parentNode === root && CS.island.run(run.first, run.last);
    if (!nodes) return null;
    return {
      start: empty ? 0 : Array.prototype.indexOf.call(root.childNodes, run.first),
      count: nodes.length,
      total: root.childNodes.length,
      print: fingerprint(nodes),
    };
  }

  // The run a snapshot stands for in the message as it is now ({first: null, last: null} for an
  // empty one), or null when it has changed.
  function target(rootNow, snap) {
    if (!rootNow || !snap || !Number.isInteger(snap.start) || !Number.isInteger(snap.count)) return null;
    if (!snap.count) return snap.total === 0 && !rootNow.firstChild ? { first: null, last: null } : null;
    const nodes = Array.prototype.slice.call(rootNow.childNodes, snap.start, snap.start + snap.count);
    if (nodes.length !== snap.count || fingerprint(nodes) !== snap.print) return null;
    // the whole message: something added at the end counts too
    if (snap.start === 0 && snap.count === snap.total && rootNow.childNodes.length !== snap.total) return null;
    return { first: nodes[0], last: nodes[nodes.length - 1] };
  }

  const stale = (rootNow, snap) => !target(rootNow, snap);

  // --- U3: is it still the same part -------------------------------------------------------------

  // The nodes next to a run that are, or hold, a part the writer did not write.
  function neighbours(root, first, last) {
    const fences = fencesOf([...root.childNodes]);
    const side = (node, step) => {
      let n = node && node[step];
      while (n && !fences.has(n)) n = n[step];
      return n || null;
    };
    return { before: side(first, "previousSibling"), after: side(last, "nextSibling") };
  }

  // What the window that holds the message keeps with a snapshot, to tell later whether the part is
  // still there: the nodes of the run and the parts of others around it. Null when it is not in the message.
  function hold(root, run) {
    if (!root) return null;
    if (!run || !run.first) return root.firstChild ? null : { root, nodes: [], whole: false, before: null, after: null };
    if (run.first.parentNode !== root) return null;
    const nodes = CS.island.run(run.first, run.last);
    if (!nodes) return null;
    return { root, nodes, whole: fencesOf(nodes).size > 0, ...neighbours(root, run.first, run.last) };
  }

  // The run that a held one is now, whatever stands in it, or null when that is not certain. Texts are
  // not compared: two parts with the same text are never taken for each other.
  function heldRun(rootNow, held) {
    if (!rootNow || !held || held.root !== rootNow) return null;
    if (held.whole || !rootNow.firstChild) return { first: rootNow.firstChild, last: rootNow.lastChild };
    const all = parts(rootNow);
    const there = (n) => n === null || n.parentNode === rootNow;
    // a boundary that is gone may have joined two parts
    if (!there(held.before) || !there(held.after)) return null;
    const left = new Set(held.nodes.filter((n) => n.parentNode === rootNow && (isElement(n) || (isText(n) && !onlySpace(n.data)))));
    const around = (p) => neighbours(rootNow, p.first, p.last);
    if (left.size) {
      const homes = all.filter((p) => CS.island.run(p.first, p.last).some((n) => left.has(n)));
      if (homes.length !== 1 || homes[0].kind !== "own") return null;
      const [p] = homes;
      const follows = (a, b) => !a || !b || !!(a.compareDocumentPosition(b) & 4);
      return follows(held.before, p.first) && follows(p.last, held.after) ? { first: p.first, last: p.last } : null;
    }
    // nothing but white space left: the place between the same two parts
    const fences = fencesOf([...rootNow.childNodes]), between = [];
    let n = held.before ? held.before.nextSibling : rootNow.firstChild;
    for (; n && n !== held.after && !fences.has(n); n = n.nextSibling) between.push(n);
    if (n === held.after && between.length && between.every((m) => !isElement(m) && !(isText(m) && !onlySpace(m.data)))) {
      return { first: between[0], last: between[between.length - 1] };
    }
    const same = all.filter((p) => p.kind === "own").filter((p) => {
      const now = around(p);
      return now.before === held.before && now.after === held.after;
    });
    return same.length === 1 ? { first: same[0].first, last: same[0].last } : null;
  }

  // --- U4: what Apply will do --------------------------------------------------------------------

  // Every address the message holds now.
  function known(root) {
    const out = new Set();
    for (const el of root ? [root, ...root.querySelectorAll("*")] : []) {
      for (const name of URL_ATTRIBUTES) {
        const value = el.getAttribute(name);
        if (value !== null) out.add(value);
      }
    }
    return out;
  }

  const WHY_TAG = {
    script: "scripts are not allowed in a message",
    style: "style sheets are dropped by many mail programs",
    iframe: "embedded pages are not allowed", object: "embedded content is not allowed",
    embed: "embedded content is not allowed",
    form: "forms do not work in mail", input: "forms do not work in mail", button: "forms do not work in mail",
    select: "forms do not work in mail", textarea: "forms do not work in mail",
  };

  function why(kind, name, value) {
    if (kind === "tag") return WHY_TAG[name] || "this element is not allowed; its text may stay";
    if (kind === "comment") return "comments are not sent";
    if (kind === "hidden") return "hidden content is removed with its element";
    if (kind === "style") return "this style property or its value is not allowed";
    if (kind === "mark") return "it would turn your own text into a part of others";
    if (kind === "attribute") {
      return name.startsWith("on") ? "scripts are not allowed in a message" : "this attribute is not allowed";
    }
    const v = String(value ?? "").replace(/\s/g, "").toLowerCase();
    if (/^(javascript|vbscript):/.test(v)) return "scripts are not allowed in a message";
    if (/^(file|blob):/.test(v)) return "it points to a file on this computer";
    if (v.startsWith("data:")) return "only pictures may be written into the message itself";
    if (!/^[a-z][a-z0-9+.-]*:/.test(v)) return "it is not a full address";
    return "this kind of address is not allowed";
  }

  const WRAPPERS = {
    td: ["<table><tbody><tr>", "</tr></tbody></table>"],
    th: ["<table><tbody><tr>", "</tr></tbody></table>"],
    tr: ["<table><tbody>", "</tbody></table>"],
    tbody: ["<table>", "</table>"], thead: ["<table>", "</table>"], tfoot: ["<table>", "</table>"],
    caption: ["<table>", "</table>"], colgroup: ["<table>", "</table>"],
    col: ["<table><colgroup>", "</colgroup></table>"],
    li: ["<ul>", "</ul>"], dt: ["<dl>", "</dl>"], dd: ["<dl>", "</dl>"],
  };
  // The sanitiser removes these with everything inside them, and does not look at that before.
  const GOES_WHOLE = new Set(("annotation-xml audio colgroup desc foreignobject head iframe math mi mn mo ms mtext "
    + "noembed noframes noscript plaintext script selectedcontent style svg thead title video xmp").split(" "));
  const MAX_PROBES = 1000;
  const MAX_ENTRIES = 200;
  const PLAIN_ADDRESS = /^(?:https?|mailto|tel|cid):/i;

  const excerpt = (s) => {
    const t = String(s).slice(0, 4000).replace(/\s+/g, " ").trim();
    return t.length > 40 ? `${t.slice(0, 40)}…` : t;
  };

  // The start of the text an element shows.
  function shownText(el) {
    let text = "", looked = 0;
    const stack = el.firstChild ? [el.firstChild] : [];
    while (stack.length && looked < 500) {
      const node = stack.pop();
      looked += 1;
      if (node.nextSibling) stack.push(node.nextSibling);
      if (isText(node)) {
        text += node.data.slice(0, 4000);
        if (text.length > 40 && text.replace(/\s+/g, " ").trim().length > 40) break;
      } else if (node.firstChild) stack.push(node.firstChild);
    }
    return excerpt(text);
  }

  // The list of what the sanitiser removed, with the place of each. totals: its own list, which the
  // entries never exceed. Each element that can be the reason is shown to it alone, without content.
  // stretches: {edit, block}; inside a block also path (of the element around it), fixed (all of it is
  // in one block) and shown (the element that `edit` is a bare copy of).
  function listRemoved(stretches, totals, options) {
    const removed = [];
    const open = new Map();
    let left = 0;
    for (const t of totals) {
      open.set(`${t.kind} ${t.name}`, t.count);
      left += t.count;
    }
    const openOf = (kind) => totals.some((t) => t.kind === kind);
    const anyStyle = openOf("style"), unreadable = open.has("style (unreadable)");
    const add = (kind, name, where, value, count) => {
      const key = `${kind} ${name}`;
      const n = Math.min(count, open.get(key) || 0);
      if (!n) return;
      open.set(key, open.get(key) - n);
      left -= n;
      removed.push({ kind, name, where, value, why: why(kind, name, value), count: n });
    };
    const probes = new Map();
    const probe = (el, ours) => {
      const [before, after] = WRAPPERS[el.localName] || ["", ""];
      const html = before + writeNode(el.cloneNode(false), false, 0, { layout: false, fold: null, value: shortPicture }) + after;
      const key = `${ours} ${html}`;
      let found = probes.get(key);
      if (!found && probes.size < MAX_PROBES) {
        const own = URL_ATTRIBUTES.map((name) => el.getAttribute(name)).filter((v) => v !== null && options.known.has(v));
        found = CS.sanitize.clean(html, { window: options.window, keepUrls: own, own: ours }).removed;
        probes.set(key, found);
      }
      return found || [];
    };
    const suspect = (el) => {
      const tag = el.localName;
      if (open.get(`tag ${tag}`) || open.get(`hidden ${tag}`)) return true;
      for (const { name, value } of el.attributes) {
        if (open.get(`attribute ${name}`) || open.get(`mark ${name}`)) return true;
        if (open.get(`address ${name}`) && (name === "srcset" || !PLAIN_ADDRESS.test(value))) return true;
        if (name === "style" && anyStyle) {
          if (unreadable) return true;
          const lower = value.toLowerCase();
          if (lower.split(";").some((d) => open.get(`style ${d.slice(0, d.indexOf(":")).trim()}`))) return true;
        }
      }
      return false;
    };
    for (const { edit, block, path: above, fixed, shown, own } of stretches) {
      let number = block;
      for (const top of edit) {
        const stack = [[top, above || ""]];
        while (stack.length && left > 0 && removed.length < MAX_ENTRIES) {
          const [node, path] = stack.pop();
          if (node !== top && node.nextSibling) stack.push([node.nextSibling, path]);
          if (isComment(node)) {
            add("comment", "#comment", `block ${number}: ${path || "between the blocks"}`, excerpt(node.data), 1);
            continue;
          }
          if (!isElement(node)) continue;
          const here = path ? `${path} > ${node.localName}` : node.localName;
          let whole = false;
          if (suspect(node)) {
            const text = RAW.has(node.localName) ? "" : shownText(shown || node);
            const where = `block ${number}: ${here}${text ? ` “${text}”` : ""}`;
            for (const r of probe(node, !!own)) {
              if (r.kind === "comment") continue;
              const value = r.kind === "address" ? node.getAttribute(r.name) : null;
              add(r.kind, r.name, where, value === null ? null : excerpt(value), r.count);
              if (r.kind === "hidden" || (r.kind === "tag" && GOES_WHOLE.has(r.name))) whole = true;
            }
          }
          const inner = node.localName === "template" && node.content ? node.content : node;
          if (!whole && inner.firstChild) stack.push([inner.firstChild, here]);
        }
        if (!fixed && (isElement(top) || (isText(top) && !onlySpace(top.data)))) number += 1;
      }
    }
    // what no element shows by itself, and what is too much to list
    let rest = 0;
    for (const t of totals) {
      const count = open.get(`${t.kind} ${t.name}`);
      if (!count) continue;
      if (removed.length < MAX_ENTRIES) {
        removed.push({ kind: t.kind, name: t.name, where: "", value: null, why: why(t.kind, t.name), count });
      } else rest += count;
    }
    if (rest) removed.push({ kind: "more", name: "", where: "", value: null, why: "not listed", count: rest });
    return removed;
  }

  // Instead of a long picture address one that the sanitiser judges the same way.
  const shortPicture = (name, value) => (value.length > DATA_LIMIT && isPicture(value)
    ? value.slice(0, value.indexOf(",") + 1) : null);

  // Cleans the edited stretches in one go: the nodes of each, and the sanitiser's list. texts: all
  // the text there is in them.
  function cleanAll(stretches, texts, options) {
    const { window } = options;
    const pictures = [], numbers = new Map();
    const [mark, guard, cr] = freeMarks(texts, 3) || [];
    if (!mark) return null;
    // Read twice, a carriage return would become a line feed.
    const keepBreaks = (escaped) => escaped.replaceAll("&#13;", cr);
    const value = (name, v) => {
      const short = shortPicture(name, v);
      // an address with a line break in it stays for the sanitiser to judge
      if (short === null) return v.includes("\r") && !v.includes(":") ? keepBreaks(escapeValue(v)) : null;
      if (!numbers.has(v)) {
        numbers.set(v, pictures.length);
        pictures.push(v);
      }
      return `${short}${mark}${numbers.get(v)}${mark}`;
    };
    // The guard keeps a line break at the start of a <pre> from being dropped when the result is read.
    const tagsOf = (s) => s.wrap || [];
    const html = stretches.map((s) => tagsOf(s).map((t) => `<${t}>`).join("") + toHtml(s.edit, { guard, value, text: keepBreaks })
      + [...tagsOf(s)].reverse().map((t) => `</${t}>`).join(""));
    // without the elements that stand around a part of a table
    const bare = (nodes, s) => tagsOf(s).reduce((list, t) => [...(list.find((n) => n.localName === t)?.childNodes || [])], [...nodes]);
    const clean = (text, own) => CS.sanitize.clean(text, { window, keepUrls: options.known, own: !!own });
    const read1 = (text) => parse(text, window.document);

    // each stretch in a table cell: nothing left open in one reaches the next
    let lists = null, removed = [];
    if (html.length > 1 && stretches.every((s) => !s.own === !stretches[0].own)) {
      const all = clean(`<table><tbody>${html.map((h) => `<tr><td>${h}</td></tr>`).join("")}</tbody></table>`, stretches[0].own);
      const rows = [...(read1(all.html).firstChild?.firstChild?.childNodes || [])];
      if (rows.length === html.length && rows.every((r) => r.localName === "tr" && r.childNodes.length === 1
          && r.firstChild.localName === "td")) {
        lists = rows.map((r, i) => bare(r.firstChild.childNodes, stretches[i]));
        ({ removed } = all);
      }
    }
    if (!lists) {
      const totals = new Map();
      lists = html.map((h, i) => {
        const one = clean(h, stretches[i].own);
        for (const r of one.removed) {
          const key = `${r.kind} ${r.name}`;
          totals.set(key, { ...r, count: (totals.get(key)?.count || 0) + r.count });
        }
        return bare(read1(one.html).childNodes, stretches[i]);
      });
      removed = [...totals.values()];
    }
    const whole = new RegExp(`${mark}(\\d+)${mark}`);
    if (!html.some((h) => h.includes(mark) || h.includes(guard) || h.includes(cr))) return { lists, removed };
    lists = lists.map((nodes) => nodes.filter((top) => {
      const empty = [];
      const visit = (node) => {
        if (isText(node)) {
          if (node.data.includes(cr)) node.data = node.data.replaceAll(cr, "\r");
          if (node.data.includes(guard)) {
            node.data = node.data.replaceAll(guard, "");
            if (node.data === "") empty.push(node);
          }
        } else if (isElement(node)) {
          for (const a of [...node.attributes]) {
            const m = a.value.includes(mark) && whole.exec(a.value);
            if (m) a.value = pictures[m[1]];
            else if (a.value.includes(cr)) a.value = a.value.replaceAll(cr, "\r");
          }
        }
      };
      visit(top);
      eachNode(top, visit);
      for (const n of empty) if (n !== top) n.remove();
      return !empty.includes(top);
    }));
    return { lists, removed };
  }

  // --- U4: inside an edited block ----------------------------------------------------------------

  // An entry of compare() stands for whole blocks. What Apply puts in their place keeps every part that
  // was not edited as it is in the message, white space, attributes and style sheets included: only what
  // differs is taken from the text, and only that is cleaned. A refined entry has pieces:
  //   {keep: nodes of the message}, {text: a text the writer changed},
  //   {edit: nodes of the text, block, path, wrap: the element they stand in},
  //   {shell: element of the message, source: its edited form, changed: attributes, gone: names,
  //    clean: element with what the sanitiser left of `changed`, inner: pieces, block, path}

  // The work on one text, in items looked at; past it a difference is taken as a whole.
  const REFINE_WORK = 3000000;
  const REFINE_PAIRS = 10000;
  const MAX_SHELLS = 500;
  // The elements a part of a table has to stand in to be read as one.
  const WRAP = {
    table: ["table"], thead: ["table", "tbody"], tbody: ["table", "tbody"], tfoot: ["table", "tbody"],
    tr: ["table", "tbody", "tr"], colgroup: ["table", "colgroup"],
  };

  const collapsed = (run) => (/[\r\n\f]/.test(run) ? " " : run);
  const textOfItem = (x) => x.nodes.map((n) => n.data).join("");

  // `now` with the start and the end that it shares with `was` as they are in `was`. left, right: the
  // white space there stands at the edge of a line and never shows.
  function mergeText(was, now, left, right) {
    const skip = (s, from, stop, step) => {
      let i = from;
      while (i !== stop && SPACES.includes(s[step > 0 ? i : i - 1])) i += step;
      return i;
    };
    let i = left ? skip(was, 0, was.length, 1) : 0, j = left ? skip(now, 0, now.length, 1) : 0;
    while (i < was.length && j < now.length) {
      const p = skip(was, i, was.length, 1), q = skip(now, j, now.length, 1);
      if (p > i && q > j) {
        const one = was.slice(i, p), two = now.slice(j, q);
        if (one !== two && (collapsed(one) !== collapsed(two) || was.charCodeAt(i - 1) >= 0x2e80)) break;
        i = p;
        j = q;
      } else if (was[i] === now[j]) {
        i += 1;
        j += 1;
      } else break;
    }
    let x = right ? skip(was, was.length, i, -1) : was.length, y = right ? skip(now, now.length, j, -1) : now.length;
    while (x > i && y > j) {
      const p = skip(was, x, i, -1), q = skip(now, y, j, -1);
      if (p < x && q < y) {
        const one = was.slice(p, x), two = now.slice(q, y);
        if (one !== two && (collapsed(one) !== collapsed(two) || was.charCodeAt(x) >= 0x2e80)) break;
        x = p;
        y = q;
      } else if (was[x - 1] === now[y - 1]) {
        x -= 1;
        y -= 1;
      } else break;
    }
    return was.slice(0, i) + now.slice(j, y) + was.slice(x);
  }

  // How much two items have in common, 0 to 1.
  function likeness(a, b, memory) {
    if (a.tokens.length === 1 && b.tokens.length === 1) {
      const s = a.tokens[0], t = b.tokens[0], most = Math.min(s.length, t.length, 2000);
      let n = 0;
      while (n < most && s[n] === t[n]) n += 1;
      let m = 0;
      while (m < most - n && s[s.length - 1 - m] === t[t.length - 1 - m]) m += 1;
      return (n + m) / Math.max(s.length, t.length);
    }
    const counts = (x) => {
      let found = memory.get(x);
      if (!found) {
        found = new Map();
        for (const t of x.tokens.slice(0, 200)) found.set(t, (found.get(t) || 0) + 1);
        memory.set(x, found);
      }
      return found;
    };
    const one = counts(a), two = counts(b);
    let shared = 0;
    for (const [t, n] of one) shared += Math.min(n, two.get(t) || 0);
    return shared / Math.max(Math.min(200, a.tokens.length), Math.min(200, b.tokens.length));
  }

  // The units of the message against the edited items, as rows {u, v, j, k, same, pair}: units [u, v)
  // became items [j, k). pair: one element or text and its edited form.
  function rowsOf(units, items, work) {
    const rows = [], tail = [];
    let u = 0, v = units.length, j = 0, k = items.length;
    const step = (unit) => unit.want.length;
    while (u < v && matches(units[u], items, j, k)) {
      rows.push({ u, v: u + 1, j, k: j + step(units[u]), same: true });
      j += step(units[u]);
      u += 1;
    }
    while (v > u && k - step(units[v - 1]) >= j && matches(units[v - 1], items, k - step(units[v - 1]), k)) {
      v -= 1;
      k -= step(units[v]);
      tail.unshift({ u: v, v: v + 1, j: k, k: k + step(units[v]), same: true });
    }

    // what is the same further in: equal ones are taken in their order
    const places = new Map();
    for (let n = j; n < k; n += 1) {
      if (!places.has(items[n].hash)) places.set(items[n].hash, { list: [], next: 0 });
      places.get(items[n].hash).list.push(n);
    }
    const found = [];
    for (let n = u; n < v; n += 1) {
      const place = step(units[n]) === 1 && places.get(units[n].want[0].hash);
      if (!place || place.next >= place.list.length || !equalItem(units[n].want[0], items[place.list[place.next]])) continue;
      found.push({ u: n, v: n + 1, j: place.list[place.next], k: place.list[place.next] + 1, same: true });
      place.next += 1;
    }
    const row = risingRow(found.map((x) => x.j));
    const memory = new Map();
    for (const next of [...found.filter((x, i) => row.has(i)), { u: v, v, j: k, k, end: true }]) {
      rows.push(...pairsOf(units, items, u, next.u, j, next.j, memory, work));
      if (!next.end) rows.push(next);
      u = next.v;
      j = next.k;
    }
    return [...rows, ...tail];
  }

  const single = (unit) => unit.items.length === 1 && unit.want.length === 1;
  function pairable(unit, item) {
    if (!single(unit)) return false;
    const a = unit.items[0].nodes[0], b = item.nodes[0];
    return isText(a) ? isText(b) : isElement(a) && isElement(b) && a.localName === b.localName && isHtml(a) && isHtml(b);
  }

  // The rows of a stretch in which nothing is the same: the pairs, in order, that have most in common.
  function pairsOf(units, items, u, v, j, k, memory, work) {
    if (u === v && j === k) return [];
    const n = v - u, m = k - j;
    const pairs = [];
    if (n * m > REFINE_PAIRS || work.pairs < n * m) {
      if (n === m) for (let i = 0; i < n; i += 1) if (pairable(units[u + i], items[j + i])) pairs.push([u + i, j + i]);
    } else if (n && m) {
      work.pairs -= n * m;
      const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
      const score = Array.from({ length: n }, () => new Float64Array(m));
      for (let a = n - 1; a >= 0; a -= 1) {
        for (let b = m - 1; b >= 0; b -= 1) {
          if (pairable(units[u + a], items[j + b])) score[a][b] = 1 + 10 * likeness(units[u + a].want[0], items[j + b], memory);
          best[a][b] = Math.max(best[a + 1][b], best[a][b + 1], score[a][b] ? score[a][b] + best[a + 1][b + 1] : 0);
        }
      }
      for (let a = 0, b = 0; a < n && b < m;) {
        if (score[a][b] && best[a][b] === score[a][b] + best[a + 1][b + 1]) {
          pairs.push([u + a, j + b]);
          a += 1;
          b += 1;
        } else if (best[a][b] === best[a + 1][b]) a += 1;
        else b += 1;
      }
    }
    const rows = [];
    for (const [a, b] of [...pairs, [v, k]]) {
      if (u < a || j < b) rows.push({ u, v: a, j, k: b });
      if (a < v) rows.push({ u: a, v: a + 1, j: b, k: b + 1, pair: true });
      u = a + 1;
      j = b + 1;
    }
    return rows;
  }

  // An element with nothing but the attributes that were changed, as the sanitiser leaves it; null when
  // it does not stay. found: what was removed.
  function cleanShell(source, changed, ctx) {
    const probe = source.cloneNode(false);
    for (const a of [...probe.attributes]) if (!changed.some((c) => c.name === a.name)) probe.removeAttributeNode(a);
    const [before, after] = WRAPPERS[probe.localName] || ["", ""];
    const html = before + writeNode(probe, false, 0, { layout: false, fold: null, value: shortPicture }) + after;
    const key = `${!!ctx.own} ${html}`;
    let found = ctx.shells.get(key);
    if (!found) {
      if (ctx.shells.size >= MAX_SHELLS || changed.some((a) => a.value.includes("\r"))) return null;
      const result = CS.sanitize.clean(html, { window: ctx.window, keepUrls: ctx.known, own: !!ctx.own });
      const element = parse(result.html, ctx.window.document).querySelector(probe.localName.replace(/[^a-z0-9-]/gi, "\\$&"));
      found = { element, removed: result.removed };
      ctx.shells.set(key, found);
    }
    if (!found.element) return null;
    const element = found.element.cloneNode(false);
    for (const a of changed) {
      const short = shortPicture(a.name, a.value);
      if (short !== null && element.getAttribute(a.name) === short) element.setAttribute(a.name, a.value);
    }
    return { element, probe, removed: found.removed };
  }

  // The pieces for an element and its edited form, or null when it is taken as a whole.
  function* refineElement(was, now, before, after, at, ctx) {
    if (RAW.has(was.localName) || was.localName === "template" || ctx.work.items <= 0) return null;
    const old = new Map(attributesOf(was).map((a) => [a.name, attributeValue(a.name, a.value)]));
    const changed = [];
    for (const a of attributesOf(now)) {
      if (old.get(a.name) !== attributeValue(a.name, a.value)) changed.push(a);
      old.delete(a.name);
    }
    const made = changed.length ? cleanShell(now, changed, ctx) : null;
    if (changed.length && !made) return null;
    const info = (el, inherited) => ({
      preserve: preserves(el, inherited), block: isBlock(el), structural: STRUCTURAL.has(el.localName), root: false, prev: null, next: null,
    });
    const path = at.path ? `${at.path} > ${was.localName}` : was.localName;
    const inner = yield* refineList([...was.childNodes], [...now.childNodes], info(was, before.preserve), info(now, after.preserve),
      { block: at.block, path, wrap: WRAP[was.localName] || [] }, ctx);
    return inner && {
      shell: was, source: now, changed, gone: [...old.keys()], clean: made?.element, probe: made?.probe, removed: made?.removed,
      inner, block: at.block, path: at.path,
    };
  }

  // The pieces for a list of siblings and its edited form, or null. before, after: how white space
  // counts in the one and in the other. at: {block, path, wrap}, without a path for the message itself.
  function* refineList(oldNodes, newNodes, before, after, at, ctx) {
    const orig = canon(oldNodes, before), items = canon(newNodes, after);
    for (const x of orig) ctx.work.items -= x.tokens.length;
    for (const x of items) ctx.work.items -= x.tokens.length;
    yield;
    const units = ctx.plain || before.structural ? orig.map((x) => ({ items: [x], want: [x] }))
      : yield* unitsOf(oldNodes, orig, items, before, ctx.window.document);
    if (units === null) return [{ keep: oldNodes, block: at.block }];
    if (typeof units === "string") return null;
    const oldPlace = new Map(oldNodes.map((n, i) => [n, i])), newPlace = new Map(newNodes.map((n, i) => [n, i]));
    const top = at.path === undefined;
    let block = at.block, counted = 0;
    const blockAt = (j) => {
      for (; top && counted < j; counted += 1) if (items[counted].nodes.some((n) => !isComment(n))) block += 1;
      return block;
    };
    const out = [];
    let done = 0, open = true; // open: white space may stay behind the last piece
    for (const row of rowsOf(units, items, ctx.work)) {
      const { u, v, j, k } = row;
      const here = { block: blockAt(j), path: at.path || "", wrap: at.wrap };
      const edited = j < k ? newNodes.slice(newPlace.get(items[j].nodes[0]), newPlace.get(items[k - 1].nodes.at(-1)) + 1) : [];
      const whole = row.same || row.pair || j === k;
      if (u < v) {
        const first = oldPlace.get(units[u].items[0].nodes[0]);
        if (first > done && open && (whole || endsLine(edited[0]))) out.push({ keep: oldNodes.slice(done, first) });
        done = oldPlace.get(units[v - 1].items.at(-1).nodes.at(-1)) + 1;
        if (row.same) {
          out.push({ keep: oldNodes.slice(first, done), block: here.block });
          open = true;
          continue;
        }
      }
      if (row.pair) {
        const [a] = units[u].items, b = items[j];
        if (isText(a.nodes[0])) {
          const now = textOfItem(b);
          out.push({ text: before.preserve || after.preserve ? now : mergeText(textOfItem(a), now, a.left && b.left, a.right && b.right) });
          open = true;
          continue;
        }
        const piece = yield* refineElement(a.nodes[0], b.nodes[0], before, after, here, ctx);
        if (piece) {
          out.push(piece);
          open = true;
          continue;
        }
      }
      if (j === k) continue;
      out.push({ edit: edited, ...here, fixed: !top });
      open = endsLine(edited.at(-1));
    }
    if (done < oldNodes.length && open) out.push({ keep: oldNodes.slice(done) });
    return out;
  }

  // The nodes of the pieces, in `doc`. cleaned: the clean nodes of each edited piece, without it the
  // text is taken as it is. note(node, piece) hears what each element came from.
  function assemble(pieces, doc, cleaned, note) {
    const out = [];
    for (const p of pieces) {
      if (p.keep) {
        for (const n of p.keep) {
          const copy = doc.importNode(n, true);
          if (note) note(copy, p);
          out.push(copy);
        }
      } else if (p.text !== undefined) {
        if (p.text !== "") out.push(doc.createTextNode(p.text));
      } else if (p.edit) {
        for (const n of cleaned ? cleaned.get(p) : p.edit.map((e) => doc.importNode(e, true))) {
          if (note) note(n, p);
          out.push(n);
        }
      } else {
        const el = doc.importNode(p.shell, false);
        for (const name of p.gone) el.removeAttribute(name);
        for (const { name } of p.changed) el.removeAttribute(name);
        for (const a of cleaned ? p.clean?.attributes || [] : p.changed) {
          if (!el.hasAttribute(a.name)) el.setAttributeNode(doc.importNode(a, true));
        }
        el.append(...assemble(p.inner, doc, cleaned, note));
        if (note) note(el, p);
        out.push(el);
      }
    }
    return out;
  }

  // The pieces of an entry, or null when its edited nodes are taken as a whole.
  function* refine(entry, ctx) {
    if (entry.kind === "insert" || entry.parts.length !== 1 || !entry.parts[0].edit) return null;
    const [{ edit, block }] = entry.parts;
    const nodes = CS.island.run(entry.first, entry.last);
    const info = rootInfo(nodes);
    const pieces = yield* refineList(nodes, edit, info, info, { block, path: undefined, wrap: [] }, ctx);
    if (!pieces) return null;
    // It must say what the text says. A message that HTML cannot write is compared as it is written.
    yield;
    const made = assemble(pieces, ctx.inert, null);
    const wanted = canon(edit, info);
    if (equalItems(canon(made, info), wanted)) return pieces;
    if (ctx.plain) return null;
    const back = yield* reread(made, ctx.window.document);
    return back && equalItems(canon(back.nodes, info), wanted) ? pieces : null;
  }

  // The elements in a list of nodes.
  const countOf = (nodes) => nodes.reduce((n, node) => n + (isElement(node) ? 1 + node.getElementsByTagName("*").length : 0), 0);
  const unchanged = (p) => p.shell && !p.changed.length && !p.gone.length;
  // The pieces without the kept ones at both ends, [from, to), and the nodes of `old` they stand for,
  // [low, high). A kept piece behind a node that was taken out belongs to the change.
  function trimKept(list, old) {
    const place = new Map(old.map((n, i) => [n, i]));
    let from = 0, to = list.length, low = 0, high = old.length;
    for (; from < to && list[from].keep && place.get(list[from].keep[0]) === low; from += 1) low += list[from].keep.length;
    for (; to > from && list[to - 1].keep && place.get(list[to - 1].keep.at(-1)) === high - 1; to -= 1) high -= list[to - 1].keep.length;
    return { from, to, low, high };
  }

  // The smallest runs of the message that hold all that an entry changes, in order, each as
  // {first, last, nodes}: only they are replaced. door: {solid(parent): whether a run of its children can be
  // replaced, survives(nodes): whether they come out of that as they are, limit: elements that one run
  // should not pass}. One run, as it is one undo step. But in a part of others nothing may change
  // that the writer did not change, and a run may be too large: then each place is a run of its own.
  function spotsOf(entry, pieces, cleaned, door, doc) {
    const nodes = entry.first ? CS.island.run(entry.first, entry.last) : [];
    // the clean nodes stand in the entry's own nodes already
    const copies = { get: (p) => clones(cleaned.get(p)) };
    const made = (list) => assemble(list, doc, copies);

    // Runs among the children `old` of `parent`; null when only the parent as a whole can be replaced.
    const runs = (parent, old, list, apart) => {
      const place = new Map(old.map((n, i) => [n, i]));
      const start = (p) => place.get(p.keep ? p.keep[0] : p.shell);
      const end = (p) => (p.keep ? place.get(p.keep.at(-1)) : place.get(p.shell)) + 1;
      const down = (p) => (unchanged(p) ? runs(p.shell, [...p.shell.childNodes], p.inner, apart) : null);
      const { from, to, low, high } = trimKept(list, old);
      const middle = list.slice(from, to);
      if (!middle.length && low >= high) return [];
      const run = (a, b, some) => {
        if (!door.solid(parent)) return null;
        if (a < b) return { first: old[a], last: old[b - 1], nodes: made(some) };
        if (!old.length) return null;
        // only something new: a neighbour goes with it
        const left = a > 0 && (b === old.length || door.survives([old[a - 1]]) || !door.survives([old[b]]));
        const beside = old[left ? a - 1 : b], copy = doc.importNode(beside, true);
        return { first: beside, last: beside, nodes: left ? [copy, ...made(some)] : [...made(some), copy] };
      };
      if (!apart) {
        const inner = middle.length === 1 && high - low === 1 && down(middle[0]);
        if (inner) return inner;
        const one = run(low, high, middle);
        return one && [one];
      }
      const out = [];
      let done = low, loose = [];
      const close = (at) => {
        const one = loose.length || at > done ? run(done, at, loose) : undefined;
        if (one) out.push(one);
        loose = [];
        return one !== null;
      };
      for (const p of middle) {
        const inner = p.keep ? [] : down(p);
        if (!inner) loose.push(p);
        else {
          if (!close(start(p))) return null;
          out.push(...inner);
          done = end(p);
        }
      }
      return close(high) ? out : null;
    };
    // Whether what stands between the changed places would survive one run over them all.
    const survives = (list, old) => {
      const { from, to } = trimKept(list, old), middle = list.slice(from, to);
      if (middle.length === 1 && unchanged(middle[0])) return survives(middle[0].inner, [...middle[0].shell.childNodes]);
      const all = (some) => some.every((p) => (p.keep ? door.survives(p.keep) : !p.shell || all(p.inner)));
      return all(middle);
    };

    const whole = [{ first: entry.first, last: entry.last, nodes: made(pieces) }];
    if (!nodes.length || !pieces.length) return whole;
    const together = runs(entry.first.parentNode, nodes, pieces, false) || whole;
    const size = together.reduce((n, s) => n + countOf(CS.island.run(s.first, s.last)) + countOf(s.nodes), 0);
    if (size <= door.limit && (entry.kind !== "fence" || survives(pieces, nodes))) return together;
    const apart = runs(entry.first.parentNode, nodes, pieces, true);
    return apart?.length ? apart : together;
  }

  // The edited stretches and the changed elements in the pieces, in their order.
  function stretchesOf(pieces, out = []) {
    for (const p of pieces) {
      if (p.edit) out.push(p);
      else if (p.shell) {
        if (p.changed.length) out.push({ shell: p, edit: [p.probe], block: p.block, path: p.path, fixed: true, shown: p.source });
        stretchesOf(p.inner, out);
      }
    }
    return out;
  }

  const MAX_LINT = 1000;
  // The output rules on the first elements of `tops` (they take long on very many), without the parts
  // the writer did not write: [{element, rule, severity, message}] with the elements of `tops` themselves.
  function check(tops, window) {
    const doc = window.document.implementation.createHTMLDocument("");
    const from = new Map();
    let count = 0, cut = false;
    for (const top of tops) {
      const stack = [[top, doc.body]];
      while (stack.length) {
        const [node, into] = stack.pop();
        if (node !== top && node.nextSibling) stack.push([node.nextSibling, into]);
        if (isElement(node) && node.matches(CS.out.fenced)) continue;
        if (isElement(node) && (count += 1) > MAX_LINT) {
          cut = true;
          break;
        }
        const made = doc.importNode(node, false);
        if (isElement(made)) {
          from.set(made, node);
          for (const a of [...made.attributes]) {
            const short = shortPicture(a.name, a.value);
            if (short) a.value = short;
          }
        }
        into.append(made);
        if (node.firstChild) stack.push([node.firstChild, made]);
      }
      if (cut) break;
    }
    const list = CS.out.lintTree(doc.documentElement).filter((f) => from.has(f.element))
      .map((f) => ({ ...f, element: from.get(f.element) }));
    const all = () => CS.out.lintHtml(toHtml(doc.body.childNodes), { window }).filter((f) => f.where === "message");
    return { list, cut, looked: new Set(from.values()), all };
  }

  // What the rules say about the result. tops: its nodes, blockOf: the number of the block each stands
  // for, where it is certain; origin: result element -> the piece it was made from; was: the nodes of the
  // message it replaces. added: the edit brought it in, it was not there before.
  function* lintOf(tops, window, blockOf, origin, was) {
    const now = check(tops, window);
    yield;
    let old = null;
    const before = (element) => {
      if (!old) {
        old = new Map();
        const then = check(was, window);
        for (const element of then.looked) old.set(element, new Set());
        for (const f of then.list) old.get(f.element).add(`${f.rule} ${f.message}`);
      }
      return old.get(element);
    };
    const isNew = ({ element, rule, message }) => {
      const own = origin.get(element);
      if (own?.shell) return !before(own.shell)?.has(`${rule} ${message}`);
      for (let n = element; n; n = n.parentNode) {
        const piece = origin.get(n);
        if (piece) return !piece.keep;
      }
      return true;
    };
    const lint = now.list.map((f) => {
      const names = [];
      let top = f.element;
      for (let n = f.element; n; n = tops.includes(n) ? null : n.parentNode) {
        names.unshift(n.localName);
        top = n;
      }
      const block = blockOf.get(top), text = RAW.has(f.element.localName) ? "" : shownText(f.element);
      const path = `${names.join(" > ")}${text ? ` “${text}”` : ""}`;
      return { rule: f.rule, severity: f.severity, where: block ? `block ${block}: ${path}` : path, message: f.message, added: isNew(f) };
    });
    lint.push(...now.all().map((f) => ({ ...f, added: false })));
    if (now.cut) lint.push({ rule: "not-checked", severity: "warn", where: "message", message: `only the first ${MAX_LINT} elements were checked`, added: false });
    return lint;
  }

  // The numbers of the blocks from `block` on that the nodes of one stretch stand for; none when the
  // sanitiser took some away.
  function numbered(made, edit, block, blockOf) {
    const shows = (n) => isElement(n) || (isText(n) && !onlySpace(n.data));
    if (made.filter(shows).length !== edit.filter(shows).length) return;
    let number = block;
    for (const n of made) if (shows(n)) blockOf.set(n, number++);
  }

  // ctx: window (needed); root and run (the message and the run the text came from), without them
  // the whole text is cleaned; known (addresses that may stay; default: those of root); limits.
  function* preparing(editedText, folds, ctx) {
    const { window, root, run } = ctx || {};
    const refused = (problems) => ({ nodes: null, removed: [], lint: [], problems, change: null });
    if (!window) return refused([refusal("the text could not be applied: no window was given")]);
    const limits = limitsOf(ctx.limits);
    const raw = yield* readSteps(editedText, folds, window.document, limits, true);
    if (raw.problems.length) return refused(raw.problems);

    // The list of the output check says it too: the text did not close them.
    const left = (raw.closed || []).map((c) => ({ ...c, rule: "closed-tag", severity: "warn", where: "", added: true, message: `<${c.tag}> is not closed` }));
    const allowed = new Set(ctx.known || (root ? known(root) : []));
    const inert = window.document.implementation.createHTMLDocument("");
    let entries = null;
    let stretches = [{ edit: raw.nodes, block: 1 }];
    if (root && (run || !root.firstChild)) {
      const found = yield* compare(root, run, raw.nodes, limits);
      if (!found) return { nodes: [], removed: [], lint: [], problems: [], change: null };
      if (found.refused) return refused([refusal(found.refused)]);
      const job = {
        window, inert, known: allowed, plain: found.plain, shells: new Map(), work: { items: REFINE_WORK, pairs: REFINE_PAIRS * 20 },
      };
      entries = [];
      for (const e of found.entries) {
        const own = e.kind !== "fence"; // the writer's own text cannot become a part of others
        const parts = (yield* refine(e, { ...job, own })) || e.parts;
        entries.push({ ...e, onlyNew: e.kind === "insert" || e.parts.some((p) => p.keep), parts });
      }
      stretches = entries.flatMap((e) => stretchesOf(e.parts).map((s) => ({ ...s, own: e.kind !== "fence", piece: s })));
    }
    yield;
    const texts = [String(editedText ?? ""), ...validFolds(folds).map((f) => f.value)];
    const edits = stretches.filter((s) => !s.shell);
    const clean = cleanAll(edits, texts, { window, known: allowed });
    if (!clean) return refused([refusal("the text uses every character for private use, so it cannot be cleaned")]);
    yield;
    const totals = new Map();
    for (const r of [...clean.removed, ...stretches.flatMap((s) => s.shell?.removed || [])]) {
      const key = `${r.kind} ${r.name}`;
      totals.set(key, { ...r, count: (totals.get(key)?.count || 0) + r.count });
    }
    const removed = totals.size ? listRemoved(stretches, [...totals.values()], { window, known: allowed }) : [];
    const blockOf = new Map(), origin = new Map();
    if (!entries) {
      numbered(clean.lists[0], raw.nodes, 1, blockOf);
      return { nodes: clean.lists[0], removed, lint: [...left, ...yield* lintOf(clean.lists[0], window, blockOf, origin, [])], problems: [], change: null };
    }
    const cleaned = new Map(edits.map((s, i) => [s.piece, clean.lists[i]]));
    yield;
    const change = [], tops = [], was = [];
    for (const { parts: pieces, onlyNew, ...entry } of entries) {
      const nodes = assemble(pieces, inert, cleaned, (node, piece) => origin.set(node, piece));
      const old = entry.first ? CS.island.run(entry.first, entry.last) : [];
      // something new of which nothing is left needs no step
      if (onlyNew && !pieces.some((p) => p.edit && cleaned.get(p).length)) continue;
      change.push({ ...entry, nodes, ...(ctx.door ? { spots: spotsOf(entry, pieces, cleaned, ctx.door, inert) } : {}) });
      for (const p of pieces) if (p.edit) numbered(cleaned.get(p), p.edit, p.block, blockOf);
      for (const n of nodes) {
        const piece = origin.get(n);
        if (piece && !piece.edit && piece.block) blockOf.set(n, piece.block);
        if (!(onlyNew && piece?.keep)) tops.push(n);
      }
      was.push(...old);
    }
    return {
      nodes: change.flatMap((e) => e.nodes), removed, lint: [...left, ...yield* lintOf(tops, window, blockOf, origin, was)],
      problems: [], change: change.length ? change : null,
    };
  }

  // --- What the window calls ---------------------------------------------------------------------

  // No call throws: failed says what comes back for an argument nobody expected.
  const guarded = (call, failed) => (...args) => {
    forget();
    try {
      return call(...args);
    } catch (error) {
      return failed(`${error && error.message}`);
    } finally {
      forget();
    }
  };
  const notRead = (message) => refusal(`the text could not be read: ${message}`);

  const notPrepared = (message) => ({
    nodes: null, removed: [], lint: [], problems: [refusal(`the text could not be applied: ${message}`)], change: null,
  });

  CS.source = {
    toText: guarded(toText, (m) => ({ text: null, folds: [], problems: [refusal(`the message could not be written: ${m}`)] })),
    fromText: guarded(fromText, (m) => ({ nodes: null, problems: [notRead(m)] })),
    same: guarded(same, () => false),
    parts: guarded(parts, () => []),
    ownRun: guarded(ownRun, () => null),
    startRun: guarded(startRun, () => null),
    change: guarded(change, (m) => [{ kind: "refused", message: `the change could not be found: ${m}`, nodes: [] }]),
    snapshot: guarded(snapshot, () => null),
    target: guarded(target, () => null),
    stale: guarded(stale, () => true),
    hold: guarded(hold, () => null),
    heldRun: guarded(heldRun, () => null),
    known: guarded(known, () => new Set()),
    prepare: guarded((...args) => toEnd(preparing(...args)), notPrepared),
    // The same as a generator that gives control back between its parts.
    * prepareSteps(...args) {
      forget();
      try {
        return yield* preparing(...args);
      } catch (error) {
        return notPrepared(`${error && error.message}`);
      } finally {
        forget();
      }
    },
    countOf,
    limits: () => ({ ...LIMITS }),
  };
})((globalThis.CS = globalThis.CS || {}));
