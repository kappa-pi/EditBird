/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Replies as they stand in the compose window, with blocks as Word and Outlook write them, made
// from a fixed seed, and one edit of an own block in their text. All content is invented. Own
// words are "w1." and so on, words of the parts that are not the writer's "q1.".

import { generator } from "../source/messages.js";

const GREEK = ["Καλημέρα σας", "το σχέδιο της κάτοψης", "η δοκός του ορόφου", "Με εκτίμηση", "τομή Α-Α",
  "στάθμη +3,20", "Παρακαλώ δείτε το συνημμένο", "beam & column", "50% < 60%", "“level 2”"];
const png = (n) => `data:image/png;base64,${"iVBORw0KGgoAAAAN".repeat(8 + n)}`;
const MSO = "margin: 0cm; font-size: 11pt; font-family: Calibri, sans-serif";

function make(rng) {
  let own = 0, other = 0;
  const words = () => rng.pick(GREEK);
  const w = () => `w${(own += 1)}.`;
  const q = () => `q${(other += 1)}.`;
  const picture = () => `<img src="${png(rng.int(0, 3))}" width="${rng.int(2, 90)}" height="12" alt="εικόνα">`;
  const block = (mark) => {
    const tail = rng.chance(0.15) ? "<o:p></o:p>" : "";
    switch (rng.int(0, 7)) {
      case 0: return `<p class="MsoNormal" style="${MSO}">${words()} ${mark()}${tail}</p>`;
      case 1: return `<p class="MsoNormal" style="${MSO}"><span lang="EL" style="color: #1f497d">${words()}</span> ${mark()}</p>`;
      case 2: return `<div style="border: none; border-top: solid #e1e1e1 1.0pt; padding: 3.0pt 0cm 0cm 0cm"><p class="MsoNormal" style="${MSO}"><b>${words()}:</b> ${mark()}</p></div>`;
      case 3: return `<table class="MsoTableGrid" border="1" cellspacing="0" cellpadding="0" style="border-collapse:collapse"><tbody><tr><td width="200" valign="top" style="width:150pt;border:solid windowtext 1.0pt;padding:0cm 5.4pt 0cm 5.4pt"><p class="MsoNormal" style="${MSO}">${mark()}</p></td><td width="200" valign="top"><p class="MsoNormal" style="${MSO}">${words()}</p></td></tr></tbody></table>`;
      case 4: return `<ul type="disc"><li class="MsoListParagraph" style="margin-left: 0cm">${words()} ${mark()}</li><li class="MsoListParagraph">${mark()}</li></ul>`;
      case 5: return `<p class="MsoNormal" style="${MSO}">${picture()} ${mark()}</p>`;
      case 6: return `<div>${mark()} ${words()}<br></div>`;
      default: return `<p>${words()} <a href="https://example.com/σ?a=1&amp;b=2">${mark()}</a></p>`;
    }
  };
  const blocks = (mark, least, most) => Array.from({ length: rng.int(least, most) }, () => block(mark)).join("\n");

  return () => {
    own = other = 0;
    const out = [blocks(w, 1, 5)];
    const header = rng.chance(0.5)
      ? `<div class="moz-cite-prefix">${words()} ${q()}<br></div>`
      : "";
    const quoted = `<style type="text/css">@scope {\n  p.MsoNormal { margin: 0cm; }\n}</style>\n${blocks(q, 1, 4)}\n<p class="MsoNormal">${picture()} ${q()}<o:p></o:p></p>`;
    out.push(header, rng.chance(0.8)
      ? `<blockquote type="cite" cite="mid:1@example.com">${quoted}</blockquote>`
      : `<div class="moz-forward-container"><br>-------- ${q()} --------<br>${quoted}</div>`);
    if (rng.chance(0.3)) out.push(`<p><br></p>\n${blocks(w, 1, 2)}`);
    out.push(`<div class="moz-signature">-- <br>A. Writer ${picture()} ${q()}</div>`);
    return out.filter(Boolean).join("\n");
  };
}

export function reply(seed) {
  const rng = generator(seed);
  return { html: make(rng)(), rng };
}

// One edit, as a writer types it, in one own block of the text of the field. Null when the text
// has no place for it.
export function edit(text, rng) {
  const marks = [...text.matchAll(/w\d+\./g)];
  if (!marks.length) return null;
  const mark = rng.pick(marks);
  const at = mark.index, end = at + mark[0].length;
  const put = (from, to, piece) => text.slice(0, from) + piece + text.slice(to);
  // the start of the top-level line the mark is in, and of the next one
  let line = text.lastIndexOf("\n", at) + 1;
  while (line > 0 && /^(\s|<\/)/.test(text.slice(line, line + 2))) line = text.lastIndexOf("\n", line - 2) + 1;
  switch (rng.int(0, 5)) {
    case 0: return { kind: "words", text: put(at, end, `${rng.pick(GREEK).replace(/&/g, "&amp;").replace(/</g, "&lt;")} ${mark[0]}`) };
    case 1: return { kind: "bold", text: put(at, end, `<b style="color: #c00000">${mark[0]}</b>`) };
    case 2: return { kind: "new block", text: put(line, line, `<p style="margin-top: 0pt">Νέα γραμμή ${mark[0]}</p>\n`) };
    case 3: return { kind: "picture", text: put(end, end, ` <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="1" height="1">`) };
    case 4: {
      // a picture's size, with its stand-in left as it is
      const img = /(…\[fold \d+, [^\]]+\]" width=")(\d+)(?=")/.exec(text.slice(line));
      if (!img || line + img.index > at) return { kind: "words", text: put(end, end, " και πάλι") };
      const from = line + img.index + img[1].length;
      return { kind: "size", text: put(from, from + img[2].length, String(Number(img[2]) + 1)) };
    }
    default: {
      const gone = text.indexOf("\n", line);
      const piece = text.slice(line, gone);
      // a block that stands on one line can be deleted whole
      if (gone > 0 && /^<(p|div)\b.*<\/\1>$/.test(piece) && marks.length > 1) return { kind: "delete", text: put(line, gone + 1, "") };
      return { kind: "words", text: put(end, end, " τέλος") };
    }
  }
}
