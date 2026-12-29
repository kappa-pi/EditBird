# Output rules

Formatting is applied when content is inserted, not at send. The reference recipient is classic
Outlook, which shows mail with the engine of Word and understands the least. `CS.out.lintHtml`
checks the rules below; each finding carries the rule id. An **error** means a recipient may see
something else than the writer; a **warning** means a detail may be lost.

The reasons come from Microsoft's published list of supported HTML and CSS and from caniemail
data. They have not all been confirmed by eye in current mail programs.

| Rule id | Severity | Rule | Reason |
|---|---|---|---|
| `inline-only` | error | no `<style>` element or style sheet link | Gmail and replies drop `<style>` |
| `class-format` | error / warning | no class that carries formatting (Office classes, classes used by a style sheet); other classes warn; `moz-` classes are Thunderbird's own | formatting by class is lost with the style sheet |
| `pt-sizes` | error | font sizes in pt; no `<font size>` | matches Office; no rem, no percent fonts |
| `pt-spacing` | error | margin, padding and indent in pt; line height as a multiple or in pt | same |
| `pt-borders` | error | border widths in pt | same |
| `px-sizes` | error | width and height of tables, cells and pictures in px (or percent) | matches Office |
| `margin-blocks` | error on inline elements, warning on other blocks | margin only on `p`, `h1` to `h6`, `div`, `pre`, `address`, `blockquote`, `ul`, `ol`, `li`, `table` (a floated picture is exempt, see below) | Word ignores margin on `span`; client defaults differ |
| `margin-negative` | error | no negative margin | not reliable in Word |
| `margin-both` | error | a margin always gives top and bottom | client defaults differ |
| `box-on-cell` | error | padding, width, height and one-side borders only on `table`, `td`, `th` (width and height also on pictures and columns, one-side borders also on `hr`; a padding of zero is fine anywhere) | outside Word's subset for `p`, `div`, `span` |
| `boxes-as-tables` | error | a box (quote bar, note) is a one-cell table, not a border on a block | borders on `p` and `div` are unreliable in Word |
| `table-attrs` | error | `cellspacing="0"`, `cellpadding`, `border-collapse: collapse` | attributes are the safe path |
| `cell-width` | error | every cell has its width as attribute and as CSS | same |
| `cell-font` | warning | a cell with text repeats the font and the size that an element round it names | Word cells do not inherit |
| `cell-own-font` | warning | no cell with a font that is only a kind (`sans-serif`) when nothing round it names a font | Word shows the cell in another font than the text round the table |
| `cell-bgcolor` | error | `bgcolor` and `background-color` both, and equal | same |
| `img-size` | error | pictures have `width` and `height` attributes | Word ignores CSS width on `img` |
| `img-wrap` | error | a floated picture also has `align`, and a picture with `align` left or right has `hspace` or `vspace` | Word ignores `float` |
| `list-start` | error | a list that starts at another number than 1 has `start` on `ol` and `value` on its first `li` | `start` is not in Microsoft's list |
| `line-height-exact` | error | line height in pt comes with `mso-line-height-rule: exactly` | Word reads line height badly without it |
| `line-height-word` | warning | a line height that is a multiple, also in a `font` shorthand, has the same value in per cent as `mso-line-height-alt`, except on inline elements, for whole numbers and beside `mso-line-height-rule: exactly`; that property never stands with another value or without a multiple | Word 16 shows `1.15` and `1.5` as single lines, reads `mso-line-height-alt: 115%`, and shows `2` as it is. `line-height: 115%` is read too, but larger letters in the paragraph get its fixed height |
| `line-height-percent` | warning | a line height in per cent on a block holds no letters larger than those it is counted from | the block hands down a fixed height, so in Gecko, as in Thunderbird, larger letters run into the line above; a number grows with the letters. Word 16 shows both alike |
| `table-side` | warning | a table on the right by its margins stands in a `<div align="right">`, one in the centre has `align="center"` or a centred block round it | Word shows it on the left |
| `table-held` | warning | a table on the left by its margins, in a block or cell that is centred or right-aligned by `align` or `text-align`, or in a header cell (`<th>`) that says no side itself, stands in a `<div align="left">` | Word knows no automatic margins and shows it where that block puts it |
| `row-empty` | warning | a row in which cells show an empty line and none has text, a picture or another thing has a height, on the row or a cell of it | Word shows only the padding of its cells |
| `picture-border` | warning | no border round a picture, by its style or by its attribute `border`; a transparent one is not named | Word does not show it |
| `list-marker` | warning | on `ul`, `ol` and `li`, as `list-style-type` or in `list-style`, only the marks disc, circle, square, numbers, Latin letters and Roman numbers | Word shows others as dots or as 1, 2, 3 |
| `quote-style` | warning | no style sheet with `@scope` in a quote that gives an element something Word reads and the element does not say itself, or that a list item takes its mark from (`mso-list`); reported also where quotes are left out | the mail program writes it so when it quotes, and Word drops it; a list item then shows a number whatever its mark was |
| `word-ignored` | warning | `box-shadow`, `border-radius`, `background-image`, flex, grid, counters, `max-width` carry no meaning | ignored by Word; Gmail drops `box-shadow` |
| `border-max` | error | borders up to 6 pt (8 px) | Outlook's limit |
| `font-stack` | error | font stacks end in a generic family; names with spaces are quoted | the recipient may lack the font |
| `color-hex` | error | colours as `#rrggbb` (`transparent` and `inherit` are allowed) | uniform parsing |
| `html-size` | warning | HTML above 90 kB, pictures not counted | Gmail cuts long messages at about 102 kB |
| `address-local` | error | no `file:` or `blob:` address, also not in `srcset` | the recipient cannot open it, and it can show a local user name |
| `address-mail` | error | no picture with a `mailbox:` or `imap:` address | it points into the writer's own mail folders: the recipient cannot open it |
| `data-cs` | error | no `data-cs-*` attribute other than `data-cs-style`, `data-cs-table-style` and `data-cs-num` | working state must not be sent |
| `mso-only` | error | no `mso-*` property other than `mso-line-height-rule` and `mso-line-height-alt` | Office leftovers |
| `ui-markup` | error | no script, form control, frame, event handler, `contenteditable` or add-on address | user interface markup must not be sent |

## Margin on a floated picture

An `img` with `float: left` or `float: right` may have a `margin`, on any side alone:
`margin-blocks` and `margin-both` do not apply to it. Mail programs that follow `float` take the
distance to the text from this margin. Word ignores both and uses `align` with `hspace` and
`vspace`, which `img-wrap` asks for. A negative margin is an error here too.

## Quote and signature

`lintHtml` leaves out `blockquote[type=cite]`, `.moz-cite-prefix`, `.moz-forward-container` and
`.moz-signature` with everything inside them: the writer did not produce these parts with this
add-on. `skipFenced: false` (`--whole` in `tools/lint-output.mjs`) checks the whole document. The
size of the message is always taken over all of it, and a class that a quoted style sheet formats
is still an error on the writer's own text.

`CS.out.lintTree(element, { skipFenced })` runs the same rules (without `html-size`) on a tree
as it stands in a window; "Check for Outlook" uses it, see `check.md`.

## Not checked on HTML alone

- Large pictures should be resampled to the size shown. This needs the picture data.

## Stored messages

`tools/lint-output.mjs` reads the `text/html` part of a message, runs the rules above and adds
the checks below, which always cover the whole message:

| Id | Rule |
|---|---|
| `no-html` | the message has a `text/html` part |
| `cid-missing` | every `cid:` address has a part with that Content-ID |
| `data-picture` | no `data:` picture is left in the HTML |
| `part-unused` | every picture part is used by the HTML (files attached on purpose are exempt) |
