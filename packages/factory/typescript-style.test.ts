import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

test("shared TypeScript lint rejects unordered imports and cramped functions", () => {
  const source = [
    'import { zebra, alpha } from "./symbols.ts";',
    'import { alpha as first, beta } from "./other.ts";',
    'export const values = [zebra, alpha, first, beta];',
    'function read(){return values;}',
    'export const collect = ()=>{return read();};',
  ].join("\n");
  const result = spawnSync("pnpm", [
    "--filter", "project", "exec", "eslint", "--flag", "unstable_native_nodejs_ts_config",
    "--config", "../../packages/config/eslint.config.ts",
    "--stdin", "--stdin-filename", "style-check.ts", "--format", "json",
  ], {
    cwd: fileURLToPath(new URL("../../", import.meta.url)),
    input: source,
    encoding: "utf8",
    shell: process.platform === "win32",
  });

  assert.equal(result.status, 1, result.stderr || String(result.error ?? ""));
  const [report] = JSON.parse(result.stdout) as { messages: { ruleId: string; messageId: string }[] }[];
  assert(report);
  const rules = report.messages.map(({ ruleId, messageId }) => [ruleId, messageId]);
  assert(rules.some(([rule, message]) => rule === "sort-imports" && message === "sortImportsAlphabetically"));
  assert(rules.some(([rule, message]) => rule === "sort-imports" && message === "sortMembersAlphabetically"));
  for (const rule of ["arrow-spacing", "block-spacing", "padding-line-between-statements", "space-before-blocks"]) {
    assert(rules.some(([reported]) => reported === rule), rule);
  }
});
