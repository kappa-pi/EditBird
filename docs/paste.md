# Office paste

`CS.paste.run(clip, opts)` turns what Word, Excel or PowerPoint put on the clipboard into HTML
that follows `docs/output-rules.md`. It is synchronous, has no side effects and never throws.

## Interface

```js
const result = CS.paste.run(
  { html, plain, rtf, files: [{ name, type, dataUrl }] },
  { window, mode: "keep", target: { fontFamily, sizePt, color }, keepUrls, pictureSizes },
);
// { html, source, mode, warnings: [{ id, count }], pictures: [{ index, status }], cells }
```

| Field | Meaning |
|---|---|
| `window` | the window whose `DOMParser` and sanitiser are used |
| `mode` | `keep` (default), `merge` or `text` |
| `target` | used by `merge`: the font of the message |
| `keepUrls` | array or `Set` of addresses the sanitiser keeps as they are |
| `pictureSizes` | `Map` or object: picture address to `{ width, height }` in px, for pictures without a size in the clip |
| `source` | `word`, `excel`, `powerpoint`, `office` or `other` |
| `pictures[].status` | `kept`, `file`, `rtf` or `placeholder` |
| `cells` | table cells in the result |

`CS.paste.countCells(html)` counts the cells of a clip without converting it, so that the caller
can ask before a very large paste. Hidden cells are counted too.

Scripts load in this order: `vendor/purify.min.js`, `engine/css-text.js`, `engine/sanitize.js`,
`engine/output-rules.js`, then `engine/paste/` `detect.js`, `office-css.js`, `word.js`,
`excel.js`, `pictures.js`, `clean.js`, `index.js`.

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
3. **Word** (`word.js`). List numbers and bullets stay as typed text, symbol fonts are replaced by
   Unicode characters, and indents keep every marker right of the text edge. A marker without a
   known character keeps its symbol font. Items of a real list are left alone. Paragraphs have both
   margins. Table widths are reduced by the cell padding and the font is repeated on each cell.
4. **Excel** (`excel.js`). Column widths and row heights go onto the cells, hidden rows and
   columns are removed, merged cells are kept, numbers are aligned as Excel shows them. One single
   cell becomes a piece of text with the font of the cell.
5. **Hidden content** is removed: `display: none`, `visibility: hidden`, `mso-hide: all`,
   `opacity: 0` and text of size 0.
6. **Pictures** (`pictures.js`). A `data:` raster picture or a web address is kept. A temporary
   file address is replaced by an offered picture file of the same name (or the only one, when the
   clip is one picture and no table), else by an RTF picture whose size agrees with the `<img>`
   within 2 px (both the size the RTF asks for and the size after its scale), else by a grey
   placeholder of the same size with alternative text. No RTF picture is used twice, and none when
   it is cropped, resized or when several could be meant.
7. **Mode** (`clean.js`). First a paragraph or `<div>` with a border becomes a table of one cell
   with that border, padding and fill. `keep` fills a missing font from `MsoNormal` (Word) or from
   the `td` rule (Excel), but not on headings. `merge` removes family, size and colour and sets
   those of `target` on every block and cell; bold, italic, fills and borders stay, and text on a
   fill of the clip keeps the colour it has there. `text` uses `text/plain` only (Excel columns are
   tabs), drops one line end at the end, and skips steps 2 to 9.
8. **Clean** (`clean.js`). Comments, Office elements and attributes, classes, `mso-*` properties
   except `mso-line-height-rule` and empty spans are removed. Tables get `cellspacing`,
   `cellpadding`, `bgcolor` and cell widths, borders and padding are written in the shortest form,
   pictures get a width and height, empty cells and paragraphs get `<br>`.
9. **Sanitise.** `CS.sanitize.clean` runs last.

If a step fails, the result is the sanitised fragment, brought into the output form when that
still works, with the warning `fallback`. It holds no class, no picture without an address and no
local path; paths are cut down to the file name. A fragment that cannot be read, or that has no
content although the clip has plain text, gives the plain text.

The result has no lint error, with one exception: a picture from the web without a known size stays
a picture and breaks the rule `img-size`. The warning `picture-unsized` tells the caller, who can
measure it and run again with `pictureSizes`.

## Warnings

| `id` | Meaning |
|---|---|
| `empty` | the clip holds neither HTML nor text |
| `fallback` | a step failed or the HTML was cut off; formatting is incomplete |
| `hidden-removed` | hidden rows, text or elements were left out |
| `picture-replaced` | a picture was taken from the offered file or from the RTF |
| `picture-missing` | a picture could not be had |
| `picture-unsized` | a picture from the web has no known size; it stays without `width` and `height` |
| `border-removed` | a border on a list item or on text inside a line was dropped |
| `content-removed` | the sanitiser removed elements or addresses |
| `html-size` | the result is above the size limit of the output rules (some programs cut it off) |
| `too-deep` | too many elements inside each other; the clip was pasted as text |

## Tests and stored results

`test/clips/` holds sample clips. `node tools/make-expected.mjs` writes `test/expected/`;
`test/unit/paste-expected.test.js` compares the engine with those files. After a deliberate change
of output, run the tool again and read the difference.

## Known limits

- Word lists are paragraphs with typed markers, not `<ul>` or `<ol>`.
- Table styles that Word writes only into conditional blocks are not read.
- Drawn shapes have no picture data in the RTF and become placeholders.
- Cropped and resized pictures, and pictures of one size that are not all in the RTF, become
  placeholders.
- Web pages: rules for elements inside others (`.a td`), ids and attributes are not read.
- A colour that lets the ground through is mixed with white, also on a coloured cell.
- `merge` gives headings the size of the message.
- A line height "at least" has no counterpart and is dropped.
- Large tables give large messages: 300 to 350 bytes of HTML per Excel cell.
- The result of the `fallback` step is sanitised but may break some output rules.
