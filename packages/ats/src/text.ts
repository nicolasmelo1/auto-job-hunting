const LINE_BREAKS = /\r\n?/g;
const INLINE_SPACE = /[ \t\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]+/g;
const ANY_SPACE = /\s+/g;
const READABLE = /[\p{L}\p{N}]/u;
const WORD_CHARACTER = /[\p{L}\p{N}]/u;

/**
 * Normalizes a submitted document: unifies line endings, drops control
 * characters, collapses runs of inline whitespace and blank lines. Line
 * breaks that a human wrote stay where they were.
 */
export function normalizeDocument(raw: string): string {
  const unified = stripControlCharacters(raw.replace(LINE_BREAKS, "\n"));
  const lines = unified.split("\n").map((line) => line.replace(INLINE_SPACE, " ").trim());
  return trimBlankEdges(collapseBlankRuns(lines)).join("\n");
}

export function hasReadableContent(text: string): boolean {
  return READABLE.test(text);
}

/** Flattens any whitespace, including line breaks, for excerpt comparison. */
export function squash(text: string): string {
  return normalizeDocument(text).replace(ANY_SPACE, " ").trim().toLowerCase();
}

/**
 * A quote is grounded when it appears as a whole expression: whitespace may
 * differ, but `Go` satisfied by `Golang` is not evidence.
 */
export function containsQuote(source: string, quote: string): boolean {
  const needle = squash(quote);
  if (needle === "") return false;
  const haystack = squash(source);
  for (let index = haystack.indexOf(needle); index !== -1; index = haystack.indexOf(needle, index + 1)) {
    if (startsAtBoundary(haystack, index) && endsAtBoundary(haystack, index + needle.length)) return true;
  }
  return false;
}

function startsAtBoundary(text: string, index: number): boolean {
  return index === 0 || !WORD_CHARACTER.test(text[index - 1]);
}

function endsAtBoundary(text: string, index: number): boolean {
  return index >= text.length || !WORD_CHARACTER.test(text[index]);
}

/** Keeps tab and line feed; every other control character is noise. */
function stripControlCharacters(text: string): string {
  const kept: string[] = [];
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    const printable = code >= 32 && code !== 127;
    if (printable || code === 9 || code === 10) kept.push(character);
  }
  return kept.join("");
}

function collapseBlankRuns(lines: readonly string[]): string[] {
  const kept: string[] = [];
  for (const line of lines) {
    const previousIsBlank = kept.length > 0 && kept[kept.length - 1] === "";
    if (line === "" && previousIsBlank) continue;
    kept.push(line);
  }
  return kept;
}

function trimBlankEdges(lines: readonly string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start] === "") start += 1;
  while (end > start && lines[end - 1] === "") end -= 1;
  return lines.slice(start, end);
}
