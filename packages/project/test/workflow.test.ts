import { type Announcement, type Conversation, type Harness, type Plugin, type Reply, mount, withDiagramBeside } from "@amykit/core";
import { type TestContext, test } from "node:test";
import { type TickResult, plugin as serial } from "@amykit/plugin-serial-engine";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import type { ApplicationRecord } from "../src/decide.ts";
import { FileQueue } from "@amykit/plugin-file-queue";
import assert from "node:assert/strict";
import { digest } from "../src/artifacts.ts";
import { join } from "node:path";
import { plugin } from "../src/index.ts";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";

const slug = "fixture-job";
const description = "Production TypeScript experience is required.";
const location = "São Paulo, Brazil";
const basePath = "career-search/master-resume/base-resume-current.md";
const leverId = "997bff7b-abcc-4427-bed8-13e57c375bd1";
const leverUrl = `https://jobs.lever.co/fixture/${leverId}`;

type Options = {
  availability?: string;
  browserEvidence?: string;
  omitDescription?: boolean;
  invalidEvaluationOnce?: boolean;
  selectById?: boolean;
  missingApplication?: boolean;
  questions?: boolean;
  submitted?: boolean;
  rejectProof?: boolean;
  failProof?: boolean;
  proofRetryAfterMs?: number;
  maxItemAttempts?: number;
  maxRevisions?: number;
  baseResume?: string;
  mutateDuringReview?: boolean;
  chat?: boolean;
  checkInterviewPrompts?: boolean;
  uploads?: true;
  asks?: true;
};

async function fixture(t: TestContext, options: Options = {}) {
  const root = await mkdtemp(join(tmpdir(), "career-workflow-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workId = options.missingApplication ? "fixture-job-mr-001" : slug;
  const directory = join(root, "career-search/applications", workId);
  const profile = join(root, "career-search/master-resume");
  if (!options.missingApplication) await mkdir(directory, { recursive: true });
  await mkdir(profile, { recursive: true });
  await writeFile(join(root, ".env"), "ATS_API_KEY=fixture\n");
  await writeFile(join(root, basePath), "Built TypeScript services.\n");
  await writeFile(join(profile, "master_resume.md"), "Master profile\n");
  await writeFile(join(profile, "evidence_bank.csv"), "id,claim\nE1,TypeScript\n");
  if (options.baseResume) await writeFile(join(root, options.baseResume), "Configured baseline.\n");
  const listing = "- Pesquisa · `MR-001`\n- [Vaga original](https://example.net/jobs/456/)\n";
  if (!options.missingApplication) await writeFile(join(directory, "README.md"), listing);
  if (options.selectById) {
    await writeFile(join(root, "career-search/market_research.csv"),
      '\uFEFFresearch_id,company,title,url,notes\r\nMR-001,Fixture,Job,https://example.net/jobs/456/,"note, with ""quotes""\nand a newline"\r\n');
  }
  if (options.submitted) {
    const previous = join(root, "career-search/applications/another-slug");
    await mkdir(previous);
    await writeFile(join(previous, "README.md"), listing + "\n## Envios\n\n| 2026-11-01 | enviado |\n");
  }
  const issued: string[] = [];
  const evaluated: string[][] = [];
  const events: string[] = [];
  const replies: Reply[] = [];
  const deliveries: { thread: string; text: string; files: string[]; askId?: string }[] = [];
  const availabilityResult = (prompt: string) =>
    options.browserEvidence && prompt.includes(options.browserEvidence) ? "OPEN_ELIGIBLE" : options.availability;
  const conversation: Conversation & { uploads?: true } = {
    uploads: options.uploads,
    asks: options.asks,
    known: async () => undefined,
    open: async () => ({ id: "fixture-thread" }),
    post: async (thread, { text, files, ask }) => {
      if (files) deliveries.push({ thread: thread.id, text, files, ...(ask ? { askId: ask.id } : {}) });
      else events.push(text);
      return "fixture-post";
    },
    replies: async () => replies,
  };
  const agent: Harness = {
    name: "fixture",
    async ask(prompt, _cwd, context) {
      const step = context?.step ?? "";
      issued.push(step);
      checkInterviewPrompt(options.checkInterviewPrompts, step, prompt);
      const file = (name: string, contents: string | Buffer) => writeFile(join(directory, name), contents);
      let text = "OK";
      switch (step) {
        case "availability":
          assert.match(prompt, new RegExp(location));
          text = await fixtureAvailability(file, availabilityResult(prompt), options.omitDescription);
          break;
        case "archive-description":
          await file("job-description.txt", description);
          break;
        case "gap":
          await file("gap-analysis.md", "Gap report\n");
          break;
        case "clarify":
          await assertConfirmedAnswers(directory, prompt);
          await writeFile(join(profile, "evidence_bank.csv"), "id,claim\nE1,TypeScript\nE2,confirmed fact\n");
          await writeFile(join(profile, "master_resume.md"), "Master profile with confirmed fact [E2]\n");
          await writeFile(join(root, basePath), "Built TypeScript services with confirmed fact.\n");
          await file("clarification.md", "E2 confirmed\n");
          break;
        case "tailor":
          if (issued.filter((item) => item === "tailor").length > 1) events.push(prompt);
          await file("resume.md", "Built TypeScript services.\n");
          await file("resume.pdf", pdf("Built TypeScript services."));
          break;
        case "proof":
          return fixtureProof(directory, file, prompt, options);
        case "review":
          events.push(prompt);
          await fixtureReview(file, prompt, options.mutateDuringReview);
          break;
        default:
          assert.fail(`Unexpected step ${step}`);
      }
      const reply = step === "clarify" ? "Os arquivos do perfil foram atualizados." : `Etapa concluída.\n\n**RESULT: ${text}**`;
      return { text: reply, run: { output: reply, outcome: "completed", harness: "fixture", model: "fixture", costSource: "unknown", durationMs: 0 } };
    },
  };

  t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (url === `https://api.lever.co/v0/postings/fixture/${leverId}?mode=json`) {
      return Response.json({ id: leverId, hostedUrl: leverUrl, applyUrl: `${leverUrl}/apply`, text: "Fixture job",
        descriptionPlain: description, lists: [{ text: "Responsibilities", content: "<li>Build APIs &amp; integrations.</li>" }],
        additionalPlain: "Remote from Brazil." });
    }
    const payload = JSON.parse(String(init?.body));
    const data = JSON.parse(payload.messages[1].content.split("\n").at(-1));
    const firstEvaluation = data.resumePages && evaluated.length === 0;
    const output = data.jobDescription
      ? { criteria: [{
        id: "typescript", description, sourceQuote: description,
        priority: "required", category: "technical_skill", keywords: ["TypeScript"],
      }] }
      : { evaluations: [{
        criterionId: "typescript",
        ...(options.uploads && !firstEvaluation
          ? { status: "met", evidence: [{ source: "resume", quote: "Built TypeScript services.", page: 1 }] }
          : { status: "unknown", evidence: [] }),
        explanation: "Fixture.",
      }] };
    if (data.resumePages) evaluated.push(data.resumePages.map((page: { text: string }) => page.text));
    if (options.invalidEvaluationOnce && firstEvaluation) return fixtureModelResponse({ evaluations: [] });
    return fixtureModelResponse(output);
  });

  const records = new Map<string, ApplicationRecord>();
  const queue = new FileQueue(join(root, "queue"));
  const ports: Plugin = {
    name: "fixture",
    register(registry) {
      registry.queue(queue);
      registry.store({
        all: () => [...records.values()],
        save: (record: ApplicationRecord) => { records.set(record.id, structuredClone(record)); },
        load: (id) => records.get(id) ?? null,
      });
      registry.port("agent", agent);
      if (options.browserEvidence) {
        registry.port("careerBrowser", {
          async availability(readme: string) {
            assert.match(readme, /https:\/\/example.net\/jobs\/456/);
            issued.push("browser");
            return options.browserEvidence;
          },
        });
      }
      if (options.chat) registry.port("conversation", conversation);
      registry.port("notifier", { announce: async ({ text }: Announcement) => { events.push(text); } });
    },
  };
  const drawn = withDiagramBeside(plugin, new URL("../src/index.ts", import.meta.url));
  const now = new Date("2026-11-26T18:00:00Z");

  async function mountEngine(applications: string[]) {
    const mounted = await mount([ports, drawn, serial], {
      [drawn.name]: {
        applications, repository: root, candidateLocation: location,
        ...(options.baseResume ? { baseResume: options.baseResume } : {}),
        policy: { maxRevisions: options.maxRevisions ?? 2 },
      },
      [serial.name]: { retryDelayMs: 0, ...(options.maxItemAttempts ? { maxItemAttempts: options.maxItemAttempts } : {}) },
    }, {
      now: () => now,
      paths: { state: root },
      runner: { run: async () => ({ ok: true, exitCode: 0, stdout: "", stderr: "" }) },
    });
    assert(mounted.ok, mounted.ok ? "" : mounted.problems.join("\n"));
    assert(mounted.mounted.engine);
    return mounted.mounted.engine;
  }

  let engine = await mountEngine([options.selectById ? "MR-001" : slug]);

  async function select(applications: string[]) {
    engine = await mountEngine(applications);
  }

  await engine.discover();

  const state = () => records.get(workId)?.state;
  const tick = async () => {
    queue.promote(workId, now);
    return await engine.tick() as TickResult;
  };

  async function reach(target: string) {
    for (let index = 0; index < 35 && state() !== target; index++) {
      const result = await tick();
      assert.equal(result.kind, "worked", JSON.stringify(result));
    }
    assert.equal(state(), target);
  }

  const read = (name: string) => readFile(join(directory, name), "utf8");
  const write = (name: string, contents: string | Buffer) => writeFile(join(directory, name), contents);

  async function feedback(target: "resume" | "screening", value: string) {
    await write("review-feedback.json", JSON.stringify({ review: (await read("review.sha256")).trim(), target, text: value }));
  }

  const tickDue = () => engine.tick() as Promise<TickResult>;
  const advanceTime = (ms: number) => now.setTime(now.getTime() + ms);
  const proofAttempts = () => records.get(workId)?.attempts?.PROVE ?? 0;
  return { directory, profile, select, discover: () => engine.discover(), state, tick, tickDue, reach, read, write, feedback, issued, evaluated, events, replies, deliveries, advanceTime, proofAttempts };
}

async function assertConfirmedAnswers(directory: string, prompt: string): Promise<void> {
  const name = prompt.includes("use escalation-answers.md") ? "escalation-answers.md" : "candidate-answers.md";
  assert.match(await readFile(join(directory, name), "utf8"), /confirmed fact/);
}

function fixtureModelResponse(output: unknown): Response {
  return Response.json({ model: "fixture", choices: [{ message: { content: JSON.stringify(output) } }] });
}

async function fixtureReview(
  write: (name: string, contents: string | Buffer) => Promise<void>,
  prompt: string,
  mutateDuringReview?: boolean,
): Promise<void> {
  if (mutateDuringReview) await write("resume.pdf", pdf("Changed PDF"));
  await write("application-review.md", `Screening answers ${prompt.match(/SHA-256: ([0-9a-f]{64})/)?.[1]}\n`);
}

type WriteFixture = (name: string, contents: string) => Promise<void>;

async function fixtureProof(directory: string, write: WriteFixture, prompt: string, options: Options) {
  assert.match(prompt, new RegExp(digest(await readFile(join(directory, "resume.pdf")))));
  assert.match(prompt, options.uploads
    ? /typescript \(required\): unknown → met/
    : /typescript \(required\): unknown → unknown/);
  const run = { harness: "fixture", model: "fixture", costSource: "unknown" as const, durationMs: 0 };
  if (options.failProof) {
    return { text: "", run: { ...run, output: "", outcome: "failed" as const } };
  }
  if (options.proofRetryAfterMs !== undefined) {
    return { text: "", run: { ...run, output: "", outcome: "rate-limited" as const, retryAfterMs: options.proofRetryAfterMs } };
  }

  await write("proof-review.md", `Factual review ${prompt.match(/SHA-256: ([0-9a-f]{64})/)?.[1]}\n`);
  const questions = options.questions && prompt.includes("RESULT: seguido de um destes valores: PASS, REVISE, QUESTIONS");
  if (questions) await write("candidate-questions.json", JSON.stringify([
    { kind: "required", criterionId: "typescript", text: "Qual resultado?" },
  ]));
  const text = `**RESULT: ${questions ? "QUESTIONS" : options.rejectProof ? "REVISE" : "PASS"}**`;
  return { text, run: { ...run, output: text, outcome: "completed" as const } };
}

async function fixtureAvailability(write: WriteFixture, status = "OPEN_ELIGIBLE", omitDescription = false): Promise<string> {
  await write("availability.md", status);
  if (status === "OPEN_ELIGIBLE" && !omitDescription) await write("job-description.txt", description);
  return status;
}

function pdf(text: string): Buffer {
  const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let document = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = document.length;
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const start = document.length;
  const index = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  return Buffer.from(document + `xref\n0 6\n0000000000 65535 f \n${index}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
}

for (const [availability, end] of [["CLOSED", "CLOSED"], ["OPEN_INELIGIBLE", "INELIGIBLE"]]) {
  test(`${availability} blocks evaluation`, async (t) => {
    const world = await fixture(t, { availability });
    await world.reach(end);
    assert.deepEqual(world.issued, ["availability"]);
    assert.deepEqual(world.evaluated, []);
  });
}

for (const availability of ["UNKNOWN", "OPEN_ELIGIBILITY_UNKNOWN"]) {
  test(`${availability} stays in BRIEF`, async (t) => {
    const world = await fixture(t, { availability });
    await world.tick();
    const result = await world.tick();
    assert.equal(result.kind === "worked" && result.plan, "wait");
    assert.equal(world.state(), "BRIEF");
    assert.deepEqual(world.issued, ["availability"]);
    assert.deepEqual(world.evaluated, []);
  });
}

test("retries an invalid ATS judgment before advancing the workflow", async (t) => {
  const world = await fixture(t, { invalidEvaluationOnce: true });
  await world.reach("GAP_ANALYSIS");
  assert.equal(world.evaluated.length, 2);
  assert.deepEqual(world.evaluated[0], world.evaluated[1]);
});

test("archives the official description automatically when the availability step omits it", async (t) => {
  const world = await fixture(t, { omitDescription: true });
  await world.reach("BASELINE");
  assert.deepEqual(world.issued, ["availability", "archive-description"]);
  assert.equal(await world.read("job-description.txt"), description);
  assert.ok(await world.read("frozen-inputs.json"));
});

test("archives the complete Lever description before freezing criteria when the agent cannot open the posting", async (t) => {
  const world = await fixture(t, { omitDescription: true });
  await world.write("README.md", `[Vaga original](${leverUrl}/apply)\n`);
  await world.reach("BASELINE");
  assert.deepEqual(world.issued, ["availability"]);
  const archived = await world.read("job-description.txt");
  assert.equal(archived, `Fixture job\n\n${description}\n\nResponsibilities\n- Build APIs & integrations.\n\nRemote from Brazil.\n`);
  assert.equal(JSON.parse(await world.read("frozen-inputs.json")).descriptionSha256, digest(archived));
});

test("creates a missing application from a CSV ID and preserves it on rediscovery", async (t) => {
  const world = await fixture(t, { selectById: true, missingApplication: true });
  const original = await world.read("README.md");
  assert.match(original, /# Fixture — Job/);
  assert.match(original, /Pesquisa · `MR-001`/);
  assert.match(original, /https:\/\/example.net\/jobs\/456\//);
  await world.write("README.md", original + "\nCandidate note\n");
  await world.discover();
  assert.equal(await world.read("README.md"), original + "\nCandidate note\n");
  await world.reach("BASELINE");
});

test("selecting a CSV ID reuses an existing application slug", async (t) => {
  const world = await fixture(t, { selectById: true });
  await world.reach("BASELINE");
  assert.match(await world.read("README.md"), /^- Pesquisa/);
});

test("settles a submitted approval after the operator selects a different application", async (t) => {
  const world = await fixture(t);
  await world.reach("APPROVAL");
  await world.write("README.md", (await world.read("README.md")) + "\n- Etapa atual · CV enviado\n");
  await rm(join(world.directory, "resume.pdf"));
  await world.select(["another-job"]);
  const issued = [...world.issued];
  await world.reach("SUBMITTED");
  assert.equal((await world.tick()).kind, "worked");
  assert.deepEqual(world.issued, issued);
});

test("removes deselected pending work from the queue and resumes it when selected again", async (t) => {
  const world = await fixture(t);
  await world.reach("BASELINE");
  await world.select([]);
  const dropped = await world.tick();
  assert.equal(dropped.kind === "worked" && dropped.plan, "settled");
  assert.equal(world.state(), "BASELINE");
  assert.equal((await world.tick()).kind, "idle");
  await world.select([slug]);
  await world.discover();
  await world.reach("GAP_ANALYSIS");
});

test("detects a submitted position even under a different slug", async (t) => {
  const world = await fixture(t, { submitted: true });
  await world.reach("SUBMITTED");
  assert.deepEqual(world.issued, []);
});

test("a rate-limited proof stays queued until the harness delay elapses without spending attempts", async (t) => {
  const options: Options = { proofRetryAfterMs: 120_000, maxItemAttempts: 1 };
  const world = await fixture(t, options);
  await world.reach("PROVE");
  const deferred = await world.tick();
  assert.equal(deferred.kind === "worked" && deferred.retryAfterMs, 120_000);
  assert.equal(world.proofAttempts(), 0);
  assert.equal(world.state(), "PROVE");
  world.advanceTime(119_999);
  assert.equal((await world.tickDue()).kind, "idle");
  delete options.proofRetryAfterMs;
  world.advanceTime(1);
  assert.equal((await world.tickDue()).kind, "worked");
  await world.reach("APPROVAL");
  assert.equal(world.issued.filter((step) => step === "proof").length, 2);
});

test("restart reconciles a manual submission even after the item left the queue", async (t) => {
  const world = await fixture(t, { failProof: true, maxItemAttempts: 1 });
  await world.reach("PROVE");
  const blocked = await world.tick();
  assert.match(blocked.kind === "failed" ? blocked.error : "", /proof: failed/);
  const issued = [...world.issued];
  assert.equal((await world.tickDue()).kind, "idle");
  await world.write("submitted-at.txt", "2026-11-27T09:00:00-03:00\n");
  await rm(join(world.directory, "resume.pdf"));

  const next = "next-job";
  const nextDirectory = join(world.directory, "..", next);
  await mkdir(nextDirectory);
  for (const file of ["job-description.txt", "availability.md"]) {
    await writeFile(join(nextDirectory, file), await world.read(file));
  }

  await world.select([next]);
  await world.discover();
  await world.discover();
  const reconciled = await world.tickDue();
  assert.equal(reconciled.kind === "worked" && reconciled.to, "SUBMITTED");
  assert.equal(world.state(), "SUBMITTED");
  assert.deepEqual(world.issued, issued);
  const continued = await world.tickDue();
  assert.equal(continued.kind === "worked" && continued.workId, next);
});

test("the manual submission command records evidence offline and preserves the original timestamp", async (t) => {
  const world = await fixture(t);
  const root = join(world.directory, "../../..");
  const source = join(root, "packages/project/src");
  await mkdir(source, { recursive: true });

  for (const file of ["submit.ts", "applications.ts", "artifacts.ts"]) {
    await writeFile(join(source, file), await readFile(new URL(`../src/${file}`, import.meta.url)));
  }

  const submit = (timestamp: string) => spawnSync(process.execPath, [join(source, "submit.ts"), slug, timestamp], {
    cwd: root,
    env: { ...process.env, PATH: "" },
    encoding: "utf8",
  });

  const timestamp = "2026-11-26T23:23:00-03:00";
  const saved = submit(timestamp);
  assert.equal(saved.status, 0, saved.stderr);
  const retried = submit("2026-11-27T09:00:00-03:00");
  assert.equal(retried.status, 0, retried.stderr);
  assert.equal(await world.read("submitted-at.txt"), `${timestamp}\n`);
});

for (const [stage, file] of [["BASELINE", "job-description.txt"], ["PROVE", "frozen-criteria.json"]]) {
  test(`blocks changes to ${file} before ${stage}`, async (t) => {
    const world = await fixture(t);
    await world.reach(stage);
    const count = world.evaluated.length;
    await world.write(file, "Tampered inputs");
    const result = await world.tick();
    assert.match(result.kind === "failed" ? result.error : "", /Integridade do brief/);
    assert.equal(world.evaluated.length, count);
  });
}

test("persists clarification in the current profile and keeps the configurable baseline frozen", async (t) => {
  const world = await fixture(t, { questions: true, baseResume: "alternate.md" });
  await world.reach("CLARIFYING");
  assert.equal(world.evaluated[0]?.[0], "Configured baseline.");
  assert.equal(world.evaluated.length, 2);
  assert.deepEqual(world.issued, ["availability", "gap", "tailor", "proof"]);
  await world.write("candidate-answers.md", "confirmed fact\n");
  await world.reach("TAILORING");
  for (const name of ["base-resume-current.md", "master_resume.md", "evidence_bank.csv"]) {
    assert.match(await readFile(join(world.profile, name), "utf8"), /confirmed fact/);
  }
  assert.equal((await readdir(join(world.profile, "base-resume-versions"))).length, 2);
  assert.equal((await readdir(join(world.profile, "master-resume-versions"))).length, 2);
  assert.equal(await world.read("baseline-resume.md"), "Configured baseline.\n");
  assert.match(await world.read("baseline.json"), new RegExp(digest("Configured baseline.\n")));
  await world.reach("APPROVAL");
  assert.equal(world.issued.filter((step) => step === "clarify").length, 1);
});

test("delivers the reviewed PDF and ATS comparison once, including across remounts", async (t) => {
  const world = await fixture(t, { chat: true, uploads: true });
  await world.reach("APPLICATION_REVIEW");
  assert.equal(world.deliveries.length, 0);
  await world.tick();
  const [delivery] = world.deliveries;
  assert.ok(delivery);
  assert.equal(delivery.thread, "fixture-thread");
  assert.deepEqual(delivery.files, [join(world.directory, "CV_fixture_2026-11-26.pdf")]);
  assert.match(delivery.text, /baseline → PDF\)\nNota geral: 0% → 100%/);
  assert.match(delivery.text, /Diferenciais: n\/d → n\/d/);
  await world.select([slug]);
  await world.reach("APPROVAL");
  await world.tick();
  assert.equal(world.deliveries.length, 1);
});

test("invalidates proof if the PDF is changed after proof, including inside application review", async (t) => {
  const world = await fixture(t, { mutateDuringReview: true });
  await world.reach("APPLICATION_REVIEW");
  const proof = JSON.parse(await world.read("proof.json"));
  assert.equal(proof.evaluatedResumeSha256, digest(pdf("Built TypeScript services.")));
  await world.tick();
  await assert.rejects(world.read("review.sha256"), { code: "ENOENT" });
  await world.reach("TAILORING");
  await assert.rejects(world.read("proof-digests.json"), { code: "ENOENT" });
});

test("treats human resume feedback as reproof and screening feedback as review only", async (t) => {
  const world = await fixture(t);
  await world.reach("APPROVAL");
  const old = await world.read("review.sha256");
  await world.write("approval.sha256", old);
  await world.feedback("screening", "Explain the customer handoff.");
  await world.tick();
  assert.equal(world.state(), "APPLICATION_REVIEW");
  await assert.rejects(world.read("approval.sha256"), { code: "ENOENT" });
  await world.reach("APPROVAL");
  assert.equal(world.evaluated.length, 2);
  assert.notEqual(await world.read("review.sha256"), old);
  assert.match(world.events.at(-1) ?? "", /Explain the customer handoff/);
  await world.feedback("resume", "Make the scope explicit.");
  await world.tick();
  assert.equal(world.state(), "TAILORING");
  await world.reach("APPROVAL");
  assert.equal(world.evaluated.length, 3);
  assert(world.events.some((event) => event.includes("Make the scope explicit")));
});

test("waits on missing or stale approval, invalidates changed PDF, then reaches READY on fresh approval", async (t) => {
  const world = await fixture(t);
  await world.reach("APPROVAL");
  const checkWait = async () => {
    const result = await world.tick();
    assert.equal(result.kind === "worked" && result.plan, "wait");
  };
  await checkWait();
  const old = await world.read("review.sha256");
  await world.write("approval.sha256", old);
  await world.write("resume.pdf", pdf("Different PDF"));
  await world.tick();
  assert.equal(world.state(), "TAILORING");
  await world.reach("APPROVAL");
  await world.write("approval.sha256", old);
  await checkWait();
  await world.write("approval.sha256", await world.read("review.sha256"));
  await world.reach("READY");
  await world.tickDue();
  await world.write("submitted-at.txt", "2026-11-26T23:23:00-03:00\n");
  await world.select([]);
  await world.discover();
  await world.reach("SUBMITTED");
});

test("escalates at the configured automatic revision limit", async (t) => {
  const world = await fixture(t, { rejectProof: true, maxRevisions: 1 });
  await world.reach("ESCALATED");
  assert.equal(world.issued.filter((step) => step === "tailor").length, 2);
  assert.equal(world.issued.filter((step) => step === "proof").length, 2);
  assert.match(await world.read("escalation.md"), /Limite de revisões/);
  assert(world.events.some((event) => event.includes("Limite de revisões")));
});

test("presents the escalated PDF and accepts a decision to send it manually", async (t) => {
  const world = await fixture(t, { rejectProof: true, maxRevisions: 0, chat: true, uploads: true, asks: true });
  await world.reach("ESCALATED");
  await world.tick();
  assert.deepEqual(world.deliveries[0]?.files, ["resume.pdf", "proof-review.md"].map((name) => join(world.directory, name)));
  assert.match(world.deliveries[0]?.text ?? "", /Enviar como está/);
  const ask = world.deliveries[0]?.askId;
  assert(ask);
  const reply = { author: "candidate", at: "2026-11-26T18:00:01Z", text: "", kind: "decision" } as const;
  world.replies.push({ ...reply, files: [], answer: { ask: "older-request", chosen: ["Enviar como está"] } });
  await world.tick();
  assert.equal(world.state(), "ESCALATED");
  world.replies.push({ ...reply, files: [], answer: { ask, chosen: ["Enviar como está"] } });
  await world.reach("READY");
  assert(!world.issued.includes("review"));
});

test("updates confirmed evidence and runs a new proof after escalation", async (t) => {
  const world = await fixture(t, { rejectProof: true, maxRevisions: 0, chat: true, uploads: true, asks: true });
  await world.reach("ESCALATED");
  const report = await world.read("proof-review.md");
  await world.write("proof-review.md", `${report}\n## Perguntas ao candidato\n\n1. Que feedback técnico você pediu?\n2. O que você mudou depois?\n`);
  await world.tick();
  assert(world.events.some((message) => /Que feedback técnico você pediu\?\n2\. O que você mudou depois\?[\s\S]*\/decide/.test(message)));
  const ask = world.deliveries[0]?.askId;
  assert(ask);
  const reply = { author: "candidate", at: "2026-11-26T18:00:01Z", files: [] };
  world.replies.push({ ...reply, text: "", kind: "decision", answer: { ask, chosen: ["Revisar com minhas respostas"] } });
  await world.tick();
  assert.equal(world.state(), "ESCALATED");
  world.replies.push({ ...reply, text: "confirmed fact" });
  await world.tick();
  assert.equal(world.state(), "ESCALATED");
  world.replies.push({ ...reply, text: "", kind: "decision" });
  await world.reach("TAILORING");
  assert.equal(await world.read("escalation-answers.md"), "confirmed fact\n");
  await world.reach("ESCALATED");
  assert.equal(world.issued.filter((step) => step === "proof").length, 2);
});

test("waits for chat confirmation before persisting newly confirmed evidence", async (t) => {
  const world = await fixture(t, { questions: true, chat: true });
  await world.reach("CLARIFYING");
  await world.tick();
  assert.match(world.events.at(-1) ?? "", /Qual resultado/);
  const reply = { author: "candidate", at: "2026-11-26T18:00:01Z", files: [] };
  world.replies.push({ ...reply, text: "confirmed fact" });
  const waiting = await world.tick();
  assert.equal(waiting.kind === "worked" && waiting.plan, "wait");
  await assert.rejects(world.read("candidate-answers.md"), { code: "ENOENT" });
  world.replies.push({ ...reply, text: "", kind: "decision" });
  await world.reach("TAILORING");
  assert.equal(await world.read("candidate-answers.md"), "confirmed fact\n");
  assert.match(await readFile(join(world.profile, "evidence_bank.csv"), "utf8"), /E2,confirmed fact/);
});

test("never posts clarification questions for a PDF replaced after assessment", async (t) => {
  const world = await fixture(t, { questions: true, chat: true });
  await world.reach("PROVE");
  await world.tick();
  assert.match(await world.read("candidate-questions.md"), /^1\. Qual resultado\?/);
  await world.write("resume.pdf", pdf("Replaced after assessment"));
  await world.tick();
  assert.equal(world.state(), "TAILORING");
  assert.deepEqual(world.events, []);
});

test("rejects edited clarification text before posting it", async (t) => {
  const world = await fixture(t, { questions: true, chat: true });
  await world.reach("CLARIFYING");
  await world.write("candidate-questions.md", "1. Unvalidated question\n");
  const result = await world.tick();
  assert.match(result.kind === "failed" ? result.error : "", /perguntas validadas foram alteradas/);
  assert.ok(world.events.every((event) => !event.includes("Unvalidated question")));
});

function checkInterviewPrompt(enabled: boolean | undefined, step: string, prompt: string): void {
  if (!enabled) return;
  if (step === "tailor") assert.match(prompt, /títulos históricos.*evidência mais forte/s);
  if (step === "proof") assert.match(prompt, /queda de nota.*não justifica.*REVISE/s);
}

test("a grounded proof advances to human review with a residual mandatory gap", async (t) => {
  const world = await fixture(t, { checkInterviewPrompts: true });
  await world.reach("TAILORING");
  const legacy = JSON.parse(await world.read("baseline.json"));
  delete legacy.scores.fullMatchPercentage;
  delete legacy.keywordDiscoverability;
  await world.write("baseline.json", JSON.stringify(legacy));
  await world.reach("APPROVAL");
  const proof = JSON.parse(await world.read("proof.json"));
  assert.equal(proof.scores.overall, 0);
  assert.deepEqual(proof.requiredCriteriaWithInsufficientEvidence, ["typescript"]);
  assert.equal(world.issued.filter((step) => step === "tailor").length, 1);
});

test("BRIEF advances when the browser confirms a posting after an inconclusive check", async (t) => {
  const flow = await fixture(t, { availability: "UNKNOWN", browserEvidence: "Rendered form accepts candidates in Brazil." });
  await flow.reach("BASELINE");
  assert.deepEqual(flow.issued, ["availability", "browser", "availability"]);
});

test("BRIEF preserves a definitive result without invoking the browser", async (t) => {
  const flow = await fixture(t, { availability: "CLOSED", browserEvidence: "Rendered old form." });
  await flow.reach("CLOSED");
  assert.deepEqual(flow.issued, ["availability"]);
});

test("rechecks official posting APIs while waiting in APPROVAL and closes when removed", async (t) => {
  const ashbyId = "76a7a829-d08d-4a0f-9a88-7d471a5a1e49";
  const ashbyUrl = `https://jobs.ashbyhq.com/example/${ashbyId}`;
  let ashbyResponse: Response = Response.json({
    jobs: [{ id: ashbyId, isListed: true, location: "Brazil", jobUrl: ashbyUrl, applyUrl: `${ashbyUrl}/application`, descriptionPlain: description }],
  });
  const flow = await fixture(t, { chat: true });
  const baseFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url) === "https://api.ashbyhq.com/posting-api/job-board/example") return ashbyResponse.clone();
    return baseFetch(url, init);
  });
  await flow.write("README.md", `- Pesquisa · \`MR-001\`\n- [Vaga original](${ashbyUrl})\n`);
  await flow.reach("APPROVAL");
  const agentCalls = flow.issued.length;

  ashbyResponse = new Response("", { status: 503 });
  flow.advanceTime(60 * 60 * 1000);
  await flow.tick();
  assert.equal(flow.state(), "APPROVAL");
  assert.equal(flow.issued.length, agentCalls);

  ashbyResponse = Response.json({ jobs: [] });
  flow.advanceTime(60 * 60 * 1000);
  await flow.reach("CLOSED");
  assert.equal(flow.issued.length, agentCalls);
  assert.match(await flow.read("availability.md"), /Resultado: `CLOSED`/);
  assert(flow.events.some((event) => event.includes("encerrada na fonte oficial")));
});

test("rechecks official Lever API while waiting in CLARIFYING and closes on 404", async (t) => {
  let leverClosed = false;
  const flow = await fixture(t, { questions: true });
  const baseFetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    if (leverClosed && String(url) === `https://api.lever.co/v0/postings/fixture/${leverId}?mode=json`) {
      return new Response("", { status: 404 });
    }
    return baseFetch(url, init);
  });
  await flow.write("README.md", `- Pesquisa · \`MR-001\`\n- [Vaga original](${leverUrl}/apply)\n`);
  await flow.reach("CLARIFYING");
  const agentCalls = flow.issued.length;

  leverClosed = true;
  flow.advanceTime(60 * 60 * 1000);
  await flow.reach("CLOSED");
  assert.equal(flow.issued.length, agentCalls);
  assert.match(await flow.read("availability.md"), /Resultado: `CLOSED`/);
  assert(flow.events.some((event) => event.includes("encerrada na fonte oficial")));
});

test("BRIEF settles after repeated inconclusive checks instead of looping forever", async (t) => {
  const flow = await fixture(t, { availability: "OPEN_ELIGIBILITY_UNKNOWN" });
  await flow.tick();
  flow.advanceTime(10 * 60 * 1000);
  await flow.tick();
  flow.advanceTime(10 * 60 * 1000);
  await flow.tick();
  const result = await flow.tick();
  assert.equal(result.kind === "worked" && result.plan, "settled");
  assert.equal(flow.state(), "BRIEF");
  assert.equal(flow.issued.filter((step) => step === "availability").length, 3);
});
