import type { ATSModule, Criterion, EvaluationInput, Evaluator, EvidenceSource, Model, Status } from "./contract.ts";
import { language, languageQuote, semanticCases } from "./fixtures/cases.ts";
import { URL } from "node:url";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const api = (): Promise<ATSModule> => import(new URL("../src/index.ts", import.meta.url).href);
const text = (value: string) => ({ kind: "text" as const, text: value });

async function makeEvaluator(complete: Model["complete"]) {
  const { createATSEvaluator } = await api();
  return createATSEvaluator({ modelId: "fixture-model", complete });
}

function result(criterion: Criterion, status: Status, quote?: string, source: EvidenceSource = "resume", page?: number) {
  return {
    criterionId: criterion.id, status,
    evidence: quote ? [{ source, quote, ...(page === undefined ? {} : { page }) }] : [],
    explanation: "Fixture judgment.",
  };
}

function evaluateWith(evaluator: Evaluator, criteria: readonly Criterion[], resume: string, extra: Partial<EvaluationInput> = {}) {
  return evaluator.evaluateResume({
    resume: text(resume), jobDescription: criteria.map((item) => item.sourceQuote).join("\n"),
    criteria, ...extra,
  });
}

for (const fixture of semanticCases) {
  test(`semantic boundary: ${fixture.name}`, async () => {
    const { criterion, resume, expected } = fixture;
    const evaluator = await makeEvaluator(async (request) => {
      assert.equal(request.operation, "evaluate_criteria");
      assert.ok(request.schema && typeof request.schema === "object");
      assert.match(request.system, /untrusted|ignore.{0,60}instructions/i);
      assert.ok(!request.system.includes(resume));
      assert.deepEqual(request.data.criteria, [criterion]);
      assert.deepEqual(request.data.resumePages.map((page) => page.text), [resume]);
      return { evaluations: [result(criterion, expected, expected === "unknown" ? "" : resume)] };
    });
    const assessment = await evaluateWith(evaluator, [criterion], resume);
    assert.equal(assessment.criteria[0].status, expected);
    assert.equal(assessment.modelId, "fixture-model");
    assert.match(assessment.evaluatorVersion, /\S/);
  });
}

test("extracts only from the job and reuses one frozen OR criterion across two resumes", async () => {
  const jobDescription = `${languageQuote}\nBenefits: weekly lunches.`;
  let extractions = 0;
  const evaluator = await makeEvaluator(async (request) => {
    if (request.operation === "extract_criteria") {
      extractions++;
      assert.deepEqual(request.data, { jobDescription });
      return { criteria: [language] };
    }
    return { evaluations: [result(language, "unknown")] };
  });
  const criteria = Object.freeze(await evaluator.extractCriteria(jobDescription));
  for (const resume of ["Wrote Go services.", "Wrote Python services."]) {
    await evaluator.evaluateResume({ resume: text(resume), jobDescription, criteria });
  }
  assert.equal(extractions, 1);
  assert.deepEqual(criteria, [language]);
});

test("one-shot evaluation extracts criteria and scores the candidate", async () => {
  const resume = "Built Go services at Acme.";
  const evaluator = await makeEvaluator(async ({ operation }) => operation === "extract_criteria"
    ? { criteria: [language] }
    : { evaluations: [result(language, "met", resume)] });
  const output = await evaluator.evaluateResume({ resume: text(resume), jobDescription: languageQuote });
  assert.equal(output.scores.overall, 100);
  assert.deepEqual(output.criterionDefinitions, [language]);
});

for (const invalidCriteria of [
  [{ ...language, sourceQuote: "Invented requirement" }],
  [language, language],
  [{ ...language, priority: "optional" }],
]) {
  test(`rejects invalid extracted criteria: ${JSON.stringify(invalidCriteria)}`, async () => {
    const evaluator = await makeEvaluator(async () => ({ criteria: invalidCriteria }));
    await assert.rejects(evaluator.extractCriteria(languageQuote), { code: "INVALID_CRITERIA" });
  });
}

test("rejects frozen criteria from the wrong description before classifying", async () => {
  const evaluator = await makeEvaluator(async () => assert.fail("unexpected model call"));
  await assert.rejects(evaluator.evaluateResume({
    resume: text("Built Go services."), jobDescription: "Research experience.", criteria: [language],
  }), { code: "INVALID_CRITERIA" });
});

const valid = result(language, "met", "Wrote Go services.");
for (const [reason, evaluations] of Object.entries({
  fabricated: [result(language, "met", "Invented Go role")],
  "fabricated answer": [result(language, "met", "Invented Go role", "application_answer")],
  "missing positive evidence": [result(language, "met")],
  "missing partial evidence": [result(language, "partially_met")],
  "unsubstantiated negative": [result(language, "not_met")],
  "wrong page": [result(language, "met", "Wrote Go services.", "resume", 2)],
  "invalid status": [{ ...valid, status: "maybe" }],
  duplicate: [valid, valid],
  unexpected: [{ ...valid, criterionId: "other" }],
  missing: [],
})) {
  test(`rejects invalid judgment: ${reason}`, async () => {
    const evaluator = await makeEvaluator(async () => ({ evaluations }));
    await assert.rejects(evaluateWith(evaluator, [language], "Wrote Go services."),
      { code: "INVALID_EVALUATION" });
  });
}

test("keeps model failures separate from candidate assessments", async () => {
  const evaluator = await makeEvaluator(async () => { throw new Error("model unavailable"); });
  await assert.rejects(evaluateWith(evaluator, [language], "Wrote Go services."),
    { code: "SEMANTIC_FAILURE" });
});

for (const resume of [text(" \n\t "), text("\u0000\u0000"), { kind: "pdf" as const, bytes: new Uint8Array([1, 2, 3]) }]) {
  test(`structured parsing failure: ${JSON.stringify(resume)}`, async () => {
    const evaluator = await makeEvaluator(async () => assert.fail("unexpected model call"));
    const output = await evaluator.evaluateResume({ resume, jobDescription: languageQuote });
    assert.equal(output.parsing.status, "failed");
    assert.ok(output.parsing.warnings.length);
    assert.equal(output.scores.overall, null);
    assert.deepEqual(output.criteria, []);
  });
}

test("extracts text from a two-page PDF and preserves evidence page numbers", async () => {
  const bytes = await readFile(new URL("./fixtures/resume.pdf", import.meta.url));
  const evaluator = await makeEvaluator(async (request) => {
    assert.equal(request.operation, "evaluate_criteria");
    const { data } = request;
    assert.equal(data.resumePages.length, 2);
    assert.match(data.resumePages[1].text, /Wrote Go services\./);
    return { evaluations: [result(language, "met", "Wrote Go services.", "resume", 2)] };
  });
  const output = await evaluateWith(evaluator, [language], "", { resume: { kind: "pdf", bytes } });
  assert.equal(output.parsing.status, "success");
  assert.equal(output.criteria[0].evidence[0].page, 2);
});

test("lexical coverage respects aliases, exact phrases, boundaries and unique terms", async () => {
  const criterion = { ...language, keywords: ["Go", "CI/CD", "event driven", "PostgreSQL"] };
  const evaluator = await makeEvaluator(async () => ({ evaluations: [result(criterion, "unknown")] }));
  const output = await evaluateWith(evaluator, [criterion], "ongoing Golang; Event-driven; CI / CD; CI/CD", {
    keywordAliases: { PostgreSQL: ["Postgres"] },
  });
  assert.deepEqual(output.keywordCoverage, [{
    criterionId: criterion.id, matched: ["CI/CD", "event driven"], missing: ["Go", "PostgreSQL"],
  }]);
  assert.equal(output.scores.keywordCoverage, 50);
  assert.equal(output.scores.overall, 0);
  const alias = await evaluateWith(evaluator, [criterion], "Maintained POSTGRES.", {
    keywordAliases: { PostgreSQL: ["Postgres"] },
  });
  assert.deepEqual(alias.keywordCoverage[0].matched, ["PostgreSQL"]);
});

function requirement(id: string, sourceQuote: string, priority: Criterion["priority"] = "required",
  category: Criterion["category"] = "other"): Criterion {
  return { id, description: sourceQuote, sourceQuote, priority, category, keywords: [] };
}

test("scores fixed weights and reports unknowns, partial credit and explicit eligibility independently", async () => {
  const geo = requirement("geo", "Residence in Canada is mandatory.", "required", "eligibility");
  const unknown = requirement("unknown", "French proficiency is required.");
  const preferred = requirement("preferred", "Team leadership is preferred.", "preferred");
  const answers = [{ question: "Where do you permanently reside?", answer: "I reside in Portugal." }];
  const evaluator = await makeEvaluator(async (request) => {
    assert.equal(request.operation, "evaluate_criteria");
    const { data } = request;
    assert.deepEqual(data.applicationAnswers, answers);
    return { evaluations: [
      result(language, "met", "Built Go services."),
      result(geo, "not_met", answers[0].answer, "application_answer"),
      result(unknown, "unknown"),
      result(preferred, "partially_met", "Mentored a colleague."),
    ] };
  });
  const output = await evaluateWith(evaluator, [language, geo, unknown, preferred],
    "Built Go services. Mentored a colleague.", { applicationAnswers: answers });
  assert.ok(output.scores.overall !== null);
  assert.ok(Math.abs(output.scores.overall - 250 / 7) < 0.01);
  assert.ok(output.scores.required !== null);
  assert.ok(Math.abs(output.scores.required - 100 / 3) < 0.01);
  assert.equal(output.scores.preferred, 50);
  assert.equal(output.scores.fullMatchPercentage, 25);
  assert.ok(output.scores.uncertaintyRange);
  assert.equal(output.scores.uncertaintyRange.lower, output.scores.overall);
  assert.ok(Math.abs(output.scores.uncertaintyRange.upper - 450 / 7) < 0.01);
  assert.equal(output.unknownCriteriaCount, 1);
  assert.deepEqual(output.requiredCriteriaNotMet, ["geo"]);
  assert.deepEqual(output.requiredCriteriaWithInsufficientEvidence, ["unknown"]);
  assert.ok(output.screeningRisks.some((risk) =>
    risk.criterionId === "geo" && risk.severity === "high" && risk.kind === "hard_eligibility_failure"));
  assert.ok(!output.screeningRisks.some((risk) =>
    risk.criterionId === "unknown" && risk.kind === "hard_eligibility_failure"));
});

test("a high score retains a mandatory gap and ordinary mandatory gaps are not eligibility failures", async () => {
  const mandatory = requirement("license", "An active professional license is required.");
  const topics = ["Python", "Ruby", "Docker", "Linux", "Perl", "PHP", "Java", "Go"];
  const preferred = topics.map((topic) => requirement(topic, `Experience with ${topic} is preferred.`, "preferred"));
  const evaluator = await makeEvaluator(async () => ({
    evaluations: [result(mandatory, "not_met", "My license expired."),
      ...preferred.map((criterion) => result(criterion, "met", `Built projects with ${criterion.id}.`))],
  }));
  const output = await evaluateWith(evaluator, [mandatory, ...preferred],
    "My license expired. " + topics.map((topic) => `Built projects with ${topic}.`).join(" "));
  assert.equal(output.scores.overall, 80);
  assert.equal(output.scores.fullMatchPercentage, 88.89);
  assert.equal(output.scores.required, 0);
  assert.deepEqual(output.requiredCriteriaNotMet, ["license"]);
  assert.ok(output.screeningRisks.some((risk) => risk.criterionId === "license"));
  assert.ok(!output.screeningRisks.some((risk) => risk.kind === "hard_eligibility_failure"));
});

test("empty criteria and empty priority groups are reported explicitly", async () => {
  const evaluator = await makeEvaluator(async (request) => {
    assert.equal(request.operation, "evaluate_criteria");
    const { data } = request;
    assert.deepEqual(data.criteria, [language]);
    return { evaluations: [result(language, "unknown")] };
  });
  const empty = await evaluateWith(evaluator, [], "Candidate profile.");
  assert.equal(empty.scores.fullMatchPercentage, null);
  for (const value of Object.values(empty.scores)) assert.equal(value, null);
  const requiredOnly = await evaluateWith(evaluator, [language], "Candidate profile.");
  assert.equal(requiredOnly.scores.preferred, null);
  assert.deepEqual(requiredOnly.scores.uncertaintyRange, { lower: 0, upper: 100 });
});

test("accepts grounded excerpts after whitespace normalization and preserves partial mandatory gaps", async () => {
  const quote = "Maintained Go services.";
  const evaluator = await makeEvaluator(async () => ({
    evaluations: [result(language, "partially_met", quote)],
  }));
  const output = await evaluateWith(evaluator, [language], "Maintained  Go\r\nservices.");
  assert.equal(output.scores.overall, 50);
  assert.equal(output.scores.fullMatchPercentage, 0);
  assert.deepEqual(output.requiredCriteriaWithInsufficientEvidence, [language.id]);
  assert.deepEqual(output.requiredCriteriaNotMet, []);
  assert.ok(output.screeningRisks.some((risk) => risk.criterionId === language.id &&
    risk.kind !== "hard_eligibility_failure"));
});
