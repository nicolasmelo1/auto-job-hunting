import { isAbsolute, join } from "node:path";
import { link, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { optionalFile } from "./artifacts.ts";
import { randomUUID } from "node:crypto";

const researchId = /^MR-\d+$/;
export const applicationSlug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
type Listing = { id: string; company: string; title: string; url: string };
type Selection = { slug: string; listing?: Listing };

export async function selectedApplications(dataDir: string, entries: readonly string[]): Promise<Selection[]> {
  if (!entries.some((entry) => researchId.test(entry))) return entries.map((slug) => ({ slug }));
  if (!isAbsolute(dataDir)) throw new Error("Configure um diretório absoluto de dados (dataDir ou repository).");
  const existing = await existingApplications(join(dataDir, "applications"), new Set(entries));
  const rows = parseCsv(await readFile(join(dataDir, "market_research.csv"), "utf8"));
  return entries.map((entry) => selectApplication(entry, existing, rows));
}

async function existingApplications(root: string, selected: ReadonlySet<string>): Promise<Map<string, string>> {
  await mkdir(root, { recursive: true });
  const result = new Map<string, string>();
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries.filter((item) => item.isDirectory() && applicationSlug.test(item.name))) {
    const readme = await optionalFile(join(root, entry.name, "README.md"));
    const id = readme?.toString().match(/^- Pesquisa · `(MR-\d+)`/m)?.[1];
    if (!id || !selected.has(id)) continue;
    if (result.has(id)) throw new Error(`Mais de uma pasta de candidatura para ${id}.`);
    result.set(id, entry.name);
  }
  return result;
}

function selectApplication(entry: string, existing: ReadonlyMap<string, string>, rows: ReadonlyArray<readonly string[]>): Selection {
  if (!researchId.test(entry)) return { slug: entry };
  const [headers, ...data] = rows;
  const matches = data.filter((row) => row[headers.indexOf("research_id")] === entry);
  if (matches.length !== 1) throw new Error(`Esperava uma única linha para ${entry} em market_research.csv.`);
  const value = (column: string) => {
    const idx = headers.indexOf(column);
    return idx >= 0 ? (matches[0][idx]?.trim() ?? "") : "";
  };
  const listing = { id: entry, company: value("company"), title: value("title") || value("role"), url: value("url") };
  validateListing(listing);
  const saved = existing.get(entry);
  if (saved) return { slug: saved };
  const label = `${listing.company}-${listing.title}`.normalize("NFKD").toLowerCase()
    .replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return { slug: [label.slice(0, 100).replace(/-$/, ""), entry.toLowerCase()].filter(Boolean).join("-"), listing };
}

function validateListing({ company, title, url, id }: Listing): void {
  const official = URL.canParse(url) && /^https?:\/\//i.test(url) && !/[\s()<>]/u.test(url);
  if (!company || !title || !official) throw new Error(`Preencha empresa, cargo e URL oficial para ${id} no CSV.`);
}

export function parseCsv(source: string): string[][] {
  const rows: string[][] = [];
  const csv = source.replace(/^\uFEFF/, "").replace(/\r?\n$/, "") + "\n";
  let row: string[] = [];
  let offset = 0;
  for (const match of csv.matchAll(/("(?:[^"]|"")*"|[^",\r\n]*)(,|\r?\n)/gy)) {
    const [, field, separator] = match;
    row.push(field.startsWith('"') ? field.slice(1, -1).replaceAll('""', '"') : field);
    offset += match[0].length;
    if (separator === ",") continue;
    rows.push(row);
    row = [];
  }
  if (offset !== csv.length) throw new Error("Formato inválido em market_research.csv.");
  return rows;
}

export async function prepareApplication(dataDir: string, { slug, listing }: Selection): Promise<void> {
  if (!listing) return;
  const directory = join(dataDir, "applications", slug);
  await mkdir(directory, { recursive: true });
  const readme = join(directory, "README.md");
  const temporary = join(directory, `.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, applicationReadme(listing), { flag: "wx" });
    await link(temporary, readme);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    const current = await readFile(readme, "utf8");
    if (!current.includes(`- Pesquisa · \`${listing.id}\``)) {
      throw new Error(`A pasta ${slug} pertence a outra candidatura.`, { cause: error });
    }
  } finally {
    await rm(temporary, { force: true });
  }
}

function applicationReadme({ company, title, id, url }: Listing): string {
  const heading = `${company} — ${title}`.replace(/\s+/gu, " ");
  return `# ${heading}

- Pesquisa · \`${id}\` em [market_research.csv](../../market_research.csv)
- [Vaga original](${url})
- Etapa atual · Preparação

## Linha do tempo

| Data | Etapa | Registro |
| --- | --- | --- |

## Envios

| Data e hora (com fuso) | Canal | PDF enviado | Markdown de evidências |
| --- | --- | --- | --- |
`;
}
