/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* eslint-disable no-undef, no-unused-vars */
// The paragraph commands, the horizontal line and the format of the whole message. For each: typing,
// undo and redo (U), the selection (C), two table cells and a quote; for the paragraph and the whole
// message groups the stored message (M) and a reply (L). Then exact outputs, carets and the state.
async function suite() {
  const t = checker(), eml = [];
  const k = commandKit(t, eml);
  const { run, state, html, steps, undo, step, exact } = k;
  const style = (re) => new RegExp("<p style=\"[^\"]*" + re);
  const indented = (x) => "<p style=\"margin-top: 0pt; margin-bottom: 0pt; margin-left: 36pt\">" + x + "</p>";
  const centred = (x) => "<p style=\"text-align: center\">" + x + "</p>";
  const HALF = "line-height: 1.5; mso-line-height-alt: 150%";
  const FORMAT = { fontName: "Georgia", sizePt: 13, lineSpacing: 1.5 };
  const HR = "<hr size=\"1\" color=\"#a0a0a0\" noshade=\"\" style=\"border: none; border-top: 1pt solid #a0a0a0\">";

  const COMMANDS = [
    { name: "align centre", id: "para.align", args: { value: "center" }, out: style("text-align: center"), state: ["align", "center"] },
    { name: "align right", id: "para.align", args: { value: "right" }, out: style("text-align: right"), state: ["align", "right"] },
    { name: "align justify", id: "para.align", args: { value: "justify" }, out: style("text-align: justify"), state: ["align", "justify"] },
    { name: "align left", id: "para.align", args: { value: "left" }, prepare: [["para.align", { value: "center" }]], word: centred, from: "text-align: center", to: "text-align: left", out: style("text-align: left"), state: ["align", "left"] },
    { name: "line multiple", id: "para.lineSpacing", args: { multiple: 1.5 }, out: style(HALF), state: (b, a) => a.lineHeight.multiple === 1.5 && a.lineRule === "auto" },
    { name: "line exact", id: "para.lineSpacing", args: { exactPt: 18 }, out: style("line-height: 18pt; mso-line-height-rule: exactly"), state: (b, a) => a.lineHeight.exactPt === 18 && a.lineRule === "exactly" },
    { name: "indent", id: "para.indent", args: { leftPt: 36, rightPt: 9, firstLinePt: -18 }, out: style("margin-right: 9pt; margin-bottom: [0-9.]+pt; margin-left: 36pt; text-indent: -18pt"), state: (b, a) => a.indentLeftPt === 36 && a.indentRightPt === 9 && a.firstLinePt === -18 },
    { name: "indent more", id: "para.indentMore", args: {}, out: style("margin-left: 18pt"), state: ["indentLeftPt", 18] },
    { name: "indent less", id: "para.indentLess", args: {}, prepare: [["para.indent", { leftPt: 36 }]], word: indented, from: "margin-left: 36pt", to: "margin-left: 18pt", out: style("margin-left: 18pt"), state: ["indentLeftPt", 18] },
    { name: "hr", id: "insert.hr", args: {}, once: true, out: new RegExp(HR), picked: null },
    { name: "message format", id: "message.format", args: FORMAT, whole: true, out: style("font-family: Georgia, 'Times New Roman', serif; font-size: 13pt; " + HALF),
      state: (b, a) => a.fontName === "Georgia" && a.sizePt === 13 && a.lineHeight.multiple === 1.5 },
  ];
  // the words of the cell and reply fixtures are paragraphs where the command needs a format to start from

  for (const c of COMMANDS) {
    await k.typed(c);
    if (c.whole) continue;
    if (c.word) {
      const before = (x) => c.word(x), after = (x) => c.word(x).replace(c.from, c.to);
      await step(c.name + " cells", async () => {
        const win = await freshWin(), d = editorDoc(win), b = d.body;
        const cell = (x) => "<td>" + before(x) + "</td>";
        const fixture = "<table border=\"1\"><tbody><tr>" + cell("aa") + cell("bb") + "</tr><tr>" + cell("cc") + cell("dd") + "</tr></tbody></table><p>z</p>";
        b.innerHTML = fixture;
        clearUndo(win);
        const s = d.defaultView.getSelection();
        s.removeAllRanges();
        for (const i of [0, 3]) {
          const r = d.createRange();
          r.selectNode(b.querySelectorAll("td")[i]);
          s.addRange(r);
        }
        const r = await run(win, c.id, c.args);
        const want = fixture.replace(before("aa"), after("aa")).replace(before("dd"), after("dd"));
        t.ok(c.name + " cells: the selected ones change", r.ok && r.steps === 1 && steps(win) === 1 && html(win) === want, [r, sdiff(want, html(win))]);
        await undo(win);
        t.ok(c.name + " cells: undo", html(win) === fixture, sdiff(fixture, html(win)));
      });
      await step(c.name + " quote", async () => {
        closeAll();
        await sleep(300);
        const win = await openFromHdr(Ci.nsIMsgCompType.Reply, await fixtureMessage("reply.eml"), "id2"), d = editorDoc(win);
        await commandsReady(win);
        ownText(d, before("alpha"), "top");
        const g = quoteGuard(d);
        g.quote.insertAdjacentHTML("afterend", before("delta"));
        clearUndo(win);
        const parts = () => [g.prefix.outerHTML, g.quote.outerHTML, g.signature.outerHTML].join("");
        const q0 = parts(), h0 = html(win);
        d.defaultView.getSelection().selectAllChildren(d.body);
        const r = await run(win, c.id, c.args);
        t.ok(c.name + " quote: own text changes, one step a part", r.ok && r.steps === 2 && r.notice === "fence" && [after("alpha"), after("delta")].every((x) => html(win).includes(x)), [r, html(win)]);
        t.ok(c.name + " quote: quote byte-equal", parts() === q0, sdiff(q0, parts()));
        while (editorOf(win).canUndo) await undo(win);
        t.ok(c.name + " quote: undo", html(win) === h0, sdiff(h0, html(win)));
      });
    } else {
      await k.cells(c);
      await k.quote(c);
    }
  }

  // the whole message: every own run, cells included, quote and signature untouched
  await step("message format cells and quote", async () => {
    closeAll();
    await sleep(300);
    const win = await openFromHdr(Ci.nsIMsgCompType.Reply, await fixtureMessage("reply.eml"), "id2"), d = editorDoc(win);
    await commandsReady(win);
    ownText(d, "<p>alpha <span style=\"font-size: 20pt; color: #ff0000\">beta</span></p><table border=\"1\"><tbody><tr><td>aa</td><td><p>bb</p></td></tr></tbody></table>loose<br>", "top");
    const g = quoteGuard(d);
    g.quote.insertAdjacentHTML("afterend", "<p><font face=\"Arial\" size=\"5\">delta</font></p>");
    clearUndo(win);
    const parts = () => [g.prefix.outerHTML, g.quote.outerHTML, g.signature.outerHTML].join("");
    const q0 = parts(), h0 = html(win);
    caretAt(d, "Is the shed", 3); // the selection does not matter, also in the quote
    const r = await run(win, "message.format", FORMAT);
    await sleep(80);
    const SET = "font-family: Georgia, 'Times New Roman', serif; font-size: 13pt; " + HALF;
    t.ok("message format: one step a run", r.ok && r.steps === 2 && steps(win) === 2 && r.notice === "fence" && r.warnings?.join() === "format-steps", [r, steps(win)]);
    const p = (x, m = "") => "<p style=\"" + m + SET + "\">" + x + "</p>";
    const Z = "margin-top: 0pt; margin-bottom: 0pt; ";
    const above = p("alpha <span style=\"color: #ff0000\">beta</span>") + "<table border=\"1\"><tbody><tr><td style=\"" + SET + "\">aa</td><td style=\"" + SET + "\">"
      + p("bb") + "</td></tr></tbody></table>" + p("loose", Z);
    t.ok("message format: above the quote", html(win).startsWith(above + g.prefix.outerHTML), [above, html(win)]);
    t.ok("message format: below the quote", g.quote.nextElementSibling.outerHTML === p("delta"), g.quote.nextElementSibling.outerHTML);
    t.ok("message format: prefix, quote, signature byte-equal", parts() === q0, sdiff(q0, parts()));
    while (editorOf(win).canUndo) await undo(win);
    t.ok("message format: undo", html(win) === h0, sdiff(h0, html(win)));
  });

  // M and L: one paragraph command and the whole message
  for (const c of COMMANDS.filter((x) => x.name === "line exact" || x.name === "message format")) {
    await k.sent(c);
    await k.reply(c);
  }
  await k.sent(COMMANDS.find((x) => x.name === "indent"));
  await k.sent(COMMANDS.find((x) => x.name === "hr"));

  // ---- exact outputs ----
  const pick = (a, b = a) => (d) => selText(d, a, b);
  const all = (d) => d.defaultView.getSelection().selectAllChildren(d.body);
  const at_ = (text, off) => (d) => caretAt(d, text, off);
  const Z = "margin-top: 0pt; margin-bottom: 0pt; ";
  await exact("align two paragraphs, the align attribute goes", "<p align=\"right\">one</p><p>two</p><p>three</p>", pick("one", "two"), "para.align", { value: "center" },
    "<p style=\"text-align: center\">one</p><p style=\"text-align: center\">two</p><p>three</p>");
  await exact("line spacing taken away", "<p style=\"line-height: 18pt; mso-line-height-rule: exactly; color: #ff0000\">one</p><p>two</p><p style=\"line-height: 2\">three</p>",
    pick("one", "two"), "para.lineSpacing", { clear: true }, "<p style=\"color: #ff0000\">one</p><p>two</p><p style=\"line-height: 2\">three</p>");
  await step("nothing to change", async () => {
    for (const [name, source, id, args] of [["align left where it is left", "<p>one</p>", "para.align", { value: "left" }],
      ["align right by the attribute", "<p align=\"right\">one</p>", "para.align", { value: "right" }], ["align left on a loose line", "one<br>", "para.align", { value: "left" }],
      ["no line spacing to take away", "<p style=\"color: #ff0000\">one</p>", "para.lineSpacing", { clear: true }]]) {
      const win = await freshWin(), d = editorDoc(win);
      d.body.innerHTML = source;
      clearUndo(win);
      selText(d, "one", "one");
      const r = await run(win, id, args);
      t.ok(name + ": no step", r.ok && r.steps === 0 && html(win) === source && !editorOf(win).canUndo, [r, html(win)]);
    }
  });
  await exact("align list items", "<ul><li>one</li><li>two</li></ul>", pick("one", "two"), "para.align", { value: "right" },
    "<ul><li style=\"text-align: right\">one</li><li style=\"text-align: right\">two</li></ul>");
  await exact("align a loose line, no new margins", "one<br>two<br>", at_("one", 1), "para.align", { value: "center" },
    "<p style=\"text-align: center; margin-top: 0pt; margin-bottom: 0pt\">one</p>two<br>");
  await exact("multiple spacing takes the exact rule away", "<p style=\"line-height: 18pt; mso-line-height-rule: exactly; color: #ff0000\">abc</p>", at_("abc", 1),
    "para.lineSpacing", { multiple: 1.15 }, "<p style=\"line-height: 1.15; color: #ff0000; mso-line-height-alt: 115%\">abc</p>");
  await exact("a multiple written without a unit is written again", "<p style=\"line-height: 1.5\">abc</p>", at_("abc", 1),
    "para.lineSpacing", { multiple: 1.5 }, "<p style=\"" + HALF + "\">abc</p>");
  await exact("larger letters say nothing of the multiple", "<p>a <span style=\"font-size: 24pt\">bcd</span></p>", at_("bcd", 1),
    "para.lineSpacing", { multiple: 1.5 }, "<p style=\"" + HALF + "\">a <span style=\"font-size: 24pt\">bcd</span></p>");
  await exact("a multiple is taken away with both parts", "<p style=\"" + HALF + "\">a <span style=\"font-size: 24pt\">bcd</span></p>",
    at_("bcd", 1), "para.lineSpacing", { clear: true }, "<p>a <span style=\"font-size: 24pt\">bcd</span></p>");
  await exact("indent splits a margin shorthand", "<p style=\"margin: 6pt 1pt 3pt 2pt\">abc</p>", at_("abc", 1), "para.indent", { leftPt: 18 },
    "<p style=\"margin-top: 6pt; margin-right: 1pt; margin-bottom: 3pt; margin-left: 18pt\">abc</p>");
  await exact("indent more in a loose line", "abc<br>", at_("abc", 1), "para.indentMore", {}, "<p style=\"" + Z + "margin-left: 18pt\">abc</p>");
  await exact("indent less stops at 0", "<p style=\"" + Z + "margin-left: 6pt\">abc</p>", at_("abc", 1), "para.indentLess", {}, "<p style=\"" + Z + "margin-left: 0pt\">abc</p>");
  await exact("indent less at 0 does nothing", "<p>abc</p>", at_("abc", 1), "para.indentLess", {}, "<p>abc</p>", 0);
  await exact("indent less keeps a hanging line inside", "<p style=\"" + Z + "margin-left: 24pt; text-indent: -18pt\">abc</p>", at_("abc", 1), "para.indentLess", {},
    "<p style=\"" + Z + "margin-left: 18pt; text-indent: -18pt\">abc</p>");
  await exact("hr behind a paragraph in the middle", "<p>one</p><p>two</p>", at_("one", 2), "insert.hr", {}, "<p>one</p>" + HR + "<p>two</p>");
  await exact("hr in front, caret at the start", "<p>one</p><p>two</p>", at_("two", 0), "insert.hr", {}, "<p>one</p>" + HR + "<p>two</p>");
  await exact("hr behind the last paragraph", "<p>one</p>", at_("one", 3), "insert.hr", {}, "<p>one</p>" + HR + "<p><br></p>");
  await exact("hr behind a loose line", "one<br>two<br>", at_("one", 3), "insert.hr", {}, "one<br>" + HR + "two<br>");
  await exact("hr in a message of white space", "\n", (d) => d.defaultView.getSelection().collapse(d.body.firstChild, 0), "insert.hr", {}, "\n" + HR + "<p><br></p>");
  await exact("hr behind a list", "<ul><li>a</li><li>b</li></ul><p>z</p>", at_("a", 1), "insert.hr", {}, "<ul><li>a</li><li>b</li></ul>" + HR + "<p>z</p>");
  await exact("hr in a cell", "<table><tbody><tr><td>aa</td></tr></tbody></table><p>z</p>", at_("aa", 1), "insert.hr", {},
    "<table><tbody><tr><td>aa" + HR + "<p><br></p></td></tr></tbody></table><p>z</p>");

  await step("hr, typing goes behind the line", async () => {
    for (const [name, fixture, off, want] of [
      ["new paragraph", "<p>abc</p>", 3, "<p>abc</p>" + HR + "<p>Qw</p>"],
      ["next paragraph", "<p>abc</p><p>def</p>", 3, "<p>abc</p>" + HR + "<p>Qwdef</p>"],
    ]) {
      const win = await freshWin(), d = editorDoc(win), b = d.body;
      win.document.getElementById("messageEditor").focus();
      b.innerHTML = fixture;
      clearUndo(win);
      caretAt(d, "abc", off);
      await run(win, "insert.hr", {});
      typeText(win, "Qw");
      await sleep(80);
      t.ok("hr typing, " + name, html(win).replace("Qw<br></p>", "Qw</p>") === want, html(win));
    }
  });

  await step("bad arguments and no block", async () => {
    const win = await freshWin(), d = editorDoc(win);
    d.body.innerHTML = "<p>abc</p>";
    clearUndo(win);
    selText(d, "abc", "abc");
    for (const [id, args] of [["para.align", { value: "middle" }], ["para.lineSpacing", {}], ["para.lineSpacing", { multiple: 1, exactPt: 12 }],
      ["para.indent", {}], ["para.indent", { leftPt: -1 }], ["para.indent", { firstLinePt: -18 }], ["para.indent", { leftPt: 6, firstLinePt: -18 }],
      ["message.format", {}], ["message.format", { sizePt: -1 }], ["message.format", { fontName: "Arial", lineSpacing: { exactPt: 0 } }]]) {
      const r = await run(win, id, args);
      t.ok("bad argument " + id + " " + JSON.stringify(args), !r.ok && r.error === "bad-argument" && !editorOf(win).canUndo, r);
    }
    const s = await state(win);
    t.ok("state of a plain paragraph", s.align === "left" && s.lineHeight === "normal" && s.lineRule === "auto" && s.indentLeftPt === 0 && s.indentRightPt === 0
      && s.firstLinePt === 0 && s.sub === false && s.sup === false, s);
    d.body.innerHTML = "<p style=\"text-align: center; line-height: 18pt; mso-line-height-rule: exactly\">a<sub>b</sub></p><p>c</p>";
    selText(d, "a", "c");
    const m = await state(win);
    t.ok("state: mixed values are null", m.align === null && m.lineHeight === null && m.lineRule === null && m.sub === null, m);
    for (const [fixture, key, want] of [
      ["<p style=\"line-height: 150%\">abc</p>", "lineHeight", { multiple: 1.5 }], ["<p style=\"line-height: 20px\">abc</p>", "lineHeight", { exactPt: 15 }],
      ["<p style=\"line-height: normal\">abc</p>", "lineHeight", "normal"], ["<p>H<sub>abc</sub></p>", "sizePt", 12.75],
      ["<p>H<sup style=\"font-size: 8pt\">abc</sup></p>", "sizePt", 8], ["<p><mark>abc</mark></p>", "highlight", "#ffff00"],
    ]) {
      d.body.innerHTML = fixture;
      caretAt(d, "abc", 1);
      const got = (await state(win))[key];
      t.ok("state: " + fixture.replace(/</g, "[").replace(/>/g, "]"), JSON.stringify(got) === JSON.stringify(want), got);
    }
    d.body.innerHTML = "<p style=\"line-height: 1.5\">abc</p><p style=\"line-height: 150%\">def</p><p style=\"" + HALF + "\">ghi</p>";
    selText(d, "abc", "ghi");
    const both = (await state(win)).lineHeight;
    t.ok("state: one line spacing in three forms", both && both.multiple === 1.5, both);
  });

  await step("letters made larger by the mail program have room in the lines", async () => {
    const LONG = "small words here and then more words to fill the line so that it wraps around twice at least, ".repeat(3);
    const lines = (d, el) => {
      const tops = [...new Set([...el.getClientRects()].map((x) => Math.round(x.top)))].sort((a, b) => a - b);
      return { font: parseFloat(d.defaultView.getComputedStyle(el).fontSize), step: tops.length > 1 ? tops[1] - tops[0] : null, lines: tops.length };
    };
    for (const [name, before, after, pick] of [["paragraph", "<p>", "</p>", "p"], ["list item", "<ul><li>", "</li></ul>", "li"]]) {
      const win = await freshWin(), d = editorDoc(win);
      d.body.innerHTML = before + LONG + after;
      clearUndo(win);
      const el = d.body.querySelector(pick);
      d.defaultView.getSelection().selectAllChildren(el);
      const r = await run(win, "para.lineSpacing", { multiple: 1.5 });
      const style = el.isConnected ? el : d.body.querySelector(pick), own = style.getAttribute("style");
      d.defaultView.getSelection().selectAllChildren(style);
      d.execCommand("fontSize", false, "7");
      await sleep(120);
      const seen = lines(d, d.body.querySelector("font, big, " + pick + " span"));
      t.note("line step, " + name + ": " + JSON.stringify(seen));
      t.ok("native size, " + name + ": the lines stand clear of each other", r.ok && seen.lines > 1 && seen.step >= seen.font * 1.4, [seen, html(win).slice(0, 300)]);
      if (pick !== "p") continue;
      for (const id of ["justifyCenter", "justifyLeft"]) d.execCommand(id, false, null);
      const kept = d.body.querySelector("p").getAttribute("style");
      t.ok("native alignment leaves the line spacing", own === HALF && kept.replace(/;?\s*text-align: \w+;?\s*/, "") === own, [own, kept]);
      d.defaultView.getSelection().collapse(d.body.querySelector("p"), d.body.querySelector("p").childNodes.length);
      cmd(win, "cmd_moveBottom");
      d.execCommand("insertParagraph", false, null);
      await sleep(80);
      const next = d.body.querySelectorAll("p")[1];
      t.ok("Enter: the next paragraph has the same", !!next && next.getAttribute("style") === kept, html(win).slice(-400));
    }
    const win = await freshWin(), d = editorDoc(win);
    d.body.innerHTML = "<p style=\"" + HALF + "\">ab</p>";
    clearUndo(win);
    caretAt(d, "ab", 1);
    d.execCommand("insertHTML", false, "<span style=\"font-size: 36pt\">" + LONG + "</span>");
    await sleep(120);
    const seen = lines(d, d.body.querySelector("span"));
    t.note("line step, inserted: " + JSON.stringify(seen));
    t.ok("inserted large letters: the lines stand clear of each other", seen.lines > 1 && seen.step >= seen.font * 1.4, seen);
  });

  await step("message format leaves code its font and headings their size", async () => {
    const win = await freshWin(), d = editorDoc(win);
    d.body.innerHTML = "<h2>one</h2><pre>two</pre><p>three</p>";
    clearUndo(win);
    const r = await run(win, "message.format", { fontName: "Arial", sizePt: 11 }), F = "font-family: Arial, Helvetica, sans-serif";
    const want = "<h2 style=\"" + F + "\">one</h2><pre style=\"font-size: 11pt\">two</pre><p style=\"" + F + "; font-size: 11pt\">three</p>";
    t.ok("message format: headings and code", r.ok && r.steps === 1 && html(win) === want, [r, html(win)]);
  });

  await step("plain-text window", async () => {
    const win = await freshWin({ plain: true }), d = editorDoc(win);
    win.document.getElementById("messageEditor").focus();
    typeText(win, "alpha");
    await sleep(80);
    clearUndo(win);
    const before = html(win);
    for (const id of ["font.bold", "font.clear", "para.align", "insert.hr", "message.format"]) {
      const r = await run(win, id, { value: "center", sizePt: 12 });
      t.ok("plain-text window refuses " + id, !r.ok && r.error === "plain-text" && html(win) === before, r);
    }
  });

  closeAll();
  return t.result({ eml });
}
