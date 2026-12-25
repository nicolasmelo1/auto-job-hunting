import type { ATSModule, Criterion, Model } from "./contract.ts";
import { URL, pathToFileURL } from "node:url";
import { priorityCases, reviewExampleJob } from "./fixtures/priority-cases.ts";
import assert from "node:assert/strict";
import { env } from "node:process";
import { test } from "node:test";

const adapter = env.ATS_MODEL_ADAPTER
  ? pathToFileURL(env.ATS_MODEL_ADAPTER)
  : new URL("../examples/model-from-env.ts", import.meta.url);
const { default: model }: { default: Model } = await import(adapter.href);
const { createATSEvaluator }: ATSModule = await import(new URL("../src/index.ts", import.meta.url).href);
const evaluator = createATSEvaluator(model);

function find(criteria: readonly Criterion[], pattern: RegExp): Criterion | undefined {
  return criteria.find((criterion) => pattern.test(criterion.description) || pattern.test(criterion.sourceQuote));
}

test("the review example extracts two mandatory and one optional qualification", async () => {
  const criteria = await evaluator.extractCriteria(reviewExampleJob);
  const postgres = find(criteria, /postgres/i);
  const typescript = find(criteria, /typescript/i);
  const rust = find(criteria, /rust/i);
  assert.ok(postgres, `no PostgreSQL criterion in ${JSON.stringify(criteria)}`);
  assert.ok(typescript, `no TypeScript criterion in ${JSON.stringify(criteria)}`);
  assert.ok(rust, `no Rust criterion in ${JSON.stringify(criteria)}`);
  assert.equal(postgres.priority, "required");
  assert.equal(typescript.priority, "required");
  assert.equal(rust.priority, "preferred");
});

for (const fixture of priorityCases.filter((entry) => entry.name !== "no section context keeps the declared priority")) {
  test(`reviewed priority case: ${fixture.name}`, async () => {
    const criteria = await evaluator.extractCriteria(fixture.jobDescription);
    assert.equal(criteria.length, 1, JSON.stringify(criteria));
    assert.equal(criteria[0].priority, fixture.expected);
  });
}

test("benefits and responsibilities are not extracted as qualifications", async () => {
  const criteria = await evaluator.extractCriteria([
    "Senior Platform Engineer",
    "",
    "What you will do",
    "- Operate the deployment pipeline for the whole company.",
    "- Present reliability reviews to engineering leadership.",
    "",
    "Qualifications",
    "- Experience with Terraform.",
    "",
    "Benefits",
    "- Weekly team lunches and a learning budget.",
  ].join("\n"));
  assert.equal(criteria.filter((criterion) => /lunch|budget|present|operate the deployment/i.test(criterion.sourceQuote)).length, 0);
  const terraform = find(criteria, /terraform/i);
  assert.ok(terraform, JSON.stringify(criteria));
  assert.equal(terraform.priority, "required");
});
