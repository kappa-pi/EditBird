# Quick Parts and fields

`CS.blocks` (`src/engine/blocks.js`) keeps Quick Parts; `CS.fields` (`src/engine/fields.js`) fills
the placeholders in them. Both are pure: they touch no message and no storage. No function throws:
what cannot be done is refused with a reason.

## A block

```json
{ "id": "b1", "name": "Greeting", "shortName": "hi", "key": "Ctrl+Shift+1", "category": "Letters",
  "html": "<p>Dear {{to.firstName}},</p>", "text": "Dear {{to.firstName}},",
  "pictures": [{ "cid": "csb-1", "data": "data:image/png;base64,..." }],
  "created": 0, "changed": 0 }
```

A store is `{ "version": 1, "blocks": [...] }`. No function changes the store it is given.

| Field | Rule |
|---|---|
| `id` | 1 to 64 of `A-Z a-z 0-9 _ -`, once in a store |
| `name` | required, at most 100 characters, one line |
| `shortName` | optional, at most 40, no white space, once in a store (case and accents do not count) |
| `key` | optional, a shortcut such as `Ctrl+Shift+1`, once in a store; see below |
| `category` | optional, at most 60 |
| `html`, `text` | at most 500,000 and 100,000 characters; one of them is required |
| `pictures` | at most 20, each with `cid`, `data` or both; `data` is a base64 PNG, JPEG, GIF, BMP or WebP of at most 8 MiB |

A store holds at most 500 blocks and 25 MiB, counted as the blocks are written to a file. A file to
import may have 30 MiB, so a full store can always be read back.

A shortcut is a letter, a digit, `Comma`, `Period` or `F1` to `F12` with `Ctrl`, `MacCtrl`, `Command` or
`Alt`, and `Shift` if wanted; a function key may stand alone. Each modifier stands once. Refused
(`bad-key`) are shortcuts that type a character (`Ctrl+Alt` is AltGr) and those of the editor or the
mail program: `Ctrl` with a letter, 0, F4 or F6; `Ctrl+Shift` with those and most letters; F1, F3, F5,
F6, F7, F10 and F11 alone or with `Shift`; `Alt+F4`.

## Functions

| Function | Answer |
|---|---|
| `validate(block)` | `{ ok, block, errors }`; `block` has the known fields only |
| `validateStore(data)` | `{ store, skipped, changed, omitted }`, for what comes back from storage |
| `add(store, block, { now, id })`, `update(store, id, changes, { now })`, `remove(store, id)` | `{ ok, store, block, errors }` |
| `find(store, query)` | blocks with every word of the query in name, short name or category; accents and case do not count |
| `byShortName(store, textBeforeCaret)` | `{ block, typed }` or `null`; the short name has to stand at the start or after white space or an opening mark; the longest one wins |
| `exportJson(store)` | the file as text |
| `importJson(text, { store, merge })` | `{ ok, error, store, added, replaced, skipped, changed, omitted }` |
| `fromSelection(html, { window, pictures, literal })` | `{ ok, block: { html, text, pictures }, removed, warnings, lost }` |
| `plainText(html, { window })` | the text of the HTML of a block, its placeholders as written; `""` when the HTML is refused |
| `toInsert(block, values, { window })` | `{ ok, html, unknown, removed, warnings, lost, errors }` |

`add`, `update`, `remove` and `importJson` refuse a store that cannot be read whole (`bad-store`), so that
a change does not lose the rest: `validateStore()` comes first. No store is an empty one.

## Import

The file is `{ "format": "compose-studio-blocks", "version": 1, "blocks": [...] }`. Errors that
stop the whole import: `not-text`, `too-large`, `not-json`, `not-blocks`, `unknown-version`,
`bad-store`, and `nothing-usable` (no block of the file can be read). `too-large` is also a file with
more than 200,000 texts, lists and objects, or with more than 50 of them inside each other.

The blocks of the file are added to the store. A block whose `id` is in the store stays out
(`exists`), unless the caller says `merge: "replace"`: then it replaces that block when its `changed` is
newer (`not-newer` otherwise). To put a file in place of all blocks, import it without a store and keep
the store of the answer.

A block whose short name or key another block has, or whose key is refused, comes in without it, from
a file and from storage; `changed` in the answer names it (`in-use`, `bad-key`). `skipped` names the
blocks that did not come in, with index, field and reason. At most 700 entries are read and each list
names at most 200; `omitted` counts the others.

## Untrusted data

Stored and imported HTML is never trusted. `toInsert()` sanitises it, puts the picture data in
place of the `cid:` addresses, fills the fields and sanitises once more. A picture with a `cid:`
address that has no data, or without any address, is left out (`picture-lost`), and so are pictures
beyond 25 MiB in one insert. `lost` has their addresses, at most 20. `fromSelection()` sanitises too and moves
picture data into the `pictures` list; `pictures` in its options maps other picture addresses of
the selection to `data:` addresses. An `id` or anchor name stays only when a link of the selection
goes to it.

A block is the writer's own text. `fromSelection()` and `toInsert()` therefore take away the marks of a
quote, a forwarded message and a signature: the classes `moz-signature`, `moz-cite-prefix` and
`moz-forward-container`, and `type` and `cite` of a `<blockquote>`. The text and its inline style stay.
They also take away `action` and `formaction`, which the sanitiser leaves on elements that are no form.
`importJson()` does not look into the HTML: whoever keeps imported blocks passes them through
`fromSelection()`, as the Quick Parts window does, and takes the text from there too.

HTML is refused before it is parsed when it has more than 500 elements inside each other, is deep for
many tags (`too-deep`), or has more than 10,000 tags or 500 attributes on one tag (`too-large`); so is a
selection of more than 2,000,000 characters without its pictures. A table counts as 4 levels, a list
as 2, and a tag also counts for the open formatting around it.

In a block without HTML, leading spaces, runs of spaces and tabs become non-breaking spaces.

## Fields

A placeholder is `{{name}}`; a name starts with a letter and has letters, digits, `.`, `_` and `-`.
`\{{` gives a literal `{{`. `fromSelection()` leaves `{{name}}` of the selection as a field; with
`literal: true` it stays text (`CS.fields.escape()`). `fill()` is to be used once on a text: after it a
literal `{{name}}` looks like a field.

| Field | Value |
|---|---|
| `date`, `time` | now, in the locale asked for, else that of the reader |
| `to.firstName`, `to.fullName`, `to.address` | the first To recipient; "Doe, Jane" is read as "Jane Doe"; a title such as "Dr." is not the first name; a company ("ACME, Inc.") has its whole name as first name. Greek names stay in the nominative |
| `to.all` | the names of all To recipients, an address where there is no name |
| `sender.name` | the name of the sender |
| `subject` | the subject |

`values(context, { now, locale, timeZone, dateStyle, timeStyle })` gives the values that are known
from `{ to, from, subject }` as `getComposeDetails` returns them. A recipient given as a contact or
mailing list id is not looked up. A date or time style that is not `full`, `long`, `medium` or `short` is
left out, and so is a locale or time zone that is not known.

- A field without a value stays as written and is listed in `unknown`, such as `to.firstName` of a
  recipient without a name. The insert has to stop or ask when `unknown` is not empty.
- One filling adds at most 1,000,000 characters; the fields after that stay and are listed.
- A value is put into a text node or an attribute, never parsed. It is one line, without control
  characters, and is not expanded again.
- Text and the attributes `href`, `alt` and `title` are filled; `style`, `class` and `src` are not,
  and neither is the content of `script`, `style`, `textarea` and `title`.
- In `href`, a placeholder further on is percent encoded. One at the start has to give a whole
  `http:`, `https:`, `mailto:` or `tel:` address; a space in it is encoded behind the host and left out
  of a telephone number. The sanitiser removes an `href` that is only a
  placeholder, because it is a relative address, so such a link does not survive `toInsert()`.
- Formatting inside a placeholder (`{{to.<b>firstName</b>}}`) does not stop it; a paragraph or
  line break does.
