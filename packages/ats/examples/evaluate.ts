import type { ApplicationAnswer, Assessment, ResumeInput } from "../src/index.ts";
import { createATSEvaluator } from "../src/index.ts";
import { createModelFromEnv } from "../src/config.ts";
import { extname } from "node:path";
import { readFile } from "node:fs/promises";

const [jobPath, resumePath, answersPath] = process.argv.slice(2);
if (!jobPath || !resumePath) {
  console.error("usage: pnpm ats:evaluate <job-description.txt> <resume.pdf|resume.txt> [answers.json]");
  process.exit(2);
}

const model = createModelFromEnv();
const jobDescription = await readFile(jobPath, "utf8");
const resume = await readResume(resumePath);
const applicationAnswers = answersPath ? await readAnswers(answersPath) : undefined;
const report = await evaluatorReport(jobDescription, resume, applicationAnswers);

printReport(report, model.modelId ?? "the provider did not name a model");
if (report.parsing.status === "failed") process.exitCode = 1;

async function evaluatorReport(
  job: string,
  candidate: ResumeInput,
  answers: ApplicationAnswer[] | undefined,
): Promise<Assessment> {
  const evaluator = createATSEvaluator(model);
  return evaluator.evaluateResume({ resume: candidate, jobDescription: job, applicationAnswers: answers });
}

async function readResume(path: string): Promise<ResumeInput> {
  const bytes = await readFile(path);
  if (extname(path).toLowerCase() === ".pdf") return { kind: "pdf", bytes };
  return { kind: "text", text: bytes.toString("utf8") };
}

async function readAnswers(path: string): Promise<ApplicationAnswer[]> {
  const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
  if (!Array.isArray(parsed)) throw new Error(`${path} must contain an array of {question, answer} objects.`);
  return parsed as ApplicationAnswer[];
}

function printReport(report: Assessment, modelId: string): void {
  console.log(`model: ${modelId} (evaluator ${report.evaluatorVersion})`);
  console.log(`resume parsing: ${report.parsing.status}`);
  for (const warning of report.parsing.warnings) console.log(`  warning: ${warning}`);
  console.log(`criteria evaluated: ${report.criteria.length} (${report.unknownCriteriaCount} unknown)`);
  printScores(report);
  for (const criterion of report.criterionDefinitions) {
    const evaluation = report.criteria.find((entry) => entry.criterionId === criterion.id);
    if (!evaluation) continue;
    console.log(`\n[${evaluation.status}] ${criterion.id} (${criterion.priority}, ${criterion.category})`);
    console.log(`  requirement: ${criterion.description}`);
    console.log(`  why: ${evaluation.explanation}`);
    for (const evidence of evaluation.evidence) {
      const page = evidence.page === undefined ? "" : ` p.${evidence.page}`;
      console.log(`  evidence (${evidence.source}${page}): ${evidence.quote}`);
    }
  }
  printCoverage(report);
  printRisks(report);
}

function printScores(report: Assessment): void {
  const { overall, required, preferred, keywordCoverage, uncertaintyRange } = report.scores;
  console.log(`scores: overall ${format(overall)} | required ${format(required)} | preferred ${format(preferred)} | resumeKeywords ${format(keywordCoverage)}`);
  if (uncertaintyRange) {
    console.log(`uncertainty: ${uncertaintyRange.lower} to ${uncertaintyRange.upper} if unknown criteria were met`);
  }
  if (report.requiredCriteriaNotMet.length > 0) {
    console.log(`required not met: ${report.requiredCriteriaNotMet.join(", ")}`);
  }
  if (report.requiredCriteriaWithInsufficientEvidence.length > 0) {
    console.log(`required without evidence: ${report.requiredCriteriaWithInsufficientEvidence.join(", ")}`);
  }
}

function printCoverage(report: Assessment): void {
  const rows = report.keywordCoverage.filter((row) => row.matched.length + row.missing.length > 0);
  if (rows.length === 0) return;
  console.log("\nresume keyword coverage:");
  for (const row of rows) {
    console.log(`  ${row.criterionId}: matched [${row.matched.join(", ")}] missing [${row.missing.join(", ")}]`);
  }
}

function printRisks(report: Assessment): void {
  if (report.screeningRisks.length === 0) return;
  console.log("\nscreening risks:");
  for (const risk of report.screeningRisks) {
    console.log(`  ${risk.severity} ${risk.criterionId}${risk.kind ? ` (${risk.kind})` : ""}: ${risk.explanation}`);
  }
}

function format(score: number | null): string {
  return score === null ? "n/a" : `${score}`;
}
