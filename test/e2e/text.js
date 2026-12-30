/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* eslint-disable no-undef, no-unused-vars */
// The character commands. For each: typing, undo and redo (U), the selection (C), two table cells and
// a quote; for the toggles the native commands (N); for font and case the stored message (M) and a
// reply (L). Then exact outputs, carets and the state reader.
async function suite() {
  const t = checker(), eml = [];
  const k = commandKit(t, eml);
  const { run, state, html, steps, undo, step, exact } = k;
  const red = (x) => "<span style=\"color: #ff0000\">" + x + "</span>";
  const marked = (x) => "<span style=\"background-color: #ffff00\">" + x + "</span>";
  const span = (style, x) => new RegExp("<span style=\"" + style + "\">" + x + "</span>");
  const tag = (name) => new RegExp("<" + name + ">beta</" + name + ">");

  const COMMANDS = [
    { name: "bold", id: "font.bold", args: {}, out: tag("b"), state: ["bold", true], toggle: true },
    { name: "italic", id: "font.italic", args: {}, out: tag("i"), state: ["italic", true], toggle: true },
    { name: "underline", id: "font.underline", args: {}, out: tag("u"), state: ["underline", true], toggle: true },
    { name: "sub", id: "font.sub", args: {}, out: tag("sub"), state: ["sub", true], toggle: true },
    { name: "sup", id: "font.sup", args: {}, out: tag("sup"), state: ["sup", true], toggle: true },
    { name: "font name", id: "font.name", args: { name: "Times New Roman" }, out: span("font-family: 'Times New Roman', Times, serif", "beta"), state: ["fontName", "Times New Roman"] },
    { name: "font colour", id: "font.color", args: { color: "#FF0000" }, out: span("color: #ff0000", "beta"), state: ["color", "#ff0000"] },
    { name: "colour auto", id: "font.color", args: { color: "auto" }, prepare: [["font.color", { color: "#ff0000" }]], word: red, out: /alpha beta gamma/, state: ["color", "auto"] },
    { name: "highlight", id: "font.highlight", args: { color: "#ffff00" }, out: span("background-color: #ffff00", "beta"), state: ["highlight", "#ffff00"] },
    { name: "highlight none", id: "font.highlight", args: { color: "none" }, prepare: [["font.highlight", { color: "#ffff00" }]], word: marked, out: /alpha beta gamma/, state: ["highlight", "none"] },
    { name: "grow", id: "font.grow", args: {}, out: span("font-size: 14pt", "beta"), state: (b, a) => b.sizePt === 12.75 && a.sizePt === 14 },
    { name: "shrink", id: "font.shrink", args: {}, out: span("font-size: 12pt", "beta"), state: (b, a) => b.sizePt === 12.75 && a.sizePt === 12 },
    { name: "clear", id: "font.clear", args: {}, prepare: [["font.bold", {}], ["font.color", { color: "#ff0000" }]], word: (x) => "<b>" + red(x) + "</b>", out: /alpha beta gamma/, state: (b, a) => b.bold && !a.bold && a.color === "auto" },
    { name: "case upper", id: "font.case", args: { mode: "upper" }, out: /alpha BETA gamma/, picked: "BETA" },
    { name: "case lower", id: "font.case", args: { mode: "lower" }, word: (x) => x.toUpperCase(), prepare: [["font.case", { mode: "upper" }]], find: "BETA", out: /alpha beta gamma/ },
    { name: "case sentence", id: "font.case", args: { mode: "sentence" }, word: (x) => x.toUpperCase() + ". X", prepare: [["font.case", { mode: "upper" }]], find: "BETA", out: /alpha beta gamma/ },
    { name: "case title", id: "font.case", args: { mode: "title" }, out: /alpha Beta gamma/, picked: "Beta" },
    { name: "case toggle", id: "font.case", args: { mode: "toggle" }, out: /alpha BETA gamma/, picked: "BETA" },
  ];
  // "sentence" of one word in the middle of a line keeps it lower case: the line starts earlier
  // a message without formatting is sent as plain text: the case command is stored with a colour
  const CASE_SENT = { name: "case sent", id: "font.case", args: { mode: "upper" }, prepare: [["font.color", { color: "#ff0000" }]], out: />BETA<\/span>/ };

  for (const c of COMMANDS) {
    await k.typed(c);
    await k.cells(c);
    await k.quote(c);
  }

  // N: the native commands write the same HTML before and after a toggle
  for (const c of COMMANDS.filter((x) => x.toggle)) {
    await step(c.name + " N", async () => {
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
      const r = await run(win, c.id, c.args);
      const second = await native();
      t.ok(c.name + " N command", r.ok && r.steps === 1, r);
      t.ok(c.name + " N native bold and colour change the text", /<b>|<strong>/.test(first) && /ff0000/i.test(first), first);
      t.ok(c.name + " N same HTML before and after", first === second, sdiff(first, second));
      t.ok(c.name + " N styleWithCSS restored", (await css()) === mode, { mode, now: await css() });
    });
  }

  // M and L: one command of the font group, one of the case group
  for (const c of COMMANDS.filter((x) => x.name === "font colour" || x.name === "case upper")) {
    await k.sent(c.name === "case upper" ? CASE_SENT : c);
    await k.reply(c);
  }
  await k.sent({ name: "font all", id: "font.name", args: { name: "Aptos" }, out: span("font-family: Aptos, Calibri, Arial, Helvetica, sans-serif", "beta") });
  await k.sent({ name: "highlight sent", id: "font.highlight", args: { color: "#00ff00" }, out: span("background-color: #00ff00", "beta") });

  // ---- exact outputs ----
  const P = (x) => "<p>" + x + "</p>";
  const S = (style, x) => "<span style=\"" + style + "\">" + x + "</span>";
  const pick = (a, b = a) => (d) => selText(d, a, b);
  const all = (d) => d.defaultView.getSelection().selectAllChildren(d.body);
  await exact("grow mixed sizes, each one step", P(S("font-size: 10pt", "aa") + " bb " + S("font-size: 72pt", "cc")), all, "font.grow", {},
    P(S("font-size: 10.5pt", "aa") + S("font-size: 14pt", " bb ") + S("font-size: 72pt", "cc")));
  await exact("shrink mixed sizes", P(S("font-size: 10pt", "aa") + " " + S("font-size: 8pt", "cc")), all, "font.shrink", {},
    P(S("font-size: 9pt", "aa") + S("font-size: 12pt", " ") + S("font-size: 8pt", "cc")));
  await exact("shrink at the smallest size", P(S("font-size: 8pt", "aa")), all, "font.shrink", {}, P(S("font-size: 8pt", "aa")), 0);
  await exact("colour goes inside a link", P("x <a href=\"https://example.org\">link</a> y"), all, "font.color", { color: "#ff0000" },
    P(red("x ") + "<a href=\"https://example.org\">" + red("link") + "</a>" + red(" y")));
  await exact("auto in the middle of a coloured span", P(red("abc def ghi")), pick("def"), "font.color", { color: "auto" },
    P(red("abc ") + "def" + red(" ghi")));
  await exact("auto in the middle of a coloured paragraph", "<p style=\"color: #ff0000\">abc def</p>", pick("def"), "font.color", { color: "auto" }, P(red("abc ") + "def"));
  await exact("auto over a coloured paragraph whole", "<p style=\"color: #ff0000\">abc</p>", pick("abc"), "font.color", { color: "auto" }, P("abc"));
  await exact("auto on <font>", P("<font color=\"#ff0000\">abc def</font>"), pick("abc"), "font.color", { color: "auto" }, P("abc" + red(" def")));
  await exact("clear in part of <font>", P("<font size=\"4\" face=\"Arial\" color=\"red\">abc def</font>"), pick("abc"), "font.clear", {},
    P("abc" + S("font-size: 13.5pt; font-family: Arial, Helvetica, sans-serif; color: #ff0000", " def")));
  await exact("grow a subscript from the size of its line", P("H<sub>2</sub>O"), pick("2"), "font.grow", {}, P("H" + S("font-size: 14pt", "<sub>2</sub>") + "O"));

  await step("several ranges", async () => {
    const win = await freshWin(), d = editorDoc(win), b = d.body, s = d.defaultView.getSelection();
    const ranges = (words) => {
      s.removeAllRanges();
      for (const w of words) {
        const r = d.createRange();
        r.setStart(...at(d, w, 0));
        r.setEnd(...at(d, w, w.length));
        s.addRange(r);
      }
    };
    const fixture = P("one two three") + P("four five");
    for (const [name, words, id, args, count, want] of [
      ["colour", ["one", "three", "five"], "font.color", { color: "#ff0000" }, 1, P(red("one") + " two " + red("three")) + P("four " + red("five"))],
      ["bold", ["one", "five"], "font.bold", {}, 1, P("<b>one</b> two three") + P("four <b>five</b>")],
      ["indent, two in one paragraph", ["one", "three"], "para.indentMore", {}, 1, null],
    ]) {
      b.innerHTML = fixture;
      clearUndo(win);
      ranges(words);
      const r = await run(win, id, args), out = html(win);
      t.ok("several ranges, " + name, r.ok && r.steps === count && steps(win) === count && (want ? out === want : /margin-left: 18pt/.test(out)), [r, out]);
      t.ok("several ranges, " + name + ": still selected", s.rangeCount === words.length && words.every((w, i) => s.getRangeAt(i).toString() === w), selStr(d));
      while (editorOf(win).canUndo) await undo(win);
      t.ok("several ranges, " + name + ": undo", html(win) === fixture && s.rangeCount === words.length, [html(win), selStr(d)]);
    }
  });

  await step("grow in 1,000 cells", async () => {
    const win = await freshWin(), d = editorDoc(win);
    d.body.innerHTML = P("top") + "<table><tbody>" + ("<tr>" + ("<td>" + red("<b>ab</b>") + "</td>").repeat(20) + "</tr>").repeat(50) + "</tbody></table>" + P("end");
    clearUndo(win);
    selText(d, "top", "end");
    const t0 = Date.now(), r = await run(win, "font.grow", {}), ms = Date.now() - t0;
    t.ok("grow in 1,000 cells takes less than 1 s", r.ok && r.steps === 1 && ms < 1000, [r, ms + " ms"]);
  });
  await exact("highlight none in part of a mark", P(marked("abc def")), pick("abc"), "font.highlight", { color: "none" }, P("abc" + marked(" def")));
  await exact("highlight none leaves the shading of a paragraph", "<p style=\"background-color: #eeeeee\">" + marked("abc") + "</p>", pick("abc"),
    "font.highlight", { color: "none" }, "<p style=\"background-color: #eeeeee\">abc</p>");
  const mark = (s) => "<mark>" + s + "</mark>", yellow = (s) => S("background-color: #ffff00", s);
  await exact("highlight none removes a mark element", P(mark("abc")), pick("abc"), "font.highlight", { color: "none" }, P("abc"));
  await exact("highlight none in part of a mark element", P(mark("abc def")), pick("abc"), "font.highlight", { color: "none" }, P("abc" + yellow(" def")));
  await exact("bold off in part of bold text", P("<b>abc def</b>"), pick("def"), "font.bold", {}, P("<b>abc </b>def"));
  await exact("sup replaces sub", P("x<sub>2</sub>"), pick("2"), "font.sup", {}, P("x<sup>2</sup>"));
  // text that has the format in part, from the start of the paragraph: the editor's own command leaves
  // these half changed
  const line = (d) => d.defaultView.getSelection().selectAllChildren(d.body.firstElementChild);
  for (const [from, id, want] of [
    ["<b>bo</b> <u>un</u>der", "font.underline", "<u><b>bo</b> under</u>"],
    ["<b>bo</b>ld <u>un</u>", "font.underline", "<u><b>bo</b>ld un</u>"],
    ["<i>bo</i>ld <u>un</u>der end", "font.underline", "<u><i>bo</i>ld under end</u>"],
    [red("bo") + "ld <u>un</u>der", "font.underline", "<u>" + red("bo") + "ld under</u>"],
    ["x <b>bo</b>ld <i>it</i>al", "font.italic", "<i>x <b>bo</b>ld ital</i>"],
    ["<b>bo</b>ld <sup>up</sup> end", "font.sup", "<sup><b>bo</b>ld up end</sup>"],
    ["<i>bo</i>ld " + S("text-decoration: line-through", "un") + "der", "font.strike", S("text-decoration: line-through", "<i>bo</i>ld under")],
  ]) await exact(id + " on mixed text " + from.replace(/</g, "[").replace(/>/g, "]"), P(from), line, id, {}, P(want));
  await exact("bold off in a heading", "<h2>Title here</h2>", pick("here"), "font.bold", {}, "<h2>Title " + S("font-weight: normal", "here") + "</h2>");
  await exact("underline over a link and text", P("x <a href=\"https://example.org\">link</a>"), all, "font.underline", {}, P("<u>x <a href=\"https://example.org\">link</a></u>"));
  await exact("underline on a link alone does nothing", P("x <a href=\"https://example.org\">link</a>"), pick("link"), "font.underline", {}, P("x <a href=\"https://example.org\">link</a>"), 0);

  await step("a toggle twice gives the first message back", async () => {
    const win = await freshWin(), d = editorDoc(win), b = d.body;
    const fixture = "<h2>one two</h2><p>three " + red("four") + "</p><ul><li>five</li></ul><table><tbody><tr><td>six</td></tr></tbody></table>";
    for (const id of ["font.italic", "font.underline", "font.strike", "font.sub", "font.sup"]) {
      b.innerHTML = fixture;
      clearUndo(win);
      selText(d, "one", "six");
      const r = [await run(win, id, {}), await run(win, id, {})];
      t.ok(id + " twice", r.every((x) => x.ok && x.steps === 1) && html(win) === fixture && steps(win) === 2, [r, sdiff(fixture, html(win))]);
    }
  });

  await step("a failed command of the editor is taken back", async () => {
    const win = await freshWin(), d = editorDoc(win), b = d.body;
    b.innerHTML = P("abc");
    clearUndo(win);
    caretAt(d, "abc", 1);
    await csEval(win, "const real = document.execCommand.bind(document); document.execCommand = (id, ...rest) => { if (id !== 'bold') return real(id, ...rest); real('insertText', false, 'zz'); return false; };");
    const r = await run(win, "font.bold", {});
    t.ok("a failed command of the editor: the message is as before", !r.ok && r.steps === 0 && r.error === "command-failed" && html(win) === P("abc"), [r, html(win)]);
    await csEval(win, "delete document.execCommand");
  });
  const PIC = "<img src=\"data:image/gif;base64,R0lGODlhAQABAAAAACw=\" width=\"5\">";
  await exact("clear all character formats, links and pictures stay",
    "<p style=\"font-size: 14pt; margin-top: 6pt; margin-bottom: 0pt; text-align: center\"><b>ab</b> <a href=\"https://example.org\"><i>cd</i></a> "
      + PIC + " <font face=\"Arial\" color=\"#ff0000\">ef</font><sub>1</sub><sup>2</sup> <u><s>gh</s></u> " + marked("ij")
      + " <span style=\"font-family: Arial; text-decoration: line-through\">kl</span></p>",
    all, "font.clear", {},
    "<p style=\"margin-top: 6pt; margin-bottom: 0pt; text-align: center\">ab <a href=\"https://example.org\">cd</a> " + PIC + " ef12 gh ij kl</p>");
  await exact("clear the middle of formatted text", P("<b><i>abc def ghi</i></b>"), pick("def"), "font.clear", {}, P("<i><b>abc </b></i>def<i><b> ghi</b></i>"));
  await exact("clear keeps the inner colour of the text around", P(red("ab <span style=\"color: #0000ff\">cd ef gh</span> ij")), pick("ef"), "font.clear", {},
    P(red("ab ") + "<span style=\"color: #0000ff\">cd </span>ef<span style=\"color: #0000ff\"> gh</span>" + red(" ij")));
  await exact("clear in a paragraph with a format of its own", "<p style=\"font-size: 14pt\">abc def</p>", pick("def"), "font.clear", {},
    P(S("font-size: 14pt", "abc ") + "def"));
  await exact("clear all: a part of a paragraph", '<p style="text-align: center; color: #ff0000; margin: 6pt 0pt 6pt 36pt"><b>abc def</b></p>', pick("def"), "format.clearAll", {},
    '<p><b><span style="color: #ff0000">abc </span></b>def</p>');
  await exact("clear all at a caret: the whole paragraph", '<p style="text-align: right">x</p><h1 style="color: #ff0000">abc <i>def</i></h1>', (d) => caretAt(d, "abc", 1), "format.clearAll", {},
    '<p style="text-align: right">x</p><p>abc def</p>');
  await exact("clear all over a heading, a paragraph and loose text", '<h2 align="center">one</h2><p style="line-height: 2; text-indent: 9pt"><i>two</i></p><b>three</b>', pick("one", "three"), "format.clearAll", {},
    "<p>one</p><p>two</p>three");
  await exact("clear all in a list", '<ul style="margin-left: 40pt"><li style="text-align: right"><b>one</b></li><li><i>two</i></li></ul>', pick("one", "two"), "format.clearAll", {},
    '<ul style="margin-left: 40pt"><li>one</li><li>two</li></ul>');
  await exact("clear all in a cell", '<table><tbody><tr><td><p style="text-align: center"><u>one</u></p></td><td><b>x</b></td></tr></tbody></table>', pick("one"), "format.clearAll", {},
    "<table><tbody><tr><td><p>one</p></td><td><b>x</b></td></tr></tbody></table>");
  await exact("clear over two paragraphs", "<p style=\"color: #ff0000\"><b>one two</b></p><p><i>three four</i></p>", pick("two", "three"), "font.clear", {},
    "<p><b>" + red("one ") + "</b>two</p><p>three<i> four</i></p>");
  await exact("size in a coloured span keeps it", P(red("abc def")), pick("def"), "font.size", { pt: 14 }, P(red("abc " + S("font-size: 14pt", "def"))));

  // letter case, Greek
  const casing = (name, from, mode, want) => exact("case " + name, P(from), all, "font.case", { mode }, P(want), from === want ? 0 : 1);
  await casing("upper drops Greek accents", "Άλλο ρολόι, μάιος ή όχι", "upper", "ΑΛΛΟ ΡΟΛΟΪ, ΜΑΪΟΣ Ή ΟΧΙ");
  await casing("lower brings the final sigma", "ΟΔΟΣ ΣΟΦΙΑΣ 5", "lower", "οδος σοφιας 5");
  await casing("title keeps the accent of the initial", "άλλο ΈΡΓΟ οδός don't", "title", "Άλλο Έργο Οδός Don't");
  await casing("sentence", "ΤΙ ΕΙΝΑΙ; ΈΝΑ. δύο! OK; fine", "sentence", "Τι ειναι; Ένα. Δύο! Ok; fine");
  await casing("toggle", "aBc Άλλο", "toggle", "AbC άΛΛΟ");
  await casing("sharp s", "straße x", "upper", "STRASSE X");
  await casing("across inline elements", "<b>ΟΔΟ</b>Σ τέλος", "lower", "<b>οδο</b>ς τέλος");
  await exact("case of a selection in the middle of a word", P("ΟΔΟΣ"), (d) => d.defaultView.getSelection().setBaseAndExtent(...at(d, "ΟΔΟΣ", 1), ...at(d, "ΟΔΟΣ", 3)),
    "font.case", { mode: "title" }, P("ΟδοΣ"));

  await step("bad arguments", async () => {
    const win = await freshWin(), d = editorDoc(win);
    d.body.innerHTML = "<p>abc</p>";
    clearUndo(win);
    selText(d, "abc", "abc");
    for (const [id, args] of [["font.name", {}], ["font.name", { name: "\"';" }], ["font.color", { color: "red" }], ["font.color", { color: "none" }],
      ["font.highlight", { color: "auto" }], ["font.size", { pt: 0 }], ["font.case", { mode: "x" }]]) {
      const r = await run(win, id, args);
      t.ok("bad argument " + id + " " + JSON.stringify(args), !r.ok && r.error === "bad-argument" && !editorOf(win).canUndo, r);
    }
  });

  // ---- at a caret: the text typed next ----
  const caretCase = (name, fixture, off, commands, want, stateWant) => step("caret " + name, async () => {
    const win = await freshWin(), d = editorDoc(win), b = d.body;
    win.document.getElementById("messageEditor").focus();
    b.innerHTML = fixture;
    clearUndo(win);
    caretAt(d, "abc", off);
    for (const [id, args] of commands) {
      const r = await run(win, id, args);
      t.ok("caret " + name + ": " + id + " ok", r.ok, r);
    }
    const s = await state(win);
    t.ok("caret " + name + ": state", Object.entries(stateWant).every(([key, x]) => s[key] === x), s);
    typeText(win, "Qw");
    await sleep(80);
    t.ok("caret " + name + ": typed", html(win) === want, sdiff(want, html(win)));
    while (editorOf(win).canUndo) await undo(win);
    t.ok("caret " + name + ": undo", html(win) === fixture, sdiff(fixture, html(win)));
  });
  await caretCase("bold", P("abc"), 1, [["font.bold", {}]], P("a<b>Qw</b>bc"), { bold: true });
  await caretCase("sub", P("abc"), 3, [["font.sub", {}]], P("abc<sub>Qw</sub>"), { sub: true });
  await caretCase("font name", P("abc"), 1, [["font.name", { name: "Arial" }]], P("a" + S("font-family: Arial, Helvetica, sans-serif", "Qw") + "bc"), { fontName: "Arial" });
  await caretCase("colour", P("abc"), 3, [["font.color", { color: "#ff0000" }]], P("abc" + red("Qw")), { color: "#ff0000" });
  await caretCase("bold, then colour", P("abc"), 1, [["font.bold", {}], ["font.color", { color: "#ff0000" }]], P("a<b>" + red("Qw") + "</b>bc"), { bold: true, color: "#ff0000" });
  await caretCase("colour, then bold", P("abc"), 1, [["font.color", { color: "#ff0000" }], ["font.bold", {}]], P("a<b>" + red("Qw") + "</b>bc"), { bold: true, color: "#ff0000" });
  await caretCase("colour, bold on and off", P("abc"), 3, [["font.color", { color: "#ff0000" }], ["font.bold", {}], ["font.bold", {}]], P("abc" + red("Qw")), { bold: false, color: "#ff0000" });
  await caretCase("italic, then size", P("abc"), 3, [["font.italic", {}], ["font.size", { pt: 14 }]], P("abc<i>" + S("font-size: 14pt", "Qw") + "</i>"), { italic: true, sizePt: 14 });
  await caretCase("bold off in bold text, then colour", P("<b>abc</b>"), 1, [["font.bold", {}], ["font.color", { color: "#ff0000" }]], P("<b>a</b>" + red("Qw") + "<b>bc</b>"), { bold: false, color: "#ff0000" });
  await caretCase("colour and highlight", P("abc"), 3, [["font.color", { color: "#ff0000" }], ["font.highlight", { color: "#ffff00" }]],
    P("abc" + S("color: #ff0000; background-color: #ffff00", "Qw")), { color: "#ff0000", highlight: "#ffff00" });
  await caretCase("superscript, then subscript", P("abc"), 3, [["font.sup", {}], ["font.color", { color: "#ff0000" }], ["font.sub", {}]], P("abc<sub>" + red("Qw") + "</sub>"), { sub: true, sup: false });
  await caretCase("auto in coloured text", P(red("abc")), 1, [["font.color", { color: "auto" }]], P(red("a") + "Qw" + red("bc")), { color: "auto" });
  await caretCase("highlight none in marked text", P(marked("abc")), 3, [["font.highlight", { color: "none" }]], P(marked("abc") + "Qw"), { highlight: "none" });
  await caretCase("highlight none in a mark element", P("<mark>abc</mark>"), 3, [["font.highlight", { color: "none" }]],
    P(S("background-color: #ffff00", "abc") + "Qw"), { highlight: "none" });
  await step("caret clear in a coloured paragraph", async () => {
    const win = await freshWin(), d = editorDoc(win), b = d.body, fixture = "<p style=\"color: #ff0000\"><b>abc</b></p>";
    win.document.getElementById("messageEditor").focus();
    b.innerHTML = fixture;
    clearUndo(win);
    caretAt(d, "abc", 1);
    const r = await run(win, "font.clear", {});
    t.ok("caret clear in a coloured paragraph: one step, block-format", r.ok && r.steps === 1 && r.notice === "block-format", r);
    t.ok("caret clear in a coloured paragraph: state", (await state(win)).bold === false, await state(win));
    typeText(win, "Qw");
    await sleep(80);
    const want = "<p style=\"color: #ff0000\"><b>a</b>Qw<b>bc</b></p>";
    t.ok("caret clear in a coloured paragraph: typed", html(win) === want, sdiff(want, html(win)));
    cmd(win, "cmd_undo");
    cmd(win, "cmd_undo");
    await sleep(50);
    t.ok("caret clear in a coloured paragraph: undo", html(win) === fixture, sdiff(fixture, html(win)));
  });
  await caretCase("grow", P("abc"), 3, [["font.grow", {}], ["font.grow", {}]], P("abc" + S("font-size: 16pt", "Qw")), { sizePt: 16 });
  await caretCase("shrink", P("abc"), 0, [["font.shrink", {}]], P(S("font-size: 12pt", "Qw") + "abc"), { sizePt: 12 });
  await caretCase("clear", P("<b><i>abc</i></b>"), 1, [["font.clear", {}]], P("<b><i>a</i></b>Qw<b><i>bc</i></b>"), { bold: false, italic: false });
  await caretCase("clear behind bold", P("<b>abc</b>"), 3, [["font.clear", {}]], P("<b>abc</b>Qw"), { bold: false });
  await caretCase("clear, then size", P("<b>abc</b>"), 1, [["font.clear", {}], ["font.size", { pt: 14 }]], P("<b>a</b>" + S("font-size: 14pt", "Qw") + "<b>bc</b>"), { bold: false, sizePt: 14 });
  await caretCase("bold, then clear", P("abc"), 1, [["font.bold", {}], ["font.clear", {}]], P("aQwbc"), { bold: false });
  await caretCase("bold, then auto in coloured text", P(red("abc")), 1, [["font.bold", {}], ["font.color", { color: "auto" }]], P(red("a") + "<b>Qw</b>" + red("bc")), { bold: true, color: "auto" });
  await caretCase("colour and auto", P("abc"), 1, [["font.color", { color: "#ff0000" }], ["font.color", { color: "auto" }]], P("aQwbc"), { color: "auto" });
  await caretCase("colour in a bold paragraph", "<p style=\"font-weight: bold\">abc</p>", 1, [["font.color", { color: "#ff0000" }]], "<p style=\"font-weight: bold\">a" + red("Qw") + "bc</p>", { bold: true, color: "#ff0000" });
  await caretCase("bold off in a heading, then colour", "<h2>abc</h2>", 3, [["font.bold", {}], ["font.color", { color: "#ff0000" }]], "<h2>abc" + S("color: #ff0000; font-weight: normal", "Qw") + "</h2>", { bold: false, color: "#ff0000" });

  // nothing to take away, or the format of the whole paragraph: nothing is written
  await step("caret, nothing written", async () => {
    const win = await freshWin(), d = editorDoc(win), b = d.body;
    for (const [fixture, id, args, notice] of [
      [P("abc"), "font.clear", {}, null], [P("abc"), "font.color", { color: "auto" }, null], [P("abc"), "font.highlight", { color: "none" }, null],
      ["<p style=\"color: #ff0000\">abc</p>", "font.clear", {}, "block-format"], ["<p style=\"color: #ff0000\">abc</p>", "font.color", { color: "auto" }, "block-format"],
    ]) {
      b.innerHTML = fixture;
      clearUndo(win);
      caretAt(d, "abc", 1);
      const r = await run(win, id, args);
      t.ok("caret " + id + " in " + fixture.replace(/</g, "[").replace(/>/g, "]"), r.ok && r.steps === 0 && r.notice === notice && html(win) === fixture && !editorOf(win).canUndo, [r, html(win)]);
    }
  });

  // letter case at a caret: the word there
  const caretIn = (text, off) => (d) => caretAt(d, text, off);
  await exact("case of the word at a caret", P("alpha be<b>ta</b> gamma"), caretIn("alpha", 7), "font.case", { mode: "upper" }, P("alpha BE<b>TA</b> gamma"));
  await exact("case at the end of a word", P("alpha beta"), caretIn("alpha", 5), "font.case", { mode: "title" }, P("Alpha beta"));
  await exact("case at a caret outside a word", P("alpha - beta"), caretIn("alpha", 7), "font.case", { mode: "upper" }, P("alpha - beta"), 0);

  // a dark editor: text on a pale fill is shown in black, and the message is as it was
  await step("fills in a dark editor", async () => {
    const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
    const theme = async (name) => {
      await (await AddonManager.getAddonByID([name, "mozilla.org"].join("@"))).enable();
      await sleep(1200);
    };
    await theme("thunderbird-compact-dark");
    try {
      const win = await freshWin(), d = editorDoc(win), W = d.defaultView;
      const fixture = '<p id="page">page <a id="link" href="https://example.test/">link</a></p>'
        + '<div id="box" style="background-color: #ddebf7">box <a id="boxlink" href="https://example.test/">link</a> <font id="own" color="#c00000">own</font>'
        + '<table><tbody><tr><td id="inner">inner</td><td id="night" style="background-color: #1f3864">night</td></tr></tbody></table></div>'
        + '<p><font color="#c00000"><span id="red" style="background-color: #ffff00">red</span></font> <span id="mark" style="background-color: #ffff00">mark</span></p>'
        + '<table><tbody><tr><td id="cell" bgcolor="#E2EFDA">cell</td><td id="white" style="background-color: #1f3864; color: #ffffff">white</td></tr></tbody></table>';
      d.body.innerHTML = fixture;
      const from = html(win);
      await sleep(900);
      const rgb = (id) => {
        const m = /^(?:rgb|color)\((srgb )?([^)]*)\)/.exec(W.getComputedStyle(d.getElementById(id)).color);
        return m[2].split(/[\s,]+/).map((v) => Math.round(m[1] ? v * 255 : v)).join(" ");
      };
      const seen = Object.fromEntries(["page", "link", "box", "boxlink", "own", "inner", "night", "red", "mark", "cell", "white"].map((id) => [id, rgb(id)]));
      const text = seen.page;
      t.ok("dark editor: its text is light", text.split(" ").every((v) => v > 200), seen);
      const same = (name, got, want) => t.ok(name, JSON.stringify(got) === JSON.stringify(want), { got, want });
      same("dark editor: text on pale fills is black, every colour of the message and of dark fills stays", seen, {
        page: text, link: seen.link, box: "1 1 1", boxlink: "0 0 238", own: "192 0 0", inner: "1 1 1", night: text, red: "192 0 0", mark: "1 1 1", cell: "1 1 1", white: "255 255 255" });
      t.ok("dark editor: nothing of it is in the document", html(win) === from && d.styleSheets.length === 0 && d.adoptedStyleSheets.length === 0
        && !d.documentElement.outerHTML.includes("editbird"), d.documentElement.outerHTML);
      const colors = [];
      for (const word of ["box", "inner", "night", "red", "mark", "cell", "white"]) {
        caretAt(d, word, 1);
        await sleep(20);
        colors.push((await state(win)).color);
      }
      same("dark editor: the panel says the colours of the message", colors, ["auto", "auto", "auto", "#c00000", "auto", "auto", "#ffffff"]);
      selText(d, "page", "page");
      await run(win, "font.highlight", { color: "#00ffff" });
      await waitFor(() => W.getComputedStyle(d.querySelector("#page span")).color.startsWith("color("), "the new highlight", 5000, 50).catch(() => null);
      d.querySelector("#page span").id = "fresh";
      t.ok("dark editor: a highlight put on now is served too", rgb("fresh") === "1 1 1", rgb("fresh"));
      if (ENV.outDir) {
        // not for the checker of the output rules: the tables of the fixture are written by hand, in short
        const stored = readBinary(await sendLaterTo(win, "dark-fills"));
        t.ok("dark editor: the stored message knows nothing of it", stored.includes("ddebf7") && !/editbird|1, 1, 1|srgb/.test(stored), stored);
      }
      // a half-clear highlight on a box, fills of a style sheet and of a gradient, dark text on the dark page
      const more = await freshWin(), e = editorDoc(more), V = e.defaultView;
      const HALF = "background-color: rgba(255, 255, 0, 0.3)";
      e.body.innerHTML = `<p id="plain">plain</p><div style="background-color: #ffffff">white <span id="half" style="${HALF}">half</span></div><p><span id="alone" style="${HALF}">alone</span></p>`
        + '<p id="gradient" style="background-image: linear-gradient(to right, #ffff00, #fff2cc)">gradient</p><p id="navy" style="background: linear-gradient(#000050, #1f3864)">navy</p>'
        + '<p><font id="dim" color="#c00000">dim <span id="dimmark" style="background-color: #ffff00">mark</span></font> <span id="gold" style="color: #ffc000">gold</span></p>'
        + '<blockquote type="cite"><style>@scope { .y { background: #ffff00; } td { background-color: #ddebf7; } }</style><p id="ruled" class="y">ruled</p><table><tbody><tr><td id="cell">cell</td></tr></tbody></table></blockquote><p class="y" id="outside">outside</p>';
      const whole = html(more), quote = e.querySelector("blockquote").outerHTML;
      await sleep(900);
      const at = (id, name = "color") => V.getComputedStyle(e.getElementById(id))[name];
      const ink = (id) => /^(rgb\(1, 1, 1\)|color\(srgb 0\.0039\d* 0\.0039\d* 0\.0039\d*\))$/.test(at(id));
      const inked = ["plain", "half", "alone", "gradient", "navy", "dim", "dimmark", "gold", "ruled", "cell", "outside"].filter(ink);
      same("dark editor: a half-clear highlight on a white box, gradients and fills of a quote's style sheet", inked, ["half", "gradient", "ruled", "cell"]);
      const edged = ["plain", "half", "dim", "dimmark", "gold", "ruled"].filter((id) => at(id, "textShadow") !== "none");
      same("dark editor: dark text keeps its colour and has an edge, on a fill it has none", [edged, at("dim")], [["dim"], "rgb(192, 0, 0)"]);
      t.ok("dark editor: the message and its quote are as they were", html(more) === whole && e.querySelector("blockquote").outerHTML === quote, html(more));
      caretAt(e, "dim", 1);
      await sleep(20);
      t.ok("dark editor: the panel says the dark colour", (await state(more)).color === "#c00000", (await state(more)).color);
      // a page with its own colours: links as on a light page, the text as stated
      const own = await freshWin(), o = editorDoc(own);
      o.body.setAttribute("bgcolor", "#ffffcc");
      o.body.setAttribute("text", "#000080");
      o.body.style.cssText = "background-color: #ffffcc; color: #000080";
      o.body.innerHTML = '<p id="text">text <a id="link" href="https://example.test/">link</a></p>';
      await sleep(900);
      const shown = ["text", "link"].map((id) => o.defaultView.getComputedStyle(o.getElementById(id)).color);
      same("dark editor: links on a page with its own colours", shown, ["rgb(0, 0, 128)", "rgb(0, 0, 238)"]);
    } finally {
      await theme("default-theme");
    }
  });

  closeAll();
  return t.result({ eml });
}
