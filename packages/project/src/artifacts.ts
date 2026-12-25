import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { readFile } from "node:fs/promises";

export type Proof = {
  pdfSha256: string;
  resumeSha256: string;
  reportSha256: string;
  factualSha256: string;
};

export type Review = { token: string; answersSha256: string };
export type Feedback = { target: "resume" | "screening"; text: string };

export function digest(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function optionalFile(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
}

export async function fileDigest(directory: string, name: string): Promise<string | undefined> {
  const bytes = await optionalFile(join(directory, name));
  return bytes && digest(bytes);
}

export async function proofMatches(directory: string, proof: Proof | undefined): Promise<boolean> {
  if (!proof) return false;
  const [pdf, resume, report, factual] = await Promise.all([
    fileDigest(directory, "resume.pdf"), fileDigest(directory, "resume.md"),
    fileDigest(directory, "proof.json"), fileDigest(directory, "proof-review.md"),
  ]);
  return pdf === proof.pdfSha256 && resume === proof.resumeSha256
    && report === proof.reportSha256 && factual === proof.factualSha256;
}

export function sealReview(proof: Proof, answersSha256: string): Review {
  return { token: digest(JSON.stringify({ proof, answersSha256, nonce: randomUUID() })), answersSha256 };
}

export async function readFeedback(directory: string, token: string): Promise<Feedback | undefined> {
  const bytes = await optionalFile(join(directory, "review-feedback.json"));
  if (!bytes) return;
  const input = JSON.parse(bytes.toString()) as { review?: unknown; target?: unknown; text?: unknown } | null;
  if (input?.review !== token) return;
  if ((input.target !== "resume" && input.target !== "screening") || typeof input.text !== "string" || !input.text.trim()) {
    throw new Error("review-feedback.json precisa de target resume ou screening e texto não vazio.");
  }
  return { target: input.target, text: input.text.trim() };
}
