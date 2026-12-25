import type { Conversation } from "@amykit/core";
import { join } from "node:path";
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
