/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* Paste and drop: Word, Excel, web and mail clips in every mode, the places a paste can go, failures,
   "paste again" and the pictures of a clip. Every clip comes from a constructed ClipboardEvent or
   DragEvent with its own data: the system clipboard is never read or written. */
/* eslint-disable no-undef, no-unused-vars */
async function suite() {
  const t = checker(), eml = [];
  await installAddon();
  const CLIPS = PathUtils.join(PathUtils.parent(ENV.addonDir), "test", "clips");
  const read = (name) => IOUtils.readUTF8(PathUtils.join(CLIPS, name));

  const html = (win) => editorDoc(win).body.innerHTML;
  const clean = (s) => s.replace(/ _moz[\w-]*="[^"]*"/g, "");
  const undo = async (win) => { cmd(win, "cmd_undo"); await sleep(60); };
  const redo = async (win) => { cmd(win, "cmd_redo"); await sleep(60); };
  const run = (win, id, args) => csEval(win, "return await CS.commands.run(arg.id, arg.args)", { id, args });
  const badge = (win) => (win.document.querySelector("[id*='composeAction']") || {}).getAttribute?.("badge") || "";
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "")); }
  };
  function fixture(win, source) {
    editorDoc(win).body.innerHTML = source;
    clearUndo(win);
  }
  // The message once it differs from `from` and has come to rest.
  async function changed(win, from) {
    await waitFor(() => html(win) !== from, "a change", 8000, 50).catch(() => null);
    await sleep(200);
    return html(win);
  }
  // A constructed paste at the selection; true when the add-on took it.
  const fire = (win, clip) => csEval(win, `
    const event = new window.ClipboardEvent("paste", {bubbles: true, cancelable: true});
    const data = event.clipboardData;
    for (const [type, value] of [["text/html", arg.html], ["text/plain", arg.plain], ["text/rtf", arg.rtf]]) if (value) data.setData(type, value);
    for (const f of arg.files || []) data.items.add(new window.File([Uint8Array.from(window.atob(f.b64), (c) => c.charCodeAt(0))], f.name, {type: f.type}));
    const node = getSelection().anchorNode;
    (node.nodeType === 1 ? node : node.parentNode).dispatchEvent(event);
    return event.defaultPrevented;`, clip);
  // What the engine makes of the clip, put in by the editor alone: {body, html, warnings, pictures}.
  async function reference(win, clip, mode, target) {
    const out = await csEval(win, `
      const r = CS.paste.run(arg.clip, {window, mode: arg.mode, lists: "real", keepUrls: [], target: arg.target});
      document.execCommand("insertHTML", false, r.html);
      return {html: r.html, warnings: r.warnings.map((w) => w.id), pictures: r.pictures.map((p) => p.status)};`,
    { clip: { html: clip.html, plain: clip.plain, rtf: clip.rtf, files: [] }, mode, target });
    await sleep(120);
    return { body: clean(html(win)), ...out };
  }
  const textOf = (win, source) => new (editorDoc(win).defaultView.DOMParser)().parseFromString(source, "text/html").body.textContent;

  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGM4oKAARww4OQDxpwwBoePZqAAAAABJRU5ErkJggg==";
  const WEB = "<html><body><!--StartFragment--><h2 style=\"color: rgb(20, 60, 120); font-family: Verdana, sans-serif;\">Web heading</h2>"
    + "<p style=\"font-family: Arial; font-size: 15px;\">Read the <a href=\"https://example.org/a\">linked page</a> and <b>note</b> the end.</p>"
    + "<ul><li>first point</li><li>last point</li></ul><!--EndFragment--></body></html>";
  const clips = {
    word: { html: await read("word.cfhtml"), plain: await read("word.txt"), rtf: await read("word.rtf") },
    excel: { html: await read("excel.cfhtml"), plain: await read("excel.txt"), rtf: await read("excel.rtf") },
    web: { html: WEB, plain: "Web heading\nRead the linked page and note the end.\nfirst point\nlast point" },
  };
  for (const name of ["received-word", "received-excel", "received-ppttext"]) {
    clips[name] = { html: await read(name + ".html"), plain: "plain text of " + name };
  }

  const SOURCE = "<p style=\"font-family: Georgia, serif; font-size: 13pt; color: #1f497d\">alpha beta</p>";
  const TARGET = { fontFamily: "Georgia, serif", sizePt: 13, color: "#1f497d" };
  const caret = (win) => caretAt(editorDoc(win), "beta", 0);

  // ---- every clip in every mode ----
  for (const [name, clip] of Object.entries(clips)) {
    for (const mode of ["keep", "merge", "text"]) {
      const at = `${name} ${mode}`;
      await step(at, async () => {
        const win = await freshWin();
        fixture(win, SOURCE);
        caret(win);
        const want = await reference(win, clip, mode, mode === "merge" ? TARGET : undefined);
        fixture(win, SOURCE);
        caret(win);
        await run(win, "paste.next", { mode });
        const prevented = await fire(win, clip);
        const source = await csEval(win, "return CS.paste.detect(arg).source", clip.html);
        if (name === "web" && mode === "keep") {
          await sleep(200);
          t.ok(at + ": left to the mail program", !prevented && html(win) === SOURCE, { prevented, h: html(win) });
          return;
        }
        const h1 = await changed(win, SOURCE);
        t.note(`${at}: source ${source}, warnings [${want.warnings}], pictures [${want.pictures}], ${h1.length} chars`);
        t.ok(at + ": taken, and what the engine gives for the mode", prevented && clean(h1) === want.body, sdiff(want.body, clean(h1)));
        const n = countUndo(win).n;
        t.ok(at + ": one undo step", n === 1, n);
        await undo(win);
        const back = html(win);
        await redo(win);
        t.ok(at + ": undo takes it away, redo brings it back", back === SOURCE && html(win) === h1, { back: sdiff(SOURCE, back), redo: sdiff(h1, html(win)) });
        typeText(win, "Qz");
        await sleep(150);
        const text = editorDoc(win).body.textContent, z = text.indexOf("Qz");
        const last = textOf(win, want.html).trim().split(/\s+/).pop();
        t.ok(at + ": the caret stands behind what was pasted", z > text.indexOf("alpha") && z < text.indexOf("beta", z)
          && text.slice(0, z).trimEnd().endsWith(last), { last, around: text.slice(Math.max(0, z - 30), z + 20) });
        await undo(win);
        await undo(win);
        await redo(win);
        eml.push(await sendLaterTo(win, `paste-${name}-${mode}`));
      });
    }
  }

  // ---- what the add-on leaves alone ----
  await step("left alone", async () => {
    const win = await freshWin();
    fixture(win, SOURCE);
    caret(win);
    let prevented = await fire(win, { plain: "just text" });
    await sleep(200);
    t.ok("a clip of plain text only is left alone", !prevented && html(win) === SOURCE, html(win));
    await run(win, "paste.next", { mode: "text" });
    prevented = await fire(win, { html: "<p>one <b>two</b></p>", plain: "one two" });
    const h1 = await changed(win, SOURCE);
    t.ok("paste.next: the chosen mode for the next paste", prevented && !/<b>/.test(h1) && h1.includes("one two"), h1);
    fixture(win, SOURCE);
    caret(win);
    prevented = await fire(win, { html: "<p>one <b>two</b></p>", plain: "one two" });
    const h2 = await changed(win, SOURCE);
    t.ok("paste.next: only once, then the mode of the source (merge for a web page)", prevented && /<b>two<\/b>/.test(h2), h2);
    const set = (value) => csEval(win, "await browser.storage.local.set({settings: {pasteOther: arg}}); return true;", value);
    await set("keep");
    await sleep(400);
    fixture(win, SOURCE);
    caret(win);
    prevented = await fire(win, { html: "<p style=\"color: red\">one</p>", plain: "one" });
    await sleep(200);
    t.ok("option keep for web pages: a clip without a style block or Office marks stays with the mail program",
      !prevented && html(win) === SOURCE, html(win));
    prevented = await fire(win, { html: "<style>p {color: #ff0000}</style><p>styled</p>", plain: "styled" });
    const h3 = await changed(win, SOURCE);
    t.ok("a clip with a style block is taken in every mode", prevented && /#ff0000/.test(h3) && !/<style/i.test(h3), h3);
    await set("text");
    await sleep(400);
    fixture(win, SOURCE);
    caret(win);
    await fire(win, { html: "<p>one <b>two</b></p>", plain: "one two" });
    const h4 = await changed(win, SOURCE);
    t.ok("option text only for web pages", !/<b>/.test(h4) && h4.includes("one two"), h4);
    await csEval(win, "await browser.storage.local.clear(); return true;");
    const quoted = "<p>mine</p><blockquote type=\"cite\"><p>beta</p></blockquote>";
    fixture(win, quoted);
    caretAt(editorDoc(win), "beta", 2);
    prevented = await fire(win, clips.word);
    await sleep(300);
    t.ok("in a quote a paste stays with the mail program", !prevented && html(win) === quoted, html(win));
  });

  // ---- places ----
  await step("over a selection", async () => {
    const win = await freshWin();
    fixture(win, SOURCE);
    selText(editorDoc(win), "beta", "beta");
    await fire(win, clips.web);
    const h1 = await changed(win, SOURCE), n = countUndo(win).n;
    t.ok("over a selection: it is replaced, one step", h1.includes("Web heading") && !/beta/.test(h1) && n === 1, { h1, n });
    await undo(win);
    t.ok("over a selection: undo gives back the text and the selection", html(win) === SOURCE
      && editorDoc(win).defaultView.getSelection().toString() === "beta", html(win));
  });

  await step("table and list", async () => {
    const win = await freshWin();
    const table = "<table><tbody><tr><td>cell one</td><td>two</td></tr><tr><td>three</td><td>four</td></tr></tbody></table><p>end</p>";
    fixture(win, table);
    caretAt(editorDoc(win), "one", 0);
    await fire(win, clips.web);
    let h1 = await changed(win, table);
    const body = editorDoc(win).body, outer = body.querySelector("table");
    const cells = [...outer.rows].map((r) => r.cells.length);
    t.ok("in a table cell: the content lands in the cell", String(cells) === "2,2" && outer.rows[0].cells[0].textContent.includes("Web heading")
      && outer.rows[0].cells[1].textContent === "two" && countUndo(win).n === 1, h1);
    await undo(win);
    t.ok("in a table cell: undo", html(win) === table, sdiff(table, html(win)));
    const list = "<ul><li>item one</li><li>item two</li></ul><p>end</p>";
    fixture(win, list);
    caretAt(editorDoc(win), "one", 0);
    await fire(win, clips.web);
    h1 = await changed(win, list);
    const words = editorDoc(win).body.textContent;
    t.ok("in a list item: the content lands there, one step", words.indexOf("item") < words.indexOf("Web heading")
      && words.indexOf("last point") < words.search(/item\stwo/) && countUndo(win).n === 1
      && !editorDoc(win).body.querySelector("ul > :not(li, ul, ol), ol > :not(li, ul, ol)"), h1);
    await undo(win);
    t.ok("in a list item: undo", html(win) === list, sdiff(list, html(win)));
  });

  await step("in a reply", async () => {
    const win = await freshWin({ reply: true }), d = editorDoc(win);
    ownText(d, "<p>mine here</p>", "top");
    clearUndo(win);
    const guard = () => Object.values(quoteGuard(d)).map((el) => el && el.outerHTML);
    const before = guard(), h0 = html(win);
    caretAt(d, "here", 4);
    await fire(win, clips.word);
    const h1 = await changed(win, h0), after = guard(), n = countUndo(win).n;
    const own = d.body.textContent;
    t.ok("in a reply: above the quote, quote and signature byte-equal", before.filter(Boolean).length >= 2
      && JSON.stringify(before) === JSON.stringify(after) && h1.length > h0.length && n === 1
      && own.indexOf("mine here") < own.indexOf(before[0] ? d.querySelector(".moz-cite-prefix").textContent : ""), { n, before: before.length });
    eml.push(await sendLaterTo(win, "paste-reply"));
  });

  await step("drop", async () => {
    const win = await freshWin(), d = editorDoc(win);
    const two = "<p>first line</p><p>second line</p>";
    const drop = (clip, inside) => csEval(win, `
      const text = [...document.querySelectorAll("p")][1].firstChild;
      const range = document.createRange();
      range.setStart(text, 7); range.setEnd(text, 8);
      const box = range.getBoundingClientRect();
      const data = new window.DataTransfer();
      for (const [type, value] of [["text/html", arg.clip.html], ["text/plain", arg.clip.plain]]) if (value) data.setData(type, value);
      if (arg.inside) document.body.dispatchEvent(new window.DragEvent("dragstart", {bubbles: true}));
      const event = new window.DragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: data,
        clientX: box.left + 0.5, clientY: box.top + box.height / 2});
      document.body.dispatchEvent(event);
      return event.defaultPrevented;`, { clip, inside: !!inside });
    const clip = { html: "<style>b {color: #ff0000}</style><b>DROPPED</b>", plain: "DROPPED" };
    fixture(win, two);
    caretAt(d, "first", 2);
    let prevented = await drop(clip);
    const h1 = await changed(win, two), n = countUndo(win).n;
    t.ok("drop: at the point, not at the caret, one step", prevented && /<p>first line<\/p>/.test(h1) && /second\sDROPPED\s?line/.test(d.body.textContent)
      && n === 1, { h1, n });
    await undo(win);
    t.ok("drop: undo", html(win) === two, html(win));
    prevented = await drop(clip, true);
    await sleep(200);
    t.ok("a drag inside the message stays with the mail program", !prevented && html(win) === two, html(win));
    await csEval(win, "document.body.dispatchEvent(new window.DragEvent('dragend', {bubbles: true})); return true;");
    prevented = await drop({ html: "<p>plain web</p>", plain: "plain web" });
    await changed(win, two);
    t.ok("a drop of a web page is merged", prevented && d.body.textContent.includes("plain web"), html(win));
  });

  // ---- limits and failures ----
  await step("limits", async () => {
    const win = await freshWin();
    const deep = "<style>p {color: #000}</style>" + "<span>".repeat(260) + "deep text" + "</span>".repeat(260);
    const cases = [
      ["too deeply nested: the text arrives", { html: deep, plain: "deep text" }, "deep text", "too-deep"],
      ["a cut clip: what arrived is there", { html: "<style>p {color: #ff0000}</style><p>cut here<p cla", plain: "cut here" }, "cut here", "clip-cut"],
    ];
    for (const [what, clip, words, warning] of cases) {
      fixture(win, SOURCE);
      caret(win);
      const warnings = await csEval(win, "return CS.paste.run({html: arg.html, plain: arg.plain}, {window, mode: 'keep'}).warnings.map((w) => w.id)", clip);
      await fire(win, clip);
      const h1 = await changed(win, SOURCE);
      await waitFor(() => badge(win) === "!", "the badge", 6000, 100).catch(() => null);
      t.ok(what + ", with a notice", warnings.includes(warning) && editorDoc(win).body.textContent.includes(words) && badge(win) === "!"
        && countUndo(win).n === 1, { warnings, badge: badge(win), h1: h1.slice(0, 300) });
    }
    fixture(win, SOURCE);
    caret(win);
    const big = "<table>" + "<tr><td>x</td><td>y</td></tr>".repeat(1100) + "</table>";
    await fire(win, { html: "<style>td {color: #000000}</style>" + big, plain: "x\ty" });
    const h1 = await changed(win, SOURCE);
    t.ok("2,200 cells: inserted in one step", editorDoc(win).body.querySelectorAll("td").length === 2200 && countUndo(win).n === 1, h1.length);
    fixture(win, SOURCE);
    caret(win);
    await csEval(win, "window.__run = CS.paste.run; CS.paste.run = () => { throw new Error('broken on purpose'); }; return true;");
    const prevented = await fire(win, { html: "<style>p {color: red}</style><p onclick=\"x()\">still <b>here</b></p><script>x()</script>", plain: "still here" });
    const h2 = await changed(win, SOURCE);
    await csEval(win, "CS.paste.run = window.__run; return true;");
    t.ok("the engine fails: the cleaned fragment arrives", prevented && /still <b>here<\/b>/.test(h2) && !/script|onclick|<style/.test(h2)
      && countUndo(win).n === 1, h2);
  });

  // ---- paste again ----
  await step("paste again", async () => {
    const win = await freshWin();
    fixture(win, SOURCE);
    caret(win);
    const asText = await reference(win, clips.word, "text");
    const asMerge = await (async () => { fixture(win, SOURCE); caret(win); return reference(win, clips.word, "merge", TARGET); })();
    // Counting the undo steps undoes and redoes, which is an edit: the clip is gone after it.
    const again = async (modes) => {
      fixture(win, SOURCE);
      caret(win);
      await fire(win, clips.word);
      await changed(win, SOURCE);
      let answer = null, h1 = null;
      for (const mode of modes) {
        const before = html(win);
        answer = await run(win, "paste.again", { mode });
        h1 = await changed(win, before);
      }
      return { answer, h1, n: countUndo(win).n };
    };
    for (const [modes, want] of [[["merge"], asMerge], [["text"], asText], [["text", "merge"], asMerge]]) {
      const { answer, h1, n } = await again(modes);
      const what = "paste.again " + modes.join(", then ");
      t.ok(`${what}: the clip in the new mode, undo steps ${n}`, answer.ok && clean(h1) === want.body && n === 1,
        { answer, n, diff: sdiff(want.body, clean(h1)) });
      await undo(win);
      t.ok(what + ": one undo still removes the whole paste", html(win) === SOURCE, sdiff(SOURCE, html(win)));
    }
    fixture(win, SOURCE);
    caret(win);
    await fire(win, clips.web);
    await changed(win, SOURCE);
    typeText(win, "x");
    await sleep(150);
    const edited = html(win), answer = await run(win, "paste.again", { mode: "text" });
    await sleep(200);
    t.ok("paste.again after an edit: refused, nothing changes", !answer.ok && answer.error === "no-clip" && html(win) === edited, answer);
  });

  // ---- pictures of a clip ----
  await step("pictures", async () => {
    const win = await freshWin();
    const paste = async (clip) => {
      fixture(win, SOURCE);
      caret(win);
      await fire(win, clip);
      await changed(win, SOURCE);
      return [...editorDoc(win).body.querySelectorAll("img")].map((i) => ({ src: i.getAttribute("src"), w: i.getAttribute("width"), h: i.getAttribute("height") }));
    };
    const STYLE = "<style>p {margin: 0}</style>";
    const data = `data:image/png;filename=a.png;base64,${PNG}`;
    let got = await paste({ html: `${STYLE}<p><img src="${data}" width="40" height="30"></p>`, plain: "" });
    t.ok("picture: a data address with a file name is kept, width and height as the clip gives them",
      got.length === 1 && got[0].src === data && got[0].w === "40" && got[0].h === "30", got);
    const local = "file:///tmp/clip/image001.png";
    got = await paste({ html: `${STYLE}<p><img src="${local}" width="4" height="3"></p>`, plain: "", files: [{ name: "image001.png", type: "image/png", b64: PNG }] });
    t.ok("picture: a local file, taken from the file the event offers", got.length === 1 && got[0].src === `data:image/png;base64,${PNG}`
      && !/file:/i.test(html(win)) && got[0].w === "4", got);
    got = await paste({ html: `<p><img src="${local}" width="4" height="3"></p>`, plain: "" });
    await waitFor(() => badge(win) === "!", "the badge", 6000, 100).catch(() => null);
    t.ok("picture: a local file that nothing offers: a placeholder and a notice, no file: address", got.length === 1
      && got[0].src.startsWith("data:image/png") && !/file:/i.test(html(win)) && badge(win) === "!", { got, badge: badge(win) });
    got = await paste({ html: clips.word.html.replace(/src="data:image\/png;base64,[^"]*"/g, `src="${local}"`), rtf: clips.word.rtf, plain: "" });
    t.ok("picture: a local file, taken from the RTF of the event", got.length === 1 && got[0].src.startsWith("data:image/png;base64,")
      && got[0].src.length > 300 && !/file:/i.test(html(win)), got.map((i) => ({ ...i, src: i.src.slice(0, 40), length: i.src.length })));
    await paste({ html: `<p><img src="${local}" width="4" height="3"></p>`, plain: "" });
    eml.push(await sendLaterTo(win, "paste-placeholder"));
  });

  // ---- what the panel and the context menu run ----
  await step("actions", async () => {
    const win = await freshWin();
    fixture(win, SOURCE);
    caret(win);
    const answer = await run(win, "paste.next", { mode: "plain" });
    const none = await run(win, "paste.again", { mode: "keep" });
    t.ok("commands: an unknown mode and no clip are refused", answer.error === "bad-argument" && none.error === "no-clip", { answer, none });
  });

  // ---- the pages of the add-on ----
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  const extension = () => ExtensionParent.GlobalManager.getExtension(ENV.addonId);
  const views = () => [...extension().views].filter((v) => v.xulBrowser && v.xulBrowser.messageManager);
  const pageView = (part) => views().find((v) => (v.xulBrowser.currentURI?.spec || v.uri?.spec || "").includes(part));
  async function inView(view, code, data = null) {
    const mm = view.xulBrowser.messageManager;
    const name = "cs-e2e-" + Math.random().toString(36).slice(2);
    let got = null;
    const listener = (m) => { got = m.data; };
    mm.addMessageListener(name, listener);
    const script = "(async () => { let out; try { const arg = " + JSON.stringify(data) + "; const d = content.document; "
      + "const v = await (async () => { " + code + " })(); out = {ok: true, v: v === undefined ? null : v}; } "
      + "catch (e) { out = {ok: false, e: String(e) + ' ' + e.stack}; } sendAsyncMessage('" + name + "', JSON.stringify(out)); })();";
    mm.loadFrameScript("data:application/javascript;charset=utf-8," + encodeURIComponent(script), false);
    const raw = await waitFor(() => got, "answer of the page", 15000, 20);
    mm.removeMessageListener(name, listener);
    const out = JSON.parse(raw);
    if (!out.ok) throw new Error("in page: " + out.e);
    return out.v;
  }
  async function openPage(part, open) {
    await open();
    const view = await waitFor(() => pageView(part), part, 15000, 100);
    await waitFor(() => inView(view, "return !!((d.getElementById('size') || {}).value || (d.querySelector('h1') || {}).textContent);"), "the page", 20000, 200);
    return view;
  }
  const actionButton = (win) => win.document.querySelector("toolbarbutton[id*='composeAction'], button[id*='composeAction']")
    || win.document.querySelector("[id*='composeAction']");
  const click = (view, id) => inView(view, "const e = d.getElementById(arg); if (!e || e.disabled) throw new Error('no usable control ' + arg); e.click(); return true;", id);

  await step("panel, context menu, options", async () => {
    closeAll();
    const win = await freshWin();
    const panel = () => openPage("/ui/panel/panel.html", async () => actionButton(win).click());
    const close = async () => {
      const view = pageView("/ui/panel/panel.html");
      if (view) await inView(view, "content.setTimeout(() => content.wrappedJSObject.close(), 0);");
      await waitFor(() => !pageView("/ui/panel/panel.html"), "the popup to close", 8000, 100);
    };
    const ids = ["paste-next-keep", "paste-next-merge", "paste-next-text", "paste-again-keep", "paste-again-merge", "paste-again-text"];
    for (const lang of ["en", "el"]) {
      await csEval(win, "await browser.storage.local.set({settings: {language: arg, open: 'popup'}}); return true;", lang);
      await sleep(600);
      fixture(win, SOURCE);
      caret(win);
      // a clip over a limit leaves a notice for the panel
      await fire(win, { html: "<style>p {color: #ff0000}</style><p>cut here<p cla", plain: "cut here" });
      await changed(win, SOURCE);
      await waitFor(() => badge(win) === "!", "the badge", 6000, 100).catch(() => null);
      const view = await panel();
      await click(view, "tab-insert");
      await sleep(400);
      const m = await inView(view, "return {there: arg.filter((i) => d.getElementById(i) && d.getElementById(i).textContent), "
        + "notice: d.getElementById('notice').textContent, height: d.documentElement.scrollHeight, view: content.innerHeight, "
        + "wide: d.documentElement.scrollWidth <= content.innerWidth};", ids);
      t.note("panel " + lang + ": " + JSON.stringify(m));
      t.ok(lang + ": the panel has the Paste group, the notice of the paste, and fits the popup", m.there.length === 6 && !!m.notice
        && m.height <= m.view && m.view <= 600 && m.wide, m);
      await close();
    }
    const view = await panel();
    await click(view, "tab-insert");
    await click(view, "paste-next-text");
    await sleep(500);
    await close();
    fixture(win, SOURCE);
    caret(win);
    await fire(win, { html: "<p>one <b>two</b></p>", plain: "one two" });
    let h1 = await changed(win, SOURCE);
    t.ok("panel: the mode of the next paste", !/<b>/.test(h1) && h1.includes("one two"), h1);
    const again = await panel();
    await click(again, "tab-insert");
    await click(again, "paste-again-merge");
    h1 = await changed(win, h1);
    t.ok("panel: the last paste again", /<b>two<\/b>/.test(h1) && countUndo(win).n === 1, h1);
    await close();

    const menu = win.document.getElementById("msgComposeContext");
    fixture(win, SOURCE);
    win.focus();
    win.document.getElementById("messageEditor").focus();
    rightClick(editorDoc(win), editorDoc(win).querySelector("p"));
    await waitFor(() => menu.state === "open", "the context menu", 8000, 100);
    await sleep(400);
    const entries = [...menu.querySelectorAll("menu, menuitem")].filter((e) => /compose-?studio/.test(e.id) && /paste/.test(e.id));
    t.ok("context menu: six paste entries", entries.filter((e) => e.localName === "menuitem").length === 6, entries.map((e) => e.id));
    menu.hidePopup();

    await csEval(win, "await browser.storage.local.clear(); return true;");
    await extension().wakeupBackground();
    const back = await waitFor(() => views().find((v) => v.viewType === "background"), "background page", 15000, 100);
    const options = await openPage("/ui/options/options.html", () => inView(back, "const b = content.wrappedJSObject.browser; "
      + "await b.windows.create(Cu.cloneInto({type: 'popup', url: b.runtime.getURL('ui/options/options.html'), width: 500, height: 500}, content));"));
    const values = await inView(options, "return ['pasteWord', 'pasteExcel', 'pasteOther'].map((i) => d.getElementById(i).value);");
    t.ok("options: the defaults of each source", String(values) === "keep,keep,merge", values);
    await inView(options, "const e = d.getElementById('pasteWord'); e.value = 'text'; e.dispatchEvent(new content.Event('change', {bubbles: true})); return true;");
    await sleep(900);
    fixture(win, SOURCE);
    caret(win);
    await fire(win, clips.word);
    h1 = await changed(win, SOURCE);
    t.ok("options: the chosen mode is used for a Word clip", !/<table|<h1/i.test(h1) && h1.includes("Heading One Test"), h1.slice(0, 300));
    options.xulBrowser.ownerDocument.defaultView.top.close();
    await csEval(win, "await browser.storage.local.clear(); return true;");
  });

  // ---- no stored message holds a local address ----
  await step("stored messages", async () => {
    const bad = eml.filter((path) => /file:\/\//i.test(readBinary(path).replace(/=\r?\n/g, "")));
    t.ok(`no file: address in any of the ${eml.length} stored messages`, eml.length > 15 && !bad.length, bad);
  });
  return t.result({ eml });
}
