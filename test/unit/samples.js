/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// HTML written to the output rules. Both the sanitiser and the linter must
// leave these alone. Written the way a browser serialises them.

const FONT = "font-family: Aptos, Calibri, Arial, Helvetica, sans-serif; font-size: 11pt";
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";

export const RULE_SAMPLES = {
  "inline paragraph": `<p style="${FONT}; color: #1f3864; margin-top: 0pt; `
    + `margin-bottom: 6pt">Hello <b>there</b>&nbsp;<br></p>`,
  "exact line spacing": `<p style="margin-top: 0pt; margin-bottom: 0pt; line-height: 12pt; `
    + `mso-line-height-rule: exactly">Line</p>`,
  "indent and font stack": `<p style="margin: 0pt 0pt 0pt 36pt; text-indent: -18pt; `
    + `font-family: 'Times New Roman', Times, serif; font-size: 12pt">Item</p>`,
  "characters": `<p><span style="font-size: 14pt; background-color: #ffff00">marked</span> `
    + `<span style="text-decoration: underline line-through">both</span><sup>2</sup></p>`,
  "data table": `<table width="400" cellspacing="0" cellpadding="4" `
    + `style="width: 400px; border-collapse: collapse"><tbody><tr>`
    + `<td width="200" bgcolor="#d9e2f3" valign="top" align="left" style="width: 200px; `
    + `background-color: #d9e2f3; border-top: 1pt solid #000000; `
    + `border-bottom: 0.5pt solid #000000; padding: 3pt; ${FONT}">A</td>`
    + `<td width="200" nowrap="" style="width: 200px; ${FONT}">B</td></tr></tbody></table>`,
  "box": `<table width="500" cellspacing="0" cellpadding="0" border="0" `
    + `style="width: 500px; border-collapse: collapse"><tbody><tr>`
    + `<td width="500" colspan="1" rowspan="1" style="width: 500px; `
    + `border-left: 3pt solid #1f5fbf; padding-left: 8pt; ${FONT}">Note</td>`
    + `</tr></tbody></table>`,
  "wrapped picture": `<p><img src="${PNG}" width="120" height="80" alt="Plan" align="left" `
    + `hspace="12" vspace="4" style="float: left; margin: 3pt 9pt 3pt 0pt">Text</p>`,
  "framed picture": `<p><img src="cid:part1@example.com" width="64" height="64" `
    + `style="border: 1.5pt solid #808080; border-radius: 6px; `
    + `box-shadow: 2px 2px 4px #808080"></p>`,
  "restarted list": `<ol start="3" type="1" style="list-style-type: decimal">`
    + `<li value="3" style="margin-top: 0pt; margin-bottom: 0pt">three</li>`
    + `<li style="margin-top: 0pt; margin-bottom: 0pt">four</li></ol>`,
  "links and markers": `<h2 data-cs-style="heading2" style="margin-top: 12pt; margin-bottom: 4pt">`
    + `Title</h2><p><span data-cs-num="1.1">1.1</span> <a href="https://example.com/a?b=1">site</a> `
    + `<a href="mailto:someone@example.com">mail</a> <a href="tel:+000000">call</a></p><hr>`
    + `<blockquote type="cite">quoted</blockquote>`,
};
