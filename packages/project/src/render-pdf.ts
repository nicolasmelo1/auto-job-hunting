import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { renderMarkdownToPdf } from "./pdf.ts";

type TemplateName = "classic" | "modern" | "compact";

function readFlag(args: readonly string[], name: string): string | undefined {
  const idx = args.indexOf(name);
  return idx >= 0 ? args[idx + 1] : undefined;
}

async function readAmyResumeDefaults(configPath = join(homedir(), ".amy", "config.yaml")): Promise<{
  template?: TemplateName;
  sectionOrder?: string[];
  maxPages?: number;
}> {
  if (!existsSync(configPath)) return {};
  const raw = await readFile(configPath, "utf8").catch(() => "");
  const tplMatch = /^\s*resumeTemplate:\s*"?(classic|modern|compact)"?\s*$/m.exec(raw);
  const pagesMatch = /^\s*maxPages:\s*(\d+)\s*$/m.exec(raw);
  const secMatch = /^\s*resumeSections:\s*\[([^\]]*)\]\s*$/m.exec(raw);
  const sectionOrder = secMatch?.[1]
    ? secMatch[1].split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean)
    : undefined;
  return {
    template: tplMatch?.[1] as TemplateName | undefined,
    sectionOrder,
    maxPages: pagesMatch ? Number(pagesMatch[1]) : undefined,
  };
}

const args = process.argv.slice(2);
const positional = args.filter((arg, i) => !arg.startsWith("--") && !args[i - 1]?.startsWith("--"));
const [input, output] = positional;
if (!input || !output) {
  console.error("Usage: pnpm resume:pdf <input.md> <output.pdf> [--template classic|modern|compact] [--sections A,B,C] [--max-pages N]");
  process.exit(1);
}

const defaults = await readAmyResumeDefaults();
const template = (readFlag(args, "--template") ?? defaults.template ?? "classic") as TemplateName;
const sectionsArg = readFlag(args, "--sections");
const sectionOrder = sectionsArg ? sectionsArg.split(",").map((s) => s.trim()).filter(Boolean) : defaults.sectionOrder;
const maxPagesArg = readFlag(args, "--max-pages");
const maxPages = maxPagesArg ? Number(maxPagesArg) : (defaults.maxPages ?? 1);

const markdown = await readFile(input, "utf8");
await writeFile(output, renderMarkdownToPdf(markdown, { template, sectionOrder, maxPages }));
console.log(`Generated ${output} (template=${template}, maxPages=${maxPages})`);
