import { addCompaniesToCareerBank, initializeDataDir } from "../src/setup.ts";
import {
  appendDiscoveredJobs, assertDiscoverySources, canonicalJobUrl, createPoliteLimiter,
  discoverJobsFromCareerBank, discoverJobsReport, jobContentHash, parseCareerBank, roundRobinJobs,
} from "../src/discovery.ts";
import { ensureMarketProfile, evaluateLocationFit, prefilterJob } from "../src/market-profile.ts";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { prepareApplication, selectedApplications } from "../src/applications.ts";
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

    const ids = await discoverJobsFromCareerBank(dir, { sources: ["ats-public-api"], limit: 1, fetchImpl: fakeFetch, minDelayMs: 0 });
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

test("handles titles with commas, quotes, and accents via parseCsv without column shifting", async () => {
  const dir = await mkdtemp(join(tmpdir(), "career-csv-commas-"));
  try {
    const added = await appendDiscoveredJobs(dir, [
      {
        company: 'Café, Inc. "Brasil"',
        role: "Senior Engineer, Platform & APIs — São Paulo",
        url: "https://boards.greenhouse.io/cafe/jobs/101?utm_source=test",
        description: "Build distributed APIs.",
      },
    ]);
    assert.equal(added, 1);
    assert.equal(canonicalJobUrl("https://boards.greenhouse.io/cafe/jobs/101/?utm_source=x#top"), "https://boards.greenhouse.io/cafe/jobs/101");

    const selected = await selectedApplications(dir, ["MR-001"]);
    assert.equal(selected[0]?.listing?.company, 'Café, Inc. "Brasil"');
    assert.equal(selected[0]?.listing?.title, "Senior Engineer, Platform & APIs — São Paulo");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("distributes jobs round-robin across companies, fetches new jobs on second run, detects embedded ATS, and reports failed sites", async () => {
  const dir = await mkdtemp(join(tmpdir(), "career-round-robin-"));
  try {
    await writeFile(
      join(dir, "career-bank.yaml"),
      [
        "companies:",
        '  - name: "Alpha"',
        '    careersUrl: "https://careers.alpha.example/jobs"',
        "    connector: camofox",
        '  - name: "Beta"',
        '    careersUrl: "https://apply.workable.com/beta/"',
        "    connector: ats-public-api",
        '  - name: "Broken"',
        '    careersUrl: "https://down.example/careers"',
        "    connector: camofox",
      ].join("\n") + "\n",
    );

    const requestedUrls: string[] = [];
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === "https://careers.alpha.example/jobs") {
        return new Response('<a href="https://boards.greenhouse.io/alpha">Open roles</a>', { status: 200 });
      }
      if (url === "https://boards-api.greenhouse.io/v1/boards/alpha/jobs?content=true") {
        return new Response(JSON.stringify({
          jobs: [
            { title: "Nurse Practitioner", absolute_url: "https://boards.greenhouse.io/alpha/jobs/1", content: "Clinical care" },
            { title: "Nurse Practitioner", absolute_url: "https://boards.greenhouse.io/alpha/jobs/2", content: "ICU care" },
          ],
        }), { status: 200 });
      }
      if (url === "https://apply.workable.com/api/v3/accounts/beta/jobs") {
        return new Response(JSON.stringify({
          results: [
            { title: "Product Designer", shortcode: "ABC1", location: { city: "Berlin", country: "Germany" }, remote: true },
            { title: "Design Lead", shortcode: "ABC2", location: { city: "Berlin", country: "Germany" }, remote: false },
          ],
        }), { status: 200 });
      }
      return new Response("Service Unavailable", { status: 503 });
    };

    const first = await discoverJobsReport(dir, { limit: 2, fetchImpl: fakeFetch, minDelayMs: 0 });
    assert.equal(first.added, 2);
    assert.equal(first.warnings.length, 1);
    assert.equal(first.warnings[0]?.company, "Broken");
    assert.match(first.warnings[0]?.reason ?? "", /503/);
    assert.ok(requestedUrls.includes("https://boards-api.greenhouse.io/v1/boards/alpha/jobs?content=true"));

    const second = await discoverJobsReport(dir, { limit: 2, fetchImpl: fakeFetch, minDelayMs: 0 });
    assert.equal(second.added, 2, "Second run should discover the next 2 unseen jobs instead of repeating the first 2");

    const rr = roundRobinJobs(new Map([
      ["A", [{ company: "A", role: "1", url: "https://a/1", description: "1" }, { company: "A", role: "2", url: "https://a/2", description: "2" }]],
      ["B", [{ company: "B", role: "1", url: "https://b/1", description: "1" }]],
    ]), 3);
    assert.deepEqual(rr.map((j) => `${j.company}:${j.role}`), ["A:1", "B:1", "A:2"]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("E2E: setup -> market-profile -> discovery -> cheap prefilter -> CSV -> application folder for two different professions and countries", async () => {
  const scenarios = [
    {
      cv: "# Maria Silva\nEnfermeira de Terapia Intensiva | Lisboa, Portugal\nExperiência em UTI, triagem clínica, gestão hospitalar e cuidados intensivos.",
      location: "Lisboa, Portugal",
      companyUrl: "https://jobs.ashbyhq.com/saudeplus",
      jobs: [
        { title: "Enfermeira UTI", jobUrl: "https://jobs.ashbyhq.com/saudeplus/1", descriptionPlain: "Cuidados intensivos e triagem clínica em Lisboa", location: "Lisboa, Portugal" },
        { title: "Account Executive", jobUrl: "https://jobs.ashbyhq.com/saudeplus/2", descriptionPlain: "Enterprise SaaS sales", location: "On-site, Tokyo" },
      ],
      expectedTitle: "Enfermeira UTI",
    },
    {
      cv: "# Carlos Souza\nData Engineer | São Paulo, Brazil\nPython, Spark, SQL, Snowflake, ETL pipelines, dbt.",
      location: "São Paulo, Brazil",
      companyUrl: "https://jobs.ashbyhq.com/dataco",
      jobs: [
        { title: "Senior Data Engineer", jobUrl: "https://jobs.ashbyhq.com/dataco/1", descriptionPlain: "Build Python and Snowflake ETL pipelines", location: "Worldwide" },
        { title: "Staff Data Engineer", jobUrl: "https://jobs.ashbyhq.com/dataco/2", descriptionPlain: "Python and Spark", location: "Remote - US Only" },
      ],
      expectedTitle: "Senior Data Engineer",
    },
  ];

  for (const s of scenarios) {
    const dir = await mkdtemp(join(tmpdir(), "career-e2e-"));
    try {
      await initializeDataDir(dir);
      await writeFile(join(dir, "master-resume", "base-resume-current.md"), s.cv);
      await addCompaniesToCareerBank(dir, s.companyUrl);

      const profile1 = await ensureMarketProfile(dir, s.location);
      const profileMd = await readFile(join(dir, "market-profile.md"), "utf8");
      assert.match(profileMd, new RegExp(profile1.cvSha256));

      // Updating CV regenerates market-profile.md with a new hash.
      await writeFile(join(dir, "master-resume", "base-resume-current.md"), `${s.cv}\nUpdated skill.`);
      const profile2 = await ensureMarketProfile(dir, s.location);
      assert.notEqual(profile2.cvSha256, profile1.cvSha256);

      // Ambiguous locations are never silently dropped.
      assert.equal(evaluateLocationFit("EMEA / Flexible", s.location).compatible, true);

      const fakeFetch: typeof fetch = async () => new Response(JSON.stringify({ jobs: s.jobs }), { status: 200 });
      const report = await discoverJobsReport(dir, {
        sources: ["ats-public-api"],
        limit: 5,
        fetchImpl: fakeFetch,
        minDelayMs: 0,
        filterJob: (job) => prefilterJob(job, profile2),
      });
      assert.equal(report.ids.length, 1);
      const selected = await selectedApplications(dir, report.ids);
      assert.equal(selected[0]?.listing?.title, s.expectedTitle);
      await prepareApplication(dir, selected[0]);
      const readme = await readFile(join(dir, "applications", selected[0].slug, "README.md"), "utf8");
      assert.match(readme, new RegExp(s.expectedTitle));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});
