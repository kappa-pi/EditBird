/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { arrange, orderTabs } from "../../src/ui/panel/layout.js";

test("a tab that the order does not name goes last", () => {
  const tabs = [["new"], ["insert"], ["text"]];
  assert.deepEqual(orderTabs(tabs).map(([name]) => name), ["text", "insert", "new"]);
});

test("a control that is not there is left out, the rest is put in place", () => {
  const { document } = new JSDOM('<div role="tablist"></div><div id="page-text"></div><div id="page-styles"></div>'
    + '<fieldset><button id="all-apply"></button></fieldset>').window;
  globalThis.document = document;
  try {
    assert.doesNotThrow(() => arrange({ h: () => document.createElement("div"), row: () => null }));
    assert.equal(document.getElementById("all-apply").closest("#page-styles")?.id, "page-styles");
    assert.equal(document.querySelector("[role=tablist]").dataset.i18nLabel, "panelTabs");
  } finally {
    delete globalThis.document;
  }
});
