import { digest, optionalFile } from "./artifacts.ts";
import { extname, join, resolve } from "node:path";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";

export type Baseline = { file: string; sha256: string };

export const currentBase = "career-search/master-resume/base-resume-current.md";
const originalBase = "career-search/master-resume/Nicolas_Leal_Base_Resume_v1.1.md";

export async function snapshotBaseline(directory: string, repository: string, configured: string): Promise<Baseline> {
  const pdf = extname(configured).toLowerCase() === ".pdf";
  if (await optionalFile(join(directory, "baseline.json"))) {
    throw new Error("Já existe um baseline para esta candidatura. Preserve-o ao iniciar uma nova experiência.");
  }
  const file = pdf ? "baseline-resume.pdf" : "baseline-resume.md";
  const destination = join(directory, file);
  const previous = await optionalFile(destination);
  const source = previous ?? await readBase(repository, configured);
  if (!previous) await writeFile(destination, source, { flag: "wx" });
  return { file, sha256: digest(source) };
}

async function readBase(repository: string, configured: string): Promise<Buffer> {
  const base = await optionalFile(resolve(repository, configured));
  if (base) return base;
  return readFile(resolve(repository, configured === currentBase ? originalBase : configured));
}

export async function seedCurrentBase(repository: string): Promise<void> {
  const path = join(repository, currentBase);
  if (!(await optionalFile(path))) await writeFile(path, await readBase(repository, currentBase), { flag: "wx" });
}

export async function archiveProfileResumes(repository: string): Promise<void> {
  const profile = join(repository, "career-search/master-resume");
  for (const [source, folder] of [
    [join(repository, currentBase), "base-resume-versions"],
    [join(profile, "master_resume.md"), "master-resume-versions"],
  ]) {
    const bytes = await readFile(source);
    const versions = join(profile, folder);
    await mkdir(versions, { recursive: true });
    const path = join(versions, digest(bytes) + ".md");
    if (!(await optionalFile(path))) await writeFile(path, bytes, { flag: "wx" });
  }
}

export async function alreadySubmitted(repository: string, directory: string): Promise<boolean> {
  if (await optionalFile(join(directory, "submitted-at.txt"))) return true;
  const own = (await optionalFile(join(directory, "README.md")))?.toString() ?? "";
  if (hasSubmission(own)) return true;
  const url = postingKey(own);
  const researchId = own.match(/^- Pesquisa · `(MR-\d+)`/m)?.[1];
  if (!url && !researchId) return false;
  const root = join(repository, "career-search/applications");
  for (const entry of await readdir(root, { withFileTypes: true })) {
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
