import { AtsError } from "./errors.ts";
import type { AtsErrorCode } from "./errors.ts";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readEnvelope(raw: unknown, key: string, code: AtsErrorCode): unknown[] {
  if (!isRecord(raw)) throw new AtsError(code, `Model response is not an object containing "${key}".`);
  const values = raw[key];
  if (!Array.isArray(values)) throw new AtsError(code, `Model response has no "${key}" array.`);
  return values;
}

export function readString(value: unknown, label: string, code: AtsErrorCode): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new AtsError(code, `${label} must be a non-empty string.`);
  }
  return value.trim();
}

export function readEnum<T extends string>(value: unknown, allowed: readonly T[], label: string, code: AtsErrorCode): T {
  if (typeof value === "string" && (allowed as readonly string[]).includes(value)) return value as T;
  throw new AtsError(code, `${label} must be one of ${allowed.join(", ")}.`);
}
