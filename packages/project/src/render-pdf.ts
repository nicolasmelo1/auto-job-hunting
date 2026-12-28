import { dirname, join, resolve } from "node:path";
import { existsSync, realpathSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { renderMarkdownToPdf } from "./pdf.ts";

type TemplateName = "classic" | "modern" | "compact";
const VALID_TEMPLATES = new Set<string>(["classic", "modern", "compact"]);

function stripYamlComment(value: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "#" && !inSingle && !inDouble && (i === 0 || /\s/.test(value[i - 1]))) {
      return value.slice(0, i).trim();
    }
  }
  return value.trim();
}

function unquote(value: string): string {
  const s = stripYamlComment(value);
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1);
  return s;
}

function extractCareerSettingsLines(raw: string): string[] {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  let inWorkflows = false;
  let inCareer = false;
  let inSettings = false;
  const out: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = line.length - line.trimStart().length;
    if (indent === 0) { inWorkflows = trimmed === "workflows:"; inCareer = false; inSettings = false; continue; }
    if (inWorkflows && indent === 2) { inCareer = trimmed === "career:"; inSettings = false; continue; }
    if (inCareer && indent === 4) { inSettings = trimmed === "settings:"; continue; }
    if (inSettings && indent >= 6) out.push(line);
  }
  return out;
}

/** Reads resume options exclusively from workflows.career.settings in AMY_HOME/config.yaml. */
export async function readAmyResumeDefaults(
  amyHome = process.env.AMY_HOME?.trim() || join(homedir(), ".amy"),
): Promise<{ template?: TemplateName; sectionOrder?: string[]; maxPages?: number }> {
  const configPath = join(amyHome, "config.yaml");
  if (!existsSync(configPath)) return {};
  const raw = await readFile(configPath, "utf8").catch(() => "");
  const settingsLines = extractCareerSettingsLines(raw);

  let template: TemplateName | undefined;
  let maxPages: number | undefined;
  let sectionOrder: string[] | undefined;
  let readingSectionsList = false;

  for (const line of settingsLines) {
    const trimmed = line.trim();
    if (readingSectionsList) {
      if (trimmed.startsWith("- ")) {
        sectionOrder = [...(sectionOrder ?? []), unquote(trimmed.slice(2))].filter(Boolean);
        continue;
      }
      readingSectionsList = false;
    }
    const kv = /^([a-zA-Z0-9_]+):\s*(.*)$/.exec(trimmed);
    if (!kv) continue;
    const [, key, rawVal] = kv;
    const val = stripYamlComment(rawVal);
    if (key === "resumeTemplate" && val) template = validateTemplate(unquote(val));
    if (key === "maxPages" && val) maxPages = validateMaxPages(val);
    if (key === "resumeSections") {
      if (val.startsWith("[") && val.endsWith("]")) {
        sectionOrder = val.slice(1, -1).split(",").map(unquote).filter(Boolean);
      } else if (!val) {
        readingSectionsList = true;
      }
    }
  }
  return { template, sectionOrder, maxPages };
}

function validateTemplate(raw: string): TemplateName {
  if (!VALID_TEMPLATES.has(raw)) {
    throw new Error(`Invalid --template '${raw}'. Allowed values: classic, modern, compact.`);
  }
  return raw as TemplateName;
}

function validateMaxPages(raw: string): number {
  const num = Number(raw);
  if (!Number.isInteger(num) || num < 1) {
    throw new Error(`Invalid --max-pages '${raw}'. Must be a positive integer (e.g., 1, 2, 3).`);
  }
  return num;
}

function readFlag(args: readonly string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  return idx >= 0 ? args[idx + 1] : undefined;
}

export function resolveRenderOptions(
  args: readonly string[],
  defaults: { template?: TemplateName; sectionOrder?: string[]; maxPages?: number },
): { template: TemplateName; sectionOrder?: string[]; maxPages: number } {
  const tplArg = readFlag(args, "--template");
  const template = tplArg ? validateTemplate(tplArg) : (defaults.template ?? "classic");
  const secArg = readFlag(args, "--sections");
  const sectionOrder = secArg ? secArg.split(",").map((s) => s.trim()).filter(Boolean) : defaults.sectionOrder;
  const pagesArg = readFlag(args, "--max-pages");
  const maxPages = pagesArg ? validateMaxPages(pagesArg) : (defaults.maxPages ?? 1);
  return { template, sectionOrder, maxPages };
}

const LOCK_ERROR_CODES = new Set(["EBUSY", "EPERM", "EACCES"]);

/** Writes PDF bytes with short retries on Windows file-lock errors (EBUSY/EPERM/EACCES). */
export async function writePdfWithLockRetry(
  outputPath: string,
  bytes: Buffer,
  options: {
    maxAttempts?: number;
    delayMs?: number;
    writer?: (path: string, data: Buffer) => Promise<void>;
  } = {},
): Promise<void> {
  const maxAttempts = options.maxAttempts ?? 3;
  const delayMs = options.delayMs ?? 200;
  const writer = options.writer ?? ((p, d) => writeFile(p, d));
  const fileName = outputPath.split(/[\\/]/).at(-1) ?? "resume.pdf";

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await writer(outputPath, bytes);
      return;
    } catch (error) {
      const code = error instanceof Error && "code" in error ? String(error.code) : "";
      if (!LOCK_ERROR_CODES.has(code)) throw error;
      if (attempt === maxAttempts) {
        throw new Error(`${fileName} está aberto em outro programa. Feche-o para continuar.`, { cause: error });
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, delayMs));
    }
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const positional = args.filter((arg, i) => !arg.startsWith("--") && !args[i - 1]?.startsWith("--"));
  const [input, output] = positional;
  if (!input || !output) {
    console.error("Usage: pnpm resume:pdf <input.md> <output.pdf> [--template classic|modern|compact] [--sections A,B,C] [--max-pages N]");
    process.exit(1);
  }
  const defaults = await readAmyResumeDefaults();
  const options = resolveRenderOptions(args, defaults);
  const markdown = await readFile(resolve(input), "utf8");
  const outPath = resolve(dirname(output), output.split(/[\\/]/).at(-1) ?? output);
  await writePdfWithLockRetry(outPath, renderMarkdownToPdf(markdown, options));
  console.log(`Generated ${output} (template=${options.template}, maxPages=${options.maxPages})`);
}
