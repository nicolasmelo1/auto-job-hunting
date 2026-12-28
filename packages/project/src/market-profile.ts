import { extname, join, resolve } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { readFile, writeFile } from "node:fs/promises";
import type { DiscoveredJob } from "./discovery.ts";
import { createHash } from "node:crypto";
import { optionalFile } from "./artifacts.ts";

export type MarketProfile = {
  cvSha256: string;
  keywords: string[];
  candidateLocation: string;
};

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "have", "will", "your", "are", "was", "were",
  "para", "com", "por", "uma", "dos", "das", "que", "como", "mais", "entre", "sobre", "anos",
  "con", "los", "las", "del", "una", "por", "para", "como", "sobre", "und", "der", "die", "das",
  "les", "des", "avec", "pour", "dans", "sur", "experience", "skills", "summary", "education",
  "work", "role", "team", "company", "present", "email", "phone", "address", "resume", "curriculum",
]);

/** Reads a candidate CV (PDF or Markdown/text in any language) and returns plain text + SHA-256. */
export async function readCandidateCv(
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
        return { text: bytes.toString("utf8"), sha256 };
      }
    }
    return { text: bytes.toString("utf8"), sha256 };
  }
  return undefined;
}

/** Extracts language-agnostic high-signal keywords from CV text. */
export function extractProfileKeywords(cvText: string): string[] {
  const counts = new Map<string, number>();
  const normalized = cvText.normalize("NFKC").toLowerCase();
  for (const match of normalized.matchAll(/[\p{L}\p{N}][\p{L}\p{N}+#.-]{2,}/gu)) {
    const token = match[0].replace(/^\.+|\.+$/g, "");
    if (token.length < 3 || /^\d+$/.test(token) || STOP_WORDS.has(token)) continue;
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 40)
    .map(([token]) => token);
}

/** Ensures dataDir/market-profile.md exists and is up to date with the current CV hash. */
export async function ensureMarketProfile(
  dataDir: string,
  candidateLocation: string,
  baseResume?: string,
): Promise<MarketProfile> {
  const cv = await readCandidateCv(dataDir, baseResume);
  const profilePath = join(dataDir, "market-profile.md");
  const existing = await readFile(profilePath, "utf8").catch(() => "");
  const existingHash = /^- cv_sha256:\s*([a-f0-9]+)/m.exec(existing)?.[1];

  if (cv && existingHash === cv.sha256) {
    const kwLine = /^- keywords:\s*(.+)$/m.exec(existing)?.[1] ?? "";
    const keywords = kwLine.split(",").map((k) => k.trim()).filter(Boolean);
    return { cvSha256: cv.sha256, keywords, candidateLocation };
  }

  const keywords = cv ? extractProfileKeywords(cv.text) : [];
  const cvSha256 = cv?.sha256 ?? "none";
  const markdown = [
    "# Market Profile",
    "",
    `- cv_sha256: ${cvSha256}`,
    `- location: ${candidateLocation || "unspecified"}`,
    `- keywords: ${keywords.join(", ")}`,
    "",
  ].join("\n");
  await writeFile(profilePath, markdown, "utf8");
  return { cvSha256, keywords, candidateLocation };
}

/** Evaluates location compatibility without silently dropping ambiguous locations. */
export function evaluateLocationFit(
  jobLocation: string | undefined,
  candidateLocation: string,
): { compatible: boolean; reason: string } {
  const loc = (jobLocation ?? "").trim();
  const cand = candidateLocation.trim();
  if (!loc || !cand) return { compatible: true, reason: "location-ambiguous" };

  const locLower = loc.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const candParts = cand.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .split(/[,\s/-]+/).filter((p) => p.length >= 3);

  if (candParts.some((part) => locLower.includes(part))) {
    return { compatible: true, reason: `location-match(${loc})` };
  }
  if (/\b(?:remote|remoto|anywhere|worldwide|global)\b/i.test(locLower)) {
    const restricted = /\b(?:us only|usa only|united states only|uk only|eu only)\b/i.test(locLower);
    if (restricted) return { compatible: false, reason: `location-restricted(${loc})` };
    return { compatible: true, reason: `location-remote(${loc})` };
  }
  if (/\b(?:on-?site|in-?office|presencial|hybrid|hibrido)\b/i.test(locLower)) {
    return { compatible: false, reason: `location-mismatch(${loc})` };
  }
  return { compatible: true, reason: `location-ambiguous(${loc})` };
}

/** Cheap, non-AI pre-filter scoring a discovered job against the candidate's CV profile and location. */
export function prefilterJob(
  job: DiscoveredJob,
  profile: MarketProfile,
): { keep: boolean; reason: string } {
  const loc = evaluateLocationFit(job.location, profile.candidateLocation);
  if (!loc.compatible) return { keep: false, reason: loc.reason };

  if (profile.keywords.length === 0) {
    return { keep: true, reason: `no-cv-keywords; ${loc.reason}` };
  }

  const haystack = `${job.role} ${job.description}`.normalize("NFKC").toLowerCase();
  const matched = profile.keywords.filter((kw) => haystack.includes(kw));
  if (matched.length === 0) {
    return { keep: false, reason: `no-profile-keyword-match; ${loc.reason}` };
  }
  return { keep: true, reason: `matched(${matched.slice(0, 3).join(",")}); ${loc.reason}` };
}
