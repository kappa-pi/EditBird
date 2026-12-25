/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The script of a displayed message. When the message holds a winmail.dat it shows what is in it,
// above the message as it came: a bar, cards and file lists in a closed shadow root, and the
// restored body beside them in the document, so that find, print and "select all" see it.
// Nothing is written into the stored message.

(function () {
  "use strict";
  if (window.csReading) return;
  window.csReading = true;

  const ask = (request) => browser.runtime.sendMessage({ cs: "reading", ...request });

  const STYLE = `
    :host { display: block; margin: 0 0 8px; font: menu; color: CanvasText; color-scheme: light dark; }
    .box { border: 1px solid GrayText; border-radius: 4px; background: Canvas; padding: 6px 10px; margin: 4px 0; }
    .bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .bar .title { font-weight: bold; margin-inline-end: auto; }
    button { font: inherit; padding: 1px 10px; }
    button[aria-pressed="true"] { font-weight: bold; }
    ul { list-style: none; margin: 4px 0; padding: 0; }
    li { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 2px 0; }
    li .name { overflow-wrap: anywhere; margin-inline-end: auto; }
    .quiet, .state { opacity: 0.8; }
    table { border-collapse: collapse; }
    th { text-align: start; vertical-align: top; padding: 1px 10px 1px 0; font-weight: normal; opacity: 0.8; }
    td { overflow-wrap: anywhere; }
    @media print {
      :host([data-cs-reading="bar"]), button, .state { display: none; }
    }
  `;
  // The restored body stands in a frame that says where it comes from: what looks like a button or a
  // file list in it is the sender's. It cannot paint outside its box, whatever it holds.
  const FRAME = "display: block; border: 2px solid #6b7a90; border-radius: 4px; margin: 0 0 8px; padding: 0;";
  const CAPTION = "display: block; padding: 3px 8px; font: menu; background: #6b7a90; color: #fff;";
  const BODY = "display: block; contain: paint; overflow-x: auto; color-scheme: light; background: #fff; color: #000; padding: 8px; margin: 0;";
  const PREFIX = "winmail-"; // of the ids in the restored body

  const element = (name, properties = {}, ...children) => {
    const node = document.createElement(name);
    Object.assign(node, properties);
    node.append(...children.filter((c) => c !== null && c !== ""));
    return node;
  };
  const host = () => {
    const node = element("div");
    const root = node.attachShadow({ mode: "closed" });
    root.append(element("style", { textContent: STYLE }));
    return [node, root];
  };

  let word = () => "";
  const fill = (key, ...values) => word(key).replace(/\$(\d)/g, (all, n) => String(values[n - 1] ?? ""));
  const size = (bytes) => {
    if (bytes < 1024) return fill("readingBytes", bytes);
    if (bytes < 1024 * 1024) return fill("readingKilobytes", (bytes / 1024).toFixed(0));
    return fill("readingMegabytes", (bytes / 1024 / 1024).toFixed(1));
  };
  const button = (key, onClick, properties = {}) => {
    const node = element("button", { type: "button", textContent: word(key), ...properties });
    // only a click of the reader counts
    node.addEventListener("click", (e) => { if (e.isTrusted) onClick(node); });
    return node;
  };

  // The restored body: parsed away from the page, then taken over node by node.
  function bodyOf(view) {
    const box = element("div");
    box.setAttribute("style", BODY);
    box.dir = "auto";
    if (!view.html) {
      const text = element("div", { textContent: view.text });
      text.setAttribute("style", "white-space: pre-wrap; overflow-wrap: anywhere;");
      box.append(text);
      return box;
    }
    const parsed = new DOMParser().parseFromString(view.html, "text/html");
    for (const node of parsed.querySelectorAll("[src], [background]")) {
      for (const name of ["src", "background"]) {
        const address = node.getAttribute(name);
        if (address === null) continue;
        // only pictures of the file itself are loaded
        const data = Object.hasOwn(view.pictures, address) ? view.pictures[address]
          : /^data:image\//i.test(address) ? address : null;
        if (data === null) node.removeAttribute(name);
        else node.setAttribute(name, data);
      }
    }
    for (const node of parsed.querySelectorAll("[srcset]")) node.removeAttribute("srcset");
    // no name of the restored body is one of the message's, the mail program's or this script's; its
    // style sheet is in the elements already
    for (const node of parsed.querySelectorAll("[id], [name], [class]")) {
      node.removeAttribute("class");
      for (const name of ["id", "name"]) if (node.hasAttribute(name)) node.setAttribute(name, PREFIX + node.getAttribute(name));
    }
    // a link says where it goes, whatever its text or a title of the sender says
    for (const link of parsed.querySelectorAll("a[href], area[href]")) {
      const address = link.getAttribute("href");
      for (const node of link.querySelectorAll("[title]")) node.removeAttribute("title");
      if (address.startsWith("#")) {
        link.setAttribute("href", `#${PREFIX}${address.slice(1)}`);
        link.removeAttribute("title");
      } else link.title = address;
    }
    box.append(...[...parsed.body.childNodes].map((node) => document.importNode(node, true)));
    // the body is on white also in a dark theme: a link without a colour of its own must be readable
    for (const link of box.querySelectorAll("a[href]")) if (!link.style.color) link.style.color = "#0a5dc2";
    return box;
  }

  function frameOf(body) {
    const frame = element("div");
    frame.setAttribute("style", FRAME);
    frame.dataset.csReading = "frame";
    const caption = element("div");
    caption.setAttribute("style", CAPTION);
    caption.dataset.csReading = "caption";
    // in a closed root: a style of the message does not reach the words
    caption.attachShadow({ mode: "closed" }).append(word("readingFrame"));
    body.dataset.csReading = "body";
    frame.append(caption, body);
    return frame;
  }

  function cardBox(card) {
    const rows = card.rows.map(([label, value]) => element("tr", {}, element("th", { textContent: label }), element("td", { textContent: value })));
    return element("div", { className: "box card" },
      element("div", {}, element("b", { textContent: `${card.title}: ` }), card.subject),
      element("table", {}, element("tbody", {}, ...rows)));
  }

  function filesBox(message, part, files) {
    const state = element("div", { className: "state" });
    state.setAttribute("role", "status");
    const said = (answer, text) => {
      if (answer?.cancelled) state.textContent = "";
      else state.textContent = answer?.ok ? text : word("readingSaveFailed");
    };
    // Replaces the state line with a question and its answers.
    const question = (text, answers) => {
      state.replaceChildren(element("span", { textContent: `${text} ` }), ...answers.map(([key, act]) =>
        button(key, () => { state.replaceChildren(); act?.(); })));
    };
    const save = async (index, confirmed) => {
      const answer = await ask({ do: "save", message, part, file: index, confirmed });
      said(answer, fill("readingSaved", answer?.name));
    };
    const saveAll = async (confirmed) => {
      const answer = await ask({ do: "saveAll", message, part, confirmed });
      if (answer?.saved && answer.failed?.length) {
        state.textContent = fill("readingSavedSome", answer.saved, answer.saved + answer.failed.length, answer.failed.join(", "));
      } else said(answer, fill("readingSavedAll", answer?.saved));
    };
    const items = files.map((file, index) => element("li", {},
      element("span", { className: "name", textContent: file.name, dir: "auto" }),
      element("span", { className: "quiet", textContent: [size(file.size), file.kind, file.truncated ? word("readingIncomplete") : ""].filter(Boolean).join(", ") }),
      button("readingSave", () => {
        if (file.risky) question(fill("readingRisky", file.name), [["readingConfirm", () => save(index, true)], ["readingCancel"]]);
        else save(index, false);
      }, { className: "save" }),
      !file.opens ? null : button("readingOpen", async () => {
        const answer = await ask({ do: "open", message, part, file: index });
        if (!answer?.ok) state.textContent = word("readingOpenFailed");
      }, { className: "open" })));
    const risky = files.filter((f) => f.risky).length;
    const all = files.length < 2 ? null : button("readingSaveAll", () => {
      if (risky) question(fill("readingRiskyAll", risky), [["readingConfirm", () => saveAll(true)], ["readingOthers", () => saveAll(false)], ["readingCancel"]]);
      else saveAll(false);
    }, { className: "all" });
    return element("div", { className: "box files" },
      element("div", { className: "bar" }, element("span", { className: "title", textContent: word("readingFiles") }), all),
      element("ul", {}, ...items), state);
  }

  // The message as it came: all of body but its header table and what is added here.
  const added = new Set();
  const own = () => [...document.body.children].filter((n) => !added.has(n) && !/(?:^|\s)moz-(?:main-)?header/.test(n.className));
  const hidden = new Map();
  function showOriginal(show) {
    if (show) {
      for (const [node, display] of hidden) node.style.display = display;
      hidden.clear();
      return;
    }
    for (const node of own()) {
      if (hidden.has(node)) continue;
      hidden.set(node, node.style.display);
      node.style.display = "none";
    }
  }

  async function render(found) {
    const [top, root] = host();
    top.dataset.csReading = "bar";
    const line = element("div", { className: "box bar" });
    root.append(line);
    const before = own()[0] ?? null;
    document.body.insertBefore(top, before);
    added.add(top);
    const bodies = [];

    const restore = async () => {
      line.replaceChildren(element("span", { textContent: word("readingRestoring") }));
      top.dataset.state = "restoring";
      let next = top.nextSibling;
      let failed = 0;
      for (const { part, name } of found.parts) {
        let view;
        try {
          view = await ask({ do: "restore", message: found.message, part });
        } catch (e) {
          console.error(e);
          view = { problem: "readingFailed" };
        }
        const [box, inner] = host();
        box.dataset.csReading = "part";
        added.add(box);
        document.body.insertBefore(box, next);
        if (view.problem) {
          failed += 1;
          box.dataset.problem = view.problem;
          inner.append(element("div", { className: "box", textContent: `${name}: ${word(view.problem)}` }));
          continue;
        }
        for (const note of view.notes) inner.append(element("div", { className: "box note", textContent: note }));
        if (view.card) inner.append(cardBox(view.card));
        if (view.files.length) inner.append(filesBox(found.message, part, view.files));
        if (view.html || view.text) {
          const body = frameOf(bodyOf(view));
          added.add(body);
          document.body.insertBefore(body, box.nextSibling);
          bodies.push(body);
          next = body.nextSibling;
        }
      }
      const title = element("span", { className: "title", textContent: word("readingTitle") });
      line.replaceChildren(title);
      if (bodies.length) {
        const views = [false, true].map((original) => button(original ? "readingViewOriginal" : "readingViewRestored", () => {
          showOriginal(original);
          for (const body of bodies) body.style.display = original ? "none" : "block";
          views.forEach((v, i) => v.setAttribute("aria-pressed", String((i === 1) === original)));
        }, { className: original ? "original" : "restored" }));
        views[0].setAttribute("aria-pressed", "true");
        views[1].setAttribute("aria-pressed", "false");
        line.append(...views);
        showOriginal(false);
      }
      // nothing came of it: the sentences of the parts say why, the message stays as it is
      top.dataset.state = "done";
      if (failed === found.parts.length) top.remove();
    };

    if (found.show === "ask") {
      top.dataset.state = "asked";
      line.append(element("span", { className: "title", textContent: word("readingAsk") }), button("readingShow", restore, { className: "show" }));
    } else {
      await restore();
    }
  }

  // Not waited for by the loading of the message.
  setTimeout(async () => {
    const found = await ask({ do: "look" });
    if (!found) return;
    word = (key) => found.texts[key] ?? "";
    await render(found);
  }, 0);
})();
