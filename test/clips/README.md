# Clipboard samples

What Word, Excel and PowerPoint put on the clipboard for documents made only for these tests. All
text, numbers and pictures in them are invented.

| File | What it is |
|---|---|
| `word.cfhtml`, `word.rtf`, `word.txt` | one Word selection in the three clipboard formats: heading, styled text, numbered and bulleted lists, a table with a merged cell, a picture |
| `excel.cfhtml`, `excel.rtf`, `excel.txt` | one Excel range in the three formats: merged title, filled header row, borders, dates and numbers |
| `real-word-document.cfhtml`, `.rtf`, `.txt` | a whole Word document: headings, styled text in two alphabets, lists of one and three levels, indents, a table, a link, a picture |
| `real-word-table.cfhtml`, `.txt` | the table of that document copied alone: thick lines around, thin lines inside, a merged cell |
| `real-word-list.cfhtml`, `.txt` | its list of three levels copied alone |
| `real-word-text.cfhtml`, `.txt` | three of its paragraphs |
| `real-excel-range.cfhtml`, `.rtf`, `.txt` | an Excel range of 12 rows and 8 columns: merged title, fills, thick and thin lines, numbers, dates, text in two alphabets. Its fragment begins inside the table |
| `real-outlook-tables.html` | the HTML part of a mail that classic Outlook wrote and sent, as it arrived: a table with fills, lines and merged cells, one at the right, one in the centre |
| `real-outlook-lists.html` | the same for lists: numbers, bullets, three levels, and a bullet below a number that has no item of its own |
| `made-word-tables.html` | built by hand after the form Word writes, not captured from Word: a table without lines, and a grid in which one cell names no line |
| `received-word.html` | the `text/html` a paste event delivered for a Word selection with a picture and a drawn shape |
| `received-excel.html` | the `text/html` a paste event delivered for a small Excel range |
| `received-ppttext.html` | the `text/html` a paste event delivered for text copied from PowerPoint |

The `.cfhtml` files are in the Windows "HTML Format": a header with byte offsets, then the page.

`tools/scrub-clip.mjs` replaced the user name in the temporary file paths by `user`, and a marker
word in the three `received-` files by `SAMPLE` (`--replace`). Nothing else was changed.

In the `real-` files the address of the document (`SourceURL`) is invented; the paths of the temporary
files keep the form Office writes, with the user name replaced by `user`. The offsets in their headers
are counted anew and right. A paste event carries the page without that header, and for an Excel range a
picture of it besides: the tests add one of their own.

The RTF of `real-word-table`, `real-word-list` and `real-word-text` is left out: the add-on takes only pictures
from it, these three have none, and the result is the same with and without it.

The byte offsets in the headers of `word.cfhtml` and `excel.cfhtml` are a few bytes off since then. That is accepted: the
code finds the fragment by its `StartFragment` and `EndFragment` comments. Keep the files byte for byte.
