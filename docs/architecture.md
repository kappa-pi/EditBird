# Architecture

Compose Studio is one Manifest V3 MailExtension without Experiment code. The native editor of
Thunderbird is the only editing surface. No editor and no user interface element is ever put into
the message document; everything with fields lives in extension pages.

## Parts

| Folder | Runs in | Job |
|---|---|---|
| `src/engine/` | compose window, and Node.js for tests | pure functions: CSS text, sanitiser, output rules |
| `src/compose/` | compose window (compose scripts) | reads the selection, listens, applies results |
| `src/background.js` | event page | routes menus and shortcuts; holds no state that matters |
| `src/ui/` | extension pages | panel, dialogs, options |
| `src/vendor/` | compose window | unmodified third-party files, see `VENDOR.md` |

## The message changes only through `execCommand`

This is the central rule. Every change to the message goes through `document.execCommand`, so that
it is part of the native undo history: one command of the add-on is one Ctrl+Z. Direct DOM changes
(`appendChild`, `replaceWith`, setting `innerHTML`, setting attributes or styles on nodes of the
message) are forbidden, without exception. They leave the undo history wrong.

Larger changes are done on a clone: find the blocks concerned, clone them, change the clone with an
engine function, select the originals and insert the result with one `insertHTML`. All HTML from
outside (clipboard, templates, source view) passes the sanitiser first, because `insertHTML` is
trusted input. `setComposeDetails({body})` is never used on an open message: it replaces the
document and clears the undo history.

The door that does this does not exist yet. Nothing in the add-on touches the message today.

## Loading model

Every file in `src/engine/` and `src/compose/` is a classic script that also loads as an ES module
by side effect:

```js
(function (CS) {
  "use strict";
  CS.cssText = { /* ... */ };
})((globalThis.CS = globalThis.CS || {}));
```

There is no `import` and no `export` in those folders.

- In the compose window the files are listed in `compose_scripts` in load order.
- Extension pages under `src/ui/` load the files they need with `<script src>` before their own
  module.
- Unit tests load them with `import` and use `globalThis.CS`.

Engine functions take the `window` or `document` (or a parsed fragment) as an argument and use no
DOM global. The lint configuration gives `src/engine/` no browser globals, so this is checked.

## Namespaces

| Name | File | Needs | What it does |
|---|---|---|---|
| `CS.cssText` | `engine/css-text.js` | - | parse and write declarations and style blocks, lengths, colours |
| `CS.sanitize` | `engine/sanitize.js` | `vendor/purify.min.js`, `CS.cssText` | `clean(html, {window, keepUrls})` returns `{html, removed}` |
| `CS.out` | `engine/output-rules.js` | `CS.cssText` | font stacks and `lintHtml(html, {window, skipFenced})` |

`style` attributes are read and written as text through `CS.cssText`, never through
`element.style`, which drops `mso-line-height-rule` and similar properties. Reading drops what a
browser drops too: comments, declarations without a value (`color: ;`) and parts without a readable
name. `CS.cssText.scan` counts them in `dropped`. Everything else survives a round trip.

## Sanitiser

DOMPurify with its default lists, plus the attributes mail formatting needs (`hspace`, `vspace`,
`align`, `bgcolor`, `cellpadding` and others), without form controls, style sheets, SVG, MathML,
audio and video.

- Addresses: `http`, `https`, `mailto`, `tel` and `cid`; `data:` only for raster pictures on
  `img`; `mid` only in `cite`, where Thunderbird names the quoted message. A link to a place inside
  the message (`href="#name"`) stays; every other relative address is removed.
- `keepUrls` lists addresses that were already in the message and pass unchanged. Script, `file:` and
  `blob:` addresses never pass, and `data:` stays limited to raster pictures on `img`. The addresses
  in a `srcset` are looked at one by one.
- Hidden elements (`display: none`, `visibility: hidden` or `collapse`, the `hidden` attribute) are
  removed with everything inside them and reported as kind `hidden`. Keeping the text and dropping
  only the property would show it. Keeping the property would send text the writer never saw, and
  classic Outlook may show it. `mso-hide` alone hides nothing in Thunderbird; the property goes and
  the text stays.
- `style` attributes are filtered property by property against the list in
  `CS.sanitize.styleProperties()`. A value may use only the functions `rgb`, `rgba`, `hsl`, `hsla` and
  `calc`. An attribute from which nothing has to be removed is left exactly as written. What cannot
  be read as a declaration is reported as `(unreadable)`.
- Comments go. The result says what was removed, by kind and name.

## Text for people

Every string a user can see goes through `messenger.i18n`, with English and Greek from the first
commit: `_locales/en/messages.json` and `_locales/el/messages.json` have the same keys. In the
manifest a string is written `__MSG_name__`; in an extension page an element carries
`data-i18n="name"` and `ui/shared/i18n.js` fills it. Engine messages (such as those of the output
checker) are for developers and are not translated; a user interface that shows them maps the rule
id to a translated string.

## Tests

`npm test` runs the unit tests with `node:test` and `jsdom`. They need no mail program.
`tools/lint-output.mjs` checks a stored message, including its picture parts.

`.gitattributes` gives every checkout LF line endings, whatever `core.autocrlf` says. The hashes in
`VENDOR.md` and of the packages are taken over the bytes and would differ otherwise.
