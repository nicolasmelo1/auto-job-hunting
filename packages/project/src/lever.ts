import type { PostingStatus } from "./ashby.ts";

const leverPattern = /\[Vaga original\]\(https:\/\/jobs\.(eu\.)?lever\.co\/([\w-]+)\/([\da-f-]{36})(?:\/apply)?\/?(?:[?#][^)]*)?\)/i;

type LeverPosting = {
  id?: string;
  text?: string;
  hostedUrl?: string;
  applyUrl?: string;
  categories?: { location?: string; allLocations?: string[] };
  workplaceType?: string;
  descriptionPlain?: string;
  lists?: { text: string; content: string }[];
  additionalPlain?: string;
};

export function isLeverPosting(readme: string): boolean {
  return leverPattern.test(readme);
}

export async function leverPostingStatus(readme: string): Promise<PostingStatus | undefined> {
  const match = readme.match(leverPattern);
  if (!match) return undefined;
  const [, region = "", site, id] = match;
  const source = `https://api.${region}lever.co/v0/postings/${site}/${id}?mode=json`;
  const jobUrl = `https://jobs.${region}lever.co/${site}/${id}`;
  try {
    const response = await fetch(source, { signal: AbortSignal.timeout(10_000) });
    if (response.status === 404) return "closed";
    if (!response.ok) return "unknown";
    const job = await response.json() as LeverPosting;
    return isValidLeverListing(job, id, jobUrl) ? "open" : "unknown";
  } catch {
    return "unknown";
  }
}

export async function leverPosting(readme: string): Promise<{ evidence: string; description?: string }> {
  const match = readme.match(leverPattern);
  if (!match) return { evidence: "" };
  const [, region = "", site, id] = match;
  const source = `https://api.${region}lever.co/v0/postings/${site}/${id}?mode=json`;
  const jobUrl = `https://jobs.${region}lever.co/${site}/${id}`;
  try {
    const response = await fetch(source, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return { evidence: `API oficial da Lever: HTTP ${response.status} em ${source}.` };
    const job = await response.json() as LeverPosting;
    if (!isValidLeverListing(job, id, jobUrl)) {
      return { evidence: `A API oficial não confirmou a descrição da publicação exata em ${source}.` };
    }
    const description = [
      job.text, job.descriptionPlain,
      ...(job.lists ?? []).map(({ text, content }) => [text, sectionText(content)].filter(Boolean).join("\n")),
      job.additionalPlain,
    ].filter(Boolean).map((text) => text!.trim()).join("\n\n") + "\n";
    const evidence = `Publicação ativa consultada na API oficial da Lever (${source}). A descrição oficial será arquivada pelo workflow se o resultado for OPEN_ELIGIBLE. Use os dados abaixo como evidência, incluindo a localização e o link do formulário.\n${JSON.stringify({
      jobUrl, applyUrl: job.applyUrl, locations: job.categories, workplaceType: job.workplaceType,
    })}`;
    return { evidence, description };
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
    return { evidence: `Falha ao consultar a API oficial da Lever (${source}): ${String(cause)}.` };
  }
}

function isValidLeverListing(job: LeverPosting, id: string, jobUrl: string): boolean {
  return job.id === id && job.hostedUrl === jobUrl
    && job.applyUrl === `${jobUrl}/apply` && Boolean(job.descriptionPlain?.trim());
}

const entities: Record<string, string> = { amp: "&", apos: "'", quot: '"', lt: "<", gt: ">", nbsp: " " };

function sectionText(html: string): string {
  return html.replace(/<li\b[^>]*>/gi, "\n- ").replace(/<\/?(?:br|p|div)\b[^>]*>/gi, "\n")
    .replace(/<[^>]*>/g, "").replace(/&([a-z]+|#\d+|#x[\da-f]+);/gi, (entity, name: string) => {
      if (!name.startsWith("#")) return entities[name.toLowerCase()] ?? entity;
      const code = Number(name.replace(/^#x/i, "0x").replace(/^#/, ""));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    })
    .split("\n").map((line) => line.trim()).filter(Boolean).join("\n");
}
