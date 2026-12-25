/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Whether a compose window still stands as it did, its message text aside. Pure.

const LEFT_OUT = new Set(["body", "plainTextBody", "isModified"]);
const textOf = ({ details, attachments }) => JSON.stringify([
  Object.entries(details).filter(([name]) => !LEFT_OUT.has(name)).sort(([a], [b]) => (a < b ? -1 : 1)),
  [...attachments].sort(),
]);

// a, b: {details: what getComposeDetails gives, attachments: ids}; false when one is missing
export const sameWindow = (a, b) => !!a && !!b && textOf(a) === textOf(b);
