/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* eslint-disable no-undef, no-unused-vars */
// The command layer: font.strike, font.size and para.space. For each: typing, undo and redo (U),
// the selection (C), the stored message (M, linted by run.py) and a reply (L); the refusals; the
// message interface and the state reader.
async function suite() {
  const t = checker(), eml = [];
  const run = (win, id, args) => csEval(win, "return CS.commands.run(arg.id, arg.args)", { id, args });
  const state = (win) => csEval(win, "return CS.state.read()");
  const html = (win) => editorDoc(win).body.innerHTML;
  const steps = (win) => countUndo(win).n;
  const undo = async (win) => { cmd(win, "cmd_undo"); await sleep(50); };
  const redo = async (win) => { cmd(win, "cmd_redo"); await sleep(50); };
  const picked = (win) => editorDoc(win).defaultView.getSelection().toString();
  const lastCaret = (win) => { const d = editorDoc(win); const p = d.body.querySelector("p"); d.defaultView.getSelection().collapse(p, p.childNodes.length - (p.lastChild && p.lastChild.nodeName === "BR" ? 1 : 0)); };

  const COMMANDS = [
    { id: "font.strike", args: {}, changed: (b) => /<span style="text-decoration: line-through">beta<\/span>/.test(b), state: ["strike", true] },
    { id: "font.size", args: { pt: 14 }, changed: (b) => /<span style="font-size: 14pt">beta<\/span>/.test(b), state: ["sizePt", 14] },
    { id: "para.space", args: { beforePt: 6, afterPt: 12 }, changed: (b) => /<p style="margin-top: 6pt; margin-bottom: 12pt">/.test(b), state: ["spaceAfterPt", 12] },
  ];
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "")); }
  };

  for (const c of COMMANDS) {
    // U and C: type, command, type; one undo step per command; redo; typing after undo
    await step(c.id + " U", async () => {
      const win = await freshWin(), d = editorDoc(win);
      win.document.getElementById("messageEditor").focus();
      typeText(win, "alpha beta gamma");
      await sleep(80);
      const h0 = html(win);
      const n0 = steps(win);
      selText(d, "beta", "beta");
      const r = await run(win, c.id, c.args);
      await sleep(80);
      const h1 = html(win);
      t.ok(c.id + " U ok", r.ok && r.steps === 1 && !r.error, r);
      t.ok(c.id + " U output", c.changed(h1), h1);
      t.ok(c.id + " C selection on the same text", picked(win) === "beta", picked(win));
      const s = await state(win);
      t.ok(c.id + " state " + c.state[0], s[c.state[0]] === c.state[1], s);
      await undo(win);
      t.ok(c.id + " U undo", html(win) === h0, sdiff(h0, html(win)));
      t.ok(c.id + " U selection after undo", picked(win) === "beta", picked(win));
      await redo(win);
      t.ok(c.id + " U redo", html(win) === h1, sdiff(h1, html(win)));
      t.ok(c.id + " U one undo step", steps(win) === n0 + 1, { before: n0, after: steps(win) });
      lastCaret(win);
      typeText(win, " delta");
      await sleep(80);
      const h2 = html(win);
      t.ok(c.id + " U typing after the command", d.body.textContent.replace(/\u00a0/g, " ").includes("gamma delta"), h2);
      await undo(win);
      t.ok(c.id + " U undo of the typing", html(win) === h1, sdiff(h1, html(win)));
      await undo(win);
      t.ok(c.id + " U undo of the command", html(win) === h0, sdiff(h0, html(win)));
      lastCaret(win);
      typeText(win, " after");
      await sleep(80);
      t.ok(c.id + " U typing after undo", d.body.textContent.replace(/\u00a0/g, " ").includes("gamma after"), html(win));
      await undo(win);
      t.ok(c.id + " U undo after that", html(win) === h0, sdiff(h0, html(win)));
    });

    // M: send later, read the stored source, lint it
    await step(c.id + " M", async () => {
      closeAll();
      await sleep(300);
      const win = await openCompose({ to: "sam@example.org", subject: "command " + c.id }), d = editorDoc(win);
      await commandsReady(win);
      win.document.getElementById("messageEditor").focus();
      typeText(win, "alpha beta gamma\nsecond line");
      await sleep(80);
      selText(d, "beta", "beta");
      const r = await run(win, c.id, c.args);
      await sleep(80);
      t.ok(c.id + " M command", r.ok && c.changed(html(win)), [r, html(win)]);
      const path = await sendLaterTo(win, "command-" + c.id.replace(".", "-"));
      eml.push(path);
      t.ok(c.id + " M stored", !!path, path);
    });

    // L: in a reply to test/fixtures/reply.eml
    await step(c.id + " L", async () => {
      closeAll();
      await sleep(300);
      const win = await openFromHdr(Ci.nsIMsgCompType.Reply, await fixtureMessage("reply.eml"), "id2"), d = editorDoc(win);
      await commandsReady(win);
      ownText(d, "<p>alpha beta gamma</p>", "top");
      clearUndo(win);
      await sleep(80);
      const guard = quoteGuard(d), parts = () => [guard.prefix.outerHTML, guard.quote.outerHTML, guard.signature.outerHTML].join("");
      const q0 = parts(), h0 = html(win);
      selText(d, "beta", "beta");
      const r = await run(win, c.id, c.args);
      await sleep(80);
      t.ok(c.id + " L command", r.ok && c.changed(html(win)), [r, html(win).slice(0, 300)]);
      t.ok(c.id + " L prefix, quote, signature byte-equal", parts() === q0, sdiff(q0, parts()));
      await undo(win);
      t.ok(c.id + " L after undo byte-equal", parts() === q0 && html(win) === h0, sdiff(h0, html(win)));
      await redo(win);

      // the refusals in the same window
      const n = steps(win), before = html(win);
      caretAt(d, "Is the shed", 3);
      let f = await run(win, c.id, c.args);
      const inside = await state(win);
      const after = html(win), m = steps(win);
      t.ok(c.id + " fence: caret in the quote", !f.ok && f.error === "fence" && after === before && m === n, { f, n, m });
      t.ok(c.id + " state inFence", inside.inFence === true, inside);
      caretAt(d, "Sam wrote", 2);
      f = await run(win, c.id, c.args);
      t.ok(c.id + " fence: caret in the prefix", !f.ok && f.error === "fence" && html(win) === before, f);
      const s = d.defaultView.getSelection();
      s.selectAllChildren(guard.quote);
      f = await run(win, c.id, c.args);
      t.ok(c.id + " fence: selection of the quote only is refused", !f.ok && f.error === "fence" && f.steps === 0 && html(win) === before, f);
      await undo(win); // the command made above, so that there is something to change again
      // from own text into the quote, drawn both ways; everything; up to the quote but not into it
      for (const [name, pick, notice] of [
        ["ending in the quote", () => s.setBaseAndExtent(...at(d, "alpha", 0), ...at(d, "Is the shed", 4)), "fence"],
        ["drawn from the quote back", () => s.setBaseAndExtent(...at(d, "Is the shed", 4), ...at(d, "alpha", 0)), "fence"],
        ["of everything", () => s.selectAllChildren(d.body), "fence"],
        ["ending at the start of the prefix", () => s.setBaseAndExtent(...at(d, "alpha", 0), guard.prefix, 0), null],
      ]) {
        pick();
        await sleep(40);
        const picked0 = selStr(d);
        f = await run(win, c.id, c.args);
        await sleep(80);
        t.ok(c.id + " fence: selection " + name + " changes the own text", f.ok && f.steps === 1 && f.notice === notice && html(win) !== h0, [f, html(win).slice(0, 300)]);
        t.ok(c.id + " fence: selection " + name + " leaves the quote", parts() === q0, sdiff(q0, parts()));
        await undo(win);
        t.ok(c.id + " fence: selection " + name + ", undo", html(win) === h0, sdiff(h0, html(win)));
        t.ok(c.id + " fence: selection " + name + ", the user's own is back", selStr(d) === picked0, [picked0, selStr(d)]);
      }
      // own text above and below the quote: both, one step each
      guard.quote.insertAdjacentHTML("afterend", "<p>gamma delta</p>");
      clearUndo(win);
      const h2 = html(win);
      s.selectAllChildren(d.body);
      f = await run(win, c.id, c.args);
      await sleep(80);
      const made = [d.body.firstElementChild, guard.quote.nextElementSibling].every((el) => /style=/.test(el.outerHTML));
      t.ok(c.id + " fence: own text on both sides", f.ok && f.steps === 2 && f.notice === "fence" && made && parts() === q0 && steps(win) === 2, [f, html(win).slice(0, 300)]);
      while (editorOf(win).canUndo) await undo(win);
      t.ok(c.id + " fence: own text on both sides, undo", html(win) === h2, sdiff(h2, html(win)));
      guard.quote.nextElementSibling.remove();
      clearUndo(win);
      selText(d, "beta", "beta");
      await run(win, c.id, c.args); // for the stored message
      await sleep(80);
      const path = await sendLaterTo(win, "reply-" + c.id.replace(".", "-"));
      eml.push(path);
    });

    // plain-text window
    await step(c.id + " plain", async () => {
      const win = await freshWin({ plain: true }), d = editorDoc(win);
      win.document.getElementById("messageEditor").focus();
      typeText(win, "alpha beta");
      await sleep(80);
      clearUndo(win); // redo in a plain-text window does not bring typed text back: not counted by countUndo
      const before = html(win);
      selText(d, "beta", "beta");
      const r = await run(win, c.id, c.args);
      t.ok(c.id + " plain-text window is refused", !r.ok && r.error === "plain-text" && /beta/.test(before) && html(win) === before && !editorOf(win).canUndo, { r, before, after: html(win) });
      t.ok(c.id + " state plainText", (await state(win)).plainText === true);
      d.body.style.width = ""; // as in a window with the wrap length 0
      selText(d, "beta", "beta");
      const w = await run(win, c.id, c.args);
      t.ok(c.id + " plain-text window without a wrap width is refused", !w.ok && w.error === "plain-text", w);
    });
  }

  // N: font.strike leaves the native commands as they were
  await step("font.strike N", async () => {
    const win = await freshWin(), d = editorDoc(win), b = d.body;
    const editor = win.document.getElementById("messageEditor");
    const native = async () => {
      b.innerHTML = "<p>abc def ghi</p>";
      clearUndo(win);
      selText(d, "def", "def");
      cmd(win, "cmd_bold");
      const p = Cu.createCommandParams();
      p.setStringValue("state_attribute", "#ff0000");
      editor.commandManager.doCommand("cmd_fontColor", p, editor.contentWindow);
      await sleep(50);
      return b.innerHTML;
    };
    const css = () => csEval(win, "return document.queryCommandState('styleWithCSS')");
    const first = await native(), mode = await css();
    b.innerHTML = "<p>abc def ghi</p>";
    selText(d, "abc", "abc");
    const r = await run(win, "font.strike", {});
    const second = await native();
    t.ok("font.strike N command", r.ok, r);
    t.ok("font.strike N native bold and colour change the text", first !== "<p>abc def ghi</p>" && /<b>|<strong>/.test(first) && /ff0000/i.test(first), first);
    t.ok("font.strike N same HTML before and after", first === second, sdiff(first, second));
    t.ok("font.strike N styleWithCSS restored", (await css()) === mode, { mode, now: await css() });
  });

  // font.size: collapsed caret, several blocks, inline elements, cells, lists
  const sizeCase = async (name, fixture, select, check) => step("font.size " + name, async () => {
    const win = await freshWin(), d = editorDoc(win), b = d.body;
    b.innerHTML = fixture;
    clearUndo(win);
    select(d);
    const h0 = html(win), text = picked(win);
    const r = await run(win, "font.size", { pt: 14 });
    await sleep(80);
    const h1 = html(win);
    check(h1, d, text, name);
    t.ok("font.size " + name + ": one step", r.ok && r.steps === 1 && steps(win) === 1, [r, h1]);
    await undo(win);
    t.ok("font.size " + name + ": undo", html(win) === h0, sdiff(h0, html(win)));
    await redo(win);
    t.ok("font.size " + name + ": redo", html(win) === h1, sdiff(h1, html(win)));
  });
  const S = (x) => "<span style=\"font-size: 14pt\">" + x + "</span>";
  const output = (want) => (got, d, text, name) => {
    t.ok("font.size " + name + ": output", got === want, sdiff(want, got));
    t.ok("font.size " + name + ": same text selected", d.defaultView.getSelection().toString().replace(/\s/g, "") === text.replace(/\s/g, ""), [text, d.defaultView.getSelection().toString()]);
  };
  await sizeCase("across bold", "<p>ab<b>cd ef</b>gh</p>", (d) => selText(d, "ab", "cd"), output("<p>" + S("ab") + "<b>" + S("cd") + " ef</b>gh</p>"));
  await sizeCase("a span of its own", "<p>x <span style=\"color: #ff0000\">def</span> y</p>", (d) => selText(d, "def", "def"), output("<p>x <span style=\"color: #ff0000; font-size: 14pt\">def</span> y</p>"));
  await sizeCase("two paragraphs", "<p>one two</p><p>three four</p><p>five</p>", (d) => selText(d, "two", "three"), output("<p>one " + S("two") + "</p><p>" + S("three") + " four</p><p>five</p>"));
  await sizeCase("two cells", "<table border=\"1\"><tbody><tr><td>aa</td><td>bb</td></tr></tbody></table><p>z</p>", (d) => selText(d, "aa", "bb"), output("<table border=\"1\"><tbody><tr><td>" + S("aa") + "</td><td>" + S("bb") + "</td></tr></tbody></table><p>z</p>"));
  await sizeCase("in a list", "<ul><li>one</li><li>two</li></ul><p>z</p>", (d) => selText(d, "one", "two"), output("<ul><li>" + S("one") + "</li><li>" + S("two") + "</li></ul><p>z</p>"));
  await sizeCase("bare text line", "abc def<br>ghi<br>", (d) => selText(d, "def", "def"), output("abc " + S("def") + "<br>ghi<br>"));
  await sizeCase("white space between paragraphs", "<p>one two</p>\n<p>three four</p>", (d) => selText(d, "two", "three"), output("<p>one " + S("two") + "</p>\n<p>" + S("three") + " four</p>"));
  await sizeCase("last loose line", "abc<br>def ghi<br>", (d) => selText(d, "ghi", "ghi"), output("abc<br>def " + S("ghi") + "<br>"));
  for (const [name, fixture, at_, off] of [
    ["caret in the last loose line", "abc<br>def<br>", "def", 1],
    ["caret in an empty cell", "<table><tbody><tr><td>a</td><td><br></td></tr></tbody></table>", "td:last-child", 0],
    ["caret in an empty list item", "<ul><li>a</li><li><br></li></ul>", "li:last-child", 0],
    ["caret in an empty body", "", "body", 0],
    ["caret in a body with a line break only", "<br>", "body", 0],
    ["caret before two line breaks", "<p>abc<br><br></p>", "abc", 3],
    ["caret in the middle", "<p>abc def</p>", "def", 0],
    ["caret at the end", "<p>abc def</p>", "def", 3],
    ["caret in a coloured span", "<p><span style=\"color: #ff0000\">abc def</span></p>", "def", 0],
    ["caret in an empty paragraph", "<p>abc</p><p><br></p>", null, 0],
  ]) {
    await step("font.size " + name, async () => {
      const win = await freshWin(), d = editorDoc(win), b = d.body;
      win.document.getElementById("messageEditor").focus();
      b.innerHTML = fixture;
      clearUndo(win);
      if (/^(td|li|body)/.test(at_)) d.defaultView.getSelection().collapse(d.querySelector(at_), off);
      else if (at_) caretAt(d, at_, off);
      else d.defaultView.getSelection().collapse(b.lastChild, 0);
      const h0 = html(win);
      const r = await run(win, "font.size", { pt: 14 });
      t.ok("font.size " + name + ": command", r.ok && r.steps === 1, [r, html(win)]);
      typeText(win, "Qw");
      await sleep(80);
      const span = [...b.querySelectorAll("span")].find((x) => x.style.fontSize === "14pt");
      t.ok("font.size " + name + ": the typed text has the size", !!span && span.textContent === "Qw", html(win));
      if (name === "caret in a coloured span") t.ok("font.size " + name + ": and keeps the colour", !!span && !!span.parentNode.style && span.parentNode.style.color !== "", html(win));
      await undo(win); // the typing
      await undo(win); // the command
      t.ok("font.size " + name + ": two undo steps, one each", html(win) === h0 && !editorOf(win).canUndo, sdiff(h0, html(win)));
      t.ok("font.size " + name + ": undo", html(win) === h0, sdiff(h0, html(win)));
    });
  }

  // font.strike at a caret: on and off, always as a style of its own
  await step("font.strike caret", async () => {
    const win = await freshWin(), d = editorDoc(win), b = d.body, L = "<span style=\"text-decoration: line-through\">";
    win.document.getElementById("messageEditor").focus();
    for (const [name, fixture, off, want] of [
      ["in plain text", "<p>abc</p>", 1, "<p>a" + L + "Qw</span>bc</p>"],
      ["at the end of the paragraph", "<p>abc</p>", 3, "<p>abc" + L + "Qw</span></p>"],
      ["in struck text", "<p><s>abc</s></p>", 1, "<p><s>a</s>Qw" + L + "bc</span></p>"],
      ["behind struck bold", "<p>" + L + "<b>abc</b></span></p>", 3, "<p>" + L + "<b>abc</b></span><b>Qw</b></p>"],
    ]) {
      b.innerHTML = fixture;
      clearUndo(win);
      caretAt(d, "abc", off);
      const was = (await state(win)).strike, r = await run(win, "font.strike", {}), now = (await state(win)).strike;
      t.ok("font.strike caret " + name + ": one step, state follows", r.ok && r.steps === 1 && was !== now, [r, was, now]);
      typeText(win, "Qw");
      await sleep(80);
      t.ok("font.strike caret " + name + ": typed", html(win) === want, sdiff(want, html(win)));
      await undo(win);
      await undo(win);
      t.ok("font.strike caret " + name + ": two undo steps", html(win) === fixture && !editorOf(win).canUndo, html(win));
    }
    b.innerHTML = "<p>abc</p>";
    clearUndo(win);
    caretAt(d, "abc", 1);
    await run(win, "font.strike", {});
    await run(win, "font.strike", {});
    typeText(win, "Qw");
    await sleep(80);
    t.ok("font.strike caret twice is off again", html(win) === "<p>aQwbc</p>", html(win));
  });

  // Several ranges (Ctrl and drag): one step, the text between them stays; a quote between them makes two.
  await step("several ranges", async () => {
    const win = await freshWin(), d = editorDoc(win), b = d.body, s = d.defaultView.getSelection();
    const pick = (...texts) => {
      s.removeAllRanges();
      for (const text of texts) {
        const r = d.createRange();
        r.setStart(...at(d, text, 0));
        r.setEnd(...at(d, text, text.length));
        s.addRange(r);
      }
    };
    const shown = () => [...Array(s.rangeCount).keys()].map((i) => s.getRangeAt(i).toString()).join("|");
    const own = "<p>alpha one</p><p>beta two</p><table><tbody><tr><td>cell</td></tr></tbody></table><p>gamma three</p>", quote = "<blockquote type=\"cite\"><p>quoted</p></blockquote>";
    for (const [id, args] of [["font.bold"], ["font.size", { pt: 20 }], ["font.color", { color: "#ff0000" }], ["font.case", { mode: "upper" }], ["para.space", { beforePt: 3, afterPt: 3 }], ["para.align", { value: "center" }],
      ["para.lineSpacing", { multiple: 1.5 }], ["para.indentMore"], ["style.apply", { id: "heading1" }], ["style.apply", { id: "emphasis" }], ["box.apply", { fill: "#ffff00" }], ["list.bullets"], ["legal.apply", { level: 1 }]]) {
      b.innerHTML = own;
      clearUndo(win);
      pick("alpha", "gamma");
      const r = await run(win, id, args ?? {});
      await sleep(40);
      const after = html(win), n = steps(win), now = shown(), name = `${id} ${args?.id ?? ""} on two ranges`;
      t.ok(name + ": one step", r.ok && r.steps === 1 && n === 1, [r, n]);
      t.ok(name + ": what lies between stays, the selection too", after.includes(own.slice(own.indexOf("<p>beta"), own.indexOf("<p>gamma"))) && /^alpha.*gamma/i.test(now.replace("|", " ")) && s.rangeCount === 2, [now, after]);
      await undo(win);
      t.ok(name + ": undo", html(win) === own, sdiff(own, html(win)));
    }
    b.innerHTML = own.replace("<p>beta", quote + "<p>beta");
    clearUndo(win);
    pick("alpha", "gamma");
    const r = await run(win, "font.bold");
    t.ok("two ranges with a quote between: a step each, the quote stays", r.ok && r.steps === 2 && steps(win) === 2 && html(win).includes(quote), [r, html(win)]);
  });

  // A selected table that is deleted takes a right-aligned block with an id along, and leaves no line among others.
  await step("a deleted table on the right", async () => {
    const win = await freshWin(), d = editorDoc(win), b = d.body;
    const T = (x) => `<table border="1" width="100"><tbody><tr><td>${x}</td></tr></tbody></table>`;
    for (const [name, inside, pickAt, want] of [
      ["block with an id", `<div align="right" id="k">${T("a")}</div>`, 0, "<p>before</p><p>after</p>"],
      ["first of two", `<div align="right">${T("a")}${T("b")}</div>`, 0, `<p>before</p><div align="right">${T("b")}</div><p>after</p>`],
      ["second of two", `<div align="right">${T("a")}${T("b")}</div>`, 1, `<p>before</p><div align="right">${T("a")}</div><p>after</p>`],
    ]) {
      for (const key of ["Delete", "Backspace"]) {
        const before = `<p>before</p>${inside}<p>after</p>`;
        win.focus();
        b.innerHTML = before;
        clearUndo(win);
        d.defaultView.getSelection().setBaseAndExtent(b.children[1], pickAt, b.children[1], pickAt + 1);
        pressKey(win, key);
        await sleep(100);
        t.ok(`${key}, ${name}: no line is left`, html(win) === want, html(win));
        t.ok(`${key}, ${name}: one step`, steps(win) === 1, steps(win));
        await undo(win);
        t.ok(`${key}, ${name}: undo`, html(win) === before, html(win));
      }
    }
    // The block with an id: where the caret stands then. Where no paragraph of the writer's own is beside it, the
    // editor leaves its line; in a quote or a signature it does what it does by itself.
    const block = `<div align="right" id="k">${T("a")}</div>`, quote = "<blockquote type=\"cite\"><p>q</p></blockquote>", signature = "<div class=\"moz-signature\">-- <br>me</div>";
    for (const [name, before, want] of [
      ["text behind", `<p>before</p>${block}<p>after</p>`, "<p>before</p><p>Zafter</p>"],
      ["text before", `<p>before</p>${block}`, "<p>beforeZ</p>"],
      ["alone", block, "Z"],
      ["between a quote and a signature", quote + block + signature, `${quote}Z${signature}`],
      ["text before, a signature behind", `<p>before</p>${block}${signature}`, `<p>beforeZ</p>${signature}`],
      ["in a quote", `<p>before</p><blockquote type="cite"><p>q</p>${block}<p>r</p></blockquote>`, "<p>before</p><blockquote type=\"cite\"><p>q</p><div align=\"right\" id=\"k\">Z</div><p>r</p></blockquote>"],
      ["in a signature", `<p>before</p><div class="moz-signature">-- ${block}<p>me</p></div>`, "<p>before</p><div class=\"moz-signature\">-- <div align=\"right\" id=\"k\">Z</div><p>me</p></div>"],
    ]) {
      win.focus();
      b.innerHTML = before;
      clearUndo(win);
      const holder = b.querySelector("#k");
      d.defaultView.getSelection().setBaseAndExtent(holder, 0, holder, 1);
      pressKey(win, "Delete");
      await sleep(100);
      const n = steps(win);
      typeText(win, "Z");
      await sleep(60);
      t.ok(`Delete, block with an id, ${name}: one step, the writing goes on there`, n === 1 && html(win) === want, [n, html(win)]);
    }
  });

  // Delete and Backspace on, before, between and behind right-aligned tables: the editor is asked once, never again
  // and again, the caret stays where the writer puts it, one undo brings the start back. In a quote or a signature
  // the editor does what it does by itself.
  await step("Delete and Backspace at tables on the right", async () => {
    const win = await freshWin(), d = editorDoc(win), b = d.body, s = d.defaultView.getSelection();
    const T = (x) => `<table border="1" width="100"><tbody><tr><td>${x}</td></tr></tbody></table>`;
    const seat = (inside) => `<div align="right">${inside}</div>`, both = T("a") + T("b");
    const count = () => b.querySelectorAll("table").length;
    for (const [where, wrap] of [["own text", (x) => x], ["quote", (x) => `<blockquote type="cite">${x}</blockquote>`],
      ["signature", (x) => `<div class="moz-signature">${x}</div>`], ["forwarded message", (x) => `<div class="moz-forward-container">${x}</div>`],
      ["quote in the second table", (x) => x.replace("<td>b", "<td><blockquote type=\"cite\">q</blockquote>b")]]) {
      const page = (inside) => `<p>before</p>${wrap(seat(inside))}<p>after</p>`, start = page(both);
      const line = where === "own text" ? "" : "<br>"; // the line that the editor leaves
      let asked = 0;
      const press = async (pick, key) => {
        win.focus();
        b.innerHTML = start;
        clearUndo(win);
        pick(b.querySelector("div[align]"));
        asked = 0;
        const seen = () => { asked++; };
        d.addEventListener("beforeinput", seen, false);
        pressKey(win, key);
        await sleep(150);
        d.removeEventListener("beforeinput", seen, false);
      };
      for (const key of ["Delete", "Backspace"]) {
        for (const [i, left, typed] of [[0, line + T("b"), "Z" + T("b")], [1, T("a") + line, T("a") + "Z"]]) {
          const name = `${where}, ${key} on table ${i + 1} of 2`, pick = (h) => s.setBaseAndExtent(h, i, h, i + 1);
          await press(pick, key);
          t.ok(`${name}: it is gone`, html(win) === page(left), html(win));
          t.ok(`${name}: asked once`, asked === (where === "own text" ? 2 : 1), asked); // the door's own insert is the second
          t.ok(`${name}: one step`, steps(win) === 1, steps(win));
          await undo(win);
          t.ok(`${name}: undo`, html(win) === start, html(win));
          await press(pick, key);
          typeText(win, "Z");
          await sleep(50);
          t.ok(`${name}: a letter goes where it was`, html(win) === page(typed), html(win));
          await press(pick, key);
          s.collapse(...at(d, "after", 2));
          await sleep(150);
          typeText(win, "Z");
          await sleep(50);
          t.ok(`${name}: the caret can go elsewhere`, html(win) === page(left).replace("after", "afZter"), html(win));
        }
        const places = [["before the tables", (h) => s.collapse(h, 0)], ["between the tables", (h) => s.collapse(h, 1)], ["behind the tables", (h) => s.collapse(h, 2)],
          key === "Delete" ? ["at the end of the text before", () => s.collapse(...at(d, "before", 6))] : ["at the start of the text behind", () => s.collapse(...at(d, "after", 0))]];
        for (const [place, pick] of places) {
          const name = `${where}, ${key} ${place}`;
          await press(pick, key);
          const n = steps(win);
          t.ok(`${name}: asked once, both tables stay`, asked === 1 && count() === 2 && n <= 1, [asked, n, html(win)]);
          // Backspace changes nothing here, nor does Delete in the text before
          t.ok(`${name}: what is not deleted stays`, n === 1 || html(win) === start, html(win));
          if (n) await undo(win);
          t.ok(`${name}: undo`, html(win) === start, html(win));
          await press(pick, key);
          const pressed = b.textContent;
          typeText(win, "Z");
          await sleep(50);
          t.ok(`${name}: a letter is added, nothing goes`, count() === 2 && b.textContent.split("Z").length === 2 && b.textContent.replace("Z", "") === pressed, html(win));
        }
      }
    }
    // the door cannot change the block: the editor deletes the table, once
    b.innerHTML = `<p>before</p>${seat(both)}<p>after</p>`;
    clearUndo(win);
    await csEval(win, "CS.door.kept = CS.door.replace; CS.door.replace = () => ({ ok: false, error: \"not-applied\" });");
    let asked = 0;
    d.addEventListener("beforeinput", () => { asked++; }, false);
    s.setBaseAndExtent(b.children[1], 0, b.children[1], 1);
    pressKey(win, "Delete");
    await sleep(300);
    await csEval(win, "CS.door.replace = CS.door.kept; delete CS.door.kept;");
    t.ok("without the door: the editor deletes it, asked twice", html(win) === `<p>before</p>${seat(`<br>${T("b")}`)}<p>after</p>` && asked === 2, [asked, html(win)]);
    t.ok("without the door: one step", steps(win) === 1, steps(win));
  });

  // a table cell selection (one range around each cell): only those cells change
  await step("cell selection", async () => {
    const win = await freshWin(), d = editorDoc(win), b = d.body;
    const fixture = "<table border=\"1\"><tbody><tr><td><p>a</p></td><td><p>b</p></td></tr><tr><td><p>c</p></td><td><p>d</p></td></tr></tbody></table><p>z</p>";
    const pick = () => {
      const s = d.defaultView.getSelection();
      s.removeAllRanges();
      const rows = b.querySelector("table").rows;
      for (const cell of [rows[0].cells[0], rows[1].cells[1]]) {
        const r = d.createRange();
        r.selectNode(cell);
        s.addRange(r);
      }
    };
    const M = " style=\"margin-top: 3pt; margin-bottom: 3pt\"";
    for (const [id, args, want] of [
      ["font.size", { pt: 14 }, fixture.replace(">a<", "><span style=\"font-size: 14pt\">a</span><").replace(">d<", "><span style=\"font-size: 14pt\">d</span><")],
      ["para.space", { beforePt: 3, afterPt: 3 }, fixture.replace("<p>a", "<p" + M + ">a").replace("<p>d", "<p" + M + ">d")],
    ]) {
      b.innerHTML = fixture;
      clearUndo(win);
      pick();
      const r = await run(win, id, args);
      await sleep(80);
      t.ok(id + " cell selection: output", html(win) === want, [r, sdiff(want, html(win))]);
      t.ok(id + " cell selection: one step", r.ok && steps(win) === 1, [r, steps(win)]);
      await undo(win);
      t.ok(id + " cell selection: undo", html(win) === fixture, sdiff(fixture, html(win)));
    }
    b.innerHTML = "<p>a<img src=\"data:image/gif;base64,R0lGODlhAQABAAAAACw=\" width=\"5\">b</p>";
    clearUndo(win);
    const p = b.firstChild;
    d.defaultView.getSelection().setBaseAndExtent(p, 1, p, 2);
    const r = await run(win, "font.size", { pt: 14 });
    t.ok("font.size on a picture alone changes nothing", r.ok && r.steps === 0 && !editorOf(win).canUndo, r);
    t.ok("state: picture", (await state(win)).kind === "picture");
  });

  // para.space: several blocks in one call, a list, a cell, loose text
  await step("para.space blocks", async () => {
    const win = await freshWin(), d = editorDoc(win), b = d.body;
    const M = " style=\"margin-top: 6pt; margin-bottom: 0pt\"";
    for (const [name, fixture, from, to, want] of [
      ["two paragraphs", "<p>one</p><p>two</p><p>three</p>", "one", "two", "<p" + M + ">one</p><p" + M + ">two</p><p>three</p>"],
      ["list items", "<ul><li>one</li><li>two</li><li>three</li></ul>", "one", "two", "<ul><li" + M + ">one</li><li" + M + ">two</li><li>three</li></ul>"],
      ["paragraph in a cell", "<table border=\"1\"><tbody><tr><td><p>aa</p></td><td><p>bb</p></td></tr></tbody></table><p>z</p>", "aa", "aa", "<table border=\"1\"><tbody><tr><td><p" + M + ">aa</p></td><td><p>bb</p></td></tr></tbody></table><p>z</p>"],
    ]) {
      b.innerHTML = fixture;
      clearUndo(win);
      selText(d, from, to);
      const h0 = html(win), text = picked(win);
      const r = await run(win, "para.space", { beforePt: 6, afterPt: 0 });
      await sleep(80);
      t.ok("para.space " + name + ": output", html(win) === want, sdiff(want, html(win)));
      t.ok("para.space " + name + ": selection", picked(win) === text, [text, picked(win)]);
      t.ok("para.space " + name + ": one step", r.ok && steps(win) === 1, [r, steps(win)]);
      await undo(win);
      t.ok("para.space " + name + ": undo", html(win) === h0, sdiff(h0, html(win)));
    }
    // loose lines become paragraphs; a list item that only holds paragraphs gets no margin itself
    const N = (x) => "<p" + M + ">" + x + "</p>";
    for (const [name, fixture, pick, want] of [
      ["loose line", "loose text<br>", () => caretAt(d, "loose", 2), N("loose text")],
      ["one of three loose lines", "one<br>two <b>x</b><br>three<br>", () => caretAt(d, "two", 1), "one<br>" + N("two <b>x</b>") + "three<br>"],
      ["loose lines and an empty one", "one<br><br>two<br>", () => selText(d, "one", "two"), N("one") + "<br>" + N("two")],
      ["bare text in a cell", "<table><tbody><tr><td>aa</td><td>bb</td></tr></tbody></table>", () => caretAt(d, "aa", 1), "<table><tbody><tr><td>" + N("aa") + "</td><td>bb</td></tr></tbody></table>"],
      ["paragraph and a cell", "<p>aa</p><table><tbody><tr><td>bb</td></tr></tbody></table>", () => selText(d, "aa", "bb"), N("aa") + "<table><tbody><tr><td>" + N("bb") + "</td></tr></tbody></table>"],
      ["indented text", "<blockquote>aa</blockquote>", () => caretAt(d, "aa", 1), "<blockquote>" + N("aa") + "</blockquote>"],
      ["definition", "<dl><dt>t</dt><dd>aa</dd></dl>", () => caretAt(d, "aa", 1), "<dl><dt>t</dt><dd>" + N("aa") + "</dd></dl>"],
      ["list items that hold paragraphs", "<ul><li><p>one</p></li><li><p>two</p></li></ul>", () => selText(d, "one", "two"), "<ul><li>" + N("one") + "</li><li>" + N("two") + "</li></ul>"],
      ["end at the start of the next paragraph", "<p>one</p><p>two</p>", () => d.defaultView.getSelection().setBaseAndExtent(b.firstChild.firstChild, 0, b.lastChild, 0), N("one") + "<p>two</p>"],
    ]) {
      b.innerHTML = fixture;
      clearUndo(win);
      pick();
      const h0 = html(win), text = picked(win), r = await run(win, "para.space", { beforePt: 6, afterPt: 0 });
      await sleep(80);
      t.ok("para.space " + name + ": output", r.ok && r.steps === 1 && html(win) === want, [r, sdiff(want, html(win))]);
      t.ok("para.space " + name + ": selection", picked(win).replace(/\s/g, "") === text.replace(/\s/g, ""), [text, picked(win)]);
      await undo(win);
      t.ok("para.space " + name + ": undo", html(win) === h0 && !editorOf(win).canUndo, sdiff(h0, html(win)));
    }
    b.innerHTML = "<table><tbody><tr><td></td></tr></tbody></table>";
    clearUndo(win);
    d.defaultView.getSelection().collapse(b.querySelector("td"), 0);
    const none = await run(win, "para.space", { beforePt: 6, afterPt: 0 });
    t.ok("para.space where no paragraph can be made", !none.ok && none.error === "no-block" && !editorOf(win).canUndo, none);
    b.innerHTML = "<p>a</p><p>b</p>";
    caretAt(d, "b", 0);
    await sleep(80);
    d.defaultView.getSelection().removeAllRanges();
    b.firstChild.remove();
    await sleep(80);
    const stale = await run(win, "para.space", { beforePt: 6, afterPt: 0 });
    t.ok("a saved selection is not used after a change", !stale.ok && stale.error === "no-selection" && html(win) === "<p>b</p>", [stale, html(win)]);
    caretAt(d, "b", 0);
    let bad = await run(win, "para.space", { beforePt: -1, afterPt: 0 });
    t.ok("para.space bad argument", bad.error === "bad-argument", bad);
    bad = await run(win, "no.such", {});
    t.ok("unknown command", bad.error === "unknown-command", bad);
    b.innerHTML = "<p>a <b>b</b></p><p style=\"text-align: center\">c</p>";
    selText(d, "a", "c");
    const s = await state(win);
    t.ok("state: mixed values are null", s.bold === null && s.align === null && s.italic === false && s.block === "p", s);
    b.innerHTML = "<p style=\"font-family: Arial, sans-serif; font-size: 16px; line-height: 1.5\"><i><u><font color=\"#00ff00\">x</font></u></i></p>";
    caretAt(d, "x", 1);
    const v = await state(win);
    t.ok("state: declared values", v.fontName === "Arial" && v.sizePt === 12 && v.italic && v.underline && !v.strike && v.color === "#00ff00" && v.lineHeight.multiple === 1.5 && v.kind === "text", v);
    const look = async (fixture, text, want) => {
      b.innerHTML = fixture;
      caretAt(d, text, 1);
      const got = await state(win);
      t.ok("state: " + fixture.replace(/</g, "[").replace(/>/g, "]"), Object.entries(want).every(([k, x]) => got[k] === x), got);
    };
    await look("<p style=\"font-size: 10pt\"><span style=\"font-size: 1.5em\">x</span></p>", "x", { sizePt: 15, bold: false, color: "auto", highlight: "none" });
    await look("<h1>x</h1>", "x", { bold: true, block: "h1" });
    await look("<h1><span style=\"font-weight: normal\">x</span></h1>", "x", { bold: false });
    await look("<p align=\"center\"><s>x</s></p>", "x", { align: "center", strike: true, underline: false });
    await look("<table align=\"center\"><tbody><tr><td>x</td></tr></tbody></table>", "x", { align: "left", kind: "table" });
    b.innerHTML = "<p>abc</p>";
    caretAt(d, "abc", 1);
    cmd(win, "cmd_bold");
    const on = await state(win);
    t.ok("state: a format switched on at the caret", on.bold === true && on.italic === false, on);
  });

  // the message interface: the background page asks, the compose script answers
  await step("messages", async () => {
    const win = await freshWin(), d = editorDoc(win);
    d.body.innerHTML = "<p>alpha beta</p>";
    clearUndo(win);
    selText(d, "beta", "beta");
    const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
    const extension = ExtensionParent.GlobalManager.getExtension(ENV.addonId);
    await extension.wakeupBackground(); // the background page sleeps when idle
    await waitFor(() => [...extension.views].some((v) => v.viewType === "background"), "background page", 15000, 100);
    const view = [...extension.views].find((v) => v.viewType === "background");
    const mm = view.xulBrowser.messageManager;
    const answer = new Promise((resolve) => {
      const got = (m) => { mm.removeMessageListener("cs-e2e", got); resolve(m.data); };
      mm.addMessageListener("cs-e2e", got);
    });
    const script = "(async () => { try {"
      + " const b = content.wrappedJSObject.browser; const tabs = await b.tabs.query(Cu.cloneInto({}, content));"
      + " const tab = [...tabs].find((x) => x.type === 'messageCompose');"
      + " const run = await b.tabs.sendMessage(tab.id, Cu.cloneInto({ cs: 'run', id: 'font.strike' }, content));"
      + " const state = await b.tabs.sendMessage(tab.id, Cu.cloneInto({ cs: 'state' }, content));"
      + " sendAsyncMessage('cs-e2e', JSON.stringify({ run, state }));"
      + " } catch (e) { sendAsyncMessage('cs-e2e', JSON.stringify({ error: String(e) })); } })();";
    mm.loadFrameScript("data:application/javascript," + encodeURIComponent(script), false);
    const got = JSON.parse(await Promise.race([answer, sleep(15000).then(() => "{\"error\":\"no answer\"}")]));
    t.ok("messages: run", !!got.run && got.run.ok && got.run.steps === 1 && /line-through/.test(html(win)), got);
    t.ok("messages: state", !!got.state && got.state.strike === true && got.state.plainText === false, got);
  });

  closeAll();
  return t.result({ eml });
}
