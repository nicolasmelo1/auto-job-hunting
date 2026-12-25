import type {
  Assessment,
  Criterion,
  EvaluateCriteriaRequest,
  Evaluation,
  EvaluationInput,
  Evaluator,
  ExtractCriteriaRequest,
  Model,
  ModelOptions,
  ParsingOutcome,
  ResumePage,
} from "./types.ts";
import { CRITERIA_SCHEMA, EVALUATIONS_SCHEMA, EVALUATION_SYSTEM, EXTRACTION_SYSTEM } from "./prompts.ts";
import { hasReadableContent, normalizeDocument } from "./text.ts";
import { keywordReport, percentage, screeningRisks, statusIds, summarizeScores, unknownCount } from "./scoring.ts";
import { validateCriterionList, validateExtraction } from "./criteria.ts";
import { AtsError } from "./errors.ts";
import type { KeywordReport } from "./scoring.ts";
import type { ParsedDocument } from "./pdf.ts";
import { completeStructured } from "./model.ts";
import { discoverKeywords } from "./keywords.ts";
import { parseResume } from "./pdf.ts";
import { validateEvaluations } from "./evaluations.ts";

const EVALUATOR_VERSION = "1.1.0";
const MODEL_OPTIONS: ModelOptions = { temperature: 0, topP: 1 };

export { createHttpModel } from "./http-model.ts";
export type { HttpModelConfig } from "./http-model.ts";
export type {
  ApplicationAnswer,
  Assessment,
  Criterion,
  EvaluationInput,
  Evaluator,
  Model,
  ModelRequest,
  ResumeInput,
} from "./types.ts";

export function createATSEvaluator(model: Model): Evaluator {
  return {
    extractCriteria: (jobDescription) => extractCriteria(model, jobDescription),
    evaluateResume: (input) => evaluateResume(model, input),
  };
}

async function extractCriteria(model: Model, jobDescription: string): Promise<Criterion[]> {
  const jobText = normalizeDocument(jobDescription);
  if (!hasReadableContent(jobText)) return [];
  const request: ExtractCriteriaRequest = {
    operation: "extract_criteria",
    system: EXTRACTION_SYSTEM,
    data: { jobDescription },
    schema: CRITERIA_SCHEMA,
    options: MODEL_OPTIONS,
  };
  return completeStructured(model, request, (raw) => validateExtraction(raw, jobText));
}

async function evaluateResume(model: Model, input: EvaluationInput): Promise<Assessment> {
  const document = await parseResume(input.resume);
  if (document.status === "failed") return unassessed(model, { status: "failed", warnings: document.warnings });
  const jobText = normalizeDocument(input.jobDescription);
  const criteria = await resolveCriteria(model, input, jobText);
  if (criteria.length === 0) return unassessed(model, { status: document.status, warnings: document.warnings });
  const evaluations = await evaluateAll(model, criteria, document.pages, input);
  const text = resumeText(document.pages);
  const aliases = input.keywordAliases ?? {};
  const report = keywordReport(criteria, text, aliases);
  const logical = discoverKeywords(criteria, text, aliases);
  const { matchedGroups, totalGroups } = logical;
  return {
    ...buildAssessment(model, document, criteria, evaluations, report),
    keywordDiscoverability: { ...logical, percentage: percentage(matchedGroups, totalGroups) },
  };
}

function resolveCriteria(model: Model, input: EvaluationInput, jobText: string): Promise<Criterion[]> {
  if (input.criteria === undefined) return extractCriteria(model, input.jobDescription);
  return Promise.resolve(validateCriterionList(input.criteria, jobText));
}

async function evaluateAll(
  model: Model,
  criteria: Criterion[],
  pages: readonly ResumePage[],
  input: EvaluationInput,
): Promise<Evaluation[]> {
  const answers = [...(input.applicationAnswers ?? [])];
  const request: EvaluateCriteriaRequest = {
    operation: "evaluate_criteria",
    system: EVALUATION_SYSTEM,
    data: { criteria, resumePages: [...pages], applicationAnswers: answers },
    schema: EVALUATIONS_SCHEMA,
    options: MODEL_OPTIONS,
  };
  const validate = (raw: unknown) => validateEvaluations(raw, criteria, pages, answers);
  try {
    return await completeStructured(model, request, validate);
  } catch (error) {
    if (!(error instanceof AtsError) || error.code !== "INVALID_EVALUATION") throw error;
    return completeStructured(model, {
      ...request,
      system: `${request.system}\nThe previous response failed validation: ${error.message}\nGenerate the complete response again. Use short, exact, contiguous excerpts copied from the cited input. Preserve punctuation and identifiers. Use unknown when no exact excerpt supports a judgment.`,
    }, validate);
  }
}

function buildAssessment(
  model: Model,
  document: ParsedDocument,
  criteria: Criterion[],
  evaluations: Evaluation[],
  report: KeywordReport,
): Omit<Assessment, "keywordDiscoverability"> {
  return {
    parsing: { status: document.status, warnings: document.warnings },
    criteria: evaluations,
    criterionDefinitions: criteria,
    ...modelIdentity(model),
    evaluatorVersion: EVALUATOR_VERSION,
    scores: summarizeScores(criteria, evaluations, report),
    keywordCoverage: report.rows,
    unknownCriteriaCount: unknownCount(criteria, evaluations),
    requiredCriteriaNotMet: statusIds(criteria, evaluations, "required", ["not_met"]),
    requiredCriteriaWithInsufficientEvidence: statusIds(criteria, evaluations, "required", [
      "unknown",
      "partially_met",
    ]),
    screeningRisks: screeningRisks(criteria, evaluations),
  };
}

/** A candidate was never screened, so no score exists to misread. */
function unassessed(model: Model, parsing: ParsingOutcome): Assessment {
  return {
    parsing,
    criteria: [],
    criterionDefinitions: [],
    ...modelIdentity(model),
    evaluatorVersion: EVALUATOR_VERSION,
    scores: { overall: null, fullMatchPercentage: null, required: null, preferred: null, keywordCoverage: null, uncertaintyRange: null },
    keywordDiscoverability: { matchedGroups: 0, totalGroups: 0, percentage: null, criteria: [] },
    keywordCoverage: [],
    unknownCriteriaCount: 0,
    requiredCriteriaNotMet: [],
    requiredCriteriaWithInsufficientEvidence: [],
    screeningRisks: [],
  };
}

function modelIdentity(model: Model): { modelId?: string } {
  return model.modelId ? { modelId: model.modelId } : {};
}

export { createHarnessModel } from "./harness-model.ts";
export type { HarnessAsk, HarnessModelOptions } from "./harness-model.ts";

/** Keyword coverage measures discoverability in the resume itself, never answers. */
function resumeText(pages: readonly ResumePage[]): string {
  return pages.map((page) => page.text).join("\n");
}
