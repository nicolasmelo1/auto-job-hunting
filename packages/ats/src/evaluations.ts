import type { ApplicationAnswer, Criterion, Evaluation, Evidence, EvidenceSource, ResumePage, Status } from "./types.ts";
import { isRecord, readEnum, readEnvelope, readString } from "./structured.ts";
import { AtsError } from "./errors.ts";
import { containsQuote } from "./text.ts";

const CODE = "INVALID_EVALUATION";
const STATUSES: readonly Status[] = ["met", "partially_met", "not_met", "unknown"];
const SOURCES: readonly EvidenceSource[] = ["resume", "application_answer"];
const CITED: readonly Status[] = ["met", "partially_met", "not_met"];

export function validateEvaluations(
  raw: unknown,
  criteria: readonly Criterion[],
  pages: readonly ResumePage[],
  answers: readonly ApplicationAnswer[],
): Evaluation[] {
  const values = readEnvelope(raw, "evaluations", CODE);
  const known = new Set(criteria.map((criterion) => criterion.id));
  const seen = new Set<string>();
  const evaluations = values.map((value) => readEvaluation(value, known, seen, pages, answers));
  const missing = criteria.filter((criterion) => !seen.has(criterion.id)).map((criterion) => criterion.id);
  if (missing.length > 0) throw new AtsError(CODE, `No evaluation was returned for: ${missing.join(", ")}.`);
  return orderByCriteria(criteria, evaluations);
}

function readEvaluation(
  value: unknown,
  known: ReadonlySet<string>,
  seen: Set<string>,
  pages: readonly ResumePage[],
  answers: readonly ApplicationAnswer[],
): Evaluation {
  if (!isRecord(value)) throw new AtsError(CODE, "An evaluation is not an object.");
  const criterionId = readString(value.criterionId, "Evaluation criterionId", CODE);
  if (!known.has(criterionId)) throw new AtsError(CODE, `Criterion "${criterionId}" was not requested.`);
  if (seen.has(criterionId)) throw new AtsError(CODE, `Criterion "${criterionId}" was evaluated twice.`);
  seen.add(criterionId);
  const status = readEnum(value.status, STATUSES, `Status for "${criterionId}"`, CODE);
  return {
    criterionId,
    status,
    evidence: readEvidence(value.evidence, status, pages, answers),
    explanation: readString(value.explanation, `Explanation for "${criterionId}"`, CODE),
  };
}

function readEvidence(
  value: unknown,
  status: Status,
  pages: readonly ResumePage[],
  answers: readonly ApplicationAnswer[],
): Evidence[] {
  if (value !== undefined && value !== null && !Array.isArray(value)) {
    throw new AtsError(CODE, "Evidence must be an array of citations.");
  }
  const entries: readonly unknown[] = Array.isArray(value) ? value : [];
  const evidence = entries.flatMap((entry) => readEvidenceEntry(entry, pages, answers));
  if (CITED.includes(status) && evidence.length === 0) {
    throw new AtsError(CODE, `Status "${status}" needs at least one grounded evidence quote.`);
  }
  return evidence;
}

function readEvidenceEntry(
  entry: unknown,
  pages: readonly ResumePage[],
  answers: readonly ApplicationAnswer[],
): Evidence[] {
  if (!isRecord(entry)) throw new AtsError(CODE, "An evidence entry is not an object.");
  const source = readEnum(entry.source, SOURCES, "Evidence source", CODE);
  const quote = typeof entry.quote === "string" ? entry.quote.trim() : "";
  return quote === "" ? [] : [ground(source, quote, entry.page, pages, answers)];
}

function ground(
  source: EvidenceSource,
  quote: string,
  page: unknown,
  pages: readonly ResumePage[],
  answers: readonly ApplicationAnswer[],
): Evidence {
  if (source === "application_answer") {
    if (!answers.some((answer) => containsQuote(answer.answer, quote))) {
      throw new AtsError(CODE, "Application answer evidence must quote a single submitted answer.");
    }
    return { source, quote };
  }
  return groundInResume(quote, readPage(page), pages);
}

function groundInResume(quote: string, page: number | undefined, pages: readonly ResumePage[]): Evidence {
  if (page === undefined) {
    const whole = pages.map((entry) => entry.text).join("\n");
    if (!containsQuote(whole, quote)) throw new AtsError(CODE, "Resume evidence does not appear in the resume.");
    return { source: "resume", quote };
  }
  const claimed = pages.find((entry) => entry.page === page);
  if (!claimed) throw new AtsError(CODE, `Resume evidence claims page ${page}, which was not submitted.`);
  if (!containsQuote(claimed.text, quote)) {
    throw new AtsError(CODE, `Resume evidence does not appear on page ${page}.`);
  }
  return { source: "resume", quote, page };
}

function readPage(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new AtsError(CODE, "Evidence page must be a 1-based integer page number.");
  }
  return value;
}

function orderByCriteria(criteria: readonly Criterion[], evaluations: readonly Evaluation[]): Evaluation[] {
  const byId = new Map(evaluations.map((evaluation) => [evaluation.criterionId, evaluation]));
  return criteria.flatMap((criterion) => {
    const evaluation = byId.get(criterion.id);
    return evaluation ? [evaluation] : [];
  });
}
