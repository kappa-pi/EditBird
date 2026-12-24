# Pictures

`CS.picture` (`src/engine/picture.js`) is the arithmetic behind the picture window. It draws
nothing and changes no message. Sizes are in px, borders in pt. No function throws: what is no size
or no picture gives `null`.

| Function | Answer |
|---|---|
| `fit(natural, box, { enlarge })` | `{ width, height, scale }` with the ratio kept |
| `cropRect(natural, crop, rotation, flip)` | the source pixels of a crop: `{ x, y, width, height, outWidth, outHeight, rotation, flip }` |
| `outputSize(natural, crop, target, dpi)` | `{ width, height, shownWidth, shownHeight, resample }` |
| `attributes(settings, oldStyle)` | `{ attrs, style, paragraph, warnings }` for an `<img>` |
| `read(img)` | the settings an `<img>` shows, `null` for what is no element |
| `dataUrlBytes(url)` | bytes held by a `data:` address, else `null` |
| `needsCompress(bytes, sizePx)` | whether to offer compression |

## Limits

No side of a result is above 10,000 px. A larger size is made smaller with its ratio kept, and the
`scale` of `fit()` is the one used. A picture or crop with a side above 1,000,000 px is none.

## Crop, turn, mirror

The picture is shown turned clockwise by `rotation` (0, 90, 180, 270) and then mirrored
(`flip.horizontal`, `flip.vertical`). `crop` is `{ x, y, width, height }` on the picture as shown.
`cropRect()` turns it back into pixels of the source.

## Output size

`natural` and `crop` are those of the picture as shown. `target` is the size in the message;
one side is enough. `dpi` 96 keeps one pixel per shown px, 192 keeps two. The result never has
more pixels than the crop.

## The `<img>` form

`settings` is `{ widthPx, heightPx, align, wrap, border: { width, style, color }, hspace, vspace }`
with `align` one of `inline`, `left`, `center`, `right`.

| Setting | Written as |
|---|---|
| size | `width` and `height` attributes; no CSS size. A mail needs both: with one side only, `attrs` has neither, so the picture keeps the size it has, and `warnings` is `["size"]`. `outputSize()` gives both sides from one |
| `left` or `right` with `wrap` | `align`, `hspace`, `vspace` for classic Outlook, `float` and a margin for the others |
| `left`, `center`, `right` without `wrap` | `paragraph`: the `text-align` of the paragraph around the picture |
| border | `border` in pt, 0.25 to 6 pt (a thinner one is none), `solid`, `dashed`, `dotted` or `double`, colour `#rrggbb` |

`hspace` and `vspace` default to 12 and 6 px. `attrs` holds `null` for an attribute to take away.
The other properties of the old style stay (rounded corners, shadow); float, margin, size and
border are written again. The `border` attribute is taken away.

## Reading

`read()` takes what other programs write: `width="320px"` is 320, a percentage is `null`; the `border`
attribute is a solid border unless the style says something else; the distance of a floated picture
is the larger of its two margins, else `hspace` and `vspace`; `display: block` with `auto` margins
left and right is `center`.

## Compression

`needsCompress()` says yes above 2 MiB, and above 200 KiB when the file has more than 2 bytes for
each pixel of the size it is shown at.
