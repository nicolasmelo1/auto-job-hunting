import type { Model, ModelRequest } from "./types.ts";
import { AtsError } from "./errors.ts";

export type HarnessAsk = {
  ask(
    prompt: string,
    cwd: string,
    context?: { workId?: string; step?: string },
  ): Promise<{ text: string; run: { outcome: string; model?: string } }>;
};

export type HarnessModelOptions = {
  agent: HarnessAsk;
  cwd: string;
  workId?: string;
  modelId?: string;
};

/** Adapts Amy's Agent/Harness port into an ATS Model for provider-agnostic evaluation. */
export function createHarnessModel(options: HarnessModelOptions): Model {
  return {
    ...(options.modelId ? { modelId: options.modelId } : {}),
    async complete(request: ModelRequest): Promise<unknown> {
      const prompt = formatPrompt(request);
      const reply = await options.agent.ask(prompt, options.cwd, {
        ...(options.workId ? { workId: options.workId } : {}),
        step: `ats:${request.operation}`,
      });
      if (reply.run.outcome !== "completed") {
        throw new AtsError("SEMANTIC_FAILURE", `Amy harness did not complete ${request.operation}: ${reply.run.outcome}.`);
      }
      return parseJsonReply(reply.text);
    },
  };
}

function formatPrompt(request: ModelRequest): string {
  return [
    request.system,
    "",
    "Return ONLY valid JSON matching the schema below. Do not include commentary or markdown outside the JSON object.",
    "",
    "JSON Schema:",
    JSON.stringify(request.schema, null, 2),
    "",
    "Input Data:",
    JSON.stringify(request.data, null, 2),
  ].join("\n");
}

function parseJsonReply(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as unknown;
    }
    throw new AtsError("SEMANTIC_FAILURE", "Amy harness returned non-JSON output for ATS evaluation.");
  }
}
