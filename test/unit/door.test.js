/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// The parts of the door that need no editor.

import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import "../../src/compose/replace.js";

const { window } = new JSDOM("");

test("a template goes with all that is in it", () => {
  const holder = window.document.createElement("div");
  holder.innerHTML = "<p>a<template><p>unseen</p></template>b</p><template>x</template><div><template></template>c</div>";
  assert.equal(globalThis.CS.door.dropUnseen(holder), 3);
  assert.equal(holder.innerHTML, "<p>ab</p><div>c</div>");
});
