import type { ExtractCriteriaRequest } from "../src/types.ts";
import assert from "node:assert/strict";
import { createHarnessModel } from "../src/harness-model.ts";
import test from "node:test";

const sampleRequest: ExtractCriteriaRequest = {
  operation: "extract_criteria",
  system: "Extract job criteria.",
  data: { jobDescription: "Need TypeScript experience." },
  schema: { type: "object", properties: { criteria: { type: "array" } } },
  options: { temperature: 0, topP: 1 },
};

test("createHarnessModel delegates to Amy agent and parses fenced JSON", async () => {
  let receivedStep = "";
  const model = createHarnessModel({
    cwd: "/tmp/career",
    workId: "job-1",
    modelId: "amy-harness",
    agent: {
      async ask(_prompt, _cwd, context) {
        receivedStep = context?.step ?? "";
        return {
          text: '```json\n{"criteria":[{"id":"C1"}]}\n```',
          run: { outcome: "completed" },
        };
      },
    },
  });

  const result = await model.complete(sampleRequest);
  assert.equal(receivedStep, "ats:extract_criteria");
  assert.deepEqual(result, { criteria: [{ id: "C1" }] });
});

test("createHarnessModel throws AtsError when harness does not complete", async () => {
  const model = createHarnessModel({
    cwd: "/tmp/career",
    agent: {
      async ask() {
        return { text: "", run: { outcome: "rate-limited" } };
      },
    },
  });

  await assert.rejects(() => model.complete(sampleRequest), /did not complete/);
});
