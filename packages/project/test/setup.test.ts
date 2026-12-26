import { addCompaniesToCareerBank, importBaseResume, initializeDataDir, parseDiscoverySelection, renderAmyProfileSnippet, saveAmyEnvVar, upsertAmyConfig } from "../src/setup.ts";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { join } from "node:path";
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

test("renderAmyProfileSnippet bundles camofox-plugin and respects optional plugins", () => {
  const snippet = renderAmyProfileSnippet({
    dataDir: "/tmp/.career",
    candidateLocation: "Remote",
    agent: "claude-code",
    useTelegram: false,
    discoverySources: ["ats-public-api"],
  });
  assert.match(snippet, /camofox-plugin/);
  assert.doesNotMatch(snippet, /plugin-telegram/);
  assert.doesNotMatch(snippet, /plugin-codex/);
  assert.match(snippet, /dataDir:/);
});
