/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// A compose window whose scripts were stopped (the mail program's "a script is slowing down" prompt)
// never answers. The background page does not wait for it for ever.
export const ANSWER_MS = 10000;

// What `answer` resolves to, or `otherwise` when that takes longer than ANSWER_MS.
export function inTime(answer, otherwise = null) {
  let timer;
  const limit = new Promise((resolve) => { timer = setTimeout(resolve, ANSWER_MS, otherwise); });
  return Promise.race([answer, limit]).finally(() => clearTimeout(timer));
}
