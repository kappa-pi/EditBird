/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { lintMessage } from "../../tools/lint-output.mjs";
import { checkVendor, readTable } from "../../tools/check-vendor.mjs";
import { findProblems, scrubCheck, withoutSampleFolder } from "../../tools/scrub-check.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const { window } = new JSDOM("");
const node = (...args) => spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
const run = (file, ...options) =>
  node("tools/lint-output.mjs", ...options, `test/fixtures/${file}`);

const message = (html, parts = "") => [
  "MIME-Version: 1.0",
  "Content-Type: multipart/related; boundary=b",
  "",
  "--b",
  "Content-Type: text/html; charset=utf-8",
  "",
  html,
  parts,
  "--b--",
  "",
].join("\r\n");

const picture = (disposition, id) => [
  "--b",
  "Content-Type: image/png",
  "Content-Transfer-Encoding: base64",
  `Content-Disposition: ${disposition}; filename=a.png`,
  ...(id ? [`Content-ID: <${id}>`] : []),
  "",
  "iVBORw0KGgo=",
].join("\r\n");

test("the passing sample message gives exit code 0", () => {
  const result = run("pass.eml");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /0 error\(s\), 0 warning\(s\)/);
});

test("the failing sample message gives exit code 1 and names the faults", () => {
  const result = run("fail.eml");
  assert.equal(result.status, 1, result.stdout + result.stderr);
  for (const rule of ["cid-missing", "data-picture", "part-unused", "pt-sizes"]) {
    assert.ok(result.stdout.includes(`[${rule}]`), rule);
  }
});

test("faults in the quote and the signature count only with --whole", () => {
  const own = run("reply.eml");
  assert.equal(own.status, 0, own.stdout + own.stderr);
  assert.match(own.stdout, /0 error\(s\), 0 warning\(s\)/);
  const whole = run("reply.eml", "--whole");
  assert.equal(whole.status, 1, whole.stdout + whole.stderr);
  for (const rule of ["inline-only", "class-format", "pt-sizes"]) {
    assert.ok(whole.stdout.includes(`[${rule}]`), rule);
  }
});

test("the message check refuses an unknown option and an empty list", () => {
  assert.equal(run("pass.eml", "--all").status, 2);
  assert.equal(node("tools/lint-output.mjs", "--whole").status, 2);
});

test("a message without an HTML part is an error", async () => {
  const found = await lintMessage("Content-Type: text/plain\r\n\r\nhello\r\n", { window });
  assert.deepEqual(found.map((f) => f.rule), ["no-html"]);
});

test("an HTML part in base64 with another charset is read", async () => {
  // <p style="font-size: 9px"> followed by a byte that is a Greek letter.
  const html = Buffer.concat([
    Buffer.from("<p style=\"font-size: 9px\">"), Buffer.from([0xe1]), Buffer.from("</p>"),
  ]).toString("base64");
  const source = "Content-Type: text/html; charset=iso-8859-7\r\n"
    + `Content-Transfer-Encoding: base64\r\n\r\n${html}\r\n`;
  const found = await lintMessage(source, { window });
  assert.deepEqual(found.map((f) => f.rule), ["pt-sizes"]);
});

test("a percent-encoded cid address finds its part", async () => {
  const source = message("<img width=\"1\" height=\"1\" src=\"cid:a%40example.com\">",
    picture("inline", "a@example.com"));
  assert.deepEqual(await lintMessage(source, { window }), []);
});

test("an attached picture need not be used by the text", async () => {
  const source = message("<p>x</p>", picture("attachment"));
  assert.deepEqual(await lintMessage(source, { window }), []);
});

test("cid and data addresses in srcset are looked up", async () => {
  const img = (srcset) => `<img width="1" height="1" src="cid:a@example.com" srcset="${srcset}">`;
  const lintImg = async (srcset) =>
    (await lintMessage(message(img(srcset), picture("inline", "a@example.com")), { window }))
      .map((f) => f.rule);
  assert.deepEqual(await lintImg("cid:a@example.com 1x"), []);
  assert.deepEqual(await lintImg("cid:a@example.com 1x, cid:b@example.com 2x"), ["cid-missing"]);
  assert.deepEqual(await lintImg("data:image/png;base64,AAAA 1x"), ["data-picture"]);
});

test("the vendored files match VENDOR.md", async () => {
  assert.deepEqual(await checkVendor(), { checked: 1, problems: [] });
});

test("the vendor table is read row by row", () => {
  const hash = "a".repeat(64);
  const rows = readTable(`| File | SHA-256 |\n|---|---|\n| \`x.js\` | n | \`${hash}\` |\n`);
  assert.deepEqual([...rows], [["x.js", hash]]);
});

test("the scrub check finds local paths and mail addresses", () => {
  // Built from pieces so that this file stays clean itself.
  const bad = [
    "C:" + "\\Users\\x", "C:" + "/Users/x", "C:" + "\\\\Users", "x=\"q:" + "\\Work\\a\"",
    "E:" + "%5CWork", "file:///C" + ":/a.png", "name" + "@" + "host.test",
  ];
  for (const line of bad) assert.ok(findProblems(line).length > 0, line);
});

test("the scrub check accepts example addresses", () => {
  assert.deepEqual(findProblems("a@example.com b@sub.example.org file:///tmp/a"), []);
  assert.deepEqual(findProblems("https://example.com/a cid:a/b"), []);
});

test("the scrub check accepts the id of the add-on and no address beside it", () => {
  // Built from pieces so that this file stays clean itself.
  const address = (domain) => "editbird" + "@" + domain;
  assert.deepEqual(findProblems(`${address("kappa-pi.github.io")} https://github.com/kappa-pi/EditBird`), []);
  for (const other of ["x.kappa-pi.github.io", "kappa-pi.github.io.test", "other.github.io", "kappa-pi.com"]) {
    assert.ok(findProblems(address(other)).length > 0, other);
  }
  assert.ok(findProblems("someone" + "@" + "kappa-pi.github.io").length > 0, "another local part");
});

test("the scrub check lets a clipboard sample name the folder of the user called user", () => {
  const problems = (line) => findProblems(withoutSampleFolder(line)).length;
  const folder = ["Us", "ers"].join("");
  for (const [drive, slash] of [["C:", "/"], ["C:", "\\"], ["D:", "\\\\"], ["C:", "%2F"]]) {
    const path = (...parts) => [drive, folder, ...parts].join(slash);
    assert.equal(problems(`a "${path("user", "AppData", "x.png")}" b`), 0, path("user"));
    assert.equal(problems(`file:///${path("user", "x.png")}`), 0);
    for (const other of ["users", "user2", "someone", "user name"]) {
      assert.ok(problems(path(other, "x.png")) > 0, path(other));
    }
  }
  assert.ok(problems(["C:", "Work", "user", "x"].join("/")) > 0);
  // Outside the samples nothing is allowed.
  assert.ok(findProblems(["C:", folder, "user", "x"].join("/")).length > 0);
});

test("the scrub check finds a given word without printing it", async () => {
  assert.deepEqual(findProblems("one\nby SomeName here", ["somename"]),
    [{ line: 2, what: "text given with --word" }]);
  const word = "Invented sample message with" + " faults";
  const result = node("tools/scrub-check.mjs", "--word", word);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /^test\/fixtures\/fail\.eml:3: /);
  assert.ok(!(result.stdout + result.stderr).includes(word));
});

test("the scrub check reads the whole repository", async () => {
  const { found } = await scrubCheck(root, ["editbird"]);
  const files = new Set(found.map((f) => f.file));
  for (const file of ["package.json", "package-lock.json", "tools/build.mjs", "src/manifest.json"]) {
    assert.ok(files.has(file), file);
  }
  assert.ok(![...files].some((file) => /^(node_modules|dist|\.git)\//.test(file)));
});

test("the repository passes the scrub check", async () => {
  assert.deepEqual((await scrubCheck()).found, []);
});

test("Git keeps LF and the bytes of the vendored files", (t) => {
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (git("rev-parse", "--is-inside-work-tree").status !== 0) return t.skip("not a Git work tree");
  const attributes = (file) => Object.fromEntries(git("check-attr", "text", "eol", "--", file)
    .stdout.trim().split("\n").map((line) => line.split(": ").slice(1).map((s) => s.trim())));
  for (const file of ["src/manifest.json", "src/engine/sanitize.js", "VENDOR.md"]) {
    assert.deepEqual(attributes(file), { text: "auto", eol: "lf" }, file);
  }
  for (const file of ["src/vendor/purify.min.js", "test/clips/a.html", "a.png", "a.xpi"]) {
    assert.equal(attributes(file).text, "unset", file);
  }
});

test("every own code file and page carries the licence notice", async () => {
  const files = ["eslint.config.js"];
  for (const folder of ["src", "test", "tools"]) {
    for (const entry of await readdir(`${root}/${folder}`, { withFileTypes: true, recursive: true })) {
      const path = `${entry.parentPath}/${entry.name}`.replaceAll("\\", "/");
      if (entry.isFile() && /\.(m?js|html|css)$/.test(entry.name)
          && !/\/(src\/vendor|test\/(clips|expected))\//.test(path)) files.push(path);
    }
  }
  assert.ok(files.length > 15, String(files.length));
  for (const file of files) {
    const text = await readFile(file.includes("/") ? file : `${root}/${file}`, "utf8");
    assert.match(text.slice(0, 300), /Mozilla Public/, file);
  }
});
