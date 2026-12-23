# Compose Studio

One add-on for the compose window of Thunderbird and Betterbird (version 153 and later), with the
formatting that people know from Outlook: fonts and sizes in pt, paragraph spacing, lists, styles,
tables, pictures, and paste from Word and Excel with the look kept. The message editor of
Thunderbird stays the place where you type. The add-on is an ordinary MailExtension with no
Experiment code.

Compose Studio is a working name.

## Status

**In development.** Nothing can be used for writing mail yet. What exists is the base: the
handling of CSS text, the sanitiser, the rules for HTML that other mail programs show correctly,
their checker, and the build.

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

The message check leaves out the quote, a forwarded message and the signature; `--whole` checks
them too. `node tools/scrub-check.mjs --word <text>` also looks for a text of your own, such as
your user name. Do that before you publish a change.

The build writes two packages from the same source: `compose-studio-<version>-github.xpi`, which
carries an update address, and `compose-studio-<version>-atn.xpi` for addons.thunderbird.net,
which does not. The update address is still a placeholder.

## Documents

- [Architecture](docs/architecture.md)
- [Output rules](docs/output-rules.md)
- [Privacy](PRIVACY.md)
- [Vendored files](VENDOR.md) and [third-party code](THIRD_PARTY.md)

## Licence

[Mozilla Public License 2.0](LICENSE).
