# Picture window

The window that changes one picture of a message: crop, turn and mirror, size and weight, placing,
border, shadow and corners, alternative text, caption and link. The page is `src/ui/picture/`, its
side in the compose window `src/compose/picture-window.js`, the way to open it
`src/ui/picture/background.js`. This document is the contract between them.

## The page

`ui/picture/picture.html?tab=<composeTabId>`, a popup window that opens at 900 x 700 px and is laid
out for 480 x 360 px upwards. One per compose window.

When the window is asked for once more for the same compose window, the background sends the page
`{cs: "picture-open", tab: <composeTabId>}` (`runtime.sendMessage`) instead of opening another one; a
page answers only for its own `tab`. The page comes to the front. Without changes that are not
applied it reads the picture that was clicked now (`picture-read` without a token) and answers
`{ok: true, read: true}`; with such changes it keeps its picture, says so in one sentence and answers
`{ok: true, read: false}`. Without any answer there is no such window, and one is opened.

| File | Holds |
|---|---|
| `frame.js` | the rectangle of the crop frame: move, drag by a handle, ratios, turn, mirror |
| `state.js` | what can be changed, undo and redo, and the job for the drawing adapter |
| `number.js` | the numbers that are typed: marks and units |
| `form.js` | the answer that was read, and the changes that are sent |
| `draw.js` | the drawing adapter on a `canvas`: decode, preview, write as PNG or JPEG |
| `picture.js` | connects the controls; `start({ adapter })` |
| `main.js` | starts it with the canvas adapter |

`frame.js`, `state.js`, `number.js` and `form.js` run under Node.js, and `picture.js` runs in jsdom with another
adapter. `draw.js` needs a real `canvas`: no unit test covers it, it has to be tried in the mail
program.

Stored value: `storage.local` `pictureWindow`: `{unit: "px" | "cm"}`.

### What it does

- Crop numbers are pixels of the picture as it is shown, after turning and mirroring; the sizes and
  the maths of the written picture are `CS.picture` (`cropRect`, `outputSize`, `attributes`).
- The frame is one Tab stop. On it arrows move it, Shift+arrows resize it from its lower right corner,
  Space goes to its handles one after the other and back to the frame (Shift+Space the other way);
  Shift+arrows then resize from that handle. Ctrl takes ten px. A line above the crop fields says so.
- Enter is OK, Escape is Cancel and asks first when something is not applied; Escape on an open list
  closes the list only. Ctrl+Z and Ctrl+Y (Ctrl+Shift+Z) undo and redo, on a layout without these
  letters by the place of the key.
- Closing the window with its title bar is Cancel without the question: what was not applied is lost.
- "Reset picture" puts back crop, turn, mirror, size, resolution, format, border, shadow and corners.
  Alignment, wrapping, distances, alternative text, caption and link stay.
- Numbers are typed in the writer's language: with a decimal comma "1.200" is 1200 and "1,5" is 1.5,
  with a decimal point the other way round; a mark that fits neither is refused. A unit may follow the
  number: px, cm, mm, in for lengths (also as they are written in Greek), pt too for the border, % for
  shares; the size takes a % of the cropped original. A number outside what the field can hold is
  refused with the limits. A refused value is not kept.
- An alternative text above 2,000 and a caption above 500 characters are cut, and a line beside the
  field says so. A link above 4,000 characters is refused.
- Links: `https:`, `http:`, `mailto:`, `tel:` and `#name`. An address without a scheme gets `https://`, a
  mail address `mailto:`. Characters that do not show (control, zero width, direction) are taken out;
  a user name before the host is refused.
- What the window has to say stands in the bar with its buttons, which stays in view. In a narrow
  window the picture stays in view above the fields.
- "As it will be sent" shows the picture with the border, shadow and corners that are style, in the
  ratio of its size, and the size as numbers. Alignment and wrapping are not shown.
- The size is never larger than the source unless "enlarge" is ticked.
- "Smaller for e-mail" is the `dpi` choice of `outputSize`: keep all pixels, 192 or 96.
- The picture is written again only when its pixels have to change: crop, turn, mirror, format,
  fewer pixels for a resolution, or effects drawn into it. Writing waits until the changes pause.
- A photo (JPEG) with a drawn shadow stays a JPEG, on white. With drawn round corners it becomes a PNG,
  which has transparency; so does any other changed picture. Behind the transparent areas of a picture
  a drawn shadow puts white: the window says so, as it says that classic Outlook shows no WebP.
- Shadow and rounded corners are either a style (classic Outlook does not show them) or drawn into
  the picture. Drawn ones lie inside the width and height, together with the border, so the size in
  the message stays the size in the fields.
- A border alone is always the style `CS.picture.attributes` writes; classic Outlook does not show it, and
  "Check for Outlook" says so and can draw it into the picture. It has one width, style and
  colour: different sides become one when the writer changes the border, and stay until then.
- Without the bytes of a picture (a remote one, or one that cannot be decoded) only size, placing,
  text and link can be changed. The page loads nothing: it shows the address as text.

## Messages

From the page to the compose tab (`tabs.sendMessage`). What the page sends is text from a page: the
compose side checks every part again, as said below, and never puts a string of it into the message
as HTML.

Both messages are answered only for the window of this compose tab: the sender must be
`ui/picture/picture.html` with `?tab=` naming the tab the compose script runs in
(`compose/own-window.js`; it asks the background for its tab id with `{cs: "own-tab"}`). Every other
page of the add-on gets `{ok: false, error: "gone"}`. The table window's messages are checked the same
way.

No answer at all, or an error the page does not know, is shown as one sentence; `Cancel` still works.

### `picture-read`

`{cs: "picture-read", token?}`. Without a token: the picture that is to be edited. That is the one that
waits since the command `picture.window` ran, else the one at the last context menu or selected in the
message. What waits is dropped by the read that takes it, or by the next command. With the token of an
earlier answer: the same picture as it is now.

Answer:

```
{ok: true,
 token,                  // string; names this picture and the state it was read in
 html,                   // the <img> alone (outerHTML), as in the message
 paragraphAlign,         // "left" | "center" | "right" | "justify" | null: text-align (else align) that
                         // the paragraph itself has
 data,                   // data:image/...;base64 of its bytes, or null when they cannot be had
 natural,                // {width, height} of the source in px, or null
 shown,                  // {width, height} as laid out in the compose window, or null
 link,                   // href of the <a> around it, or ""
 caption,                // text of its caption block, or ""
 place,                  // of a picture with a caption: {align, wrap, hspace, vspace} of the block
 quoted,                 // true when it stands in a quote or signature
 canApply,               // false: the page only shows it
 insert}                 // true: the picture is new and may be applied unchanged
```

- `html` has at most 8,192 characters, not counting what stands in `"data:..."`: the page refuses a
  longer one with one sentence (`MAX_HTML` of `form.js`: the time to parse nested tags grows with the
  square of their number).
- `data` is null when `src` is itself a `data:` address: the page takes the bytes from there, so they
  travel once. Of a remote picture it holds what the editor has loaded already; nothing is requested
  for it. When that cannot be had, or the bytes are more than 25 MB, it is null.
- `natural` is the size after the turn that a photo names in its EXIF data, as the page's own decoder
  gives it.
- `shown` is given for every picture that is laid out, in CSS px without the zoom of the window. The
  page uses it when the `<img>` has no width and height, or gives one in percent.
- `caption`, `place` are `text` and `align`, `wrap`, `hspace`, `vspace` of `CS.picture.captionOf(img)`.

Errors, `{ok: false, error}`: `no-picture` (nothing was clicked, or it is no picture), `gone` (the
token's picture is no longer there), `plain-text` (the message has no HTML), `not-ready` (the compose
window is still loading).

### `picture-apply`

Only what differs from what the message has: a picture whose alternative text alone was changed keeps
its margins, its width in percent, its borders and the alignment of its paragraph.

```
{cs: "picture-apply",
 token,
 attrs,                  // {name: value | null}: attributes of the <img>; null takes one away
 style,                  // {property: value | null}: declarations of its style
 paragraph,              // "keep" | "none" | "left" | "center" | "right" | "justify"
 link,                   // null: leave as it is; "": remove the <a>; else its href
 caption,                // null: leave as it is; "": remove the block; else
                         // {text, widthPx, align, wrap, hspace, vspace}; text null: the text stays
 force?}                 // true: apply over the state named by token, after a "changed" answer
```

**The compose side checks every value** and refuses the whole message with `bad-argument` when one is
not taken; nothing is cut or corrected. A value is taken when the picture had it at one of the reads
of this window, or when it has the form the page writes, within the limits of its fields:

| Value | Taken |
|---|---|
| `src` | a base64 `data:` address of a raster picture, at most 25 MB |
| `width`, `height` | whole numbers from 1 to 10000 |
| `hspace`, `vspace` | whole numbers from 0 to 200 |
| `align`, `float` | `left`, `right` |
| `alt` | at most 2000 characters |
| `margin` | up to four distances in pt, none negative, none above 150 |
| `border` | `<n>pt <solid, dashed, dotted or double> #rrggbb`, at most 6 pt |
| `border-radius` | whole px, at most 500 |
| `box-shadow` | the one the page writes |
| `link` | what `CS.picture.normalizeLink()` gives back unchanged |
| `caption` | only the fields below; `text` at most 500 characters; `widthPx` above 0, at most 10000; distances from 0 to 200 |

A field the message does not have in the form below is refused too.

**The `<img>` stays the element it is**; the compose side changes it so:

1. Names it takes: in `attrs` `src`, `width`, `height`, `align`, `hspace`, `vspace`, `border`, `alt`,
   `srcset`, `sizes`, `moz-do-not-send`; in `style` `width`, `height`, `float`, `display`, `margin`,
   `border` and their sides and parts, the `border-radius` ones and `box-shadow`. Any other name:
   `bad-argument`.
2. **`src` is there only when the window has a new picture**, and is then a raster `data:` address
   (PNG, JPEG, GIF, BMP, WebP; anything else: `bad-argument`). Without it the element keeps its own
   `src`, whatever that is. No address that was read is ever sent, so none has to be let through. With
   it `srcset`, `sizes` and `moz-do-not-send` are null: they belong to the old picture, and a program
   that knows `srcset` would go on showing that one.
3. The values that are not null go onto an empty `<img>`, that goes through `CS.sanitize.clean`, and
   what comes back is taken: attributes are set, and in the style all names of `style` are taken out
   first and the values then added at the end in their order (shorthands stand before their sides).
   `alt` is plain text: it is set as it is, for the sanitiser drops one that holds "</script>".

A `data:` address becomes a part of the message; the old part goes when nothing else uses it. The page
remembers what it has applied and sends the difference to that. When the writer goes back to the
picture as it was read after another one was applied, `src` holds the bytes that were read, also for a
picture that was linked before.

**`paragraph`** is the `text-align` of the block that holds the picture; "none" takes away both
`text-align` and `align`. It holds for the whole paragraph, also when text stands in it. In a table
cell or directly in the body, where the picture stands in no paragraph, the picture and the inline
content beside it get one first. "keep" while the picture has a caption.

**`link`** is checked again with the rule the page uses, `CS.picture.normalizeLink()`
(`http:`, `https:`, `mailto:`, `tel:`, `#name`; no user name before a host). When the picture is all that the `<a>` holds, its `href` is changed or the
`<a>` taken away. When it holds other content, only the picture is taken out of it (the `<a>` is split
there), and gets one of its own.

**`caption`**: the block is what `CS.picture.caption()` writes (`docs/pictures.md`), a marked table of
one column and two rows, as wide as the picture and with its placing. `text` is plain text; the engine
escapes it.

- New: the picture with its `<a>` goes into the first cell. When it was all that its paragraph held,
  the block takes the place of the paragraph; else it goes directly before the paragraph, and the text
  stays. The break that ended the line of the picture goes when the caption is written, also with words behind it, so no
  empty line stands between the block and the words. A break between words before and after the picture in one paragraph
  stays. Font and size of the second cell are those of the paragraph; what it does not declare is the
  font of Normal (the style, once it was changed; else what the message names for the text there; else none).
- There is one already (`captionOf`): the block is written anew round the same picture. With `text`
  null the old second cell goes into it with its content, so its formatting stays; only the width is
  set.
- "": the table goes, and the picture with its `<a>` stands in a `<p>` in its place, which gets
  `paragraph`. What the writer typed into the second cell goes with it: it is the caption.

All of it is one undo step.

Answer: `{ok: true, steps: 1, token}`, the token naming the new state.

Errors, `{ok: false, error}`:

| `error` | When | The page |
|---|---|---|
| `changed` | the picture or what is around it is not as it was read. Also `possible` (true when it can still be applied) and `token` (the present state) | asks: apply to the new state (only when `possible`), read again, or cancel. Nothing is overwritten without that answer |
| `gone` | the picture is no longer in the message | asks: read again or cancel |
| `fence` | it stands in a quote or signature that is not to be changed | one sentence |
| `plain-text` | the message has no HTML | one sentence |
| `not-ready` | the compose window is still loading | one sentence |
| `not-applied` | the editor did not take the change | one sentence |
| `hidden-style` | the line has a hidden element of another mail, so the change could not be undone | one sentence |
| `not-restored` | a change failed and could not be undone | one sentence |
| `bad-argument` | the message is not of this form | one sentence |

`force` goes with the token of the `changed` answer and says again everything that was changed since
the picture was read. When the message changed once more in the meantime, the answer is `changed`
again: `force` holds for the state that its token names.

### A quoted picture

`picture-read` answers with `quoted: true` and `canApply: false`. The page says so, shows the picture
and offers no change. A `picture-apply` for it answers `fence`. A compose side that lets the reader's
pictures be changed answers `canApply: true`, and then applies them like any other.

## The compose side and the background

1. `compose/picture-window.js` keeps the clicked picture (`contextmenu`, the selection) and answers
   the two messages. A token stands for one state: the elements that have been the picture, its
   child-index path and a digest of its address and of the HTML of the picture and what is around it,
   so that `changed` and `gone` can be told apart and no token holds a copy of the picture. Of the addresses
   a picture has had, only one that is not in the form the window writes is kept as text. The last 40 tokens are held, each with up to 40 earlier elements of its picture.
2. The background opens the window with the tab id (the context menu entry on pictures, the panel's
   button, the command), or hands the request to the window of that compose window. A double click on a
   picture stays the mail program's own: it opens its picture dialog, and no second window beside it.
3. The window closes with its compose window, and when the message is sent: the background closes it.
4. The canvas adapter and the page are tried in the mail program by `test/e2e/picturewin.js`.

## Paste as picture

Not built: nothing inserts a new picture through this window, and `picture-read` always answers
`insert: false`. The page has the form for it (`insert: true`: OK and Apply are enabled without a
change).
