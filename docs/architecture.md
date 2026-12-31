# Architecture

EditBird is one Manifest V3 MailExtension without Experiment code. The native editor of
Thunderbird is the only editing surface. No editor and no user interface element is ever put into
the message document; everything with fields lives in extension pages.

## Parts

| Folder | Runs in | Job |
|---|---|---|
| `src/engine/` | compose window, and Node.js for tests | pure functions: CSS text, sanitiser, output rules, islands, character and paragraph formatting, tables, the check for Outlook |
| `src/reading/` | extension pages or message display, and Node.js for tests | decodes winmail.dat; pure functions, see `docs/reading.md` |
| `src/compose/` | compose window (compose scripts) | reads the selection, listens, applies results |
| `src/background.js` | event page (module) | context menu, shortcuts, the pinned window; holds no state that matters |
| `src/ui/` | extension pages | panel, pinned window, options (`docs/ui.md`), picture window (`docs/picture-window.md`), table window (`docs/table-window.md`), Quick Parts window (`docs/library-window.md`) |
| `src/vendor/` | compose window | unmodified third-party files, see `VENDOR.md` |
| `src/ui/source/` | extension page | the HTML source window: a page that reads and applies through `source.read` / `source.apply`; the background page asks it (`source?`) for unapplied edits before sending (`docs/source-window.md`) |

## The message changes only through `execCommand`

This is the central rule. Every change to the message goes through `document.execCommand`, so that
it is part of the native undo history: one command of the add-on is one Ctrl+Z. Direct DOM changes
(`appendChild`, `replaceWith`, setting `innerHTML`, setting attributes or styles on nodes of the
message) are forbidden, without exception. They leave the undo history wrong.

Larger changes are done on a clone: find the blocks concerned, clone them, change the clone with an
engine function, select the originals and insert the result with one `insertHTML`. All HTML from
outside (clipboard, templates, source view) passes the sanitiser first, because `insertHTML` is
trusted input. `setComposeDetails({body})` is never used on an open message: it replaces the
document and clears the undo history.

## Command layer

`CS.commands.run(id, args)` is the only way a menu, shortcut or panel changes the message. It
answers `{ok, steps, notice, error}`. The background page sends `{cs: "run", id, args}` to the
compose tab; `{cs: "state"}` answers `CS.state.read()`, the formatting at the selection (a value
that differs within the selection is `null`; `lineHeight` is `"normal"` for text without a line
spacing of its own).

| Level | How | Used by |
|---|---|---|
| A | one plain `execCommand` | `font.bold`, `font.italic`, `font.underline`, `font.sub`, `font.sup` at a caret |
| B | the door on the content of one block | the `font.*` commands inside one block, and the others at a caret; `insert.hr` |
| C | the door | the `para.*` commands, `message.format`, `font.*` across blocks or in selected cells |

| Command | Arguments | Writes |
|---|---|---|
| `font.bold`, `italic`, `underline`, `strike`, `sub`, `sup` | - | off when all the selected text has it, else on for all of it; `<b>`, `<i>`, `<u>`, `<sub>`, `<sup>`, and a style for strike. Not the editor's own commands: on text that has the format in part they fail half way, and undo with them |
| `font.name` | `{name}` | `font-family` with the fallback chain of `CS.out.fontStack` |
| `font.size` | `{pt}` | `font-size` in pt |
| `font.grow`, `font.shrink` | - | the next step of 8, 9, 10, 10.5, 11, 12, 14 ... 72 pt, for each run of one size |
| `font.color` | `{color}` | `#rrggbb`, or `auto` to take the colour away |
| `font.highlight` | `{color}` | `background-color` as `#rrggbb`, or `none` |
| `format.clearAll` | - | takes the character formatting of the selected text and the formatting of its paragraphs away, one undo step; at a caret the whole paragraph. A heading becomes a `<p>`, a list stays a list. No value is written instead |
| `font.clear` | - | takes character formatting away; links, pictures and the block's own layout stay |
| `font.case` | `{mode}` | `upper`, `lower`, `sentence`, `title`, `toggle`: changes the text only; at a caret the word there |
| `para.space` | `{beforePt, afterPt}` | `margin-top`, `margin-bottom` |
| `para.align` | `{value}` | `text-align`; the `align` attribute goes |
| `para.lineSpacing` | `{multiple}`, `{exactPt}` or `{clear: true}` | `line-height`; a multiple as a number, with the per cent Word reads beside it (`line-height: 1.5; mso-line-height-alt: 150%`: of `1.5` alone Word makes single lines, and `line-height: 150%` hands a fixed height down to larger letters); exact adds `mso-line-height-rule: exactly`; clear takes all of it away. Alignment, indent and margins complete a number that stands alone (`CS.para.completeSpacing`) |
| `para.indent` | `{leftPt, rightPt, firstLinePt}` | side margins and `text-indent`, with both other margins |
| `para.indentMore`, `para.indentLess` | - | 18 pt steps of the left margin |
| `insert.hr` | - | a horizontal line behind the paragraph or list, in front of it from its start; the same in attributes and style |
| `message.format` | `{fontName, sizePt, lineSpacing}` | every own paragraph and cell; code keeps its font, headings their size; one undo step for each stretch between quotes and signatures |

No command writes `<font>`, a colour as `rgb()` or a size in px. The editor's own colour and font
commands do, which is why those are level B.

| `error` | Meaning; the message is unchanged unless `steps` says otherwise |
|---|---|
| `unknown-command`, `bad-argument` | the call is wrong |
| `not-ready` | the kind of window is not known yet |
| `plain-text` | the window writes plain text |
| `no-selection` | nothing is selected, or the message changed since the selection was saved |
| `fence` | the selection holds no own text, only a quote, a forwarded message or a signature |
| `no-block` | nothing in the selection can take the paragraph format |
| `command-failed`, `not-applied` | the editor did something else; it was undone |
| `not-restored` | as above, and undo did not bring the message back |
| `hidden-style` | the line has a `<style>`, `<meta>`, `<link>`, `<title>` or `<base>` within what changes, so that undo could not take the change back; nothing was changed |
| `exception` | a fault in the add-on; an insert already made was undone |

- A selection that covers a quote, a forwarded message or a signature acts on every part of it that is
  own text, each part in its own undo step: `steps` counts them and `notice` is `fence`.
- Several text ranges (Ctrl and drag) are changed in one undo step by a command that says with `many: true` that it
  takes a list of ranges. With a quote, a forwarded message or a signature between them, and for a character
  style on lines that are no paragraphs, each is changed in its own, the last first. Paragraph
  commands take ranges that share a paragraph as one.
- Gecko reports every command as enabled in a plain-text window too. The compose script asks the
  background page once, `{cs: "hello"}`; without an answer it looks at the style of the body
  (`white-space: pre-wrap`).
- The background page rests after a while without work. A message that reaches it in that moment fails with
  "Receiving end does not exist", and the next one wakes it. `CS.commands.send` sends it again, at most twice;
  `CS.commands.say(result)` hands the background page what came of a command.
- `composeAction.setPopup` without a tab is answered when every compose window has drawn its next frame. A window
  that closes before that draws none, and the answer never comes. So the background page does not wait for it when
  it wakes; the value itself counts at once.
- Level B replaces the content of the block that holds the selection, not the bare selection: over
  the bare selection Gecko turns the spaces beside it into non-breaking ones.
- At a caret, a character command inserts an empty `<span>` with the style and puts the caret in it. The
  next door call on the same island drops such a span when nobody typed into it. The editor forgets
  what it had switched on or off for typed text when the caret is set anew, so the span gets that too,
  where it differs from the text at the caret; inside such a span the toggles are not left to the
  editor either, which would type beside it.
- A command that takes a format away at a caret splits the elements that have it and puts the caret
  between the parts: a `<span>` without a style is never left. Where nothing has the format, nothing is
  written (`steps: 0`). Where the whole block has it, nothing is written either, and `notice` is
  `block-format`: select the text to change the block. `font.clear` still takes the inline formats
  round the caret away in such a block (`steps: 1`, `notice: "block-format"`).
- `font.highlight` with `none` also removes a `<mark>` element; what is not covered of it becomes a
  `<span>` with the same colour.
- Taking a property away from part of an element hands it to the text around that part, unless that
  text sets it itself.
- The editor marks what it inserted with `_moz` attributes, which `innerHTML` does not show. A `<span>`
  that has nothing else is bare.
- The JavaScript engine of Thunderbird upper-cases Greek with the accent marks on, also with the locale
  `el`: `CS.char` drops them itself.
- A paragraph command makes paragraphs of the lines of loose text it touches (in the body, a cell, an indent,
  a definition), because only blocks take margins.

## The door

`CS.door.replace(target, engine, opts)` copies the island, lets the engine change the copy, selects
the originals and inserts the copy with one `insertHTML`. It then compares what is in the message
with what was meant. The loose text beside the island is compared too. On a difference it undoes, tries the next
way (the content of the block, the island, the island with all loose lines round it, the island with a
white-space node behind it) and in the end says so in the report. It inserts
what the engine wrote: HTML from outside must have passed the sanitiser before.

- `CS.island` picks the island: the run of blocks, the outermost list or table, the picture. It is
  enlarged over white space and a neighbouring `<br>`, and out of inline, `<li>` and `<p>` parents.
  It is refused when the target is in a fence, and when the enlarged island would hold one (a quote
  inside a list or an inline element): quoted text is never written again.
- Beside what `insertHTML` replaces, Gecko rewrites the spaces of loose text: to no-break ones next to
  text, and next to a block or a `<br>` it drops them. So an island that ends in a line of loose text
  takes the whole line with its `<br>`, and also the next line when that starts with white space, as in
  source with line feeds.
- An empty cell in the result gets a `<br>`; Gecko does not keep `<td></td>`.
- After undo Gecko leaves the whole island selected. The door keeps a journal and puts the selection
  back on `historyUndo` and `historyRedo`.
- An insert that was undone stays in Gecko's redo list, and nothing empties that list without leaving
  a step or a change. The door cancels the `beforeinput` of a redo that would bring it back, until a new
  edit drops it. The menu item stays enabled and does nothing.
- An engine that changes nothing causes no insert and no undo step.

`test/e2e/` holds the suites that check this in a running Thunderbird; see the `README.md` there.

### Known limits

- `para.indent` and the indent steps count from the margin of the paragraph itself. On text that the
  editor's own Indent put into a `<blockquote>`, and in list items, that comes on top of the indent there.

## Loading model

Every file in `src/engine/` and `src/compose/` is a classic script that also loads as an ES module
by side effect:

```js
(function (CS) {
  "use strict";
  CS.cssText = { /* ... */ };
})((globalThis.CS = globalThis.CS || {}));
```

There is no `import` and no `export` in those folders.

- In the compose window the files are listed in `compose_scripts` in load order. `compose/main.js` is the last
  one: the mail program puts the files in one after the other, with other work between them, and main.js lets
  commands run, so all commands are registered by then. The background page may put the files in a second time;
  `compose/commands.js` then keeps the commands that are there.
- Extension pages under `src/ui/` load the files they need with `<script src>` before their own
  module.
- Unit tests load them with `import` and use `globalThis.CS`.

Engine functions take the `window` or `document` (or a parsed fragment) as an argument and use no
DOM global. The lint configuration gives `src/engine/` no browser globals, so this is checked.

## Namespaces

| Name | File | Needs | What it does |
|---|---|---|---|
| `CS.cssText` | `engine/css-text.js` | - | parse and write declarations and style blocks, lengths, colours |
| `CS.sanitize` | `engine/sanitize.js` | `vendor/purify.min.js`, `CS.cssText` | `clean(html, {window, keepUrls})` returns `{html, removed}`; `safe(html, {window, keepUrls})` for a table of the message, also `refused` (`docs/table-window.md`); `markup(element, inner)`: HTML that is parsed to the same nodes |
| `CS.out` | `engine/output-rules.js` | `CS.cssText` | font stacks, `lintHtml(html, {window, skipFenced})` and `lintTree(element, {skipFenced})` |
| `CS.island` | `engine/island.js` | - | fences and the own parts of a selection, the island of a target, child-index paths |
| `CS.char` | `engine/char.js` | `CS.cssText` | positions in text units, character properties, clearing, letter case, the empty span at a caret, on a copy |
| `CS.para` | `engine/para.js` | `CS.cssText`, `CS.island` | paragraphs and loose lines of a selection; alignment, spacing, indent, the line, the format of a whole message |
| `CS.list` | `engine/list.js` | `CS.cssText` | operations on `<ul>` and `<ol>` and their one output form, on a copy (`docs/lists.md`) |
| `CS.paste.wordLists` | `engine/paste/word-lists.js` | `CS.cssText`, `CS.list` | real lists from the list paragraphs of Word |
| `CS.tableOps` | `engine/table.js` | `CS.tableModel` | inner calls of the table engine for the two files below |
| `CS.pasteHook` | `compose/paste-hook.js` | `CS.paste`, `CS.sanitize`, `CS.sel`, `CS.state`, `CS.commands` | paste and drop: the listeners, the modes, `paste.next` and `paste.again`; `next()` is the chosen mode, `settled()` waits for a picture file (`docs/paste.md`) |
| `CS.table.style` | `engine/table-style.js` | `CS.table`, `CS.tableOps` | table styles: apply, apply again, read, clear, validate; the paste engine asks it, when loaded, whether a style mark can be read |
| `CS.table.model` | `engine/table-models.js` | `CS.table.style`, `CS.out` | saved tables: save, insert, validate, reason, fontStack |
| `CS.fromOwnWindow` | `compose/own-window.js` | - | whether a message comes from the tool window of this compose tab; the listeners of the picture and table windows ask it first, and those of the source, library and Check for Outlook windows too |
| `CS.tableWin` | `compose/table-window.js` | `CS.door`, `CS.sanitize`, `CS.island`, `CS.cssText`, `CS.tableModel`, `CS.sel`, `CS.commands` | the compose side of the table window: `tableWin.read`, `.apply`, `.insert` (`docs/table-window.md`); the command `table.window` |
| `CS.check` | `engine/check.js` | `CS.cssText`, `CS.out` | `run(root, {skipFenced})`, the findings of "Check for Outlook" |
| `CS.style` | `engine/style.js` | `CS.cssText`, `CS.out`, `CS.island`, `CS.char`, `CS.para` | style definitions, apply, read, Normal repairs; see `styles.md` |
| `CS.box` | `engine/box.js` | `CS.cssText`, `CS.out`, `CS.island`, `CS.para`, `CS.tableModel` | borders and shading of paragraphs; see `styles.md` |
| `CS.replyHeader` | `engine/reply-header.js` | `CS.out`, `CS.sanitize` | the header block of a reply or forward; finds and replaces Thunderbird's own on a copy (`docs/reply-header.md`) |
| `CS.mention` | `engine/mention.js` | `CS.out` | `@name`: match, ranking, link, short form, recipients to take out (`docs/mentions.md`) |
| `CS.fields` | `engine/fields.js` | - | `{{name}}` placeholders: list, fill, escape, the built-in values; refuses HTML too deep or large to parse |
| `CS.blocks` | `engine/blocks.js` | `CS.sanitize`, `CS.fields` | Quick Parts: store, import, export, HTML ready for the door |
| `CS.legal` | `engine/legal.js` | `CS.cssText`, `CS.out` | legal numbering as typed text, on a copy |
| `CS.picture` | `engine/picture.js` | `CS.cssText` | crop and size arithmetic, the form of an `<img>` |
| `CS.reading.*` | `reading/{codepage,html,tnef,rtf,pim,restore}.js` | `html` needs `codepage`, `CS.cssText`, `CS.sanitize`, `CS.paste.officeCss`; `tnef`, `rtf` need `codepage`; `pim` needs `tnef`; `restore` all | the winmail.dat decoder |
| `CS.sel` | `compose/selection.js` | `CS.island` | read, put back and keep the selection and the clicked element |
| `CS.door` | `compose/replace.js` | `CS.island`, `CS.char`, `CS.sel`, `CS.sanitize` | replaces an island in one undo step |
| `CS.commands` | `compose/commands.js` | all above | the commands |
| `CS.state` | `compose/state.js` | `CS.cssText`, `CS.island`, `CS.para`, `CS.sel`, `CS.commands`, `CS.ground` | formatting at the selection |
| `CS.ground` | `compose/ground.js` | - | text on fills in a dark editor, shown by a style sheet outside the message (`docs/ui.md`) |
| `CS.styles` | `compose/styles.js` | `CS.style`, `CS.box`, `CS.commands`, `CS.state`, `CS.door` | the `style.*` and `box.*` commands, the stored styles, what the panel shows (`docs/ui.md`) |
| - | `compose/style-keys.js` | `CS.styles`, `CS.style`, `CS.door` | the Normal paragraph after a heading, after leaving a list and after everything was deleted |
| `CS.lists` | `compose/lists.js` | `CS.list`, `CS.legal`, `CS.commands`, `CS.door` | the `list.*` and `legal.*` commands, what the panel shows, the mail program's list buttons (`docs/ui.md`) |
| - | `compose/list-keys.js` | `CS.lists`, `CS.list`, `CS.para` | Tab, Shift+Tab, Enter and Backspace in lists and numbered paragraphs |
| `CS.checkReport` | `engine/check-report.js` | `CS.check`, `CS.out`, `CS.cssText`, `CS.table`, `CS.list`, `CS.picture` | the findings as items with fixes (`docs/check-report.md`) |
| `CS.checkWin` | `compose/check-window.js` | `CS.checkReport`, `CS.door`, `CS.island`, `CS.sel`, `CS.tableModel`, `CS.commands` | the compose side of the window "Check for Outlook" (`docs/check-window.md`); the command `check.window`. The window is opened by `ui/check-window-host.js` |

`style` attributes are read and written as text through `CS.cssText`, never through
`element.style`, which drops `mso-line-height-rule` and similar properties. Reading drops what a
browser drops too: comments, declarations without a value (`color: ;`) and parts without a readable
name. `CS.cssText.scan` counts them in `dropped`. Everything else survives a round trip.

## Compose window: painter, pictures, sending

| File | Commands or calls |
|---|---|
| `compose/painter.js` | `painter.*` (`docs/painter.md`) |
| `compose/picture.js` | `picture.*` (`docs/pictures.md`) |
| `compose/send-check.js` | `CS.sendCheck.presend()`, asked by `compose.onBeforeSend`; the window is `ui/send/` |

## Sanitiser

DOMPurify with its default lists, plus the attributes mail formatting needs (`hspace`, `vspace`,
`align`, `bgcolor`, `cellpadding` and others), without form controls, style sheets, SVG, MathML,
audio and video.

- Addresses: `http`, `https`, `mailto`, `tel` and `cid`; `data:` only for raster pictures on
  `img`; `mid` only in `cite`, where Thunderbird names the quoted message. A link to a place inside
  the message (`href="#name"`) stays; every other relative address is removed.
- `keepUrls` lists addresses that were already in the message and pass unchanged. Script, `file:` and
  `blob:` addresses never pass, and `data:` stays limited to raster pictures on `img`. The addresses
  in a `srcset` are looked at one by one.
- Hidden elements (`display: none`, `visibility: hidden` or `collapse`, the `hidden` attribute) are
  removed with everything inside them and reported as kind `hidden`. Keeping the text and dropping
  only the property would show it. Keeping the property would send text the writer never saw, and
  classic Outlook may show it. `mso-hide` alone hides nothing in Thunderbird; the property goes and
  the text stays.
- `style` attributes are filtered property by property against the list in
  `CS.sanitize.styleProperties()`. A value may use only the functions `rgb`, `rgba`, `hsl`, `hsla` and
  `calc`. An attribute from which nothing has to be removed is left exactly as written. What cannot
  be read as a declaration is reported as `(unreadable)`.
- Comments go. The result says what was removed, by kind and name.

## Waits for a compose window

A compose window whose scripts were stopped (the mail program's "a script is slowing down" prompt)
never answers. Where the background page waits for an answer, it goes on after 10 seconds
(`ui/shared/in-time.js`).

| Waiting code | Message | Without an answer |
|---|---|---|
| `fitMenu` in `background.js` | `plain` | the context menu shows its entries as for an HTML message |
| `fitMenu` in `background.js` | `lists` | the entries for lists stay hidden |
| `toFront` in `background.js` | `plain` | the entries stay as they were |
| `giveBack` in `ui/shared/give-back.js` | `focus` | the compose window has the focus, its message perhaps not |
| `reachOpen` in `background.js` | `plain` | at start the window is left as it is: no scripts are put into it |
| `act` in `background.js` (shortcuts) | `run` | the button says that the window is not ready; an answer that comes later is said when it comes |
| `onBeforeSend` in `background.js` | `presend` | the message goes as it is, or it could never be sent from that window |
| `onTable` in `ui/table-window-host.js` | `tableWin.at` | "Table properties…" stays hidden |
| `closed` in `ui/source/background.js` | `focus` | the compose window is in front; the keyboard is not put into the message |

## Text for people

Every string a user can see goes through `messenger.i18n`, with English and Greek from the first
commit: `_locales/en/messages.json` and `_locales/el/messages.json` have the same keys. In the
manifest a string is written `__MSG_name__`; in an extension page an element carries
`data-i18n="name"` and `ui/shared/i18n.js` fills it. Engine messages (such as those of the output
checker) are for developers and are not translated; a user interface that shows them maps the rule
id to a translated string.

## Tests

`npm test` runs the unit tests with `node:test` and `jsdom`. They need no mail program.
`tools/lint-output.mjs` checks a stored message, including its picture parts.

`.gitattributes` gives every checkout LF line endings, whatever `core.autocrlf` says. The hashes in
`VENDOR.md` and of the packages are taken over the bytes and would differ otherwise.

The paste engine is described in `docs/paste.md`, the table engine in `docs/tables.md`, the check in `docs/check.md`.

Quick Parts and fields are described in `docs/blocks.md`, legal numbering in `docs/legal-numbering.md`, pictures
in `docs/pictures.md`.

## The displayed message

A second script, `src/ui/reading/display.js`, runs in shown messages (permission `messagesRead`). It
adds to the document that is shown, never to a message being written and never to the stored one.
See [reading.md](reading.md).

## The reply header

`src/compose/reply-header.js` asks the event page (`src/ui/reply-header/background.js`) once, when a
window opens, whether it is a reply or forward that gets the header, and from which message. See
[reply-header.md](reply-header.md). `src/compose/winmail.js` (event page: `src/ui/reading/quote.js`) then
puts the content of a `winmail.dat` into the quote ([reading.md](reading.md)).

These two are the only ones that change a fenced part. Both go through `CS.opening`
(`src/compose/opening.js`): one `insertHTML`, checked and taken back when it did something else, and the
window counts as "not modified" afterwards only when nothing but that insert changed the message.

## Mentions

`src/compose/mention.js` lists address book matches behind `@` in the writer's own text and asks the
event page (`src/ui/mention/background.js`) for them and for the recipient changes. The list is drawn
by an adopted style sheet and is no part of the document. See [mentions.md](mentions.md).

## Picture window

`src/compose/picture-window.js` answers the two messages of the page (`picture-read`, `picture-apply`) and registers
`picture.window`; one apply is one `insertHTML` through the door. `src/ui/picture/background.js` opens one window for
each compose window and closes it with that window. See [picture-window.md](picture-window.md).
