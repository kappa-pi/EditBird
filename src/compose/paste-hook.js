/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Paste and drop in the compose window. A clip with a style block or Office marks, one that names a
// place on this computer, and every clip while a mode other than "keep source" applies is converted
// by CS.paste.run and inserted with one insertHTML, so that one undo step takes it back. Everything
// else stays with the mail program, also what was copied in this very message. The clip stays in the
// memory of this script, until the next edit of the message, for "paste again". Nothing is waited
// for: the paste is in the message when its event has been handled. Only the bytes of an offered
// picture file cannot be had that fast; a placeholder keeps the place until they are read.
// Needs engine/{css-text,output-rules,sanitize,island}.js, engine/paste/*,
// compose/{selection,replace,commands,state}.js.
(function (CS) {
  "use strict";
  if (CS.pasteHook) return;

  const MODES = ["keep", "merge", "text"];
  const SETTING = { word: "pasteWord", excel: "pasteExcel", other: "pasteOther" };
  const SETTING_OF_ITS_OWN = new Set(["word", "excel"]);
  const FALLBACK = { word: "keep", excel: "keep", other: "merge" };
  // A picture file that is not read by then leaves its placeholder in the message.
  const READ_MS = 1000;

  let stored = {};
  let nextMode = null; // from paste.next, for the next paste outside quote and signature
  let ownCopy = ""; // the text of the last copy made in this message, without its spaces
  // The last paste: {clip, before, after, saved}. Gone with the next edit.
  let last = null;
  let waiting = null; // a paste left to the mail program, until its input event
  let inserting = false;
  let dragging = false; // a drag that started in this message

  const modeFor = (source) => {
    const kind = SETTING_OF_ITS_OWN.has(source) ? source : "other";
    return MODES.includes(stored[SETTING[kind]]) ? stored[SETTING[kind]] : FALLBACK[kind];
  };

  // The body without what the editor adds for itself and never writes out.
  const snapshot = () => document.body.innerHTML.replace(/ _moz[\w-]*="[^"]*"/g, "");

  const isPlain = () => CS.commands.isPlainText() ?? document.body.style.whiteSpace === "pre-wrap";

  // Read while the event is being handled: the data is gone after it.
  const readClip = (data) => ({
    html: data.getData("text/html"),
    plain: data.getData("text/plain"),
    rtf: data.getData("text/rtf"),
    files: [...(data.files || [])],
  });

  // ---- a copy made in this message ----
  // Its formatting is the message's own already. Spaces and line breaks differ between what the
  // selection gives and what the event of the paste holds.
  const squeezed = (text) => String(text ?? "").replace(/\s+/g, "");
  function onCopy() {
    const s = getSelection();
    if (s.isCollapsed) return; // nothing is copied
    const ranges = Array.from({ length: s.rangeCount }, (_, i) => CS.island.own(document, s.getRangeAt(i)));
    ownCopy = ranges.every((own) => own.ranges.length && !own.crossed) ? squeezed(s.toString()) : "";
  }

  // The mode this clip gets, or null when the mail program is to paste it.
  function takenAs(clip, chosen) {
    if (!clip.html && !clip.plain) return null; // a file or a picture alone
    const { source, hasStyle } = clip.html ? CS.paste.detect(clip.html) : { source: "other", hasStyle: false };
    const must = hasStyle || (!!clip.html && CS.paste.hasLocalAddress(clip.html, window));
    // Word and Excel say who they are; "office" can be a style that this add-on wrote
    if (!chosen && !must && !SETTING_OF_ITS_OWN.has(source) && ownCopy && squeezed(clip.plain) === ownCopy) return null;
    const mode = chosen ?? (clip.html ? modeFor(source) : "keep");
    return must || source !== "other" || mode !== "keep" ? mode : null;
  }

  // ---- the look of the text at the caret, for "merge" ----
  // Declared values only: what the message does not say, the pasted text gets from it anyway. shownPt is
  // the size it then has here; it is not written, the columns of a table grow with it. roomPx is the width
  // they can grow to.
  function lookAt(range) {
    const node = CS.state.typedIn(range);
    const found = {};
    const pointSizes = [7.5, 10, 12, 13.5, 18, 24, 36]; // <font size> 1 to 7
    for (let el = node.nodeType === 1 ? node : node.parentNode; el && el.nodeType === 1; el = el.parentNode) {
      const style = el.getAttribute("style") || "", font = el.nodeName === "FONT";
      const size = CS.cssText.getProp(style, "font-size");
      found.fontFamily ??= CS.cssText.getProp(style, "font-family") ?? (font ? el.getAttribute("face") : null) ?? undefined;
      found.sizePt ??= (size === null ? (font ? pointSizes[el.getAttribute("size") - 1] : undefined) : CS.cssText.toPt(size) ?? undefined);
      found.color ??= CS.cssText.getProp(style, "color") ?? (font ? el.getAttribute("color") : null) ?? undefined;
      if (el === document.body) break;
    }
    if (found.sizePt === undefined) found.shownPt = parseFloat(getComputedStyle(document.body).fontSize) * 0.75;
    found.roomPx = roomOf(range);
    return found;
  }

  // The width inside the cell, item or other box around the caret, in px. A table leaves the paragraph.
  function roomAt(element) {
    const box = element?.closest("td, th, li, blockquote, div, body") ?? document.body, style = getComputedStyle(box);
    return ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"]
      .reduce((rest, side) => rest - (parseFloat(style[side]) || 0), box.getBoundingClientRect().width);
  }

  function roomOf(range) {
    const node = CS.state.typedIn(range);
    return roomAt(node.nodeType === 1 ? node : node.parentNode);
  }

  // For "keep source" in a table cell or list item: the text colour that it hands on, and the one the
  // message sets for all its text. The pasted text must not take the first.
  function placeAt(range) {
    const node = CS.state.typedIn(range), start = node.nodeType === 1 ? node : node.parentNode;
    if (!start?.closest?.("td, th, li")) return undefined;
    const declared = (el) => CS.cssText.getProp(el.getAttribute("style") || "", "color")
      ?? (el.nodeName === "FONT" ? el.getAttribute("color") : null);
    let color = null;
    for (let el = start; el && el !== document.body && el.nodeType === 1; el = el.parentNode) color ??= declared(el);
    return color ? { color, base: declared(document.body) ?? document.body.getAttribute("text") } : undefined;
  }

  // Addresses that are in the message already may stay in it; the sanitiser never keeps file:.
  const addresses = () => [...document.body.querySelectorAll("img[src]")].map((img) => img.getAttribute("src"));

  // ---- converting and inserting ----
  // What the engine makes of the clip; when a step fails, its last resort.
  function convert(clip, mode, range) {
    try {
      return CS.paste.run({ html: clip.html, plain: clip.plain, rtf: clip.rtf, files: clip.pictures }, {
        window, mode, lists: "real", keepUrls: addresses(),
        target: mode === "merge" ? lookAt(range) : { roomPx: roomOf(range) },
        place: mode === "keep" ? placeAt(range) : undefined,
      });
    } catch (e) {
      console.error(e);
    }
    let result = { html: "", asText: false };
    try {
      result = CS.paste.fallback(clip, { window });
    } catch (e) {
      console.error(e);
    }
    return { ...result, failed: true, pictures: [], warnings: result.html ? [{ id: result.asText ? "text-only" : "fallback" }] : [] };
  }

  // Puts the result where the selection is, with one command, and answers {ok, steps, notice, error,
  // warnings}. The clip stays for "paste again".
  function insert(clip, result) {
    const before = snapshot(), saved = CS.sel.save();
    let warnings = result.warnings.map((w) => w.id), done = false;
    inserting = true;
    try {
      if (result.html) done = document.execCommand("insertHTML", false, result.html);
      // the text of the clip when the editor takes no HTML; never for a clip the engine left empty on purpose
      if (!done && clip.plain && (result.html || result.failed)) {
        done = document.execCommand("insertText", false, clip.plain);
        if (done) warnings = ["text-only"];
      }
    } finally {
      inserting = false;
    }
    last = done ? { clip, before, after: snapshot(), saved } : null;
    if (done) return { ok: true, steps: 1, notice: null, error: null, warnings };
    // a clip that holds nothing at all is no failure
    const failed = !!(result.html || result.failed);
    return { ok: !failed, steps: 0, notice: null, error: failed ? "not-pasted" : null, warnings: failed ? [] : warnings };
  }

  // Undoes the last paste. False, with the paste back in its place, when that is not what undo took back.
  function takeBack(kept) {
    inserting = true;
    try {
      document.execCommand("undo");
      if (snapshot() === kept.before) return true;
      document.execCommand("redo");
      return false;
    } finally {
      inserting = false;
    }
  }

  // Pastes at the range. The answer, or a promise of it while a picture file is being read.
  function paste(clip, mode, range, result = convert(clip, mode, range)) {
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(range);
    const there = new Set(document.body.querySelectorAll("img"));
    const answer = insert(clip, result);
    const missing = result.pictures.some((p) => p.status === "placeholder");
    if (!last || !missing || clip.pictures || !clip.files.length) return answer;
    const placed = [...document.body.querySelectorAll("img")].filter((img) => !there.has(img));
    const work = fetchPictures({ clip, mode, kept: last, placed, answer })
      .catch((e) => { console.error(e); return answer; });
    reading = Promise.all([reading, work]);
    return work;
  }

  // ---- picture files of the clip ----
  let reading = Promise.resolve(); // done when no picture file is being read
  let owed = []; // [placeholder, html]: pictures that came while the window was locked, as for sending
  let landing = Promise.resolve(); // done when these are in the message
  const dataUrlOf = (file) => new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, type: file.type, dataUrl: reader.result });
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });

  // Reads the files, then puts the pictures in the places that their placeholders keep: with the
  // whole paste made anew, so that it stays one undo step, or, when the message has changed since,
  // one by one. The caret stays where the writer has put it.
  async function fetchPictures({ clip, mode, kept, placed, answer }) {
    const read = await Promise.race([Promise.all(clip.files.map(dataUrlOf)),
      new Promise((resolve) => { setTimeout(resolve, READ_MS, null); })]);
    if (!read?.some(Boolean)) return answer;
    clip.pictures = read.filter(Boolean);
    const locked = !document.queryCommandEnabled("insertHTML");
    if (!locked && last === kept && snapshot() === kept.after) {
      const caret = CS.sel.save();
      if (!takeBack(kept)) return answer;
      CS.sel.restore(kept.saved);
      const again = insert(clip, convert(clip, mode, getSelection().getRangeAt(0)));
      CS.sel.restore(caret);
      return again;
    }
    const result = convert(clip, mode, document.createRange());
    const images = new DOMParser().parseFromString(result.html, "text/html").images;
    if (images.length !== placed.length) return answer;
    const caret = CS.sel.save();
    let steps = answer.steps, left = 0;
    result.pictures.forEach(({ status }, i) => {
      if (status === "placeholder") left += 1;
      if (status !== "file" || !placed[i].isConnected) return;
      if (locked) owed.push([placed[i], images[i].outerHTML]);
      else if (put(placed[i], images[i].outerHTML)) steps += 1;
      else left += 1;
    });
    if (locked) landing = land();
    CS.sel.restore(caret);
    return { ...answer, steps, warnings: answer.warnings.filter((id) => left || id !== "picture-missing") };
  }

  // Puts a picture in the place of its placeholder.
  function put(placeholder, html) {
    const range = document.createRange();
    range.selectNode(placeholder);
    CS.sel.set([[range.startContainer, range.startOffset, range.endContainer, range.endOffset]]);
    inserting = true;
    try {
      return document.execCommand("insertHTML", false, html);
    } finally {
      inserting = false;
    }
  }

  // The window is locked while a message is sent or saved: the pictures owed wait for its end.
  async function land() {
    while (!document.queryCommandEnabled("insertHTML")) await new Promise((resolve) => { setTimeout(resolve, 50); });
    const due = owed.filter(([img]) => img.isConnected);
    owed = [];
    if (!due.length) return;
    const caret = CS.sel.save();
    for (const [img, html] of due) put(img, html);
    CS.sel.restore(caret);
  }

  // For a message about to be sent: waits for the pictures and says how many the message still lacks,
  // because the editor takes nothing before the sending has ended.
  async function settled() {
    await reading;
    return owed.filter(([img]) => img.isConnected).length;
  }

  const tell = (result) => browser.runtime?.sendMessage({ cs: "report", result }).catch((e) => console.error(e));

  // Cleaning runs in one piece, and the mail program asks to stop a script that runs for 5 s. A paste
  // whose cleaning would take more than about 1.5 s is left to the mail program. The time follows the
  // number of elements, most of all of table cells; the characters are only a last bound. The
  // measurements are in docs/paste.md. What a data: address carries is not cleaned.
  const MOST = { elements: 14000, cells: 8000, chars: 5000000 };
  function tooLarge(clip, mode) {
    if (mode === "text" || !clip.html) return false;
    const html = clip.html.replace(/data:[^"'\s>)]*/g, "data:");
    if (html.length > MOST.chars) return true;
    const { elements, cells } = CS.paste.countElements(html);
    return elements > MOST.elements || cells > MOST.cells;
  }
  const LEFT_LARGE = { ok: true, steps: 0, notice: "paste-large", error: null };

  // A paste or drop that the add-on does itself: the answer goes to the panel.
  function take(event, clip, mode, range) {
    event.preventDefault();
    event.stopImmediatePropagation();
    let result;
    try {
      result = paste(clip, mode, range);
    } catch (e) {
      console.error(e);
      result = answer("not-pasted");
    }
    Promise.resolve(result).then(tell);
  }

  // The quoted and the signature parts are left to the mail program.
  const fenced = (range) => !!(CS.island.fenceOf(range.startContainer) || CS.island.fenceOf(range.endContainer));

  // A paste left to the mail program can be done again in another mode too.
  function leave(clip) {
    waiting = { clip, before: snapshot(), saved: CS.sel.save() };
  }

  function onPaste(event) {
    if (!event.clipboardData || isPlain()) return;
    const s = getSelection();
    if (!s.rangeCount) return;
    let range = s.getRangeAt(0).cloneRange();
    if (fenced(range)) return;
    const clip = readClip(event.clipboardData);
    const mode = takenAs(clip, nextMode);
    // not prevented: the mail program pastes it, and a chosen mode stays for the next paste
    if (mode && tooLarge(clip, mode)) {
      tell(LEFT_LARGE);
      return;
    }
    // used up by this paste, whether the add-on takes it or not
    nextMode = null;
    if (!mode) {
      if (clip.html || clip.plain) leave(clip);
      return;
    }
    // Selected table cells would be deleted by an insert: the first one gets the clip.
    const cell = s.rangeCount > 1 && range.startContainer.childNodes[range.startOffset];
    if (cell && /^(TD|TH)$/.test(cell.nodeName)) {
      range = document.createRange();
      range.selectNodeContents(cell);
    }
    take(event, clip, mode, range);
  }

  function onDrop(event) {
    const internal = dragging;
    dragging = false;
    if (internal || !event.dataTransfer || isPlain()) return;
    const point = document.caretPositionFromPoint(event.clientX, event.clientY);
    if (!point || !document.body.contains(point.offsetNode) || CS.island.fenceOf(point.offsetNode)) return;
    const clip = readClip(event.dataTransfer);
    const mode = takenAs(clip, nextMode);
    if (mode && tooLarge(clip, mode)) {
      tell(LEFT_LARGE);
      return;
    }
    nextMode = null;
    if (!mode) return;
    const range = document.createRange();
    range.setStart(point.offsetNode, point.offset);
    range.collapse(true);
    take(event, clip, mode, range);
  }

  function onInput(event) {
    if (inserting) return;
    const left = waiting;
    waiting = null;
    last = left && /^insertFrom(Paste|Drop)/.test(event.inputType) ? { ...left, after: snapshot() } : null;
  }

  // ---- commands ----
  const answer = (error) => ({ ok: !error, steps: 0, notice: null, error });

  // The last paste again in another mode: the paste is taken back and made anew, so that one undo
  // step still removes it. A mode that gives nothing changes nothing.
  function again(mode) {
    const kept = last;
    if (!kept || kept.after !== snapshot()) return answer("no-clip");
    if (tooLarge(kept.clip, mode)) return { ...answer(null), notice: "paste-large-again" };
    if (!takeBack(kept)) return answer("not-applied");
    CS.sel.restore(kept.saved);
    const s = getSelection(), range = s.rangeCount ? s.getRangeAt(0).cloneRange() : null;
    const result = range && convert(kept.clip, mode, range);
    if (result?.html || (result?.failed && kept.clip.plain)) return paste(kept.clip, mode, range, result);
    inserting = true;
    try {
      document.execCommand("redo");
    } finally {
      inserting = false;
    }
    last = kept;
    return range ? { ...answer(null), notice: "empty" } : answer("no-selection");
  }

  // "default" takes a chosen mode back.
  CS.commands.register("paste.next", {
    whole: true,
    run({ mode }) {
      if (mode !== "default" && !MODES.includes(mode)) return answer("bad-argument");
      nextMode = mode === "default" ? null : mode;
      return answer(null);
    },
  });
  CS.commands.register("paste.again", {
    whole: true,
    run: ({ mode }) => (MODES.includes(mode) ? again(mode) : answer("bad-argument")),
  });

  if (typeof document !== "undefined") {
    document.addEventListener("paste", onPaste, true);
    document.addEventListener("drop", onDrop, true);
    document.addEventListener("input", onInput, true);
    for (const type of ["copy", "cut"]) document.addEventListener(type, onCopy, true);
    document.addEventListener("dragstart", () => { dragging = true; }, true);
    for (const type of ["dragend", "mousedown"]) document.addEventListener(type, () => { dragging = false; }, true);

    // The defaults of the options page.
    if (typeof browser !== "undefined" && browser.storage) {
      const read = () => browser.storage.local.get("settings").then((found) => { stored = found.settings || {}; })
        .catch((e) => console.error(e));
      read();
      browser.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.settings) read();
      });
    }
  }

  // next(): the mode chosen for the next paste, or null. settled(): see above. landed(): done when no
  // picture is owed.
  CS.pasteHook = { next: () => nextMode, settled, landed: () => landing };
})((globalThis.CS = globalThis.CS || {}));
