import { appendDiscoveredJobs, assertDiscoverySources, createPoliteLimiter, jobContentHash } from "../src/discovery.ts";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { tmpdir } from "node:os";

test("createPoliteLimiter enforces per-host delay", async () => {
  const limit = createPoliteLimiter(15);
  const start = Date.now();
  await limit("https://jobs.ashbyhq.com/acme/1");
  await limit("https://jobs.ashbyhq.com/acme/2");
  assert.ok(Date.now() - start >= 10);
});

test("assertDiscoverySources requires at least one optional connector", () => {
  assert.throws(() => assertDiscoverySources({ sources: [] }), /at least 1/);
  assert.doesNotThrow(() => assertDiscoverySources({ sources: ["ats-public-api"] }));
});

test("appendDiscoveredJobs is idempotent via content hash and preserves existing rows", async () => {
  const dir = await mkdtemp(join(tmpdir(), "career-discovery-"));
  try {
    const job = {
      company: "Acme",
      role: "Product Engineer",
      url: "https://jobs.ashbyhq.com/acme/123",
      description: "Build TypeScript web apps.",
    };
    assert.equal(await appendDiscoveredJobs(dir, [job]), 1);
    assert.equal(await appendDiscoveredJobs(dir, [{ ...job, url: "https://jobs.ashbyhq.com/acme/456" }]), 0);

    const csv = await readFile(join(dir, "market_research.csv"), "utf8");
    assert.match(csv, new RegExp(jobContentHash(job)));
    assert.equal(csv.trim().split("\n").length, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
