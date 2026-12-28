import {
  appendDiscoveredJobs, assertDiscoverySources, createPoliteLimiter,
  discoverJobsFromCareerBank, jobContentHash, parseCareerBank,
} from "../src/discovery.ts";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { join } from "node:path";
import { selectedApplications } from "../src/applications.ts";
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

test("discoverJobsFromCareerBank fetches public ATS boards, writes CSV, and respects limit", async () => {
  const dir = await mkdtemp(join(tmpdir(), "career-bank-discovery-"));
  try {
    await writeFile(
      join(dir, "career-bank.yaml"),
      [
        "companies:",
        '  - name: "stripe"',
        '    careersUrl: "https://jobs.ashbyhq.com/stripe"',
        "    connector: ats-public-api",
      ].join("\n") + "\n",
    );
    const fakeFetch: typeof fetch = async () => new Response(JSON.stringify({
      jobs: [
        { title: "Staff Engineer", jobUrl: "https://jobs.ashbyhq.com/stripe/1", descriptionPlain: "Build payments" },
        { title: "Frontend Engineer", jobUrl: "https://jobs.ashbyhq.com/stripe/2", descriptionPlain: "Build UI" },
      ],
    }), { status: 200 });

    const ids = await discoverJobsFromCareerBank(dir, { sources: ["ats-public-api"], limit: 1, fetchImpl: fakeFetch });
    assert.deepEqual(ids, ["MR-001"]);
    const selected = await selectedApplications(dir, ids);
    assert.equal(selected[0]?.listing?.company, "stripe");
    assert.equal(selected[0]?.listing?.title, "Staff Engineer");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("selectedApplications accepts legacy role column in market_research.csv", async () => {
  const dir = await mkdtemp(join(tmpdir(), "career-role-csv-"));
  try {
    await writeFile(
      join(dir, "market_research.csv"),
      "research_id,company,role,url,content_hash,status,discovered_at\nMR-001,Acme,Backend Engineer,https://boards.greenhouse.io/acme/jobs/1,abc,NEW,2026-01-01T00:00:00Z\n",
    );
    const selected = await selectedApplications(dir, ["MR-001"]);
    assert.equal(selected[0]?.listing?.title, "Backend Engineer");
    assert.deepEqual(parseCareerBank("companies:\n  - name: Acme\n    careersUrl: https://boards.greenhouse.io/acme\n"), [
      { name: "Acme", careersUrl: "https://boards.greenhouse.io/acme", connector: "ats-public-api" },
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
