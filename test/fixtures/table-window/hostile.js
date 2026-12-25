/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Tables that try to run or load something, with invented text. Every cell has a text "kN", also
// the hidden ones: the safety pass has to keep all of them.

export const HOSTILE = Object.freeze([
  '<table onclick="alert(1)" style="width:200px"><tbody onload="x()"><tr onmouseover="x()">'
    + '<td onfocus="x()" autofocus>k0<script>alert(2)</script></td><td><a href="javascript:alert(3)">k1</a></td></tr></tbody></table>',
  '<table><tbody><tr><td>k0<img src="x-unknown:1" onerror="x()"><img src="JaVa&#9;ScRiPt:alert(1)"></td>'
    + '<td background="vbscript:x">k1<iframe srcdoc="<script>x()</script>"></iframe></td></tr>'
    + '<tr style="display:none"><td><object data="javascript:x()">inside</object>k2</td><td hidden><embed src="data:text/html,x">k3</td></tr></tbody></table>',
  '<table><tbody><tr><td><form action="javascript:x()"><button formaction="javascript:y()">k0</button><input type="image" src="x"></form></td>'
    + '<td><svg><script>x()</script><a xlink:href="javascript:x()"><text>gone</text></a></svg>k1</td></tr>'
    + '<tr><td><math><mi href="javascript:x()">k2</mi></math></td><td><meta http-equiv="refresh" content="0;url=javascript:x()">'
    + '<base href="javascript:/"><link rel="stylesheet" href="https://example.org/a.css">k3</td></tr></tbody></table>',
  '<table><tbody><tr><td><noscript><p title="</noscript><img src=x onerror=alert(1)>">k0</p></noscript></td>'
    + '<td><math><mtext><table><mglyph><style><img src=x onerror=alert(1)></style></mglyph></table></mtext></math>k1</td></tr>'
    + '<tr><td><template><img src=x onerror=x()></template>k2</td><td><v:imagedata v:src="javascript:x()" o:href="file:///x"></v:imagedata>k3</td></tr></tbody></table>',
]);
