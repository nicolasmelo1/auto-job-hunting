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
  const existing = await readFile(csvPath, "utf8").catch(() => "research_id,company,role,url,content_hash,status,discovered_at\n");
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

function csvCell(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ").trim();
  return /[",]/.test(clean) ? `"${clean.replace(/"/g, '""')}"` : clean;
}
