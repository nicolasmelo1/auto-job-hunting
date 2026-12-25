import type { Criterion, Evaluation, KeywordCoverage, Priority, Scores, ScreeningRisk, Status } from "./types.ts";
import { keywordHaystack, matchKeywords } from "./keywords.ts";

const WEIGHT: Record<Priority, number> = { required: 2, preferred: 1 };
const VALUE: Record<Status, number> = { met: 1, partially_met: 0.5, not_met: 0, unknown: 0 };

export type KeywordReport = { rows: KeywordCoverage[]; matched: number; total: number };

export function keywordReport(
  criteria: readonly Criterion[],
  text: string,
  aliases: Record<string, readonly string[]>,
): KeywordReport {
  const haystack = keywordHaystack(text);
  const rows: KeywordCoverage[] = [];
  let matched = 0;
  let total = 0;
  for (const criterion of criteria) {
    const result = matchKeywords(haystack, criterion.keywords, aliases);
    matched += result.matched.length;
    total += result.matched.length + result.missing.length;
    rows.push({ criterionId: criterion.id, matched: result.matched, missing: result.missing });
  }
  return { rows, matched, total };
}

export function summarizeScores(
  criteria: readonly Criterion[],
  evaluations: readonly Evaluation[],
  report: KeywordReport,
): Scores {
  const statusOf = statusLookup(evaluations);
  const earned = (criterion: Criterion) => VALUE[statusOf(criterion.id)];
  const optimistic = (criterion: Criterion) => (statusOf(criterion.id) === "unknown" ? 1 : earned(criterion));
  const overall = weightedScore(criteria, earned);
  const upper = weightedScore(criteria, optimistic);
  return {
    overall,
    fullMatchPercentage: percentage(criteria.filter(({ id }) => statusOf(id) === "met").length, criteria.length),
    required: weightedScore(requiredOnly(criteria), earned),
    preferred: weightedScore(preferredOnly(criteria), earned),
    keywordCoverage: percentage(report.matched, report.total),
    uncertaintyRange: overall === null || upper === null ? null : { lower: overall, upper },
  };
}

export function screeningRisks(
  criteria: readonly Criterion[],
  evaluations: readonly Evaluation[],
): ScreeningRisk[] {
  const statusOf = statusLookup(evaluations);
  return criteria.flatMap((criterion) => {
    const risk = riskFor(criterion, statusOf(criterion.id));
    return risk ? [risk] : [];
  });
}

export function statusIds(
  criteria: readonly Criterion[],
  evaluations: readonly Evaluation[],
  priority: Priority,
  statuses: readonly Status[],
): string[] {
  const statusOf = statusLookup(evaluations);
  return criteria
    .filter((criterion) => criterion.priority === priority && statuses.includes(statusOf(criterion.id)))
    .map((criterion) => criterion.id);
}

export function unknownCount(criteria: readonly Criterion[], evaluations: readonly Evaluation[]): number {
  const statusOf = statusLookup(evaluations);
  return criteria.filter((criterion) => statusOf(criterion.id) === "unknown").length;
}

function riskFor(criterion: Criterion, status: Status): ScreeningRisk | null {
  const mandatory = criterion.priority === "required";
  if (status === "not_met") return unmetRisk(criterion, mandatory);
  if (!mandatory) return null;
  if (status === "partially_met") {
    return {
      criterionId: criterion.id,
      severity: "medium",
      kind: "mandatory_gap",
      explanation: "A required qualification is only partially evidenced.",
    };
  }
  if (status === "unknown") {
    return {
      criterionId: criterion.id,
      severity: "medium",
      kind: "insufficient_evidence",
      explanation: "A required qualification has no evidence either way, so it is not a finding of absence.",
    };
  }
  return null;
}

function unmetRisk(criterion: Criterion, mandatory: boolean): ScreeningRisk {
  const eligibility = mandatory && criterion.category === "eligibility";
  if (eligibility) {
    return {
      criterionId: criterion.id,
      severity: "high",
      kind: "hard_eligibility_failure",
      explanation: "A stated eligibility restriction is not met on the candidate's own evidence.",
    };
  }
  return {
    criterionId: criterion.id,
    severity: mandatory ? "high" : "low",
    kind: mandatory ? "mandatory_gap" : "preferred_gap",
    explanation: mandatory ? "A required qualification is not met." : "A preferred qualification is not met.",
  };
}

function statusLookup(evaluations: readonly Evaluation[]): (id: string) => Status {
  const byId = new Map(evaluations.map((evaluation) => [evaluation.criterionId, evaluation.status]));
  return (id: string) => byId.get(id) ?? "unknown";
}

function weightedScore(criteria: readonly Criterion[], valueOf: (criterion: Criterion) => number): number | null {
  const total = criteria.reduce((sum, criterion) => sum + WEIGHT[criterion.priority], 0);
  if (total === 0) return null;
  const earned = criteria.reduce((sum, criterion) => sum + WEIGHT[criterion.priority] * valueOf(criterion), 0);
  return round((earned / total) * 100);
}

function requiredOnly(criteria: readonly Criterion[]): Criterion[] {
  return criteria.filter((criterion) => criterion.priority === "required");
}

function preferredOnly(criteria: readonly Criterion[]): Criterion[] {
  return criteria.filter((criterion) => criterion.priority === "preferred");
}

export function percentage(matched: number, total: number): number | null {
  return total === 0 ? null : round((matched / total) * 100);
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
