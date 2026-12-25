import { AtsError, isAtsError } from "./errors.ts";
import type { Model, ModelRequest } from "./types.ts";

/**
 * Two attempts: one bad sample (a drifted id, a truncated answer) costs a
 * retry, while a real rejection still surfaces with its own code.
 */
const MAX_ATTEMPTS = 2;

export async function completeStructured<T>(
  model: Model,
  request: ModelRequest,
  parse: (raw: unknown) => T,
): Promise<T> {
  let failure = new AtsError("SEMANTIC_FAILURE", "The model returned no usable structured data.");
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      return parse(await model.complete(request));
    } catch (error) {
      failure = isAtsError(error) ? error : modelFailure(error);
    }
  }
  throw failure;
}

function modelFailure(error: unknown): AtsError {
  const detail = error instanceof Error && error.message ? `: ${error.message}` : ".";
  return new AtsError("SEMANTIC_FAILURE", `The model call failed${detail}`);
}
