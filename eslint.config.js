/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import js from "@eslint/js";
import globals from "globals";

const extension = { ...globals.browser, ...globals.webextensions, messenger: "readonly" };

export default [
  { ignores: ["node_modules/", "dist/", "src/vendor/"] },
  js.configs.recommended,
  {
    rules: {
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      eqeqeq: ["error", "always"],
    },
  },
  {
    // The engine gets no browser globals: it must use what it is handed.
    files: ["src/engine/**/*.js"],
    languageOptions: { sourceType: "script", globals: {} },
  },
  {
    files: ["src/compose/**/*.js", "src/background.js"],
    languageOptions: { sourceType: "script", globals: extension },
  },
  {
    files: ["src/ui/**/*.js"],
    languageOptions: { sourceType: "module", globals: extension },
  },
  {
    files: ["src/**/*.js"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "AssignmentExpression[left.property.name=/^(innerHTML|outerHTML)$/]",
          message: "Build nodes, or sanitise first and use the insert door.",
        },
      ],
    },
  },
  {
    files: ["tools/**/*.mjs", "test/**/*.js", "eslint.config.js"],
    languageOptions: { sourceType: "module", globals: globals.node },
  },
];
