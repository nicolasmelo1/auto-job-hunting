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
    "research_id,company,role,url,content_hash,status,discovered_at\n",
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

export function renderAmyProfileSnippet(answers: SetupAnswers): string {
  const workflowPath = join(REPO_ROOT, "packages", "project", "src", "index.ts");
  const camofoxPath = join(REPO_ROOT, "plugins", "camofox-plugin", "src", "index.ts");
  const plugins = [camofoxPath];
  if (answers.agent === "codex") plugins.push("@amykit/plugin-codex");
  if (answers.useTelegram) plugins.push("@amykit/plugin-telegram");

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
    "      applications: []",
  ];
  if (answers.useTelegram) {
    lines.push(
      "",
      "plugins:",
      '  "@amykit/plugin-telegram":',
      `    operator: ${JSON.stringify(answers.telegramOperatorId ?? "YOUR_NUMERIC_TELEGRAM_ID")}`,
      "    topics: true",
    );
  }
  return lines.join("\n") + "\n";
}

async function writeIfMissing(filePath: string, content: string): Promise<void> {
  if (!existsSync(filePath)) {
    await writeFile(filePath, content, "utf8");
  }
}

async function runInteractive(): Promise<void> {
  console.log("=== auto-job-hunting setup (Windows / Linux / macOS) ===\n");
  const prereqs = checkPrerequisites();
  if (!prereqs.ok) {
    console.log("Optional/pending tools not yet on PATH:");
    for (const item of prereqs.missing) {
      console.log(`  - ${item.tool}: ${item.hint}`);
    }
    console.log("\nContinuing setup so your ~/.career and ~/.amy/config.yaml are ready...\n");
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const dataDirInput = (await rl.question(`Personal data directory [${defaultDataDir()}]: `)).trim();
    const dataDir = dataDirInput ? resolve(dataDirInput) : defaultDataDir();
    const cvInput = (await rl.question("Path to your CV (PDF or Markdown — you can drag & drop the file here) [skip]: ")).trim();
    const candidateLocation = (await rl.question("Your location (e.g., São Paulo, Brazil): ")).trim();
    const agentRaw = (await rl.question("Agent harness (claude-code / codex / antigravity / hermes) [claude-code]: ")).trim().toLowerCase();
    const agent = (["claude-code", "codex", "antigravity", "hermes"].includes(agentRaw)
      ? agentRaw
      : "claude-code") as SetupAnswers["agent"];

    const tgRaw = (await rl.question("Enable optional Telegram plugin? (y/N): ")).trim().toLowerCase();
    const useTelegram = tgRaw === "y" || tgRaw === "yes";
    let telegramOperatorId: string | undefined;
    if (useTelegram) {
      console.log("  Tip: Create a bot via @BotFather, set TELEGRAM_BOT_TOKEN in Amy's env, and get your numeric ID via @userinfobot.");
      telegramOperatorId = (await rl.question("  Your numeric Telegram operator ID: ")).trim();
    }

    console.log("\nDiscovery connectors (all optional, choose at least 1, comma-separated):");
    console.log("  ats-public-api (free Greenhouse/Lever/Ashby), camofox, ats-jobs-mcp, firecrawl, monid, jobspy");
    const sourcesRaw = (await rl.question("Discovery sources [ats-public-api]: ")).trim();
    const discoverySources = sourcesRaw
      ? sourcesRaw.split(",").map((s) => s.trim()).filter(Boolean)
      : ["ats-public-api"];

    await initializeDataDir(dataDir);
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
    if (!existsSync(amyConfigPath)) {
      await writeFile(amyConfigPath, snippet, "utf8");
      console.log(`\nCreated ${amyConfigPath}`);
    } else {
      const existing = await readFile(amyConfigPath, "utf8");
      if (!existing.includes("career:")) {
        await writeFile(amyConfigPath, `${existing.trimEnd()}\n\n${snippet}`, "utf8");
        console.log(`\nAppended career profile to ${amyConfigPath}`);
      } else {
        console.log(`\n${amyConfigPath} already has a 'career' profile. Review snippet below if needed:\n\n${snippet}`);
      }
    }

    console.log(`\nInitialized personal data directory at ${dataDir} (outside git).`);
    console.log("Next steps:");
    console.log(`  1. Put your base CV in ${join(dataDir, "master-resume", "base-resume-current.md")}`);
    console.log(`  2. Add target companies to ${join(dataDir, "career-bank.yaml")}`);
    console.log("  3. Run: amy --workflow career doctor");
  } finally {
    rl.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runInteractive();
}
