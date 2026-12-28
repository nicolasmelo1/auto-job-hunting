import { access, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { existsSync, realpathSync } from "node:fs";
import { applicationSlug } from "./applications.ts";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

export async function resolveSubmitDataDir(slug: string, amyConfigPath = join(homedir(), ".amy", "config.yaml")): Promise<string> {
  if (process.env.CAREER_DATA_DIR?.trim()) return resolve(process.env.CAREER_DATA_DIR.trim());
  const legacyDir = join(REPO_ROOT, "career-search");
  if (existsSync(join(legacyDir, "applications", slug, "README.md"))) return legacyDir;
  if (existsSync(amyConfigPath)) {
    const raw = await readFile(amyConfigPath, "utf8").catch(() => "");
    const match = /^\s*dataDir:\s*"?([^"\r\n]+)"?\s*$/m.exec(raw);
    if (match?.[1]?.trim()) return resolve(match[1].trim());
  }
  return join(homedir(), ".career");
}

export async function recordManualSubmission(dataDir: string, slug: string, timestamp: string): Promise<string> {
  if (!slug || !applicationSlug.test(slug) ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp) ||
    !Number.isFinite(Date.parse(timestamp))) {
    throw new Error("Usage: pnpm career:submitted <slug> [ISO 8601 timestamp with timezone]");
  }
  const directory = join(dataDir, "applications", slug);
  await access(join(directory, "README.md"));
  const filePath = join(directory, "submitted-at.txt");
  try {
    await writeFile(filePath, `${timestamp}\n`, { flag: "wx" });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  }
  return filePath;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const [slug, timestamp = new Date().toISOString(), ...extra] = process.argv.slice(2);
  if (extra.length) {
    throw new Error("Usage: pnpm career:submitted <slug> [ISO 8601 timestamp with timezone]");
  }
  const dataDir = await resolveSubmitDataDir(slug ?? "");
  await recordManualSubmission(dataDir, slug ?? "", timestamp);
  console.log(`Submission recorded for ${slug} in ${dataDir}. Amy will reconcile it on its next discovery pass.`);
}
