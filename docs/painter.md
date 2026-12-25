# Format painter

`src/engine/painter.js`, namespace `CS.painter`. It takes the format at one point, puts it on a
selection and keeps track of the button. It works on a detached copy of the message, has no timers
and no window of its own, and needs `CS.cssText`, `CS.out`, `CS.island`, `CS.char` and `CS.para`; for a
style set also `CS.style`. No function throws, whatever it is given.

| Function | What it does |
|---|---|
| `pick(node, offset, root, base, source, rules)` | the format at a point, as plain data |
| `UNDECLARED` | the `base` for `pick` that says "nobody declares it" |
| `declaredAt(element, root, rules)`, `mustGo(element, format)` | the character part declared for the text directly in an element; whether an element declares something that a format takes away |
| `validate(format)` | checks a format that comes from storage or another window |
| `apply(root, range, format, opts)` | puts the format on a range |
| `machine.initial()`, `machine.next(state, event)` | the states of the button |

## The format

```js
{
  char: { font, sizePt, bold, italic, underline, strike, script, color, highlight },
  para: { align, lineSpacing, spaceBeforePt, spaceAfterPt, indentLeftPt, indentRightPt, firstLinePt, styleId },
  charStyleId
}
```

`null` means "leave it as it is". `font` is one family name. `script` is `sub`, `sup` or `none`.
`color` is `#rrggbb`, `highlight` is `#rrggbb` or `none`. `align` is `left`, `center`, `right` or
`justify`. `lineSpacing` is a multiple (0.5 to 10) or `{exactPt}`. Lengths are in points.

`"default"` stands for "nobody declares it" in `font`, `sizePt`, `color`, `align`, the spaces and the
indents: painting it takes the declaration away and writes no value. The value that shows then is that of
the reader's program, which the painter does not know.

`validate(format)` returns `{ok, format, errors}`. A good format comes back as a clean copy with
every field. A wrong value or an unknown field makes `ok` false, `format` null and `errors` the
names of what is wrong.

## What the caller hands over

| Argument | Content | Without it |
|---|---|---|
| `base` of `pick` | `UNDECLARED`, or `{font, sizePt, bold, italic, underline, strike, script, color, highlight}` | undeclared fields are `null` |
| `rules` of `pick` | `rules(element)`: what the style sheets of the message declare for it, as a style text; it counts below the `style` attribute | style sheets are not read |
| `opts.base` of `apply` | the same fields: what is declared round `root` | undeclared text counts as not bold, not italic, without lines, not raised and without highlight; its font, size and colour as not known |
| `source` of `pick` | the range the user picked from, `{startNode, startOffset, endNode, endOffset}` | the paragraph part is read |
| `opts.set` | the style set | styles are not applied, warning `style-set` |
| `opts.margins(block)` | `{topPt, bottomPt}`: the space the program shows round a paragraph that declares none | `0pt`, warning `margins` |
| `opts.paragraph` | `true` or `false`: with or without the paragraph part | the range decides |

Never a computed value of the window: its colours and font are the writer's own (light text on a dark
ground, for example) and are wrong for the reader. With `UNDECLARED` the size of a heading and the colour
of a link, which the mail program sets, stay `null`, as does a declared value that cannot be read.

## Reading

`pick` reads what the message declares: inline styles (with the `font` and `background`
shorthands), the tags `b`, `strong`, `i`, `em`, `u`, `ins`, `s`, `strike`, `del`, `sub`, `sup`,
`mark`, `font`, `small`, `big`, and the look that headings and `th` cells have (bold, centred
`th`). It reads style sheets only through `rules` and never a computed style.

- A point between two nodes means the text after it, or the last text when nothing follows.
- The paragraph part is read when the source was a caret, held a whole paragraph or the end of one, or
  went over more than one. Otherwise its fields are `null`. A paragraph that declares nothing gives
  only `null` fields too, and these leave the target as it is.
- Size: pt as written; px, other units and keywords converted; `%` and `em` against the parent. Where
  no parent declares a size, and on a heading without one, the size is `null`.
- Underline and strikethrough count from any element round the text. A link or a `<u>` has an
  underline unless it declares `text-decoration: none`.
- Text inside `sub` or `sup` stays lowered or raised, also in a span with `vertical-align: baseline`.
- A link has a colour only when one is declared on the link or inside it.
- Highlight is the background of an inline element. The fill of a paragraph or cell is not one.
- Paragraph values come from the paragraph and what holds it. A list item gives no indent: the
  indent belongs to the list (see [styles](styles.md)). A `<p>` inside a list item counts as the item.
- The `align` attribute counts on `p`, `div`, `h1` to `h6`, `td` and `th`. On a table it places the
  table, so it is not read.
- `line-height: normal`, and a line height that stands only in a `font` shorthand, are `null`.
- `styleId` is the mark of the paragraph, `charStyleId` the mark of a span that is not part of a
  paragraph style.

## Applying

`range` is `{startNode, startOffset, endNode, endOffset}` inside `root`. The result is
`{changed, withParagraph, warnings}`. The character part and the paragraph part are done on the same
copy, so the caller writes one result with one `insertHTML`, and one undo takes all of it back.
Text nodes are split and merged: the nodes of the range are not to be used afterwards.

### Character part

Each field that is not `null` replaces that format on the text of the range. A text that shows the
value already is not touched, so applying a format twice changes nothing the second time. "Off"
(`bold: false`, `underline: false`, `highlight: "none"`, `script: "none"`) is taken off by removing the
declaration or the element that sets it; an element that reaches beyond the range is split. Only where
a paragraph, a list or a cell round the text sets it, the text gets a declaration that says off. So
plain text painted over bold red text gives plain text, and an "off" on text that has nothing writes
nothing. Links stay links and the colour goes inside them; pictures and line breaks stay.

The line of a link stays when the format has none: warning `kept`.

The character style, when the format has one, is applied with `CS.style.apply`, so the look comes with
the mark; the fields of the format come on top. A format without one leaves the marks that are there,
except a mark from which the painter took the whole look.

### Paragraph part

It is applied to every block the range touches when `opts.paragraph` is true, and not when it is
false. Without the option it is applied when the target is a click without selection, holds a whole
paragraph or the end of one, or goes over more than one. This is meant to be the rule of Word; it was
written from memory and not measured against Word. Only fields that differ from what the paragraph
shows are written.

- A line of loose text ended by `<br>` becomes a `<p>` without margins; the `<p>` stands in the place
  of the `<br>`. Not when the format has nothing to write on a paragraph; the text of a cell neither.
- A list item, and a `<p>` in one, keeps its list indent: side margins and `text-indent` are not written.
- Top and bottom margins are always written together. One that the paragraph does not declare comes from
  `opts.margins`.
- A first line that would hang out further than the paragraph is indented is not written: warning
  `first-line`.
- A `<div>` with several lines divided by `<br>` is one paragraph.
- In a table cell only the alignment is written, on the paragraphs of the cell; loose text in a cell
  becomes a paragraph for that. The table and the cell get nothing.
- `styleId` is applied with `CS.style.apply` and the set in `opts.set`, tag and look with the mark; the
  other fields of the format come on top. A paragraph that has the mark already is not styled again. In
  a table cell it is not applied. A style that makes a paragraph of a `<pre>` writes its spaces and
  line ends as no-break spaces and `<br>`.

### A caret

A range without a selection gives the character part to the word round the caret and the paragraph part
to its paragraph. In an empty paragraph there is only the paragraph part. A word is a run of letters,
combining marks and digits of any script; a full stop, a hyphen or an apostrophe between two of them
joins them.

- `Α.Π.Θ.`, `e-mail`, `d’accord`, `3rd-floor` and `12.50` are one word each. A full stop or an apostrophe
  at the end does not belong to the word.
- A comma, a space, the Greek question mark, the raised dot and other punctuation end a word.
- Formatting inside a word does not divide it; a line break, a picture and a block do.

With neither a word nor a paragraph part to write, nothing is done and the warning is `no-word`.

### Fenced parts

Quotes (`blockquote[type=cite]`), forwarded messages, signatures (the list of `CS.island.FENCE`) and
elements with `data-cs-fence` are not written. A range that crosses one skips it, with the warning
`fence`. What a fenced part inherits from elements round it can still change.

The content of `style`, `script`, `textarea`, `select`, `option`, `title`, `template`, `iframe`,
`noscript`, `noembed`, `noframes`, `xmp`, `svg`, `math`, `object`, `audio`, `video` and `canvas` is no
text of the message: it is neither read nor written.

### Warnings

| Warning | Meaning |
|---|---|
| `format` | the format did not pass `validate`; nothing was done |
| `range` | the range is not inside `root`, or is reversed; nothing was done |
| `fence` | a fenced part was skipped |
| `no-word` | a caret with no word round it, and no paragraph part |
| `kept` | a format could not be taken off, for example the line of a link |
| `margins` | a margin had to be written and `opts.margins` gave none: `0pt` was taken |
| `first-line` | a first line would hang out too far; it was not written |
| `style-set` | a style of the format was not applied: no set, or it is not in the set |

### Time

The time grows with the length of the message, not with its square. In Node with jsdom, bold on 400
paragraphs with ten formatted pieces each takes well under a second. It has not been measured in the
mail program.

## The button

`machine.next(state, event)` returns `{state, effects}` and changes nothing that is handed in. The
state is `{mode, format}`, with the modes `idle`, `once` and `locked`; `machine.initial()` is the
idle state. A state without a good format counts as idle. `click` and `dblclick` carry the format picked
at that moment (`{type, format}`).

| Event | idle | once | locked |
|---|---|---|---|
| `click` | once, `cursor-on` | idle, `cursor-off` | idle, `cursor-off` |
| `dblclick` | locked, `cursor-on` | locked, `cursor-on` | locked |
| `selected` | - | idle, `apply`, `cursor-off` | locked, `apply` |
| `esc`, `compose-closed` | - | idle, `cursor-off` | idle, `cursor-off` |
| `typed`, `popup-closed` | - | idle, `cursor-off` | locked |
| `source-gone` | - | idle, `cursor-off`, `notice` | idle, `cursor-off`, `notice` |

`selected` means that a selection or a click in the message has ended. Effects are data:
`{type: "apply", format}`, `{type: "cursor-on", mode}`, `{type: "cursor-off"}` and
`{type: "notice", code}` with the codes `source-gone` and `no-format` (a click that brought no good
format; the button stays idle). A browser sends two clicks before a double click; the machine ends
`locked` after that sequence too, with the format of the double click.

## In the compose window

`compose/painter.js` registers `painter.pick` ("Copy formatting"), `painter.apply` ("Paste
formatting"), `painter.click` and `painter.dblclick` (the panel's button) and `painter.stop`.

- `pick` takes what the message declares at the start of the selection: styles, format elements and
  attributes, and the message's own `<style>` (not rules inside `@media`). The rest is `"default"`, so a plain
  paragraph painted onto a centred, indented or coloured one makes it plain. The message is the same in a
  dark and in a light window.
- A part of a paragraph whose own style declares what has to go: the declaration moves to the rest of the text.
- `apply` writes through the door: one undo step. A selection inside a quote or signature is refused;
  picking from there is allowed.
- While the painter is on, a selection made with the mouse (or a click on a word) gets the formatting.
  Escape in the message or the panel ends it. The panel's button shows pressed; nothing else marks it.
- On once, it also ends with typing and when the popup closes, unless the mouse is down in the message at
  that moment (the click that closes the popup is then the selection). A selection that takes nothing (a
  quote, no word at the click) does not use it up.
- The formatting taken goes to the background page, which hands it to the other compose windows.
- For a message above 300,000 characters of HTML the panel says that it is working before painting starts.
