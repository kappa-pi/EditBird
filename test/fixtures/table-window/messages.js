/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Tables as other programs write them into a message, with invented text.

const word = (width, text, more = "") => `<td width="${width}" valign="top" style="width:${width * 0.75}pt;`
  + `border:solid windowtext 1.0pt;mso-border-alt:solid windowtext .5pt;padding:0cm 5.4pt 0cm 5.4pt"${more}>`
  + `<p class="MsoNormal" style="margin-bottom:0cm;line-height:normal"><span lang="EN-GB" `
  + `style="font-size:11.0pt;font-family:Times New Roman">${text}<o:p></o:p></span></p></td>`;
export const WORD = '<table class="MsoTableGrid" border="1" cellspacing="0" cellpadding="0" '
  + 'style="border-collapse:collapse;border:none;mso-border-alt:solid windowtext .5pt">'
  + `<tbody><tr style="mso-yfti-irow:0">${word(200, "Item")}${word(200, "Amount")}${word(200, "Price")}</tr>`
  + `<tr style="mso-yfti-irow:1">${word(200, "Paint")}${word(200, "12")}${word(200, "30,50")}</tr>`
  + `<tr style="mso-yfti-irow:2">${word(400, "Sum", ' colspan="2"')}${word(200, "366,00")}</tr></tbody></table>`;

export const EXCEL = '<table border="0" cellpadding="0" cellspacing="0" width="256" '
  + 'style="border-collapse:collapse;width:192pt"><colgroup><col width="64" span="2" style="width:48pt">'
  + '<col width="128" style="width:96pt"></colgroup><tbody><tr height="20" style="height:15.0pt">'
  + '<td height="20" class="xl65" width="64" style="height:15.0pt;width:48pt;background:#D9E1F2">Name</td>'
  + '<td class="xl65" width="64" style="width:48pt">Count</td><td class="xl65" width="128">Place</td></tr>'
  + '<tr height="20" style="height:15.0pt"><td height="20" style="height:15.0pt">North</td>'
  + '<td align="right" x:num="34">34</td><td>Harbour</td></tr><tr height="0" style="display:none">'
  + '<td height="0">Draft</td><td align="right">1</td><td>Not to be seen</td></tr>'
  + '<tr height="40" style="height:30.0pt"><td height="40" style="height:30.0pt">South</td>'
  + '<td align="right">41</td><td>Station</td></tr></tbody></table>';

export const LIBRE = '<table width="643" cellpadding="4" cellspacing="0"><col width="205"><col width="205">'
  + '<col width="205"><tr valign="top"><td width="205" style="border: 1px solid #000000; padding: 0.1cm">'
  + '<p><font face="Liberation Serif, serif"><font size="3" style="font-size: 12pt">Product</font></font></p>'
  + '</td><td width="205" style="border: 1px solid #000000; padding: 0.1cm"><p align="center">Code</p></td>'
  + '<td width="205" bgcolor="#ffff00" style="background: #ffff00; border: 1px solid #000000; padding: 0.1cm">'
  + '<p>Notes<br>second line</p></td></tr><tr valign="top"><td width="205"><p>Oil</p></td>'
  + '<td width="205"><p align="center">099</p></td><td width="205"><p><i>open</i></p></td></tr></table>';

export const GMAIL = '<table border="1" cellpadding="4" cellspacing="0" dir="ltr"><tbody><tr><td>Monday</td>'
  + '<td>Tuesday</td></tr><tr><td><div>Meeting</div><div><br></div></td>'
  + '<td><a href="https://example.org/plan?a=1&amp;b=2">The plan</a></td></tr><tr><td></td><td>x</td></tr>'
  + "</tbody></table>";

export const HIDDEN = '<table style="width:300px"><tr><td style="width:150px">One</td>'
  + '<td style="width:150px">Two</td></tr><tr style="display:none"><td>Row</td><td>hidden</td></tr>'
  + '<tr><td style="display:none">Cell</td><td hidden="">Attribute</td></tr>'
  + '<tr><td style="visibility:hidden">Unseen</td><td>Last</td></tr></table>';
