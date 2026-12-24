# Reading winmail.dat

Outlook sends some messages as one attachment, `winmail.dat`, in the TNEF format. `src/reading/`
decodes it. These files are pure functions: they need no mail program and no network. Showing the
result in a message is not part of them.

## Use

Load order: `vendor/purify.min.js`, `engine/css-text.js`, `engine/sanitize.js`,
`engine/output-rules.js`, `engine/paste/office-css.js`, `reading/codepage.js`, `reading/html.js`,
`reading/tnef.js`, `reading/rtf.js`, `reading/pim.js`, `reading/restore.js`.

```js
const result = CS.reading.restore(bytes, { window });
```

`options.window` is the window the sanitiser works in; the default is the global `window`. Without
one no HTML is returned, only its text.

The result is **for display only and is never sent**: it does not follow the rules for outgoing HTML
that `CS.out.lintHtml` checks. The call is synchronous and copies every file. A body at the limits
takes up to about two seconds, so call it where that does not stop the window.

| Field | Content |
|---|---|
| `ok` | the input is a TNEF stream |
| `subject`, `messageClass` | of the message |
| `html` | the HTML body after `CS.sanitize.clean`, or `""` |
| `text` | the plain body, else the text of an RTF body without HTML, else the words of the HTML body |
| `bodySource` | `html`, `rtf-html`, `rtf-text`, `text`, `html-text` (words, else source, of an HTML body that is not returned) or `""` |
| `files` | `{name, type, bytes, cid, inline, embedded, risky, hidden, truncated, position, modified, message}` |
| `pictures` | `{address, file}`: an address in `html` and the index in `files` it means |
| `meeting`, `contact` | plain values with an `.ics` or `.vcf` text, or `null` |
| `removed` | what was taken out: by the sanitiser, remote pictures, hidden text of an RTF body |
| `warnings` | `{code, detail}`, for developers |

Neither `restore` nor `CS.reading.tnef.parse` throws. Text is not lost: when the HTML cannot be
returned (over a limit, no window, everything hidden), its words are in `text`, with a warning.
With a body, `html` and `text` are never both empty: when no words can be taken out of it, `text` is
the HTML source with its markup and style sheets (or the hidden text of an RTF body). A meeting
description and a contact note do not take that.

## What is decoded

- **Container**: signature, key, message and attachment attributes with their checksums, the
  recipient table, the sender.
- **MAPI properties**: all value types, single and multi-value, named properties, UTF-16 and code
  page strings. Named properties are found by property set and number.
- **Attachments**: long file name first, MIME type (from the property, else from the extension),
  content id, rendering position, data. A name is cleared of path characters, control characters
  and marks that turn the reading direction. An attachment without the attribute that starts it is
  recognised by a repeated title or repeated data.
- **Files that can run code**: `risky` is true when the extension, the type or the first bytes say so
  (programs, scripts, shortcuts, HTML, SVG, disk images, Office files with macros). It is a list, not
  a virus check: a file without the mark is not proved safe.
- **Messages inside a message**: read to a depth of 4. In `files` each is a file of type
  `application/ms-tnef`. Its `message` is the result of `restore` for it, with its meeting or
  contact. The limits on bodies hold for all messages of a stream together; a message over them gives
  its text and can be opened alone with `restore(file.bytes)`.
- **Body**, in this order: `PR_HTML`; HTML inside RTF (`\fromhtml`); plain text. Compressed RTF is
  decompressed and its CRC checked. A wrong CRC gives a warning and the body is still used.
- **Pictures**: `cid:` addresses stay in the HTML. A file that the HTML refers to has
  `inline: true`. It is matched by content id, by content location, and without an id by its file
  name. The type of such a picture is read from its first bytes; when they are no known picture it is
  `application/octet-stream`.
- **Remote pictures** are taken out of the HTML and listed in `removed` as `remote-picture`.
- **Style sheets**: the rules for elements and classes are written into the elements before the
  sanitiser removes the sheets, and the colour in `background` becomes `background-color`.

## Code pages

`attOemCodepage` decides for code page strings; without it `PR_MESSAGE_CODEPAGE`, then
`PR_INTERNET_CPID`, then 1252. For a binary HTML body the order is: byte order mark,
`PR_INTERNET_CPID`, the `meta` element, the code page of the stream; the `meta` element goes first
when the number says ASCII (20127) or Latin-1 (28591). For text inside RTF the character set of the
font decides, else `\ansicpg`.

`TextDecoder` does the work. It has no DOS code pages 437, 737, 850, 852, 855, 857, 862 and 869 (737
and 869 being Greek), so these have their own tables. 1250 to 1258, 874, 932, 936, 949, 950,
UTF-8, UTF-16, ISO 8859 and KOI8 come from the platform. A code page that is not supported is read
as 1252, with a warning.

## Meetings and contacts

Meeting requests, cancellations, answers and appointments give type, subject, start, end, all-day,
location, organiser, attendees with their role, the recurrence text, UID and sequence. Contacts
give names, company, title, addresses, telephone numbers, mail addresses, web site, birthday and
notes.

- Times are written in UTC. A time that is known only from `attDateStart` has no zone and stays
  local.
- An all-day date is the midnight nearest to the stored time.
- A recurring meeting is **not** converted to a rule: the `.ics` holds the first occurrence, with
  the recurrence text in its description.
- An attendee without a mail address is in the values but not in the `.ics`.
- The description of a meeting and the note of a contact are the result's `text`, cut at 65536
  characters. Other values are cut at 4096 characters, names of people at 256.
- A time counts only from a property that holds one. `DTSTAMP` is the creation time, else the time of
  sending, of delivery or of the last change, else the start.
- The note that somebody passed a meeting on has the type `forwarded` and no `.ics`.

## Limits

| What | Limit |
|---|---|
| Stream | 64 MiB |
| Attributes | 20000 |
| Attachments, over all nested messages | 512 |
| Properties per list; per stream | 4096; 65536 |
| Values per property; per stream | 4096; about 1 million |
| Recipients per table | 2048 |
| Messages inside messages | 4 |
| RTF after decompression | 16 MiB |
| Open RTF groups | 1000 |
| Text from RTF | 8 million characters |
| HTML bodies of a stream together | 2.6 million characters, 25000 elements, 125000 attributes |
| One HTML body | 512 elements deep, 100 open formatting elements, 200 attributes on an element |
| Style sheets of a body | 262144 characters; about 1 million declarations looked at |
| A style value | 255 characters without a break |
| Words of an HTML body | 8 million characters |
| Warnings | 100 |

The limits on HTML are checked on the text, before anything parses it: the elements are counted the
way a parser would make them, with the formatting it opens again in every block.

Warning codes: `input`, `signature`, `truncated`, `stream`, `checksum`, `limit`, `properties`,
`depth`, `attachments`, `codepage`, `rtf`, `rtf-crc`, `no-window`, `styles`, `hidden`, `empty`,
`exception`.

## Not covered

- RTF without HTML inside gives plain text: its formatting is not rendered.
- Of a style sheet only rules for elements and classes are used, no `@media` and no other selectors.
  The styles of `body` itself go onto a `div` around its content; its attributes `bgcolor`, `text`
  and `link` are lost.
- Code pages 65000 (UTF-7) and 12000 (UTF-32) are read as 1252, with a warning.
- `\htmlrtf` inside a `\*\htmltag` group has not been checked against a real stream.
- Embedded OLE objects are offered as their raw data. Tasks, distribution lists and signed or
  encrypted messages get no special handling.

## Left for the display code

Reading `winmail.dat` from the message, showing the body with a switch back to the original,
turning `cid:` addresses into picture data, the file list with Save and Open, the meeting and
contact cards, and the permissions for all of this.

## Tests

`test/unit/reading-*.test.js`. The streams they use are built by
`test/fixtures/reading/tnef-writer.js`. No stream written by Outlook has been read yet.
