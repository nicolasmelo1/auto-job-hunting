import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { env as processEnv } from "node:process";
import { test } from "node:test";
import { tmpdir } from "node:os";

const script = fileURLToPath(new URL("./reject-mjs.ts", import.meta.url));

test("repository modules use TypeScript", () => {
  execFileSync(process.execPath, [script], { cwd: new URL("../../", import.meta.url), stdio: "inherit" });
});

test("rejects untracked and staged .mjs files while allowing TypeScript and ignoring build output", () => {
  const cwd = mkdtempSync(join(tmpdir(), "factory-typescript-"));
  const env = { ...processEnv };
  const localVariables = execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" });
  for (const name of localVariables.trim().split("\n")) delete env[name];
  try {
    execFileSync("git", ["init", "--quiet"], { cwd, env });
    writeFileSync(join(cwd, ".gitignore"), "generated.mjs\n");
    writeFileSync(join(cwd, "generated.mjs"), "export {};\n");
    writeFileSync(join(cwd, "module.ts"), "export {};\n");
    execFileSync(process.execPath, [script], { cwd, env });

    writeFileSync(join(cwd, "bad module.mjs"), "export {};\n");
    const untracked = spawnSync(process.execPath, [script], { cwd, env, encoding: "utf8" });
    assert.equal(untracked.status, 1);
    assert.match(untracked.stderr, /bad module\.mjs/);

    execFileSync("git", ["add", "bad module.mjs"], { cwd, env });
    const staged = spawnSync(process.execPath, [script], { cwd, env, encoding: "utf8" });
    assert.equal(staged.status, 1);
    assert.match(staged.stderr, /bad module\.mjs/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
