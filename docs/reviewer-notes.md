# Notes for reviewers

For the people who review EditBird for an add-on store, and for anybody who wants to check the package.

EditBird is an ordinary MailExtension: manifest version 3, no Experiment, Thunderbird or Betterbird 153 or
newer. Its own code is plain JavaScript, neither bundled nor minified, and stands in the package as it stands in `src/`
of <https://github.com/kappa-pi/EditBird>.

## The one minified file

`vendor/purify.min.js` is DOMPurify 3.5.2, the unmodified release file.

- Source: <https://registry.npmjs.org/dompurify/-/dompurify-3.5.2.tgz>, in it `package/dist/purify.min.js`.
- SHA-256: `4393b00a2550753ce7ea2b54034f88d9a0759242af9d28c4315823ee52aaf4f9`.
- To check it: unpack that archive and compare the SHA-256 of the two files. In a copy of the repository
  `npm run check:vendor` compares the file with the hash in [`VENDOR.md`](../VENDOR.md).
- Licence: MPL-2.0 or Apache-2.0, used here under MPL-2.0.

## Building the package

`npm ci`, then `npm run build`, with Node.js 24.15 or later. It writes `dist/editbird-<version>-atn.xpi`: the files of
`src/`, `LICENSE` and `THIRD_PARTY.md`. The same source gives the same bytes on every build. The other package,
`editbird-<version>-github.xpi`, differs only in the update address in its manifest.

## No remote code

- Every script is in the package. There is no `eval`, no `new Function` and no script address on the web.
- Own code calls `fetch` in three places. `ui/shared/i18n.js` reads the add-on's own `_locales/<language>/messages.json`.
  `compose/picture-window.js` and `compose/library-window.js` read the bytes of a picture that is already in the message;
  pictures with an `http:` or `https:` address are left out before the call.
- There is no `XMLHttpRequest`, `WebSocket`, `EventSource` or `sendBeacon`.

## No data collected

The add-on sends nothing to its authors or to anyone else. What it stores and reads on the computer is
listed in [`PRIVACY.md`](../PRIVACY.md). It does not ask for `clipboardRead` and does not use `navigator.clipboard`: it handles
the `paste` event of the compose window and sees what that event carries.

## Why the message is changed with `document.execCommand`

The compose window is an editor with an undo history of its own. A change made with `document.execCommand`, most often
`insertHTML`, becomes a part of that history, so one command of the add-on is taken back with one Ctrl+Z. Direct
changes of the document leave the history wrong, and `compose.setComposeDetails` with a new body replaces the document
and clears the history. So the add-on never uses `setComposeDetails` for the body, only for the recipients and for
the mark that says whether the message was changed. Most changes go through `compose/replace.js`; it works on a copy
and inserts the result.

## Where foreign HTML is cleaned

`engine/sanitize.js` cleans foreign HTML with DOMPurify and a list of allowed style properties before it is inserted
or shown. It takes out scripts, event handlers, form controls, style sheets, SVG and hidden elements.

| HTML from | Cleaned in |
|---|---|
| paste and drop | `engine/paste/index.js` |
| winmail.dat | `reading/restore.js` |
| the HTML source window | `engine/source.js` |
| Quick Parts, also imported ones | `engine/blocks.js` |
| the table window and saved tables | `compose/table-window.js`, `ui/table/display.js` |

No own code assigns to `innerHTML` or `outerHTML`; both are only read.

## Permissions

| Permission | Why it is asked | Used in |
|---|---|---|
| `compose` | read the message being written, set its recipients and attachments, and hold a message back at sending when the check finds pictures that will not arrive | `background.js`, `ui/library/`, `ui/mention/background.js`, `ui/opening/background.js`, `ui/panel/panel.js`, `ui/reading/quote.js`, `ui/reply-header/background.js`, `ui/source/` |
| `menus` | the entries under "EditBird" in the right-click menu of the compose window | `background.js` |
| `storage` | keep options, styles, saved tables, picture borders, Quick Parts and window positions | `ui/options/`, `compose/styles.js`, `ui/table/modelpanel.js`, `ui/panel/panel.js`, `ui/library/library.js` and others |
| `scripting` | put the packaged compose scripts into compose windows that were open at installation or an update, add a style sheet that keeps text readable in a dark editor (it is not part of the message), and add the winmail.dat view to displayed messages | `background.js`, `ui/reading/background.js` |
| `messagesRead` | find and read a winmail.dat in the displayed message, and read the answered message for the reply header and the quote | `ui/reading/background.js`, `ui/reading/quote.js`, `ui/reply-header/background.js` |
| `downloads` | save a file out of a winmail.dat when the user presses Save, Save all or Open | `ui/reading/background.js` |
| `downloads.open` | open such a file after it is saved, on a click of the user | `ui/reading/open.js` |
| `addressBooks` | list names after "@" and fill the recipient fields of Quick Parts; the address books are only read | `ui/mention/background.js`, `ui/library/background.js` |
| `unlimitedStorage` | Quick Parts can hold pictures, up to 25 MB in all | `ui/library/library.js` |

A stored message is never changed: the add-on asks for no permission to modify, move or delete messages.

## Trying it

1. Install the package and open a new message in HTML format.
2. Press **Format** on the formatting toolbar, or Alt+Shift+A.
3. The [guide](guide/en.md) has one section for each feature, and says what the add-on does not do and what was not tested.

`npm test` runs the unit tests; they need no mail program.
