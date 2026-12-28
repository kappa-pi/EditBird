# The report "Check for Outlook"

`src/engine/check-report.js` (`CS.checkReport`) turns the findings of `CS.check` (see
`check.md`) into the report shown to the writer. Load order: `css-text.js`, `output-rules.js`,
`check.js`, `check-report.js`; a fix also needs the engine it names (`table-model.js` and
`table.js`, `list.js`, `picture.js`).

## Call

`CS.checkReport.build(root, opts)` returns `{ items, counts }` and changes nothing. `root` is the
element whose content will be sent, normally the body of the message. `opts.sizeOf(table)` gives the size
in pt of the text round a table as it is shown, or null; without it a fix that would need it keeps the
size a cell names. `applyFix` and `applyFixes` take the same `opts` last.

An item is `{ id, weight, severity, path, key, subs, fenced, fix }`:

- `key` is the id of the sentence in the i18n file, `subs` what goes into its `$1`, `$2`. A
  sentence can hold text of the message (the name of a font): a page sets it as text
  (`textContent`), never as HTML;
- `fenced` is true for a finding in the writer's own signature. These stand last and have no fix:
  the signature is changed in the settings of the account (`checkReportSignature`);
- `path` is a list of child-node indexes from `root`, as `CS.island.resolve` takes it;
- `weight`:

| weight | meaning | findings |
|---|---|---|
| `outlook` | looks different in classic Outlook or another mail program | all others |
| `gmail` | Gmail may cut the message | `gmail-clip` (above 102 kB), `html-size` (above 90 kB) |
| `lost` | does not arrive | `address-local`, `address-mail`, `ui-markup` |
| `note` | for information, nothing changes for the recipient | `picture-data` |

`counts` has `items`, `outlook`, `gmail`, `lost`, `note`, `signature` (how many of the items are
in the signature), `fenced` (findings inside quotes and forwarded messages, with the signatures in
them, which are not listed), `bytes` (the message without pictures)
and `gmailClip`. `CS.checkReport.ids()` lists the ids, `keyOf(id)` the key of each.

## Fixes

`fix` is null or `{ call, path, args, needs }`. `call` is a function of the engine, `path` the
element it works on, `args` what follows the element. Items that share a fix hold the same
object, so it is run once.

| findings | call | needs |
|---|---|---|
| `table-attrs`, `cell-width`, `cell-bgcolor`, `table-width` | `CS.table.normalize` | `columns`: widths in px, may be left out |
| `list-type` of a list that names no type | `CS.list.setType` | |
| other `list-type`, `list-start` | `CS.list.normalize` | |
| `img-size`, `img-wrap`, `picture-wide` | `CS.picture.attributes` | `size`: natural width and height, when the picture does not say both |
| `pt-sizes`, `pt-spacing`, `pt-borders`, `px-sizes`, `color-hex`, `font-stack`, `line-height-exact`, `line-height-word` | `CS.cssText.setProps` | |
| `table-side` | `CS.table.seat` | |
| `cell-own-font` | `CS.table.plainFont`, with the size of the text round the table | |
| `picture-border` of a border that is the same on all sides | `CS.picture.drawnBorder` | `drawn`: the picture with its border drawn in |

No fix is offered where the engine has no call for it: the size of the message, local addresses,
fonts, classes, margins, boxes, ignored effects, a picture border with sides of its own, `list-marker` and
`quote-style`. The fix of `line-height-word` leaves the line height as it is written and adds, corrects or
takes away `mso-line-height-alt`. A rewrite that cannot read a value leaves it,
and the finding stays. A table around `root` is not part of what is checked and gets no fix.

A fix is offered for a finding only when running it on a copy lowers the number of findings of that
id there (`build` runs it on a copy of the element the fix works on, in a document of its own; for a
size or column widths it would ask the caller for, stand-in numbers are taken). One fix that serves
several findings is offered for those it takes away. A finding whose fix is not offered for this reason has
`noFix: "stays"`.

`CS.checkReport.applyFix(root, fix, measured)` runs a fix on a copy of what `build` saw, made with
`cloneNode(true)` (HTML written out and parsed again can have other paths). It returns
`{ ok, reason, key }` and never throws; `key` is the sentence for a refusal:

| reason | key | when |
|---|---|---|
| `not-offered` | `checkReportFixStale` | `build` does not offer this fix for the content as it is now |
| `needs-measure` | `checkReportFixMeasure` | `measured` is missing or is not what the fix needs |
| others | `checkReportFixRefused` | the engine refused |

After a refusal the caller drops the copy. After a fix, build the report again: the other fixes are
those of the old content.

`CS.checkReport.applyFixes(root, fixes, measureOf)` runs many fixes in one pass, checking them against
one reading of the content, and answers one `{ ok, reason, key }` for each. `measureOf(needs, element)`
gives what `measured` is for `applyFix`. A fix on ground that another fix of the pass has rewritten
answers `later` and does not run: build the report again and pass what is left. For many findings this
takes far less time than one `applyFix` for each.

`measured` is checked: for `size` `{ width, height }`, two numbers from 1 to 100,000; for `columns`
a list of numbers from 0 to 100,000, one for each column, or nothing. A list that has another
length or a 0 is not used by the table engine. For `drawn` it is `{ dataUrl, width, height }`: a PNG or JPEG
in base64 of at most 25 MB, and two whole numbers from 1 to 10,000, the size it is shown at.

## Between the page and the message

The report is built and the fixes are run on the side of the compose window, which keeps the last
report. The page gets the items to show and sends back only the index of an item of that report,
never a fix, a path or a style. `applyFix` runs only what `build` offers, whatever it is given.

Whether a picture held as `data:` leaves as an attachment depends on the mail program; the sentence
of `picture-data` has to be checked there before release.
