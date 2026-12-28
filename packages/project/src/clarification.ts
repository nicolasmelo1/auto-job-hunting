import type { Conversation } from "@amykit/core";
import { join } from "node:path";
import { optionalFile } from "./artifacts.ts";
import { readFile } from "node:fs/promises";

export interface Clarification {
  thread: string;
  since: string;
  ask: string;
}

export const sendAsIs = "Enviar como está";
export const reviseResume = "Revisar com minhas respostas";

const finished = "Concluir respostas";

export async function postQuestions(
  conversation: Conversation,
  directory: string,
  workId: string,
  now: Date,
): Promise<Clarification> {
  const questions = (await readFile(join(directory, "candidate-questions.md"), "utf8")).trim();
  if (!questions || questions.length > 3500) {
    throw new Error("candidate-questions.md precisa conter entre 1 e 3500 caracteres.");
  }
  const thread = await conversation.open(workId, `Candidatura · ${workId}`);
  const ask = `clarifying-${now.getTime()}`;
  const extraFacts = "Outros fatos (opcional): se houver alguma experiência, projeto ou resultado relevante que ajude a melhorar sua nota, inclua na resposta — isso será salvo no seu Evidence Bank.";
  const text = `${questions}\n\n${extraFacts}\n\nResponda neste tópico. Ao terminar, use /decide ou toque em “${finished}”.`;
  await conversation.post(thread, {
    text,
    ...(conversation.asks ? { ask: { id: ask, prompt: text, form: "choice", answers: [finished, "Continuar pelo /decide"] } } : {}),
  });
  // Telegram timestamps incoming messages at second precision.
  const since = new Date(Math.floor(now.getTime() / 1000) * 1000 - 1).toISOString();
  return { thread: thread.id, since, ask };
}

export async function confirmedAnswers(conversation: Conversation, request: Clarification): Promise<string> {
  const replies = await conversation.replies({ id: request.thread }, request.since);
  const answers: string[] = [];
  for (const reply of replies) {
    if (reply.answer) {
      if (reply.answer.ask === request.ask && reply.answer.chosen.includes(finished) && answers.length) {
        return answers.join("\n\n");
      }
      continue;
    }
    const text = reply.text.trim();
    if (text) answers.push(text);
    if (reply.kind === "decision" && answers.length) return answers.join("\n\n");
  }
  return "";
}

export async function escalationReply(conversation: Conversation, request: Clarification) {
  const replies = await conversation.replies({ id: request.thread }, request.since);
  const answers: string[] = [];
  for (const reply of replies) {
    if (reply.answer) {
      if (reply.answer.ask !== request.ask) continue;
      if (reply.answer.chosen.includes(sendAsIs)) return { kind: "send" } as const;
      if (reply.answer.chosen.includes(reviseResume) && answers.length) {
        return { kind: "revise", text: answers.join("\n\n") } as const;
      }
      continue;
    }
    const text = reply.text.trim();
    // The exact reply also works in clients that cannot complete the button press.
    if (text.toLocaleLowerCase("pt-BR") === sendAsIs.toLocaleLowerCase("pt-BR")) {
      return { kind: "send" } as const;
    }
    if (text) answers.push(text);
    if (reply.kind === "decision" && answers.length) {
      return { kind: "revise", text: answers.join("\n\n") } as const;
    }
  }
}

const TELEGRAM_TEXT_LIMIT = 3800;

function truncateSection(text: string, maxChars: number): { text: string; truncated: boolean } {
  const clean = text.trim();
  if (clean.length <= maxChars) return { text: clean, truncated: false };
  return { text: `${clean.slice(0, maxChars - 3).trimEnd()}...`, truncated: true };
}

function readJobHeader(readme: string): string[] {
  const lines = ["📋 Resumo da candidatura"];
  const heading = /^#\s+(.+)$/m.exec(readme)?.[1]?.trim();
  const url = /\[Vaga original\]\((https?:\/\/[^)]+)\)/i.exec(readme)?.[1]?.trim();
  if (heading) lines.push(`Vaga: ${heading}`);
  if (url) lines.push(`Link: ${url}`);
  return lines;
}

function appendSummarySection(
  sections: string[],
  files: string[],
  label: string,
  content: string,
  maxChars: number,
  attachPath?: string,
): void {
  if (!content) return;
  const part = truncateSection(content, maxChars);
  sections.push(`\n${label}\n${part.text}`);
  if (part.truncated && attachPath) files.push(attachPath);
}

/** Builds a Telegram-ready summary containing the job link, candidate answers, screening drafts, and cover letter. */
export async function buildApplicationSummary(
  directory: string,
): Promise<{ text: string; files: string[] } | undefined> {
  const readText = async (name: string) => (await optionalFile(join(directory, name)))?.toString("utf8").trim() ?? "";
  const [readme, answers, review, cover] = await Promise.all([
    readText("README.md"),
    readText("candidate-answers.md"),
    readText("application-review.md"),
    readText("cover-letter.md"),
  ]);
  if (!answers && !review && !cover) return undefined;

  const sections = readJobHeader(readme);
  const files: string[] = [];
  appendSummarySection(sections, files, "💬 Suas respostas usadas:", answers, 900);
  appendSummarySection(sections, files, "✉️ Cover letter:", cover, 1200, join(directory, "cover-letter.md"));
  const remaining = Math.max(400, TELEGRAM_TEXT_LIMIT - sections.join("\n").length - 80);
  appendSummarySection(sections, files, "📝 Formulário e respostas sugeridas:", review, remaining, join(directory, "application-review.md"));

  return { text: sections.join("\n"), files };
}
