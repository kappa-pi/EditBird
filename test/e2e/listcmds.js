/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The commands for lists and legal numbering in the running mail program: on one paragraph, over
// several, on a list of three levels, in a table cell and next to a quote; the keys Tab, Shift+Tab,
// Enter and Backspace; the mail program's own list buttons; a list pasted from Word; a web clip
// pasted into a list item; the stored messages; the context menu and the "Lists" page of the panel.
// Outputs are compared as whole bodies; each command and key is one undo step.
/* eslint-disable no-undef, no-unused-vars */
async function suite() {
  const t = checker(), eml = [];
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "").slice(0, 200)); }
  };

  // ---- what the commands write ----
  const Z = "margin-top: 0pt; margin-bottom: 0pt", S = ` style="${Z}"`;
  const TYPE = { "disc": "disc", "circle": "circle", "square": "square", "dash": "disc", "decimal": "1",
    "lower-alpha": "a", "upper-alpha": "A", "lower-roman": "i", "upper-roman": "I", "lower-greek": null };
  const CSS = (style) => (style === "dash" ? "'– '" : style);
  const li = (x, extra = "") => `<li${S}${extra}>${x}</li>`;
  const items = (...texts) => texts.map((x) => li(x)).join("");
  const ul = (x, extra = "") => `<ul${S}${extra}>${x}</ul>`;
  const ol = (x, extra = "") => `<ol${S}${extra}>${x}</ol>`;
  const p = (x) => `<p${S}>${x}</p>`;
  // a list the add-on makes, or gives a style
  const made = (tag, style, x) => `<${tag}${TYPE[style] === null ? "" : ` type="${TYPE[style]}"`} style="list-style-type: ${CSS(style)}; ${Z}">${x}</${tag}>`;
  // a list of the fixtures that got a style: the declaration is added behind what is there
  const styled = (tag, style, x) => `<${tag} style="${Z}; list-style-type: ${CSS(style)}"${TYPE[style] === null ? "" : ` type="${TYPE[style]}"`}>${x}</${tag}>`;
  const cell = (x) => `<table border="1"><tbody><tr><td>${x}</td></tr></tbody></table>`;
  // a table as the add-on writes one, for the stored message
  const CELL = '<table border="1" cellspacing="0" cellpadding="0" style="border-collapse: collapse"><tbody><tr>'
    + '<td width="300" style="width: 300px; font-family: Arial, sans-serif; font-size: 12pt">'
    + `<p${S}>in a cell</p></td></tr></tbody></table>`;
  const THREE = ol(li("a" + ol(li("b" + ol(li("c"))))) + li("d"));

  // ---- one window for the fixtures ----
  let win = null, d = null, b = null;
  const focus = () => { win.focus(); win.document.getElementById("messageEditor").focus(); };
  async function open(opts) {
    win = await freshWin(opts);
    d = editorDoc(win);
    b = d.body;
    focus();
  }
  const load = (h) => { focus(); b.innerHTML = h; clearUndo(win); };
  const run = (id, args) => csEval(win, "return CS.commands.run(arg.id, arg.args)", { id, args: args || {} });
  const state = () => csEval(win, "return CS.lists.state()");
  const steps = () => countUndo(win).n;
  const undo = async (n = 1) => { for (let i = 0; i < n; i++) cmd(win, "cmd_undo"); await sleep(50); };
  const redo = async (n = 1) => { for (let i = 0; i < n; i++) cmd(win, "cmd_redo"); await sleep(50); };
  const caret = (text, off = 1) => () => caretAt(d, text, off);
  const range = (from, to) => () => selText(d, from, to);
  const inItem = (i, off = 0) => () => d.defaultView.getSelection().collapse(b.querySelectorAll("li")[i], off);
  // from a place in one text to a place in another
  const part = (from, start, to, end) => () => d.defaultView.getSelection().setBaseAndExtent(...at(d, from, start), ...at(d, to, end));

  async function checked(name, h0, want, report) {
    const n = steps();
    t.ok(name + ": output", b.innerHTML === want, [report, sdiff(want, b.innerHTML)]);
    t.ok(name + ": one undo step", n === 1 && (!report || (report.ok && report.steps === 1 && !report.error)), [report, n]);
    await undo();
    t.ok(name + ": undo", b.innerHTML === h0, sdiff(h0, b.innerHTML));
    await redo();
    t.ok(name + ": redo", b.innerHTML === want, sdiff(want, b.innerHTML));
  }
  // A fixture, a selection, a command: the whole body afterwards, one undo step, undo and redo.
  async function exact(name, fixture, select, id, args, want) {
    await step(name, async () => {
      load(fixture);
      select();
      const h0 = b.innerHTML;
      const r = await run(id, args);
      await sleep(40);
      await checked(name, h0, want, r);
    });
  }
  // The same for a key.
  async function key(name, fixture, select, pressed, mods, want) {
    await step(name, async () => {
      load(fixture);
      select();
      const h0 = b.innerHTML;
      pressKey(win, pressed, mods);
      await waitFor(() => b.innerHTML !== h0, "a change", 5000, 30).catch(() => null);
      await sleep(80);
      await checked(name, h0, want, null);
    });
  }
  // Refused or nothing to do: the message stays and there is no undo step.
  async function refused(name, fixture, select, id, args, error) {
    await step(name, async () => {
      load(fixture);
      select();
      const h0 = b.innerHTML;
      const r = await run(id, args);
      await sleep(40);
      t.ok(name, !r.ok && r.error === error && r.steps === 0 && b.innerHTML === h0 && steps() === 0, [r, sdiff(h0, b.innerHTML)]);
    });
  }

  await step("setup", () => open());

  // ---- bullets and numbering ----
  for (const [id, tag, style] of [["list.bullets", "ul", "disc"], ["list.numbers", "ol", "decimal"]]) {
    await exact(id + " on a paragraph", p("abc") + p("x"), caret("abc"), id, {}, made(tag, style, li("abc")) + p("x"));
    await exact(id + " over several", p("abc") + p("def") + p("x"), range("abc", "def"), id, {}, made(tag, style, items("abc", "def")) + p("x"));
    await exact(id + " in a cell", cell(p("abc")) + p("x"), caret("abc"), id, {}, cell(made(tag, style, li("abc"))) + p("x"));
    await exact(id + " off again", made(tag, style, items("abc", "def")) + p("x"), range("abc", "def"), id, {}, p("abc") + p("def") + p("x"));
  }
  await exact("numbering joins the list before", ol(li("abc")) + p("def"), caret("def"), "list.numbers", {}, ol(items("abc", "def")));
  await exact("bullets become numbers, three levels", ul(li("a" + ul(li("b" + ul(li("c"))))) + li("d")), range("a", "d"), "list.numbers", {},
    styled("ol", "decimal", li("a" + styled("ol", "lower-alpha", li("b" + styled("ol", "lower-roman", li("c"))))) + li("d")));

  // ---- the kinds ----
  for (const style of Object.keys(TYPE)) {
    const tag = ["disc", "circle", "square", "dash"].includes(style) ? "ul" : "ol";
    const list = tag === "ul" ? ul : ol;
    await exact("type " + style + " on a list", list(items("abc", "def")), caret("abc"), "list.type", { style }, styled(tag, style, items("abc", "def")));
    await exact("type " + style + " on a paragraph", p("abc"), caret("abc"), "list.type", { style }, made(tag, style, li("abc")));
  }
  await exact("type of the inner level only", THREE, caret("b", 0), "list.type", { style: "upper-roman" },
    ol(li("a" + styled("ol", "upper-roman", li("b" + ol(li("c"))))) + li("d")));
  await exact("type in a cell", cell(ol(items("abc"))), caret("abc"), "list.type", { style: "square" }, cell(styled("ul", "square", li("abc"))));

  // ---- start, restart, continue ----
  await exact("start at 5", ol(items("a", "b")) + p("x"), caret("b", 0), "list.start", { start: 5 },
    ol(li("a", ' value="5"') + li("b"), ' start="5"') + p("x"));
  await exact("start at 5 in a cell", cell(ol(items("a", "b"))), caret("a", 0), "list.start", { start: 5 },
    cell(ol(li("a", ' value="5"') + li("b"), ' start="5"')));
  await exact("restart", ol(items("a", "b", "c")), caret("b", 0), "list.restart", {},
    ol(li("a")) + ol(li("b", ' value="1"') + li("c"), ' start="1"'));
  await exact("restart in a cell", cell(ol(items("a", "b"))), caret("b", 0), "list.restart", {},
    cell(ol(li("a")) + ol(li("b", ' value="1"'), ' start="1"')));
  await exact("restart on the second level", THREE.replace(li("d"), "") , caret("c", 0), "list.restart", { value: 3 },
    ol(li("a" + ol(li("b" + ol(li("c", ' value="3"'), ' start="3"'))))));
  await exact("continue across a paragraph", ol(items("a", "b")) + p("mid") + ol(li("c", ' value="1"'), ' start="1"'), caret("c", 0),
    "list.continue", {}, ol(items("a", "b")) + p("mid") + ol(li("c", ' value="3"'), ' start="3"'));
  await exact("continue joins the list before", ol(li("a")) + ol(li("b")), caret("b", 0), "list.continue", {}, ol(items("a", "b")));
  await exact("continue joins in a cell", cell(ol(li("a")) + ol(li("b"))), caret("b", 0), "list.continue", {}, cell(ol(items("a", "b"))));

  // ---- levels ----
  await exact("indent", ol(items("a", "b", "c")), caret("b", 0), "list.indent", {}, ol(li("a" + made("ol", "lower-alpha", li("b"))) + li("c")));
  await exact("indent over several", ol(items("a", "b", "c")), range("b", "c"), "list.indent", {},
    ol(li("a" + made("ol", "lower-alpha", items("b", "c")))));
  await exact("indent to the third level", ol(li("a" + ol(items("b", "c")))), caret("c", 0), "list.indent", {},
    ol(li("a" + ol(li("b" + made("ol", "lower-alpha", li("c")))))));
  await exact("indent in a cell", cell(ul(items("a", "b"))), caret("b", 0), "list.indent", {}, cell(ul(li("a" + made("ul", "circle", li("b"))))));
  await exact("outdent from the third level", THREE, caret("c", 0), "list.outdent", {}, ol(li("a" + ol(items("b", "c"))) + li("d")));
  await exact("outdent from the first level", ul(items("a", "b", "c")), caret("b", 0), "list.outdent", {}, ul(li("a")) + p("b") + ul(li("c")));
  await exact("outdent in a cell", cell(ul(li("a" + ul(li("b"))))), caret("b", 0), "list.outdent", {}, cell(ul(items("a", "b"))));
  await exact("scheme numbers on three levels", ul(li("a" + ul(li("b" + ul(li("c"))))) + li("d")), caret("c", 0), "list.scheme", { scheme: "numbers" },
    styled("ol", "decimal", li("a" + styled("ol", "lower-alpha", li("b" + styled("ol", "lower-roman", li("c"))))) + li("d")));
  await exact("scheme bullets on three levels", THREE, caret("a", 0), "list.scheme", { scheme: "bullets" },
    styled("ul", "disc", li("a" + styled("ul", "circle", li("b" + styled("ul", "square", li("c"))))) + li("d")));
  await exact("the editor's list in a list is repaired", "<ul><li>a</li><ul><li>b</li></ul><li>c</li></ul>", caret("c", 0), "list.indent", {},
    ul(li("a" + ul(items("b", "c")))));

  // ---- refused ----
  await refused("the first item cannot go in", ul(items("a", "b")), caret("a", 0), "list.indent", {}, "first-item");
  await refused("no list: indent", p("abc"), caret("abc"), "list.indent", {}, "not-in-list");
  await refused("an unknown kind", p("abc"), caret("abc"), "list.type", { style: "stars" }, "bad-argument");
  await refused("nothing to continue", ol(items("a")), caret("a", 0), "list.continue", {}, "no-previous");
  await refused("no numbered paragraph", p("abc"), caret("abc"), "legal.level", { by: 1 }, "not-legal");
  for (const [id, args] of [["list.bullets", {}], ["list.indent", {}], ["list.type", { style: "square" }], ["legal.apply", {}]]) {
    await refused(id + " in a quote", "<p>own</p><blockquote type=\"cite\"><ul><li>q1</li><li>q2</li></ul><p>quoted</p></blockquote>",
      caret(id === "legal.apply" ? "quoted" : "q2", 0), id, args, "fence");
  }

  // ---- the state ----
  await step("state", async () => {
    load(ol(li("a") + li("b" + made("ol", "lower-alpha", li("c"))), ' start="4"') + p("x"));
    caretAt(d, "c", 0);
    const inner = await state();
    caretAt(d, "b", 0);
    const outer = await state();
    caretAt(d, "x", 0);
    const out = await state();
    t.ok("state: list, kind, style, level, start, number", inner.inList && inner.kind === "number" && inner.style === "lower-alpha" && inner.level === 2
      && inner.start === 1 && inner.number === 1 && outer.level === 1 && outer.start === 4 && outer.number === 5 && out.inList === false, [inner, outer, out]);
  });

  // ---- keys ----
  await key("Tab at the start of an item", ol(items("a", "b")), caret("b", 0), "Tab", {}, ol(li("a" + made("ol", "lower-alpha", li("b")))));
  await key("Tab inside an item", ul(items("a", "bbbb")), caret("bbbb", 2), "Tab", {}, ul(li("a" + made("ul", "circle", li("bbbb")))));
  await key("Tab with items selected", ol(items("a", "bb", "cc")), range("bb", "cc"), "Tab", {}, ol(li("a" + made("ol", "lower-alpha", items("bb", "cc")))));
  await key("Shift+Tab goes a level out", ol(li("a" + ol(li("b")))), caret("b", 0), "Tab", { Shift: true }, ol(items("a", "b")));
  await key("Shift+Tab on the first level leaves the list", ol(items("a", "b")), caret("b", 0), "Tab", { Shift: true }, ol(li("a")) + p("b"));
  // A list pasted from elsewhere mixes kinds: an item that goes out and comes back finds the one it had.
  await step("out and in again", async () => {
    const CIRCLE = made("ul", "circle", items("bb", "cc")), mixed = ol(li("a" + CIRCLE) + li("d")), out = ol(li("a") + items("bb", "cc") + li("d"));
    for (const [name, select, go] of [["the commands", range("bb", "cc"), (id) => run(id)], ["Tab", range("bb", "cc"), (id) => pressKey(win, "Tab", id === "list.outdent" ? { Shift: true } : {})]]) {
      load(mixed);
      select();
      await go("list.outdent");
      await sleep(80);
      t.ok(`out and in again, ${name}: out`, b.innerHTML === out, b.innerHTML);
      await go("list.indent");
      await sleep(80);
      t.ok(`out and in again, ${name}: the circles are back`, b.innerHTML === mixed && steps() === 2, [b.innerHTML, steps()]);
    }
    load(ol(li("a" + made("ul", "square", li("bb" + made("ul", "circle", li("cc")))))));
    const deep = b.innerHTML;
    caretAt(d, "cc", 1);
    for (const id of ["list.outdent", "list.outdent", "list.indent", "list.indent"]) { await run(id); await sleep(40); }
    t.ok("two levels out and in again: both kinds are back", b.innerHTML === deep, sdiff(deep, b.innerHTML));
    load(out);
    range("bb", "cc")();
    await run("list.indent");
    await sleep(40);
    t.ok("items that were never deeper follow the list they are in", b.innerHTML === ol(li("a" + made("ol", "lower-alpha", items("bb", "cc"))) + li("d")), b.innerHTML);
  });
  await step("Tab on the first item", async () => {
    load(ul(items("a", "b")));
    caretAt(d, "a", 0);
    const h0 = b.innerHTML;
    pressKey(win, "Tab");
    await sleep(150);
    t.ok("Tab on the first item: nothing, no step", b.innerHTML === h0 && steps() === 0, [b.innerHTML, steps()]);
  });
  await key("Enter after an item with a number of its own", ol(li("ab", ' value="3"'), ' start="3"'), caret("ab", 2), "Enter", {},
    ol(li("ab", ' value="3"') + li("<br>"), ' start="3"'));
  await key("Enter inside such an item", ol(li("ab", ' value="3"'), ' start="3"'), caret("ab", 1), "Enter", {},
    ol(li("a", ' value="3"') + li("b"), ' start="3"'));
  await key("Enter in coloured text of such an item", ol(li('<span style="color: #ff0000">ab</span>', ' value="3"'), ' start="3"'), caret("ab", 2),
    // the white space behind the list is the door's: it keeps a line break at the very end
    "Enter", {}, ol(li('<span style="color: #ff0000">ab</span>', ' value="3"') + li('<span style="color: #ff0000"><br></span>'), ' start="3"') + "\n");
  await key("Enter on an empty item of a sub-list", ol(li("a" + ol(li("b") + li("<br>")))), inItem(2), "Enter", {},
    ol(li("a" + ol(li("b"))) + li("<br>")));
  await key("Enter at the end of an item with a sub-list", ol(li("a") + li("two" + ol(li("b"))) + li("d")), caret("two", 3), "Enter", {},
    ol(li("a") + li("two") + li("<br>" + ol(li("b"))) + li("d")));
  await key("Enter behind bold text before a sub-list", ul(li("<b>two</b>" + ul(li("b")))), caret("two", 3), "Enter", {},
    ul(li("<b>two</b>") + li("<b><br></b>" + ul(li("b")))));
  await step("Enter before a sub-list, then text", async () => {
    load(ul(li("a" + ul(li("bb" + ul(li("c")))))));
    caretAt(d, "bb", 2);
    pressKey(win, "Enter");
    await sleep(80);
    typeText(win, "new");
    await sleep(80);
    t.ok("Enter before a sub-list: the text is in an item of the same level", b.innerHTML === ul(li("a" + ul(li("bb") + li("new" + ul(li("c"))))))
      && steps() === 2, [b.innerHTML, steps()]);
  });
  const VALUE = ol(li("abcd", ' value="3"') + li("efgh") + li("ijkl"), ' start="3"');
  await key("Enter over the end of a numbered item and the next one", VALUE, part("abcd", 2, "efgh", 2), "Enter", {},
    ol(li("ab", ' value="3"') + li("gh") + li("ijkl"), ' start="3"'));
  await key("Enter over a whole item between two", VALUE, part("abcd", 2, "ijkl", 2), "Enter", {}, ol(li("ab", ' value="3"') + li("kl"), ' start="3"'));
  await key("Enter from a numbered item into its sub-list", ol(li("abcd" + ol(items("efgh", "ijkl")), ' value="3"'), ' start="3"'),
    part("abcd", 2, "ijkl", 2), "Enter", {}, ol(li("ab" + ol(li("kl")), ' value="3"'), ' start="3"'));
  await key("Backspace at the start of an item", ul(items("a", "b", "c")), caret("b", 0), "Backspace", {}, ul(li("a" + p("b")) + li("c")));
  await key("Backspace at the start of that paragraph", ul(li("a" + p("b")) + li("c")), caret("b", 0), "Backspace", {},
    ul(li("a")) + p("b") + ul(li("c")));
  await key("Backspace at the start of the first item", ul(items("a", "b")), caret("a", 0), "Backspace", {}, p("a") + ul(li("b")));
  await key("Backspace at the start of the first item of a sub-list", ul(li("a" + ul(items("b", "c")))), caret("b", 0), "Backspace", {},
    ul(li("a" + p("b") + ul(li("c")))));
  await key("Backspace on an empty item", ul(li("a") + li("<br>")), inItem(1), "Backspace", {}, ul(li("a" + p("<br>"))));
  await step("Backspace twice", async () => {
    load(ol(items("a", "b", "c")));
    caretAt(d, "b", 0);
    const h0 = b.innerHTML;
    pressKey(win, "Backspace");
    await sleep(150);
    const h1 = b.innerHTML;
    pressKey(win, "Backspace");
    await sleep(150);
    const h2 = b.innerHTML, n = steps();
    t.ok("Backspace twice: out of the list, c keeps its number", h2 === ol(li("a")) + p("b") + ol(li("c", ' value="2"'), ' start="2"'), h2);
    await undo();
    const u1 = b.innerHTML;
    await undo();
    t.ok("Backspace twice: two undo steps, each takes back one key", n === 2 && u1 === h1 && b.innerHTML === h0, [n, sdiff(h1, u1), sdiff(h0, b.innerHTML)]);
  });

  // ---- legal numbering ----
  const HANG = { 1: "margin-left: 18pt; text-indent: -18pt", 2: "margin-left: 39.6pt; text-indent: -21.6pt" };
  const num = (level, n, x) => `<p style="${Z}; ${HANG[level]}"><span data-cs-num="l${level} dot n${n}">${n}${"&nbsp;".repeat(level === 1 ? 2 : 1)} </span>${x}</p>`;
  const LEGAL = num(1, "1.", "one") + num(1, "2.", "two") + num(1, "3.", "three");
  await exact("legal.apply on a paragraph", p("one") + p("x"), caret("one"), "legal.apply", {}, num(1, "1.", "one") + p("x"));
  await exact("legal.apply over several", p("one") + p("two") + p("three"), range("one", "three"), "legal.apply", {}, LEGAL);
  await exact("legal.apply in a cell", cell(p("one") + p("two")), range("one", "two"), "legal.apply", {}, cell(num(1, "1.", "one") + num(1, "2.", "two")));
  await exact("legal.level in", LEGAL, caret("two"), "legal.level", { by: 1 }, num(1, "1.", "one") + num(2, "1.1.", "two") + num(1, "2.", "three"));
  await exact("legal.level out", num(1, "1.", "one") + num(2, "1.1.", "two"), caret("two"), "legal.level", { by: -1 }, num(1, "1.", "one") + num(1, "2.", "two"));
  await exact("legal level 2 without a level 1 before it", p("one") + p("two"), caret("one"), "legal.apply", { level: 2 }, num(2, "1.1.", "one") + p("two"));
  await exact("legal.remove", LEGAL, caret("two"), "legal.remove", {},
    num(1, "1.", "one") + `<p style="${Z}">two</p>` + num(1, "2.", "three"));
  await step("legal: a level-2 item inserted, then Renumber", async () => {
    load(num(1, "1.", "one") + p("new") + num(1, "2.", "three"));
    caretAt(d, "new");
    const h0 = b.innerHTML;
    const r = await run("legal.apply", { level: 2 });
    await sleep(40);
    await checked("legal: a level-2 item inserted", h0, num(1, "1.", "one") + num(2, "1.1.", "new") + num(1, "2.", "three"), r);
  });
  await exact("legal.renumber, the whole message", num(1, "4.", "one") + num(1, "4.", "two") + p("x") + num(1, "9.", "three"), caret("x", 0),
    "legal.renumber", {}, num(1, "1.", "one") + num(1, "2.", "two") + p("x") + num(1, "3.", "three"));
  await exact("legal.renumber, the selection", num(1, "1.", "one") + num(1, "7.", "two") + num(1, "8.", "three"), range("two", "two"),
    "legal.renumber", {}, num(1, "1.", "one") + num(1, "2.", "two") + num(1, "8.", "three"));
  await step("legal numbers on both sides of a quote", async () => {
    const q = "<blockquote type=\"cite\"><p>quoted</p></blockquote>";
    load(num(1, "5.", "one") + q + num(1, "9.", "two"));
    const h0 = b.innerHTML;
    caretAt(d, "one");
    const r = await run("legal.renumber", {});
    await sleep(60);
    const h1 = b.innerHTML, n = steps();
    t.ok("renumber around a quote: both sides, the quote untouched", h1 === num(1, "1.", "one") + q + num(1, "2.", "two"), [r, sdiff(num(1, "1.", "one") + q + num(1, "2.", "two"), h1)]);
    t.note("renumber around a quote: " + n + " undo steps, report " + JSON.stringify(r));
    await undo(n);
    t.ok("renumber around a quote: undo", b.innerHTML === h0, sdiff(h0, b.innerHTML));
  });
  await key("Tab in a numbered paragraph", LEGAL, caret("two", 0), "Tab", {}, num(1, "1.", "one") + num(2, "1.1.", "two") + num(1, "2.", "three"));
  await key("Tab with numbered paragraphs selected", LEGAL, range("two", "three"), "Tab", {},
    num(1, "1.", "one") + num(2, "1.1.", "two") + num(2, "1.2.", "three"));
  await key("Shift+Tab in a numbered paragraph", num(1, "1.", "one") + num(2, "1.1.", "two"), caret("two", 0), "Tab", { Shift: true },
    num(1, "1.", "one") + num(1, "2.", "two"));

  // ---- the mail program's own list buttons ----
  for (const [command, tag, style] of [["cmd_ul", "ul", "disc"], ["cmd_ol", "ol", "decimal"]]) {
    await step(command, async () => {
      load(p("abc") + p("x"));
      caretAt(d, "abc");
      const h0 = b.innerHTML;
      cmd(win, command);
      await waitFor(() => b.innerHTML !== h0, "a change", 6000, 30).catch(() => null);
      await sleep(150);
      await checked(command + ": the add-on's list", h0, made(tag, style, li("abc")) + p("x"), null);
    });
  }

  // the same buttons, and the add-on's commands, on typed legal numbers: the numbers go first
  await exact("numbering on a numbered paragraph", LEGAL, caret("two"), "list.numbers", {},
    num(1, "1.", "one") + made("ol", "decimal", li("two")) + num(1, "2.", "three"));
  await exact("bullets on all numbered paragraphs", LEGAL + p("x"), range("one", "three"), "list.bullets", {}, made("ul", "disc", items("one", "two", "three")) + p("x"));
  await exact("a kind of list on a numbered paragraph", LEGAL, caret("three"), "list.type", { style: "square" },
    num(1, "1.", "one") + num(1, "2.", "two") + made("ul", "square", li("three")));
  await exact("numbering on a numbered paragraph in a cell", cell(num(1, "1.", "one") + num(1, "2.", "two")), caret("one"), "list.numbers", {},
    cell(made("ol", "decimal", li("one")) + num(1, "1.", "two")));
  await step("numbering before a quote", async () => {
    const q = "<blockquote type=\"cite\"><p>quoted</p></blockquote>";
    load(num(1, "1.", "one") + num(1, "2.", "two") + q + num(1, "3.", "three"));
    caretAt(d, "one");
    const h0 = b.innerHTML, r = await run("list.numbers");
    await sleep(40);
    // what stands behind the quote is counted by the next "renumber"
    await checked("numbering before a quote", h0, made("ol", "decimal", li("one")) + num(1, "1.", "two") + q + num(1, "3.", "three"), r);
  });
  await step("legal numbers on paragraphs without margins", async () => {
    load("<p>one</p><p>two</p>");
    selText(d, "one", "two");
    await run("legal.apply", {});
    await sleep(40);
    const spaces = [...b.innerHTML.matchAll(/margin-(?:top|bottom): ([\d.]+)pt/g)].map((m) => Number(m[1]));
    t.ok("legal numbers: the space is a whole or a half point", spaces.length === 4 && spaces.some((x) => x > 0) && spaces.every((x) => Number.isInteger(x * 2)), b.innerHTML);
  });

  // ---- the mail program's own indent commands in a list ----
  const DEEP = ol(li("a") + li("b" + ol(li("c") + li("d" + ol(li("e"))))) + li("f")) + p("x");
  const F_IN = ol(li("a") + li("b" + ol(li("c") + li("d" + ol(li("e"))) + li("f")))) + p("x");
  const D_OUT = ol(li("a") + li("b" + ol(li("c"))) + li("d" + ol(li("e"))) + li("f")) + p("x");
  const E_OUT = ol(li("a") + li("b" + ol(li("c") + li("d") + li("e"))) + li("f")) + p("x");
  for (const [name, at, press, want] of [
    ["indent", "f", () => cmd(win, "cmd_indent"), F_IN], ["outdent of an item with a sub-list", "d", () => cmd(win, "cmd_outdent"), D_OUT],
    ["outdent of the last item of a level", "e", () => cmd(win, "cmd_outdent"), E_OUT],
    ["outdent on the first level", "a", () => cmd(win, "cmd_outdent"), p("a") + DEEP.replace(li("a"), "")],
    ["Ctrl+]", "f", () => pressKey(win, "]", { Control: true }), F_IN], ["Ctrl+[", "d", () => pressKey(win, "[", { Control: true }), D_OUT],
  ]) {
    await step("own " + name, async () => {
      load(DEEP);
      caretAt(d, at, 0);
      const h0 = b.innerHTML;
      press();
      await waitFor(() => b.innerHTML !== h0, "a change", 6000, 30).catch(() => null);
      await sleep(150);
      await checked("own " + name, h0, want, null);
    });
  }
  await step("own indent on the first item and on a paragraph", async () => {
    load(DEEP);
    caretAt(d, "a", 0);
    const h0 = b.innerHTML;
    cmd(win, "cmd_indent");
    await sleep(300);
    t.ok("own indent on the first item: nothing, no step", b.innerHTML === h0 && steps() === 0, [b.innerHTML, steps()]);
    caretAt(d, "x", 0);
    cmd(win, "cmd_indent");
    await sleep(300);
    t.ok("own indent on a paragraph stays the editor's", b.querySelector("blockquote")?.textContent === "x" && steps() === 1, [b.innerHTML, steps()]);
  });

  // ---- lists beside a quote, in a reply ----
  let replyWindow = null;
  await step("a reply", async () => {
    await open({ reply: true });
    ownText(d, p("mine one") + p("mine two"), "top");
    clearUndo(win);
    const g = quoteGuard(d), parts = () => [g.prefix.outerHTML, g.quote.outerHTML, g.signature.outerHTML].join("");
    const q0 = parts(), h0 = b.innerHTML;
    const results = [];
    selText(d, "mine one", "mine two");
    results.push(await run("list.numbers"));
    for (const [at, id, args] of [["mine two", "list.indent"], ["mine two", "list.type", { style: "square" }], ["mine two", "list.outdent"],
      ["mine two", "list.restart"], ["mine two", "list.continue"], ["mine one", "list.start", { start: 3 }], ["mine one", "list.scheme", { scheme: "bullets" }]]) {
      caretAt(d, at, 0);
      results.push(await run(id, args));
      await sleep(30);
    }
    t.ok("reply: every list command on own text, quote untouched", results.every((r) => r.ok && r.steps === 1) && parts() === q0,
      [results.map((r) => r.ok ? r.steps : r.error), sdiff(q0, parts())]);
    const n = steps();
    await undo(n);
    t.ok("reply: undo of all", n === results.length && b.innerHTML === h0, [n, sdiff(h0, b.innerHTML)]);
    await redo(n);
    caretAt(d, "mine one", 0);
    eml.push(await sendLaterTo(win, "lists-reply"));
  });

  // ---- a list from Word ----
  const WORD = "<html xmlns:o=\"urn:schemas-microsoft-com:office:office\" xmlns:w=\"urn:schemas-microsoft-com:office:word\"><head>"
    + "<meta name=Generator content=\"Microsoft Word 15\"><style>@list l0 {mso-list-id:1;} @list l0:level1 {mso-level-number-format:decimal;mso-level-text:\"%1.\";} "
    + "@list l0:level2 {mso-level-number-format:alpha-lower;mso-level-text:\"%2.\";}</style></head><body>"
    + [["1", "1.", "alpha"], ["1", "2.", "beta"], ["1", "3.", "gamma"]].map(([level, mark, x]) => `<p class=MsoListParagraph style='mso-list:l0 level${level} lfo1;text-indent:-18.0pt'>`
      + `<![if !supportLists]><span style='mso-list:Ignore'>${mark}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp; </span></span><![endif]>${x}</p>`).join("")
    + "</body></html>";
  await step("a list pasted from Word", async () => {
    await open();
    load("<p><br></p>");
    d.defaultView.getSelection().collapse(b.firstChild, 0);
    await csEval(win, `
      const event = new window.ClipboardEvent("paste", {bubbles: true, cancelable: true});
      event.clipboardData.setData("text/html", arg);
      event.clipboardData.setData("text/plain", "alpha beta gamma");
      getSelection().anchorNode.dispatchEvent(event);
      return event.defaultPrevented;`, WORD);
    await waitFor(() => b.querySelector("ol li"), "the pasted list", 8000, 50);
    await sleep(300);
    const pasted = b.innerHTML;
    t.note("Word paste: " + pasted);
    t.ok("Word: a real list", b.querySelectorAll("ol > li").length === 3 && !b.querySelector("ol ol"), pasted);
    const list = () => b.querySelector("ol");
    const texts = () => [...b.querySelectorAll("li")].map((x) => x.firstChild.textContent.trim()).join(",");
    for (const [name, at, id, args, ok] of [
      ["restart", "beta", "list.restart", {}, () => b.querySelectorAll("ol").length === 2 && b.querySelectorAll("ol")[1].querySelector("li").getAttribute("value") === "1"],
      ["continue", "beta", "list.continue", {}, () => b.querySelectorAll("ol").length === 1],
      ["level in", "beta", "list.indent", {}, () => !!list().querySelector("li > ol > li") && !b.querySelector("ol > ol")],
      ["level out", "beta", "list.outdent", {}, () => !list().querySelector("ol")],
    ]) {
      clearUndo(win);
      caretAt(d, at, 0);
      const h0 = b.innerHTML, r = await run(id, args);
      await sleep(40);
      const h1 = b.innerHTML, n = steps();
      t.ok("Word list: " + name, r.ok && r.steps === 1 && n === 1 && ok() && texts() === "alpha,beta,gamma", [r, n, h1]);
      t.note("Word list after " + name + ": " + h1);
      await undo();
      t.ok("Word list: " + name + ": undo", b.innerHTML === h0, sdiff(h0, b.innerHTML));
      await redo();
      t.ok("Word list: " + name + ": redo", b.innerHTML === h1, sdiff(h1, b.innerHTML));
    }
    caretAt(d, "beta", 0);
    await run("list.restart");
    eml.push(await sendLaterTo(win, "lists-word"));
  });

  // ---- a web clip pasted into a list item ----
  await step("a web clip in a list item", async () => {
    await open();
    load(ul(items("ab", "cd")));
    caretAt(d, "ab", 2);
    const h0 = b.innerHTML;
    await csEval(win, `
      const event = new window.ClipboardEvent("paste", {bubbles: true, cancelable: true});
      event.clipboardData.setData("text/html", "<ul><li>web one</li><li>web two</li></ul>");
      event.clipboardData.setData("text/plain", "web one web two");
      getSelection().anchorNode.parentNode.dispatchEvent(event);
      return event.defaultPrevented;`);
    await waitFor(() => b.innerHTML !== h0, "a change", 8000, 50).catch(() => null);
    await sleep(300);
    t.note("web clip in an item: " + steps() + " step(s): " + b.innerHTML);
    caretAt(d, "cd", 0);
    const r = await run("list.indent");
    await sleep(40);
    t.ok("web clip in an item: the list commands work on the result", r.ok && !b.querySelector("ul > ul"), [r, b.innerHTML]);
    t.note("web clip, then indent: " + b.innerHTML);
  });

  // ---- a message with everything, stored ----
  await step("a new message", async () => {
    await open();
    load([p("title"), p("one"), p("two"), p("three"), p("four"), p("x"), p("five"), p("six"), p("y"), CELL, p("z"),
      p("clause one"), p("clause two"), p("clause three"), p("end")].join(""));
    const results = [];
    const on = async (select, id, args) => { select(); results.push(await run(id, args)); await sleep(30); };
    await on(range("one", "four"), "list.numbers");
    await on(caret("two", 0), "list.indent");
    await on(caret("three", 0), "list.indent");
    await on(caret("three", 0), "list.indent");
    await on(caret("four", 0), "list.restart");
    await on(range("five", "six"), "list.type", { style: "dash" });
    await on(caret("in a cell"), "list.type", { style: "lower-greek" });
    await on(range("clause one", "clause three"), "legal.apply");
    await on(caret("clause two"), "legal.level", { by: 1 });
    t.ok("new message: all commands ran", results.every((r) => r.ok), results);
    eml.push(await sendLaterTo(win, "lists-all"));
  });

  // ---- a window that opens: as soon as commands may run, all of them are there ----
  // The mail program puts the compose scripts in one after the other, with other work between them.
  await step("a window that opens", async () => {
    const names = await commandNames(), first = [];
    for (let i = 0; i < 4; i++) {
      const before = new Set(composeWindows());
      const opening = openCompose(), until = Date.now() + 20000;
      let missing = null;
      while (missing === null && Date.now() < until) {
        try {
          const context = contentScriptContext(composeWindows().find((w) => !before.has(w)));
          missing = JSON.parse(Cu.evalInSandbox("JSON.stringify(typeof CS === 'object' && CS.commands && CS.commands.isPlainText() !== null ? "
            + JSON.stringify(names) + ".filter((id) => !CS.commands.has(id)) : null)", context.cloneScope));
        } catch { /* no window, no message or no script in it yet */ }
        await sleep(1);
      }
      first.push(missing);
      closeNoSave(await opening);
    }
    t.ok("a window that opens: no command is unknown when commands may run", names.length > 40 && first.every((m) => m && m.length === 0), { of: names.length, first });
  });

  // ---- the compose scripts put into the window a second time ----
  await step("the scripts a second time", async () => {
    await open();
    const { js } = JSON.parse(await IOUtils.readUTF8(PathUtils.join(ENV.addonDir, "manifest.json"))).compose_scripts[0];
    for (const file of js) {
      Cu.evalInSandbox(await IOUtils.readUTF8(PathUtils.join(ENV.addonDir, ...file.split("/"))), contentScriptContext(win).cloneScope, "latest", file, 1);
    }
    await commandsReady(win);
    const names = await commandNames();
    const lost = await csEval(win, "return arg.filter((id) => !CS.commands.has(id))", names);
    t.ok("second time: all commands are there", names.length > 40 && lost.length === 0, { of: names.length, lost });
    await key("second time: Tab", ul(items("a", "b")), caret("b", 0), "Tab", {}, ul(li("a" + made("ul", "circle", li("b")))));
    await exact("second time: numbering", p("abc"), caret("abc"), "list.numbers", {}, made("ol", "decimal", li("abc")));
    t.ok("second time: the state", (await state()).kind === "number", await state());
  });

  // ---- the context menu ----
  await step("context menu", async () => {
    await open();
    const menu = win.document.getElementById("msgComposeContext");
    const shown = async (selector, text) => {
      caretAt(d, text, 0);
      await openContextMenu(win, d.querySelector(selector));
      const ours = [...menu.querySelectorAll("menu, menuitem")].filter((e) => /^editbird/.test(e.id) && !e.hidden);
      return ours;
    };
    load(ul(items("abc", "def")) + p("x"));
    let ours = await shown("li", "abc");
    const inside = ours.map((e) => e.getAttribute("label"));
    t.ok("menu: inside a list it has the list entries", ["Lists", "Increase list level", "Decrease list level", "Restart at 1", "Continue numbering"].every((x) => inside.includes(x)), inside);
    menu.hidePopup();
    await waitFor(() => menu.state === "closed", "the menu to close", 8000, 100);
    // the next menu, elsewhere, does not begin with what this one had
    caretAt(d, "x", 0);
    rightClick(d, d.querySelector("body > p"));
    await waitFor(() => menu.state === "open", "the context menu", 8000, 5);
    const early = [];
    for (let i = 0; i < 40; i++) {
      for (const e of menu.querySelectorAll("menu, menuitem")) if (/_(menu-groupLists|table-window|menu-groupPicture)$/.test(e.id) && !e.hidden) early.push(`${i * 10} ms ${e.id}`);
      await sleep(10);
    }
    t.ok("menu: outside a list the list entries are not there for a moment either", early.length === 0, early.slice(0, 5));
    menu.hidePopup();
    await waitFor(() => menu.state === "closed", "the menu to close", 8000, 100);
    caretAt(d, "def", 0);
    clearUndo(win);
    ours = await shown("li:last-child", "def");
    const h0 = b.innerHTML;
    ours.find((e) => e.id.endsWith("_list-indent")).doCommand();
    menu.hidePopup();
    await waitFor(() => b.innerHTML !== h0, "a change", 6000, 50).catch(() => null);
    await sleep(150);
    t.ok("menu: an entry changes the level", b.innerHTML === ul(li("abc" + made("ul", "circle", li("def")))) + p("x") && steps() === 1, [b.innerHTML, steps()]);
    ours = await shown("body > p", "x");
    const outside = ours.map((e) => e.getAttribute("label"));
    t.ok("menu: outside a list it has none", !outside.includes("Lists") && !outside.includes("Increase list level") && outside.length > 0, outside);
    menu.hidePopup();
  });

  // ---- the "Lists" page of the panel ----
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  const panelView = () => [...ExtensionParent.GlobalManager.getExtension(ENV.addonId).views].find((v) => {
    const spec = v.xulBrowser?.currentURI?.spec || v.uri?.spec || "";
    return v.xulBrowser?.messageManager && spec.includes("/ui/panel/panel.html") && !spec.includes("?window=");
  });
  async function inPage(code, data = null) {
    const mm = panelView().xulBrowser.messageManager;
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
  const page = (code, what) => waitFor(() => inPage(code), what, 8000, 150);
  const click = (selector) => inPage("const e = d.querySelector(arg); if (!e || e.disabled) throw new Error('no usable control ' + arg); e.click();", selector);
  const changedFrom = async (h0) => {
    await waitFor(() => b.innerHTML !== h0, "a change", 6000, 50).catch(() => null);
    await sleep(200);
    return b.innerHTML;
  };
  await step("the panel", async () => {
    await csEval(win, "await browser.storage.local.set({settings: {language: 'en', open: 'popup'}})");
    await sleep(400);
    load(p("abc") + p("x"));
    caretAt(d, "abc");
    win.document.querySelector("[id*='composeAction']").click();
    await waitFor(() => panelView(), "the popup", 15000, 100);
    await page("return !!d.getElementById('tab-lists') && !!d.getElementById('size').value;", "the panel");
    await click("#tab-lists");
    const size = await page("return {height: d.documentElement.scrollHeight, view: " + VIEW_SIZE + "[1], wide: d.documentElement.scrollWidth <= " + VIEW_SIZE + "[0], "
      + "texts: [...d.querySelectorAll('#page-lists button')].map((e) => e.textContent)};", "the page");
    t.note("lists page: " + JSON.stringify(size));
    t.ok("panel: the page fits a popup", size.height <= size.view && size.view <= 600 && size.wide, size);
    let h0 = b.innerHTML;
    await click("#list-numbers");
    t.ok("panel: numbering", await changedFrom(h0) === made("ol", "decimal", li("abc")) + p("x") && steps() === 1, b.innerHTML);
    await page("return d.getElementById('list-numbers').getAttribute('aria-pressed') === 'true' && d.getElementById('list-type').value === 'decimal' "
      + "&& d.getElementById('list-start').value === '1' && d.getElementById('list-level').textContent === '1';", "the state to follow");
    t.ok("panel: shows kind, level and start", true);
    h0 = b.innerHTML;
    await inPage("const e = d.getElementById('list-type'); e.value = 'upper-roman'; e.dispatchEvent(new content.Event('change', {bubbles: true}));");
    t.ok("panel: the kind list", await changedFrom(h0) === made("ol", "upper-roman", li("abc")) + p("x"), b.innerHTML);
    h0 = b.innerHTML;
    await inPage("const e = d.getElementById('list-start'); e.focus(); e.value = '4'; e.dispatchEvent(new content.Event('input', {bubbles: true})); "
      + "e.dispatchEvent(new content.KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));");
    t.ok("panel: the start number", /start="4"/.test(await changedFrom(h0)) && /<li[^>]* value="4"/.test(b.innerHTML), b.innerHTML);
    caretAt(d, "x", 0);
    h0 = b.innerHTML;
    await click("#legal-apply");
    t.ok("panel: legal numbering", /data-cs-num="l1 dot n1\."/.test(await changedFrom(h0)), b.innerHTML);
    await page("return /^1\\./.test(d.getElementById('legal-level').textContent);", "the number to show");
    h0 = b.innerHTML;
    await click("#legal-remove");
    t.ok("panel: numbers removed", !/data-cs-num/.test(await changedFrom(h0)), b.innerHTML);
    h0 = b.innerHTML;
    await click("#legal-remove");
    await page("return d.getElementById('notice').textContent.includes('no numbered paragraph');", "the notice");
    t.ok("panel: says why nothing happened", b.innerHTML === h0, b.innerHTML);
    await inPage("content.setTimeout(() => content.wrappedJSObject.close(), 0);");
    await waitFor(() => !panelView(), "the popup to close", 8000, 100);
  });

  closeAll();
  return t.result({ eml });
}
