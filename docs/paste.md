# Office paste

`CS.paste.run(clip, opts)` turns what Word, Excel or PowerPoint put on the clipboard into HTML
that follows `docs/output-rules.md`. It is synchronous, has no side effects and never throws.

## Interface

```js
const result = CS.paste.run(
  { html, plain, rtf, files: [{ name, type, dataUrl }] },
  { window, mode: "keep", target: { fontFamily, sizePt, color, shownPt, roomPx }, lists, keepUrls, pictureSizes },
);
// { html, source, mode, warnings: [{ id, count }], pictures: [{ index, status }], cells }
```

| Field | Meaning |
|---|---|
| `window` | the window whose `DOMParser` and sanitiser are used |
| `mode` | `keep` (default), `merge` or `text` |
| `target` | used by `merge`: the font of the message. `shownPt`: the size its text is shown in when it names none; it is not written, only the columns of a table grow with it. `roomPx`: the width of the place in px; no table grows beyond it, its own indent counted. `keep` reads `roomPx` too, for the margin of a list item in % |
| `lists` | `real` (default): Word lists become `<ul>` and `<ol>`; `typed`: they stay text |
| `keepUrls` | array or `Set` of addresses the sanitiser keeps as they are |
| `pictureSizes` | `Map` or object: picture address to `{ width, height }` in px, for pictures without a size in the clip |
| `source` | `word`, `excel`, `powerpoint`, `office` or `other` |
| `pictures[].status` | `kept`, `file`, `rtf` or `placeholder` |
| `cells` | table cells in the result |

`CS.paste.countCells(html)` counts the cells of a clip without converting it, so that the caller
can ask before a very large paste. Hidden cells are counted too.

Scripts load in this order: `vendor/purify.min.js`, `engine/css-text.js`, `engine/sanitize.js`,
`engine/output-rules.js`, `engine/list.js`, then `engine/paste/` `detect.js`, `office-css.js`,
`word-lists.js`, `word.js`, `excel.js`, `pictures.js`, `clean.js`, `index.js`.

## Steps

1. **Detect and split** (`detect.js`). The source is read from the `ProgId` and `Generator` meta
   tags and from Office class and property names. A CF_HTML header and conditional blocks are
   removed. The fragment lies between `StartFragment` and `EndFragment`; the header offsets are
   not used. Tags that the fragment needs (the table around Excel rows, the paragraph around a
   selection inside it) are put back. `<style>` blocks are joined; `@list` rules are kept apart.
   A clip with more than 200 elements inside each other is pasted as text.
2. **Inline the style block** (`office-css.js`). Element rules, then class rules, then
   element.class rules; the inline style of an element wins, and `!important` wins over both.
   Inherited font and colour are set on the block or cell. `font`, `background`, `margin` and
   `padding` shorthands are expanded, sizes are given in `pt`, colours as `#rrggbb`. System colours
   get their usual value, a colour that lets the ground through is mixed with white. A font named
   alone gets the replacements of `CS.out.fontStack`.
3. **Word** (`word.js`, `word-lists.js`). List paragraphs become real lists (see below). Items of
   a real list are left alone. Paragraphs have both margins. Table widths are reduced by the cell
   padding and the font is repeated on each cell. Lines have the width of `mso-border-alt`, which is the
   one Word shows, in every clip that has this property for a line of the same style. Mail that Outlook
   wrote, copied from the reading window, names no program. Its text is read as Word's. So is each table
   in it with a class `Mso...` (also `x_Mso...`, as a web mail renames it), an `mso-yfti-` property,
   or a cell that Word or Outlook wrote. Such a cell has a `windowtext` line and the padding `0cm 5.4pt 0cm 5.4pt`; or
   it has that padding in any way of writing it (two values, four properties, px) and its width twice, in px as the
   attribute and in pt, cm or in as the style. The second form also tells a table without lines, or one with another
   colour in place of `windowtext`. The widths of other tables in it stay. A table with other cell margins and
   without any of the names is read as an ordinary table. A clip of which only such a table tells its origin
   follows the setting for Word.
4. **Excel** (`excel.js`). Column widths and row heights go onto the cells, hidden rows and
   columns are removed, merged cells are kept, numbers are aligned as Excel shows them. One single
   cell becomes a piece of text with the font of the cell.
5. **Hidden content** is removed: `display: none`, `visibility: hidden`,
   `opacity: 0` and text of size 0. `mso-hide: all` counts only in a clip of Word, Excel,
   PowerPoint or Outlook; in other HTML the property goes and the text stays.
6. **Pictures** (`pictures.js`). A `data:` raster picture or a web address is kept. A temporary
   file address is replaced by an offered picture file of the same name (or the only one, when the
   clip is one picture and no table), else by an RTF picture whose size agrees with the `<img>`
   within 2 px (the size the RTF asks for times its scale, so a resized picture counts), else by a grey
   placeholder of the same size with alternative text. No RTF picture is used twice, and none when
   it is cropped or when several could be meant.
7. **Mode** (`clean.js`). First a paragraph or `<div>` with a border becomes a table of one cell
   with that border, padding and fill, marked `data-cs-style="box"`. `keep` fills a missing font from `MsoNormal` (Word) or from
   the `td` rule (Excel, header cells too), but not on headings. `merge` removes family, size and colour and sets
   those of `target` on every block and cell, also from single words with a size of their own; bold,
   italic, fills and borders stay, and text on a fill of the clip keeps the colour it has there. In larger
   text the columns of Word and Excel tables grow, up to four times, so that they keep their shares, but
   not beyond the width of the place: the message, or the cell or list item with the caret. There, a
   column whose text no longer fits on its line takes a little from the others. A table
   that is wider in the clip keeps its width. Without a size in the clip nothing grows: a selection from a
   displayed Outlook mail names none, because its style sheet does not come with it.
   `text` uses `text/plain` only (Excel columns are
   tabs), drops one line end at the end, and skips steps 2 to 9.
8. **Clean** (`clean.js`). Comments, Office elements and attributes, classes, `mso-*` properties
   except `mso-line-height-rule` and empty spans are removed; `mso-line-height-alt` stays where it is the per cent of
   a line height without a unit, the form that this add-on writes. Only the elements of a closed list stay
   (see below). A quote of the clip loses `type` and `cite`: it is an indented block of the message,
   not a quote of the mail program. Tables get `cellspacing`,
   `cellpadding`, `bgcolor` and cell widths, borders and padding are written in the shortest form,
   pictures get a width and height, empty cells and paragraphs get `<br>`.
9. **Lists and sanitiser.** `CS.list.normalize` gives every list, also one that was real in the
   clip, the form of `docs/lists.md`. `CS.sanitize.clean` runs last.

### The elements of a result

`known()` in `clean.js` keeps text elements, headings, paragraphs, lists, tables, pictures, links,
`blockquote`, `pre`, `div`, `hr` and `br`. The rest never reaches the message, because the editor
cannot undo an insertion with most of it loose between blocks:

- Removed with what is in them: form fields, `canvas`, `template`, `dialog`, `object`, `embed`,
  `audio`, `video`, `progress`, `meter` and the like.
- `dt`, `dd`, `figcaption` and `legend` become paragraphs, a `dd` indented by 30pt. A bold term stays
  bold.
- A list item outside a list gets a `<ul>`; a list with bare content gets an item around it.
- A list directly in a list, with no item before it (Outlook writes an item without one above it so), goes into the
  last item of the list that stands directly before the outer one, as a true level. Where no such list stands there,
  or it does not end with an item, or that item holds a list already (Word counts and places a second list in one item
  wrongly) or would hand on a colour or font, the inner list comes out before the outer one: it keeps its marks and gets
  36pt of left margin for the level. An item around it would be a line of its own in Word 16, with a number, whatever
  `list-style-type` says.
- A list directly in a list that has an item before it goes into that item, and Word's lower levels go into the item
  above. They do not take the colour of that item: a colour set around the lists is written on the inner one, and
  without such a colour the item's colour (with its fill) moves to the item's own text, so its number or bullet has
  the colour of the message. A fill moves to the item's own text whenever a list below has none of its own, with or
  without a colour: it is then behind the words, not over the whole line. Other formats of the item, such as bold, still
  reach the list below.
- A margin of a list item in em, rem or % becomes pt: em from the text size of the item (sizes in em, rem and % are
  counted from the one around, 12 pt when the clip names none; those of `<font size>`, `<small>` and `<big>` are not
  counted), rem from 12 pt, % from the width at the caret less 30 pt for each list around the item.
  In a table or a quote of the clip a margin in % is left out. On other elements margins in these units are left out.
- Every other element goes and its content stays.

If a step fails, the result is the sanitised fragment, brought into the output form when that
still works, with the warning `fallback`. It holds no class, no picture without an address and no
local path; paths are cut down to the file name. A fragment that cannot be read, or that has no
content although the clip has plain text, gives the plain text.

The result has no lint error, with one exception: a picture from the web without a known size stays
a picture and breaks the rule `img-size`. The warning `picture-unsized` tells the caller, who can
measure it and run again with `pictureSizes`.

## Word lists

Word writes a list as paragraphs: a typed number or bullet and the rule
`mso-list: lN levelM lfoK`, with `@list` rules in the style block for the look of each level. They
become nested `<ul>` and `<ol>` in the form of `docs/lists.md`, with `start` and `value` where the
numbering does not begin at 1. The rules and limits are listed there.

A list that real markup cannot show (`1.1.`, words around the number, Greek letters, leading
zeros, a check mark or an arrow as the bullet), numbered headings, and every list with `lists: "typed"` stay paragraphs: the marker stays
as typed text, symbol fonts are replaced by Unicode characters, and indents keep every marker right
of the text edge. A marker without a known character keeps its symbol font. When the step that
makes real lists fails, all lists stay typed, with the warning `lists-typed`.

## Warnings

| `id` | Meaning |
|---|---|
| `empty` | the clip holds neither HTML nor text |
| `fallback` | a step failed or the HTML was cut off; formatting is incomplete |
| `clip-cut` | the HTML ends inside a tag: something behind it did not arrive |
| `lists-typed` | the list step failed; the lists are typed text |
| `hidden-removed` | hidden rows, text or elements were left out |
| `picture-replaced` | a picture was taken from the offered file or from the RTF |
| `picture-missing` | a picture could not be had |
| `picture-unsized` | a picture from the web has no known size; it stays without `width` and `height` |
| `border-removed` | a border on a list item or on text inside a line was dropped |
| `content-removed` | the sanitiser removed elements or addresses |
| `html-size` | the result is above the size limit of the output rules (some programs cut it off) |
| `too-deep` | too many elements inside each other; the clip was pasted as text |
| `text-only` | from the hook: the editor did not take the formatted result; the text of the clip is in the message |

An answer of the hook can also be the error `not-pasted`: the editor took nothing, the message is as it
was.

## In the compose window

`src/compose/paste-hook.js` listens for `paste` and `drop` in the capture phase. It reads the clip
while the event is handled, converts it with `CS.paste.run` (`lists: "real"`) and inserts the result
with one `insertHTML`, so one undo step takes the paste back.

It takes a paste or drop over when the HTML holds a style block or Office marks, or an address on the
computer (below), or when the mode that applies is not `keep`. Everything else stays with the mail
program, and so do: a plain-text message, a caret or drop point in a quote, a forwarded message or a
signature, a drag that started in the same message, and a clip with neither HTML nor text. A drop
goes to the point of the pointer. Of several selected table cells the first gets the clip.

**Addresses on the computer.** `CS.paste.hasLocalAddress(html, window)` looks at a parsed copy of the
clip for `file:` addresses, drive paths and network paths in every attribute, in `srcset`, in CSS and
in comments. Such a clip is taken in every mode. In a quote or a signature the paste stays with the
mail program all the same.

**Text of the same window.** At `copy` and `cut` outside a quote the hook notes the text of the
selection. A paste whose plain text is the same is left to the mail program: the formatting is that of
the message already. This does not hold for a clip of Word or Excel, after `paste.next`, or for a clip
with an address on the computer. Nothing is read from the clipboard. Text copied in another message
window is converted like any other clip.

| Source | Mode without a choice | Key in `settings` |
|---|---|---|
| Word, and mail that Word or classic Outlook wrote | keep | `pasteWord` |
| Excel | keep | `pasteExcel` |
| web pages, other mail, PowerPoint, other | merge | `pasteOther` |

`merge` takes the declared font family, size and colour around the caret.

Commands (`CS.commands.run`):

- `paste.next {mode}`: the mode of the next paste or drop outside quote and signature, once. It is used up
  by that paste also when the paste stays with the mail program, except when the paste is too large to
  clean: the choice then stays for the next one. `default` takes the choice back. The panel shows the
  chosen mode as a pressed button; a second click on it takes it back.
- `paste.again {mode}`: the last paste once more in another mode. It takes the paste back and makes it
  anew, so that one undo step still removes it. The clip is kept in the memory of the compose script
  until the next edit of the message (undo and redo are edits); after that the answer is `no-clip`.
  A paste that was left to the mail program can be done again too. When the other mode has nothing to
  give, the paste and the clip stay, with the notice `empty`. When the clip is too large to clean in the
  other mode, nothing changes, with the notice `paste-large-again`.

What the engine warns about reaches the panel as a notice. The button gets a mark only when something
failed or is visibly missing, such as a picture. When a step fails, the fragment is inserted in the
engine's own reduced form (`CS.paste.fallback`), else the text of the clip.

A table above 2,000 cells is inserted at once like any other, without a question; the notice `html-size`
reports the size of the result.

### The size from which a paste is left alone

A paste is one run of the script, from the event to the end of the insertion. The mail program asks
about a script of an add-on that runs for 5 seconds (`dom.max_ext_content_script_run_time`); after
"Stop script" the compose scripts of the add-on answer nothing more in that window, and the message
goes out unchecked after 10 s (`src/background.js`). So a paste whose cleaning would take more than
about 1.5 s is left to the mail program, which pastes it as it is, with the notice `paste-large`.

The time follows the number of elements, not the number of characters, and a table cell with a look of
its own costs about twice as much as another element. So the HTML is counted before the cleaning, in
one pass over the text, what stands in comments left out (`CS.paste.countElements`):

| Left to the mail program | above |
|---|---|
| elements (start tags) | 14,000 |
| table cells | 8,000 |
| characters without what `data:` addresses carry (a last bound) | 5,000,000 |

In plain-text mode nothing is cleaned and there is no limit.

Measured in Betterbird 153 on the development machine, from the paste event to the end of the
insertion, one run for each size (elements, or for tables the cells, then seconds):

| Kind of clip | 1 | 2 | 3 | 4 |
|---|---|---|---|---|
| Word, plain paragraphs | 4,000: 0.2 | 8,000: 0.4 | 16,000: 1.0 | 32,000: 2.3 |
| Word, paragraphs with two formatted runs | 4,000: 0.2 | 8,000: 0.4 | 16,000: 0.8 | 32,000: 1.6 |
| Word table with borders (elements) | 1,500: 0.1 | 3,000: 0.2 | 6,000: 0.5 | 12,000: 1.1 |
| web paragraphs with bold text and a link | 4,000: 0.2 | 8,000: 0.4 | 16,000: 0.6 | |
| web table with a style block, short cells | 7,300 cells: 0.6 | 14,500 cells: 1.1 | 29,100 cells: 2.5 | 43,600 cells: 4.0 |
| web table with class rules | 3,600 cells: 0.4 | 7,300 cells: 1.0 | 14,500 cells: 1.7 | 29,100 cells: 3.8 |
| Excel, short cells | 2,800 cells: 0.5 | 5,700 cells: 0.9 | 9,500 cells: 1.6 | 14,300 cells: 2.3 |
| Excel, cells of the sample clip | 1,700 cells: 0.3 | 3,300 cells: 0.5 | 5,000 cells: 0.9 | |
| one long paragraph (characters) | 150,000: 0.02 | 1,000,000: 0.03 | 2,500,000: 0.06 | 5,000,000: 0.14 |

The same just under the limit, three runs each, with redo of the paste (undo took 0.6 s at most):

| Kind of clip | size | paste, s | redo, s |
|---|---|---|---|
| Word, plain paragraphs | 14,000 elements | 0.6, 0.7, 0.8 | 0.6, 0.6, 0.6 |
| Word, two formatted runs | 14,000 elements | 0.6, 0.6, 0.7 | 0.3, 0.4, 0.3 |
| Word table with borders | 14,000 elements (3,800 cells) | 1.0, 1.2, 0.9 | 0.04, 0.03, 0.04 |
| web paragraphs, plain | 14,000 elements | 0.8, 0.7, 0.7 | 2.8, 2.4, 2.7 |
| web paragraphs with bold text and a link | 14,000 elements | 0.4, 0.5, 0.5 | 0.6, 0.5, 0.5 |
| web table with a style block | 8,000 cells | 0.6, 0.8, 0.6 | under 0.01 |
| web table with class rules | 8,000 cells | 1.1, 0.9, 0.9 | under 0.01 |
| Excel, short cells | 8,000 cells | 1.4, 1.2, 1.4 | under 0.01 |
| Excel, cells of the sample clip | 8,000 cells | 1.2, 1.1, 1.1 | under 0.01 |
| one long paragraph | 5,000,000 characters | 0.12, 0.14, 0.17 | under 0.01 |

One limit on elements alone would have to be about 8,400 for the slowest kind, less than half of what
paragraphs can have; hence the two numbers. A long style block costs little (100 rows with a style
block of 100,000, 500,000 and 2,000,000 characters: 0.07, 0.19 and 0.64 s) and is not counted by
itself. `test/e2e/paste.js` has a case just under and just over for each of these kinds, and fails when
a paste just under needs 4 s of work of the program's main thread, or when two of three take 4 s (after one over 4 s
two more are made, each with a line "paste repeated" in the log), or when 2,011 cells take more than half of the limit
of the mail program.

### Pictures

`data:` addresses stay, with or without `filename=`. A picture that the clip names by a `file:`
address is taken from a file that the event offers, else from the RTF of the event, else it becomes a
placeholder with a notice. So does a `cid:` picture, whose data is in another message. A paste that the
add-on takes puts no `file:`
address into the message. A compose script cannot read one: `fetch` answers with a `TypeError`,
`XMLHttpRequest` and an image element report an error.

Width and height are those of the clip, in px. A `data:` picture without them gets the size its data
states. A picture from the web without them goes in without a size, with the notice `picture-unsized`:
nothing is loaded to measure it. The checker for stored messages reports it (`img-size`).

**A paste never waits.** The text is in the message when the event has been handled. Only a picture
file that the event offers cannot be read that fast. It goes in as a placeholder and is put in its
place when it has been read, for which it has one second:

- Message unchanged since the paste: the paste is taken back and made anew with the picture, still one
  undo step.
- Message changed since: only the placeholder is replaced, which is an undo step of its own.
- Not read in time: the placeholder stays, with a notice.

Send and Send Later wait for this through `compose.onBeforeSend`. The editor is locked by then: a picture
that comes in that time goes into the message when the window is free again, as one undo step. That send is
stopped and the window of the check says why; the next one has the picture. The mail program tells an
add-on nothing before it stores a draft or closes the window: a draft stored within that second can hold
the placeholder.

### What a constructed event can show

Measured in Betterbird 153.8.0:

- `new window.ClipboardEvent("paste", {clipboardData})` ignores the given object. The event has a
  `DataTransfer` of its own, empty at first. Data written into it (`setData`, `items.add(file)`)
  before the dispatch reaches a listener of the compose script: HTML, text, RTF and files.
- `new window.DragEvent("drop", {dataTransfer})` delivers the given object with all of it.
- A paste event dispatched by the program itself is trusted and empty.

So the tests show what the listener does with a clip that holds these types. They do not show whether
a real paste from another program offers `text/rtf` or files to the listener: that needs a paste from
the system clipboard by hand.

## Tests and stored results

`test/clips/` holds sample clips. `node tools/make-expected.mjs` writes `test/expected/`;
`test/unit/paste-expected.test.js` compares the engine with those files. After a deliberate change
of output, run the tool again and read the difference.

`test/e2e/paste.js` drives the hook in a running mail program with constructed events.

## Known limits

- Outline numbering such as `1.1.` stays typed text; see `docs/lists.md` for the other limits of
  Word lists.
- Table styles that Word writes only into conditional blocks are not read.
- Drawn shapes have no picture data in the RTF and become placeholders.
- Cropped pictures, and pictures of one size that are not all in the RTF, become placeholders.
- Web pages: rules for elements inside others (`.a td`), ids and attributes are not read.
- A colour that lets the ground through is mixed with white, also on a coloured cell.
- `keep` in a table cell or list item with a text colour of its own, in a message that sets no text colour:
  text without a colour takes the colour of that cell or item, and a black written by Word or Excel stays
  black. No value stands for the default colour everywhere (measured in Betterbird 153 and Word 16):
  `windowtext` is black in the dark editor, `initial` too, and Word does not read `initial`;
  `color-scheme: light dark` with `windowtext` turns light under a dark system also where the message is
  shown on white, or on a light fill, and cannot be read there.
- `merge` gives headings the size of the message.
- A line height "at least" has no counterpart and is dropped.
- Large tables give large messages: about 160 bytes of HTML per Excel cell in a sheet of 1,200 plain cells (with
  `merge` about 90 in a message that names no font, about 170 in one that names font, size and colour), about
  270 in a small range with fills and lines.
- The result of the `fallback` step is sanitised but may break some output rules.
- A picture of a received message (`mailbox:`, `imap:`) keeps its address, as with the mail program's own
  paste. That address is not turned into a part of the message: the recipient does not see the picture, and
  the address holds the path of the mail folder.
- Blocks from a web page pasted inside a list item stay inside that item.
