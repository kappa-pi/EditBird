# Check for Outlook

`src/engine/check.js` (`CS.check`) lists what a recipient of a message would lose. It changes
nothing. Load order: `css-text.js`, `output-rules.js`, `check.js`.

## Call

`CS.check.run(root, { skipFenced })` returns `[{ id, severity, path, text }]`.

- `root` is the element whose content will be sent, normally the body of the message.
- `skipFenced` (default true) leaves out quotes, forwarded messages and signatures. They still
  count for the size.
- `severity` is `error`, `warn` or `info`.
- `path` is a list of child-node indexes from `root` to the element (`[]` is the root itself), the
  same form as `CS.island.resolve` takes. It is good only as long as the message is not changed.
- `text` is the id of the message for the i18n file: `check_` and the id with `_` for `-`.
- Some findings have a `value`: a size in bytes, a width in px or a font name.

`CS.check.pathsFrom(root)` returns a function that gives the path of an element in the same form.
It counts the children of a parent once, so use one function for many elements of a tree that does
not change in between.

Order: the size of the message first, then by element in document order.

## Findings

The rules of `output-rules.md` are reported under their rule ids, as errors or warnings. Left out
because nothing is lost with them: `data-cs`, `mso-only`, and `class-format` for a class that no
style sheet formats. `cell-width`, `cell-font`, `cell-own-font`, `cell-bgcolor` and `table-attrs` are
reported once for a table, at its first place; `row-empty` once at the table, whatever the number of rows.
`quote-style` is reported once for a message, at the first quote whose style sheet says something that its elements
do not say, also when quotes are left out; `isWritable` says whether `CS.out.writeQuoteStyles` has something to write.
The style sheet of a signature is no quote's: `inline-only` names it.
With `quotes: false` it is not looked for.

| Id | Severity | Says | `value` |
|---|---|---|---|
| `gmail-clip` | error | the HTML is above 102 kB, where Gmail cuts a message off (`data:` addresses not counted) | bytes |
| `html-size` | warn | the HTML is above 90 kB | bytes |
| `picture-data` | info, warn from 1 MB | a picture written into the HTML as `data:` | bytes of the picture |
| `picture-wide` | warn | a picture wider than 600 px | px |
| `font-unsafe` | warn | a font without a safe stack (`CS.out.fontStack`) that is no family of the Office themes either (`Aptos Display`, `Aptos Narrow`, `Calibri Light`); each font once | name |
| `table-width` | warn | a table without a width that also has a cell without one | |
| `list-type` | warn | a list without both `type` and `list-style-type`, or the two disagree; not for a mark that `list-marker` names | |

A picture without `width` and `height` is the rule `img-size`.

## Message ids

`check_` followed by: `gmail_clip`, `html_size`, `picture_data`, `picture_wide`, `font_unsafe`,
`table_width`, `list_type`, `inline_only`, `class_format`, `pt_sizes`, `pt_spacing`,
`pt_borders`, `px_sizes`, `margin_blocks`, `margin_negative`, `margin_both`, `box_on_cell`,
`boxes_as_tables`, `table_attrs`, `cell_width`, `cell_font`, `cell_bgcolor`, `img_size`,
`img_wrap`, `list_start`, `line_height_exact`, `word_ignored`, `border_max`, `font_stack`,
`color_hex`, `address_local`, `ui_markup`, `line_height_word`, `line_height_percent`, `quote_style`, `table_side`,
`table_held`, `row_empty`,
`cell_own_font`, `picture_border`, `list_marker`.
