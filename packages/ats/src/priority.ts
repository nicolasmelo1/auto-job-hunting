import type { Priority } from "./types.ts";
import { squash } from "./text.ts";

const BULLET = /^([-*•·]|\d+[.)])\s+/;
const PREFERRED_WORDS = /\b(preferred|nice to have|good to have|bonus|optional|desired|is a plus|a plus)\b/i;
const REQUIRED_WORDS = /\b(required|requires|requirement|must|mandatory|minimum|essential)\b/i;
const PREFERRED_HEADING = /\b(nice to haves?|good to haves?|preferred|bonus|optional|desired|extra credit|a plus)\b/i;
const REQUIRED_HEADING = /\b(requirements?|required|must[ -]?haves?|minimum|qualifications?|essential|what you need)\b/i;

/**
 * Section context decides priority when a bullet stays silent: a list under
 * "Qualifications" is mandatory even without the word "required". Explicit
 * wording in the bullet always wins.
 */
export function resolvePriority(jobText: string, sourceQuote: string, declared: Priority): Priority {
  const explicit = explicitPriority(sourceQuote);
  if (explicit) return explicit;
  return sectionPriority(jobText, sourceQuote) ?? declared;
}

function sectionPriority(jobText: string, sourceQuote: string): Priority | undefined {
  const lines = jobText.split("\n");
  const start = locate(lines, sourceQuote);
  if (start < 0) return undefined;
  for (let index = start; index >= 0; index -= 1) {
    if (isHeading(lines[index], lines[index + 1])) return headingPriority(lines[index]);
  }
  return undefined;
}

function explicitPriority(text: string): Priority | undefined {
  if (PREFERRED_WORDS.test(text)) return "preferred";
  if (REQUIRED_WORDS.test(text)) return "required";
  return undefined;
}

function locate(lines: readonly string[], sourceQuote: string): number {
  const needle = squash(sourceQuote);
  const index = lines.findIndex((line) => squash(line).includes(needle));
  return index;
}

function isHeading(line: string, next: string | undefined): boolean {
  const trimmed = line.trim();
  if (trimmed === "" || trimmed.length > 80) return false;
  if (BULLET.test(trimmed) || /[.,;]$/.test(trimmed)) return false;
  if (trimmed.split(/\s+/).length > 8) return false;
  if (trimmed.endsWith(":")) return true;
  return next !== undefined && BULLET.test(next.trim());
}

function headingPriority(heading: string): Priority | undefined {
  if (PREFERRED_HEADING.test(heading)) return "preferred";
  if (REQUIRED_HEADING.test(heading)) return "required";
  return undefined;
}
