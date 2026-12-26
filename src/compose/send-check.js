/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Before a message is sent. CS.sendCheck.presend() answers {pictures, stop, passed, late, ms}:
//   pictures  what list() finds; stop: one of them is a warning; passed: the writer said "send
//             anyway" to this very message; late: pictures of a paste that came while the window was
//             locked for sending. They go into the message as soon as it takes them again.
// Nothing here changes the message, and nothing changes the one that is sent. list() finds
//   address   file:, blob:, mailbox:, imap: - only this computer has it (warning)
//   unloaded  a picture of the writer's that did not load (warning)
//   size      one that has no width or height (warning); size() writes them, on the writer's click, and
//             answers how many it wrote and how many it left. An empty width="" is none.
//   bare      one with no size at all (neither attribute nor style): a finding that stops no send, as
//             the mail program puts pictures in like that. compose/replace.js writes its size with the
//             next command that rewrites it, size() writes it too, and "Check for Outlook" offers it
//   remote    one from the web that did not load here (note)
// report(), show(n), remove(n), size() and pass() serve the window that names the pictures.
// Needs engine/island.js, compose/{replace,commands,picture,paste-hook}.js.
(function (CS) {
  "use strict";
  if (CS.sendCheck) return;

  const LOAD_MS = 3000;
  const LOCAL = /^\s*(file|blob|mailbox|imap):/i, REMOTE = /^\s*(https?:)?\/\//i, PERCENT = /%\s*$/;

  function rangeOf(first, last = first) {
    const range = document.createRange();
    range.setStartBefore(first);
    range.setEndAfter(last);
    return range;
  }
  const where = (img) => CS.island.of(document, rangeOf(img));

  // A picture that did not load has no size that is known: the box in its place says nothing. A width
  // in percent is meant to follow the window.
  const given = (img, side) => (img.getAttribute(side) ?? "").trim() !== "";
  function lacksSize(img) {
    if (given(img, "width") && given(img, "height")) return false;
    const width = CS.cssText.getProp(img.getAttribute("style") || "", "width");
    return !PERCENT.test(img.getAttribute("width") ?? "") && !PERCENT.test(width ?? "");
  }
  const sizeless = (img) => ["width", "height"].every((side) => !given(img, side)
    && !CS.cssText.getProp(img.getAttribute("style") || "", side));
  function kindOf(img) {
    const address = img.getAttribute("src") || "";
    if (LOCAL.test(address)) return "address";
    const loaded = img.naturalWidth > 0;
    if (loaded && !lacksSize(img)) return null;
    // what stands in a quote or a signature is not the writer's to change
    if (!where(img).ok) return null;
    if (loaded) return sizeless(img) ? "bare" : "size";
    return REMOTE.test(address) ? "remote" : "unloaded";
  }
  const found = () => [...document.body.querySelectorAll("img")].map((img) => ({ img, kind: kindOf(img) })).filter(({ kind }) => kind);
  const list = () => found().map(({ img, kind }, n) => {
    const address = img.getAttribute("src") || "";
    return { n, kind, address: /^\s*data:/i.test(address) ? "" : address.slice(0, 500), alt: img.getAttribute("alt") || "" };
  });

  function show(n) {
    const img = found()[n]?.img;
    if (!img) return false;
    img.scrollIntoView({ block: "center" });
    getSelection().removeAllRanges();
    getSelection().addRange(rangeOf(img));
    return true;
  }

  // One undo step; a picture of a quote or a signature stays.
  function remove(n) {
    const img = found()[n]?.img;
    if (!img) return { ok: false, error: "no-picture" };
    const place = where(img);
    if (!place.ok) return { ok: false, error: "fence" };
    const report = CS.door.replace(place.target, (view, map) => {
      const copy = map(img);
      if (!copy) return false;
      copy.remove();
      return undefined;
    });
    return { ok: report.ok, error: report.error ?? null };
  }

  // Writes the width and height the pictures are shown at: one undo step, or one for each picture
  // where a quote stands between them. {ok, error, wrote, left}: ok when none was left.
  function size() {
    const images = found().filter(({ kind }) => kind === "size" || kind === "bare").map(({ img }) => img);
    let wrote = 0;
    const answer = (error) => ({ ok: !error && wrote === images.length, error, wrote, left: images.length - wrote });
    if (!images.length) return answer(null);
    const write = (place, group) => {
      const sizes = group.map((img) => CS.pictureCommands[sizeless(img) ? "fittedSize" : "shownSize"](img));
      let done = 0;
      const report = CS.door.replace(place.target, (view, map) => {
        done = 0;
        group.forEach((img, i) => {
          const copy = map(img);
          if (!copy || !(sizes[i]?.width > 0 && sizes[i].height > 0)) return; // hidden
          for (const side of ["width", "height"]) if (!given(copy, side)) copy.setAttribute(side, String(sizes[i][side]));
          done += 1;
        });
        return done > 0 ? undefined : false;
      });
      if (report.ok) wrote += done;
      return report;
    };
    const all = CS.island.of(document, rangeOf(images[0], images[images.length - 1]));
    if (all.ok) return answer(write(all, images).error ?? null);
    let error = null;
    for (let n = images.length - 1; n >= 0; n -= 1) {
      // the ones before it stand where they stood
      const report = write(where(images[n]), [images[n]]);
      if (!report.ok) error ??= report.error ?? "not-applied";
    }
    return answer(error);
  }

  // ---- "send anyway": good for one send, of the message that the window named the pictures of ----
  const snapshot = () => document.body.innerHTML.replace(/ _moz[\w-]*="[^"]*"/g, "");
  let named = null, passing = null, late = 0;
  function pass() {
    passing = named;
    return true;
  }

  // For the window: what there is to say, once the pictures that came late are in the message.
  async function report() {
    await CS.pasteHook.landed();
    await loaded();
    named = snapshot();
    return { pictures: list(), late };
  }

  // A picture that has just come is still being read; one from the web can take any time.
  function loaded() {
    const open = [...document.body.querySelectorAll("img")].filter((img) => !img.complete && !REMOTE.test(img.getAttribute("src") || ""));
    const ended = open.map((img) => new Promise((resolve) => {
      for (const type of ["load", "error"]) img.addEventListener(type, resolve, { once: true });
    }));
    return Promise.race([Promise.all(ended), new Promise((resolve) => { setTimeout(resolve, open.length ? LOAD_MS : 0); })]);
  }

  async function presend() {
    const start = performance.now();
    if (CS.commands.isPlainText()) return { pictures: [], stop: false, passed: false, late: 0, ms: 0 };
    late = await CS.pasteHook.settled();
    await loaded();
    const pictures = list(), passed = passing !== null && passing === snapshot();
    passing = null;
    return { pictures, stop: pictures.some(({ kind }) => kind !== "remote" && kind !== "bare"), passed, late, ms: Math.round(performance.now() - start) };
  }

  CS.sendCheck = { presend, report, list, show, remove, size, pass };
})((globalThis.CS = globalThis.CS || {}));
