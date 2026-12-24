# Third-party code

## Shipped in the add-on

| Component | Author | Licence | Where |
|---|---|---|---|
| DOMPurify | Cure53 and other contributors | MPL-2.0 or Apache-2.0 (used here under MPL-2.0) | `src/vendor/purify.min.js`, see `VENDOR.md` |

Project page: https://github.com/cure53/DOMPurify

## Code taken from other add-ons

| From | Author | Licence | Where |
|---|---|---|---|
| TNEF (winmail.dat) Viewer for Thunderbird 0.5.1, https://addons.thunderbird.net/addon/tnef-winmail-dat-viewer/ | djjo5923 | MIT, notice in the file | `src/reading/rtf.js` (RTF decompression and encapsulated HTML, adapted) |

A file that reuses code of another add-on keeps a header naming the original add-on, its
version, author and address, and gets a line here.

## Development tools (not shipped)

ESLint, globals, jsdom, postal-mime, fflate and DOMPurify (as the source of the vendored file),
each under its own licence; see `package.json`. fflate writes the packages at build time.
