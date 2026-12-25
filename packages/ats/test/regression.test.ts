import type { Criterion, Status } from "./contract.ts";
import assert from "node:assert/strict";
import { containsQuote } from "../src/text.ts";
import { createATSEvaluator } from "../src/index.ts";
import { test } from "node:test";

function requirement(overrides: Partial<Criterion> = {}): Criterion {
  return {
    id: "target",
    description: "Professional Go experience",
    sourceQuote: "Professional Go experience is required.",
    priority: "required",
    category: "experience",
    keywords: ["Go"],
    ...overrides,
  };
}

const jobDescription = "Professional Go experience is required.";

function evaluation(criterion: Criterion, status: Status, quote?: string, source: "resume" | "application_answer" = "resume") {
  return {
    evaluations: [{
      criterionId: criterion.id,
      status,
      evidence: quote ? [{ source, quote }] : [],
      explanation: "Regression judgment.",
    }],
  };
}

test("a quote that only exists inside a longer word is not grounded", () => {
  assert.equal(containsQuote("Golang services at Acme.", "Go"), false);
  assert.equal(containsQuote("Ongoing work on services.", "Go"), false);
  assert.equal(containsQuote("Go services at Acme.", "Go"), true);
});

test("whitespace still collapses inside a real excerpt", () => {
  assert.equal(containsQuote("Maintained  Go\r\nservices.", "Maintained Go services."), true);
});

test("an evidence quote satisfied only by a longer word is rejected", async () => {
  const target = requirement();
  const evaluator = createATSEvaluator({ modelId: "stub", complete: async () => evaluation(target, "met", "Go") });
  await assert.rejects(
    evaluator.evaluateResume({ resume: { kind: "text", text: "Golang services at Acme." }, jobDescription, criteria: [target] }),
    { code: "INVALID_EVALUATION" },
  );
});

test("an evidence quote that stands alone is accepted", async () => {
  const target = requirement();
  const evaluator = createATSEvaluator({ modelId: "stub", complete: async () => evaluation(target, "met", "Go") });
  const report = await evaluator.evaluateResume({
    resume: { kind: "text", text: "Go services at Acme." }, jobDescription, criteria: [target],
  });
  assert.equal(report.criteria[0].status, "met");
  assert.equal(report.scores.overall, 100);
});

test("a bare C keyword does not match C++ or C#", async () => {
  const target = requirement({ id: "lang", description: "C skills", sourceQuote: "C skills are required.", keywords: ["C"] });
  const evaluator = createATSEvaluator({ modelId: "stub", complete: async () => evaluation(target, "unknown") });
  const symbolOnly = await evaluator.evaluateResume({
    resume: { kind: "text", text: "Wrote C++ and C# services." }, jobDescription: "C skills are required.", criteria: [target],
  });
  assert.deepEqual(symbolOnly.keywordCoverage[0], { criterionId: "lang", matched: [], missing: ["C"] });
  assert.equal(symbolOnly.scores.keywordCoverage, 0);
  const bare = await evaluator.evaluateResume({
    resume: { kind: "text", text: "Wrote C services." }, jobDescription: "C skills are required.", criteria: [target],
  });
  assert.deepEqual(bare.keywordCoverage[0].matched, ["C"]);
});

test("symbol-bearing keywords match their own spelling", async () => {
  const target = requirement({
    id: "lang", description: "C++ and C#", sourceQuote: "C++ and C# are required.", keywords: ["C++", "C#"],
  });
  const evaluator = createATSEvaluator({ modelId: "stub", complete: async () => evaluation(target, "unknown") });
  const report = await evaluator.evaluateResume({
    resume: { kind: "text", text: "Wrote C++ services and C# tooling." },
    jobDescription: "C++ and C# are required.",
    criteria: [target],
  });
  assert.deepEqual(report.keywordCoverage[0], { criterionId: "lang", matched: ["C++", "C#"], missing: [] });
});

test("application answers never inflate resume keyword coverage", async () => {
  const target = requirement({ keywords: ["PostgreSQL"] });
  const answers = [{ question: "Do you know PostgreSQL?", answer: "Yes, I have run PostgreSQL for five years." }];
  const evaluator = createATSEvaluator({
    modelId: "stub",
    complete: async () => evaluation(target, "met", "I have run PostgreSQL for five years", "application_answer"),
  });
  const report = await evaluator.evaluateResume({
    resume: { kind: "text", text: "Built Go services." },
    jobDescription: "PostgreSQL experience is required.",
    criteria: [requirement({ keywords: ["PostgreSQL"], sourceQuote: "PostgreSQL experience is required." })],
    applicationAnswers: answers,
  });
  assert.equal(report.criteria[0].status, "met");
  assert.deepEqual(report.keywordCoverage[0], { criterionId: "target", matched: [], missing: ["PostgreSQL"] });
  assert.equal(report.scores.keywordCoverage, 0);
});

test("logical discoverability tracks explicit groups once without changing legacy coverage or semantic fit", async () => {
  const alternative = requirement({
    id: "languages", description: "Primary language", sourceQuote: "Python, TypeScript, or Go is required.",
    keywords: ["Python", "TypeScript", "Go"], keywordGroups: [["Python", "TypeScript", "Go"]],
  });
  const repeated = requirement({
    ...alternative, id: "same-group", description: "Language across teams",
    keywordGroups: [["Go", "TypeScript", "Python", "GO"]],
  });
  const infrastructure = requirement({
    id: "infrastructure", description: "Runtime and database", sourceQuote: "Node.js and PostgreSQL are required.",
    keywords: ["Node.js", "PostgreSQL"], keywordGroups: [["Node.js"], ["PostgreSQL"]],
  });
  const aliasSpelling = requirement({
    id: "alias-spelling", description: "Other teams' runtime and database", sourceQuote: "Node.js and Postgres are required.",
    keywords: ["Node.js", "Postgres"], keywordGroups: [["Node.js"], ["Postgres"]],
  });
  const legacy = requirement({ id: "legacy" });
  const criteria = [alternative, repeated, infrastructure, aliasSpelling, legacy];
  const evaluator = createATSEvaluator({ complete: async () => ({
    evaluations: criteria.flatMap((criterion) => evaluation(criterion, "unknown").evaluations),
  }) });
  const assess = (text: string) => evaluator.evaluateResume({
    resume: { kind: "text", text }, criteria, jobDescription: criteria.map(({ sourceQuote }) => sourceQuote).join("\n"),
    keywordAliases: { PostgreSQL: ["Postgres"] },
    applicationAnswers: [{ question: "Database?", answer: "PostgreSQL" }],
  });
  const report = await assess("Skills: TypeScript, TypeScript, Node.js. Ongoing work.");
  assert.equal(report.scores.overall, 0);
  assert.equal(report.scores.keywordCoverage, 36.36);
  assert.equal(report.keywordDiscoverability.percentage, 66.67);
  assert.equal(report.keywordDiscoverability.totalGroups, 3);
  assert.deepEqual(report.keywordDiscoverability.criteria[0].missingGroups, []);
  assert.deepEqual(report.keywordDiscoverability.criteria[2].missingGroups, [["PostgreSQL"]]);
  assert.equal(report.keywordDiscoverability.criteria.some(({ criterionId }) => criterionId === "legacy"), false);
  const alias = await assess("Skills: TypeScript, Node.js, Postgres and PostgreSQL.");
  assert.equal(alias.keywordDiscoverability.percentage, 100);
  assert.equal(alias.keywordDiscoverability.totalGroups, 3);
});

test("ambiguous or unstructured legacy criteria never gain a logical diagnostic", async () => {
  const target = requirement({
    sourceQuote: "Node.js and PostgreSQL or SQLite experience is required.",
    keywords: ["Node.js", "PostgreSQL", "SQLite"], keywordGroups: [["Node.js"], ["PostgreSQL", "SQLite"]],
  });
  const evaluator = createATSEvaluator({ complete: async () => evaluation(target, "unknown") });
  const report = await evaluator.evaluateResume({
    resume: { kind: "text", text: "Built Node.js services." },
    jobDescription: target.sourceQuote,
    criteria: [target],
  });
  assert.deepEqual(report.keywordDiscoverability, { matchedGroups: 0, totalGroups: 0, percentage: null, criteria: [] });
  assert.deepEqual(report.keywordCoverage[0].missing, ["PostgreSQL", "SQLite"]);
});

test("extraction does not preserve an incomplete alternative list", async () => {
  const sourceQuote = "Python or TypeScript or Go is required.";
  const target = requirement({ sourceQuote, keywords: ["Python", "TypeScript"], keywordGroups: [["Python", "TypeScript"]] });
  const evaluator = createATSEvaluator({ complete: async () => ({ criteria: [target] }) });
  const [extracted] = await evaluator.extractCriteria(sourceQuote);
  assert.equal(extracted.keywordGroups, undefined);
  assert.deepEqual(extracted.keywords, target.keywords);
});
