import { priorityCases, reviewExampleJob } from "./fixtures/priority-cases.ts";
import type { Criterion } from "./contract.ts";
import assert from "node:assert/strict";
import { createATSEvaluator } from "../src/index.ts";
import { test } from "node:test";

function criterion(sourceQuote: string, priority: Criterion["priority"], id = "target"): Criterion {
  return { id, description: sourceQuote, sourceQuote, priority, category: "other", keywords: [] };
}

function evaluatorDeclaring(criteria: readonly Criterion[]) {
  return createATSEvaluator({ modelId: "stub", complete: async () => ({ criteria }) });
}

for (const fixture of priorityCases) {
  test(`priority from section context: ${fixture.name}`, async () => {
    const evaluator = evaluatorDeclaring([criterion(fixture.sourceQuote, fixture.declared)]);
    const criteria = await evaluator.extractCriteria(fixture.jobDescription);
    assert.equal(criteria.length, 1);
    assert.equal(criteria[0].priority, fixture.expected);
  });
}

test("the review example keeps two mandatory bullets and one optional bullet", async () => {
  const evaluator = evaluatorDeclaring([
    criterion("- Experience with PostgreSQL.", "preferred", "postgres"),
    criterion("- Strong TypeScript skills.", "preferred", "typescript"),
    criterion("- Experience with Rust.", "required", "rust"),
  ]);
  const criteria = await evaluator.extractCriteria(reviewExampleJob);
  assert.deepEqual(criteria.map((entry) => [entry.id, entry.priority]), [
    ["postgres", "required"],
    ["typescript", "required"],
    ["rust", "preferred"],
  ]);
});

test("a caller-supplied criterion set gets the same section resolution", async () => {
  const evaluator = createATSEvaluator({
    modelId: "stub",
    complete: async () => ({
      evaluations: [{ criterionId: "postgres", status: "unknown", evidence: [], explanation: "Stub judgment." }],
    }),
  });
  const report = await evaluator.evaluateResume({
    resume: { kind: "text", text: "Six years of PostgreSQL and TypeScript." },
    jobDescription: reviewExampleJob,
    criteria: [criterion("- Experience with PostgreSQL.", "preferred", "postgres")],
  });
  assert.equal(report.criterionDefinitions[0].priority, "required");
  assert.deepEqual(report.requiredCriteriaWithInsufficientEvidence, ["postgres"]);
  assert.equal(report.screeningRisks[0].kind, "insufficient_evidence");
});
