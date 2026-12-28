import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { parseCsv } from "./applications.ts";

export type DiscoveredJob = {
  company: string;
  role: string;
  url: string;
  description: string;
  location?: string;
  status?: string;
  reason?: string;
};

export type DiscoveryConfig = {
  sources: readonly string[];
  minDelayMs?: number;
};

export type CareerBankEntry = {
  name: string;
  careersUrl: string;
  connector: string;
};

type DiscoveryWarning = {
  company: string;
  url: string;
  reason: string;
};

export type DiscoveryReport = {
  ids: string[];
  added: number;
  warnings: DiscoveryWarning[];
};

type ConnectorContext = {
  fetchImpl: typeof fetch;
  limit: (url: string) => Promise<void>;
  timeoutMs: number;
  sources: readonly string[];
};

const DEFAULT_HEADER = "research_id,company,title,url,content_hash,status,discovered_at,reason";

/** Computes a stable content hash for idempotent job deduplication. */
export function jobContentHash(job: Pick<DiscoveredJob, "company" | "role" | "description">): string {
  const normalized = [job.company, job.role, job.description]
    .map((part) => part.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim())
    .join("\n");
  return createHash("sha256").update(normalized).digest("hex").slice(0, 16);
}

/** Normalizes a job URL for canonical deduplication (strips fragment, trailing slash, and tracking params). */
export function canonicalJobUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    const ghJid = parsed.searchParams.get("gh_jid");
    parsed.hash = "";
    parsed.search = ghJid ? `?gh_jid=${encodeURIComponent(ghJid)}` : "";
    parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.protocol}//${parsed.hostname.toLowerCase()}${parsed.pathname}${parsed.search}`;
  } catch {
    return rawUrl.trim();
  }
}

/** Validates that at least one optional discovery connector is configured. */
export function assertDiscoverySources(config: DiscoveryConfig): void {
  if (config.sources.length === 0) {
    throw new Error("Configure at least 1 discovery source (e.g., ats-public-api, camofox, or firecrawl).");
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

/** Appends only new jobs to market_research.csv, deduplicating by canonical URL first and content hash second. */
export async function appendDiscoveredJobs(dataDir: string, jobs: readonly DiscoveredJob[]): Promise<number> {
  const csvPath = join(dataDir, "market_research.csv");
  const existing = await readFile(csvPath, "utf8").catch(() => `${DEFAULT_HEADER}\n`);
  const parsedRows = existing.trim() ? parseCsv(existing) : [DEFAULT_HEADER.split(",")];
  const headers = parsedRows[0] ?? DEFAULT_HEADER.split(",");
  const hasReason = headers.includes("reason");
  const { existingUrls, existingHashes, maxId: startMaxId } = indexExistingCsv(headers, parsedRows.slice(1));

  let maxId = startMaxId;
  let added = 0;
  const now = new Date().toISOString();
  const outLines = [headers.map(csvCell).join(","), ...parsedRows.slice(1).map((r) => r.map(csvCell).join(","))];

  for (const job of jobs) {
    const canon = canonicalJobUrl(job.url);
    const hash = jobContentHash(job);
    const sameContentOnly = Boolean(job.description.trim()) && existingHashes.has(hash);
    if (existingUrls.has(canon) || sameContentOnly) continue;
    maxId += 1;
    const id = `MR-${String(maxId).padStart(3, "0")}`;
    const row = buildCsvRow(headers, {
      id,
      company: job.company,
      title: job.role,
      url: job.url,
      hash,
      status: job.status ?? "NEW",
      discoveredAt: now,
      reason: hasReason ? (job.reason ?? "") : "",
    });
    outLines.push(row.map(csvCell).join(","));
    existingUrls.add(canon);
    existingHashes.add(hash);
    added += 1;
  }

  if (added > 0) {
    await writeFile(csvPath, outLines.join("\n") + "\n", "utf8");
  }
  return added;
}

function indexExistingCsv(headers: readonly string[], dataRows: ReadonlyArray<readonly string[]>) {
  const idIdx = headers.indexOf("research_id");
  const urlIdx = headers.indexOf("url");
  const hashIdx = headers.indexOf("content_hash");
  const existingUrls = new Set<string>();
  const existingHashes = new Set<string>();
  let maxId = 0;

  for (const cols of dataRows) {
    const idMatch = /^MR-(\d+)$/.exec(cols[idIdx]?.trim() ?? "");
    if (idMatch) maxId = Math.max(maxId, Number(idMatch[1]));
    if (urlIdx >= 0 && cols[urlIdx]?.trim()) existingUrls.add(canonicalJobUrl(cols[urlIdx]));
    if (hashIdx >= 0 && cols[hashIdx]?.trim()) existingHashes.add(cols[hashIdx].trim());
  }
  return { existingUrls, existingHashes, maxId };
}

function buildCsvRow(
  headers: readonly string[],
  values: { id: string; company: string; title: string; url: string; hash: string; status: string; discoveredAt: string; reason: string },
): string[] {
  const map: Record<string, string> = {
    research_id: values.id,
    company: values.company,
    title: values.title,
    role: values.title,
    url: values.url,
    content_hash: values.hash,
    status: values.status,
    discovered_at: values.discoveredAt,
    reason: values.reason,
  };
  return headers.map((col) => map[col.trim()] ?? "");
}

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

async function fetchWithTimeout(ctx: ConnectorContext, url: string, init?: RequestInit): Promise<Response> {
  await ctx.limit(url);
  const signal = AbortSignal.timeout(ctx.timeoutMs);
  return ctx.fetchImpl(url, { ...init, signal });
}

async function fetchGreenhouseJobs(company: string, slug: string, ctx: ConnectorContext): Promise<DiscoveredJob[]> {
  const res = await fetchWithTimeout(ctx, `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(slug)}/jobs?content=true`);
  if (!res.ok) throw new Error(`Greenhouse API HTTP ${res.status}`);
  const data = (await res.json()) as {
    jobs?: { title?: string; absolute_url?: string; content?: string; location?: { name?: string } }[];
  };
  return (data.jobs ?? [])
    .filter((j): j is { title: string; absolute_url: string; content?: string; location?: { name?: string } } => Boolean(j.title && j.absolute_url))
    .map((j) => ({
      company,
      role: j.title,
      url: j.absolute_url,
      description: j.content ?? j.title,
      location: j.location?.name,
    }));
}

async function fetchLeverJobs(company: string, slug: string, ctx: ConnectorContext): Promise<DiscoveredJob[]> {
  const res = await fetchWithTimeout(ctx, `https://api.lever.co/v0/postings/${encodeURIComponent(slug)}?mode=json`);
  if (!res.ok) throw new Error(`Lever API HTTP ${res.status}`);
  const data = (await res.json()) as {
    text?: string; hostedUrl?: string; descriptionPlain?: string; categories?: { location?: string };
  }[];
  return (Array.isArray(data) ? data : [])
    .filter((j): j is { text: string; hostedUrl: string; descriptionPlain?: string; categories?: { location?: string } } => Boolean(j.text && j.hostedUrl))
    .map((j) => ({
      company,
      role: j.text,
      url: j.hostedUrl,
      description: j.descriptionPlain ?? j.text,
      location: j.categories?.location,
    }));
}

async function fetchAshbyJobs(company: string, slug: string, ctx: ConnectorContext): Promise<DiscoveredJob[]> {
  const res = await fetchWithTimeout(ctx, `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(slug)}`);
  if (!res.ok) throw new Error(`Ashby API HTTP ${res.status}`);
  const data = (await res.json()) as {
    jobs?: { title?: string; jobUrl?: string; descriptionPlain?: string; location?: string }[];
  };
  return (data.jobs ?? [])
    .filter((j): j is { title: string; jobUrl: string; descriptionPlain?: string; location?: string } => Boolean(j.title && j.jobUrl))
    .map((j) => ({
      company,
      role: j.title,
      url: j.jobUrl,
      description: j.descriptionPlain ?? j.title,
      location: j.location,
    }));
}

async function fetchWorkableJobs(company: string, slug: string, ctx: ConnectorContext): Promise<DiscoveredJob[]> {
  const res = await fetchWithTimeout(ctx, `https://apply.workable.com/api/v3/accounts/${encodeURIComponent(slug)}/jobs`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "", location: [], department: [], worktype: [], remote: [] }),
  });
  if (!res.ok) throw new Error(`Workable API HTTP ${res.status}`);
  const data = (await res.json()) as {
    results?: { title?: string; shortcode?: string; location?: { city?: string; country?: string }; remote?: boolean }[];
  };
  return (data.results ?? [])
    .filter((j): j is { title: string; shortcode: string; location?: { city?: string; country?: string }; remote?: boolean } => Boolean(j.title && j.shortcode))
    .map((j) => ({
      company,
      role: j.title,
      url: `https://apply.workable.com/${encodeURIComponent(slug)}/j/${encodeURIComponent(j.shortcode)}/`,
      description: j.title,
      location: [j.location?.city, j.location?.country, j.remote ? "Remote" : ""].filter(Boolean).join(", "),
    }));
}

function detectAtsFromUrl(rawUrl: string): { kind: "greenhouse" | "lever" | "ashby" | "workable"; slug: string } | undefined {
  let parsed: URL;
  try { parsed = new URL(rawUrl); } catch { return undefined; }
  const host = parsed.hostname.toLowerCase();
  const slug = parsed.pathname.split("/").filter(Boolean)[0];
  if (!slug || slug === "example") return undefined;
  if (/(?:^|\.)greenhouse\.io$/.test(host)) return { kind: "greenhouse", slug };
  if (/(?:^|\.)lever\.co$/.test(host)) return { kind: "lever", slug };
  if (/(?:^|\.)ashbyhq\.com$/.test(host)) return { kind: "ashby", slug };
  if (/(?:^|\.)workable\.com$/.test(host)) return { kind: "workable", slug };
  return undefined;
}

function detectEmbeddedAts(html: string): { kind: "greenhouse" | "lever" | "ashby" | "workable"; slug: string } | undefined {
  const patterns: [{ kind: "greenhouse" | "lever" | "ashby" | "workable"; regex: RegExp }][] = [
    [{ kind: "greenhouse", regex: /https?:\/\/(?:job-)?boards\.greenhouse\.io\/([a-zA-Z0-9_-]+)/i }],
    [{ kind: "lever", regex: /https?:\/\/jobs\.lever\.co\/([a-zA-Z0-9_-]+)/i }],
    [{ kind: "ashby", regex: /https?:\/\/jobs\.ashbyhq\.com\/([a-zA-Z0-9_-]+)/i }],
    [{ kind: "workable", regex: /https?:\/\/apply\.workable\.com\/([a-zA-Z0-9_-]+)/i }],
  ];
  for (const [{ kind, regex }] of patterns) {
    const match = regex.exec(html);
    if (match?.[1] && match[1].toLowerCase() !== "embed") return { kind, slug: match[1] };
  }
  return undefined;
}

async function fetchByAtsKind(
  company: string,
  ats: { kind: "greenhouse" | "lever" | "ashby" | "workable"; slug: string },
  ctx: ConnectorContext,
): Promise<DiscoveredJob[]> {
  switch (ats.kind) {
    case "greenhouse": return fetchGreenhouseJobs(company, ats.slug, ctx);
    case "lever": return fetchLeverJobs(company, ats.slug, ctx);
    case "ashby": return fetchAshbyJobs(company, ats.slug, ctx);
    case "workable": return fetchWorkableJobs(company, ats.slug, ctx);
  }
}

async function fetchCompanyJobs(
  entry: CareerBankEntry,
  ctx: ConnectorContext,
): Promise<{ jobs: DiscoveredJob[]; warning?: DiscoveryWarning }> {
  const directAts = detectAtsFromUrl(entry.careersUrl);
  if (directAts) {
    return { jobs: await fetchByAtsKind(entry.name, directAts, ctx) };
  }
  if (entry.careersUrl.trim() === "https://boards.greenhouse.io/example") return { jobs: [] };

  const res = await fetchWithTimeout(ctx, entry.careersUrl);
  if (!res.ok) {
    return { jobs: [], warning: { company: entry.name, url: entry.careersUrl, reason: `HTTP ${res.status}` } };
  }
  const html = await res.text();
  const embedded = detectEmbeddedAts(html);
  if (embedded) {
    return { jobs: await fetchByAtsKind(entry.name, embedded, ctx) };
  }

  return {
    jobs: [],
    warning: {
      company: entry.name,
      url: entry.careersUrl,
      reason: "Custom career page without a detected public ATS (Greenhouse/Lever/Ashby/Workable); configure Camofox or Firecrawl to scrape it.",
    },
  };
}

/** Round-robin distribution across companies so one company never starves others. */
export function roundRobinJobs(byCompany: ReadonlyMap<string, readonly DiscoveredJob[]>, limit: number): DiscoveredJob[] {
  const queues = [...byCompany.values()].map((jobs) => [...jobs]);
  const selected: DiscoveredJob[] = [];
  while (selected.length < limit) {
    let progressed = false;
    for (const queue of queues) {
      const next = queue.shift();
      if (!next) continue;
      selected.push(next);
      progressed = true;
      if (selected.length >= limit) break;
    }
    if (!progressed) break;
  }
  return selected;
}

async function readNewResearchIds(dataDir: string, limit: number): Promise<string[]> {
  const csv = await readFile(join(dataDir, "market_research.csv"), "utf8").catch(() => "");
  if (!csv.trim()) return [];
  const rows = parseCsv(csv);
  const headers = rows[0]?.map((h) => h.trim()) ?? [];
  const idIdx = headers.indexOf("research_id");
  const statusIdx = headers.indexOf("status");
  if (idIdx < 0) return [];

  const ids: string[] = [];
  for (const cols of rows.slice(1)) {
    if (ids.length >= limit) break;
    const id = cols[idIdx]?.trim() ?? "";
    const status = statusIdx >= 0 ? (cols[statusIdx]?.trim().toUpperCase() ?? "") : "";
    if (/^MR-\d+$/.test(id) && (!status || status === "NEW")) ids.push(id);
  }
  return ids;
}

async function loadExistingUrlSet(dataDir: string): Promise<Set<string>> {
  const csv = await readFile(join(dataDir, "market_research.csv"), "utf8").catch(() => "");
  if (!csv.trim()) return new Set();
  const rows = parseCsv(csv);
  const headers = rows[0]?.map((h) => h.trim()) ?? [];
  const urlIdx = headers.indexOf("url");
  if (urlIdx < 0) return new Set();
  return new Set(rows.slice(1).map((r) => canonicalJobUrl(r[urlIdx] ?? "")).filter(Boolean));
}

async function collectFreshByCompany(
  bankYaml: string,
  existingUrls: ReadonlySet<string>,
  ctx: ConnectorContext,
): Promise<{ byCompany: Map<string, DiscoveredJob[]>; warnings: DiscoveryWarning[] }> {
  const byCompany = new Map<string, DiscoveredJob[]>();
  const warnings: DiscoveryWarning[] = [];
  for (const company of parseCareerBank(bankYaml)) {
    try {
      const result = await fetchCompanyJobs(company, ctx);
      if (result.warning) warnings.push(result.warning);
      const fresh = result.jobs.filter((j) => !existingUrls.has(canonicalJobUrl(j.url)));
      if (fresh.length > 0) byCompany.set(company.name, fresh);
    } catch (error) {
      warnings.push({
        company: company.name,
        url: company.careersUrl,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { byCompany, warnings };
}

/** Discovers jobs from career-bank.yaml, deduplicates before limiting, distributes round-robin, and reports warnings. */
export async function discoverJobsReport(
  dataDir: string,
  options: {
    sources?: readonly string[];
    limit?: number;
    fetchImpl?: typeof fetch;
    minDelayMs?: number;
    timeoutMs?: number;
    filterJob?: (job: DiscoveredJob) => { keep: boolean; reason: string };
  } = {},
): Promise<DiscoveryReport> {
  const limit = Math.max(0, options.limit ?? 5);
  if (limit === 0) return { ids: [], added: 0, warnings: [] };

  const ctx: ConnectorContext = {
    fetchImpl: options.fetchImpl ?? fetch,
    limit: createPoliteLimiter(options.minDelayMs ?? 0),
    timeoutMs: options.timeoutMs ?? 15_000,
    sources: options.sources ?? ["ats-public-api"],
  };

  const bankYaml = await readFile(join(dataDir, "career-bank.yaml"), "utf8").catch(() => "");
  let warnings: DiscoveryWarning[] = [];
  let added = 0;

  if (bankYaml) {
    const existingUrls = await loadExistingUrlSet(dataDir);
    const collected = await collectFreshByCompany(bankYaml, existingUrls, ctx);
    warnings = collected.warnings;
    const distributed = roundRobinJobs(collected.byCompany, limit);
    const annotated = options.filterJob
      ? distributed.map((job) => {
          const verdict = options.filterJob!(job);
          return { ...job, status: verdict.keep ? "NEW" : "REJECTED", reason: verdict.reason };
        })
      : distributed;
    if (annotated.length > 0) added = await appendDiscoveredJobs(dataDir, annotated);
  }

  const ids = await readNewResearchIds(dataDir, limit);
  return { ids, added, warnings };
}

/** Discovers jobs from career-bank.yaml and returns up to `limit` NEW research IDs. */
export async function discoverJobsFromCareerBank(
  dataDir: string,
  options: { sources?: readonly string[]; limit?: number; fetchImpl?: typeof fetch; minDelayMs?: number } = {},
): Promise<string[]> {
  const report = await discoverJobsReport(dataDir, options);
  return report.ids;
}

function csvCell(value: string): string {
  const clean = value.replace(/[\r\n]+/g, " ").trim();
  return /[",]/.test(clean) ? `"${clean.replace(/"/g, '""')}"` : clean;
}
