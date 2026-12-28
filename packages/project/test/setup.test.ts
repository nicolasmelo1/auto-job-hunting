import {
  addCompaniesToCareerBank, agentPluginPackage, importBaseResume, initializeDataDir,
  installAmyPlugins, parseDiscoverySelection, renderAmyProfileSnippet,
  requiredExternalPlugins, saveAmyEnvVar, upsertAmyConfig,
} from "../src/setup.ts";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { recordManualSubmission, resolveSubmitDataDir } from "../src/submit.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { plugin } from "../src/index.ts";
import { renderStepPrompt } from "../src/steps.ts";
import test from "node:test";
import { tmpdir } from "node:os";

test("initializeDataDir creates clean external data directory outside git", async () => {
  const dir = await mkdtemp(join(tmpdir(), "career-setup-"));
  try {
    await initializeDataDir(dir);
    const resume = await readFile(join(dir, "master-resume", "base-resume-current.md"), "utf8");
    const bank = await readFile(join(dir, "career-bank.yaml"), "utf8");
    const csv = await readFile(join(dir, "market_research.csv"), "utf8");
    assert.match(resume, /Your Name/);
    assert.match(bank, /companies:/);
    assert.match(csv, /content_hash/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("importBaseResume copies a quoted PDF path into dataDir/master-resume", async () => {
  const dir = await mkdtemp(join(tmpdir(), "career-cv-"));
  try {
    const src = join(dir, "my-cv.pdf");
    await writeFile(src, "%PDF-1.4 sample");
    const saved = await importBaseResume(dir, `"${src}"`);
    assert.equal(saved, join(dir, "master-resume", "base-resume-current.pdf"));
    assert.equal(await readFile(saved, "utf8"), "%PDF-1.4 sample");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("saveAmyEnvVar writes and updates TELEGRAM_BOT_TOKEN without clobbering other vars", async () => {
  const dir = await mkdtemp(join(tmpdir(), "career-amy-env-"));
  try {
    await saveAmyEnvVar(dir, "OTHER_KEY", "keep-me");
    const envPath = await saveAmyEnvVar(dir, "TELEGRAM_BOT_TOKEN", "123:abc");
    await saveAmyEnvVar(dir, "TELEGRAM_BOT_TOKEN", "456:def");
    const content = await readFile(envPath, "utf8");
    assert.match(content, /^OTHER_KEY=keep-me$/m);
    assert.match(content, /^TELEGRAM_BOT_TOKEN=456:def$/m);
    assert.doesNotMatch(content, /123:abc/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("addCompaniesToCareerBank appends URLs with inferred connectors and skips duplicates", async () => {
  const dir = await mkdtemp(join(tmpdir(), "career-bank-"));
  try {
    await initializeDataDir(dir);
    const input = "https://jobs.ashbyhq.com/stripe, https://www.amazon.jobs/en/";
    assert.equal(await addCompaniesToCareerBank(dir, input), 2);
    assert.equal(await addCompaniesToCareerBank(dir, input), 0);
    const bank = await readFile(join(dir, "career-bank.yaml"), "utf8");
    assert.match(bank, /name: "stripe"[\s\S]*connector: ats-public-api/);
    assert.match(bank, /name: "amazon"[\s\S]*connector: camofox/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("parseDiscoverySelection accepts numbers, names, and defaults to ats-public-api", () => {
  assert.deepEqual(parseDiscoverySelection(""), ["ats-public-api"]);
  assert.deepEqual(parseDiscoverySelection("1"), ["ats-public-api"]);
  assert.deepEqual(parseDiscoverySelection("ats-public-api"), ["ats-public-api"]);
});

test("upsertAmyConfig merges without duplicating root workflows or plugins keys across re-runs", () => {
  const snippetWithTg = [
    "workflows:",
    "  career:",
    "    workflow: new",
    "",
    "plugins:",
    '  "@amykit/plugin-telegram":',
    '    operator: "999"',
    "",
  ].join("\n");

  // Case (a): workflows with another profile before career
  const caseA = "workflows:\n  other-wf:\n    workflow: keep\n  career:\n    workflow: old\n";
  const a1 = upsertAmyConfig(caseA, snippetWithTg);
  const a2 = upsertAmyConfig(a1, snippetWithTg);
  assert.equal((a2.match(/^workflows:/gm) ?? []).length, 1);
  assert.equal((a2.match(/^plugins:/gm) ?? []).length, 1);
  assert.match(a2, /other-wf:/);
  assert.match(a2, /workflow: new/);
  assert.doesNotMatch(a2, /workflow: old/);

  // Case (b): workflows followed immediately by plugins
  const caseB = "workflows:\n  career:\n    workflow: old\nplugins:\n  \"@amykit/plugin-other\":\n    enabled: true\n  \"@amykit/plugin-telegram\":\n    operator: \"111\"\n";
  const b1 = upsertAmyConfig(caseB, snippetWithTg);
  const b2 = upsertAmyConfig(b1, snippetWithTg);
  assert.equal((b2.match(/^workflows:/gm) ?? []).length, 1);
  assert.equal((b2.match(/^plugins:/gm) ?? []).length, 1);
  assert.match(b2, /@amykit\/plugin-other/);
  assert.match(b2, /operator: "999"/);
  assert.doesNotMatch(b2, /operator: "111"/);
});

test("renderAmyProfileSnippet mounts full Amy plugin stack in required order with and without Telegram", () => {
  const extractPlugins = (snippet: string) => {
    const block = snippet.match(/ {4}plugins:\n([\s\S]*?)\n {4}settings:/)?.[1] ?? "";
    return block.split("\n").map((line) => JSON.parse(line.trim().replace(/^- /, "")) as string);
  };

  const snippetWithoutTg = renderAmyProfileSnippet({
    dataDir: "/tmp/.career",
    candidateLocation: "Remote",
    agent: "claude-code",
    useTelegram: false,
    discoverySources: ["ats-public-api"],
  });
  assert.match(snippetWithoutTg, /"@amykit\/plugin-claude":\n {4}permissionMode: "auto"/);
  const withoutTg = extractPlugins(snippetWithoutTg);
  assert.equal(withoutTg[0], "@amykit/plugin-file-queue");
  assert.equal(withoutTg[1], "@amykit/plugin-file-store");
  assert.match(withoutTg[2], /packages[/\\]project[/\\]src[/\\]index\.ts$/);
  assert.match(withoutTg[3], /plugins[/\\]camofox-plugin[/\\]src[/\\]index\.ts$/);
  assert.equal(withoutTg[4], "@amykit/plugin-claude");
  assert.equal(withoutTg[5], "@amykit/plugin-agent-relay");
  assert.equal(withoutTg[6], "@amykit/plugin-notify-fanout");
  assert.equal(withoutTg[7], "@amykit/plugin-serial-engine");

  const withTg = extractPlugins(renderAmyProfileSnippet({
    dataDir: "/tmp/.career",
    candidateLocation: "Remote",
    agent: "codex",
    useTelegram: true,
    telegramOperatorId: "12345",
    discoverySources: ["ats-public-api"],
  }));
  assert.equal(withTg[0], "@amykit/plugin-file-queue");
  assert.equal(withTg[1], "@amykit/plugin-file-store");
  assert.equal(withTg[2], "@amykit/plugin-telegram");
  assert.match(withTg[3], /packages[/\\]project[/\\]src[/\\]index\.ts$/);
  assert.match(withTg[4], /plugins[/\\]camofox-plugin[/\\]src[/\\]index\.ts$/);
  assert.equal(withTg[5], "@amykit/plugin-codex");
  assert.equal(withTg[6], "@amykit/plugin-agent-relay");
  assert.equal(withTg[7], "@amykit/plugin-notify-fanout");
  assert.equal(withTg[8], "@amykit/plugin-serial-engine");
});

test("requiredExternalPlugins includes all Amy stack plugins, file-brief-store, and optional version pin", () => {
  assert.equal(agentPluginPackage("claude-code"), "@amykit/plugin-claude");
  assert.equal(agentPluginPackage("codex"), "@amykit/plugin-codex");
  assert.equal(agentPluginPackage("antigravity"), "@amykit/plugin-antigravity");
  assert.equal(agentPluginPackage("hermes"), "@amykit/plugin-hermes-agent");
  const pkgs = requiredExternalPlugins({ agent: "claude-code", useTelegram: false });
  for (const expected of [
    "@amykit/plugin-file-queue",
    "@amykit/plugin-file-store",
    "@amykit/plugin-file-brief-store",
    "@amykit/plugin-claude",
    "@amykit/plugin-agent-relay",
    "@amykit/plugin-notify-fanout",
    "@amykit/plugin-serial-engine",
  ]) {
    assert.ok(pkgs.includes(expected), `Expected ${expected} in requiredExternalPlugins`);
  }
  assert.ok(!pkgs.includes("@amykit/plugin-telegram"));

  const withTg = requiredExternalPlugins({ agent: "claude-code", useTelegram: true });
  assert.ok(withTg.includes("@amykit/plugin-telegram"));
});

test("installAmyPlugins skips already installed packages and installs missing ones", async () => {
  const amyDir = await mkdtemp(join(tmpdir(), "career-amy-plugins-"));
  try {
    const existingPkg = join(amyDir, "plugins", "node_modules", "@amykit", "plugin-claude");
    await mkdir(existingPkg, { recursive: true });
    await writeFile(join(existingPkg, "package.json"), '{"name":"@amykit/plugin-claude"}\n');

    const calls: { dir: string; missing: readonly string[] }[] = [];
    const result = await installAmyPlugins(
      amyDir,
      ["@amykit/plugin-claude", "@amykit/plugin-telegram"],
      (dir, missing) => { calls.push({ dir, missing }); },
    );
    assert.deepEqual(result.skipped, ["@amykit/plugin-claude"]);
    assert.deepEqual(result.installed, ["@amykit/plugin-telegram"]);
    assert.equal(result.error, undefined);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].missing, ["@amykit/plugin-telegram"]);
  } finally {
    await rm(amyDir, { recursive: true, force: true });
  }
});

test("quality gate: every setting emitted by setup.ts is declared in workflow configSchema", () => {
  const snippet = renderAmyProfileSnippet({
    dataDir: "/tmp/.career",
    baseResume: "/tmp/.career/master-resume/base-resume-current.pdf",
    candidateLocation: "Lisbon, Portugal",
    agent: "claude-code",
    useTelegram: true,
    telegramOperatorId: "12345",
    discoverySources: ["ats-public-api"],
  });
  const settingsBlock = snippet.match(/ {4}settings:\n([\s\S]*?)(?:\n\n|\nplugins:|$)/)?.[1] ?? "";
  const emittedKeys = settingsBlock
    .split("\n")
    .map((line) => /^ {6}([a-zA-Z0-9_.]+):/.exec(line)?.[1])
    .filter((key): key is string => Boolean(key));
  assert.ok(emittedKeys.length > 0, "Expected setup.ts to emit workflow settings");
  const schemaKeys = new Set(Object.keys(plugin.configSchema ?? {}));
  for (const key of emittedKeys) {
    assert.ok(schemaKeys.has(key), `setup.ts emitted setting '${key}' which is not declared in workflow configSchema`);
  }
});

test("steps prompts and submit.ts use resolved dataDir instead of hardcoded career-search/", async () => {
  const dir = await mkdtemp(join(tmpdir(), "career-submit-"));
  try {
    const prompt = renderStepPrompt("availability", dir);
    assert.ok(prompt.includes(`${dir}/market_research.csv`));
    assert.ok(!prompt.includes("career-search/"));

    const appDir = join(dir, "applications", "acme-eng-mr-001");
    await mkdir(appDir, { recursive: true });
    await writeFile(join(appDir, "README.md"), "# Acme\n");
    const amyConfig = join(dir, "config.yaml");
    await writeFile(amyConfig, `workflows:\n  career:\n    settings:\n      dataDir: ${JSON.stringify(dir)}\n`);

    const resolved = await resolveSubmitDataDir("acme-eng-mr-001", amyConfig);
    assert.equal(resolved, dir);
    const saved = await recordManualSubmission(resolved, "acme-eng-mr-001", "2026-12-27T12:00:00Z");
    assert.equal(await readFile(saved, "utf8"), "2026-12-27T12:00:00Z\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
