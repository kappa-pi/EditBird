# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
"""Run one end-to-end suite in a running test mail program.

  python test/e2e/run.py PORT TEST.js [JSON | @file]

PORT is the Marionette port of the test program. TEST.js declares `async function suite()`;
lib.js is in scope and `arg` holds the JSON argument. The add-on is installed from src/ as a
temporary add-on before the suite starts, unless CS_E2E_XPI names a built package.

Environment:
  CS_E2E_OUT      folder for results (<suite>.json, stored messages). Without it nothing is written.
  CS_E2E_TIMEOUT  seconds for one suite (default 1800).
  CS_E2E_XPI      a built package (dist/*.xpi) to install as the temporary add-on instead of
                  src/. A suite that reads files of the add-on still reads them in src/.
                  A package with another add-on id than src/manifest.json is refused (exit 2).

A suite that returns {"eml": [paths]} has each stored message checked with
tools/lint-output.mjs (needs node on PATH); every message counts as one case.

Exit code: 0 all pass, 1 a case failed, 2 the script did not run.
Only the Python standard library is used.
"""
import json
import os
import re
import socket
import subprocess
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))


class Marionette:
    """The few Marionette commands a suite needs."""

    def __init__(self, port, timeout):
        self.sock = socket.create_connection(("127.0.0.1", port), timeout=timeout)
        self.mid = 0
        self._recv()

    def _recv(self):
        head = b""
        while not head.endswith(b":"):
            c = self.sock.recv(1)
            if not c:
                raise EOFError("marionette closed")
            head += c
        size = int(head[:-1])
        data = bytearray()
        while len(data) < size:
            chunk = self.sock.recv(min(65536, size - len(data)))
            if not chunk:
                raise EOFError("marionette closed")
            data += chunk
        return json.loads(data.decode("utf-8"))

    def cmd(self, name, params=None):
        self.mid += 1
        msg = json.dumps([0, self.mid, name, params or {}]).encode("utf-8")
        self.sock.sendall(str(len(msg)).encode() + b":" + msg)
        while True:
            reply = self._recv()
            if reply[0] == 1 and reply[1] == self.mid:
                if reply[2]:
                    raise RuntimeError(json.dumps(reply[2])[:3000])
                return reply[3]


def run_script(port, script, arg, seconds):
    client = Marionette(port, seconds + 30)
    try:
        client.cmd("WebDriver:NewSession", {"capabilities": {}})
        client.cmd("Marionette:SetContext", {"value": "chrome"})
        client.cmd("WebDriver:SetTimeouts", {"script": seconds * 1000})
        reply = client.cmd("WebDriver:ExecuteAsyncScript",
                           {"script": script, "args": [arg], "newSandbox": True, "sandbox": "system"})
        return reply.get("value", reply)
    finally:
        try:
            client.cmd("WebDriver:DeleteSession")
        except Exception:
            pass
        client.sock.close()


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def package_id(path):
    """The add-on id in a built package, or None when it has none to read."""
    try:
        with zipfile.ZipFile(path) as z:
            return json.loads(z.read("manifest.json"))["browser_specific_settings"]["gecko"]["id"]
    except (zipfile.BadZipFile, KeyError, ValueError):
        return None


def main():
    # a page can hold half of a surrogate pair, which UTF-8 has no bytes for
    sys.stdout.reconfigure(encoding="utf-8", errors="backslashreplace")
    if len(sys.argv) < 3:
        print(__doc__)
        return 2
    port, test = int(sys.argv[1]), os.path.abspath(sys.argv[2])
    arg = None
    if len(sys.argv) > 3:
        text = sys.argv[3]
        arg = json.loads(read(text[1:]) if text.startswith("@") else text)
    manifest = json.loads(read(os.path.join(REPO, "src", "manifest.json")))
    addon_id = manifest["browser_specific_settings"]["gecko"]["id"]
    out_dir = os.environ.get("CS_E2E_OUT")
    if out_dir:
        out_dir = os.path.abspath(out_dir)
        os.makedirs(out_dir, exist_ok=True)
    source = os.path.join(REPO, "src")
    package = os.environ.get("CS_E2E_XPI")
    if package:
        package = os.path.abspath(package)
        if not os.path.isfile(package):
            print("CS_E2E_XPI: no such file:", package)
            return 2
        found = package_id(package)
        if found != addon_id:
            print("CS_E2E_XPI: the package has the add-on id", found, "and src/manifest.json has", addon_id)
            return 2
        print("add-on installed from the package", os.path.basename(package))
    env = {
        "addonDir": source,
        "addonFile": package or source,
        "addonId": addon_id,
        "fixtures": os.path.join(REPO, "test", "fixtures"),
        "outDir": out_dir,
    }
    script = "\n".join([
        "const done = arguments[arguments.length - 1]; const arg = arguments[0];",
        "const ENV = " + json.dumps(env) + ";",
        read(os.path.join(HERE, "lib.js")),
        read(test),
        "(async () => { await installAddon(); const v = await suite(); if (Array.isArray(v?.lines)) v.lines.unshift(programLine());",
        " return v; })().then(v => done({ok: true, v}),"
        " e => done({ok: false, e: String(e), stack: e && e.stack}));",
    ])
    seconds = int(os.environ.get("CS_E2E_TIMEOUT", "1800"))
    result = run_script(port, script, arg, seconds)
    name = os.path.splitext(os.path.basename(test))[0]
    if out_dir:
        with open(os.path.join(out_dir, name + ".json"), "w", encoding="utf-8", errors="backslashreplace") as f:
            json.dump(result, f, ensure_ascii=False, indent=1)
    if not result.get("ok"):
        print("SCRIPT ERROR", result.get("e"), "\n", (result.get("stack") or "")[:1500])
        return 2
    value = result["v"]
    if not isinstance(value, dict) or "lines" not in value:
        print(json.dumps(value, ensure_ascii=False, indent=1))
        return 0
    print("\n".join(value["lines"]))
    for entry in value.get("eml", []):
        # a path, or {path, errors}: the rules this message is known to break, no more and no fewer
        path, known = (entry["path"], sorted(entry["errors"])) if isinstance(entry, dict) else (entry, [])
        lint = subprocess.run(["node", os.path.join(REPO, "tools", "lint-output.mjs"), path],
                              capture_output=True, text=True, encoding="utf-8")
        broken = sorted(set(re.findall(r": error \[([\w-]+)\]", lint.stdout)))
        good = broken == known and lint.returncode == (1 if known else 0)
        verdict = "PASS" if good else "FAIL"
        value["passed" if good else "failed"] += 1
        print(verdict + " lint-output " + os.path.basename(path) + ", exit " + str(lint.returncode)
              + (", known: " + " ".join(known) if known else ""))
        print("\n".join("  " + line.replace(path, os.path.basename(path)) for line in lint.stdout.splitlines()))
    print(name + ": PASS " + str(value.get("passed", "?")) + " / FAIL " + str(value.get("failed", "?")))
    return 1 if value.get("failed") else 0


if __name__ == "__main__":
    raise SystemExit(main())
