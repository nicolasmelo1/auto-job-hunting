import { digest, optionalFile } from "./artifacts.ts";
import { extname, join, resolve } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";

export type Baseline = { file: string; sha256: string };

export const currentBase = "master-resume/base-resume-current.md";

export async function snapshotBaseline(directory: string, dataDir: string, configured: string): Promise<Baseline> {
  const pdf = extname(configured).toLowerCase() === ".pdf";
  if (await optionalFile(join(directory, "baseline.json"))) {
    throw new Error("Já existe um baseline para esta candidatura. Preserve-o ao iniciar uma nova experiência.");
  }
  const file = pdf ? "baseline-resume.pdf" : "baseline-resume.md";
  const destination = join(directory, file);
  const previous = await optionalFile(destination);
  const source = previous ?? await readBase(dataDir, configured);
  if (!previous) await writeFile(destination, source, { flag: "wx" });
  return { file, sha256: digest(source) };
}

async function readBase(dataDir: string, configured: string): Promise<Buffer> {
  const normalized = configured.replace(/^career-search[\\/]/, "");
  const candidates = [
    resolve(dataDir, normalized),
    resolve(dataDir, configured),
    resolve(dataDir, "..", configured),
  ];
  for (const candidate of candidates) {
    const found = await optionalFile(candidate);
    if (found) return found;
  }
  return readFile(resolve(dataDir, normalized));
}

function isPlaceholderTemplate(text: string): boolean {
  return /^#\s*Your Name\b/m.test(text.trim()) || text.includes("Replace this file with your base resume");
}

async function extractResumeMarkdown(sourcePath: string, bytes: Buffer): Promise<string> {
  if (extname(sourcePath).toLowerCase() !== ".pdf") return bytes.toString("utf8");
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(pdf, { mergePages: true });
  const cleaned = String(text ?? "").trim();
  if (cleaned.length < 40) {
    throw new Error(`Could not extract readable text from PDF base resume: ${sourcePath}`);
  }
  return `${cleaned}\n`;
}

export async function seedCurrentBase(dataDir: string, configuredBase?: string): Promise<void> {
  const targetPath = join(dataDir, currentBase);
  const existing = await optionalFile(targetPath);
  if (existing && !isPlaceholderTemplate(existing.toString("utf8"))) return;

  const sourceCandidates = [
    ...(configuredBase ? [configuredBase] : []),
    "master-resume/base-resume-current.pdf",
  ];
  for (const candidate of sourceCandidates) {
    const normalized = candidate.replace(/^career-search[\\/]/, "");
    const resolved = resolve(dataDir, normalized);
    const bytes = await optionalFile(resolved) ?? await optionalFile(resolve(dataDir, candidate));
    if (!bytes) continue;
    const markdown = await extractResumeMarkdown(resolved, bytes);
    if (isPlaceholderTemplate(markdown)) continue;
    await mkdir(join(dataDir, "master-resume"), { recursive: true });
    await writeFile(targetPath, markdown, "utf8");
    return;
  }
  throw new Error(
    `No valid base resume found in ${join(dataDir, "master-resume")}. Configure baseResume (PDF or Markdown) or run \`pnpm setup\`.`,
  );
}

export async function archiveProfileResumes(dataDir: string): Promise<void> {
  const profile = join(dataDir, "master-resume");
  for (const [source, folder] of [
    [join(dataDir, currentBase), "base-resume-versions"],
    [join(profile, "master_resume.md"), "master-resume-versions"],
  ]) {
    const bytes = await optionalFile(source);
    if (!bytes) continue;
    const versions = join(profile, folder);
    await mkdir(versions, { recursive: true });
    const path = join(versions, digest(bytes) + ".md");
    if (!(await optionalFile(path))) await writeFile(path, bytes, { flag: "wx" });
  }
}

export async function alreadySubmitted(dataDir: string, directory: string): Promise<boolean> {
  if (await optionalFile(join(directory, "submitted-at.txt"))) return true;
  const own = (await optionalFile(join(directory, "README.md")))?.toString() ?? "";
  if (hasSubmission(own)) return true;
  const url = postingKey(own);
  const researchId = own.match(/^- Pesquisa · `(MR-\d+)`/m)?.[1];
  if (!url && !researchId) return false;
  const root = join(dataDir, "applications");
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const bytes = await optionalFile(join(root, entry.name, "README.md"));
    const readme = bytes?.toString() ?? "";
    if (!matchesPosting(readme, url, researchId)) continue;
    if (hasSubmission(readme) || await optionalFile(join(root, entry.name, "submitted-at.txt"))) return true;
  }
  return false;
}

function matchesPosting(readme: string, url: string | undefined, researchId: string | undefined): boolean {
  return (url !== undefined && postingKey(readme) === url)
    || (researchId !== undefined && readme.includes(`Pesquisa · \`${researchId}\``));
}

function postingKey(readme: string): string | undefined {
  const raw = readme.match(/\[Vaga original\]\((https?:\/\/[^)]+)\)/i)?.[1];
  if (!raw) return;
  const url = new URL(raw);
  return url.hostname.toLowerCase() + url.pathname.replace(/\/(?:apply\/?)?$/i, "").toLowerCase();
}

function hasSubmission(readme: string): boolean {
  if (/^- Etapa atual · (?:CV enviado|Enviad[ao]|Triagem|Entrevista|Técnica|Final|Oferta|Rejeitad[ao])/im.test(readme)) return true;
  const sends = readme.match(/^## Envios\s*$([\s\S]*?)(?=^## |$(?![\s\S]))/m)?.[1] ?? "";
  return /^\|\s*\d{4}-\d{2}-\d{2}\b[^|]*\|/m.test(sends);
}
