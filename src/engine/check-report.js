/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// CS.checkReport: the findings of CS.check as the report "Check for Outlook" shows them: what
// each one costs the recipient, a sentence for the writer, the place, and a fix where there is
// one. build() changes nothing. The rules are listed in docs/check-report.md.
// Needs engine/css-text.js, engine/output-rules.js and engine/check.js loaded first; a fix needs
// the engine it names.
(function (CS) {
  "use strict";

  // Gmail shows only the first part of a longer message.
  const GMAIL_CLIP = 102 * 1024;
  const WIDE_PX = 600;
  // The largest side of a picture and width of a column a caller may have measured, in px.
  const MAX_MEASURED = 100000;
  const SIGNATURE = ".moz-signature";
  const SIZE_IDS = new Set(["gmail-clip", "html-size"]);
  const LOST = new Set(["address-local", "address-mail", "ui-markup"]);
  // Ids of CS.check beside the rules of CS.out.
  const OWN_IDS = ["gmail-clip", "picture-data", "picture-wide", "font-unsafe", "table-width",
    "list-type"];
  // Rules of CS.out that CS.check does not report.
  const UNSAID = new Set(["data-cs", "mso-only"]);
  const TABLE_IDS = new Set(["table-attrs", "cell-width", "cell-bgcolor", "table-width"]);
  const LIST_IDS = new Set(["list-type", "list-start"]);

  const keyOf = (id) => `checkReport${id.replace(/(^|-)(\w)/g, (all, dash, c) => c.toUpperCase())}`;
  // The ids an item can have, each with a text of the key of its name.
  const ids = () => [...CS.out.rules().filter((id) => !UNSAID.has(id)), ...OWN_IDS];

  function weightOf(id, severity) {
    if (SIZE_IDS.has(id)) return "gmail";
    if (LOST.has(id)) return "lost";
    // A picture inside the HTML arrives as it is; it only makes the mail large.
    if (id === "picture-data") return "note";
    return severity === "info" ? "note" : "outlook";
  }

  function subsOf(finding) {
    const { id, value } = finding;
    if (SIZE_IDS.has(id)) return [Math.ceil(value / 1024), GMAIL_CLIP / 1024];
    if (id === "picture-data") return [Math.max(1, Math.round(value / 1024))];
    return value === undefined ? [] : [value];
  }

  // The element of a path: indexes of child nodes from root.
  function elementAt(root, path) {
    let node = root;
    for (const index of path) node = node?.childNodes[index];
    return node ?? null;
  }

  // A border with its colours as #rrggbb; what is no colour, or none that can be read, stays.
  const NO_COLOR = /^(?:[+-]?(?:\d|\.\d).*|#[0-9a-f]{6}|transparent|inherit)$/i;
  const borderColors = (value) => CS.cssText.splitValue(value)
    .map((token) => (NO_COLOR.test(token) ? token : CS.cssText.normalizeColor(token) ?? token)).join(" ");

  // ---- fixes -------------------------------------------------------------------
  // A fix is data: { call, path, args, needs }. call is a function of the engine, path the
  // element it works on, args what follows the element, needs what the caller has to measure; "quote": it
  // changes quoted text, and the caller has to ask the writer.

  // The path of the fix's element, cut from the path of the finding: it is that element or one
  // that holds it, so no sibling has to be counted again.
  const fix = (call, element, found, args = [], needs = null) => {
    let up = 0;
    for (let n = found.element; n !== element; n = n.parentNode) up += 1;
    return { call, path: found.path.slice(0, found.path.length - up), args, needs };
  };

  const declsOf = (element) => CS.cssText.parseDecls(element.getAttribute("style") || "");
  const styleFix = (found, changes) => (Object.keys(changes).length > 0
    ? fix("CS.cssText.setProps", found.element, found, [changes]) : null);

  // Every length of a value rewritten by `write`; null when one of them cannot be.
  function lengths(value, isLength, write) {
    const out = CS.cssText.splitValue(value).map((token) => {
      if (!isLength(token)) return token;
      const pt = CS.cssText.toPt(token);
      return pt === null ? null : write(pt);
    });
    return out.includes(null) ? null : out.join(" ");
  }

  const NUMERIC = /^[+-]?(\d|\.\d)/;
  const notPt = (token) => NUMERIC.test(token) && !/pt$/i.test(token) && !/^[+-]?0*\.?0+$/.test(token);

  // For each rule that a rewritten declaration can satisfy: the new value of a declaration, or
  // null when this one is not concerned or cannot be rewritten.
  const REWRITES = {
    "pt-sizes": (name, value) => (name === "font-size" && NUMERIC.test(value)
      ? lengths(value, notPt, CS.cssText.fmtPt) : null),
    "pt-spacing": (name, value) => (/^(margin|padding)(-top|-right|-bottom|-left)?$|^text-indent$/.test(name)
      ? lengths(value, notPt, CS.cssText.fmtPt) : null),
    "pt-borders": (name, value) => (/^border(-top|-right|-bottom|-left)?(-width)?$/.test(name)
      ? lengths(value, notPt, CS.cssText.fmtPt) : null),
    "px-sizes": (name, value) => (/^(width|height)$/.test(name) && !/(px|%)$/i.test(value)
      ? lengths(value, (t) => NUMERIC.test(t), (pt) => `${Math.round(pt / 0.75)}px`) : null),
    "color-hex": (name, value) => {
      if (/^border(-top|-right|-bottom|-left)?(-color)?$/.test(name)) return borderColors(value);
      return /^(color|background-color)$/.test(name) && !/^(#[0-9a-f]{6}|transparent|inherit)$/i.test(value)
        ? CS.cssText.normalizeColor(value) : null;
    },
    "font-stack": (name, value) => (name === "font-family" ? CS.out.fontStack(value) : null),
  };

  function rewriteFix(id, found) {
    const changes = {};
    for (const { name, value } of declsOf(found.element)) {
      const next = REWRITES[id](name, value);
      if (next !== null && next !== undefined && next !== value) changes[name] = next;
    }
    return styleFix(found, changes);
  }

  // The natural size is asked of the caller when the picture does not say both sides.
  function pictureFix(id, found) {
    const img = found.element;
    if (!CS.picture) return null;
    const settings = CS.picture.read(img);
    const oldStyle = img.getAttribute("style") || "";
    const sized = settings.widthPx > 0 && settings.heightPx > 0;
    let needs = null;
    if (id === "picture-wide") {
      if (sized) {
        settings.heightPx = Math.max(1, Math.round((settings.heightPx * WIDE_PX) / settings.widthPx));
      } else {
        needs = "size";
        settings.heightPx = null;
      }
      settings.widthPx = WIDE_PX;
    } else if (id === "img-size" && !sized) needs = "size";
    return fix("CS.picture.attributes", img, found, [settings, oldStyle], needs);
  }

  function listFix(id, found, root) {
    const list = found.element;
    if (!CS.list || (list.localName !== "ul" && list.localName !== "ol")) return null;
    const named = list.hasAttribute("type")
      || declsOf(list).some((d) => d.name === "list-style-type" || d.name === "list-style");
    if (id === "list-type" && !named) {
      return fix("CS.list.setType", list, found, [{ kind: list.localName === "ol" ? "number" : "bullet" }]);
    }
    let top = list;
    for (let n = list.parentElement; n && n !== root; n = n.parentElement) {
      if (n.localName === "ul" || n.localName === "ol") top = n;
    }
    return fix("CS.list.normalize", top, found);
  }

  // found: the element of a finding and its path. sizeOf: as for build().
  // isWritable: said by CS.check of a quote, so that its style sheets are read once for a report.
  function fixOf(id, found, root, sizeOf, isWritable) {
    const { element } = found;
    if (TABLE_IDS.has(id)) {
      // A table around root is not part of what is checked.
      const table = element.closest("table");
      return table && root.contains(table) && CS.table ? fix("CS.table.normalize", table, found, [], "columns") : null;
    }
    if (LIST_IDS.has(id)) return listFix(id, found, root);
    if (id === "img-size" || id === "img-wrap" || id === "picture-wide") {
      return element.localName === "img" ? pictureFix(id, found) : null;
    }
    // one finding and one fix for every quote of the message
    if (id === "quote-style") return isWritable ? fix("CS.out.writeQuoteStyles", root, found, [], "quote") : null;
    if (id === "picture-border") {
      const isDrawable = CS.picture && CS.picture.isEven(element) && CS.picture.isColorRead(element) && CS.picture.read(element).border;
      return isDrawable ? fix("CS.picture.drawnBorder", element, found, [], "drawn") : null;
    }
    if (id === "row-empty") return CS.table ? fix("CS.table.holdRows", element, found) : null;
    if (id === "table-side" || id === "table-held") return CS.table ? fix("CS.table.seat", element, found) : null;
    if (id === "cell-own-font") return CS.table ? fix("CS.table.plainFont", element.closest("table"), found, [sizeOf?.(element.closest("table")) ?? null]) : null;
    // Word takes an "important" line height before the property that is meant for it, unless that one is too.
    const isFirst = () => declsOf(element).findLast((d) => d.name === "line-height")?.important;
    const forWord = (style) => {
      const alt = CS.cssText.wordLineOf(style);
      return { "mso-line-height-alt": alt && isFirst() ? `${alt} !important` : alt };
    };
    if (id === "line-height-word") return styleFix(found, forWord(element.getAttribute("style") || ""));
    if (id === "line-height-percent") {
      const style = element.getAttribute("style") || "";
      const line = { "line-height": String(Number((parseFloat(CS.cssText.lineHeightOf(style)) / 100).toFixed(4))) };
      if (isFirst()) line["line-height"] += " !important";
      // "exactly" beside a line height without a unit makes single lines in Word
      if (/^exactly$/i.test(CS.cssText.getProp(style, "mso-line-height-rule") ?? "")) line["mso-line-height-rule"] = null;
      return styleFix(found, { ...line, ...forWord(CS.cssText.setProps(style, line)) });
    }
    if (id === "line-height-exact") return styleFix(found, { "mso-line-height-rule": "exactly" });
    return Object.hasOwn(REWRITES, id) ? rewriteFix(id, found) : null;
  }

  const isMeasured = (value, least) => typeof value === "number" && value >= least && value <= MAX_MEASURED;

  // A picture as a canvas writes it.
  const DRAWN = /^data:image\/(?:png|jpeg);base64,[a-z0-9+/]+={0,2}$/i;
  const MAX_DRAWN = 25 * 1024 * 1024;

  // What the caller measured, checked: { value }, value undefined for nothing measured, or null
  // when it is not what the fix needs.
  function measuredFor(needs, measured) {
    // "quote" is no measurement: the caller has asked the writer
    if (needs === null || needs === "quote") return { value: undefined };
    if (needs === "size") {
      const { width, height } = measured ?? {};
      return isMeasured(width, 1) && isMeasured(height, 1) ? { value: { width, height } } : null;
    }
    if (needs === "drawn") {
      const { dataUrl, width, height } = measured ?? {};
      const isSide = (n) => Number.isInteger(n) && n >= 1 && n <= 10000;
      return typeof dataUrl === "string" && DRAWN.test(dataUrl) && CS.picture.dataUrlBytes(dataUrl) <= MAX_DRAWN
        && isSide(width) && isSide(height) ? { value: { dataUrl, width, height } } : null;
    }
    if (measured === undefined || measured === null) return { value: undefined };
    if (!Array.isArray(measured)) return null;
    for (let i = 0; i < measured.length; i += 1) if (!isMeasured(measured[i], 0)) return null;
    return { value: [...measured] };
  }

  function run(element, { call, args, needs }, measured) {
    switch (call) {
      case "CS.table.normalize": {
        const done = CS.table.normalize(element, measured ? { measured } : undefined);
        return { ok: done.ok, reason: done.reason };
      }
      case "CS.list.normalize":
        CS.list.normalize(element);
        return { ok: true, reason: null };
      case "CS.list.setType": {
        const done = CS.list.setType(element, args[0]);
        return { ok: done.ok, reason: done.reason ?? null };
      }
      case "CS.out.writeQuoteStyles":
        return CS.out.writeQuoteStyles(element) ? { ok: true, reason: null } : { ok: false, reason: "refused" };
      case "CS.table.seat":
        CS.table.seat(element);
        return { ok: true, reason: null };
      case "CS.table.holdRows":
        return CS.table.holdRows(element);
      case "CS.table.plainFont":
        return CS.table.plainFont(element, args[0]);
      case "CS.cssText.setProps": {
        const style = CS.cssText.setProps(element.getAttribute("style") || "", args[0]);
        if (style) element.setAttribute("style", style);
        else element.removeAttribute("style");
        return { ok: true, reason: null };
      }
      case "CS.picture.drawnBorder":
        CS.picture.drawnBorder(element, measured);
        return { ok: true, reason: null };
      case "CS.picture.attributes": {
        let [settings] = args;
        if (needs === "size") {
          const width = settings.widthPx ?? measured.width;
          const height = settings.heightPx ?? Math.max(1, Math.round((width * measured.height) / measured.width));
          settings = { ...settings, widthPx: width, heightPx: height };
        }
        const { attrs, style } = CS.picture.attributes(settings, args[1]);
        for (const [name, value] of Object.entries(attrs)) {
          if (value === null) element.removeAttribute(name);
          else element.setAttribute(name, value);
        }
        if (style) element.setAttribute("style", style);
        else element.removeAttribute("style");
        return { ok: true, reason: null };
      }
      default:
        return { ok: false, reason: "refused" };
    }
  }

  const FIX_KEYS = {
    "not-offered": "checkReportFixStale",
    "needs-measure": "checkReportFixMeasure",
    refused: "checkReportFixRefused",
  };
  const answer = (ok, reason) => ({
    ok, reason: reason ?? null, key: ok ? null : FIX_KEYS[reason] ?? FIX_KEYS.refused,
  });
  const sameFix = (value) => JSON.stringify([value.call, value.path, value.args, value.needs]);

  // Runs a fix on `root`, a copy of what build() saw, unchanged since. The fix is not trusted: what
  // runs is the fix that build() offers for this content now, and one that it does not offer is
  // refused. measured: for needs "columns" the width of every column of the table in px (may be
  // left out), for "size" the natural { width, height } of the picture, for "drawn" the picture with its
  // border drawn in as { dataUrl, width, height }. Answers { ok, reason,
  // key }. opts: as for build(). Nothing here throws.
  function applyFix(root, given, measured, opts) {
    try {
      const wanted = sameFix(given);
      const offered = itemsOf(root, opts).find((item) => item.fix && sameFix(item.fix) === wanted)?.fix;
      if (!offered) return answer(false, "not-offered");
      const checked = measuredFor(offered.needs, measured);
      if (!checked) return answer(false, "needs-measure");
      const done = run(elementAt(root, offered.path), offered, checked.value);
      return answer(done.ok, done.ok ? null : done.reason ?? "refused");
    } catch {
      return answer(false, given ? "refused" : "not-offered");
    }
  }

  // Several fixes in one pass over `root`, for a message that has many: what runs is checked as
  // applyFix checks it, against one reading of the content. A fix on ground that a fix of this
  // pass has rewritten does not run and answers "later": the next pass sees it anew.
  // measureOf(needs, element) answers what applyFix takes as measured. opts: as for build(). One answer
  // for each fix.
  function applyFixes(root, given, measureOf, opts) {
    let wanted;
    try {
      const offered = new Map(itemsOf(root, opts).filter((item) => item.fix).map((item) => [sameFix(item.fix), item.fix]));
      // The elements are found before anything runs: a fix may move what stands after it.
      wanted = given.map((one) => {
        const fix = one ? offered.get(sameFix(one)) : undefined;
        return fix ? { fix, element: elementAt(root, fix.path) } : null;
      });
    } catch {
      return given.map(() => answer(false, "refused"));
    }
    const rewritten = new Set(); // elements whose content a fix has rebuilt
    const touched = new Set(); // changed elements and all that hold one
    const names = new Map(); // element -> the style properties set in this pass
    const isRewritten = (element) => {
      for (let n = element; n && n !== root; n = n.parentNode) if (rewritten.has(n)) return true;
      return false;
    };
    return wanted.map((one) => {
      if (!one) return answer(false, "not-offered");
      const { fix, element } = one;
      const styles = fix.call === "CS.cssText.setProps" ? Object.keys(fix.args[0]) : null;
      const set = names.get(element);
      if (!root.contains(element) || isRewritten(element)
        || (styles ? styles.some((name) => set?.has(name)) : touched.has(element))) return answer(false, "later");
      try {
        const checked = measuredFor(fix.needs, fix.needs ? measureOf?.(fix.needs, element) : undefined);
        if (!checked) return answer(false, "needs-measure");
        const done = run(element, fix, checked.value);
        if (!done.ok) return answer(false, done.reason ?? "refused");
      } catch {
        return answer(false, "refused");
      }
      if (styles) names.set(element, new Set([...(set ?? []), ...styles]));
      else rewritten.add(element);
      for (let n = element; n && n !== root && !touched.has(n); n = n.parentNode) touched.add(n);
      return answer(true);
    });
  }

  // ---- the report ---------------------------------------------------------------

  // The findings in the parts of the message that are fenced. Those of quotes and forwarded
  // messages are not the writer's: they are only counted. The signature is his own: its findings
  // are listed, but no fix is offered, because the signature is set in the account.
  function fencedFindings(root) {
    const out = { signature: [], others: 0 };
    const pathOf = CS.check.pathsFrom(root);
    for (const part of root.querySelectorAll(CS.out.fenced)) {
      if (part.parentElement.closest(CS.out.fenced)) continue;
      // The size is that of the whole message and is said once, above.
      // So is a style sheet of a quote, which is named there.
      const found = CS.check.run(part, { skipFenced: false, quotes: false }).filter((f) => !SIZE_IDS.has(f.id));
      if (part.matches(SIGNATURE)) {
        const place = pathOf(part);
        for (const f of found) out.signature.push({ ...f, path: [...place, ...f.path] });
      } else out.others += found.length;
    }
    return out;
  }

  // A fix is offered for a finding only when running it on a copy lowers the number of findings of
  // that id there. What the caller would measure is stood in for.
  const STAND_IN = {
    size: () => ({ width: 1000, height: 1000 }),
    drawn: () => ({ dataUrl: "data:image/png;base64,AA==", width: 100, height: 100 }),
    columns: (table) => new Array(CS.tableModel.read(table).colCount).fill(100),
  };
  // These change the element alone, so a copy of it without its content shows what they do.
  const ALONE = new Set(["CS.cssText.setProps", "CS.picture.attributes", "CS.picture.drawnBorder"]);
  const countsOf = (root) => CS.check.run(root, { skipFenced: false, quotes: false })
    .reduce((counts, { id }) => counts.set(id, (counts.get(id) ?? 0) + 1), new Map());

  // (id) => whether the fix is offered for a finding of that id. tried: the answers for elements
  // that look the same.
  function trialOf(root, found, tried) {
    const target = elementAt(root, found.path);
    const alone = ALONE.has(found.call);
    const shape = alone ? JSON.stringify([found.call, target.cloneNode(false).outerHTML, found.args]) : null;
    if (tried.has(shape)) return tried.get(shape);
    // a document of its own: nothing is loaded for a picture there
    const doc = root.ownerDocument.implementation.createHTMLDocument("");
    const copy = doc.importNode(target, !alone);
    doc.body.append(copy);
    const before = countsOf(doc.body);
    let ran = false;
    try {
      ran = run(copy, found, STAND_IN[found.needs]?.(copy)).ok;
    } catch {
      // it cannot be run
    }
    const after = ran ? countsOf(doc.body) : null;
    // What cannot be judged on the copy stays offered: applyFix() says when it cannot be run.
    const offers = (id) => (ran ? !before.has(id) || (after.get(id) ?? 0) < before.get(id) : found.needs !== null);
    if (shape !== null) tried.set(shape, offers);
    return offers;
  }

  const itemOf = (finding, fenced) => {
    const { id, severity, path } = finding;
    return {
      id, weight: weightOf(id, severity), severity, path, key: keyOf(id), subs: subsOf(finding), fenced, fix: null,
    };
  };

  // The findings in what the writer wrote, with their fixes.
  function itemsOf(root, opts) {
    // Several findings can share one fix: it is one object, so that it is applied once.
    const fixes = new Map(), trials = new Map(), tried = new Map();
    return CS.check.run(root, { skipFenced: true }).map((finding) => {
      const { id, path } = finding;
      const item = itemOf(finding, false);
      const found = SIZE_IDS.has(id)
        ? null : fixOf(id, { element: elementAt(root, path), path }, root, opts?.sizeOf, finding.isWritable);
      if (found) {
        const same = JSON.stringify(found);
        if (!fixes.has(same)) {
          fixes.set(same, found);
          // the style of a quote is offered only where it writes something, and then nothing is left to write
          trials.set(same, found.needs === "quote" ? () => true : trialOf(root, found, tried));
        }
        if (trials.get(same)(id)) item.fix = fixes.get(same);
        else item.noFix = "stays"; // there is a fix, and the finding would be there after it
      }
      return item;
    });
  }

  // root: the element whose content will be sent, normally the body of the message. opts: { sizeOf },
  // sizeOf(table) the size in pt of the text round a table as it is shown, null when that is not known.
  // Answers { items, counts }; the items of the signature stand last.
  function build(root, opts) {
    const { signature, others } = fencedFindings(root);
    const items = [...itemsOf(root, opts), ...signature.map((finding) => itemOf(finding, true))];
    const whole = root.localName === "body" || root.localName === "html"
      ? root.innerHTML : root.outerHTML;
    const counts = {
      items: items.length, outlook: 0, gmail: 0, lost: 0, note: 0, signature: signature.length, fenced: others,
      bytes: CS.out.messageBytes(whole), gmailClip: GMAIL_CLIP,
    };
    for (const { weight } of items) counts[weight] += 1;
    return { items, counts };
  }

  CS.checkReport = { build, applyFix, applyFixes, keyOf, ids };
})((globalThis.CS = globalThis.CS || {}));
