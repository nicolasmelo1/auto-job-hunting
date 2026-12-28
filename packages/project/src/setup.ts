import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { homedir, platform } from "node:os";
import { createInterface } from "node:readline/promises";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

export type SetupAnswers = {
  dataDir: string;
  candidateLocation: string;
  baseResume?: string;
  agent: "claude-code" | "codex" | "antigravity" | "hermes";
  useTelegram: boolean;
  telegramOperatorId?: string;
  discoverySources: string[];
};

/** Copies a user-provided CV (PDF or Markdown) into dataDir/master-resume/ and returns the saved path. */
export async function importBaseResume(dataDir: string, sourcePath: string): Promise<string> {
  const cleaned = sourcePath.trim().replace(/^["']|["']$/g, "");
  const resolved = resolve(cleaned);
  const ext = extname(resolved).toLowerCase() === ".pdf" ? ".pdf" : ".md";
  const destination = join(dataDir, "master-resume", `base-resume-current${ext}`);
  await mkdir(join(dataDir, "master-resume"), { recursive: true });
  await copyFile(resolved, destination);
  return destination;
}

export const DISCOVERY_SOURCES = [
  { id: "ats-public-api", desc: "Free — reads Greenhouse, Lever, Ashby & Workable boards directly (and auto-detects them on custom career pages)" },
] as const;

/** Parses comma-separated numbers (e.g. "1,2") or source IDs into validated discovery source IDs. */
export function parseDiscoverySelection(input: string): string[] {
  const trimmed = input.trim();
  if (!trimmed) return ["ats-public-api"];
  const picked: string[] = [];
  for (const token of trimmed.split(/[,\s]+/).filter(Boolean)) {
    const num = Number(token);
    if (Number.isInteger(num) && num >= 1 && num <= DISCOVERY_SOURCES.length) {
      picked.push(DISCOVERY_SOURCES[num - 1].id);
    } else if (DISCOVERY_SOURCES.some((s) => s.id === token.toLowerCase())) {
      picked.push(token.toLowerCase());
    }
  }
  return picked.length > 0 ? [...new Set(picked)] : ["ats-public-api"];
}

/** Appends target company career URLs to career-bank.yaml without duplicating existing entries. */
export async function addCompaniesToCareerBank(dataDir: string, urlsInput: string): Promise<number> {
  const urls = urlsInput.split(/[,\s]+/).map((u) => u.trim()).filter((u) => /^https?:\/\//i.test(u));
  if (urls.length === 0) return 0;
  const bankPath = join(dataDir, "career-bank.yaml");
  const existing = existsSync(bankPath) ? await readFile(bankPath, "utf8") : "companies:\n";
  const entries: string[] = [];
  for (const url of urls) {
    if (existing.includes(url)) continue;
    const host = new URL(url).hostname.toLowerCase();
    const isPublicAts = /(greenhouse\.io|lever\.co|ashbyhq\.com)$/.test(host);
    const connector = isPublicAts ? "ats-public-api" : "camofox";
    const name = inferCompanyName(url);
    entries.push(`  - name: ${JSON.stringify(name)}\n    careersUrl: ${JSON.stringify(url)}\n    connector: ${connector}`);
  }
  if (entries.length === 0) return 0;
  const base = existing.includes("companies:") ? existing.trimEnd() : `${existing.trimEnd()}\ncompanies:`;
  await writeFile(bankPath, `${base}\n${entries.join("\n")}\n`, "utf8");
  return entries.length;
}

const GENERIC_SUBDOMAINS = new Set(["www", "careers", "jobs", "about", "apply", "boards", "job-boards", "work", "join", "pt", "se", "en", "us", "eu", "uk", "de", "fr", "es", "br"]);

function inferCompanyName(url: string): string {
  const parsed = new URL(url);
  const parts = parsed.pathname.split("/").filter(Boolean);
  if (/(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com)$/i.test(parsed.hostname) && parts[0]) {
    return parts[0];
  }
  const labels = parsed.hostname.toLowerCase().split(".").filter(Boolean);
  const meaningful = labels.slice(0, -1).filter((label) => !GENERIC_SUBDOMAINS.has(label));
  return meaningful.at(-1) ?? labels[0] ?? parsed.hostname;
}

function splitTopLevelSections(yaml: string): { key: string; lines: string[] }[] {
  const sections: { key: string; lines: string[] }[] = [];
  for (const line of yaml.replace(/\r\n?/g, "\n").split("\n")) {
    const rootMatch = /^([a-zA-Z0-9_-]+):/.exec(line);
    if (rootMatch) {
      sections.push({ key: rootMatch[1], lines: [line] });
    } else if (sections.length > 0) {
      sections[sections.length - 1].lines.push(line);
    } else if (line.trim()) {
      sections.push({ key: "", lines: [line] });
    }
  }
  return sections;
}

function replaceSubEntry(sectionLines: string[], subKeyPrefix: string, replacementLines: string[]): string[] {
  const header = sectionLines[0];
  const kept: string[] = [header];
  let skipping = false;
  for (const line of sectionLines.slice(1)) {
    const isSubKey = /^ {2}[^\s#]/.test(line);
    if (isSubKey) {
      skipping = line.startsWith(subKeyPrefix);
    }
    if (!skipping) kept.push(line);
  }
  while (kept.length > 1 && kept.at(-1)?.trim() === "") kept.pop();
  return [...kept, ...replacementLines];
}

/** Merges the career workflow (and optional telegram plugin) into config.yaml without duplicating root keys. */
export function upsertAmyConfig(existing: string, snippet: string): string {
  const cleaned = existing
    .replace(/# --- auto-job-hunting \(managed by pnpm setup\) ---\r?\n?/g, "")
    .replace(/# --- end auto-job-hunting ---\r?\n?/g, "")
    .trim();

  const existingSections = cleaned ? splitTopLevelSections(cleaned) : [];
  const snippetSections = splitTopLevelSections(snippet.trim());

  for (const incoming of snippetSections) {
    const subKey = incoming.lines[1]?.match(/^( {2}[^:]+:)/)?.[1];
    const target = existingSections.find((s) => s.key === incoming.key);
    if (!target) {
      existingSections.push(incoming);
    } else if (subKey) {
      target.lines = replaceSubEntry(target.lines, subKey, incoming.lines.slice(1));
    }
  }

  return existingSections.map((s) => s.lines.join("\n").trimEnd()).join("\n\n") + "\n";
}

export function defaultDataDir(): string {
  return join(homedir(), ".career");
}

export function checkPrerequisites(): { ok: boolean; missing: { tool: string; hint: string }[] } {
  const os = platform();
  const checks: { tool: string; args: string[]; hint: string }[] = [
    { tool: "node", args: ["--version"], hint: "Install Node.js 22+: https://nodejs.org" },
    { tool: "pnpm", args: ["--version"], hint: "Install pnpm: corepack enable && corepack prepare pnpm@12.23.0 --activate" },
    {
      tool: "amy",
      args: ["--version"],
      hint: os === "win32"
        ? "Install Amy (0.11+): see https://github.com/nicolasmelo1/amy#install"
        : "Install Amy (0.11+): see https://github.com/nicolasmelo1/amy#install",
    },
    {
      tool: "sf",
      args: ["--version"],
      hint: "Install software-factory (sf 0.4+): cargo install software-factory (or download release binary for your OS)",
    },
  ];
  const missing: { tool: string; hint: string }[] = [];
  for (const check of checks) {
    try {
      execFileSync(check.tool, check.args, { stdio: "ignore", shell: os === "win32" });
    } catch {
      missing.push({ tool: check.tool, hint: check.hint });
    }
  }
  return { ok: missing.length === 0, missing };
}

export async function initializeDataDir(dataDir: string): Promise<void> {
  await mkdir(join(dataDir, "master-resume"), { recursive: true });
  await mkdir(join(dataDir, "applications"), { recursive: true });

  await writeIfMissing(
    join(dataDir, "master-resume", "base-resume-current.md"),
    [
      "# Your Name",
      "Role Title | City, Country | email@example.com | github.com/you",
      "",
      "## Summary",
      "Replace this file with your base resume in Markdown. The evidence bank will grow automatically as you apply.",
      "",
      "## Experience",
      "### Company Name (YYYY - Present)",
      "- Key achievement with measurable impact.",
      "",
      "## Skills",
      "TypeScript, Node.js, ...",
      "",
    ].join("\n"),
  );
  await writeIfMissing(
    join(dataDir, "master-resume", "evidence_bank.csv"),
    "id,category,claim,evidence,source,verified_at\n",
  );
  await writeIfMissing(
    join(dataDir, "market_research.csv"),
    "research_id,company,title,url,content_hash,status,discovered_at\n",
  );
  await writeIfMissing(
    join(dataDir, "applications.md"),
    "# Applications\n\n| Research ID | Company | Role | Stage | Updated |\n| :--- | :--- | :--- | :--- | :--- |\n",
  );
  await writeIfMissing(
    join(dataDir, "career-bank.yaml"),
    [
      "# Target companies to monitor for matching roles.",
      "companies:",
      "  - name: Example Company",
      "    careersUrl: https://boards.greenhouse.io/example",
      "    # Optional: lever, ashby, greenhouse, or custom",
      "    connector: ats-public-api",
      "",
    ].join("\n"),
  );
}

/** Saves or updates a key=value entry in ~/.amy/.env without overwriting other variables. */
export async function saveAmyEnvVar(amyDir: string, key: string, value: string): Promise<string> {
  await mkdir(amyDir, { recursive: true });
  const envPath = join(amyDir, ".env");
  const existing = existsSync(envPath) ? await readFile(envPath, "utf8") : "";
  const lines = existing ? existing.replace(/\r\n?/g, "\n").trimEnd().split("\n") : [];
  const prefix = `${key}=`;
  const entry = `${key}=${value.trim()}`;
  const index = lines.findIndex((line) => line.startsWith(prefix));
  if (index >= 0) {
    lines[index] = entry;
  } else {
    lines.push(entry);
  }
  await writeFile(envPath, lines.join("\n") + "\n", { encoding: "utf8", mode: 0o600 });
  return envPath;
}

export function agentPluginPackage(agent: SetupAnswers["agent"]): string {
  switch (agent) {
    case "claude-code": return "@amykit/plugin-claude";
    case "codex": return "@amykit/plugin-codex";
    case "antigravity": return "@amykit/plugin-antigravity";
    case "hermes": return "@amykit/plugin-hermes-agent";
  }
}

export function requiredExternalPlugins(answers: Pick<SetupAnswers, "agent" | "useTelegram">): string[] {
  const packages = [
    "@amykit/plugin-file-queue",
    "@amykit/plugin-file-store",
    "@amykit/plugin-file-brief-store",
    agentPluginPackage(answers.agent),
    "@amykit/plugin-agent-relay",
    "@amykit/plugin-notify-fanout",
    "@amykit/plugin-serial-engine",
  ];
  if (answers.useTelegram) packages.push("@amykit/plugin-telegram");
  return packages;
}

function detectAmyCliVersion(): string | undefined {
  try {
    const output = execFileSync("amy", ["--version"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      shell: platform() === "win32",
    });
    return /\b(\d+\.\d+\.\d+)\b/.exec(output)?.[1];
  } catch {
    return undefined;
  }
}

export async function installAmyPlugins(
  amyDir: string,
  packages: readonly string[],
  runner: (pluginsDir: string, missing: readonly string[]) => void = runNpmPluginInstall,
  version?: string,
): Promise<{ installed: string[]; skipped: string[]; error?: string }> {
  const pluginsDir = join(amyDir, "plugins");
  await mkdir(pluginsDir, { recursive: true });
  await writeIfMissing(join(pluginsDir, "package.json"), '{\n  "private": true\n}\n');

  const skipped: string[] = [];
  const missing: string[] = [];
  for (const pkg of packages) {
    const installedPath = join(pluginsDir, "node_modules", ...pkg.split("/"), "package.json");
    if (existsSync(installedPath)) {
      skipped.push(pkg);
    } else {
      missing.push(version ? `${pkg}@${version}` : pkg);
    }
  }
  if (missing.length === 0) return { installed: [], skipped };

  try {
    runner(pluginsDir, missing);
    return { installed: missing, skipped };
  } catch (error) {
    return {
      installed: [],
      skipped,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function runNpmPluginInstall(pluginsDir: string, missing: readonly string[]): void {
  execFileSync("npm", ["install", "--prefix", pluginsDir, "--no-audit", "--no-fund", ...missing], {
    cwd: pluginsDir,
    stdio: "inherit",
    shell: platform() === "win32",
  });
}

export function renderAmyProfileSnippet(answers: SetupAnswers): string {
  const workflowPath = join(REPO_ROOT, "packages", "project", "src", "index.ts");
  const camofoxPath = join(REPO_ROOT, "plugins", "camofox-plugin", "src", "index.ts");
  const plugins = [
    "@amykit/plugin-file-queue",
    "@amykit/plugin-file-store",
    ...(answers.useTelegram ? ["@amykit/plugin-telegram"] : []),
    workflowPath,
    camofoxPath,
    agentPluginPackage(answers.agent),
    "@amykit/plugin-agent-relay",
    "@amykit/plugin-notify-fanout",
    "@amykit/plugin-serial-engine",
  ];

  const lines = [
    "workflows:",
    "  career:",
    `    workflow: ${JSON.stringify(workflowPath)}`,
    "    plugins:",
    ...plugins.map((plugin) => `      - ${JSON.stringify(plugin)}`),
    "    settings:",
    `      repository: ${JSON.stringify(REPO_ROOT)}`,
    `      dataDir: ${JSON.stringify(answers.dataDir)}`,
    ...(answers.baseResume ? [`      baseResume: ${JSON.stringify(answers.baseResume)}`] : []),
    `      candidateLocation: ${JSON.stringify(answers.candidateLocation)}`,
    `      discoverySources: ${JSON.stringify(answers.discoverySources)}`,
    "      maxJobsPerRun: 5",
    "      applications: []",
  ];
  const pluginConfigLines: string[] = [];
  if (answers.agent === "claude-code") {
    pluginConfigLines.push(
      '  "@amykit/plugin-claude":',
      '    permissionMode: "auto"',
    );
  }
  if (answers.useTelegram) {
    pluginConfigLines.push(
      '  "@amykit/plugin-telegram":',
      `    operator: ${JSON.stringify(answers.telegramOperatorId ?? "YOUR_NUMERIC_TELEGRAM_ID")}`,
      "    topics: true",
    );
  }
  if (pluginConfigLines.length > 0) {
    lines.push("", "plugins:", ...pluginConfigLines);
  }
  return lines.join("\n") + "\n";
}

async function writeIfMissing(filePath: string, content: string): Promise<void> {
  if (!existsSync(filePath)) {
    await writeFile(filePath, content, "utf8");
  }
}

async function promptTelegramConfig(rl: ReturnType<typeof createInterface>) {
  const tgRaw = (await rl.question("5/7 Enable Telegram for notifications and quick replies? (y/N): ")).trim().toLowerCase();
  const useTelegram = tgRaw === "y" || tgRaw === "yes";
  if (!useTelegram) return { useTelegram: false, telegramOperatorId: undefined, telegramBotToken: undefined };
  console.log("    Tip: create a bot via @BotFather and get your numeric ID from @userinfobot.");
  const telegramOperatorId = (await rl.question("    Your numeric Telegram user ID: ")).trim();
  const telegramBotToken = (await rl.question("    Your Telegram bot token (from @BotFather) [skip]: ")).trim();
  return { useTelegram: true, telegramOperatorId, telegramBotToken };
}

async function finalizeAmyPluginsAndDoctor(
  amyDir: string,
  answers: Pick<SetupAnswers, "agent" | "useTelegram">,
): Promise<boolean> {
  const externalPlugins = requiredExternalPlugins(answers);
  const cliVersion = detectAmyCliVersion();
  console.log(`\nEnsuring Amy plugins are installed (${cliVersion ?? "latest"}): ${externalPlugins.join(", ")}`);
  const pluginResult = await installAmyPlugins(amyDir, externalPlugins, runNpmPluginInstall, cliVersion);
  if (pluginResult.installed.length > 0) {
    console.log(`Installed Amy plugins: ${pluginResult.installed.join(", ")}`);
  }
  if (pluginResult.skipped.length > 0) {
    console.log(`Already installed: ${pluginResult.skipped.join(", ")}`);
  }
  if (pluginResult.error) {
    console.warn(`\nWarning: failed to install Amy plugins automatically (${pluginResult.error}).`);
    console.warn(`Install them manually with: npm install --prefix ${join(amyDir, "plugins")} ${externalPlugins.join(" ")}`);
  }

  if (answers.useTelegram) {
    console.log("\nTelegram setup reminder:");
    console.log("  1. In @BotFather, enable Topics / Threaded Mode for your bot.");
    console.log("  2. Open a private chat with your bot and send /start.");
  }

  try {
    console.log("\nValidating profile with `amy --workflow career doctor`...");
    execFileSync("amy", ["--workflow", "career", "doctor"], {
      stdio: "inherit",
      shell: platform() === "win32",
    });
    return !pluginResult.error;
  } catch {
    console.warn("\nSetup saved your files, but `amy --workflow career doctor` reported issues above.");
    console.warn("Fix the reported items and re-run `amy --workflow career doctor` before running `amy --workflow career run`.");
    return false;
  }
}

function printSetupSummary(doctorOk: boolean, dataDir: string, addedCompanies: number, baseResume?: string): void {
  if (doctorOk) {
    console.log(`\nDone! Your personal files live in ${dataDir} (outside git).`);
  } else {
    console.log(`\nSetup incomplete — resolve the doctor findings above. Your personal files live in ${dataDir}.`);
  }
  if (addedCompanies > 0) {
    console.log(`Added ${addedCompanies} target company URL(s) to career-bank.yaml.`);
  }
  console.log(baseResume ? `Base CV saved at: ${baseResume}` : `Drop your CV into: ${join(dataDir, "master-resume")}`);
  console.log("Next step: run `amy --workflow career run`");
  console.log("You can modify any of these settings at any time by running: pnpm setup");
}

async function runInteractive(): Promise<void> {
  console.log("=== auto-job-hunting setup ===\n");
  console.log("Press Enter to accept the default value in [brackets].");
  if (platform() === "win32") {
    console.log("Windows tip: use Right-Click or Ctrl+Shift+V to paste (Ctrl+C cancels setup).");
  }
  console.log("");

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const dataDirInput = (await rl.question(`1/7 Personal data folder (stored outside git) [${defaultDataDir()}]: `)).trim();
    const dataDir = dataDirInput ? resolve(dataDirInput) : defaultDataDir();

    const cvInput = (await rl.question("2/7 Path to your CV (PDF or text — drag & drop the file here) [skip]: ")).trim();
    const candidateLocation = (await rl.question("3/7 Your city and country (e.g., Lisbon, Portugal): ")).trim();

    const agentRaw = (await rl.question("4/7 AI agent you use (claude-code / codex / antigravity / hermes) [claude-code]: ")).trim().toLowerCase();
    const agent = (["claude-code", "codex", "antigravity", "hermes"].includes(agentRaw)
      ? agentRaw
      : "claude-code") as SetupAnswers["agent"];

    const { useTelegram, telegramOperatorId, telegramBotToken } = await promptTelegramConfig(rl);

    console.log("6/7 Job discovery sources (pick at least 1 — enter numbers separated by commas, e.g. 1,2):");
    DISCOVERY_SOURCES.forEach((source, i) => {
      console.log(`    ${i + 1}. ${source.id.padEnd(15)} — ${source.desc}`);
    });
    const sourcesRaw = (await rl.question("    Choose sources [1]: ")).trim();
    const discoverySources = parseDiscoverySelection(sourcesRaw);

    let firecrawlKey: string | undefined;
    if (discoverySources.includes("firecrawl")) {
      firecrawlKey = (await rl.question("    FIRECRAWL_API_KEY (from https://firecrawl.dev) [skip]: ")).trim();
    }

    const companiesRaw = (await rl.question("7/7 Target company career URLs to track (comma-separated, e.g. https://jobs.ashbyhq.com/stripe) [skip]: ")).trim();

    await initializeDataDir(dataDir);
    const addedCompanies = companiesRaw ? await addCompaniesToCareerBank(dataDir, companiesRaw) : 0;
    const baseResume = cvInput ? await importBaseResume(dataDir, cvInput) : undefined;
    const snippet = renderAmyProfileSnippet({
      dataDir,
      baseResume,
      candidateLocation,
      agent,
      useTelegram,
      telegramOperatorId,
      discoverySources,
    });

    const amyDir = join(homedir(), ".amy");
    const amyConfigPath = join(amyDir, "config.yaml");
    await mkdir(amyDir, { recursive: true });
    if (telegramBotToken) {
      const envPath = await saveAmyEnvVar(amyDir, "TELEGRAM_BOT_TOKEN", telegramBotToken);
      console.log(`\nSaved TELEGRAM_BOT_TOKEN to ${envPath}`);
    }
    if (firecrawlKey) {
      const envPath = await saveAmyEnvVar(amyDir, "FIRECRAWL_API_KEY", firecrawlKey);
      console.log(`Saved FIRECRAWL_API_KEY to ${envPath}`);
    }
    const existing = existsSync(amyConfigPath) ? await readFile(amyConfigPath, "utf8") : "";
    await writeFile(amyConfigPath, upsertAmyConfig(existing, snippet), "utf8");
    console.log(`\nSaved 'career' profile in ${amyConfigPath}`);

    const doctorOk = await finalizeAmyPluginsAndDoctor(amyDir, { agent, useTelegram });
    printSetupSummary(doctorOk, dataDir, addedCompanies, baseResume);
  } finally {
    rl.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runInteractive();
}
