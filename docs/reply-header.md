# Reply header

`src/engine/reply-header.js` (`CS.replyHeader`) writes the header block above the original in a reply
or a forward, as Outlook has it: a rule line, then From, Sent, To, Cc and Subject with bold labels.
It also says where Thunderbird put its own line or table. It is pure: nothing is read from or written
to a compose window here. Load order: `purify.min.js`, `css-text.js`, `output-rules.js`, `sanitize.js`,
`reply-header.js`.

## `build(message, opts)` -> `{html, text, warnings}`

`message` is what the MailExtension API gives: `author`, `recipients`, `ccList`, `date`, `subject`
(`messages.get`) and `headers` (`messages.getFull`). All of them may be missing. `headers.subject`
wins over `subject`, because it is the line as sent. `headers.date` stands in for a missing or
unreadable `date`. `headers` must be the decoded ones.

| Option | Values | Default |
|---|---|---|
| `language` | `auto`, `en`, `el`, `de`, `fr`, `it`, `es` | `auto` |
| `date` | `long` (Outlook's long form in the language of the block), `iso` (`2026-10-15 14:17`), `locale` (long form of the reader's locale) | `long` |
| `locale` | for `date: "locale"` | the locale the program runs in |
| `timeZone` | an IANA name | local time |
| `addresses` | `false` shows names only; a person without a name keeps the address | `true` |
| `font`, `size` | a family name; points, 4 to 72 | Calibri, 11 |

- Cc is left out when there is none, Sent when the message has no readable date.
- The HTML is one table of one cell with a top border, because a border on a `<div>` is unreliable in
  classic Outlook. It passes `CS.out.lintHtml` and the sanitiser leaves it as it is.
- Every value from the message is escaped. Line breaks and control characters become one space.
  Controls that turn the writing direction (U+202A to U+202E, U+2066 to U+2069) are taken out.
- Plain data of any kind gives a block; nothing throws. `warnings` lists what could not be used or
  shown as given:

| Warning | When | What the block has instead |
|---|---|---|
| `time-zone` | `timeZone` is not a name the program knows, or is above 100 characters | local time |
| `locale` | with `date: "locale"`, `locale` is not a language tag, or is above 100 characters | the long form of the block's language |
| `font` | `font` holds other signs than letters, digits, space and `._&+-` | Calibri |
| `subject-cut` | the subject is above 10,000 characters | its beginning and `…` |
| `people-cut` | a line of people is above 100,000 characters or 5,000 entries | the first ones, each whole, and `… (+12)` for the rest |

## Language

`auto` takes the first that says something:

1. two Greek letters in a row in the subject: Greek;
2. the first prefix of the subject, in capitals: `AW`, `WG` German; `TR` or `RE :` French; `RV`
   Spanish. `RE` and `FW` tell nothing;
3. `Content-Language`, then `Accept-Language`;
4. the prefixes `R` and `I`: Italian. An English subject such as `I: love this` in a message without
   language headers is taken for Italian;
5. English.

The labels and date forms follow what Outlook writes as far as it is known here. They have not been
compared with mail from an Outlook of each language. Open: Spanish may be `Enviado el:`. All labels
stand in one table (`LANGUAGES`), one line per language. The Greek long date is put together here
(`Πέμπτη, 15 Οκτωβρίου 2026 2:17 μμ`); the others are the forms the program's `Intl` gives.

## `find(root)` and `replace(root, html, opts)`

`find` returns `{kind, prefix, first, last}` or `null`. `kind` is `reply` or `forward`, `prefix` the
reply line or the header table, and `first` to `last` the run of sibling nodes the block stands for.
`root` is an element, a document or a fragment; anything else gives `null`.

The first reply line or forward container in the writer's own text decides. When that one is not as
Thunderbird writes it, there is nothing to replace, whatever stands further down.

`replace` works on a copy that is not in a document and returns `{ok, root, reason}`: `root` is that
copy. When `ok` is false the copy is untouched and `reason` is one of these:

| Reason | When |
|---|---|
| `root` | `root` is no tree |
| `connected` | the tree is in a document |
| `no-header` | nothing to replace |
| `html` | `html` is no string, has no text, is above 2,000,000 characters, 1,000 tags or 20,000 characters of tags; or the sanitiser would take something out of it |
| `sanitiser` | the sanitiser cannot run: not loaded, or no window |

The sanitiser runs in the window of the copy's document, or in `opts.window` when that has none.

| Form | What Thunderbird writes | What `replace` does |
|---|---|---|
| Reply | `<div class="moz-cite-prefix">` with text and `<br>` only, then the quote | keeps the `<div>` and its class (Thunderbird places signatures by it) and puts the block and one `<br>` in it |
| Forward | `<div class="moz-forward-container">`: two `<br>`, a line of dashes, `<table class="moz-email-headers-table">`, two `<br>`, the original | puts the block where the line of dashes and the table are |

Covered: the reply line above and below the quote, with a signature above or below, in body text mode,
with the "Original Message" line, and in Greek; the forward with the brief, normal and complete header
table. These forms are taken from the sources of Thunderbird 153 (`nsMsgCompose.cpp`,
`mimedrft.cpp`); they are not captured from a running window.

Left alone: anything inside a quote or a forwarded message; a reply line that holds other elements
(already replaced or formatted); a forward without a header table; plain-text messages, which have
neither. After a block from `build` a second run finds nothing. A line before the table that does not
begin and end with `--` (a delimiter the user has changed) stays, and so does a line of dashes with a
`<br>` or an element between it and the table: Thunderbird's sources write neither.

`find` cannot tell whether the writer has typed into the reply line: the caller replaces the header
only in a window that has just opened.

## In a compose window

`src/compose/reply-header.js` applies the block when a reply or forward opens.

- `Content-Language` is read from the message and, where the mail program lists it, from its first part
  (down to a message inside the message). Without a readable `Date` header there is no Sent line: the
  mail program then gives the time the message was stored.
- The event page gives the message (`compose.getComposeDetails().relatedMessageId`, then
  `messages.get` and `messages.getFull`) only for a window of type `reply` or `forward` that writes
  HTML, opened while the add-on runs and the option for its kind is on. It is asked once: a window
  opened while the header was off stays as it is, and so does a draft that is opened again, a forward
  as an attachment, and a window that was open when the add-on started.
- The reply line and the forward container are fenced parts for `CS.door`, which refuses them. So the
  script selects `first` to `last` itself (for a reply: the content of `prefix`, up to its last `<br>`)
  and inserts the block with one `insertHTML`. Then it checks that every other node, the original among
  them, is as it was; if not, it takes the step back.
- When the writer's caret already stands in the reply line or header table and something is typed,
  nothing is changed.
- The caret, the keyboard focus and the scroll position stay as they were. A window nothing was
  changed in still counts as not written in afterwards, so closing it asks nothing. No answer of the
  mail program says "not modified" and "since when" in one, so `src/compose/opening.js` measures it:
  the mark is taken off only when the message text is the one right after the block went in and the
  subject, the recipients, the attachments and the other values are those from before it. The same is
  compared again when the mark is off, and it is put back when something was changed in between: for
  a few milliseconds (up to about 45 on a loaded computer) such a window can count as not written in.
  A name half typed into a recipient field is not among the values the mail program gives.
- The block comes a moment after the window, later on a loaded computer. What was typed by then stays,
  and Ctrl+Z then takes the header first.
- The step is in the editor's history. With nothing typed, the first Ctrl+Z brings back Thunderbird's
  own line or table (the caret stays where it was), and Ctrl+Y puts the block back. After typing,
  Ctrl+Z takes the typed text first.
- In a forward the line break of the source text directly after the header table goes with the table;
  it shows nothing.
