# The Quick Parts window

`src/ui/library/` is the window of the saved blocks: the list, saving and changing blocks, inserting
with fields, export and import. The engines it uses are described in `docs/blocks.md`.

| File | What it does |
|---|---|
| `library.html`, `library.css` | the page |
| `library.js` | connects the controls; decides nothing about the data |
| `model.js` | search and order, what is kept of a content, changes of the store, import, fields; runs in Node |
| `preview.js` | draws a block without loading anything |
| `link.js` | the messages to the compose tab |

The window never changes a message itself. It asks the compose tab.

## Opening

One window for each compose window: `ui/library/library.html?window=<id of the compose window>`, as a
popup of 760 x 560 pixels. It is usable from 480 x 360. It serves that compose window and no other: a
selection is saved from it and a block is only ever written into it. Its first line names the message
("Message: <subject>", "(no subject)" without one). It closes when its compose window closes, also
with a form open.

The compose side asks for it with `runtime.sendMessage({ "cs": "library.open" })`, which the background
page answers: `save: true` opens it on the form of a new block from the selection (`?save=1`), and
`block: <id>` opens it with that block chosen (`?block=<id>`), for F3 on a block with fields that the
message cannot fill. The background page keeps one for each compose window: it asks
`{ "cs": "library?", "compose": <compose window id> }`; the open window of that compose window answers
`{ windowId }` and is brought to the front with `windows.update(windowId, { focused: true })`, then told
`{ "cs": "library.show", "compose", "block" }` or `{ "cs": "library.save", "compose" }` (an open form
stays as it is). Without an answer it is created. Two requests to open it run one after the other.

A page without `?window=` serves no message. It says that no message is being written; the library can
be used, only saving a selection and inserting are refused (`not-ready`).

## What it does

- **List.** Categories at the side (all, each, without category); those that differ only in case or
  accents are shown as one, and the blocks keep their own spelling. The search looks at name, short
  name and text; accents and case do not count. Order by name or by last use. In the list the arrow
  keys choose, Enter inserts, Delete asks and deletes, F2 opens the properties with the name marked.
  Deletions and replaced contents can be undone while the window is open, the last first, at most 20.
- **Preview.** The block as `toInsert()` would give it, fields marked. A picture that is not part of
  the block is a box with its size and address; no address is loaded. Under the preview stands every
  address the HTML loads when the mail is read (`src`, `srcset`, `background`).
- **Saving.** "Save selection as Quick Part" asks for name, short name and category. What the
  engine refuses is shown as one sentence. A content that breaks the output rules is converted by the
  paste engine; if that does not help it is refused. Refused are also a remote address in `srcset` or
  `background`, which the writer would not see, and `<dialog>`, `<details>` and `<marquee>`. The marks of
  quotes, forwarded messages and signatures are taken away (`docs/blocks.md`). "Replace with selection" and "Duplicate" change
  or copy a block; a copy has no short name and no shortcut.
- **Inserting.** Date, time, recipient, sender and subject are filled from the message. The other
  fields, and those of these the message cannot fill, are asked for in the order of the block, with a
  preview. The last typed values are offered. Empty fields are asked about before inserting.
- **Questions.** The last button is the harmless answer. It has the keyboard when the question opens, and
  Escape gives it.
- **Export** writes all or the chosen blocks to `quick-parts.json` (the format of `docs/blocks.md`).
- **Import** shows first what will happen. Each block of the file is added, or takes the place of one
  (same short name, or a newer version of the same block) if the user chooses so for it or for all, or
  is left out with the reason. A version of the same block that is not newer can only be kept beside it. "Keep both" adds it without its short name. Nothing is chosen for the
  user: a block that could replace another is left out unless he says otherwise. Every block goes
  through the same conversion as a saved selection. The `text` of a block is always made from its
  HTML, at import and at every save; the one in the file is only used for a block without HTML.

## Messages to the compose tab

Sent with `tabs.sendMessage` to the active tab of the compose window. The answer is an object:
`{ ok: true, ... }` or `{ ok: false, error }`. No answer, one that is no object, or a failed send counts
as `not-ready`. An answer has to come within 10 seconds; after that `block.selection` and
`block.context` count as `not-ready`, and `block.insert` as `no-answer`: the window then says that the
message has to be looked at, because the insert may still have been done. An answer that comes later
is not read. An error name the window does not know is shown as "That did not work".

The three messages are answered only for the library window that serves this compose tab
(`compose/own-window.js`); any other page of the add-on gets `{ ok: false, error: "gone" }`.

A person is `{ name, email }`: two texts, `""` for what is not known, the name as it is read, without
quotes or escapes. A mailing list is `{ name: <its name>, email: "" }`.

### `{ "cs": "block.selection" }`

The selection of the message, to be saved.

Answer: `{ ok: true, html, pictures, sizes }`

- `html`: the HTML of the selection, as it is; the window cleans it. It is a piece that stands by
  itself. A selection that holds part of a table is given as whole cells, in a `<table>` of the rows
  it touches; part of a list as whole items, in their `<ol>` or `<ul>`; part of a paragraph with the
  inline formatting around it. Never `<td>` or `<li>` alone: a parser drops the tags of loose cells.
  Several selected ranges are given one after the other.
- Text of a quote, a forwarded message or a signature may be selected and is given like any other
  text. The window takes away what marks it as such.
- `pictures`: `{ "<src as written in html>": "data:image/...;base64,..." }` for every picture of the
  selection whose data the compose side has (`cid:`, `mailbox:`, `imap:`, `blob:` and the like). A picture
  that has a `data:` address in `html` needs no entry. One that has neither is left out, and the window
  says so. Limits: 20 pictures, 8 MiB each (as text), 25 MiB together.
- `sizes` (optional): `{ "<src as written in html>": { width, height } }`, numbers in CSS pixels, for
  pictures without `width` and `height` in `html`. The compose side measures them: the size at which the
  message shows the picture (`getBoundingClientRect()`, rounded, at least 1). A picture that is not
  loaded has no entry. A linked picture without a size cannot be saved.

Errors: `no-selection`, `plain-text` (a plain text window has no HTML to give), `not-ready` (the
message is still being opened), `too-large` (over 2,000,000 characters without pictures), `failed`.

### `{ "cs": "block.context" }`

What the fields of a block are filled from.

Answer: `{ ok: true, token, to, cc, bcc, from, subject }`

- `token`: a text that changes when the recipients, the sender or the subject change, or when the
  window holds another message. Typing in the body does not change it.
- `to`, `cc`, `bcc`: lists of persons, `[]` when there are none, in the order of the message. No field
  is filled from `cc` and `bcc` yet.
- `from`: one person, the sender. `subject`: a text.

Errors: `not-ready`, `failed` (the message is there but cannot be read).

### `{ "cs": "block.insert", "html": ..., "text": ..., "token": ... }`

Inserts a filled block at the caret, in one undo step; a selection is replaced. The compose side
sanitises `html` itself (`CS.sanitize.clean`) before it goes through the door, whoever sent it; HTML
that is clean already is not changed by that, except that it loses the marks of a quote, a reply line, a
forwarded message and a signature (`own: true`): what is inserted is the writer's own text. In a plain text message `text` is inserted instead, its line ends as line breaks; that is no
error. `token` is the one of the `block.context` the fields were filled from.

The pictures of the block stand in `html` as `data:` addresses. `html` may have 500,000 characters of
its own, 1,000,000 of filled values and 26,214,400 of picture data; the compose side must take that much. A
linked picture keeps its `https:` address and is not fetched; the mail then holds the link.

Answer: `{ ok: true, steps: 1 }`

Errors, each with the message unchanged unless said otherwise: `changed` (the token is not the
present one; the window then asks: insert with the new values, read again, or cancel), `fence` (the
caret is in a quote, a forwarded message or a signature), `not-ready`, `not-applied`, `hidden-style` (the
line has a hidden element of another mail, so the change could not be undone), `not-restored`
(it failed and the message could not be put back), `too-large` (the editor cannot take it),
`bad-argument` (`html`, `text` or `token` is no text), `failed`.

### `{ "cs": "focus" }`

The message exists already: after "Insert and close" it gives the keyboard back to the message.

## Stored values (`storage.local`)

| Key | Value |
|---|---|
| `quickParts` | the store of `docs/blocks.md`: `{ version: 1, blocks: [...] }` |
| `quickPartsUsed` | `{ <block id>: time of the last insert }` |
| `quickPartsValues` | `{ <field name>: last typed value }`, at most 200, each at most 1000 characters |
| `quickPartsUnread` | copies (at most 3) of a stored library that could not be read whole, taken before it was written over |
| `settings` | read only: `language` |

Every change reads the store again before writing, under a lock that all windows of the library share
(`navigator.locks`), and `storage.onChanged` reloads what changed. An
insert reads and writes `quickPartsUsed` and `quickPartsValues` only. `quickPartsUnread` is read only
when a copy is added to it; nothing in the window shows the copies. A library whose `version` is
higher than 1 was written by a later version of the add-on: it is shown empty, every change is refused
with one sentence, and nothing is written.

A full library has 25 MiB; the add-on has the permission `unlimitedStorage`. A write that fails is
"That did not work", and the library stays as it was.

## In the compose window

`src/compose/library-window.js` answers the three `block.*` messages and `src/ui/library/background.js`
opens the window. They also do what needs no window:

- **Commands** `blocks.window`, `blocks.saveSelection` and `blocks.expand`: the panel, the menu of the
  message and F3.
- **Short name.** F3 is taken only when a known short name stands before the caret
  (`CS.blocks.byShortName`); otherwise the key keeps its usual meaning. The compose script keeps a copy
  of the library for that. It asks the background page `{ "cs": "block.expand", id }`, answered
  `{ ok: true, html, text, lost }` or `{ ok: false, error }`, and puts the block in place of the short
  name, in one undo step. With `needs-window` the window opens with that block chosen; the short name
  stays in the message.
- **`{ "cs": "block.details" }`**, from the compose script: `{ ok, to, cc, bcc, from, subject }`, for
  the answer to `block.context`.

Not connected: the shortcut of a block (`key`) is only stored. Nothing binds it to a command, so its
field in the properties is `hidden` in `library.html` (the label and its hint); a block keeps the one
it has.

## Tests

`test/unit/library-window.test.js` (the model and the preview), `library-window-page.test.js` (the
real page in jsdom with a stand-in for the mail program), `library-window-import.test.js` (10,000
random and hostile import files; 200 libraries exported and imported again).
