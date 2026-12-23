# Vendored files

Third-party files that ship inside the add-on. They are unmodified release files.
`node tools/check-vendor.mjs` compares every file in `src/vendor/` with the hash in this table.

| File | Name | Version | Source | Licence | SHA-256 |
|---|---|---|---|---|---|
| `purify.min.js` | DOMPurify | 3.5.2 | https://registry.npmjs.org/dompurify/-/dompurify-3.5.2.tgz (`package/dist/purify.min.js`) | MPL-2.0 or Apache-2.0 | `4393b00a2550753ce7ea2b54034f88d9a0759242af9d28c4315823ee52aaf4f9` |

## Updating a file

1. Update the development dependency: `npm install --save-dev dompurify@latest`.
2. Copy `node_modules/dompurify/dist/purify.min.js` to `src/vendor/purify.min.js`.
3. Change the version and the hash in the table, then run the tests and the check above.
