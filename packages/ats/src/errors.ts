export type AtsErrorCode = "INVALID_CRITERIA" | "INVALID_EVALUATION" | "SEMANTIC_FAILURE";

export class AtsError extends Error {
  readonly code: AtsErrorCode;

  constructor(code: AtsErrorCode, message: string) {
    super(message);
    this.name = "AtsError";
    this.code = code;
  }
}

export function isAtsError(value: unknown): value is AtsError {
  return value instanceof AtsError;
}
