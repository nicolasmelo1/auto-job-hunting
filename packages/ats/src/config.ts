import type { Model } from "./types.ts";
import { createHttpModel } from "./http-model.ts";

export function createModelFromEnv(env: NodeJS.ProcessEnv = process.env): Model {
  const apiKey = env.ATS_API_KEY?.trim();
  if (!apiKey) throw new Error("Set ATS_API_KEY in the repository root .env or in your shell.");

  return createHttpModel({
    apiKey,
    baseUrl: env.ATS_MODEL_BASE_URL ?? "https://ollama.com/v1",
    modelId: env.ATS_MODEL_ID ?? "glm-5.3-flash",
    timeoutMs: positiveInteger(env, "ATS_MODEL_TIMEOUT_MS", 90_000),
    maxAttempts: positiveInteger(env, "ATS_MODEL_MAX_ATTEMPTS", 2),
  });
}

function positiveInteger(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const value = Number(env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer.`);
  }
  return value;
}
