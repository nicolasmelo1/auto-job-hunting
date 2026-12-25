import type { ATSModule, Model } from "./contract.ts";
import { URL, pathToFileURL } from "node:url";
import { archivedReviewCases, semanticCases } from "./fixtures/cases.ts";
import assert from "node:assert/strict";
import { env } from "node:process";
import { test } from "node:test";

const adapter = env.ATS_MODEL_ADAPTER
  ? pathToFileURL(env.ATS_MODEL_ADAPTER)
  : new URL("../examples/model-from-env.ts", import.meta.url);
const { default: model }: { default: Model } = await import(adapter.href);
const { createATSEvaluator }: ATSModule = await import(new URL("../src/index.ts", import.meta.url).href);
const evaluator = createATSEvaluator(model);

for (const fixture of [...semanticCases, ...archivedReviewCases]) {
  test(fixture.name, async (t) => {
    const output = await evaluator.evaluateResume({
      resume: { kind: "text", text: fixture.resume },
      jobDescription: fixture.criterion.sourceQuote,
      criteria: [fixture.criterion],
    });
    t.diagnostic(`model=${output.modelId ?? "unreported"} expected=${fixture.expected} observed=${output.criteria[0].status}`);
    assert.equal(output.criteria[0].status, fixture.expected, output.criteria[0].explanation);
  });
}

test("live extraction preserves alternatives and priorities without extracting benefits", async () => {
  const required = "Experience with Python, TypeScript, or Go is required.";
  const preferred = "Kafka experience is preferred.";
  const criteria = await evaluator.extractCriteria(
    `${required}\n${preferred}\nBenefits: weekly lunches.\nYou will collaborate with designers.`,
  );
  assert.equal(criteria.length, 2);
  const requiredItems = criteria.filter((criterion) => criterion.priority === "required");
  assert.equal(requiredItems.length, 1);
  assert.equal(requiredItems[0].sourceQuote, required);
  const groups = requiredItems[0].keywordGroups;
  assert.equal(groups?.length, 1);
  assert.deepEqual(groups?.[0].map((term) => term.toLowerCase()).sort(), ["go", "python", "typescript"]);
  for (const technology of ["Python", "TypeScript", "Go"]) {
    assert.match(requiredItems[0].description, new RegExp(technology, "i"));
  }
  const preferredItem = criteria.find((criterion) => criterion.priority === "preferred");
  assert.equal(preferredItem?.sourceQuote, preferred);
});
