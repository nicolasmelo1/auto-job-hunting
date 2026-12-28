import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";

export type DiscoveredJob = {
  company: string;
  role: string;
  url: string;
  description: string;
};

export type DiscoveryConfig = {
  sources: readonly string[];
  minDelayMs?: number;
};

/** Computes a stable content hash for idempotent job deduplication. */
export function jobContentHash(job: Pick<DiscoveredJob, "company" | "role" | "description">): string {
  const normalized = [job.company, job.role, job.description]
    .map((part) => part.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim())
    .join("\n");
  return createHash("sha256").update(normalized).digest("hex").slice(0, 16);
}

/** Validates that at least one optional discovery connector is configured. */
export function assertDiscoverySources(config: DiscoveryConfig): void {
  if (config.sources.length === 0) {
    throw new Error("Configure at least 1 discovery source (e.g., ats-public-api, camofox, ats-jobs-mcp, firecrawl, monid, or jobspy).");
  }
}

/** Polite per-host rate limiter to avoid aggressive crawling. */
export function createPoliteLimiter(minDelayMs = 1500): (url: string) => Promise<void> {
  const lastSeen = new Map<string, number>();
  return async (url: string) => {
    const host = new URL(url).host;
    const now = Date.now();
    const waitMs = (lastSeen.get(host) ?? 0) + minDelayMs - now;
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastSeen.set(host, Date.now());
  };
}

/** Appends only new, content-hashed jobs to market_research.csv without overwriting existing rows. */
export async function appendDiscoveredJobs(dataDir: string, jobs: readonly DiscoveredJob[]): Promise<number> {
  const csvPath = join(dataDir, "market_research.csv");
  const existing = await readFile(csvPath, "utf8").catch(() => "research_id,company,title,url,content_hash,status,discovered_at\n");
  const lines = existing.trimEnd().split(/\r?\n/);
  const existingHashes = new Set<string>();
  const existingUrls = new Set<string>();
  let maxId = 0;

  for (const line of lines.slice(1)) {
    const cols = line.split(",");
    const idMatch = /^MR-(\d+)$/.exec(cols[0]?.trim() ?? "");
    if (idMatch) maxId = Math.max(maxId, Number(idMatch[1]));
    if (cols[3]) existingUrls.add(cols[3].trim());
    if (cols[4]) existingHashes.add(cols[4].trim());
  }

  let added = 0;
  const now = new Date().toISOString();
  for (const job of jobs) {
    const hash = jobContentHash(job);
    if (existingHashes.has(hash) || existingUrls.has(job.url.trim())) continue;
    maxId += 1;
    const id = `MR-${String(maxId).padStart(3, "0")}`;
    lines.push([id, csvCell(job.company), csvCell(job.role), csvCell(job.url), hash, "NEW", now].join(","));
    existingHashes.add(hash);
    existingUrls.add(job.url.trim());
    added += 1;
  }

  if (added > 0) {
    await writeFile(csvPath, lines.join("\n") + "\n", "utf8");
  }
  return added;
}

export type CareerBankEntry = {
  name: string;
  careersUrl: string;
  connector: string;
};

/** Parses simple company entries from career-bank.yaml. */
export function parseCareerBank(yaml: string): CareerBankEntry[] {
  const entries: CareerBankEntry[] = [];
  let current: Partial<CareerBankEntry> | undefined;
  const flush = () => {
    if (current?.name && current.careersUrl) {
      entries.push({ name: current.name, careersUrl: current.careersUrl, connector: current.connector ?? "ats-public-api" });
    }
  };
  for (const rawLine of yaml.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line === "companies:") continue;
    const itemMatch = /^-\s+name:\s*(.+)$/.exec(line);
    if (itemMatch) {
      flush();
      current = { name: unquoteYaml(itemMatch[1]) };
      continue;
    }
    if (current) applyCareerBankField(current, line);
  }
  flush();
  return entries;
}

function applyCareerBankField(entry: Partial<CareerBankEntry>, line: string): void {
  const urlMatch = /^careersUrl:\s*(.+)$/.exec(line);
  if (urlMatch) { entry.careersUrl = unquoteYaml(urlMatch[1]); return; }
  const connMatch = /^connector:\s*(.+)$/.exec(line);
  if (connMatch) entry.connector = unquoteYaml(connMatch[1]);
}

function unquoteYaml(value: string): string {
  const trimmed = value.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** Fetches open jobs from public Greenhouse, Lever, or Ashby boards without a browser. */
async function fetchPublicAtsJobs(
  entry: CareerBankEntry,
  fetchImpl: typeof fetch = fetch,
): Promise<DiscoveredJob[]> {
  let parsed: URL;
  try { parsed = new URL(entry.careersUrl); } catch { return []; }
  const host = parsed.hostname.toLowerCase();
  const slug = parsed.pathname.split("/").filter(Boolean)[0];
  if (!slug || slug === "example") return [];

  if (/(?:^|\.)greenhouse\.io$/.test(host)) return fetchGreenhouseJobs(entry.name, slug, fetchImpl);
  if (/(?:^|\.)lever\.co$/.test(host)) return fetchLeverJobs(entry.name, slug, fetchImpl);
  if (/(?:^|\.)ashbyhq\.com$/.test(host)) return fetchAshbyJobs(entry.name, slug, fetchImpl);
  return [];
}

async function fetchGreenhouseJobs(company: string, slug: string, fetchImpl: typeof fetch): Promise<DiscoveredJob[]> {
  const res = await fetchImpl(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs`);
  if (!res.ok) return [];
  const data = (await res.json()) as { jobs?: { title?: string; absolute_url?: string; content?: string }[] };
  return (data.jobs ?? [])
    .filter((j): j is { title: string; absolute_url: string; content?: string } => Boolean(j.title && j.absolute_url))
    .map((j) => ({ company, role: j.title, url: j.absolute_url, description: j.content ?? j.title }));
}

async function fetchLeverJobs(company: string, slug: string, fetchImpl: typeof fetch): Promise<DiscoveredJob[]> {
  const res = await fetchImpl(`https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`);
  if (!res.ok) return [];
  const data = (await res.json()) as { text?: string; hostedUrl?: string; descriptionPlain?: string }[];
  return (Array.isArray(data) ? data : [])
    .filter((j): j is { text: string; hostedUrl: string; descriptionPlain?: string } => Boolean(j.text && j.hostedUrl))
    .map((j) => ({ company, role: j.text, url: j.hostedUrl, description: j.descriptionPlain ?? j.text }));
}

async function fetchAshbyJobs(company: string, slug: string, fetchImpl: typeof fetch): Promise<DiscoveredJob[]> {
  const res = await fetchImpl(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { jobs?: { title?: string; jobUrl?: string; descriptionPlain?: string }[] };
  return (data.jobs ?? [])
    .filter((j): j is { title: string; jobUrl: string; descriptionPlain?: string } => Boolean(j.title && j.jobUrl))
    .map((j) => ({ company, role: j.title, url: j.jobUrl, description: j.descriptionPlain ?? j.title }));
}

async function collectPublicAtsJobs(
  dataDir: string,
  limit: number,
  fetchImpl?: typeof fetch,
): Promise<DiscoveredJob[]> {
  const bankYaml = await readFile(join(dataDir, "career-bank.yaml"), "utf8").catch(() => "");
  if (!bankYaml) return [];
  const collected: DiscoveredJob[] = [];
  for (const company of parseCareerBank(bankYaml)) {
    if (collected.length >= limit) break;
    try {
      const jobs = await fetchPublicAtsJobs(company, fetchImpl);
      collected.push(...jobs.slice(0, limit - collected.length));
    } catch {
      // Skip unreachable boards so one failing host never blocks discovery.
    }
  }
  return collected;
}

async function readNewResearchIds(dataDir: string, limit: number): Promise<string[]> {
  const csv = await readFile(join(dataDir, "market_research.csv"), "utf8").catch(() => "");
  if (!csv.trim()) return [];
  const lines = csv.trimEnd().split(/\r?\n/);
  const headers = lines[0]?.split(",").map((h) => h.trim()) ?? [];
  const idIdx = headers.indexOf("research_id");
  const statusIdx = headers.indexOf("status");
  if (idIdx < 0) return [];

  const ids: string[] = [];
  for (const line of lines.slice(1)) {
    if (ids.length >= limit) break;
    const cols = line.split(",");
    const id = cols[idIdx]?.trim() ?? "";
    const status = statusIdx >= 0 ? (cols[statusIdx]?.trim().toUpperCase() ?? "") : "";
    if (/^MR-\d+$/.test(id) && (!status || status === "NEW")) ids.push(id);
  }
  return ids;
}

/** Discovers jobs from career-bank.yaml (public ATS boards), appends to market_research.csv, and returns up to `limit` NEW research IDs. */
export async function discoverJobsFromCareerBank(
  dataDir: string,
  options: { sources?: readonly string[]; limit?: number; fetchImpl?: typeof fetch } = {},
): Promise<string[]> {
  const limit = Math.max(0, options.limit ?? 5);
  if (limit === 0) return [];
  const sources = options.sources ?? ["ats-public-api"];
  if (sources.includes("ats-public-api")) {
    const collected = await collectPublicAtsJobs(dataDir, limit, options.fetchImpl);
    if (collected.length > 0) await appendDiscoveredJobs(dataDir, collected);
  }
  return readNewResearchIds(dataDir, limit);
}

function csvCell(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ").trim();
  return /[",]/.test(clean) ? `"${clean.replace(/"/g, '""')}"` : clean;
}
