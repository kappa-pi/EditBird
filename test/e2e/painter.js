/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* The format painter: the commands, the button's two ways, the mouse, Escape, quotes and a second
   compose window. Each painting is one undo step and undo and redo give the exact HTML back. */
/* eslint-disable no-undef, no-unused-vars */
async function suite() {
  const t = checker(), eml = [];
  await installAddon();
  const html = (win) => editorDoc(win).body.innerHTML.replace(/ _moz[\w-]*="[^"]*"/g, "");
  const run = (win, id, args) => csEval(win, "return await CS.commands.run(arg.id, arg.args)", { id, args });
  const mode = (win) => csEval(win, "return CS.paint.mode()");
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "")); }
  };
  const fixture = (win, source) => {
    editorDoc(win).body.innerHTML = source;
    clearUndo(win);
  };
  const same = (name, got, want) => t.ok(name, got === want, sdiff(want, got));
  const whole = (win, el) => {
    const d = editorDoc(win), range = d.createRange();
    range.selectNodeContents(el);
    const s = d.defaultView.getSelection();
    s.removeAllRanges();
    s.addRange(range);
  };
  const para = (win, n) => editorDoc(win).body.querySelectorAll("p")[n];
  // The left button goes down on an element, the selection is made, the button goes up.
  async function drag(win, el, select) {
    const d = editorDoc(win);
    mouse(d, "mousedown", el, 0, 1, 0);
    select();
    mouse(d, "mouseup", el, 0, 1, 0);
    await sleep(400);
  }
  // Runs `action`: one undo step, undo gives the message as it was, redo as it became.
  async function oneStep(win, name, action) {
    const before = html(win), u0 = countUndo(win).n;
    const answer = await action();
    await sleep(200);
    const after = html(win);
    t.ok(`${name}: one undo step`, countUndo(win).n - u0 === 1, [countUndo(win).n - u0, answer]);
    cmd(win, "cmd_undo");
    await sleep(60);
    same(`${name}: undo`, html(win), before);
    cmd(win, "cmd_redo");
    await sleep(60);
    same(`${name}: redo`, html(win), after);
    return { after, answer };
  }

  const SRC = '<p style="font-family: Georgia, serif; font-size: 14pt; color: #c00000"><b>alpha</b> beta</p>';
  const PLAIN = "<p>gamma delta</p>";
  const CENTRED = '<p style="text-align: center; margin: 12pt 0pt 12pt 36pt">epsilon zeta</p>';
  const SOURCE = SRC + PLAIN + CENTRED;
  const PICKED = "font-family: Georgia, 'Times New Roman', serif; font-size: 14pt; color: #c00000";

  await step("a word", async () => {
    const win = await freshWin();
    fixture(win, SOURCE);
    caretAt(editorDoc(win), "alpha", 2);
    const picked = await run(win, "painter.pick");
    t.ok("pick: answered, the message is unchanged", picked.ok && picked.notice === "painter-picked" && html(win) === SOURCE, [picked, html(win)]);
    const out = await oneStep(win, "paste formatting on a word", () => {
      selText(editorDoc(win), "delta", "delta");
      return run(win, "painter.apply");
    });
    t.ok("paste formatting on a word: the word stays selected", String(editorDoc(win).defaultView.getSelection()) === "delta",
      String(editorDoc(win).defaultView.getSelection()));
    same("paste formatting on a word: the HTML", out.after,
      `${SRC}<p>gamma <span style="${PICKED}"><b>delta</b></span></p>${CENTRED}`);
    eml.push(await sendLaterTo(win, "painter-word"));
  });

  await step("paragraphs", async () => {
    const win = await freshWin();
    fixture(win, SOURCE);
    caretAt(editorDoc(win), "alpha", 2);
    await run(win, "painter.pick");
    const out = await oneStep(win, "paste formatting over two paragraphs", () => {
      selText(editorDoc(win), "gamma", "zeta");
      return run(win, "painter.apply");
    });
    t.note("two paragraphs: " + out.after);
    t.ok("paste formatting over two paragraphs: both look like the source", [0, 1, 2].every((n) => {
      const s = editorDoc(win).defaultView.getComputedStyle(para(win, n));
      return ["left", "start"].includes(s.textAlign) && parseFloat(s.marginLeft) === 0;
    }), out.after);
    eml.push(await sendLaterTo(win, "painter-paragraphs"));
  });

  await step("plain onto centred", async () => {
    const win = await freshWin();
    fixture(win, SOURCE);
    caretAt(editorDoc(win), "gamma", 2);
    await run(win, "painter.pick");
    const out = await oneStep(win, "plain onto centred", () => {
      whole(win, para(win, 2));
      return run(win, "painter.apply");
    });
    t.note("plain onto centred: " + out.after);
    const s = editorDoc(win).defaultView.getComputedStyle(para(win, 2));
    t.ok("plain onto centred: left and not indented", ["left", "start"].includes(s.textAlign) && parseFloat(s.marginLeft) === 0,
      [s.textAlign, s.marginLeft, out.after]);
    eml.push(await sendLaterTo(win, "painter-plain"));
  });

  // The window has its own colours and its own font: none of them may reach the message.
  await step("both colour schemes", async () => {
    const SHEET = "<style>p.house { color: #1f4e79; font-family: Verdana; margin-left: 24pt } .mine .house { font-size: 9pt } @media print { p.house { color: #ff0000 } }</style>";
    const SOURCES = {
      plain: "<p>pick me</p>",
      loose: "pick me<br>",
      bold: "<p><b>pick</b> me</p>",
      sheet: `${SHEET}<div class="mine"><p class="house">pick me</p></div>`,
      // as the mail program quotes a message with a style sheet
      quote: '<blockquote type="cite"><style>@scope { p { color: #1f4e79; font-size: 13pt } }</style><p>pick me</p></blockquote>',
      heading: "<h2>pick me</h2>",
      link: '<p><a href="https://example.org/">pick</a> me</p>',
      sub: "<p><sub>pick</sub> me</p>",
      cell: "<table><tbody><tr><td>pick me</td></tr></tbody></table>",
    };
    const TARGETS = {
      styled: '<p style="font-family: Georgia, serif; font-size: 14pt; color: #c00000; text-align: center; margin: 6pt 0pt 6pt 36pt">one two <b>three</b></p>',
      spans: '<p>one <span style="color: #c00000; font-size: 20pt">two</span> <font face="Georgia" color="#008000">three</font></p>',
      list: '<ul><li>one <span style="font-size: 20pt">two</span> three</li></ul>',
      cell: '<table style="color: #c00000"><tbody><tr><td style="font-size: 9pt">one two three</td></tr></tbody></table>',
      loose: "one two three",
      item: '<ul style="color: #008000"><li style="font-size: 20pt; color: #c00000">one two three</li><li>four</li></ul>',
    };
    const seen = { dark: {}, light: {} };
    for (const scheme of ["dark", "light"]) {
      const win = await freshWin();
      const d = editorDoc(win), view = d.defaultView;
      view.browsingContext.top.prefersColorSchemeOverride = scheme;
      await waitFor(() => view.matchMedia(`(prefers-color-scheme: ${scheme})`).matches, `the ${scheme} scheme`, 5000, 50);
      seen[scheme].text = view.getComputedStyle(d.body).color;
      for (const [source, from] of Object.entries(SOURCES)) {
        for (const [target, onto] of Object.entries(TARGETS)) {
          for (const [part, a, b] of [["all", "one", "three"], ["part", "two", "two"]]) {
            fixture(win, `<div>${from}</div><div>${onto}</div>`);
            caretAt(d, "pick", 1);
            const picked = await run(win, "painter.pick");
            selText(d, a, b);
            const answer = await run(win, "painter.apply");
            seen[scheme][`${source} on ${target}, ${part}`] = `${picked.ok} ${answer.ok} ${answer.error ?? answer.notice} ${d.body.lastElementChild.outerHTML.replace(/ _moz[\w-]*="[^"]*"/g, "")}`;
          }
        }
      }
      fixture(win, `${SOURCES.quote}<p>mine</p>${TARGETS.styled}`);
      caretAt(d, "mine", 1);
      await run(win, "painter.pick");
      selText(d, "one", "three");
      await run(win, "painter.apply");
      seen[scheme].outside = d.body.lastElementChild.outerHTML;
      fixture(win, `${SOURCE}<p><i>theta</i></p>`);
      caretAt(d, "gamma", 2);
      await run(win, "painter.pick");
      selText(d, "alpha", "zeta");
      await run(win, "painter.apply");
      const file = await sendLaterTo(win, `painter-${scheme}`);
      seen[scheme].stored = (readBinary(file).match(/<body[\s\S]*<\/body>/) || [""])[0];
      eml.push(file);
    }
    t.ok("the two schemes differ in the window", seen.dark.text !== seen.light.text, [seen.dark.text, seen.light.text]);
    delete seen.dark.text;
    delete seen.light.text;
    const names = Object.keys(seen.dark), differ = names.filter((name) => seen.dark[name] !== seen.light[name]);
    t.ok(`dark and light give the same message (${names.length} paintings)`, names.length === 110 && !differ.length,
      differ.slice(0, 4).map((name) => [name, seen.dark[name], seen.light[name]]));
    const OWN = /249, 249|#f9f9fa|#000000|rgb\(0, 0, 0\)|font-family: sans-serif|12\.75|16px/i;
    const leaks = names.filter((name) => OWN.test(seen.dark[name]) || OWN.test(seen.light[name]));
    t.ok("nothing of the look of the window is written", !leaks.length, leaks.slice(0, 6).map((name) => [name, seen.dark[name]]));
    t.ok("plain onto a cell and an item: what these declare is gone",
      seen.dark["plain on cell, all"].endsWith("<td>one two three</td></tr></tbody></table></div>")
      && !/20pt|c00000/.test(seen.dark["plain on item, all"]), [seen.dark["plain on cell, all"], seen.dark["plain on item, all"]]);
    t.ok("a rule of a quoted message counts for a source in the quote", /13pt; color: #1f4e79/.test(seen.dark["quote on loose, all"])
      && /13pt; color: #1f4e79/.test(seen.dark["quote on styled, part"]), [seen.dark["quote on loose, all"], seen.dark["quote on styled, part"]]);
    t.ok("and not for own text", seen.dark.outside === "<p>one two three</p>", seen.dark.outside);
    for (const name of names.filter((x) => /^(plain|sheet|heading|sub) on/.test(x) || x === "stored")) t.note(`${name}: ${seen.dark[name]}`);
  });

  await step("once", async () => {
    const win = await freshWin();
    fixture(win, SOURCE);
    caretAt(editorDoc(win), "alpha", 2);
    await run(win, "painter.click");
    t.ok("the button, one click: on once", await mode(win) === "once", await mode(win));
    const out = await oneStep(win, "a selection with the mouse", () =>
      drag(win, para(win, 1), () => selText(editorDoc(win), "delta", "delta")));
    same("a selection with the mouse: the HTML", out.after,
      `${SRC}<p>gamma <span style="${PICKED}"><b>delta</b></span></p>${CENTRED}`);
    t.ok("once: off afterwards", await mode(win) === "idle", await mode(win));
    await drag(win, para(win, 2), () => selText(editorDoc(win), "zeta", "zeta"));
    same("once: the next selection is left alone", html(win), out.after);
    await run(win, "painter.click");
    await run(win, "painter.click");
    t.ok("the button again: off", await mode(win) === "idle", await mode(win));
  });

  await step("what ends it and what does not", async () => {
    const win = await freshWin();
    fixture(win, `${SOURCE}<blockquote type="cite"><p>quoted words</p></blockquote>`);
    const d = editorDoc(win), start = html(win);
    const arm = async () => {
      caretAt(d, "alpha", 2);
      await run(win, "painter.click");
    };
    await arm();
    await drag(win, d.querySelector("blockquote p"), () => selText(d, "quoted", "quoted"));
    t.ok("a quote: refused, still on", html(win) === start && await mode(win) === "once", [await mode(win), html(win)]);
    await drag(win, para(win, 1), () => selText(d, "delta", "delta"));
    t.ok("the selection after it: painted, off", html(win).includes(`<span style="${PICKED}"><b>delta</b>`) && await mode(win) === "idle", html(win));
    cmd(win, "cmd_undo");
    await arm();
    caretAt(d, "gamma", 2);
    pressKey(win, "ArrowRight");
    t.ok("an arrow key: still on", await mode(win) === "once", await mode(win));
    typeText(win, "x");
    await sleep(100);
    t.ok("typing: off", await mode(win) === "idle", await mode(win));
    cmd(win, "cmd_undo");
    // the popup closed: off, unless the mouse is down in the message at that moment
    await arm();
    await csEval(win, "CS.paint.popupClosed(); return true;");
    t.ok("the popup closed: off", await mode(win) === "idle", await mode(win));
    await arm();
    const el = para(win, 1);
    mouse(d, "mousedown", el, 0, 1, 0);
    await csEval(win, "CS.paint.popupClosed(); return true;");
    selText(d, "delta", "delta");
    mouse(d, "mouseup", el, 0, 1, 0);
    await sleep(400);
    t.ok("the popup closed during a selection: painted", html(win).includes(`<span style="${PICKED}"><b>delta</b>`), html(win));
    closeAll();
  });

  await step("kept on", async () => {
    const win = await freshWin();
    fixture(win, `${SRC}<p>gamma <i>delta</i></p><p>epsilon <i>zeta</i></p><p>eta <i>theta</i></p>`);
    const italics = () => editorDoc(win).body.querySelectorAll("i");
    caretAt(editorDoc(win), "alpha", 2);
    // a double click on the button: click, click, double click
    for (const id of ["painter.click", "painter.click", "painter.dblclick"]) await run(win, id);
    t.ok("the button, double click: kept on", await mode(win) === "locked", await mode(win));
    const first = await oneStep(win, "kept on, a click on a word", async () => {
      const d = editorDoc(win), el = italics()[0];
      mouse(d, "mousedown", el, 0, 1, 0);
      mouse(d, "mouseup", el, 0, 1, 0);
      await sleep(400);
    });
    t.ok("kept on: the word clicked has the formatting", first.after.includes(`<span style="${PICKED}">`), first.after);
    const second = await oneStep(win, "kept on, a second selection", () =>
      drag(win, para(win, 2), () => selText(editorDoc(win), "zeta", "zeta")));
    t.ok("kept on: painted again, still on",
      second.after.split(PICKED).length === 3 && await mode(win) === "locked", [second.after, await mode(win)]);
    pressKey(win, "Escape");
    await sleep(200);
    t.ok("Escape: off, the message unchanged", await mode(win) === "idle" && html(win) === second.after, await mode(win));
    await drag(win, para(win, 3), () => selText(editorDoc(win), "theta", "theta"));
    same("after Escape a selection is left alone", html(win), second.after);
    eml.push(await sendLaterTo(win, "painter-kept"));
  });

  await step("quotes", async () => {
    const win = await freshWin({ reply: true });
    const d = editorDoc(win);
    ownText(d, "<p>mine words</p>", "top");
    clearUndo(win);
    const quote = () => d.querySelector("blockquote[type=cite]").outerHTML;
    const q0 = quote();
    caretAt(d, "bold", 2);
    const picked = await run(win, "painter.pick");
    t.ok("pick from a quote", picked.ok, picked);
    await oneStep(win, "from a quote onto own text", () => {
      selText(d, "words", "words");
      return run(win, "painter.apply");
    });
    t.ok("from a quote onto own text: bold, the quote unchanged",
      /<p>mine <[^>]*>(<[^>]*>)*words/.test(html(win)) && !!d.querySelector("p b, p [style*=bold]") && quote() === q0, html(win));
    eml.push(await sendLaterTo(win, "painter-quote"));
  });

  await step("onto a quote", async () => {
    const win = await freshWin({ reply: true });
    const d = editorDoc(win);
    ownText(d, "<p><i>mine</i> words</p>", "top");
    clearUndo(win);
    caretAt(d, "mine", 2);
    await run(win, "painter.pick");
    const before = html(win), u0 = countUndo(win).n;
    selText(d, "Source", "para");
    const answer = await run(win, "painter.apply");
    t.ok("onto a quote: refused, nothing changed", !answer.ok && answer.error === "fence"
      && html(win) === before && countUndo(win).n === u0, [answer, countUndo(win).n - u0]);
  });

  await step("another window", async () => {
    const one = await freshWin();
    fixture(one, SOURCE);
    caretAt(editorDoc(one), "alpha", 2);
    const two = await openCompose({ subject: "second" });
    await commandsReady(two);
    fixture(two, "<p>omega</p>");
    const picked = await run(one, "painter.pick");
    t.ok("pick in the first of two windows", picked.ok, picked);
    await sleep(500);
    const out = await oneStep(two, "formatting taken in another window", () => {
      whole(two, para(two, 0));
      return run(two, "painter.apply");
    });
    t.note("another window: " + out.after);
    t.ok("formatting taken in another window: there", out.after.includes("Georgia") && out.after.includes("<b>"), out.after);
    const three = await openCompose({ subject: "third" });
    await commandsReady(three);
    fixture(three, "<p>omega</p>");
    await sleep(500);
    whole(three, para(three, 0));
    const late = await run(three, "painter.apply");
    t.ok("a window opened later has the formatting too", late.ok && html(three).includes("Georgia"), [late, html(three)]);
    closeAll();
  });

  await step("a line spacing has one form", async () => {
    const win = await freshWin();
    fixture(win, "<p>one</p><p>two</p>");
    caretAt(editorDoc(win), "one", 1);
    await run(win, "para.lineSpacing", { multiple: 1.15 });
    await sleep(80);
    caretAt(editorDoc(win), "one", 1);
    await run(win, "painter.pick");
    whole(win, para(win, 1));
    const r = await run(win, "painter.apply");
    await sleep(200);
    t.ok("the painter writes a line spacing as the command does", para(win, 0).getAttribute("style") === "line-height: 1.15; mso-line-height-alt: 115%"
      && para(win, 1).getAttribute("style").includes("line-height: 1.15; mso-line-height-alt: 115%"), [r, html(win)]);
    closeAll();
  });

  await step("a key while an input method composes", async () => {
    const win = await freshWin();
    fixture(win, SOURCE);
    caretAt(editorDoc(win), "alpha", 2);
    await run(win, "painter.click");
    const prevented = await csEval(win, "const e = new window.KeyboardEvent('keydown', {key: 'Escape', isComposing: true, bubbles: true, cancelable: true}); "
      + "document.body.dispatchEvent(e); await new Promise((r) => setTimeout(r, 200)); return e.defaultPrevented;");
    t.ok("Escape while composing passes, the painter stays on", !prevented && await mode(win) === "once", [prevented, await mode(win)]);
    await run(win, "painter.stop");
    closeAll();
  });

  return t.result({ eml });
}
