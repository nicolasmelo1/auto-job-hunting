import type { Criterion, KeywordDiscoverability } from "./types.ts";

const TOKEN_SEPARATORS = /[^\p{L}\p{N}+#]+/gu;

/**
 * Splits text into comparable tokens; hyphens, slashes and dots are separators,
 * while `+` and `#` stay glued so `C++` never becomes a bare `C`.
 */
function tokenize(text: string): string[] {
  return text.toLowerCase().replace(TOKEN_SEPARATORS, " ").split(" ").filter((token) => token !== "");
}

/** Padded token sequence, so a match has to respect token boundaries. */
export function keywordHaystack(text: string): string {
  return ` ${tokenize(text).join(" ")} `;
}

export type KeywordMatch = { matched: string[]; missing: string[] };

export function matchKeywords(
  haystack: string,
  keywords: readonly string[],
  aliases: Record<string, readonly string[]>,
): KeywordMatch {
  const aliasLookup = buildAliasLookup(aliases);
  const matched: string[] = [];
  const missing: string[] = [];
  for (const keyword of uniqueKeywords(keywords)) {
    const forms = [keyword, ...(aliasLookup.get(keyword.toLowerCase()) ?? [])];
    const present = forms.some((form) => isPresent(haystack, form));
    (present ? matched : missing).push(keyword);
  }
  return { matched, missing };
}

function isPresent(haystack: string, form: string): boolean {
  const tokens = tokenize(form);
  return tokens.length > 0 && haystack.includes(` ${tokens.join(" ")} `);
}

function buildAliasLookup(aliases: Record<string, readonly string[]>): Map<string, string[]> {
  const lookup = new Map<string, string[]>();
  for (const [keyword, forms] of Object.entries(aliases)) {
    lookup.set(keyword.toLowerCase().trim(), [...forms]);
  }
  return lookup;
}

function uniqueKeywords(keywords: readonly string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const keyword of keywords) {
    const trimmed = keyword.trim();
    const key = trimmed.toLowerCase();
    if (trimmed === "" || seen.has(key)) continue;
    seen.add(key);
    unique.push(trimmed);
  }
  return unique;
}

export function discoverKeywords(
  criteria: readonly Criterion[],
  text: string,
  aliases: Record<string, readonly string[]>,
): Omit<KeywordDiscoverability, "percentage"> {
  const haystack = keywordHaystack(text);
  const formsByTerm = equivalentForms(aliases);
  const aggregate = new Map<string, boolean>();
  const rows: KeywordDiscoverability["criteria"] = [];

  for (const criterion of criteria) {
    if (!criterion.keywordGroups) continue;
    const row: KeywordDiscoverability["criteria"][number] = {
      criterionId: criterion.id, matchedGroups: [], missingGroups: [],
    };
    const seen = new Set<string>();
    for (const group of criterion.keywordGroups) {
      const forms = new Set(group.flatMap((term) => formsByTerm.get(keywordHaystack(term)) ?? [keywordHaystack(term)]));
      const key = JSON.stringify([...forms].sort());
      if (seen.has(key)) continue;
      seen.add(key);
      const matched = [...forms].some((form) => haystack.includes(form));
      (matched ? row.matchedGroups : row.missingGroups).push(group);
      aggregate.set(key, matched);
    }
    rows.push(row);
  }
  return {
    matchedGroups: [...aggregate.values()].filter(Boolean).length,
    totalGroups: aggregate.size,
    criteria: rows,
  };
}

function equivalentForms(aliases: Record<string, readonly string[]>): Map<string, string[]> {
  const lookup = new Map<string, string[]>();
  for (const [term, aliasesForTerm] of Object.entries(aliases)) {
    const forms = [term, ...aliasesForTerm].map(keywordHaystack).filter((form) => form.trim());
    const equivalent = [...new Set(forms.flatMap((form) => lookup.get(form) ?? [form]))];
    for (const form of equivalent) lookup.set(form, equivalent);
  }
  return lookup;
}
