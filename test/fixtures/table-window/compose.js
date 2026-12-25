/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// A stand-in for the compose side of the table window, following the contract of
// docs/table-window.md: one message body with at most one table that is looked at.

export function composeSide({ table = null, font = { family: "Aptos", sizePt: 11 },
  lineWidthPx = 600, cell, around = null } = {}) {
  let version = 1;
  const states = new Map(); // the table at each token
  const side = {
    table,
    inserted: [],
    log: [],
    fail: null, // an error code every message answers with
    detail: undefined, // what that error names
    around, // the table that holds this one in a cell
    wait: null, // a promise: every answer comes after it
    // The writer edits the message: what was read before is stale.
    edit(next) {
      side.table = next;
      version += 1;
    },
    // The writer goes back to the state of an earlier token with undo.
    back(token) {
      side.table = states.get(token);
      version = Number(token.slice(1));
    },
    async send(message) {
      side.log.push(message);
      if (side.wait) await side.wait;
      if (side.fail) return Promise.resolve({ ok: false, error: side.fail, detail: side.detail });
      const token = `v${version}`;
      states.set(token, side.table);
      if (message.cs === "tableWin.read" && message.outer) {
        side.table = side.around;
        side.around = null;
      }
      if (message.cs === "tableWin.read") {
        return Promise.resolve({ ok: true, token, table: message.fresh ? null : side.table, font,
          lineWidthPx, measured: null, cell, outer: side.around !== null });
      }
      if (message.cs === "tableWin.apply") {
        if (side.table === null) return Promise.resolve({ ok: false, error: "gone" });
        if (message.token !== token) return Promise.resolve({ ok: false, error: "changed" });
        side.edit(message.html === "" ? null : message.html);
        return Promise.resolve({ ok: true, token: `v${version}` });
      }
      if (message.cs === "tableWin.insert") {
        side.inserted.push(message.html);
        const made = message.html.replace(/<p><br><\/p>$/, "");
        if (message.token === null) side.edit(made);
        return Promise.resolve({ ok: true, token: `v${version}`,
          table: message.token === null ? made : undefined, font, lineWidthPx });
      }
      return Promise.resolve({ ok: false, error: "not-ready" });
    },
  };
  return side;
}
