import { initializeDataDir, renderAmyProfileSnippet } from "../src/setup.ts";
import { mkdtemp, readFile, rm } from "node:fs/promises";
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
