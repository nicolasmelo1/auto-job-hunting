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
  const text = `${questions}\n\nResponda neste tópico. Ao terminar, use /decide ou toque em “${finished}”.`;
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

/** Builds a Telegram-ready summary containing the job link, candidate answers, screening drafts, and cover letter. */
export async function buildApplicationSummary(
  directory: string,
): Promise<{ text: string; files: string[] } | undefined> {
  const [readmeBuf, answersBuf, reviewBuf, coverBuf] = await Promise.all([
    optionalFile(join(directory, "README.md")),
    optionalFile(join(directory, "candidate-answers.md")),
    optionalFile(join(directory, "application-review.md")),
    optionalFile(join(directory, "cover-letter.md")),
  ]);

  const answers = answersBuf?.toString("utf8").trim() ?? "";
  const review = reviewBuf?.toString("utf8").trim() ?? "";
  const cover = coverBuf?.toString("utf8").trim() ?? "";
  if (!answers && !review && !cover) return undefined;

  const readme = readmeBuf?.toString("utf8") ?? "";
  const heading = /^#\s+(.+)$/m.exec(readme)?.[1]?.trim();
  const url = /\[Vaga original\]\((https?:\/\/[^)]+)\)/i.exec(readme)?.[1]?.trim();

  const sections: string[] = ["📋 Resumo da candidatura"];
  if (heading) sections.push(`Vaga: ${heading}`);
  if (url) sections.push(`Link: ${url}`);

  const files: string[] = [];
  if (answers) {
    const part = truncateSection(answers, 900);
    sections.push(`\n💬 Suas respostas usadas:\n${part.text}`);
  }
  if (cover) {
    const part = truncateSection(cover, 1200);
    sections.push(`\n✉️ Cover letter:\n${part.text}`);
    if (part.truncated) files.push(join(directory, "cover-letter.md"));
  }
  if (review) {
    const remaining = Math.max(400, TELEGRAM_TEXT_LIMIT - sections.join("\n").length - 80);
    const part = truncateSection(review, remaining);
    sections.push(`\n📝 Formulário e respostas sugeridas:\n${part.text}`);
    if (part.truncated) files.push(join(directory, "application-review.md"));
  }

  return { text: sections.join("\n"), files };
}
