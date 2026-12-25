/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/* The picture commands: each on one of two identical pictures, the other untouched, one undo step
   with exact HTML after undo and redo, the stored message, and a picture of a quote. */
/* eslint-disable no-undef, no-unused-vars */
async function suite() {
  const t = checker(), eml = [];
  const { MailServices } = ChromeUtils.importESModule("resource:///modules/MailServices.sys.mjs");
  await installAddon();
  const html = (win) => editorDoc(win).body.innerHTML.replace(/ _moz[\w-]*="[^"]*"/g, "");
  const run = (win, id, args) => csEval(win, "return await CS.commands.run(arg.id, arg.args)", { id, args });
  const state = (win) => csEval(win, "return CS.pictureCommands.state()");
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { t.ok(name + " ran", false, String(e) + " " + (e.stack || "")); }
  };
  // The context menu is asked for on the picture of that number; no menu opens.
  const contextOn = (win, n) => csEval(win, `
    document.body.querySelectorAll("img")[arg].dispatchEvent(new window.MouseEvent("contextmenu", {bubbles: true}));
    return true;`, n);
  const picture = (win, n) => editorDoc(win).body.querySelectorAll("img")[n];

  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGM4oKAARww4OQDxpwwBoePZqAAAAABJRU5ErkJggg==";
  const IMG = `<img src="data:image/png;base64,${PNG}" alt="square" width="40" height="30">`;
  const SOURCE = `<p>one ${IMG}</p><p>two ${IMG}</p>`;

  async function open() {
    const win = await freshWin();
    editorDoc(win).body.innerHTML = SOURCE;
    clearUndo(win);
    await waitFor(() => picture(win, 1).naturalWidth === 4, "the pictures to load", 10000, 50);
    return win;
  }
  // Runs a command on the second picture: one undo step, the first picture and its paragraph as
  // they were, undo and redo exact. Answers the second picture afterwards.
  async function onSecond(win, name, id, args) {
    const first = picture(win, 0).parentNode.outerHTML, before = html(win), u0 = countUndo(win).n;
    await contextOn(win, 1);
    const answer = await run(win, id, args);
    await sleep(200);
    const after = html(win);
    t.ok(`${name}: done`, answer.ok && answer.steps === 1, answer);
    t.ok(`${name}: the other picture untouched`, picture(win, 0).parentNode.outerHTML === first, picture(win, 0).outerHTML.slice(-200));
    t.ok(`${name}: one undo step`, countUndo(win).n - u0 === 1, countUndo(win).n - u0);
    cmd(win, "cmd_undo");
    await sleep(60);
    t.ok(`${name}: undo`, html(win) === before, sdiff(before, html(win)));
    cmd(win, "cmd_redo");
    await sleep(60);
    t.ok(`${name}: redo`, html(win) === after, sdiff(after, html(win)));
    await contextOn(win, 1);
    t.ok(`${name}: the picture is still the one meant`, (await state(win)) !== null, html(win).slice(0, 80));
    return { el: picture(win, 1), answer };
  }

  await step("commands", async () => {
    const win = await open();
    let out = await onSecond(win, "border", "picture.border", { width: 1.5, style: "dashed", color: "#c00000" });
    t.ok("border: written", out.el.getAttribute("style") === "border: 1.5pt dashed #c00000", out.el.getAttribute("style"));
    out = await onSecond(win, "shadow", "picture.shadow", { on: true });
    t.ok("shadow: written beside the border", out.el.getAttribute("style") === "border: 1.5pt dashed #c00000; box-shadow: 2pt 2pt 4pt #808080",
      out.el.getAttribute("style"));
    out = await onSecond(win, "corners", "picture.corners", { radius: 6 });
    t.ok("corners: written, and classic Outlook said", /border-radius: 6px/.test(out.el.getAttribute("style"))
      && out.answer.notice === "picture-corners", [out.el.getAttribute("style"), out.answer]);
    out = await onSecond(win, "size in cm", "picture.size", { width: 2, unit: "cm" });
    t.ok("size in cm: both attributes, the ratio kept", out.el.getAttribute("width") === "76" && out.el.getAttribute("height") === "57"
      && !/(^|; )(width|height):/.test(out.el.getAttribute("style")), [out.el.getAttribute("width"), out.el.getAttribute("height")]);
    out = await onSecond(win, "size without the lock", "picture.size", { height: 20, lock: false });
    t.ok("size without the lock: the other side stays", out.el.getAttribute("width") === "76" && out.el.getAttribute("height") === "20",
      [out.el.getAttribute("width"), out.el.getAttribute("height")]);
    await contextOn(win, 1);
    const shown = await state(win);
    t.ok("the values shown", shown && shown.width === 76 && shown.height === 20 && shown.shadow && shown.radius === 6
      && shown.border.style === "dashed" && shown.border.width === 1.5 && shown.border.color === "#c00000", shown);
    eml.push(await sendLaterTo(win, "pictures-commands"));
  });

  await step("units, limits and what is refused", async () => {
    const win = await open();
    const sizeOf = (el) => [el.getAttribute("width"), el.getAttribute("height")].join("x");
    for (const [args, want] of [[{ width: 20, unit: "mm" }, "76x57"], [{ width: 1, unit: "in" }, "96x72"], [{ height: 36, unit: "pt" }, "64x48"],
      [{ width: 200, unit: "%" }, "8x6"], [{ width: 20000 }, "10000x7500"], [{ width: 30, height: 90 }, "30x23"], [{ height: 9000 }, "10000x7500"],
      [{ width: 30, height: 90, lock: false }, "30x90"], [{ width: 8 }, "8x6"]]) {
      const out = await onSecond(win, `size ${JSON.stringify(args)}`, "picture.size", args);
      t.ok(`size ${JSON.stringify(args)}: ${want}`, sizeOf(out.el) === want, sizeOf(out.el));
    }
    const before = html(win), u0 = countUndo(win).n;
    for (const args of [{ width: 5, unit: "em" }, { width: 5, unit: "constructor" }, { width: "12" }, { width: -1 }, { width: 0 }, { width: 5, height: "x" }, {}]) {
      await contextOn(win, 1);
      const answer = await run(win, "picture.size", args);
      t.ok(`size ${JSON.stringify(args)}: refused`, !answer.ok && answer.error === "bad-argument" && html(win) === before, answer);
    }
    t.ok("what is refused leaves no undo step", countUndo(win).n === u0 && !/NaN/.test(html(win)), countUndo(win).n - u0);
    await onSecond(win, "corners", "picture.corners", { radius: 6 });
    const out = await onSecond(win, "corners of 0.4 px", "picture.corners", { radius: 0.4 });
    t.ok("corners of 0.4 px: none", !/radius/.test(out.el.getAttribute("style") || ""), out.el.outerHTML.slice(-120));
  });

  await step("a picture that did not load", async () => {
    const win = await open();
    editorDoc(win).body.innerHTML = '<p>a <img src="cid:none@example.org" alt="gone"></p><p>b <img src="cid:none2@example.org" alt="gone" width="40" height="20"></p>';
    clearUndo(win);
    await sleep(300);
    const before = html(win);
    await contextOn(win, 0);
    for (const args of [{ width: 100 }, { width: 100, unit: "%" }, { height: 9, lock: false }, { original: true }]) {
      const answer = await run(win, "picture.size", args);
      t.ok(`not loaded, no size: ${JSON.stringify(args)} is refused`, !answer.ok && html(win) === before, [answer, html(win)]);
    }
    const out = await onSecond(win, "not loaded, with a size", "picture.size", { width: 100 });
    t.ok("not loaded, with a size: its ratio is kept", out.el.getAttribute("width") === "100" && out.el.getAttribute("height") === "50", out.el.outerHTML);
  });

  await step("original, none and a selection", async () => {
    const win = await open();
    let out = await onSecond(win, "original size", "picture.size", { original: true });
    t.ok("original size: that of the file", out.el.getAttribute("width") === "4" && out.el.getAttribute("height") === "3",
      [out.el.getAttribute("width"), out.el.getAttribute("height")]);
    await contextOn(win, 1);
    await run(win, "picture.border", { width: 1, style: "solid", color: "#000000" });
    out = await onSecond(win, "no border", "picture.border", { none: true });
    t.ok("no border: gone", !/border/.test(out.el.getAttribute("style") || ""), out.el.getAttribute("style"));
    // the picture the selection holds, without a right click: a left button press forgets that one
    const d = editorDoc(win);
    mouse(d, "mousedown", d.body.querySelector("p"), 0, 1, 0);
    mouse(d, "mouseup", d.body.querySelector("p"), 0, 1, 0);
    const range = d.createRange();
    range.selectNode(picture(win, 0));
    d.defaultView.getSelection().removeAllRanges();
    d.defaultView.getSelection().addRange(range);
    const answer = await run(win, "picture.shadow");
    t.ok("the selected picture is the one meant", answer.ok && /box-shadow/.test(picture(win, 0).getAttribute("style") || "")
      && !/box-shadow/.test(picture(win, 1).getAttribute("style") || ""), [answer, html(win).slice(0, 100)]);
    caretAt(d, "two", 1);
    const none = await run(win, "picture.shadow");
    t.ok("no picture meant: said", !none.ok && none.error === "no-picture", none);
    eml.push(await sendLaterTo(win, "pictures-selection"));
  });

  await step("a draft", async () => {
    const win = await open();
    await contextOn(win, 1);
    await run(win, "picture.border", { width: 1.5, style: "dotted", color: "#123456" });
    caretAt(editorDoc(win), "one", 1);
    await run(win, "para.align", { value: "center" });
    selText(editorDoc(win), "two", "two");
    await run(win, "font.bold");
    const drafts = () => [...MailServices.accounts.allFolders].filter((f) => f.getFlag(Ci.nsMsgFolderFlags.Drafts));
    const count = () => drafts().reduce((n, f) => n + f.getTotalMessages(false), 0);
    const before = count();
    win.goDoCommand("cmd_saveAsDraft");
    await waitFor(() => count() > before, "the draft", 30000);
    await sleep(800);
    closeNoSave(win);
    const folder = drafts().find((f) => f.getTotalMessages(false) > 0);
    const hdr = [...folder.messages].pop();
    const again = await openFromHdr(Ci.nsIMsgCompType.Draft, hdr);
    await commandsReady(again);
    const img = picture(again, 1);
    t.ok("draft reopened: the picture's border, the alignment and the bold are there",
      img.getAttribute("style") === "border: 1.5pt dotted #123456" && /text-align: center/.test(html(again)) && /<b>two<\/b>/.test(html(again)),
      html(again).replace(/base64,[^"]+/g, "base64,..."));
    clearUndo(again);
    const out = await onSecond(again, "in the reopened draft", "picture.shadow", { on: true });
    t.ok("in the reopened draft: shadow beside the border", /dotted/.test(out.el.getAttribute("style")) && /box-shadow/.test(out.el.getAttribute("style")),
      out.el.getAttribute("style"));
    closeNoSave(again);
  });

  await step("a quote", async () => {
    const win = await freshWin({ reply: true });
    await waitFor(() => picture(win, 0), "the quoted picture", 10000, 100);
    const before = html(win), u0 = countUndo(win).n;
    await contextOn(win, 0);
    for (const [id, args] of [["picture.border", { width: 1 }], ["picture.shadow", {}], ["picture.size", { width: 10 }]]) {
      const answer = await run(win, id, args);
      t.ok(`${id} in a quote: refused`, !answer.ok && answer.error === "fence", answer);
    }
    t.ok("a quote: nothing changed", html(win) === before && countUndo(win).n === u0, countUndo(win).n - u0);
  });

  // The address the mail program writes for a picture: its file name as a parameter, percent encoded.
  await step("a picture named by the mail program", async () => {
    const NAMED = `data:image/png;filename=%CE%B5%CE%B9%CE%BA%CF%8C%CE%BD%CE%B1%20(1).png;base64,${PNG}`;
    const win = await freshWin();
    const d = editorDoc(win);
    const sources = () => [...d.body.querySelectorAll("img")].map((i) => i.getAttribute("src"));
    const kept = () => sources().length > 0 && sources().every((s) => s === NAMED);
    for (const [id, args] of [["font.size", { pt: 14 }], ["font.bold"], ["font.color", { color: "#c00000" }], ["font.clear"],
      ["para.align", { value: "center" }], ["para.indentMore"], ["para.space", { beforePt: 6, afterPt: 0 }],
      ["list.bullets"], ["format.clearAll"], ["message.format", { sizePt: 12 }], ["picture.border", { width: 1 }]]) {
      // formatting that is there, so that "clear" has something to take
      d.body.innerHTML = `<p style="margin-top: 3pt"><i>one <img src="${NAMED}" width="4" height="3"> two</i></p><p>end</p>`;
      clearUndo(win);
      selText(d, "one", "two");
      if (id === "picture.border") await contextOn(win, 0);
      const answer = await run(win, id, args);
      await sleep(60);
      t.ok("named picture: " + id, answer.ok && answer.steps === 1 && kept(), [answer, sources().map((s) => s.slice(0, 80))]);
    }
    d.body.innerHTML = "<p>here </p>";
    clearUndo(win);
    caretAt(d, "here", 5);
    const took = await csEval(win, `
      const event = new window.ClipboardEvent("paste", {bubbles: true, cancelable: true});
      event.clipboardData.setData("text/html", arg);
      event.clipboardData.setData("text/plain", "a b");
      getSelection().anchorNode.parentNode.dispatchEvent(event);
      return event.defaultPrevented;`, `<p>a <img src="${NAMED}" width="4" height="3"> b</p>`);
    await waitFor(() => d.body.querySelector("img"), "the pasted picture", 8000, 50).catch(() => null);
    await sleep(200);
    t.ok("named picture: taken by the paste hook, address unchanged", took && kept(), [took, html(win).slice(0, 200)]);
  });

  return t.result({ eml });
}
