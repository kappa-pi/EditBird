#!/usr/bin/env node
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

// Checks stored messages (.eml) or HTML files against the output rules.
// Usage: node tools/lint-output.mjs [--whole] <file.eml | file.html>...
// Quote, forwarded message and signature are left out; --whole checks them too.

import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { JSDOM } from "jsdom";
import PostalMime from "postal-mime";
import "../src/engine/css-text.js";
import "../src/engine/output-rules.js";

const { CS } = globalThis;
const USAGE = "usage: node tools/lint-output.mjs [--whole] <file.eml | file.html>...";

function decodeCid(address) {
  const id = address.trim().slice(4);
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}

// Every address the HTML loads or links, from attributes and from style text.
function addresses(html, window) {
  const doc = new window.DOMParser().parseFromString(html, "text/html");
  const found = [];
  for (const element of doc.querySelectorAll("*")) {
    for (const name of ["src", "background", "href", "poster"]) {
      const value = element.getAttribute(name);
      if (value) found.push(value.trim());
    }
    for (const entry of (element.getAttribute("srcset") || "").split(",")) {
      const address = entry.trim().split(/\s+/)[0];
      if (address) found.push(address);
    }
    const style = element.getAttribute("style") || "";
    for (const m of style.matchAll(/url\(\s*["']?([^"')]+)/gi)) found.push(m[1].trim());
  }
  return found;
}

const messageError = (rule, where, message) => ({ rule, severity: "error", where, message });

export async function lintMessage(source, { window, skipFenced }) {
  const email = await PostalMime.parse(source, { forceRfc822Attachments: true });
  if (!email.html) return [messageError("no-html", "message", "there is no text/html part")];

  const findings = CS.out.lintHtml(email.html, { window, skipFenced });
  const found = addresses(email.html, window);
  const used = new Set(found.filter((a) => /^cid:/i.test(a)).map(decodeCid));
  const parts = email.attachments.map((part) => ({
    ...part,
    id: (part.contentId || "").trim().replace(/^<|>$/g, ""),
  }));
  const ids = new Set(parts.map((part) => part.id).filter(Boolean));

  for (const cid of used) {
    if (!ids.has(cid)) {
      findings.push(messageError("cid-missing", `cid:${cid}`, "no part has this Content-ID"));
    }
  }
  if (found.some((a) => /^data:image\//i.test(a))) {
    findings.push(messageError("data-picture", "message", "a data: picture is left in the HTML"));
  }
  for (const part of parts) {
    // A file the sender attached on purpose needs no reference in the text.
    if (!/^image\//i.test(part.mimeType) || (part.disposition === "attachment" && !part.id)) {
      continue;
    }
    if (!part.id || !used.has(part.id)) {
      const where = part.filename || part.id || part.mimeType;
      findings.push(messageError("part-unused", where, "picture part is not used by the HTML"));
    }
  }
  return findings;
}

export async function lintFile(path, { window, skipFenced }) {
  const bytes = await readFile(path);
  if (/^\.html?$/i.test(extname(path))) {
    const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
    const text = new TextDecoder(utf16 ? "utf-16le" : "utf-8").decode(bytes);
    return CS.out.lintHtml(text, { window, skipFenced });
  }
  return lintMessage(bytes, { window, skipFenced });
}

async function main(args) {
  const paths = args.filter((arg) => arg !== "--whole");
  if (paths.length === 0 || paths.some((path) => path.startsWith("--"))) {
    console.error(USAGE);
    return 2;
  }
  const skipFenced = !args.includes("--whole");
  const { window } = new JSDOM("");
  let errors = 0;
  let warnings = 0;
  for (const path of paths) {
    let findings;
    try {
      findings = await lintFile(path, { window, skipFenced });
    } catch (error) {
      findings = [messageError("unreadable", "file", error.message)];
    }
    for (const f of findings) {
      console.log(`${path}: ${f.severity} [${f.rule}] ${f.where}: ${f.message}`);
      if (f.severity === "error") errors += 1;
      else warnings += 1;
    }
  }
  console.log(`${paths.length} file(s), ${errors} error(s), ${warnings} warning(s)`);
  return errors > 0 ? 1 : 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
