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
  console.log("=== Configuração do auto-job-hunting ===\n");
  console.log("Pressione Enter para aceitar o valor padrão entre [colchetes].\n");

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const dataDirInput = (await rl.question(`1/6 Pasta dos seus dados pessoais (fora do código) [${defaultDataDir()}]: `)).trim();
    const dataDir = dataDirInput ? resolve(dataDirInput) : defaultDataDir();

    const cvInput = (await rl.question("2/6 Caminho do seu currículo (PDF ou texto — pode arrastar o arquivo aqui) [pular]: ")).trim();
    const candidateLocation = (await rl.question("3/6 Sua cidade e país (ex: São Paulo, Brasil): ")).trim();

    const agentRaw = (await rl.question("4/6 Qual IA você usa? (claude-code / codex / antigravity / hermes) [claude-code]: ")).trim().toLowerCase();
    const agent = (["claude-code", "codex", "antigravity", "hermes"].includes(agentRaw)
      ? agentRaw
      : "claude-code") as SetupAnswers["agent"];

    const tgRaw = (await rl.question("5/6 Quer usar Telegram para receber avisos e responder perguntas? (s/N): ")).trim().toLowerCase();
    const useTelegram = tgRaw === "s" || tgRaw === "sim" || tgRaw === "y" || tgRaw === "yes";
    let telegramOperatorId: string | undefined;
    if (useTelegram) {
      console.log("    Dica: crie um bot no @BotFather, salve TELEGRAM_BOT_TOKEN no ambiente da Amy e pegue seu ID numérico no @userinfobot.");
      telegramOperatorId = (await rl.question("    Seu ID numérico do Telegram: ")).trim();
    }

    console.log("6/6 Fontes de busca de vagas (todas opcionais, escolha pelo menos 1):");
    console.log("    Opções: ats-public-api (grátis), camofox, ats-jobs-mcp, firecrawl, monid, jobspy");
    const sourcesRaw = (await rl.question("    Fontes [ats-public-api]: ")).trim();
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
      console.log(`\nConfiguração criada em ${amyConfigPath}`);
    } else {
      const existing = await readFile(amyConfigPath, "utf8");
      if (!existing.includes("career:")) {
        await writeFile(amyConfigPath, `${existing.trimEnd()}\n\n${snippet}`, "utf8");
        console.log(`\nPerfil 'career' adicionado em ${amyConfigPath}`);
      } else {
        console.log(`\n${amyConfigPath} já possui um perfil 'career'.`);
      }
    }

    console.log(`\nPronto! Seus arquivos pessoais estão em ${dataDir} (fora do git).`);
    if (baseResume) {
      console.log(`Currículo salvo em: ${baseResume}`);
    } else {
      console.log(`Coloque seu currículo em: ${join(dataDir, "master-resume")}`);
    }
    console.log("Próximo passo: rode `amy --workflow career run`");
  } finally {
    rl.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runInteractive();
}
