import { mkdtemp, rm, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { buildApplicationSummary } from "../src/clarification.ts";
import { join } from "node:path";
import { renderCandidateQuestions } from "../src/questions.ts";
import { test } from "node:test";
import { tmpdir } from "node:os";

const jobUrl = "https://jobs.example.com/company/123";
const required = { kind: "required", criterionId: "node", text: "Which service did you deliver?" };
const form = { kind: "form", formUrl: `${jobUrl}/apply`, fieldQuote: "Start date", text: "When can you start?" };

test("only renders verified-shaped questions for a current required gap or a matching form", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "career-questions-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, "README.md"), `[Vaga original](${jobUrl})`);
  await writeFile(join(directory, "proof.json"), JSON.stringify({
    evaluatedResumeSha256: "pdf-hash",
    criterionDefinitions: [{ id: "node", priority: "required" }, { id: "react", priority: "required" }, { id: "orm", priority: "preferred" }],
    criteria: [{ criterionId: "node", status: "partially_met" }, { criterionId: "react", status: "met" }, { criterionId: "orm", status: "unknown" }],
  }));

  async function render(entries: unknown, hash = "pdf-hash") {
    await writeFile(join(directory, "candidate-questions.json"), JSON.stringify(entries));
    return renderCandidateQuestions(directory, hash);
  }

  assert.equal(await render([required, form]), "1. Which service did you deliver?\n2. When can you start?\n");
  await assert.rejects(render([required], "stale"), /outro PDF/);
  await assert.rejects(render([]), /pelo menos uma/);
  for (const criterionId of ["unknown", "orm", "react"]) {
    await assert.rejects(render([{ ...required, criterionId }]), /obrigatório e estar em aberto/);
  }

  await assert.rejects(render([{ ...form, formUrl: "https://other.example.com/company/123/apply" }]), /corresponder ao anúncio/);
  await assert.rejects(render([{ ...form, formUrl: `${jobUrl}4/apply` }]), /corresponder ao anúncio/);
  await assert.rejects(render([{ ...form, fieldQuote: "" }]), /texto do campo/);
  await assert.rejects(render([required, { ...form, text: required.text.toUpperCase() }]), /duplicadas/);
  await assert.rejects(render([{ ...required, text: "1\n2" }]), /uma linha/);
  await assert.rejects(render([{ ...required, text: "a".repeat(3500) }]), /3500 caracteres/);
});

test("buildApplicationSummary compiles job link, candidate answers, cover letter, and screening review for Telegram", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "career-summary-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, "README.md"), `# Acme — Product Manager\n\n- [Vaga original](${jobUrl})\n`);
  assert.equal(await buildApplicationSummary(directory), undefined);

  await writeFile(join(directory, "candidate-answers.md"), "Tenho 6 anos liderando produtos B2B.\n");
  await writeFile(join(directory, "cover-letter.md"), "Dear Acme team, I am excited to apply...\n");
  await writeFile(join(directory, "application-review.md"), "## Perguntas do formulário\n- Por que a Acme? Pela missão.\n");

  const summary = await buildApplicationSummary(directory);
  assert.ok(summary);
  assert.match(summary.text, /Acme — Product Manager/);
  assert.match(summary.text, new RegExp(jobUrl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(summary.text, /6 anos liderando produtos B2B/);
  assert.match(summary.text, /Dear Acme team/);
  assert.match(summary.text, /Por que a Acme/);
  assert.deepEqual(summary.files, []);
});
