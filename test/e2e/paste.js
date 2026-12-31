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
  // arg: the names of the parts to run, for looking into one of them
  const step = async (name, fn) => {
    if (arg && !arg.includes(name)) return;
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
    await run(win, "paste.next", { mode: "text" });
    await fire(win, { html: "<p>one <b>two</b></p>", plain: "one two" });
    caretAt(editorDoc(win), "mine", 0);
    await fire(win, { html: "<p>one <b>two</b></p>", plain: "one two" });
    const h5 = await changed(win, quoted);
    t.ok("paste.next: a paste in a quote does not use it up", /one two/.test(h5) && !/<b>/.test(h5), h5);
    await run(win, "paste.next", { mode: "text" });
    await run(win, "paste.next", { mode: "default" });
    fixture(win, SOURCE);
    caret(win);
    await fire(win, { html: "<p>one <b>two</b></p>", plain: "one two" });
    t.ok("paste.next default: the chosen mode is taken back", /<b>two<\/b>/.test(await changed(win, SOURCE)), html(win));
    // A paste that stays with the mail program uses the choice up as well.
    fixture(win, SOURCE);
    caret(win);
    await run(win, "paste.next", { mode: "keep" });
    const left = await fire(win, { html: "<p>one <b>two</b></p>", plain: "one two" });
    const after = await csEval(win, "return CS.pasteHook.next();");
    t.ok("paste.next: a paste left to the mail program uses it up", left === false && after === null, { left, after });
  });

  // ---- pictures of a received message ----
  // The mail program's own paste keeps their address and the stored draft carries it as it is.
  await step("pictures of a received message", async () => {
    const win = await freshWin();
    const source = "mailbox:///~/Inbox?number=1&part=1.2&type=image/png&filename=a.png";
    const other = "imap://someone@example.test:993/fetch%3EUID%3E/INBOX%3E1?part=1.2&filename=b.png";
    const tag = (src) => `<img src="${src.replace(/&/g, "&amp;")}" width="20" height="20">`;
    fixture(win, SOURCE);
    caret(win);
    const taken = await fire(win, { html: `<p>from a message ${tag(source)} and ${tag(other)} end</p>`, plain: "from a message" });
    await changed(win, SOURCE);
    const kept = [...editorDoc(win).querySelectorAll("img")].map((img) => img.getAttribute("src"));
    t.ok("a taken paste keeps mailbox: and imap: pictures as the mail program does", taken === true
      && kept.includes(source) && kept.includes(other), { taken, kept });
  });

  // ---- a local address is never left to the mail program ----
  await step("local addresses", async () => {
    const win = await freshWin();
    // ~ stands for the letter of a drive
    const FORMS = {
      "link": "<p>see <a href=\"file:///~:/Users/tester/x.txt\">x</a></p>",
      "a > in alt": "<p><img alt=\"a>b\" src=\"file:///~:/Users/tester/p.png\"></p>",
      "table background": "<table background=\"file:///~:/Users/tester/bg.png\"><tr><td>x</td></tr></table>",
      "entity": "<p><img src=\"&#102;ile:///~:/Users/tester/p.png\"></p>",
      "srcset": "<p><img srcset=\"https://example.org/a.png 1x, file:///~:/Users/tester/p.png 2x\" alt=\"q\"></p>",
      "style": "<p style=\"background-image: url(file:///~:/Users/tester/p.png)\">x</p>",
      "style with an escape": "<p style=\"background-image: url(\\66 ile:///~:/Users/tester/p.png)\">x</p>",
      "network path": "<p><img src=\"\\\\server\\share\\tester\\p.png\"></p>",
      "drive path": "<p><img src=\"~:\\Users\\tester\\p.png\"></p>",
      "line breaks": "<p><img\nsrc\n=\n\"fi\nle:///~:/Users/tester/p.png\"></p>",
      "input": "<p><input type=\"image\" src=\"file:///~:/Users/tester/p.png\">x</p>",
      "poster": "<p><video poster=\"file:///~:/Users/tester/p.png\"></video>v</p>",
      "title": "<p><img src=\"https://example.org/a.png\" width=\"4\" height=\"3\" title=\"~:\\Users\\tester\\p.png\"></p>",
      "comment": "<!-- ~:\\Users\\tester\\p.htm --><p>x</p>",
    };
    for (const name of Object.keys(FORMS)) FORMS[name] = FORMS[name].replaceAll("~:", "C:");
    for (const mode of ["keep", "merge", "text"]) {
      await csEval(win, "await browser.storage.local.set({settings: {pasteOther: arg}}); return true;", mode);
      await sleep(400);
      for (const [name, source] of Object.entries(FORMS)) {
        fixture(win, SOURCE);
        caret(win);
        const prevented = await fire(win, { html: source, plain: "x" });
        t.ok(`local address, ${name}, mode ${mode}: taken, and not in the message`, prevented && !/file:|tester/i.test(html(win)), html(win));
      }
    }
    await csEval(win, "await browser.storage.local.set({settings: {pasteOther: 'keep'}}); return true;");
    await sleep(400);
    fixture(win, SOURCE);
    caret(win);
    await fire(win, { html: Object.values(FORMS).join(""), plain: "x" });
    await csEval(win, "await browser.storage.local.clear(); return true;");
    await sleep(400);
    eml.push(await sendLaterTo(win, "paste-local"));
  });

  // ---- a copy made in the same message ----
  await step("own copies", async () => {
    const win = await freshWin();
    const own = "<p>first <b>words</b></p><p>second line</p><blockquote type=\"cite\"><p>quoted words</p></blockquote>";
    // a constructed event: it has a DataTransfer of its own and copies nothing
    const copy = (type) => csEval(win, "document.body.dispatchEvent(new window.ClipboardEvent(arg, {bubbles: true, cancelable: true})); return getSelection().toString();", type);
    const clip = { html: "<p>first <b>words</b></p><p>second line</p>", plain: "first words\r\n\r\nsecond line" };
    const from = async (type, a, b) => {
      fixture(win, own);
      selText(editorDoc(win), a, b);
      const text = await copy(type);
      caretAt(editorDoc(win), "second", 0);
      return text;
    };
    for (const type of ["copy", "cut"]) {
      await from(type, "first", "line");
      t.ok(type + " and paste in the same message: left to the mail program", !await fire(win, clip) && html(win) === own, html(win));
    }
    t.ok("then a clip with other text is taken", await fire(win, { ...clip, plain: "first words" }), html(win));
    await from("copy", "first", "line");
    await run(win, "paste.next", { mode: "text" });
    t.ok("an own copy with a chosen mode is taken", await fire(win, clip) && !/<b>words<\/b>[\s\S]*<b>words/.test(html(win)), html(win));
    await from("copy", "first", "line");
    t.ok("an own copy with a local address is taken", await fire(win, { ...clip, html: clip.html + "<img src=\"file:///tmp/a.png\">" })
      && !/file:/.test(html(win)), html(win));
    const quoted = await from("copy", "quoted", "quoted");
    t.ok("a copy from a quote is none of them", await fire(win, { html: "<p>quoted</p>", plain: quoted }), html(win));
  });

  // ---- text with a line spacing of this add-on ----
  await step("own line spacing", async () => {
    const win = await freshWin();
    const written = await csEval(win, "return CS.cssText.setProps('', CS.para.lineSpacing({multiple: 1.5}));");
    const named = () => csEval(win, "return CS.checkReport.build(document.body).items.filter((i) => i.id === 'line-height-word').length;");
    // with no mode chosen it is the one of the source
    for (const mode of [null, "keep", "merge"]) {
      fixture(win, SOURCE);
      caret(win);
      if (mode) await run(win, "paste.next", { mode });
      const prevented = await fire(win, { html: `<p style="${written}">spaced one</p><p style="${written}">spaced two</p>`, plain: "spaced one\r\n\r\nspaced two" });
      const h1 = await changed(win, SOURCE);
      const lines = [...editorDoc(win).querySelectorAll("p")].filter((p) => /spaced/.test(p.textContent)).map((p) => p.getAttribute("style") ?? "");
      t.ok(`own line spacing, ${mode ?? "no mode chosen"}: both forms arrive`, prevented && written === "line-height: 1.5; mso-line-height-alt: 150%" && lines.length === 2
        && lines.every((style) => style.includes(written)), h1);
      t.ok(`own line spacing, ${mode ?? "no mode chosen"}: "Check for Outlook" does not name it`, await named() === 0, h1);
    }
    fixture(win, SOURCE);
    caret(win);
    await run(win, "paste.next", { mode: "keep" });
    await fire(win, { html: "<p class=MsoNormal style=\"line-height:150%;mso-line-height-alt:0pt\">from Word</p>", plain: "from Word" });
    const h2 = await changed(win, SOURCE);
    t.ok("the value that Word writes there does not arrive", /line-height: 150%/.test(h2) && !/mso-line-height-alt/.test(h2) && await named() === 0, h2);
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

  // Elements that the editor cannot undo when they stand loose between blocks: none gets into the message.
  await step("elements off the closed list", async () => {
    const win = await freshWin();
    const LOOSE = ["<canvas>x</canvas>", "<dl><dt>x</dt><dd>y</dd></dl>", "<dl>x</dl>", "<dd>x</dd>", "<dt>x</dt>",
      "<figure><figcaption>x</figcaption></figure>", "<fieldset><legend>x</legend>y</fieldset>", "<marquee>x</marquee>",
      "<nobr>x</nobr>", "x<wbr>y", "<li>x</li>", "<ol>x</ol>", "<template><p>x</p></template>", "<slot>x</slot>",
      "<video>x</video>", "<select><option>x</option></select>", "<menu>x</menu>", "<details><summary>x</summary>y</details>"];
    const PLACES = [["a paragraph", SOURCE, "beta", ""], ["a list item", "<ul><li>item one</li><li>two</li></ul>", "one", "<style>p {margin: 0}</style>"]];
    for (const [where, source, word, style] of PLACES) {
      for (const part of LOOSE) {
        fixture(win, source);
        caretAt(editorDoc(win), word, 0);
        typeText(win, "Qz");
        await sleep(60);
        const typed = html(win);
        const prevented = await fire(win, { html: `${style}<p>one</p>${part}<p>two</p>`, plain: "one two" });
        const h1 = html(win);
        await undo(win);
        const h2 = html(win);
        await undo(win);
        t.ok(`${part} in ${where}: undo takes the paste back, then the typed text`, prevented && h1 !== typed && h2 === typed
          && html(win) === source, { h1, h2, h3: html(win) });
      }
    }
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
    // A paste is one run of the script. The mail program asks whether to stop a script of an add-on that
    // runs for so many seconds; after "Stop script" the add-on is gone from that window.
    const half = (Services.prefs.getIntPref("dom.max_ext_content_script_run_time", 5) || 5) * 1000 / 2;
    const line = /<tr height=19[\s\S]*?<\/tr>/.exec(clips.excel.html)[0];
    fixture(win, SOURCE);
    caret(win);
    const ms = await csEval(win, `
      const event = new window.ClipboardEvent("paste", {bubbles: true, cancelable: true});
      event.clipboardData.setData("text/html", arg);
      event.clipboardData.setData("text/plain", "x");
      const node = getSelection().anchorNode, t0 = performance.now();
      (node.nodeType === 1 ? node : node.parentNode).dispatchEvent(event);
      return Math.round(performance.now() - t0);`, clips.excel.html.replace(line, () => line.repeat(400)));
    t.note(`2,011 cells of Excel: ${ms} ms in one run, half the limit is ${half} ms`);
    t.ok("2,011 cells of Excel: one run takes less than half of what the mail program allows",
      editorDoc(win).body.querySelectorAll("td").length === 2011 && countUndo(win).n === 1 && ms < half, { ms, half });
    fixture(win, SOURCE);
    caret(win);
    await csEval(win, "window.__run = CS.paste.run; CS.paste.run = () => { throw new Error('broken on purpose'); }; return true;");
    const prevented = await fire(win, { html: "<style>p {color: red}</style><p onclick=\"x()\">still <b>here</b></p><script>x()</script>", plain: "still here" });
    const h2 = await changed(win, SOURCE);
    await csEval(win, "CS.paste.run = window.__run; return true;");
    t.ok("the engine fails: the cleaned fragment arrives", prevented && /still <b>here<\/b>/.test(h2) && !/script|onclick|<style/.test(h2)
      && countUndo(win).n === 1, h2);
  });

  // ---- what the stored message keeps of the clips ----
  await step("stored clips", async () => {
    for (const name of ["excel", "word"]) {
      const win = await freshWin();
      fixture(win, SOURCE);
      caret(win);
      await csEval(win, "return await CS.commands.run('paste.next', {mode: 'keep'})");
      await fire(win, clips[name]);
      await changed(win, SOURCE);
      const d = editorDoc(win);
      const table = d.querySelector("table");
      const shownWidth = table?.getBoundingClientRect().width;
      // the columns with their padding, as the row without a merged cell shows them
      const columns = [...(table?.rows[1]?.cells ?? [])].reduce((sum, cell) => sum + cell.clientWidth, 0);
      const path = await sendLaterTo(win, `clip-${name}`);
      eml.push(path);
      const raw = readBinary(path).replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (m, x) => String.fromCharCode(parseInt(x, 16)));
      const source = raw.slice(raw.search(/<html/i), raw.search(/<\/html>/i));
      const stored = new (mainWindow().DOMParser)().parseFromString(source, "text/html");
      const withText = (tag, text) => [...stored.querySelectorAll(tag)].find((el) => el.textContent.replace(/\s+/g, " ").trim() === text);
      const prop = (el, p) => (el ? el.style.getPropertyValue(p) : "");
      t.ok(`${name} stored: no file: address`, !/file:/i.test(source), /.{80}file:.{80}/i.exec(source)?.[0]);
      if (name === "excel") {
        const title = withText("td", "TitleMerged"), item = withText("td", "Item");
        const found = [title?.getAttribute("colspan"), title?.getAttribute("bgcolor"), prop(title, "font-size"), prop(title, "font-weight"),
          prop(title, "color"), prop(title, "border-top-style"), item?.getAttribute("bgcolor")];
        t.ok("excel stored: title font, fill, white bold text, borders and the merge",
          JSON.stringify(found) === '["5","#1f3f7f","16pt","700","rgb(255, 255, 255)","solid","#ffe5cc"]', found);
      } else {
        const heading = withText("h1", "Heading One Test"), between = withText("p", "Between lists.");
        t.ok("word stored: the fonts and the spacing of the style block", /Aptos Display/.test(prop(heading, "font-family"))
          && prop(heading, "font-size") === "20pt" && prop(between, "line-height") === "115%" && prop(between, "margin-bottom") === "8pt",
        [prop(heading, "font-family"), prop(heading, "font-size"), prop(between, "line-height"), prop(between, "margin-bottom")]);
        const images = [...stored.querySelectorAll("img")].map((img) => img.getAttribute("src").slice(0, 4));
        t.ok("word stored: the picture is a part of the message", images.length > 0 && images.every((src) => src === "cid:"), images);
        const out = [...stored.querySelectorAll("p")].map((p) => (parseFloat(p.style.marginLeft) || 0) + (parseFloat(p.style.textIndent) || 0));
        t.ok("word stored: no bullet stands left of the edge", out.every((x) => x >= 0), out);
        // the clip's table is 360 px wide: columns of 160, 120 and 80
        t.note(`word table: columns ${columns} px, the box with its borders ${shownWidth} px, in the clip 360 px`);
        t.ok("word stored: the columns are as wide as in the clip, 2 px", Math.abs(columns - 360) <= 2, [columns, shownWidth]);
      }
    }
  });

  // ---- nothing is waited for ----
  await step("a picture that never answers", async () => {
    const slow = "https://example.org/slow.png";
    const web = (word) => ({ html: `<p>${word} <img src="${slow}" alt="s"> end-${word}</p>`, plain: word });
    const win = await freshWin();
    // an image element that never says whether its picture came
    await csEval(win, "globalThis.Image = function () { return {}; }; return true;");
    fixture(win, SOURCE);
    caret(win);
    await fire(win, web("ONE"));
    const at = html(win);
    t.ok("the paste is in the message when its event has been handled, the picture without a size", at.includes("end-ONE")
      && at.includes(slow) && !/width=|height=/.test(at), at);
    await fire(win, web("TWO"));
    typeText(win, "Qz");
    await sleep(100);
    const text = editorDoc(win).body.textContent;
    t.ok("a second paste and typed text at once: all there, in order", /end-ONE\s*TWO\s+end-TWO\s*Qz/.test(text), text);
    for (let i = 0; i < 3; i += 1) await undo(win);
    t.ok("three steps back to the start", html(win) === SOURCE, html(win));
    await fire(win, web("SENT"));
    const path = await sendLaterTo(win, "paste-unsized");
    t.ok("a message stored at once holds the paste", /end-SENT/.test(readBinary(path)), readBinary(path).slice(-900));
    eml.push({ path, errors: ["img-size"] }); // nobody knows the size of a picture that did not load
  });

  await step("a picture file of the clip", async () => {
    let win = await freshWin();
    const big = (then = "") => csEval(win, `
      const png = Uint8Array.from(window.atob(arg.png), (c) => c.charCodeAt(0)), bytes = new Uint8Array(arg.size);
      bytes.set(png);
      const event = new window.ClipboardEvent("paste", {bubbles: true, cancelable: true});
      event.clipboardData.setData("text/html", '<p>BIG <img src="file:///tmp/tester/clip/image001.png" width="4" height="3"> end-BIG</p>');
      event.clipboardData.setData("text/plain", "BIG");
      event.clipboardData.items.add(new window.File([bytes], "image001.png", {type: "image/png"}));
      const node = getSelection().anchorNode, t0 = performance.now();
      (node.nodeType === 1 ? node : node.parentNode).dispatchEvent(event);
      const out = {ms: performance.now() - t0, h: document.body.innerHTML};
      ${then}
      return out;`, { png: PNG, size: 4 * 1048576 });
    const src = () => editorDoc(win).body.querySelector("img")?.getAttribute("src") || "";
    const arrived = () => waitFor(() => src().length > 5000000, "the picture", 3000, 5).catch(() => null);
    fixture(win, SOURCE);
    caret(win);
    let t0 = Date.now();
    const at = await big();
    await arrived();
    t.note(`4 MB picture file: event handled in ${at.ms} ms, picture there after ${Date.now() - t0} ms`);
    t.ok("a 4 MB file: the paste is there at once with a placeholder, then with the picture, no file: address", at.h.includes("end-BIG")
      && at.h.length < 5000 && src().length > 5000000 && !/file:|tester/.test(at.h + html(win).slice(0, 2000)), at.h);
    t.ok("a 4 MB file: one undo step", countUndo(win).n === 1, countUndo(win).n);
    await undo(win);
    t.ok("a 4 MB file: undo", html(win) === SOURCE, html(win).slice(0, 400));
    fixture(win, SOURCE);
    caret(win);
    const early = (await big("document.execCommand('insertText', false, 'Qz');")).h.length < 5000;
    await arrived();
    await sleep(100);
    typeText(win, "Wx");
    await sleep(100);
    t.ok("typed while the file is read: the text stays behind the paste, the picture arrives", early && src().length > 5000000
      && /end-BIG\s*QzWx/.test(editorDoc(win).body.textContent), { early, text: editorDoc(win).body.textContent });
    for (let i = 0; i < 6 && html(win) !== SOURCE; i += 1) await undo(win);
    t.ok("typed while the file is read: undo reaches the start", html(win) === SOURCE, html(win).slice(0, 400));
    fixture(win, SOURCE);
    caret(win);
    await big();
    const path = await sendLaterTo(win, "paste-file-at-once"), stored = readBinary(path);
    t.ok("stored at once: the message holds the paste and the whole picture", /end-BIG/.test(stored) && stored.length > 5000000
      && !/file:|tester/.test(stored), stored.length);
    eml.push(path);
  });

  await step("true notices", async () => {
    const win = await freshWin();
    const title = () => { const b = win.document.querySelector("[id*='composeAction']"); return `${b.getAttribute("tooltiptext")} ${b.getAttribute("title")} ${b.getAttribute("label")}`; };
    const says = (words) => waitFor(() => title().includes(words), words, 6000, 100).then(() => true, () => false);
    fixture(win, SOURCE);
    caret(win);
    const editor = editorOf(win);
    editor.flags |= Ci.nsIEditor.eEditorReadonlyMask;
    await fire(win, clips.web);
    editor.flags &= ~Ci.nsIEditor.eEditorReadonlyMask;
    t.ok("the editor takes nothing: the notice says so, the message is as it was", await says("Nothing could be pasted") && html(win) === SOURCE, title());
    await csEval(win, "window.__run = CS.paste.run; CS.paste.run = () => { throw new Error('broken on purpose'); }; return true;");
    await fire(win, { html: "<style>p {color: red}</style><p class=\"MsoNormal\"><img alt=\"~:\\Users\\tester\\a.png\" src=\"https://example.org/a.png\">still here</p>".replace("~", "C"), plain: "still here" });
    const h1 = html(win);
    await csEval(win, "CS.paste.run = window.__run; return true;");
    t.ok("the engine fails: no class and no path in what arrives", /still here/.test(h1) && !/class=|tester|file:/i.test(h1), h1);
    // a picture alone has no text
    fixture(win, SOURCE);
    caret(win);
    await fire(win, { html: `<img src="data:image/png;base64,${PNG}">`, plain: "" });
    const h2 = await changed(win, SOURCE), answer = await run(win, "paste.again", { mode: "text" });
    t.ok("paste.again with nothing to give: the paste stays, with a notice", answer.ok && answer.steps === 0 && answer.notice === "empty"
      && html(win) === h2, { answer, h: html(win) });
    const next = await run(win, "paste.again", { mode: "keep" });
    t.ok("and the clip is still there for another mode", next.ok && next.steps === 1 && countUndo(win).n === 1, next);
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

  // 8,010 cells: above the size a paste is cleaned at
  const LARGE = "<style>td{color:#333333}</style><table>" + ("<tr>" + "<td>1</td>".repeat(10) + "</tr>").repeat(801) + "</table>";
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
        + "notice: d.getElementById('notice').textContent, height: d.documentElement.scrollHeight, view: " + VIEW_SIZE + "[1], "
        + "wide: d.documentElement.scrollWidth <= " + VIEW_SIZE + "[0]};", ids);
      t.note("panel " + lang + ": " + JSON.stringify(m));
      t.ok(lang + ": the panel has the Paste group, the notice of the paste, and fits the popup", m.there.length === 6 && !!m.notice
        && m.height <= m.view && m.view <= 600 && m.wide, m);
      await close();
      // a clip above the size, pasted as text: "paste again" with its formatting is not made, and says so
      fixture(win, SOURCE);
      caret(win);
      await csEval(win, "return CS.commands.run('paste.next', {mode: 'text'})");
      await fire(win, { html: LARGE, plain: "as text" });
      await changed(win, SOURCE);
      const asText = html(win);
      const again = await panel();
      await click(again, "tab-insert");
      await sleep(400);
      await click(again, "paste-again-keep");
      const sentence = lang === "el" ? "πολύ μεγάλο για να επικολληθεί ξανά" : "too large to be pasted again in another form";
      let said = "";
      for (let i = 0; i < 40 && !said.includes(sentence); i += 1) {
        await sleep(100);
        said = await inView(again, "return d.getElementById('notice').textContent;");
      }
      t.ok(lang + ": paste again of a clip above the size: nothing changes, and the sentence says that",
        asText !== SOURCE && said.includes(sentence) && html(win) === asText, { said, changed: html(win) !== asText });
      await close();
    }
    fixture(win, SOURCE);
    caret(win);
    await fire(win, { html: "<p>one<input value='x'></p>", plain: "one" });
    await sleep(700);
    const view = await panel();
    await click(view, "tab-insert");
    // the panel asks for the sentence after it has read the state
    let notice = "", polls = 0;
    for (; polls < 40 && !notice; polls += 1) {
      notice = await inView(view, "return d.getElementById('notice').textContent;");
      if (!notice) await sleep(100);
    }
    t.note(`the sentence was there at poll ${polls}`);
    t.ok("something without a look was left out: a sentence in the panel, no mark on the button", !!notice && badge(win) !== "!", { notice, badge: badge(win) });
    const pressedIn = (v) => inView(v, "return arg.filter((i) => d.getElementById(i).getAttribute('aria-pressed') === 'true');", ids);
    await click(view, "paste-next-keep");
    await sleep(500);
    const first = await pressedIn(view);
    await click(view, "paste-next-keep");
    await sleep(500);
    const none = await pressedIn(view);
    await click(view, "paste-next-text");
    await sleep(500);
    const last = await pressedIn(view);
    t.ok("panel: the chosen mode is pressed, a second click takes it back", String(first) === "paste-next-keep" && !none.length
      && String(last) === "paste-next-text", { first, none, last });
    await close();
    fixture(win, SOURCE);
    caret(win);
    await fire(win, { html: "<p>one <b>two</b></p>", plain: "one two" });
    let h1 = await changed(win, SOURCE);
    t.ok("panel: the mode of the next paste", !/<b>/.test(h1) && h1.includes("one two"), h1);
    const again = await panel();
    await click(again, "tab-insert");
    t.ok("panel: after the paste no mode is chosen", !(await pressedIn(again)).length, await pressedIn(again));
    await click(again, "paste-again-merge");
    h1 = await changed(win, h1);
    t.ok("panel: the last paste again", /<b>two<\/b>/.test(h1) && countUndo(win).n === 1, h1);
    await close();

    fixture(win, SOURCE);
    const menu = await openContextMenu(win, editorDoc(win).querySelector("p"));
    const entries = [...menu.querySelectorAll("menu, menuitem")].filter((e) => /editbird/.test(e.id) && /paste/.test(e.id));
    t.ok("context menu: six paste entries", entries.filter((e) => e.localName === "menuitem").length === 6, entries.map((e) => e.id));
    menu.hidePopup();

    await csEval(win, "await browser.storage.local.clear(); return true;");
    const back = await backgroundPage();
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

  // ---- the size from which a paste is left to the mail program ----
  // Counted in elements and table cells, which the time of the cleaning follows (docs/paste.md). Per
  // kind of clip: just under the limit it is cleaned, in one undo step that gives the message back,
  // within a time that a loaded machine keeps too; just over it is left to the mail program.
  await step("sizes", async () => {
    const MOST = { elements: 14000, cells: 8000, chars: 5000000 }, LIMIT = 4000;
    const excel = clips.excel.html, word = clips.word.html;
    const line = /<tr height=19[\s\S]*?<\/tr>/.exec(excel)[0];
    const around = (text, unit) => ({ before: text.slice(0, text.indexOf(unit)), after: text.slice(text.indexOf(unit) + unit.length) });
    const wordAt = word.indexOf("<p class=MsoNormal>Between lists.");
    const inWord = { before: word.slice(0, wordAt), after: word.slice(wordAt) };
    const wordRow = /<tr style='mso-yfti-irow:1'>[\s\S]*?<\/tr>/.exec(word)[0];
    const shortRow = "<tr height=19>" + "<td class=xl65 align=right>12</td>".repeat(20) + "</tr>\n";
    const webRow = "<tr>" + "<td>1</td>".repeat(10) + "</tr>";
    const richRules = "<style>td{padding:1px 6px;color:black;font-size:11.0pt;font-family:\"Aptos Narrow\", sans-serif;"
      + "vertical-align:bottom;white-space:nowrap}.c1{text-align:center;border:.5pt solid windowtext;background:#FFE5CC}</style><table>";
    const kinds = {
      "Word paragraphs": { ...inWord, unit: "<p class=MsoNormal>The quick brown fox jumps over the lazy dog.<o:p></o:p></p>\n" },
      "Word paragraphs with two formatted runs": { ...inWord,
        unit: "<p class=MsoNormal><b><span style='color:red'>a</span></b><i><span style='font-size:14.0pt'>b</span></i><o:p></o:p></p>\n" },
      "a Word table": { ...around(word, wordRow), unit: wordRow + "\n" },
      "a web table with a style block, short cells": { before: "<style>td{color:#333333}</style><table>", unit: webRow, after: "</table>" },
      "a web table with class rules": { before: richRules, unit: "<tr>" + "<td class=c1>1</td>".repeat(10) + "</tr>", after: "</table>" },
      "web paragraphs": { before: "<style>p{color:#333333}</style>", unit: "<p>The quick brown fox jumps over the lazy dog.</p>\n", after: "" },
      "Excel, short cells": { ...around(excel, line), unit: shortRow },
      "Excel, cells as in the fixture": { ...around(excel, line), unit: line + "\n" },
      // no elements to count: under, the size at which it was once left alone; over, the last bound
      "one long paragraph": { before: "<style>p{color:#333333}</style><p>", unit: "lorem ipsum ", after: "</p>", chars: [600002, 5000100] },
    };
    const counted = (text) => {
      const bare = text.replace(/<!--[\s\S]*?-->/g, "");
      return [(bare.match(/<[a-z]/gi) || []).length, (bare.match(/<t[dh](?=[\s>/])/gi) || []).length];
    };
    // What the compose script tells the background page is noted where it is said: the panel cases above
    // read it from the panel.
    const listen = (win) => csEval(win, `
      const real = browser.runtime.sendMessage;
      browser.runtime.sendMessage = (message) => {
        if (message.cs === "report") window.csSaid = message.result.notice;
        return real.call(browser.runtime, message);
      };
      window.csSaid = null;
      return browser.runtime.sendMessage !== real;`);
    const said = (win) => csEval(win, "const notice = window.csSaid; window.csSaid = null; return notice;");
    const win = await freshWin();
    // The work: what the main thread of the program has computed, in ms. Unlike the time it does not grow
    // when other programs take the processor.
    const worked = async () => (await ChromeUtils.requestProcInfo()).threads.find((x) => x.name === "MainThread").cpuTime / 1e6;
    const timed = (text) => csEval(win, `
      const event = new window.ClipboardEvent("paste", {bubbles: true, cancelable: true});
      event.clipboardData.setData("text/html", arg);
      event.clipboardData.setData("text/plain", "x");
      const node = getSelection().anchorNode, t0 = performance.now();
      (node.nodeType === 1 ? node : node.parentNode).dispatchEvent(event);
      return {taken: event.defaultPrevented, ms: Math.round(performance.now() - t0)};`, text);
    t.ok("what the compose script says can be listened to", await listen(win));
    for (const [name, kind] of Object.entries(kinds)) {
      let under, over;
      if (kind.chars) {
        [under, over] = kind.chars.map((chars) => Math.ceil((chars - kind.before.length - kind.after.length) / kind.unit.length));
      } else {
        const [e0, c0] = counted(kind.before + kind.after), [e1, c1] = counted(kind.unit);
        under = Math.min(Math.floor((MOST.elements - e0) / e1), c1 ? Math.floor((MOST.cells - c0) / c1) : Infinity);
        over = under + 1;
      }
      const clip = (n) => kind.before + kind.unit.repeat(n) + kind.after;
      const took = [];
      let source, got;
      // The work has to be under the limit each time. The time has to be too, but a busy machine makes it
      // longer: after one paste over the limit two more are made, and a second one over it is a failure.
      const slow = () => took.filter((x) => x.ms >= LIMIT).length;
      do {
        fixture(win, SOURCE);
        caret(win);
        source = html(win);
        const w0 = await worked();
        got = await timed(clip(under));
        took.push({ ms: got.ms, work: Math.round(await worked() - w0) });
        if (took.length > 1) t.note(`paste repeated: ${name}, ${got.ms} ms, work ${took.at(-1).work} ms`);
      } while (slow() === 1 && took.every((x) => x.work < LIMIT) && took.length < 3);
      await sleep(300);
      const body = editorDoc(win).body.innerHTML, ed = editorOf(win);
      let steps = 0;
      while (ed.canUndo && steps < 5) {
        ed.undo(1);
        steps += 1;
      }
      const [elements, cells] = counted(clip(under));
      t.note(`${name}, under: ${elements} elements, ${cells} cells, ${clip(under).length} characters, `
        + took.map((x) => `${x.ms} ms, work ${x.work} ms`).join("; again: "));
      t.ok(name + ", just under the size: cleaned, one undo step, the message back exactly, under 4 s", got.taken && steps === 1
        && html(win) === source && body.length > source.length + 1000 && !/class="?(Mso|xl|c1)|<o:p|<style/.test(body) && slow() < 2 && took.every((x) => x.work < LIMIT),
      { ...got, took, steps, elements, cells, length: body.length });
      fixture(win, SOURCE);
      caret(win);
      await said(win);
      const left = await timed(clip(over));
      const notice = await said(win);
      t.ok(name + ", just over the size: left to the mail program, with the notice", !left.taken && html(win) === source && notice === "paste-large",
        { ...left, notice, counted: counted(clip(over)), chars: clip(over).length });
    }
    fixture(win, SOURCE);
  });

  await step("a clip above the size and the mode of the next paste", async () => {
    closeAll();
    const win = await freshWin();
    const next = () => csEval(win, "return CS.pasteHook.next();");
    for (const how of ["paste", "drop"]) {
      fixture(win, "<p>first</p><p>alpha beta</p>");
      caretAt(editorDoc(win), "beta", 0);
      await csEval(win, "return CS.commands.run('paste.next', {mode: 'merge'})");
      const taken = await csEval(win, `
        const data = new window.DataTransfer();
        data.setData("text/html", arg.html);
        data.setData("text/plain", "x");
        const text = [...document.querySelectorAll("p")][1].firstChild;
        const range = document.createRange();
        range.setStart(text, 7); range.setEnd(text, 8);
        const box = range.getBoundingClientRect();
        const event = arg.how === "paste" ? new window.ClipboardEvent("paste", {bubbles: true, cancelable: true})
          : new window.DragEvent("drop", {bubbles: true, cancelable: true, dataTransfer: data,
            clientX: box.left + 1, clientY: box.top + box.height / 2});
        if (arg.how === "paste") for (const type of ["text/html", "text/plain"]) event.clipboardData.setData(type, data.getData(type));
        text.parentNode.dispatchEvent(event);
        return event.defaultPrevented;`, { html: LARGE, how });
      const kept = await next();
      t.ok(`a ${how} above the size does not use up the chosen mode`, !taken && kept === "merge", { taken, kept });
      const before = html(win);
      await fire(win, { html: "<p style='color: red'>small</p>", plain: "small" });
      await changed(win, before);
      t.ok(`after that ${how}, the next paste uses the mode up`, (await next()) === null && html(win).includes("small"),
        { next: await next(), html: html(win) });
    }
  });

  // ---- whole selections as Word and Excel put them on the clipboard ----
  // Raw bytes (test/clips/real-*), given as the paste event carries them: the page without the header
  // that counts its bytes, and for Excel the picture of the range beside it.
  const page = async (name) => (await read(name + ".cfhtml")).replace(/^[\s\S]*?(?=<html)/, "");
  const REAL = {
    "real-word-document": { rtf: true, counts: "1 table, 4 rows, 15 cells, 14 items, 1 links, 1 pictures" },
    "real-word-table": { counts: "1 table, 4 rows, 15 cells, 0 items, 0 links, 0 pictures" },
    "real-word-list": { counts: "0 table, 0 rows, 0 cells, 8 items, 0 links, 0 pictures" },
    "real-word-text": { counts: "0 table, 0 rows, 0 cells, 0 items, 0 links, 0 pictures" },
    "real-excel-range": { rtf: true, counts: "1 table, 12 rows, 89 cells, 0 items, 0 links, 0 pictures" },
  };
  // An RTF is a file of bytes, not of UTF-8 text.
  for (const [name, entry] of Object.entries(REAL)) {
    entry.clip = { html: await page(name), plain: await read(name + ".txt"), rtf: entry.rtf ? readBinary(PathUtils.join(CLIPS, name + ".rtf")) : "" };
    if (name === "real-excel-range") entry.clip.files = [{ name: "image.png", type: "image/png", b64: PNG }];
  }
  const css = (el) => el.ownerDocument.defaultView.getComputedStyle(el);
  const pt = (value) => Math.round(parseFloat(value) * 75) / 100;
  // The innermost element that holds the text.
  const holding = (d, text) => [...d.body.querySelectorAll("*")].findLast((e) => e.textContent.replace(/\s+/g, " ").includes(text));
  const ground = (el) => {
    for (let e = el; e && e.nodeName !== "BODY"; e = e.parentNode) if (css(e).backgroundColor !== "rgba(0, 0, 0, 0)") return css(e).backgroundColor;
    return "";
  };
  const seen = (d, text) => {
    const el = holding(d, text), s = css(el);
    return [s.fontFamily.split(",")[0].replace(/"/g, ""), pt(s.fontSize), +s.fontWeight >= 600 ? "bold" : "", s.fontStyle === "italic" ? "italic" : "", s.color === css(d.body).color ? "default" : s.color, ground(el)].join("|");
  };
  const LOOKS = {
    "real-word-document": [["Georgia fourteen", "Georgia|14|||default|"], ["small nine", "Calibri|9|||default|"], ["boldword", "Calibri|11|bold||default|"],
      ["italicword", "Calibri|11||italic|default|"], ["redtext", "Calibri|11|||rgb(192, 0, 0)|"], ["markedtext", "Calibri|11|||default|rgb(255, 255, 0)"],
      ["Length", "Calibri|11|bold||rgb(255, 255, 255)|rgb(31, 78, 121)"], ["Pier P1", "Calibri|11|||default|"]],
    "real-word-table": [["Cost", "Calibri|11|bold||rgb(255, 255, 255)|rgb(31, 78, 121)"], ["8,400", "Calibri|11|||default|"]],
    "real-word-list": [["Pile caps", "Calibri|11|||default|"]],
    "real-word-text": [["Georgia fourteen", "Georgia|14|||default|"], ["έντονα", "Calibri|11|bold||default|"]],
    "real-excel-range": [["Bridge costs", "Cambria|16|bold||rgb(31, 78, 121)|"], ["Length m", "Calibri|11|bold||rgb(255, 255, 255)|rgb(46, 117, 182)"],
      ["Βάθρο", "Calibri|11|||rgb(192, 0, 0)|"], ["12.50", "Calibri|11|||default|"]],
  };
  const squeeze = (text) => text.replace(/[\s\u00a0]+/g, "");
  // The words of the plain text; a list shows its marks by itself.
  const wordsOf = (name, mode) => (mode === "text" ? REAL[name].clip.plain
    : REAL[name].clip.plain.replace(/^(?:\u2022|\d+\.|[a-z]+\.)\t/gm, ""));
  for (const [name, { clip, counts }] of Object.entries(REAL)) {
    for (const mode of ["keep", "merge", "text"]) {
      const at = `${name} ${mode}`;
      await step(at, async () => {
        const win = await freshWin(), d = editorDoc(win);
        fixture(win, "<p>alpha</p><p>beta</p><p>gamma</p>");
        caretAt(d, "beta", 0);
        const before = html(win);
        await run(win, "paste.next", { mode });
        const taken = await fire(win, clip);
        const h1 = await changed(win, before);
        const want = `alpha${squeeze(wordsOf(name, mode))}betagamma`, got = squeeze(d.body.textContent);
        t.ok(at + ": taken, every word in its order, the text around it as it was", taken && got === want, sdiff(want, got));
        const n = (what) => d.body.querySelectorAll(what).length;
        const is = `${n("table")} table, ${n("tr")} rows, ${n("td, th")} cells, ${n("li")} items, ${n("a[href]")} links, ${n("img")} pictures`;
        const should = mode === "text" ? "0 table, 0 rows, 0 cells, 0 items, 0 links, 0 pictures" : counts;
        t.ok(at + ": structure", is === should, is);
        t.ok(at + ": nothing of Office and no local address is left", !/\sclass=|<style|mso-(?!line-height-rule)|file:|<\/?[ovwmx]:|<!--|xmlns/i.test(clean(h1)), h1.match(/.{40}(?:mso-(?!line-height-rule)|file:|class=).{40}/i));
        if (mode === "keep") {
          const wrong = await asWritten(d, () => LOOKS[name].map(([text, look]) => [text, look, seen(d, text)]).filter(([, look, now]) => look !== now));
          t.ok(`${at}: fonts, sizes, bold, italic, colours and fills of ${LOOKS[name].length} texts`, !wrong.length, wrong);
        }
        const steps = countUndo(win).n;
        await undo(win);
        t.ok(at + ": one undo step gives the message back", steps === 1 && html(win) === before, { steps, h: sdiff(before, html(win)) });
        caretAt(d, "beta", 0);
        await run(win, "paste.next", { mode });
        await fire(win, clip);
        const h2 = await changed(win, before);
        t.ok(at + ": a second paste gives the same", clean(h2) === clean(h1), sdiff(clean(h1), clean(h2)));
        if (mode !== "text") eml.push(await sendLaterTo(win, `paste-${name}-${mode}`));
      });
    }
  }

  // One case for each thing that these clips once showed wrong.
  const BLUE = "font-family: Georgia, serif; font-size: 13pt; color: #1f497d";
  const NARROW = `<p>start</p><table border="1" cellspacing="0" cellpadding="4" style="border-collapse: collapse; width: 480px"><tbody><tr><td style="${BLUE}">alpha beta</td><td>two</td></tr></tbody></table><p>end</p>`;
  // clip: the name of a clip in REAL, or a clip.
  async function put(clip, mode, source, within = () => {}) {
    const win = await freshWin(), d = editorDoc(win);
    fixture(win, source);
    await within(d);
    caretAt(d, "beta", 0);
    const was = new Set(d.body.querySelectorAll("*")), before = html(win);
    await run(win, "paste.next", { mode });
    await fire(win, REAL[clip]?.clip ?? clip);
    await changed(win, before);
    return { win, d, fresh: (what) => [...d.body.querySelectorAll(what)].filter((e) => !was.has(e)) };
  }
  const shares = (cells) => {
    const widths = cells.map((c) => c.getBoundingClientRect().width), all = widths.reduce((a, b) => a + b, 0);
    return widths.map((w) => w / all);
  };
  const near = (a, b) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) <= 0.02);
  const round = (list) => list.map((x) => x.toFixed(3)).join(" ");

  await step("real clips, one by one", async () => {
    for (const mode of ["keep", "merge"]) {
      let { d, fresh } = await put("real-word-table", mode, SOURCE);
      const widths = [...new Set(fresh("td").flatMap((c) => (c.getAttribute("style").match(/[\d.]+pt solid/g) || [])))].sort();
      t.ok(`Word table lines, ${mode}: 0.5 pt inside, 2.25 pt around`, String(widths) === ".5pt solid,2.25pt solid", widths);
      ({ d, fresh } = await put("real-word-list", mode, SOURCE));
      const gaps = fresh("li").map((li) => css(li).marginTop + " " + css(li).marginBottom);
      t.ok(`Word list copied by itself, ${mode}: no gap between items`, gaps.length === 8 && gaps.slice(0, -1).every((g) => g === "0px 0px"), gaps);
      ({ d, fresh } = await put("real-word-document", mode, SOURCE));
      const [img] = fresh("img");
      t.ok(`Word picture, ${mode}: JPEG bytes are called image/jpeg and shown`, /^data:image\/jpeg;base64,\/9j\//.test(img.getAttribute("src"))
        && img.naturalWidth > 0, [img.getAttribute("src").slice(0, 40), img.naturalWidth]);
    }

    const ITEM = `<ul><li>one</li><li style="${BLUE}">alpha beta</li></ul>`;
    for (const [where, source] of [["cell", NARROW], ["list item", ITEM]]) {
      const own = (d) => d.body.setAttribute("text", "#203040");
      let { win, d } = await put("real-word-text", "keep", source, own);
      const colors = () => ["Opening", "redtext", "alpha"].map((text) => css(holding(d, text)).color).join(" ");
      t.ok(`text without a colour in a ${where}, keep: the text colour of the message`, colors() === "rgb(32, 48, 64) rgb(192, 0, 0) rgb(31, 73, 125)", colors());
      d.body.removeAttribute("text");
      ({ win, d } = await put("real-word-text", "merge", source, own));
      t.ok(`text without a colour in a ${where}, merge: the colour of the place`, colors() === "rgb(31, 73, 125) rgb(31, 73, 125) rgb(31, 73, 125)", colors());
      d.body.removeAttribute("text");
    }

    const sheet = await put("real-excel-range", "keep", "<p>alpha beta</p>");
    const black = sheet.fresh("td").filter((c) => /[^-]color: #000000/.test(" " + c.getAttribute("style"))).length;
    t.ok("Excel's fixed black is not written: the text has the colour of the message, on a fill its own", black === 0
      && css(holding(sheet.d, "BR-003")).color === css(sheet.d.body).color && css(holding(sheet.d, "Pieces")).color === "rgb(255, 255, 255)", black);

    for (const mode of ["keep", "merge"]) {
      const { fresh } = await put("real-word-table", mode, NARROW);
      const is = shares([...fresh("table")[0].rows[0].cells]), should = [113, 170, 94, 132].map((w) => w / 509);
      t.ok(`Word table in a narrow cell, ${mode}: its columns keep their shares`, near(is, should), `${round(should)} -> ${round(is)}`);
      let size;
      // A window in which the grown table has room: 807 px in 11 pt are 954 px in 13 pt.
      const range = await put("real-excel-range", mode, `<p style="${BLUE}">alpha beta</p>`, async (doc) => {
        const chrome = doc.defaultView.browsingContext.topChromeWindow;
        size = [chrome.outerWidth, chrome.outerHeight];
        chrome.resizeTo(1300, 900);
        await waitFor(() => doc.body.getBoundingClientRect().width > 960, "a wider window", 4000, 50);
      });
      const now = shares([...range.fresh("table")[0].rows[1].cells]), wide = [176, 161, 59, 73, 66, 103, 88, 81].map((w) => w / 807);
      t.ok(`Excel range in larger text, ${mode}: its columns keep their shares`, near(now, wide), `${round(wide)} -> ${round(now)}`);
      // The next windows open in the size of this one.
      range.win.resizeTo(...size);
      await sleep(300);
    }
  });

  // The message names no size: the text gets the one that the program shows, and the columns grow with it,
  // as far as the place is wide.
  await step("merge into a message without a size of its own", async () => {
    const inside = (el) => ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"]
      .reduce((rest, side) => rest - parseFloat(css(el)[side]), el.getBoundingClientRect().width);
    const cases = [
      ["real-word-table", "<p>alpha beta</p>", 517, [113, 170, 94, 132], (d) => d.body],
      ["real-excel-range", "<p>alpha beta</p>", 807, [176, 161, 59, 73, 66, 103, 88, 81], (d) => d.body],
      ["real-word-table", '<table border="1" cellspacing="0" cellpadding="8" width="560"><tbody><tr><td>alpha beta</td></tr></tbody></table>', 517, [113, 170, 94, 132],
        (d) => d.querySelector("td")],
    ];
    for (const [name, source, own, columns, place] of cases) {
      let room = 0;
      const { win, d, fresh } = await put(name, "merge", source, async (doc) => {
        // A window too narrow for the Excel range in the size of this text.
        const chrome = doc.defaultView.browsingContext.topChromeWindow;
        chrome.resizeTo(888, chrome.outerHeight);
        await waitFor(() => Math.abs(doc.defaultView.innerWidth - 874) <= 20, "the narrower window", 4000, 50);
        room = inside(place(doc));
      });
      const pt = parseFloat(css(d.body).fontSize) * 0.75, [table] = fresh("table"), at = `${name} in ${place(d).nodeName}, merge`;
      if (name === "real-excel-range") t.ok(`${at}: the place is narrower than the grown table`, room < (own * pt) / 11, room);
      // In 11 pt or less no column has to grow, and nothing below would show that one does.
      t.ok(`${at}: the program shows text in more than 11 pt`, pt > 11, pt);
      const free = (own * pt) / 11, should = Math.max(own, Math.min(free, room)), is = table.getBoundingClientRect().width;
      t.ok(`${at}: ${own} px grow to ${Math.round(free)} px for ${pt} pt, at most to the ${Math.round(room)} px of the place`, Math.abs(is - should) <= 4, is);
      t.ok(`${at}: nothing runs out of the place`, own > room || is <= room + 1, { is, room });
      const row = name === "real-excel-range" ? 1 : 0, sum = columns.reduce((a, b) => a + b, 0);
      const now = shares([...table.rows[row].cells]), wide = columns.map((w) => w / sum);
      t.ok(`${at}: the columns keep their shares`, near(now, wide), `${round(wide)} -> ${round(now)}`);
      t.ok(`${at}: no size is written, one undo step`, !/font-size/.test(table.outerHTML) && countUndo(win).n === 1);
    }
  });

  await step("merge in larger text than the place has room for", async () => {
    let room = 0;
    const { fresh } = await put("real-excel-range", "merge", `<table border="0" cellspacing="0" cellpadding="0" width="850"><tbody><tr><td style="${BLUE}">alpha beta</td></tr></tbody></table>`,
      (d) => { room = d.querySelector("td").getBoundingClientRect().width; });
    const own = [176, 161, 59, 73, 66, 103, 88, 81], [table] = fresh("table");
    const cols = fresh("col").map((c) => Number(c.getAttribute("width"))), sum = cols.reduce((a, b) => a + b, 0);
    t.ok(`Excel range, 807 px, merge into 13 pt in a cell of ${room} px: the columns together have that width`, room === 850 && sum <= room && sum > room - 8, sum);
    t.ok("and the shares that Excel gave them", near(cols.map((w) => w / sum), own.map((w) => w / 807)), cols);
    t.ok("and the table stays in the cell", table.getBoundingClientRect().width <= room + 1, table.getBoundingClientRect().width);
  });

  // ---- a mail that Outlook wrote, copied from the reading window: the selection alone, without its style sheet ----
  await step("lists and tables of an Outlook mail", async () => {
    const lists = await read("real-outlook-lists.html"), tables = await read("real-outlook-tables.html");
    const cut = (text, from, to) => text.slice(text.indexOf(from), text.lastIndexOf(to) + to.length);
    const plainOf = (h) => h.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ");
    const list = cut(lists, "<ol", "</ol>"), table = cut(tables, "<table", "</table>");
    const own = "<ol><li>one<ul><li>nested</li></ul></li></ol>";
    for (const mode of ["keep", "merge"]) {
      let { win, d, fresh } = await put({ html: list, plain: plainOf(list) }, mode, `${own}<p>alpha beta</p>`);
      const textLeft = (el) => { const r = d.createRange(); r.selectNodeContents(el); return Math.round(r.getClientRects()[0].left); };
      const nested = textLeft(d.querySelector("ul li")), items = fresh("li");
      const looks = items.map((li) => css(li).listStyleType);
      t.ok(`Outlook lists, ${mode}: every item with its own mark`, String(looks)
        === "decimal,decimal,decimal,disc,disc,decimal,lower-alpha,lower-roman,lower-alpha,decimal,circle", looks);
      t.ok(`Outlook lists, ${mode}: the bullet below a number stands one level in, in the item before it`, textLeft(items.at(-1)) === nested
        && items.at(-1).parentNode.parentNode.nodeName === "LI" && !items.at(-1).style.marginLeft, [textLeft(items.at(-1)), nested]);
      t.ok(`Outlook lists, ${mode}: no list directly in a list, one undo step`, !fresh("ol > ol, ol > ul, ul > ol, ul > ul").length && countUndo(win).n === 1);
      eml.push(await sendLaterTo(win, `paste-outlook-lists-${mode}`));
      // The list commands know the level; pasted into an item of another list the bullet keeps its mark.
      ({ win, d } = await put({ html: list, plain: plainOf(list) }, mode, `${own}<p>alpha beta</p>`));
      for (const [id, wants] of [["list.outdent", "decimal,1"], ["list.indent", "circle,2"], ["list.outdent", "decimal,1"]]) {
        const last = () => [...d.querySelectorAll("li")].find((li) => /^a bullet below/.test(li.textContent.trim()));
        const from = html(win);
        caretAt(d, "a bullet below", 1);
        const out = await run(win, id);
        await sleep(150);
        let depth = 0;
        for (let n = last()?.parentNode; n && n !== d.body; n = n.parentNode) depth += Number(/^[OU]L$/.test(n.nodeName));
        t.ok(`Outlook lists, ${mode}: ${id} on that bullet`, out.ok && html(win) !== from && `${last() && css(last()).listStyleType},${depth}` === wants, [out, last() && css(last()).listStyleType, depth, html(win).slice(-500)]);
      }
      ({ win, d, fresh } = await put({ html: list, plain: plainOf(list) }, mode, "<ol><li>alpha beta</li></ol>"));
      const inItem = fresh("li").find((li) => /^a bullet below/.test(li.textContent.trim()));
      t.ok(`Outlook lists, ${mode}, into an item of a list: the bullet keeps its mark and its level`, css(inItem).listStyleType === "circle"
        && inItem.parentNode.parentNode.nodeName === "LI" && countUndo(win).n === 1, [css(inItem).listStyleType, html(win).slice(-500)]);
      ({ win, d, fresh } = await put({ html: table, plain: plainOf(table) }, mode, SOURCE));
      const [first] = fresh("table"), widths = [...first.rows[0].cells].map((c) => Math.round(c.getBoundingClientRect().width));
      t.ok(`Outlook tables, ${mode}: 3 tables, merged cells, the columns of 110 pt`, fresh("table").length === 3 && first.querySelectorAll("[colspan='2'], [rowspan='2']").length === 2
        && widths.every((w) => Math.abs(w - 147) <= 3), widths);
      eml.push(await sendLaterTo(win, `paste-outlook-tables-${mode}`));
    }
  });

  await step("list items: margins in em and %, a list below a coloured item", async () => {
    const left = (d, text) => { const r = d.createRange(); r.selectNodeContents(holding(d, text)); return r.getClientRects()[0].left; };
    // Without a style sheet such a clip is left to the mail program in "keep".
    const web = (h) => ({ html: `<style>p { margin: 0 }</style>${h}`, plain: "x" });
    for (const mode of ["keep", "merge"]) {
      const rows = '<li>none</li><li style="margin-left: 2em">two em</li><li style="margin-left: 10%">per cent</li>';
      let { win, d } = await put(web(`<ul style="font-size: 12pt">${rows}</ul>`), mode, SOURCE);
      const width = d.querySelector("ul").getBoundingClientRect().width - 40;
      const is = ["two em", "per cent"].map((text) => left(d, text) - left(d, "none"));
      t.ok(`list items, ${mode}: 2em of 12pt are 32 px, 10 % are those of the width there`, Math.abs(is[0] - 32) < 1 && Math.abs(is[1] - width / 10) < 1, { is, width });
      t.ok(`list items, ${mode}: one undo step`, countUndo(win).n === 1);
      ({ d } = await put(web('<ol><ul type="circle"><li>none</li><li style="margin-left: 2em">two em</li></ul></ol>'), mode, SOURCE));
      t.ok(`list items, ${mode}: a list directly in a list keeps the margin of its item too`, Math.abs(left(d, "two em") - left(d, "none") - 32) < 1, left(d, "two em") - left(d, "none"));
    }
    const { win, d } = await put(web('<ol><li>one</li><li style="color: #c00000">two</li><ul><li>below</li></ul><li>three</li></ol>'), "keep", "<p>alpha beta</p>");
    const looks = await asWritten(d, () => ["one", "two", "below", "three"].map((text) => css(holding(d, text)).color === css(d.body).color ? "default" : css(holding(d, text)).color));
    t.ok("a list below a red item: only the item is red", String(looks) === "default,rgb(192, 0, 0),default,default" && holding(d, "below").closest("ol li") !== null, looks);
    t.ok("a list below a red item: one undo step", countUndo(win).n === 1);
  });

  // ---- a table without lines, and the widths of tables that are not from Word or Excel ----
  await step("Outlook tables without lines, as a web mail hands them on", async () => {
    const text = await read("real-outlook-tables.html");
    const bare = text.slice(text.indexOf("<table"), text.lastIndexOf("</table>") + 8).replace(/ class="Mso\w+"/g, "").replace(/border(?:-\w+)*:(?!collapse)[^;"]*;/g, "");
    for (const mode of ["keep", "merge"]) {
      const { win, fresh } = await put({ html: bare, plain: "x" }, mode, SOURCE);
      const [first] = fresh("table"), widths = [...first?.rows[0].cells ?? []].map((c) => Math.round(c.getBoundingClientRect().width));
      t.ok(`Outlook tables without lines, ${mode}: the columns of 110 pt, one undo step`, widths.length === 3 && widths.every((w) => Math.abs(w - 147) <= 1) && countUndo(win).n === 1, widths);
    }
  });

  await step("a table that says less than its cells stays in its place", async () => {
    const cell = (w) => `<td width=${w} style='font-size:10.0pt'>some words in it</td>`;
    for (const [what, table, shown] of [
      ["200 for 2 x 200", `<table class=MsoNormalTable width=200><tr>${cell(200)}${cell(200)}</tr></table>`, 400],
      ["500 for 2 x 400", `<table class=MsoNormalTable width=500><tr>${cell(400)}${cell(400)}</tr></table>`, 700],
      ["rows of 500 that need 800", `<table class=MsoNormalTable><tr>${cell(100)}${cell(400)}</tr><tr>${cell(400)}${cell(100)}</tr></table>`, 700],
    ]) {
      const { fresh } = await put({ html: `<html><head><meta name=ProgId content=Word.Document></head><body><!--StartFragment-->${table}<!--EndFragment--></body></html>`, plain: "x" },
        "merge", '<div style="width: 700px; font-size: 20pt"><p>alpha beta</p></div>');
      const width = Math.round(fresh("table")[0].getBoundingClientRect().width);
      t.ok(`${what}, merge from 10 pt into 20 pt in 700 px: ${shown} px`, width === shown, width);
    }
  });

  await step("Word tables without lines, whole clip", async () => {
    const clip = { html: await read("made-word-tables.html"), plain: "Two tables\nName\tRole\n\nRuled\tBare" };
    for (const mode of ["keep", "merge"]) {
      const { win, d, fresh } = await put(clip, mode, SOURCE);
      const at = `Word tables without lines, ${mode}`;
      const warnings = await csEval(win, "return CS.paste.run(arg.clip, {window, mode: arg.mode, lists: 'real', keepUrls: [], target: arg.target}).warnings.map((w) => w.id)",
        { clip, mode, target: mode === "merge" ? TARGET : undefined });
      t.ok(at + ": every step of the engine ran", !warnings.length, warnings);
      const cells = fresh("td");
      t.ok(at + ": 2 tables, 4 cells", fresh("table").length === 2 && cells.length === 4, [fresh("table").length, cells.length]);
      const looks = await asWritten(d, () => [seen(d, "Name"), seen(d, "Role")]);
      const should = mode === "keep" ? ["Calibri|11|bold||default|rgb(217, 217, 217)", "Calibri|11|||rgb(192, 0, 0)|"]
        : ["Georgia|13|bold||rgb(31, 73, 125)|rgb(217, 217, 217)", "Georgia|13|||rgb(31, 73, 125)|"];
      t.ok(at + ": fonts, sizes, colours and the fill", String(looks) === String(should), looks);
      // In the style: border="1" of the table, which the clip brings, still draws the line of the program.
      const lines = cells.map((c) => /border[^;]*solid/.test(c.getAttribute("style")));
      t.ok(at + ": only the cell with lines has them in its style",String(lines) === "false,false,true,false", cells.map((c) => c.getAttribute("style")));
    }
  });

  await step("a web table of fixed width keeps it in merge", async () => {
    const web = "<table width=\"600\" style=\"font-size: 10pt\"><tr><td width=\"200\">one</td><td width=\"400\">two two two</td></tr></table>";
    const { fresh } = await put({ html: web, plain: "one\ttwo two two" }, "merge", SOURCE);
    const [table] = fresh("table");
    const is = [table, ...table.rows[0].cells].map((e) => e.getAttribute("width"));
    const shown = Math.round(table.getBoundingClientRect().width);
    t.ok("web table of 600 px in 10 pt, merge into 13 pt: 600 px, cells 200 and 400", String(is) === "600,200,400" && shown === 600, { is, shown });
  });

  // A known limit (docs/paste.md): the default colour of a message cannot be written as a value.
  await step("text without a colour, message without a text colour", async () => {
    for (const [where, source] of [["cell", NARROW], ["list item", `<ul><li>one</li><li style="${BLUE}">alpha beta</li></ul>`]]) {
      const { d } = await put("real-word-text", "keep", source);
      t.ok(`message without a text colour of its own (${where})`, !d.body.hasAttribute("text") && !/(^|[\s;])color\s*:/.test(d.body.getAttribute("style") || ""), d.body.getAttribute("style"));
      const colors = ["Opening", "redtext", "alpha"].map((text) => css(holding(d, text)).color).join(" ");
      t.ok(`text without a colour in a ${where}, keep, message without a text colour: the colour of the place (known limit)`,
        colors === "rgb(31, 73, 125) rgb(192, 0, 0) rgb(31, 73, 125)", colors);
    }
    const { d } = await put("real-excel-range", "keep", NARROW);
    const black = css(holding(d, "BR-003")).color;
    t.ok("Excel's black in such a cell stays black (known limit)", black === "rgb(0, 0, 0)", black);
  });

  // ---- no stored message holds a local address ----
  await step("stored messages", async () => {
    const bad = eml.map((entry) => entry.path ?? entry).filter((path) => /file:|\btester\b/i.test(readBinary(path).replace(/=\r?\n/g, "")));
    t.ok(`no file: address in any of the ${eml.length} stored messages`, eml.length > 15 && !bad.length, bad);
  });
  return t.result({ eml });
}
