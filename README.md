# EditBird

One add-on for the compose window of Thunderbird and Betterbird, with the formatting that people know
from Outlook: fonts and sizes in pt, paragraph spacing, lists and contract numbering, styles, tables,
pictures, a format painter, paste from Word and Excel with the look kept, Quick Parts, @mentions, the
Outlook reply header, reading of winmail.dat, an HTML source window and a check of the message before
it is sent. The message editor of the mail program stays the place where you type. The add-on is an
ordinary MailExtension with no Experiment code.

The interface is in English and Greek.

- [Guide in English](docs/guide/en.md)
- [Οδηγός στα ελληνικά](docs/guide/el.md)

## Versions

Thunderbird or Betterbird 153 or newer. It is tested in Betterbird 153 and Thunderbird 161. The guides name
what else has not been tried and what the add-on does not do.

## Install

1. Download `editbird-<version>-github.xpi` from the
   [Releases page](https://github.com/kappa-pi/EditBird/releases) of this repository.
2. In the mail program open the Add-ons Manager, press the gear button and choose
   "Install Add-on From File".
3. Choose the file. The **Format** button appears on the formatting toolbar of the compose window.

The version in this repository is 1.0.0. The package from GitHub looks for new versions once a day
in [`updates.json`](updates.json) of <https://github.com/kappa-pi/EditBird> and updates itself.

## Permissions

| Permission | Why it is asked | Used in |
|---|---|---|
| `compose` | read and change the message being written, its recipients and attachments | `src/background.js`, `src/ui/library/background.js`, `src/ui/library/link.js`, `src/ui/mention/background.js`, `src/ui/opening/background.js`, `src/ui/panel/panel.js`, `src/ui/reading/quote.js`, `src/ui/reply-header/background.js`, `src/ui/source/background.js`, `src/ui/source/source.js` |
| `menus` | the entries of the right-click menu | `src/background.js` |
| `scripting` | add the compose script, also to windows that are already open, the style sheet that shows text on pale fills in black in a dark theme, and the winmail.dat view to displayed messages | `src/background.js`, `src/ui/reading/background.js` |
| `messagesRead` | read the message being displayed or answered: winmail.dat and the reply header | `src/ui/reading/background.js`, `src/ui/reading/quote.js`, `src/ui/reply-header/background.js` |
| `downloads` | save a file out of a winmail.dat | `src/ui/reading/background.js` |
| `downloads.open` | open such a file after it is saved | `src/ui/reading/open.js` |
| `addressBooks` | list names after @, and fill recipient fields of Quick Parts | `src/ui/mention/background.js`, `src/ui/library/background.js` |
| `storage` | keep settings, styles, saved tables and Quick Parts | settings: `src/ui/options/options.js`; styles: `src/compose/styles.js`; saved tables: `src/ui/table/modelpanel.js`; Quick Parts: `src/ui/library/library.js`; other files read them or keep the place of a window |
| `unlimitedStorage` | Quick Parts with pictures can take up to 25 MB | `src/ui/library/library.js` |

Nothing is sent anywhere: see [Privacy](PRIVACY.md).

## Build and test

Needs Node.js 24.15 or later.

```
npm ci
npm test                 # unit tests, no mail program needed
npm run lint
npm run build            # two packages in dist/
npm run check:vendor     # vendored files against VENDOR.md
npm run check:scrub      # no local paths or mail addresses in the repository
node tools/lint-output.mjs message.eml    # check a stored message against the output rules
```

The message check leaves out the quote, a forwarded message and the signature; `--whole` checks them
too. `node tools/scrub-check.mjs --word <text>` also looks for a text of your own, such as your user
name. Do that before you publish a change.

The suites in `test/e2e/` run inside a real mail program with a throw-away profile;
[test/e2e/README.md](test/e2e/README.md) says how.

## The two packages

`npm run build` writes two packages from the same source. They differ in one line of the manifest.

- `editbird-<version>-github.xpi` carries an update address, for the releases of this repository.
- `editbird-<version>-atn.xpi` has no update address, for addons.thunderbird.net.

Both hold the licence (`LICENSE`) and the list of third-party code (`THIRD_PARTY.md`).

The same source gives the same bytes on every build.

## Releasing

A release adds one entry to the `updates` list of [`updates.json`](updates.json) in the main branch.

1. Set the version in `package.json`, `package-lock.json` and `src/manifest.json`, then run
   `npm run build`. It prints the sha256 of each package. Every package that is given out has a version
   number of its own: the same number is never updated. Add the version to `CHANGELOG.md`.
2. Publish a release tagged `v<version>` with `dist/editbird-<version>-github.xpi`. Publish it before
   step 3, not as a draft.
3. Add the entry and push it. `strict_min_version` is the one of `src/manifest.json`. A version
   that asks for a new permission is installed only after the user agrees.

```json
{
  "version": "<version>",
  "update_link": "https://github.com/kappa-pi/EditBird/releases/download/v<version>/editbird-<version>-github.xpi",
  "update_hash": "sha256:<sha256 of that package>",
  "applications": { "gecko": { "strict_min_version": "<strict_min_version of src/manifest.json>" } }
}
```

## Documents

- [Keys](docs/keys.md)
- [Architecture](docs/architecture.md) and [output rules](docs/output-rules.md)
- [Privacy](PRIVACY.md)
- [Notes for reviewers of the add-on](docs/reviewer-notes.md)
- [Vendored files](VENDOR.md) and [third-party code](THIRD_PARTY.md)
- [Changelog](CHANGELOG.md)

## Licence

EditBird is under the [Mozilla Public License 2.0](LICENSE). Files of others that it ships:

- DOMPurify, `src/vendor/purify.min.js`: MPL-2.0 or Apache-2.0, used here under MPL-2.0 ([VENDOR.md](VENDOR.md)).
- RTF reading in `src/reading/rtf.js`, adapted from TNEF (winmail.dat) Viewer for Thunderbird: MIT, with
  the notice in the file ([THIRD_PARTY.md](THIRD_PARTY.md)).
