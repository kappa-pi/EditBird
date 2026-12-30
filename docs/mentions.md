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

Latin letters find a Greek name, and Greek letters a Latin name or an address (`giorg`, `yiorg` find
Γιώργος; `αλεξ` finds Alexis). Both sides are spelled by sound for this (η, ι, υ, ει, οι are `i`;
`ch`, `kh`, `h` and `x` are χ; `h` is also η, each of the first three `h` of a query for itself, so `dhmhtrhs`
finds Δημήτρης and `nikh` Νίκη; a later `h` is read as the third is; `x` is also ξ; `b` is μπ or β; `d` is ντ or δ;
`th` is θ, or τη as in `kaith`; `t` finds θ too, but `ch` does not; `ου` is `ou`; a name that starts with οικ is also found with
`ek` or `ec`, as in Economou; double letters count once). It is for the search
only: the link takes the name as the address book has it. A match found so stands behind every match
of the letters as typed. A query with both Greek and Latin letters is searched as typed.

Order, by how the query is found:

1. the display name starts with it;
2. a later word of the name does, or the first or last name, or each word typed starts a word;
3. the address starts with it;
4. it is inside the name;
5. it is inside the address, before its `@`. The domain finds nobody: most of an address book can
   share it, and `@example` may be plain text.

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
a guess from the text: the first word that is not a title such as `Dr`. A comma decides which part is
read. Two or more words before it are a whole name (`Sam Sample, Architect` gives `Sam`), unless a
name particle starts them (`de, da, del, della, di, van, von, der, den, la, le, bin, al, el`); then,
and with one word before the comma, the form is `Last, First` and the part after it is read, unless a
degree stands there (`Sam, PhD`). The guess is wrong for `Last First` without a comma, for the name of
an office, for a family name of two words without a particle (`Test Demo, Anna` gives `Test`) and for
a first name that is also a particle (`Al Sample, Architect`): give `opts.firstName` when it is known.
The result is a bare link: a colour, an `id` or bold inside the mention is not carried over.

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

## In the compose window

`src/compose/mention.js` is the compose script, `src/ui/mention/background.js` answers it (address
books and recipients, permission `addressBooks`), `src/ui/shared/mention.js` holds what needs no
window. The setting is `storage.local` `mention`: `{enabled, field}`; `enabled` is on by default,
`field` is `to` (default), `cc` or `none`. With `enabled` off no list opens, Backspace is the editor's
and no recipient changes; it holds at once, in open windows too.

### The list

Typing `@` and at least one letter opens it under the `@`, 80 ms after the last letter. Where it does
not fit below it stands above; where it fits on neither side the larger one shows as many rows as fit,
and they move with the chosen one. The address is always there, because two people can have the same
name: a line that is too long loses the end of the name first, then the middle of the address. Up and Down choose, Enter, Tab or a click take, Escape closes and leaves the
text; after Escape the same `@` opens no list again. It closes when the caret leaves the name or
moves inside it, when the name is scrolled out of sight and when the keyboard leaves the message. Enter pressed while the list still shows the matches of fewer letters
takes the first match of the letters typed; when nothing matches it is an ordinary Enter. A list that
a style of the message hides or draws over takes no key. No list opens in a quote, signature or forwarded message,
in a link, or behind a letter or digit (`a@b`).

The list is not in the message document. A style sheet of the add-on, adopted by the document only
while the list is open, draws it as the generated content of `html::after`; a press on it reaches the
root element and the row is found by its place. Measured in Betterbird 153:

- an element added anywhere in the document is written into what the editor saves, also outside
  `body` and also as the empty host of a closed shadow root;
- a shadow root on `body` leaves the saved message as it is, but the editor's "Select all" then
  selects the content of the shadow root, not the message, and a shadow root cannot be taken off
  again;
- an adopted style sheet is not written, adds no undo step and leaves the editor's selection alone.

A screen reader gets none of this: that a list has opened, how many names it has, the names and
addresses, which one is chosen, and that it has closed. Generated content of the root element has no
role, no name and no place in the reading order, and the caret stays in the text. The keys work, but
the choice is blind. Who works with a screen reader can switch the list off in the options. What the
screen readers in use say has not been tried.

### Taking a name

One `insertHTML` over `@letters`, so one undo step. The editor cuts the elements round the caret
apart to insert a link, so the link goes in with copies of the inline ones round it. After an
insert, a delete, undo or redo the editor would write the next letters into the link; the script
places the caret behind it. A space before the mention can become a no-break space (the editor's
doing). In a plain-text message the name goes in as text.

### Recipient

The person is added to the field of the setting unless To, Cc or Bcc has the address. The mail program
reads the entry without regard to quotation marks, so signs of a name that could start a second
recipient are replaced (`recipientEntry`), and the field is read again afterwards: when anything but
this one person came in, the address goes in without the name, or nobody does. The script
keeps what it added, per window: when the last mention of an address leaves the writer's own text
(delete, Backspace, undo) the entry is taken off again, and it is added again when the mention comes
back (redo). An entry the writer had typed, removed or changed is left to him. A draft that is opened
again starts with no record: deleting a mention there takes nobody off.

Letters typed into the To box and not yet made into a recipient are lost when a mention adds a person
to To: the mail program empties the box when the field is set, and no call of the add-on interface shows
that there are any. A complete address is made into a recipient when the box is left, so only an
unfinished one is concerned. With "Cc" chosen for mentions the text in To stays; with "none" no field is set.

### Backspace

Behind a mention, Backspace cuts the name to the first name (`shorten`), the next one removes the
mention. In a plain-text message Backspace is the editor's.
