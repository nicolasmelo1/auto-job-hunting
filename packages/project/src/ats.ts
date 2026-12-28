import { type Assessment, type Criterion, type HarnessAsk, type ResumeInput, createATSEvaluator, createHarnessModel } from "ats";
import { digest, optionalFile } from "./artifacts.ts";
import { readFile, writeFile } from "node:fs/promises";
import { createModelFromEnv } from "ats/config";
import { join } from "node:path";
import { parseEnv } from "node:util";

export type Rubric = { descriptionSha256: string; criteriaSha256: string };

const statusOrder = { unknown: 0, not_met: 0, partially_met: 1, met: 2 } as const;

export async function resumeScoreCaption(directory: string, expectedReportSha256: string): Promise<string> {
  const [baseline, tailored] = await Promise.all([
    readFile(join(directory, "baseline.json")),
    readFile(join(directory, "proof.json")),
  ]);
  if (digest(tailored) !== expectedReportSha256) throw new Error("O relatório ATS mudou após a prova.");
  const before = (JSON.parse(baseline.toString()) as Assessment).scores;
  const after = (JSON.parse(tailored.toString()) as Assessment).scores;
  const metrics = [
    ["overall", "Nota geral"],
    ["required", "Requisitos obrigatórios"],
    ["preferred", "Diferenciais"],
    ["keywordCoverage", "Cobertura de palavras-chave"],
  ] as const;
  const format = (score: number | null) => score == null ? "n/d" : `${score}%`;
  const warning = before.overall != null && after.overall != null && after.overall < before.overall
    ? [`⚠️ Atenção: a nota geral do CV adaptado (${after.overall}%) ficou menor que a do original (${before.overall}%).`]
    : [];
  return ["Currículo adaptado · ATS (baseline → PDF)",
    ...metrics.map(([key, label]) => `${label}: ${format(before[key])} → ${format(after[key])}`),
    ...warning].join("\n");
}

export async function proofComparison(directory: string): Promise<string> {
  const [baseline, tailored] = await Promise.all(["baseline.json", "proof.json"].map(async (name) => {
    const report = await readFile(join(directory, name), "utf8");
    return JSON.parse(report) as Assessment;
  }));
  const definitionById = new Map(baseline.criterionDefinitions.map((criterion) => [criterion.id, criterion]));
  const baselineById = new Map(baseline.criteria.map((criterion) => [criterion.criterionId, criterion.status]));
  const scores = `Nota geral (baseline → PDF): ${baseline.scores.overall} → ${tailored.scores.overall}.`;
  const changes = tailored.criteria.flatMap(({ criterionId, status }) => {
    const before = baselineById.get(criterionId);
    const definition = definitionById.get(criterionId);
    if (!before || !definition) throw new Error(`O critério ${criterionId} está ausente no baseline.`);
    if (before === status && (definition.priority !== "required" || status === "met")) return [];
    const regression = statusOrder[status] < statusOrder[before] ? " · regressão na classificação" : "";
    return [`- ${criterionId} (${definition.priority}): ${before} → ${status}${regression}`];
  });
  return [scores, "Critérios que a revisão precisa abordar:", ...changes].join("\n");
}

export async function freeze(directory: string, repository: string, agent?: HarnessAsk): Promise<Rubric> {
  const description = await readFile(join(directory, "job-description.txt"));
  const path = join(directory, "frozen-criteria.json");
  const manifest = join(directory, "frozen-inputs.json");
  const saved = await optionalFile(manifest);
  if (saved) {
    const rubric = JSON.parse(saved.toString()) as Rubric;
    await frozenInputs(directory, rubric);
    return rubric;
  }
  if (await optionalFile(path)) {
    throw new Error("Critérios preexistentes sem digest. Restaure o manifesto original ou arquive a experiência antes de iniciar outra.");
  }
  const ats = await evaluator(repository, directory, agent);
  const criteria = await ats.extractCriteria(description.toString());
  if (criteria.length === 0) throw new Error("A descrição da vaga não produziu critérios.");
  const frozen = JSON.stringify(criteria, null, 2) + "\n";
  const rubric = { descriptionSha256: digest(description), criteriaSha256: digest(frozen) };
  await writeFile(path, frozen, { flag: "wx" });
  await writeFile(manifest, JSON.stringify(rubric, null, 2) + "\n", { flag: "wx" });
  return rubric;
}

export async function frozenInputs(directory: string, expected: Rubric | undefined) {
  const [description, criteria] = await Promise.all([
    optionalFile(join(directory, "job-description.txt")), optionalFile(join(directory, "frozen-criteria.json")),
  ]);
  if (!expected || !description || !criteria
    || digest(description) !== expected.descriptionSha256 || digest(criteria) !== expected.criteriaSha256) {
    throw new Error("Integridade do brief violada. Restaure a descrição e os critérios congelados antes de continuar.");
  }
  return { jobDescription: description.toString(), criteria: JSON.parse(criteria.toString()) as Criterion[] };
}

export async function evaluate(
  directory: string,
  resume: ResumeInput,
  report: "baseline.json" | "proof.json",
  repository: string,
  rubric: Rubric | undefined,
  agent?: HarnessAsk,
): Promise<string> {
  const criteria = await frozenInputs(directory, rubric);
  const path = join(directory, report);
  const evaluatedResumeSha256 = digest(resume.kind === "pdf" ? resume.bytes : resume.text);
  if (report === "baseline.json") {
    const existing = await optionalFile(path);
    if (existing) {
      const saved = JSON.parse(existing.toString());
      if (saved.evaluatedResumeSha256 !== evaluatedResumeSha256
        || saved.rubric?.descriptionSha256 !== rubric?.descriptionSha256
        || saved.rubric?.criteriaSha256 !== rubric?.criteriaSha256) {
        throw new Error("O relatório de baseline existente pertence a outra avaliação. Preserve-o.");
      }
      return digest(existing);
    }
  }
  const ats = await evaluator(repository, directory, agent);
  const result = await ats.evaluateResume({ ...criteria, resume });
  if (result.parsing.status === "failed" || result.criteria.length === 0) {
    throw new Error("O ATS não conseguiu avaliar o currículo.");
  }
  await frozenInputs(directory, rubric);
  const output = JSON.stringify({ ...result, evaluatedResumeSha256, rubric }, null, 2) + "\n";
  await writeFile(path, output, { flag: report === "baseline.json" ? "wx" : "w" });
  return digest(output);
}

async function evaluator(repository: string, cwd: string, agent?: HarnessAsk) {
  const dotenv = await optionalFile(join(repository, ".env"))
    ?? await optionalFile(join(repository, "..", ".env"));
  const env = { ...parseEnv(dotenv?.toString() ?? ""), ...process.env };
  if (env.ATS_API_KEY?.trim()) {
    return createATSEvaluator(createModelFromEnv(env));
  }
  if (agent) {
    return createATSEvaluator(createHarnessModel({ agent, cwd }));
  }
  return createATSEvaluator(createModelFromEnv(env));
}
