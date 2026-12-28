import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = new URL("../../", import.meta.url);

test("install.sh has valid POSIX syntax, auto-installs Node/pnpm/amy/sf, and works without git", () => {
  const path = new URL("install.sh", root);
  if (process.platform !== "win32") {
    execFileSync("sh", ["-n", fileURLToPath(path)]);
  }
  const script = readFileSync(path, "utf8");
  assert.doesNotMatch(script, /need_cmd\s+git/);
  assert.match(script, /archive\/refs\/heads\/main\.tar\.gz/);
  assert.match(script, /Installing Node\.js/);
  assert.match(script, /Installing pnpm/);
  assert.match(script, /Installing amy/);
  assert.match(script, /Installing software-factory/);
});

test("install.ps1 uses .cmd shims, auto-installs Node/pnpm/amy/sf, and works without git", () => {
  const bytes = readFileSync(new URL("install.ps1", root));
  assert.notEqual(bytes[0], 0xef, "install.ps1 must not start with a UTF-8 BOM (breaks PowerShell 5.1 iex)");
  const script = bytes.toString("utf8");
  assert.doesNotMatch(script, /Require-Cmd\s+"git"/);
  assert.match(script, /archive\/refs\/heads\/main\.zip/);
  assert.match(script, /Installing Node\.js LTS/);
  assert.match(script, /npm\.cmd/);
  assert.match(script, /pnpm\.cmd/);
  assert.doesNotMatch(script, /^\s*(?:npm|pnpm|corepack)\s+/m);
});
