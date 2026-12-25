import type { Assessment } from "ats";
import { join } from "node:path";
import { readFile } from "node:fs/promises";

export function escalationQuestions(review: string): string {
  const section = review.match(/^## Perguntas ao candidato[^\S\r\n]*\r?\n([\s\S]*?)(?=^#{1,2} |$(?![\s\S]))/im)?.[1];
  const lines = section?.split(/\r?\n/).flatMap((line) => {
    const question = line.match(/^\s*(?:\d+\.|-)\s+(.+\?)\s*$/)?.[1];
    return question ? [question] : [];
  }) ?? [];
  const questions = lines.length ? lines : legacyEscalationQuestions(review);
  return [...new Set(questions)].filter((question) => question.length <= 550).slice(0, 5)
    .map((question, index) => `${index + 1}. ${question}`).join("\n");
}

function legacyEscalationQuestions(review: string): string[] {
  const lines = review.split(/\r?\n/).filter((line) => /^- \*\*Experiência sem comprovação\*\*/i.test(line));
  return lines.flatMap((line) => line.replace(/^- \*\*Experiência sem comprovação\*\*\s*[—·:-]?\s*/i, "")
    .split(/(?<=[.!?])\s+/).filter((sentence) => sentence.endsWith("?")));
}

export async function renderCandidateQuestions(directory: string, pdfSha256: string): Promise<string> {
  const [manifest, proof, readme] = await Promise.all(
    ["candidate-questions.json", "proof.json", "README.md"].map((file) => readFile(join(directory, file), "utf8")),
  );
  const assessment = JSON.parse(proof) as Assessment & { evaluatedResumeSha256?: string };
  if (assessment.evaluatedResumeSha256 !== pdfSha256) throw invalidQuestions("o relatório ATS pertence a outro PDF");

  const data: unknown = JSON.parse(manifest);
  if (!Array.isArray(data) || data.length === 0) throw invalidQuestions("informe pelo menos uma pergunta");
  const unresolved = new Set(assessment.criteria.filter(({ status }) => status !== "met").map(({ criterionId }) => criterionId));
  const required = new Set(assessment.criterionDefinitions.filter(({ priority }) => priority === "required").map(({ id }) => id));
  const seen = new Set<string>();
  const lines = data.map((entry: unknown, index) => {
    const question = readQuestion(entry);
    if (isTrivialQuestion(question.text)) {
      throw invalidQuestions("perguntas óbvias ou triviais (como aceitação de salário) não devem ser enviadas ao candidato");
    }
    const key = question.text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
    if (seen.has(key)) throw invalidQuestions("perguntas duplicadas");
    seen.add(key);
    if (question.kind === "required") {
      if (!required.has(question.criterionId) || !unresolved.has(question.criterionId)) {
        throw invalidQuestions("o critério precisa ser obrigatório e estar em aberto no ATS do PDF");
      }
    } else if (!matchesPostingForm(readme, question.formUrl)) {
      throw invalidQuestions("a URL do formulário precisa corresponder ao anúncio da candidatura");
    }
    return `${index + 1}. ${question.text}`;
  });
  const rendered = lines.join("\n");
  if (rendered.length > 3500) throw invalidQuestions("limite de 3500 caracteres");
  return rendered + "\n";
}

type Question =
  | { text: string; kind: "required"; criterionId: string }
  | { text: string; kind: "form"; formUrl: string; fieldQuote: string };

function readQuestion(entry: unknown): Question {
  if (typeof entry !== "object" || entry === null) throw invalidQuestions("pergunta inválida");
  const row = entry as Record<string, unknown>;
  const text = typeof row.text === "string" ? row.text.trim() : "";
  if (!text || /[\r\n]/.test(text)) throw invalidQuestions("cada pergunta precisa ter uma linha de texto");
  if (row.kind === "required" && typeof row.criterionId === "string") {
    return { text, kind: "required", criterionId: row.criterionId };
  }
  if (row.kind === "form" && typeof row.formUrl === "string" && typeof row.fieldQuote === "string" && row.fieldQuote.trim()) {
    return { text, kind: "form", formUrl: row.formUrl, fieldQuote: row.fieldQuote };
  }
  throw invalidQuestions("informe o ID do critério ou a URL e o texto do campo do formulário");
}

function matchesPostingForm(readme: string, formUrl: string): boolean {
  const posting = readme.match(/\[Vaga original\]\((https:\/\/[^)]+)\)/i)?.[1];
  const job = posting ? URL.parse(posting) : null;
  const form = URL.parse(formUrl);
  if (!job || !form || job.origin !== form.origin || form.username || form.password) return false;
  const base = job.pathname.replace(/\/$/, "").replace(/\/(?:apply|application)$/, "");
  const path = form.pathname.replace(/\/$/, "");
  return [base, `${base}/apply`, `${base}/application`].includes(path);
}

const trivialPatterns = [
  /\b(aceita|aceitaria|concorda)\b.*\b(sal[aá]rio|remunera[cç][aã]o|faixa salarial|compensa[cç][aã]o)\b/i,
  /\b(accept|okay with|comfortable with|agree to)\b.*\b(salary|compensation|pay range|ote)\b/i,
  /\b(tem interesse|est[aá] interessad[oa]|are you interested)\b.*\b(vaga|posi[cç][aã]o|role|position)\b/i,
];

export function isTrivialQuestion(text: string): boolean {
  return trivialPatterns.some((pattern) => pattern.test(text));
}

function invalidQuestions(reason: string): Error {
  return new Error(`Perguntas de esclarecimento inválidas: ${reason}.`);
}
