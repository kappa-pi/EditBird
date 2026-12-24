# Clipboard samples

What Word, Excel and PowerPoint put on the clipboard for documents made only for these tests. All
text, numbers and pictures in them are invented.

| File | What it is |
|---|---|
| `word.cfhtml`, `word.rtf`, `word.txt` | one Word selection in the three clipboard formats: heading, styled text, numbered and bulleted lists, a table with a merged cell, a picture |
| `excel.cfhtml`, `excel.rtf`, `excel.txt` | one Excel range in the three formats: merged title, filled header row, borders, dates and numbers |
| `received-word.html` | the `text/html` a paste event delivered for a Word selection with a picture and a drawn shape |
| `received-excel.html` | the `text/html` a paste event delivered for a small Excel range |
| `received-ppttext.html` | the `text/html` a paste event delivered for text copied from PowerPoint |

The `.cfhtml` files are in the Windows "HTML Format": a header with byte offsets, then the page.

`tools/scrub-clip.mjs` replaced the user name in the temporary file paths by `user`, and a marker
word in the three `received-` files by `SAMPLE` (`--replace`). Nothing else was changed.

The byte offsets in the `.cfhtml` headers are a few bytes off since then. That is accepted: the code
finds the fragment by its `StartFragment` and `EndFragment` comments. Keep the files byte for byte.
