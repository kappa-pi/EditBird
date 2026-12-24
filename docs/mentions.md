# Mentions

`src/engine/mention.js` (`CS.mention`) holds the pure parts of `@name`: typing it lists contacts,
choosing one writes a mail link with the name, and the person becomes a recipient. The list, the
address book and the recipient fields belong to the code that uses it. Load order: `css-text.js`,
`output-rules.js`, `mention.js`.

A contact is `{name, firstName, lastName, email}`; `name` is the display name.

## `match(text, caretOffset)` -> `{query, start}` or `null`

A mention starts with an `@` at the start of the text or after white space, an opening bracket or an
opening quotation mark. After a comma, colon, semicolon or long dash it does too, unless these belong to
a link (`https://...`, `www. ...`, `mailto:`). Before `"`, `'` and `-` the sign in front of them decides.
After a letter, a digit, `.`, `/` or `@` there is none.
The query is what stands between it and the caret: nothing yet, or up to three words of any alphabet
(letters, digits, `. _ ' -`) with one space between, 60 characters at most. Text alone does not show
links, quotes and signatures: the caller leaves those out.

## `rank(contacts, query, opts)`

Returns the matching contacts themselves, each address once. A contact without an address is left
out. Case, accents, apostrophes and the Greek final sigma do not matter; `l`, `o`, `d`, `ss` and `ae`
find `ł`, `ø`, `đ`, `ß` and `æ`. `mueller` does not find `Müller`: `muller` does.

Order, by how the query is found:

1. the display name starts with it;
2. a later word of the name does, or the first or last name, or each word typed starts a word;
3. the address starts with it;
4. it is inside the name;
5. it is inside the address.

Within a group the recently used ones stand first (`opts.recent`, addresses, the last used first),
then by name, in the reader's alphabet. `opts.limit` is 8 unless given. A query of more than 60
characters or of signs only finds nothing. Contacts and `recent` that are not lists count as empty.
Of each name and address the first 1,000 characters are searched.

## `html(contact, opts)` and `shorten(link, opts)`

`html` returns `<a href="mailto:address">@Name</a>`, or `null` when the address is not a plain mail
address. Name and address are escaped; characters that would add fields to a `mailto:` link are
encoded. `opts.form: "first"` writes the first name only. A display name of spaces only counts as
none: then first and last name are written, then the address. Control characters and those that turn
the writing direction are taken out.

`shorten` takes the link element of a mention and returns the HTML of the same link with the first
name, or `null` when there is nothing to cut: the step Backspace takes behind a mention, as in
Outlook. `opts.firstName`, the first name of the contact, is what stays when it is given, also with a
name written `Last First`; the result is never longer than the text was. Without it the first name is
a guess from the text: the first word that is not a title such as `Dr`, or the part after the comma in
`Last, First`, but not in `Sam Sample, PhD`. The guess is wrong for `Last First` without a comma, for
the name of an office, and for a word after the comma that is not in the short list (`Sam Sample,
Architect`): give `opts.firstName` when it is known. The result is a bare link: a colour, an `id` or
bold inside the mention is not carried over.

## `mentionsIn(root)` and `recipientsAfterDelete(before, after)`

`mentionsIn` lists the addresses of the mention links under `root`, without those in quotes,
forwarded messages and signatures. A mention is a `mailto:` link whose text begins with `@`.

`recipientsAfterDelete` says which recipients to take out again:

- `before`: `{mentions, added}`, the mentions before the change and the recipients mentions have put
  in, each `{field, entry}` with `field` `to`, `cc` or `bcc` and `entry` the string as
  `getComposeDetails()` returned it after it was added;
- `after`: `{mentions, to, cc, bcc}`.

It returns those of `added` whose last mention is gone and whose entry is still in its field,
unchanged. A recipient the writer typed, or changed, stays. Recipients given as address book
references instead of strings are never returned. When `mentions` or `added` is not a list, nothing is
returned: broken data takes nobody out.
