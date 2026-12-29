/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Styles and paragraph boxes in the running mail program: every built-in style on paragraphs, a list
// item and a table cell, a custom style made from the selection, changed, applied again and deleted,
// borders and shading, the keyboard repairs, Normal before and after the writer changes it, the first
// key of a new message, the refusals in a quote, the stored messages, the shortcuts and the "Styles"
// page of the panel. Outputs are compared as whole bodies.
/* eslint-disable no-undef, no-unused-vars */
async function suite() {
  const t = checker(), eml = [];
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "").slice(0, 200)); }
  };

  // ---- what the styles write ----
  const SANS = "font-family: Aptos, Calibri, Arial, Helvetica, sans-serif; ";
  const DISPLAY = "font-family: 'Aptos Display', Aptos, Calibri, Arial, sans-serif; ";
  const MONO = "font-family: Consolas, 'Courier New', monospace; ";
  const BLUE = "color: #0f4761; ", PLAIN = "font-weight: normal; ";
  // id: element, declarations, weight of a heading, what follows it, margins above, below, at the sides
  const PARA = {
    // Normal once the writer has changed it
    "normal": ["p", "font-family: Georgia, 'Times New Roman', serif; font-size: 10pt; ", "", "", "0pt", "0pt", "0pt"],
    "no-spacing": ["p", SANS + "font-size: 12pt; line-height: 1; mso-line-height-alt: 100%; ", "", "", "0pt", "0pt", "0pt"],
    "title": ["p", DISPLAY + "font-size: 28pt; ", "", "", "0pt", "4pt", "0pt"],
    "subtitle": ["p", SANS + "font-size: 14pt; color: #595959; ", "", "", "0pt", "8pt", "0pt"],
    "heading1": ["h1", DISPLAY + "font-size: 20pt; ", PLAIN, BLUE, "18pt", "4pt", "0pt"],
    "heading2": ["h2", DISPLAY + "font-size: 16pt; ", PLAIN, BLUE, "8pt", "4pt", "0pt"],
    "heading3": ["h3", SANS + "font-size: 14pt; ", PLAIN, BLUE, "8pt", "4pt", "0pt"],
    "quote": ["p", SANS + "font-size: 12pt; font-style: italic; color: #404040; text-align: center; ", "", "", "8pt", "8pt", "0pt"],
    "intense-quote": ["p", SANS + "font-size: 12pt; font-style: italic; color: #0f4761; text-align: center; ", "", "", "18pt", "18pt", "43.2pt"],
    "code": ["p", MONO + "font-size: 10pt; ", "", "", "0pt", "0pt", "0pt"],
  };
  const margins = (top, side, bottom) => `margin-top: ${top}; margin-right: ${side}; margin-bottom: ${bottom}; margin-left: ${side}`;
  const block = (id, text) => {
    const [tag, before, weight, after, top, bottom, side] = PARA[id];
    return `<${tag} style="${before}${weight}${after}${margins(top, side, bottom)}" data-cs-style="${id}">${text}</${tag}>`;
  };
  const item = (id, text) => {
    const [, before, , after, top, bottom] = PARA[id];
    return `<li style="${before}${after}margin-top: ${top}; margin-bottom: ${bottom}" data-cs-style="${id}">${text}</li>`;
  };
  const CHARACTER = { emphasis: "font-style: italic", strong: "font-weight: bold" };
  const span = (id, text) => `<span style="${CHARACTER[id]}" data-cs-style="${id}">${text}</span>`;
  const table = (inner) => `<table border="1"><tbody><tr><td>${inner}</td></tr></tbody></table>`;
  const LOOSE = (text) => `<p style="margin-top: 0pt; margin-bottom: 0pt">${text}</p>`; // text of a cell made a paragraph
  // a custom style taken from a paragraph: the look of Normal with a size and a colour of its own
  const custom = (text, size = "14pt", color = "#ff0000", weight = "") =>
    `<p style="${SANS}font-size: ${size}; ${weight}color: ${color}; ${margins("0pt", "0pt", "0pt")}" data-cs-style="custom-1">${text}</p>`;

  // ---- one window for the fixtures ----
  let win = null, d = null, b = null;
  async function open() {
    win = await freshWin();
    d = editorDoc(win);
    b = d.body;
    focus();
  }
  const focus = () => { win.focus(); win.document.getElementById("messageEditor").focus(); };
  const load = (h) => { focus(); b.innerHTML = h; clearUndo(win); };
  const run = (id, args, on = win) => csEval(on, "return CS.commands.run(arg.id, arg.args)", { id, args: args || {} });
  const steps = () => countUndo(win).n;
  const undo = async (n = 1) => { for (let i = 0; i < n; i++) cmd(win, "cmd_undo"); await sleep(50); };
  const redo = async (n = 1) => { for (let i = 0; i < n; i++) cmd(win, "cmd_redo"); await sleep(50); };
  const caret = (text, off = 1) => () => caretAt(d, text, off);
  const range = (from, to) => () => selText(d, from, to);
  const all = () => d.defaultView.getSelection().selectAllChildren(b);
  const stored = () => csEval(win, "return (await browser.storage.local.get('styles')).styles || []");
  const clearStore = () => csEval(win, "await browser.storage.local.clear()");

  // A fixture, a selection, a command: the whole body afterwards, one undo step, undo and redo.
  async function exact(name, fixture, select, id, args, want) {
    await step(name, async () => {
      load(fixture);
      select();
      const h0 = b.innerHTML;
      const r = await run(id, args);
      await sleep(40);
      t.ok(name + ": output", r.ok && !r.error && b.innerHTML === want, [r, sdiff(want, b.innerHTML)]);
      const n = steps();
      t.ok(name + ": one undo step", r.steps === 1 && n === 1, [r, n]);
      await undo();
      t.ok(name + ": undo", b.innerHTML === h0, sdiff(h0, b.innerHTML));
      await redo();
      t.ok(name + ": redo", b.innerHTML === want, sdiff(want, b.innerHTML));
    });
  }
  // A command that is refused or has nothing to do: the message stays and there is no undo step.
  async function refused(name, fixture, select, id, args, error) {
    await step(name, async () => {
      load(fixture);
      select();
      const h0 = b.innerHTML;
      const r = await run(id, args);
      await sleep(40);
      t.ok(name, (error ? !r.ok && r.error === error : r.ok) && r.steps === 0 && b.innerHTML === h0 && steps() === 0,
        [r, sdiff(h0, b.innerHTML)]);
    });
  }

  await step("setup", async () => {
    await open();
    await clearStore();
    await sleep(200);
  });

  // ---- every built-in style ----
  const everywhere = async (id) => {
    const args = { id };
    await exact(id + " on a paragraph", "<p>abc</p><p>x</p>", caret("abc"), "style.apply", args, block(id, "abc") + "<p>x</p>");
    await exact(id + " over several", "<p>abc</p><p>def</p>", all, "style.apply", args, block(id, "abc") + block(id, "def"));
    await exact(id + " on a list item", "<ul><li>abc</li><li>x</li></ul>", caret("abc"), "style.apply", args,
      "<ul>" + item(id, "abc") + "<li>x</li></ul>");
    await exact(id + " in a cell", table("abc") + "<p>x</p>", caret("abc"), "style.apply", args, table(block(id, "abc")) + "<p>x</p>");
  };
  const others = Object.keys(PARA).filter((id) => id !== "normal");
  for (const id of others) await everywhere(id);
  // until the writer changes Normal, it is the paragraph as the mail program writes it
  for (const [name, fixture, select] of [["a paragraph", "<p>abc</p><p>x</p>", caret("abc")], ["several", "<p>abc</p><p>def</p>", all],
    ["a list item", "<ul><li>abc</li></ul>", caret("abc")]]) {
    await refused("Normal on " + name + " that has no style: nothing to do", fixture, select, "style.apply", { id: "normal" }, null);
  }
  await exact("Normal on a styled list item", "<ul>" + item("quote", "abc") + "</ul>", caret("abc"), "style.apply", { id: "normal" }, "<ul><li>abc</li></ul>");
  await exact("Normal over several styles", block("quote", "abc") + "<p>x</p>" + block("title", "def"), all, "style.apply", { id: "normal" },
    "<p>abc</p><p>x</p><p>def</p>");
  await exact("Normal in a cell", table(block("heading1", "abc")) + "<p>x</p>", caret("abc"), "style.apply", { id: "normal" }, table("<p>abc</p>") + "<p>x</p>");
  await refused("Normal to match a paragraph without a look: nothing to do", "<p>abc</p>", caret("abc"), "style.change", { id: "normal", match: true }, null);
  for (const id of Object.keys(CHARACTER)) {
    const args = { id };
    await exact(id + " on a paragraph", "<p>abc</p><p>x</p>", range("abc", "abc"), "style.apply", args, "<p>" + span(id, "abc") + "</p><p>x</p>");
    await exact(id + " over several", "<p>one abc</p><p>def two</p>", range("abc", "def"), "style.apply", args,
      "<p>one " + span(id, "abc") + "</p><p>" + span(id, "def") + " two</p>");
    await exact(id + " on a list item", "<ul><li>abc</li><li>x</li></ul>", range("abc", "abc"), "style.apply", args,
      "<ul><li>" + span(id, "abc") + "</li><li>x</li></ul>");
    await exact(id + " in a cell", table("abc") + "<p>x</p>", range("abc", "abc"), "style.apply", args,
      table(LOOSE(span(id, "abc"))) + "<p>x</p>");
    await exact(id + " on the word at the caret", "<p>one two three</p>", caret("two"), "style.apply", args,
      "<p>one " + span(id, "two") + " three</p>");
  }
  await exact("clear gives Normal", block("heading2", "abc"), caret("abc"), "style.clear", null, "<p>abc</p>");
  await exact("a heading back to Normal", block("heading1", "abc"), caret("abc"), "style.apply", { id: "normal" }, "<p>abc</p>");
  const NUMBER = '<span data-cs-num="l1 dot n1.">1.&nbsp;&nbsp; </span>', HANG = "margin-left: 18pt; text-indent: -18pt";
  await exact("a style on a paragraph with a legal number", `<p style="margin-top: 0pt; margin-bottom: 0pt; ${HANG}">${NUMBER}abc</p>`, caret("abc"),
    "style.apply", { id: "heading1" }, block("heading1", NUMBER + "abc").replace('style="', `style="${HANG}; `)
      .replace("margin-right: 0pt; ", "").replace("; margin-left: 0pt", ""));
  await refused("an unknown style", "<p>abc</p>", caret("abc"), "style.apply", { id: "nothing" }, "bad-argument");

  // ---- a style of one's own ----
  const RED = '<span style="color: #ff0000; font-size: 14pt">red text</span>';
  const numbers = Array.from({ length: 30 }, (x, i) => "para " + (i + 1));
  await exact("new from selection", `<p>${RED}</p><p>x</p>`, caret("red"), "style.newFromSelection", { name: "Red" },
    custom(RED) + "<p>x</p>");
  await step("the new style is kept", async () => {
    const kept = await stored();
    t.ok("new style: stored", kept.length === 1 && kept[0].id === "custom-1" && kept[0].name === "Red" && kept[0].color === "#ff0000" && kept[0].sizePt === 14, kept);
    const other = await openCompose();
    await commandsReady(other);
    const there = await waitFor(() => csEval(other, "return CS.styles.set().find((s) => s.id === 'custom-1') || null"), "the style in a second window", 8000, 100);
    t.ok("new style: known in another window", there.name === "Red", there);
    closeNoSave(other);
    focus();
  });
  await refused("a name that is taken", "<p>abc</p>", caret("abc"), "style.newFromSelection", { name: "red" }, "name-taken");
  await refused("no name", "<p>abc</p>", caret("abc"), "style.newFromSelection", { name: "  " }, "bad-argument");
  await refused("a built-in style keeps its name", "<p>abc</p>", caret("abc"), "style.rename", { id: "heading1", name: "Z" }, "bad-argument");
  await refused("a built-in style is not deleted", "<p>abc</p>", caret("abc"), "style.delete", { id: "heading1" }, "bad-argument");
  const source = custom(RED);
  await exact("the own style on 30 paragraphs", source + numbers.map((x) => `<p>${x}</p>`).join(""), range("para 1", "para 30"),
    "style.apply", { id: "custom-1" }, source + numbers.map((x) => custom(x)).join(""));
  // the writer gives the source another look, then "change to match selection"
  const blueSpan = '<span style="color: #0000ff; font-size: 10pt">blue text</span>';
  const thirty = (make) => numbers.map((x) => make(x)).join("");
  await exact("change to match the selection, all 30 follow", custom(blueSpan) + thirty((x) => custom(x)), caret("blue"),
    "style.change", { id: "custom-1", match: true }, custom(blueSpan, "10pt", "#0000ff") + thirty((x) => custom(x, "10pt", "#0000ff")));
  await exact("apply again to all, with the direct formatting of the writer kept",
    custom(blueSpan, "10pt", "#0000ff") + thirty((x) => custom(x, "10pt", "#0000ff")), caret("para 1"),
    "style.change", { id: "custom-1", def: { color: "#00aa00", bold: true } },
    custom(blueSpan, "10pt", "#00aa00", "font-weight: bold; ") + thirty((x) => custom(x, "10pt", "#00aa00", "font-weight: bold; ")));
  await step("rename", async () => {
    load("<p>abc</p>");
    const r = await run("style.rename", { id: "custom-1", name: "Green" });
    const kept = await stored();
    t.ok("rename: only the definition", r.ok && r.steps === 0 && steps() === 0 && b.innerHTML === "<p>abc</p>" && kept[0].name === "Green", [r, kept]);
  });
  await step("delete", async () => {
    const two = custom("para 1", "10pt", "#00aa00", "font-weight: bold; ") + custom("para 2", "10pt", "#00aa00", "font-weight: bold; ");
    load(two);
    caretAt(d, "para 1");
    const r = await run("style.delete", { id: "custom-1" });
    await sleep(40);
    const h1 = b.innerHTML, n = steps();
    t.note("delete gives " + h1);
    t.ok("delete: the marks go, the text stays", r.ok && r.steps === 1 && n === 1 && !/custom-1/.test(h1) && b.textContent === "para 1para 2", [r, n, h1]);
    await undo();
    t.ok("delete: undo", b.innerHTML === two, sdiff(two, b.innerHTML));
    await redo();
    t.ok("delete: redo", b.innerHTML === h1, sdiff(h1, b.innerHTML));
    t.ok("delete: the definition is gone", (await stored()).length === 0, await stored());
  });
  await step("a built-in style changed", async () => {
    const red = '<span style="color: red">r</span>';
    const green = (text) => block("heading1", text).replace("color: #0f4761", "color: #00aa00");
    await exact("apply again to all of a heading", block("heading1", "H " + red) + "<p>x</p>", caret("x"), "style.change",
      { id: "heading1", def: { color: "#00aa00" } }, green("H " + red) + "<p>x</p>");
    await exact("the changed heading applies", "<p>abc</p>", caret("abc"), "style.apply", { id: "heading1" }, green("abc"));
    load("<p>x</p>");
    const r = await run("style.change", { id: "heading1", def: { color: "#0f4761" }, again: false });
    t.ok("change without applying again: no step", r.ok && r.steps === 0 && steps() === 0 && b.innerHTML === "<p>x</p>"
      && (await stored()).length === 0, [r, await stored()]);
  });

  // ---- borders and shading ----
  const line = { widthPt: 1, style: "solid", color: "#000000" };
  const BOX = { borders: { top: line, bottom: line, left: line, right: line }, fill: "#ffff00", paddingPt: 4 };
  await step("boxes", async () => {
    load("<p>abc</p>");
    caretAt(d, "abc");
    const box = (fill, inner, { border = "; border: 1pt solid #000000", pad = "3.75pt", cellpadding = 5, font = "" } = {}) =>
      `<table cellspacing="0" style="border-collapse: collapse; width: 100%" cellpadding="${cellpadding}" width="100%" data-cs-style="box"><tbody><tr>`
      + `<td style="${font}padding: ${pad}; width: 100%; background-color: ${fill}${border}" width="100%" bgcolor="${fill}">${inner}</td></tr></tbody></table>`;
    const shade = { border: "", pad: "3pt", cellpadding: 4 };
    const two = box("#ffff00", "<p>abc</p><p>def</p>") + "<p>x</p>";
    await exact("box on two paragraphs", "<p>abc</p><p>def</p><p>x</p>", range("abc", "def"), "box.apply", BOX, two);
    await exact("box: another fill", two, caret("abc"), "box.apply", { fill: "#00ff00" }, box("#00ff00", "<p>abc</p><p>def</p>") + "<p>x</p>");
    await exact("box removed", two, caret("abc"), "box.clear", null, "<p>abc</p><p>def</p><p>x</p>");
    await exact("box at the end of the message", "<p>abc</p>", caret("abc"), "box.apply", { fill: "#eeeeee" },
      box("#eeeeee", "<p>abc</p>", shade) + "<p><br></p>");
    await exact("box in a part with a font: the cell repeats it", "<div style=\"font-family: Georgia, serif; font-size: 10pt\"><p>abc</p><p>x</p></div>", caret("abc"), "box.apply",
      { fill: "#eeeeee" }, "<div style=\"font-family: Georgia, serif; font-size: 10pt\">"
      + box("#eeeeee", "<p>abc</p>", { ...shade, font: "font-family: Georgia, 'Times New Roman', serif; font-size: 10pt; " }) + "<p>x</p></div>");
    await exact("box on a list item", "<ul><li>a</li><li>b</li></ul>", caret("a"), "box.apply", { fill: "#eeeeee" },
      "<ul><li>" + box("#eeeeee", "a", shade) + "</li><li>b</li></ul>");
    await exact("box in a cell", table("cc") + "<p>z</p>", caret("cc"), "box.apply", { fill: "#eeeeee" },
      table(box("#eeeeee", "<p>cc</p>", shade)) + "<p>z</p>");
  });
  await refused("box: paragraphs that are not together", "<p>a</p>" + table("<p>cc</p>") + "<p>z</p>", range("a", "cc"),
    "box.apply", { fill: "#eeeeee" }, "not-together");
  await refused("box: a bad colour", "<p>abc</p>", caret("abc"), "box.apply", { fill: "zzz" }, "bad-argument");
  await refused("box.clear without a box", "<p>abc</p>", caret("abc"), "box.clear", null, null);

  // ---- the keyboard ----
  // A fixture, a place, a key: the body; one undo step, then typed text in a step of its own.
  async function key(name, fixture, place, pressed, want, { typed = true, mods = {} } = {}) {
    await step(name, async () => {
      load(fixture);
      place();
      const h0 = b.innerHTML;
      await sleep(40);
      if (pressed.length === 1) typeText(win, pressed);
      else pressKey(win, pressed, mods);
      await sleep(80);
      const h1 = b.innerHTML, n = steps();
      t.ok(name + ": output", h1 === want("<br>"), sdiff(want("<br>"), h1));
      t.ok(name + ": one undo step", n === 1, n);
      let h2 = h1;
      if (typed) {
        typeText(win, "Q");
        await sleep(60);
        h2 = b.innerHTML;
        t.ok(name + ": the typed text", h2 === want("Q"), sdiff(want("Q"), h2));
      }
      await undo(typed ? 2 : 1);
      t.ok(name + ": undo", b.innerHTML === h0, sdiff(h0, b.innerHTML));
      await redo(typed ? 2 : 1);
      t.ok(name + ": redo", b.innerHTML === h2, sdiff(h2, b.innerHTML));
    });
  }
  const head = block("heading1", "Head");
  const item0 = (i) => () => d.defaultView.getSelection().collapse(b.querySelectorAll("li")[i], 0);
  const atEnd = () => caretAt(d, "Head", 4);
  const part = (text, from, to) => () => d.defaultView.getSelection().setBaseAndExtent(...at(d, text, from), ...at(d, text, to));
  const selectAll = () => pressKey(win, "a", { Control: true });
  const M0 = "margin-top: 0pt; margin-bottom: 0pt", Z = ` style="${M0}"`;
  // the list as the list engine writes it; `start` where it goes on
  const list = (tag, inner, start = 0) => `<${tag}${Z}${start ? ` start="${start}"` : ""}>${inner}</${tag}>`;
  const li = (x, value = 0) => `<li${Z}${value ? ` value="${value}"` : ""}>${x}</li>`;
  async function repairs(tag, normal) {
    const run = (name, ...rest) => key(tag + name, ...rest);
    await run("Enter at the end of a heading", head + "<p>x</p>", atEnd, "Enter", (x) => head + normal(x) + "<p>x</p>");
    await run("Enter at the end of the last heading", "<p>a</p><h2>Head</h2>", atEnd, "Enter", (x) => "<p>a</p><h2>Head</h2>" + normal(x));
    await run("Enter at the end of a heading in a cell", table("<h3>Head</h3>") + "<p>x</p>", atEnd, "Enter",
      (x) => table("<h3>Head</h3>" + normal(x)) + "<p>x</p>");
    await run("Enter with the end of a heading selected", head + "<p>x</p>", part("Head", 2, 4), "Enter",
      (x) => block("heading1", "He") + normal(x) + "<p>x</p>");
    await run("Enter with a whole heading selected", head + "<p>x</p>", part("Head", 0, 4), "Enter",
      (x) => block("heading1", "<br>") + normal(x) + "<p>x</p>");
    await run("Enter on the empty last item", "<ul><li>a</li><li><br></li></ul><p>x</p>", item0(1), "Enter",
      (x) => list("ul", li("a")) + normal(x) + "<p>x</p>");
    await run("Enter on an empty middle item", "<ol><li>a</li><li><br></li><li>c</li></ol>", item0(1), "Enter",
      (x) => list("ol", li("a")) + normal(x) + list("ol", li("c", 2), 2));
    await run("Enter on an empty item of a list with a start and an id", `<ol id="k" start="3"${Z}>${li("a", 3)}${li("<br>")}${li("c")}${li("e")}</ol>`, item0(1), "Enter",
      (x) => `<ol id="k" start="3"${Z}>${li("a", 3)}</ol>` + normal(x) + list("ol", li("c", 4) + li("e"), 4));
    await run("Enter on the only item", "<ul><li><br></li></ul>", item0(0), "Enter", (x) => normal(x));
    await run("Ctrl+A, Backspace", head + "<p>x</p>", selectAll, "Backspace", (x) => normal(x));
    await run("Ctrl+A, Delete", head + "<p>x</p>", selectAll, "Delete", (x) => normal(x));
    await run("Ctrl+A, a letter", head + "<ul><li>x</li></ul>", selectAll, "a", (x) => normal(x === "<br>" ? "a" : "aQ"));
    await run("Ctrl+A, a space", "<p>one</p><p>two</p>", selectAll, " ", (x) => normal(x === "<br>" ? "&nbsp;" : "&nbsp;Q"));
    await run("Ctrl+A, Enter", "<p>one</p><p>two</p>", selectAll, "Enter", (x) => normal("<br>") + normal(x));
  }
  await repairs("", (text) => `<p>${text}</p>`);
  await step("keys left alone", async () => {
    load("<p>ab</p>");
    caretAt(d, "ab", 2);
    pressKey(win, "Backspace");
    await sleep(60);
    t.ok("a plain Backspace is the editor's own", b.innerHTML === "<p>a</p>" && steps() === 1, [b.innerHTML, steps()]);
    load(head);
    caretAt(d, "Head", 2);
    pressKey(win, "Enter");
    await sleep(60);
    t.ok("Enter inside a heading is the editor's own", b.querySelectorAll("h1").length === 2 && !b.querySelector("p") && steps() === 1, b.innerHTML);
  });

  // ---- Normal, changed by the writer ----
  const current = () => csEval(win, "return CS.styles.state().current");
  await step("Normal without a style", async () => {
    load("<p>abc</p>");
    caretAt(d, "abc");
    t.ok("gallery: a paragraph without a look is Normal", await current() === "normal", await current());
  });
  const georgia = { font: "Georgia", sizePt: 10 }, untouched = "<ul><li>i</li></ul>" + table("<p>cc</p>");
  await exact("the first change of Normal takes the paragraphs without a mark", "<p>abc</p><p>d <b>e</b></p>" + head + untouched, caret("abc"),
    "style.change", { id: "normal", def: georgia }, block("normal", "abc") + block("normal", "d <b>e</b>") + head + untouched);
  await step("Normal is stored", async () => {
    const kept = await stored();
    t.ok("Normal: stored", kept.length === 1 && kept[0].id === "normal" && kept[0].font === "Georgia" && kept[0].sizePt === 10, kept);
    load("<p>bare</p>" + block("normal", "marked"));
    const seen = [];
    for (const text of ["bare", "marked"]) { caretAt(d, text); seen.push(await current()); }
    t.ok("gallery: only the paragraph with the style is Normal now", seen[0] === null && seen[1] === "normal", seen);
  });
  await everywhere("normal");
  await exact("clear gives the changed Normal", block("heading2", "abc"), caret("abc"), "style.clear", null, block("normal", "abc"));
  await step("box at the end, Normal changed", async () => {
    load("<p>abc</p>");
    caretAt(d, "abc");
    await run("box.apply", { fill: "#eeeeee" });
    await sleep(40);
    t.ok("box at the end, Normal changed: the paragraph behind it", b.lastChild.outerHTML === block("normal", "<br>") && steps() === 1, b.innerHTML);
  });
  await repairs("Normal changed: ", (text) => block("normal", text));
  await step("the first key of a new message", async () => {
    for (const [name, press, want, opts] of [["a letter", () => typeText(win, "A"), block("normal", "A")], ["a Greek letter", () => typeText(win, "\u03ac"), block("normal", "\u03ac")],
      ["a space", () => typeText(win, " "), block("normal", "&nbsp;")], ["Enter", () => pressKey(win, "Enter"), block("normal", "<br>").repeat(2)],
      ["a letter above a signature", () => typeText(win, "A"), block("normal", "A"), { identity: "id2" }]]) {
      closeAll();
      await sleep(300);
      win = await freshWin(opts);
      d = editorDoc(win);
      b = d.body;
      focus();
      await waitFor(() => csEval(win, "return CS.styles.ownNormal()"), "the stored Normal", 8000, 100);
      const h0 = b.innerHTML, rest = h0.replace("<p><br></p>", "");
      clearUndo(win);
      press();
      await sleep(80);
      t.ok("first key, " + name + ": Normal", h0.startsWith("<p><br></p>") && b.innerHTML === want + rest, [h0, sdiff(want + rest, b.innerHTML)]);
      t.ok("first key, " + name + ": one undo step", steps() === 1, steps());
      await undo();
      t.ok("first key, " + name + ": undo", b.innerHTML === h0, sdiff(h0, b.innerHTML));
    }
    closeAll();
    await sleep(300);
    win = await openFromHdr(Ci.nsIMsgCompType.Reply, await fixtureMessage("reply.eml"), "id2");
    d = editorDoc(win);
    b = d.body;
    await commandsReady(win);
    focus();
    await waitFor(() => csEval(win, "return CS.styles.ownNormal()"), "the stored Normal", 8000, 100);
    typeText(win, "A");
    await sleep(80);
    t.ok("first key in a reply is the editor's own", !b.querySelector("[data-cs-style]") && b.textContent.includes("A"), b.innerHTML.slice(0, 300));
    closeAll();
    await sleep(300);
    await open();
  });
  await step("Normal follows the mail program's font again", async () => {
    const changed = { font: "Georgia", sizePt: 10 };
    load(block("normal", "abc") + block("normal", "d <b>e</b>") + block("heading2", "h") + table("<p>cc</p>"));
    caretAt(d, "abc");
    // the marked paragraphs take the look as it is stored
    await run("style.change", { id: "normal", def: changed });
    await sleep(100);
    const from = b.innerHTML;
    clearUndo(win);
    const r = await run("style.followMail", {});
    await sleep(100);
    const kept = await stored(), own = await csEval(win, "return CS.styles.ownNormal()");
    t.ok("follow: the paragraphs of Normal are bare again, the rest stays", r.ok && !b.querySelector('[data-cs-style="normal"]')
      && b.innerHTML.startsWith("<p>abc</p><p>d <b>e</b></p>") && b.innerHTML.includes('data-cs-style="heading2"'), [r, b.innerHTML]);
    t.ok("follow: the stored Normal is gone", !own && !kept.some((def) => def.id === "normal"), [own, kept]);
    const counted = countUndo(win);
    t.ok("follow: one undo step", counted.n === 1, [r, counted.n, counted.first]);
    await undo();
    t.ok("follow: undo", b.innerHTML === from, sdiff(from, b.innerHTML));
    clearUndo(win);
    const again = await run("style.followMail", {});
    t.ok("follow: nothing to do without a changed Normal", again.ok && again.steps === 0 && steps() === 0, again);
    await clearStore();
    await sleep(200);
  });

  await step("Normal with its built-in values is still the writer's", async () => {
    load("<p>x</p>");
    const r = await run("style.change", { id: "normal", def: { font: "Aptos", sizePt: 12 }, again: false });
    const kept = await stored();
    t.ok("Normal with the built-in values: stored", r.ok && r.steps === 0 && kept.length === 1 && kept[0].id === "normal" && kept[0].font === "Aptos", [r, kept]);
    await clearStore();
    await sleep(200);
  });

  // ---- the quote ----
  const QUOTE = '<blockquote type="cite"><p>q</p></blockquote>';
  for (const [id, args] of [["style.apply", { id: "heading1" }], ["style.apply", { id: "strong" }], ["style.clear", null],
    ["style.newFromSelection", { name: "Q" }], ["style.change", { id: "heading1", match: true }], ["box.apply", { fill: "#eeeeee" }],
    ["box.clear", null]]) {
    await refused(`in a quote: ${id} ${args?.id || ""}`, "<p>a</p>" + QUOTE, caret("q"), id, args, "fence");
  }
  await exact("all selected: the quote stays", "<p>a</p>" + QUOTE, all, "style.apply", { id: "heading1" }, block("heading1", "a") + QUOTE);

  // ---- the stored message ----
  await step("a new message", async () => {
    closeAll();
    await sleep(300);
    win = await openCompose({ to: "sam@example.org", subject: "styles all" });
    d = editorDoc(win);
    b = d.body;
    await commandsReady(win);
    focus();
    const ids = [...others, ...Object.keys(CHARACTER)];
    b.innerHTML = ids.map((id) => `<p>text of ${id}.</p>`).join("") + "<ul><li>in a list</li></ul>" + '<table cellspacing="0" cellpadding="5" width="200" style="border-collapse: collapse; width: 200px"><tbody><tr>'
      + '<td width="200" style="width: 200px; font-family: sans-serif; font-size: 12pt; border: 1pt solid #000000">in a cell</td></tr></tbody></table>' + "<p>boxed</p><p>end</p>";
    clearUndo(win);
    for (const id of ids) {
      selText(d, `of ${id}.`, `of ${id}.`);
      await run("style.apply", { id });
    }
    caretAt(d, "in a list");
    await run("style.apply", { id: "heading2" });
    caretAt(d, "in a cell");
    await run("style.apply", { id: "quote" });
    caretAt(d, "boxed");
    await run("box.apply", BOX);
    await sleep(80);
    t.ok("new message: every style and a box", ids.every((id) => b.querySelector(`[data-cs-style="${id}"]`)) && !!b.querySelector('[data-cs-style="box"]'), b.innerHTML);
    eml.push(await sendLaterTo(win, "styles-all"));
  });
  await step("a reply", async () => {
    closeAll();
    await sleep(300);
    win = await openFromHdr(Ci.nsIMsgCompType.Reply, await fixtureMessage("reply.eml"), "id2");
    d = editorDoc(win);
    b = d.body;
    await commandsReady(win);
    focus();
    ownText(d, "<p>mine one</p><p>mine two</p>", "top");
    clearUndo(win);
    const g = quoteGuard(d), parts = () => [g.prefix.outerHTML, g.quote.outerHTML, g.signature.outerHTML].join("");
    const q0 = parts(), h0 = b.innerHTML;
    caretAt(d, "mine one");
    const r1 = await run("style.apply", { id: "title" });
    caretAt(d, "mine two");
    const r2 = await run("box.apply", { fill: "#eeeeee" });
    await sleep(80);
    t.ok("reply: style and box on own text", r1.ok && r2.ok && !!b.querySelector('[data-cs-style="title"]') && parts() === q0, [r1, r2, sdiff(q0, parts())]);
    await undo(2);
    t.ok("reply: undo", b.innerHTML === h0, sdiff(h0, b.innerHTML));
    await redo(2);
    eml.push(await sendLaterTo(win, "styles-reply"));
  });

  // ---- shortcuts ----
  await step("shortcuts", async () => {
    closeAll();
    await sleep(300);
    await open();
    for (const [pressed, mods, id] of [["1", { Alt: true, Shift: true }, "heading1"], ["2", { Alt: true, Shift: true }, "heading2"],
      ["3", { Alt: true, Shift: true }, "heading3"], ["N", { Control: true, Shift: true }, "normal"]]) {
      const name = `${mods.Alt ? "Alt" : "Ctrl"}+Shift+${pressed}`;
      load(id === "normal" ? block("heading1", "abc") : "<p>abc</p>");
      caretAt(d, "abc");
      focus();
      await sleep(400);
      const h0 = b.innerHTML, windows = composeWindows().length;
      pressKey(win, pressed, mods);
      await waitFor(() => b.innerHTML !== h0, "a change", 6000, 50).catch(() => null);
      await sleep(150);
      const want = id === "normal" ? "<p>abc</p>" : block(id, "abc");
      t.ok("shortcut " + name, b.innerHTML === want && steps() === 1 && composeWindows().length === windows, [b.innerHTML, steps()]);
    }
  });

  // ---- the context menu ----
  await step("context menu", async () => {
    load("<p>abc</p>");
    caretAt(d, "abc");
    const menu = win.document.getElementById("msgComposeContext");
    rightClick(d, d.querySelector("p"));
    await waitFor(() => menu.state === "open", "the context menu", 8000, 100);
    await sleep(200);
    const ours = [...menu.querySelectorAll("menu, menuitem")].filter((e) => /^editbird/.test(e.id));
    const labels = ours.map((e) => e.getAttribute("label"));
    t.ok("menu: the styles are there", ["Styles", "Normal", "Heading 1", "Heading 3", "Title", "Quote", "Code", "Emphasis", "Strong", "Back to Normal"]
      .every((x) => labels.includes(x)), labels);
    const entry = ours.find((e) => e.id.endsWith("_style-heading2"));
    const h0 = b.innerHTML;
    entry.doCommand();
    menu.hidePopup();
    await waitFor(() => b.innerHTML !== h0, "a change", 6000, 50).catch(() => null);
    await sleep(150);
    t.ok("menu: an entry applies its style", b.innerHTML === block("heading2", "abc") && steps() === 1, [b.innerHTML, steps()]);
  });

  // ---- the "Styles" page of the panel ----
  const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
  const views = () => [...ExtensionParent.GlobalManager.getExtension(ENV.addonId).views].filter((v) => v.xulBrowser && v.xulBrowser.messageManager);
  const panelView = () => views().find((v) => {
    const spec = v.xulBrowser.currentURI?.spec || v.uri?.spec || "";
    return spec.includes("/ui/panel/panel.html") && !spec.includes("?window=");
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
  const press = (id, keyName, mods = {}) => inPage("const e = d.getElementById(arg.id) || d.querySelector(arg.id); e.focus(); "
    + "e.dispatchEvent(new content.KeyboardEvent('keydown', {key: arg.key, bubbles: true, cancelable: true, ...arg.mods})); "
    + "return d.activeElement.dataset.style || d.activeElement.id;", { id, key: keyName, mods });
  const click = (selector) => inPage("const e = d.querySelector(arg); if (!e || e.disabled) throw new Error('no usable control ' + arg); e.click();", selector);
  const changedFrom = async (h0) => {
    await waitFor(() => b.innerHTML !== h0, "a change", 6000, 50).catch(() => null);
    await sleep(150);
    return b.innerHTML;
  };
  await step("the panel", async () => {
    await csEval(win, "await browser.storage.local.set({settings: {language: 'en', open: 'popup'}})");
    await sleep(400);
    load("<p>abc</p>");
    caretAt(d, "abc");
    win.document.querySelector("[id*='composeAction']").click();
    await waitFor(() => panelView(), "the popup", 15000, 100);
    await page("return !!d.getElementById('tab-styles') && !!d.getElementById('size').value;", "the panel");
    await click("#tab-styles");
    await page("return d.querySelectorAll('#gallery button').length === 12;", "the gallery");
    const seen = await page("const all = [...d.querySelectorAll('#gallery button')]; const on = all.filter((e) => e.getAttribute('aria-pressed') === 'true'); "
      + "return on.length && {names: all.map((e) => e.textContent), on: on.map((e) => e.dataset.style), tabbable: all.filter((e) => e.tabIndex === 0).length, "
      + "weight: d.querySelector('[data-style=strong]').style.fontWeight, height: d.documentElement.scrollHeight, view: " + VIEW_SIZE + "[1], "
      + "wide: d.documentElement.scrollWidth <= " + VIEW_SIZE + "[0]};", "the current style");
    t.note("styles page: " + JSON.stringify(seen));
    t.ok("panel: the gallery names the styles, the current one is marked", seen.names[0] === "Normal" && seen.names.includes("Heading 1")
      && seen.on.join() === "normal" && seen.tabbable === 1 && seen.weight === "bold", seen);
    t.ok("panel: the page fits a popup", seen.height <= seen.view && seen.view <= 600 && seen.wide, seen);
    const right = await press("#gallery [data-style=normal]", "ArrowRight"), down = await press("#gallery [data-style=no-spacing]", "ArrowDown");
    t.ok("panel: arrow keys move in the gallery", right === "no-spacing" && down === "subtitle", [right, down]);
    let h0 = b.innerHTML;
    await click("#gallery [data-style=heading1]");
    t.ok("panel: an entry applies its style", await changedFrom(h0) === block("heading1", "abc") && steps() === 1, b.innerHTML);
    await page("return d.querySelector('#gallery [data-style=heading1]').getAttribute('aria-pressed') === 'true';", "the mark to follow");
    await press("#gallery [data-style=title]", "Shift");
    panelView().xulBrowser.focus();
    await sleep(300);
    h0 = b.innerHTML;
    const tip = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor);
    if (!tip.beginInputTransactionForTests(win)) throw new Error("no input transaction");
    const enter = new win.KeyboardEvent("", { key: "Enter", keyCode: 13 });
    tip.keydown(enter);
    tip.keyup(enter);
    t.ok("panel: Enter applies the style of the focused entry", await changedFrom(h0) === block("title", "abc"), b.innerHTML);
    const menuAt = await press("#gallery [data-style=heading1]", "F10", { shiftKey: true });
    const items = await inPage("return [...d.querySelectorAll('#style-menu [role=menuitem]:not([hidden])')].map((e) => [e.textContent, e.disabled]);");
    t.ok("panel: the menu of an entry", menuAt === "style-menu-apply" && items.length === 5 && !items[0][1] && !items[1][1] && !items[2][1] && items[3][1] && items[4][1], [menuAt, items]);
    const back = await press("style-menu-apply", "Escape");
    t.ok("panel: Escape goes back to the entry", back === "heading1", back);
    h0 = b.innerHTML;
    await click("#style-clear");
    t.ok("panel: clear", await changedFrom(h0) === "<p>abc</p>", b.innerHTML);
    h0 = b.innerHTML;
    await inPage("d.getElementById('style-name').value = 'Mine';");
    await click("#style-new");
    await changedFrom(h0);
    await page("return d.querySelectorAll('#gallery button').length === 13;", "the new entry");
    t.ok("panel: a new style from the selection", /data-cs-style="custom-1"/.test(b.innerHTML) && (await stored())[0]?.name === "Mine", [b.innerHTML, await stored()]);
    await press("#gallery [data-style=custom-1]", "F10", { shiftKey: true });
    await click("#style-rename");
    await inPage("d.getElementById('style-name').value = 'Yours';");
    await press("style-name", "Enter");
    await page("return d.querySelector('#gallery [data-style=custom-1]').textContent === 'Yours';", "the new name");
    t.ok("panel: rename", (await stored())[0]?.name === "Yours", await stored());
    await press("#gallery [data-style=custom-1]", "F10", { shiftKey: true });
    h0 = b.innerHTML;
    await click("#style-delete");
    await changedFrom(h0);
    await page("return d.querySelectorAll('#gallery button').length === 12;", "the entry to go");
    t.ok("panel: delete", !/custom-1/.test(b.innerHTML) && (await stored()).length === 0, b.innerHTML);
    load("<p>abc</p><p>x</p>");
    caretAt(d, "abc");
    await sleep(600);
    h0 = b.innerHTML;
    await inPage("d.getElementById('box-fill').value = '#eeeeee'; d.getElementById('box-top').checked = false;");
    await click("#box-apply");
    const boxed = await changedFrom(h0);
    t.ok("panel: borders and shading", /data-cs-style="box"/.test(boxed) && /background-color: #eeeeee/.test(boxed)
      && /border-bottom: 0\.75pt solid #000000/.test(boxed) && !/border-top: 0\.75pt/.test(boxed), boxed);
    await sleep(600);
    h0 = b.innerHTML;
    await click("#box-clear");
    t.ok("panel: the box goes", await changedFrom(h0) === "<p>abc</p><p>x</p>", b.innerHTML);
    await inPage("content.setTimeout(() => content.wrappedJSObject.close(), 0);");
    await waitFor(() => !panelView(), "the popup to close", 8000, 100);
  });

  await step("cleanup", clearStore);
  closeAll();
  return t.result({ eml });
}
