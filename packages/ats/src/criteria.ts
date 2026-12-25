import type { Category, Criterion, Priority } from "./types.ts";
import { containsQuote, squash } from "./text.ts";
import { isRecord, readEnum, readEnvelope, readString } from "./structured.ts";
import { AtsError } from "./errors.ts";
import { resolvePriority } from "./priority.ts";

const CODE = "INVALID_CRITERIA";
const PRIORITIES: readonly Priority[] = ["required", "preferred"];
const CATEGORIES: readonly Category[] = [
  "experience",
  "technical_skill",
  "education",
  "domain",
  "language",
  "eligibility",
  "other",
];

export function validateExtraction(raw: unknown, jobText: string): Criterion[] {
  const items = readEnvelope(raw, "criteria", CODE);
  return validateCriterionList(items, jobText);
}

export function validateCriterionList(items: readonly unknown[], jobText: string): Criterion[] {
  const criteria = items.map((item, position) => readCriterion(item, position, jobText));
  assertDistinct(criteria);
  return criteria;
}

function readCriterion(item: unknown, position: number, jobText: string): Criterion {
  const label = `Criterion ${position + 1}`;
  if (!isRecord(item)) throw new AtsError(CODE, `${label} is not an object.`);
  const sourceQuote = readString(item.sourceQuote, `${label} sourceQuote`, CODE);
  if (!containsQuote(jobText, sourceQuote)) {
    throw new AtsError(CODE, `${label} sourceQuote does not appear in the job description.`);
  }
  const keywords = readKeywords(item.keywords, label);
  const keywordGroups = readKeywordGroups(item.keywordGroups, keywords, sourceQuote);
  return {
    id: readString(item.id, `${label} id`, CODE),
    description: readString(item.description, `${label} description`, CODE),
    sourceQuote,
    priority: resolvePriority(jobText, sourceQuote, readEnum(item.priority, PRIORITIES, `${label} priority`, CODE)),
    category: readEnum(item.category, CATEGORIES, `${label} category`, CODE),
    keywords,
    ...(keywordGroups ? { keywordGroups } : {}),
  };
}

function readKeywords(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) throw new AtsError(CODE, `${label} keywords must be an array.`);
  const seen = new Set<string>();
  const keywords: string[] = [];
  for (const entry of value) {
    const keyword = readString(entry, `${label} keyword`, CODE);
    const key = keyword.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    keywords.push(keyword);
  }
  return keywords;
}

function readKeywordGroups(value: unknown, keywords: readonly string[], quote: string): string[][] | undefined {
  if (!Array.isArray(value) || value.length === 0) return;
  const allowed = new Map(keywords.map((word) => [squash(word), word]));
  const groups: string[][] = [];
  for (const group of value) {
    if (!Array.isArray(group) || group.length === 0) return;
    const terms = group.map((term: unknown) => typeof term === "string" ? allowed.get(squash(term)) : undefined);
    if (!terms.every((term): term is string => term !== undefined)) return;
    groups.push([...new Set(terms)]);
  }
  const operator = groups.length === 1 ? "or" : "and";
  if (operator === "and" && groups.some((group) => group.length !== 1)) return;
  return quoteSupportsList(quote, groups.flat(), operator) ? groups : undefined;
}

function quoteSupportsList(quote: string, terms: string[], operator: "and" | "or"): boolean {
  const words = [...new Set(terms.map(squash))];
  if (words.length < 2) return false;
  const source = squash(quote);
  const opposite = operator === "and" ? /\bor\b/ : /\band\b/;
  if (opposite.test(source) || /\b(?:not|except|neither|without)\b|\band\/or\b/.test(source)) return false;
  const literals = words.sort((a, b) => b.length - a.length).map(escapeRegex);
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}+#])(?:${literals.join("|")})(?![\\p{L}\\p{N}+#])`, "gu");
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== words.length || new Set(matches.map(([word]) => word)).size !== words.length) return false;
  const first = matches[0];
  const last = matches[matches.length - 1];
  const outside = source.slice(0, first.index) + " " + source.slice(last.index + last[0].length);
  if (new RegExp(`\\b${operator}\\b`).test(outside)) return false;
  const gaps = matches.slice(1).map((match, index) =>
    source.slice(matches[index].index + matches[index][0].length, match.index).trim());
  return gaps.at(-1)?.replace(/^,\s*/, "") === operator && gaps.every((gap) =>
    gap === "," || gap.replace(/^,\s*/, "") === operator);
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function assertDistinct(criteria: readonly Criterion[]): void {
  const ids = new Set<string>();
  const descriptions = new Set<string>();
  for (const criterion of criteria) {
    if (ids.has(criterion.id)) throw new AtsError(CODE, `Criterion id "${criterion.id}" appears twice.`);
    ids.add(criterion.id);
    const key = criterion.description.toLowerCase().replace(/\s+/g, " ");
    if (descriptions.has(key)) {
      throw new AtsError(CODE, `Criterion "${criterion.id}" restates another criterion's qualification.`);
    }
    descriptions.add(key);
  }
}
