import type { ParsingStatus, ResumeInput, ResumePage } from "./types.ts";
import { extractText, getDocumentProxy } from "unpdf";
import { hasReadableContent, normalizeDocument } from "./text.ts";

export type ParsedDocument = { status: ParsingStatus; pages: ResumePage[]; warnings: string[] };

const PDF_MAGIC = "%PDF-";
const MAGIC_WINDOW = 1024;
const PARSER_OPTIONS = { verbosity: 0, isEvalSupported: false, useSystemFonts: true };

export async function parseResume(input: ResumeInput): Promise<ParsedDocument> {
  return input.kind === "pdf" ? parsePdf(input.bytes) : parseText(input.text);
}

function parseText(text: string): ParsedDocument {
  if (typeof text !== "string") return failed("The resume text is not readable text.");
  const normalized = normalizeDocument(text);
  if (!hasReadableContent(normalized)) {
    return failed("The resume text is empty or contains no readable characters.");
  }
  return { status: "success", pages: [{ text: normalized, page: 1 }], warnings: [] };
}

async function parsePdf(bytes: Uint8Array): Promise<ParsedDocument> {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
    return failed("The PDF upload is empty.");
  }
  if (!hasPdfMagic(bytes)) {
    return failed("The upload is not a PDF document.");
  }
  try {
    const document = await getDocumentProxy(new Uint8Array(bytes), PARSER_OPTIONS);
    const extracted = await extractText(document, { mergePages: false });
    return collectPages(extracted.text);
  } catch (error) {
    return failed(describeParserFailure(error));
  }
}

function hasPdfMagic(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, Math.min(bytes.length, MAGIC_WINDOW));
  return Buffer.from(head).toString("latin1").includes(PDF_MAGIC);
}

function collectPages(rawPages: readonly string[]): ParsedDocument {
  if (rawPages.length === 0) return failed("The PDF contains no pages.");
  const pages = rawPages.map((text, index) => ({ text: normalizeDocument(text), page: index + 1 }));
  const blank = pages.filter((page) => !hasReadableContent(page.text));
  if (blank.length === pages.length) {
    return failed("No page contains extractable text; the document may be image-only or scanned.");
  }
  const warnings = blank.map((page) => `Page ${page.page} contains no extractable text; it may be image-only.`);
  return { status: warnings.length === 0 ? "success" : "partial", pages, warnings };
}

function describeParserFailure(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "PasswordException") {
    return "The PDF is encrypted; its text cannot be read without the document password.";
  }
  if (name === "InvalidPDFException") {
    return "The PDF structure is damaged or malformed, so its text could not be read.";
  }
  const detail = error instanceof Error && error.message ? `: ${error.message}` : ".";
  return `The PDF text could not be extracted${detail}`;
}

function failed(warning: string): ParsedDocument {
  return { status: "failed", pages: [], warnings: [warning] };
}
