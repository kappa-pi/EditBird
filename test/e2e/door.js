/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* eslint-disable no-undef, no-unused-vars */
// The door when something goes wrong, when the engine leaves nothing, and when it has nothing to do.
// A wrong insert is made by a stand-in for document.execCommand in the compose script's own scope.
async function suite() {
  const t = checker();
  const win = await freshWin(), d = editorDoc(win), b = d.body, S = d.defaultView.getSelection();
  win.document.getElementById("messageEditor").focus();
  const html = () => b.innerHTML;
  const editor = editorOf(win);
  const load = async (fixture, place) => {
    b.innerHTML = fixture;
    clearUndo(win);
    place(d);
    await sleep(60);
  };
  const run = (id, args) => csEval(win, "return CS.commands.run(arg.id, arg.args)", { id, args });
  // Runs `body` with insertHTML writing something else (`wrong`: from the HTML to other HTML).
  const broken = (body, wrong, arg) => csEval(win, `const real = document.execCommand.bind(document);
    document.execCommand = (c, u, v) => real(c, u, c === "insertHTML" ? (${wrong})(v) : v);
    try { ${body} } finally { delete document.execCommand; }`, arg);
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "")); }
  };
  const TABLE = "<table id=\"t\" border=\"1\"><tbody><tr><td>a</td><td>b</td></tr></tbody></table>";
  const SHADE = "CS.door.replace(document.getElementById('t'), (v) => { v.querySelector('td').setAttribute('bgcolor', '#ffff00'); })";
  const WRONG = "(v) => v + '<p>REJECTED</p>'";

  // a failed insert: taken back, reported, and out of reach of every way to redo
  const REDO = {
    "menu and toolbar": () => cmd(win, "cmd_redo"),
    "Ctrl+Y": () => pressKey(win, "y", { Control: true }),
    "Ctrl+Shift+Z": () => pressKey(win, "Z", { Control: true, Shift: true }),
    editor: () => editor.redo(1),
  };
  await step("failed insert", async () => {
    await load("<p>zz</p>" + TABLE + "<p>end</p>", (x) => caretAt(x, "zz", 1));
    typeText(win, "w");
    const h0 = html(), s0 = selStr(d);
    const r = await broken("return " + SHADE, WRONG);
    t.ok("failed insert: reported", r.ok === false && r.error === "not-applied" && r.messageRestored === true, r);
    t.ok("failed insert: message and selection as before", html() === h0 && selStr(d) === s0, [html(), selStr(d)]);
    for (const [name, redo] of Object.entries(REDO)) {
      redo();
      await sleep(40);
      t.ok("failed insert: redo by " + name + " brings nothing back", html() === h0, html());
    }
    cmd(win, "cmd_undo");
    await sleep(40);
    t.ok("failed insert: the user's own undo works", /<p>zz<\/p>/.test(html()), html());
    for (const again of [1, 2]) {
      cmd(win, "cmd_redo");
      await sleep(40);
      t.ok("failed insert: redo " + again + " brings back the own step only", html() === h0, html());
    }
    typeText(win, "x");
    await sleep(40);
    const h1 = html();
    cmd(win, "cmd_undo");
    await sleep(40);
    cmd(win, "cmd_redo");
    await sleep(40);
    t.ok("failed insert: redo works again after a new edit", html() === h1 && h1 !== h0, html());
  });

  await step("failed commands", async () => {
    for (const [name, fixture, from, to, id, args] of [
      ["size in one block", "<p>abc def</p><p>end</p>", "def", "def", "font.size", { pt: 14 }],
      ["size over two blocks", "<p>abc def</p><p>end</p>", "def", "end", "font.size", { pt: 14 }],
      ["space", "<p>abc def</p><p>end</p>", "def", "end", "para.space", { beforePt: 6, afterPt: 3 }],
    ]) {
      await load(fixture, (x) => selText(x, from, to));
      const s0 = selStr(d);
      const r = await broken("return CS.commands.run(arg.id, arg.args)", WRONG, { id, args });
      t.ok("failed " + name + ": answer", !r.ok && r.error === "not-applied" && r.steps === 0, r);
      t.ok("failed " + name + ": message and selection", html() === fixture && selStr(d) === s0 && !editor.canUndo, [html(), selStr(d)]);
      cmd(win, "cmd_redo");
      await sleep(40);
      t.ok("failed " + name + ": redo", html() === fixture, html());
    }
    // the first way fails, the second does not
    await load("<p>abc def</p><p>end</p>", (x) => selText(x, "def", "def"));
    const r = await broken("return CS.commands.run('font.size', {pt: 14})", "(v) => (/^<p/.test(v) ? v : v + '<p>REJECTED</p>')");
    t.ok("second way after a failed first", r.ok && r.steps === 1 && countUndo(win).n === 1 && !/REJECTED/.test(html()), [r, html()]);
    t.ok("second way: same text selected", S.toString() === "def", S.toString());
  });

  await step("undo that does not help", async () => {
    await load("<p>zz</p>" + TABLE, (x) => caretAt(x, "zz", 1));
    const r = await csEval(win, `const real = document.execCommand.bind(document);
      document.execCommand = (c, u, v) => (c === "undo" ? false : real(c, u, c === "insertHTML" ? v + "<p>REJECTED</p>" : v));
      try { return ${SHADE}; } finally { delete document.execCommand; }`);
    t.ok("undo that does not help: not-restored", r.ok === false && r.error === "not-restored" && r.messageRestored === false, r);
  });

  await step("exceptions", async () => {
    await load("<p>zz</p>" + TABLE, (x) => caretAt(x, "zz", 1));
    const h0 = html(), s0 = selStr(d);
    let r = await csEval(win, `const set = CS.sel.set; let n = 0;
      CS.sel.set = (...a) => { if (!n++) throw new Error("test"); return set(...a); };
      try { return ${SHADE}; } finally { CS.sel.set = set; }`);
    t.ok("exception after the insert: taken back", r.ok === false && r.error === "exception" && html() === h0 && selStr(d) === s0 && !editor.canUndo, [r, html(), selStr(d)]);
    r = await csEval(win, `const size = CS.char.setRun;
      CS.char.setRun = () => { throw new Error("test"); };
      getSelection().selectAllChildren(document.querySelector("p"));
      try { return CS.commands.run("font.size", { pt: 14 }); } finally { CS.char.setRun = size; }`);
    t.ok("exception in the engine: answered", r.ok === false && r.error === "exception" && r.steps === 0 && html() === h0 && !editor.canUndo, [r, html()]);
  });

  await step("nothing to do", async () => {
    await load("<p style=\"margin-top: 6pt; margin-bottom: 3pt\">abc</p>", (x) => caretAt(x, "abc", 1));
    const h0 = html(), r = await run("para.space", { beforePt: 6, afterPt: 3 });
    t.ok("nothing to do: ok without a step", r.ok && r.steps === 0 && html() === h0 && !editor.canUndo, [r, html()]);
  });

  // the engine leaves nothing of its target
  const LIST = "<ul id=\"t\"><li>a</li></ul>", PARA = "<p id=\"t\">a</p>", QUOTE = "<blockquote type=\"cite\"><p>q</p></blockquote>";
  for (const [name, fixture, want, sel] of [
    ["table, first", TABLE + "<p>after</p>", "<p>after</p>", "0.0:0"],
    ["table, second", "<p>before</p>" + TABLE + "<p>after</p>", "<p>before</p><p>after</p>", "1.0:0"],
    ["table, alone", TABLE, "<br>", ":0"],
    ["table, alone in a cell", "<table><tbody><tr><td>" + TABLE + "</td></tr></tbody></table>", "<table><tbody><tr><td><br></td></tr></tbody></table>", "0.0.0.0:0"],
    ["block, first", PARA + "<p>after</p>", "<p>after</p>", "0.0:0"],
    ["block, second", "<p>before</p>" + PARA + "<p>after</p>", "<p>before</p><p>after</p>", "1.0:0"],
    ["block, last", "<p>before</p>" + PARA, "<p>before</p>", "0.0:6"],
    ["block, alone", PARA, "<br>", ":0"],
    ["block, behind a quote", QUOTE + PARA + "<p>after</p>", QUOTE + "<p>after</p>", "1.0:0"],
    ["block, before a quote with own text behind it", PARA + QUOTE + "<p>after</p>", QUOTE + "<p>after</p>", "1.0:0"],
    ["block, before a signature", "<p>before</p>" + PARA + "<div class=\"moz-signature\">Alex</div>", "<p>before</p><div class=\"moz-signature\">Alex</div>", "0.0:6"],
    ["block, behind a quote and last", QUOTE + PARA, QUOTE, ":1"],
    ["list, first", LIST + "<p>after</p>", "<p>after</p>", "0.0:0"],
  ]) {
    await step("empty result: " + name, async () => {
      await load(fixture, (x) => caretAt(x, "a", 1));
      const s0 = selStr(d);
      const r = await csEval(win, "return CS.door.replace(document.getElementById('t'), (v) => { v.replaceChildren(); })");
      t.ok("empty result: " + name, r.ok && html() === want && selStr(d) === sel, [r, html(), selStr(d)]);
      typeText(win, "Q");
      await sleep(40);
      t.ok("empty result: " + name + ", typing", html().split("Q").length === 2, html());
      cmd(win, "cmd_undo");
      await sleep(40);
      t.ok("empty result: " + name + ", undo of the typing", html() === want, html());
      cmd(win, "cmd_undo");
      await sleep(40);
      t.ok("empty result: " + name + ", undo", html() === fixture && selStr(d) === s0 && !editor.canUndo, [html(), selStr(d)]);
      cmd(win, "cmd_redo");
      await sleep(40);
      t.ok("empty result: " + name + ", redo", html() === want && selStr(d) === sel, [html(), selStr(d)]);
    });
  }

  // what stands beside the replaced part stays byte-equal, in loose text as in a block
  const T = {
    span: "<span id=\"t\">w</span>", link: "<a id=\"t\" href=\"https://example.com/\">w</a>",
    picture: "<img id=\"t\" width=\"9\" height=\"9\" alt=\"w\">", paragraph: "<p id=\"t\">w</p>",
  };
  const BESIDE = {
    "one space": ["one ", " two"], "two spaces": ["one  ", "  two"], "no-break space": ["one&nbsp;", "&nbsp;two"], Greek: ["\u03bb\u03ad\u03be\u03b7 ", " \u03bb\u03ad\u03be\u03b7"],
    "inline elements": ["<b>one </b>", "<i> two</i>"], breaks: ["one<br>", "<br>two"], "breaks and spaces": ["one <br>", "<br> two"],
    "source lines": ["one<br>\n    ", "<br>\n    two<br>\n    three"], "end on two breaks": ["one ", "<br><br>"], nothing: ["", ""],
  };
  const AROUND = {
    alone: ["", ""], "before a paragraph": ["", "<p>z</p>"], "behind a paragraph": ["<p>a</p>", ""], "before a quote": ["", QUOTE], "in a cell": ["<table><tbody><tr><td>", "</td><td>z</td></tr></tbody></table>"],
    "in a list item": ["<ul><li>", "</li></ul>"], "in a div": ["<div>", "</div>"], "in a paragraph": ["<p>", "</p>"],
  };
  for (const [kind, target] of Object.entries(T)) {
    await step("beside: " + kind, async () => {
      const wrong = [];
      for (const [where, [open, close]] of Object.entries(AROUND)) {
        if (kind === "paragraph" && where === "in a paragraph") continue;
        for (const [name, [before, after]] of Object.entries(BESIDE)) {
          b.innerHTML = open + before + target + after + close;
          clearUndo(win);
          S.collapse(b, 0);
          const start = html(), want = start.replace("id=\"t\"", "id=\"t\" title=\"n\"");
          const r = await csEval(win, "return CS.door.replace(document.getElementById('t'), (v) => { const x = v.querySelector('#t'), n = x.cloneNode(true); "
            + "const a = [...x.attributes]; for (const { name } of a) n.removeAttribute(name); for (const { name, value } of a) { n.setAttribute(name, value); if (name === 'id') n.setAttribute('title', 'n'); } x.replaceWith(n); })");
          const got = html();
          // a line that ends in two breaks keeps them with a line feed behind it
          const same = got === want || (name === "end on two breaks" && got.replace(/\n/g, "") === want);
          editor.undo(1);
          const back = html() === start && !editor.canUndo;
          editor.redo(1);
          if (!r.ok || !same || !back || html() !== got) wrong.push([where, name, r.ok || r.error, got]);
          await sleep(5);
        }
      }
      t.ok("beside: " + kind + ": the text on both sides is as it was, one undo step, redo", wrong.length === 0, wrong.slice(0, 4));
    });
  }
  await step("beside: a style that changes", async () => {
    await load("one <span data-cs-style=\"strong\" style=\"font-weight: bold\">w</span> two<p>z</p>", (x) => x.defaultView.getSelection().collapse(x.body, 0));
    const r = await run("style.change", { id: "strong", def: { color: "#112233" } });
    t.ok("beside: a style that changes", r.ok && b.textContent === "one w twoz" && /#112233/.test(html()), [r, html()]);
  });

  // empty spans of earlier commands go with the next change of the same block, other empty ones stay
  await step("leftovers", async () => {
    await load("<p>a<span style=\"font-size: 20pt\"></span>b<span id=\"x\"></span>c</p>", (x) => caretAt(x, "b", 1));
    const r = await run("para.space", { beforePt: 6, afterPt: 3 });
    t.ok("leftovers", r.ok && html() === "<p style=\"margin-top: 6pt; margin-bottom: 3pt\">ab<span id=\"x\"></span>c</p>" && selStr(d) === "0.0:2", [r, html(), selStr(d)]);
  });

  // A <template> between the blocks of a change left undo dead: it goes, as the sanitiser removes it,
  // and undo brings the message back with it.
  for (const [name, fixture] of [
    ["between blocks", "<p>aa</p><template><p>unseen</p></template><p>bb</p>"],
    ["inside a block", "<div><p>aa</p><template>unseen</template><p>bb</p></div><p>end</p>"],
  ]) {
    await step("template " + name, async () => {
      await load(fixture, (x) => selText(x, "aa", "bb"));
      const r = await run("font.size", { pt: 14 });
      t.ok("template " + name + ": the command goes through, the template goes",
        r.ok && r.steps === 1 && !b.querySelector("template") && !html().includes("unseen"), [r, html()]);
      cmd(win, "cmd_undo");
      await sleep(60);
      t.ok("template " + name + ": undo, exact", html() === fixture && !editor.canUndo, html());
      cmd(win, "cmd_redo");
      await sleep(60);
      t.ok("template " + name + ": redo", !b.querySelector("template") && html().includes("14pt"), html());
    });
  }

  // The editor cannot undo an insert with such an element at its top. One at the start or the end of the
  // run stays out of the change.
  for (const [name, head] of Object.entries({
    style: "<style>p{color:red}</style>", meta: "<meta name=\"x\" content=\"y\">", link: "<link rel=\"x\" href=\"y\">", title: "<title>t</title>",
  })) {
    await step("loose line with " + name, async () => {
      await load(head + "alpha beta<br>gamma<br>", (x) => caretAt(x, "alpha beta", 1));
      S.setBaseAndExtent(...at(d, "alpha beta", 6), ...at(d, "alpha beta", 10));
      const start = html(), r = await run("font.size", { pt: 14 }), changed = html();
      t.ok("loose line with " + name + ": applied, one step, the element stays", r.ok && r.steps === 1 && changed.startsWith(head)
        && changed.includes("14pt"), [r, changed]);
      cmd(win, "cmd_undo");
      await sleep(60);
      t.ok("loose line with " + name + ": undo, exact", html() === start && !editor.canUndo, html());
      cmd(win, "cmd_redo");
      await sleep(60);
      t.ok("loose line with " + name + ": redo, exact", html() === changed, html());
    });
  }
  // One within the change, or one behind it that the editor would drop: refused, with a reason of its own.
  for (const [name, source, from, to] of [
    ["style within the change", "alpha <style>p{color:red}</style>beta<br>gamma<br>", ["alpha", 0], ["beta", 4]],
    ["meta behind the change", "alpha beta<br><meta name=\"x\" content=\"y\">gamma<br>", ["alpha beta", 6], ["alpha beta", 10]],
  ]) {
    await step(name, async () => {
      await load(source, (x) => caretAt(x, "alpha", 1));
      S.setBaseAndExtent(...at(d, ...from), ...at(d, ...to));
      const start = html(), r = await run("font.case", { mode: "upper" });
      t.ok(name + ": refused, the message as before", r.ok === false && r.error === "hidden-style" && html() === start && !editor.canUndo, [r, html()]);
    });
  }
  await step("head one level down", async () => {
    await load("<div id=\"t\"><p><style>p{color:red}</style>alpha</p></div><p>z</p>", (x) => caretAt(x, "alpha", 1));
    const start = html();
    const r = await csEval(win, "return CS.door.replace(document.getElementById('t'), (v) => { v.querySelector('#t').setAttribute('title', 'n'); })");
    const changed = html();
    cmd(win, "cmd_undo");
    await sleep(60);
    t.ok("a style one level down does not stop the door, and undo works", r.ok && changed !== start && html() === start, [r, changed, html()]);
  });

  await step("insert", async () => {
    await load("<p>a</p><!-- c --><p>b</p>", (x) => caretAt(x, "b", 1));
    const r = await csEval(win, "const pre = document.createElement('pre'); pre.append('\\n\\nx'); const n = document.createElement('template'); "
      + "return CS.door.insert(document.body, 1, [pre, n]);");
    const got = html();
    t.ok("insert: the empty first line of a <pre> stays, a template goes", r.ok && b.childNodes[1].textContent === "\n\nx" && b.childNodes.length === 4, [r, got]);
    cmd(win, "cmd_undo");
    await sleep(60);
    t.ok("insert: undo, exact", html() === "<p>a</p><!-- c --><p>b</p>" && !editor.canUndo, html());
  });

  // The background page rests after a while without work. What a compose script says in that moment used to be lost.
  await step("a notice while the background page goes to rest", async () => {
    const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
    const extension = ExtensionParent.GlobalManager.getExtension(ENV.addonId), scope = contentScriptContext(win).cloneScope;
    const round = async (code, delay) => {
      await extension.wakeupBackground();
      await sleep(120);
      Cu.evalInSandbox("globalThis.__said = null; (async () => { try { await " + code + "; globalThis.__said = 'sent'; } catch (e) { globalThis.__said = String(e.message); } })()", scope);
      await new Promise((r) => win.setTimeout(r, delay));
      await extension.terminateBackground();
      return waitFor(() => Cu.evalInSandbox("globalThis.__said", scope), "an answer", 10000, 10);
    };
    const result = "{ ok: true, steps: 0, notice: 'paste-large', error: null }";
    let lost = 0;
    const errors = [];
    // console.error is what say() does with a message that is lost for good
    Cu.evalInSandbox("globalThis.__errors = 0; globalThis.__real = console.error; console.error = (e) => { globalThis.__errors += 1; globalThis.__real(e); }", scope);
    for (let i = 0; i < 20; i++) {
      if (/Receiving end/.test(await round(`browser.runtime.sendMessage({ cs: 'report', result: ${result} })`, 1 + (i % 3)))) lost++;
      const got = await round(`CS.commands.say(${result})`, 1 + (i % 3));
      if (got !== "sent") errors.push(got);
    }
    const failed = Cu.evalInSandbox("console.error = globalThis.__real; globalThis.__errors", scope);
    t.note(`sent once, ${lost} of 20 were lost`);
    t.ok("a notice sent while the page goes to rest arrives", errors.length === 0 && failed === 0, { errors, failed });
  });

  closeAll();
  return t.result();
}
