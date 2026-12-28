import { extname, join, resolve } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { readFile, writeFile } from "node:fs/promises";
import type { DiscoveredJob } from "./discovery.ts";
import { createHash } from "node:crypto";
import { optionalFile } from "./artifacts.ts";

export type MarketProfile = {
  cvSha256: string;
  keywords: string[];
  roleTerms: string[];
  candidateLocation: string;
};

export type FilterVerdict = {
  status: "NEW" | "REVIEW" | "REJECTED";
  score: number;
  reason: string;
};

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "have", "will", "your", "are", "was", "were",
  "para", "com", "por", "uma", "dos", "das", "que", "como", "mais", "entre", "sobre", "anos",
  "con", "los", "las", "del", "una", "und", "der", "die", "les", "des", "avec", "pour", "dans",
  "sur", "experience", "skills", "summary", "education", "work", "role", "team", "company",
  "present", "email", "phone", "address", "resume", "curriculum", "name", "city", "country",
]);

const KNOWN_GEO_REGIONS: readonly { pattern: RegExp; canonical: string }[] = [
  { pattern: /\b(?:us|usa|u\.s\.|u\.s\.a\.|united states|america)\b/i, canonical: "united states" },
  { pattern: /,\s*(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b/, canonical: "united states" },
  { pattern: /\b(?:san francisco|new york|seattle|austin|boston|chicago|los angeles|miami|denver|atlanta)\b/i, canonical: "united states" },
  { pattern: /\b(?:uk|u\.k\.|united kingdom|england|scotland|london|manchester|edinburgh)\b/i, canonical: "united kingdom" },
  { pattern: /\b(?:canada|toronto|vancouver|montreal|ottawa)\b/i, canonical: "canada" },
  { pattern: /\b(?:germany|deutschland|berlin|munich|hamburg|frankfurt)\b/i, canonical: "germany" },
  { pattern: /\b(?:france|paris|lyon)\b/i, canonical: "france" },
  { pattern: /\b(?:spain|espana|madrid|barcelona)\b/i, canonical: "spain" },
  { pattern: /\b(?:portugal|lisbon|lisboa|porto)\b/i, canonical: "portugal" },
  { pattern: /\b(?:brazil|brasil|sao paulo|rio de janeiro|curitiba|belo horizonte)\b/i, canonical: "brazil" },
  { pattern: /\b(?:netherlands|amsterdam|rotterdam)\b/i, canonical: "netherlands" },
  { pattern: /\b(?:ireland|dublin)\b/i, canonical: "ireland" },
  { pattern: /\b(?:australia|sydney|melbourne)\b/i, canonical: "australia" },
  { pattern: /\b(?:india|bangalore|bengaluru|mumbai|hyderabad|delhi)\b/i, canonical: "india" },
  { pattern: /\b(?:japan|tokyo|osaka)\b/i, canonical: "japan" },
  { pattern: /\b(?:singapore)\b/i, canonical: "singapore" },
  { pattern: /\b(?:poland|warsaw|krakow)\b/i, canonical: "poland" },
  { pattern: /\b(?:sweden|stockholm)\b/i, canonical: "sweden" },
  { pattern: /\b(?:europe|eu|emea)\b/i, canonical: "europe" },
  { pattern: /\b(?:latam|latin america|south america)\b/i, canonical: "latam" },
  { pattern: /\b(?:north america)\b/i, canonical: "north america" },
  { pattern: /\b(?:apac|asia pacific)\b/i, canonical: "apac" },
];

const COUNTRY_TO_BLOCS: Readonly<Record<string, readonly string[]>> = {
  portugal: ["europe"],
  spain: ["europe"],
  france: ["europe"],
  germany: ["europe"],
  netherlands: ["europe"],
  ireland: ["europe"],
  poland: ["europe"],
  sweden: ["europe"],
  "united kingdom": ["europe"],
  "united states": ["north america"],
  canada: ["north america"],
  brazil: ["latam"],
  japan: ["apac"],
  singapore: ["apac"],
  india: ["apac"],
  australia: ["apac"],
};

const GENERIC_LEVEL_TERMS = new Set(["manager", "lead", "senior", "staff", "principal", "director", "junior", "intern", "head", "chief", "associate"]);

/** Validates extracted CV text and rejects image-only PDFs or untouched template files. */
function validateCvText(text: string): void {
  const trimmed = text.trim();
  if (/^#\s*Your Name\b/m.test(trimmed) || trimmed.includes("Replace this file with your base resume")) {
    throw new Error(
      "Your CV is still the placeholder template ('Your Name'). Replace base-resume-current.md or import your real CV via `pnpm setup`.",
    );
  }
  const words = trimmed.match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  if (trimmed.length < 40 || words.length < 8) {
    throw new Error(
      "Could not extract enough text from your CV (it may be a scanned/image-only PDF). Export a text-selectable PDF or save your CV as Markdown (.md) and re-run `pnpm setup`.",
    );
  }
}

async function readCandidateCv(
  dataDir: string,
  baseResume?: string,
): Promise<{ text: string; sha256: string } | undefined> {
  const candidates = [
    ...(baseResume ? [resolve(dataDir, baseResume)] : []),
    join(dataDir, "master-resume", "base-resume-current.pdf"),
    join(dataDir, "master-resume", "base-resume-current.md"),
  ];
  for (const filePath of candidates) {
    const bytes = await optionalFile(filePath);
    if (!bytes) continue;
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (extname(filePath).toLowerCase() === ".pdf") {
      try {
        const pdf = await getDocumentProxy(new Uint8Array(bytes));
        const { text } = await extractText(pdf, { mergePages: true });
        return { text: String(text ?? ""), sha256 };
      } catch {
        return { text: "", sha256 };
      }
    }
    return { text: bytes.toString("utf8"), sha256 };
  }
  return undefined;
}

function extractProfileKeywords(cvText: string, candidateLocation: string): { keywords: string[]; roleTerms: string[] } {
  const cleanedText = cvText.replace(/\S+@\S+/g, " ").replace(/https?:\/\/\S+/gi, " ");
  const locationParts = new Set(
    candidateLocation.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().split(/[,\s/-]+/).filter((p) => p.length >= 2),
  );
  const counts = new Map<string, number>();
  const normalized = cleanedText.normalize("NFKC").toLowerCase();
  for (const match of normalized.matchAll(/[\p{L}\p{N}][\p{L}\p{N}+#.-]{2,}/gu)) {
    const token = match[0].replace(/^\.+|\.+$/g, "");
    if (token.length < 3 || /^\d+$/.test(token) || STOP_WORDS.has(token)) continue;
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  const keywords = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 40)
    .map(([token]) => token);

  // Skip the first heading line (# Candidate Name) and strip emails/URLs/location to extract role terms.
  const headerLines = cleanedText.split(/\r?\n/).slice(1, 5).join(" ").normalize("NFKC").toLowerCase();
  const roleTerms = [...new Set(
    (headerLines.match(/[\p{L}][\p{L}-]{2,}/gu) ?? []).filter((t) => !STOP_WORDS.has(t) && !locationParts.has(t)),
  )].slice(0, 12);

  return { keywords, roleTerms };
}

/** Ensures dataDir/market-profile.md exists and is up to date with a valid CV. */
export async function ensureMarketProfile(
  dataDir: string,
  candidateLocation: string,
  baseResume?: string,
): Promise<MarketProfile> {
  const cv = await readCandidateCv(dataDir, baseResume);
  if (!cv) {
    throw new Error(`No CV found in ${join(dataDir, "master-resume")}. Run \`pnpm setup\` to import your CV.`);
  }
  validateCvText(cv.text);

  const profilePath = join(dataDir, "market-profile.md");
  const existing = await readFile(profilePath, "utf8").catch(() => "");
  const existingHash = /^- cv_sha256:\s*([a-f0-9]+)/m.exec(existing)?.[1];

  if (existingHash === cv.sha256) {
    const kwLine = /^- keywords:\s*(.+)$/m.exec(existing)?.[1] ?? "";
    const roleLine = /^- role_terms:\s*(.+)$/m.exec(existing)?.[1] ?? "";
    const keywords = kwLine.split(",").map((k) => k.trim()).filter(Boolean);
    const roleTerms = roleLine.split(",").map((k) => k.trim()).filter(Boolean);
    if (keywords.length > 0) return { cvSha256: cv.sha256, keywords, roleTerms, candidateLocation };
  }

  const { keywords, roleTerms } = extractProfileKeywords(cv.text, candidateLocation);
  if (keywords.length === 0) {
    throw new Error("Could not extract any profile keywords from your CV. Check that it contains readable text.");
  }

  const markdown = [
    "# Market Profile",
    "",
    `- cv_sha256: ${cv.sha256}`,
    `- location: ${candidateLocation || "unspecified"}`,
    `- role_terms: ${roleTerms.join(", ")}`,
    `- keywords: ${keywords.join(", ")}`,
    "",
  ].join("\n");
  await writeFile(profilePath, markdown, "utf8");
  return { cvSha256: cv.sha256, keywords, roleTerms, candidateLocation };
}

function detectKnownRegions(text: string, expandBlocs = false): Set<string> {
  const normalized = text.normalize("NFKD").replace(/\p{M}/gu, "");
  const found = new Set<string>();
  for (const { pattern, canonical } of KNOWN_GEO_REGIONS) {
    if (pattern.test(normalized)) {
      found.add(canonical);
      if (expandBlocs) {
        for (const bloc of COUNTRY_TO_BLOCS[canonical] ?? []) found.add(bloc);
      }
    }
  }
  return found;
}

/** Evaluates location compatibility; known foreign locations are rejected and ambiguous ones marked REVIEW. */
export function evaluateLocationFit(
  jobLocation: string | undefined,
  candidateLocation: string,
): { verdict: "ok" | "review" | "reject"; reason: string } {
  const loc = (jobLocation ?? "").trim();
  const cand = candidateLocation.trim();
  if (!loc || !cand) return { verdict: "review", reason: "location-ambiguous" };

  const locLower = loc.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const candParts = cand.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .split(/[,\s/-]+/).filter((p) => p.length >= 3);
  if (candParts.some((part) => locLower.includes(part))) {
    return { verdict: "ok", reason: `location-match(${loc})` };
  }

  const jobRegions = detectKnownRegions(loc, false);
  const candRegions = detectKnownRegions(cand, true);
  if (jobRegions.size > 0) {
    const overlap = [...jobRegions].some((r) => candRegions.has(r));
    if (overlap) return { verdict: "ok", reason: `location-region-match(${loc})` };
    return { verdict: "reject", reason: `location-other-country(${loc})` };
  }

  if (/\b(?:remote|remoto|anywhere|worldwide|global)\b/i.test(locLower)) {
    return { verdict: "ok", reason: `location-remote(${loc})` };
  }
  if (/\b(?:on-?site|in-?office|presencial|hybrid|hibrido)\b/i.test(locLower)) {
    return { verdict: "reject", reason: `location-mismatch(${loc})` };
  }
  return { verdict: "review", reason: `location-ambiguous(${loc})` };
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesWholeWord(haystack: string, term: string): boolean {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(term)}(?![\\p{L}\\p{N}])`, "u").test(haystack);
}

/** Cheap, non-AI pre-filter using whole-word matching, title weighting, and location rules. */
export function prefilterJob(
  job: DiscoveredJob,
  profile: MarketProfile,
): FilterVerdict {
  const loc = evaluateLocationFit(job.location, profile.candidateLocation);
  if (loc.verdict === "reject") return { status: "REJECTED", score: 0, reason: loc.reason };

  const titleText = job.role.normalize("NFKC").toLowerCase();
  const descText = job.description.normalize("NFKC").toLowerCase();
  let score = 0;
  const matched: string[] = [];

  for (const kw of profile.keywords) {
    const titleWeight = GENERIC_LEVEL_TERMS.has(kw) ? 1 : 3;
    if (matchesWholeWord(titleText, kw)) {
      score += titleWeight;
      matched.push(kw);
    } else if (matchesWholeWord(descText, kw)) {
      score += 1;
      matched.push(kw);
    }
  }
  for (const roleTerm of profile.roleTerms) {
    if (matchesWholeWord(titleText, roleTerm)) {
      score += GENERIC_LEVEL_TERMS.has(roleTerm) ? 1 : 4;
    }
  }

  if (score < 2) {
    return { status: "REJECTED", score, reason: `low-score(${score}); ${loc.reason}` };
  }
  const status = loc.verdict === "review" ? "REVIEW" : "NEW";
  return { status, score, reason: `score=${score}(${matched.slice(0, 3).join(",")}); ${loc.reason}` };
}
