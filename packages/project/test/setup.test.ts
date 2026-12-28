import {
  addCompaniesToCareerBank, agentPluginPackage, importBaseResume, initializeDataDir,
  installAmyPlugins, parseDiscoverySelection, renderAmyProfileSnippet,
  requiredExternalPlugins, saveAmyEnvVar, upsertAmyConfig,
} from "../src/setup.ts";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { join } from "node:path";
import { plugin } from "../src/index.ts";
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
  assert.deepEqual(parseDiscoverySelection("1, 2, 6"), ["ats-public-api", "camofox", "jobspy"]);
  assert.deepEqual(parseDiscoverySelection("firecrawl, 1"), ["firecrawl", "ats-public-api"]);
});

test("upsertAmyConfig replaces managed block cleanly on re-run", () => {
  const first = upsertAmyConfig("existing: true\n", "workflows:\n  career:\n    v: 1\n");
  const second = upsertAmyConfig(first, "workflows:\n  career:\n    v: 2\n");
  assert.match(second, /existing: true/);
  assert.match(second, /v: 2/);
  assert.doesNotMatch(second, /v: 1/);
});

test("renderAmyProfileSnippet includes core Amy plugins, agent plugin, camofox, and optional telegram", () => {
  const snippet = renderAmyProfileSnippet({
    dataDir: "/tmp/.career",
    candidateLocation: "Remote",
    agent: "claude-code",
    useTelegram: false,
    discoverySources: ["ats-public-api"],
  });
  assert.match(snippet, /packages\/project\/src\/index\.ts/);
  assert.match(snippet, /@amykit\/plugin-file-queue/);
  assert.match(snippet, /@amykit\/plugin-file-store/);
  assert.match(snippet, /@amykit\/plugin-serial-engine/);
  assert.match(snippet, /@amykit\/plugin-claude/);
  assert.match(snippet, /camofox-plugin/);
  assert.match(snippet, /maxJobsPerRun: 5/);
  assert.doesNotMatch(snippet, /plugin-telegram/);
  assert.doesNotMatch(snippet, /plugin-codex/);
  assert.match(snippet, /dataDir:/);

  const withTelegram = renderAmyProfileSnippet({
    dataDir: "/tmp/.career",
    candidateLocation: "Remote",
    agent: "codex",
    useTelegram: true,
    telegramOperatorId: "12345",
    discoverySources: ["ats-public-api"],
  });
  assert.match(withTelegram, /@amykit\/plugin-codex/);
  assert.match(withTelegram, /@amykit\/plugin-telegram/);
});

test("requiredExternalPlugins maps agents and includes telegram when enabled", () => {
  assert.equal(agentPluginPackage("claude-code"), "@amykit/plugin-claude");
  assert.equal(agentPluginPackage("codex"), "@amykit/plugin-codex");
  assert.equal(agentPluginPackage("antigravity"), "@amykit/plugin-antigravity");
  assert.equal(agentPluginPackage("hermes"), "@amykit/plugin-hermes-agent");
  assert.deepEqual(requiredExternalPlugins({ agent: "claude-code", useTelegram: false }), ["@amykit/plugin-claude"]);
  assert.deepEqual(
    requiredExternalPlugins({ agent: "claude-code", useTelegram: true }),
    ["@amykit/plugin-claude", "@amykit/plugin-telegram"],
  );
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
