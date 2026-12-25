import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = new URL("../../", import.meta.url);
const gate = "typescript-workspace";
const evidence = ".software-factory/evidence";
const report = `${evidence}/${gate}-run.json`;

function run(command: string, args: string[]): boolean {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.error) console.error(result.error.message);
  return result.status === 0;
}

const checks = [
  { type: "workspace.lint", command: "pnpm", args: ["run", "lint"] },
  { type: "workspace.style_rejects_regressions", command: process.execPath, args: ["--test", "packages/factory/typescript-style.test.ts"] },
  { type: "workspace.typecheck", command: "pnpm", args: ["run", "typecheck"] },
  { type: "workspace.no_mjs", command: process.execPath, args: ["--test", "packages/factory/reject-mjs.test.ts"] },
  { type: "ats.acceptance", command: process.execPath, args: ["--test", "packages/ats/test/*.test.ts"] },
  { type: "ats.harness_model", command: process.execPath, args: ["--test", "packages/ats/test/harness-model.test.ts"] },
  { type: "project.workflow", command: "pnpm", args: ["--filter", "project", "test"] },
  { type: "project.pdf_render", command: process.execPath, args: ["--test", "packages/project/test/pdf.test.ts"] },
  { type: "project.discovery", command: process.execPath, args: ["--test", "packages/project/test/discovery.test.ts"] },
  { type: "project.setup", command: process.execPath, args: ["--test", "packages/project/test/setup.test.ts"] },
  { type: "workspace.install_scripts", command: process.execPath, args: ["--test", "packages/factory/install-scripts.test.ts"] },
];
const assertions = checks.map(({ type, command, args }) => ({
  type,
  status: run(command, args) ? "passed" : "failed",
}));
const status = assertions.every((assertion) => assertion.status === "passed")
  ? "passed"
  : "failed";

mkdirSync(new URL(evidence, root), { recursive: true });
writeFileSync(new URL(report, root), JSON.stringify({
  scenario: gate,
  status,
  goal: "Check that the workspace passes its checks, ATS acceptance tests and Amy workflow scenarios before merging.",
  assertions,
}, null, 2) + "\n");
writeFileSync(new URL(`${evidence}/${gate}.json`, root), JSON.stringify({
  schema_version: 1,
  gate,
  runs: [{
    scenario: gate,
    status,
    actor: process.env.GITHUB_ACTIONS === "true" ? "GitHub Actions" : "Local workspace validation",
    report,
    required_assertions: checks.map(({ type }) => type),
  }],
}, null, 2) + "\n");

if (status === "failed" || !run("sf", ["--root", fileURLToPath(root), "seal", gate])) {
  process.exitCode = 1;
}
