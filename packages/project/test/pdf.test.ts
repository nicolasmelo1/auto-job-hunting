import { extractText, getDocumentProxy } from "unpdf";
import assert from "node:assert/strict";
import { renderMarkdownToPdf } from "../src/pdf.ts";
import test from "node:test";

test("renderMarkdownToPdf produces a readable one-page PDF verified by unpdf", async () => {
  const markdown = [
    "# Jane Doe",
    "Senior Software Engineer | Remote",
    "",
    "## Experience",
    "### Acme Corp (2022-2026)",
    "- Built distributed TypeScript services handling 50k req/s.",
    "- Reduced p99 latency by 40% across core APIs.",
  ].join("\n");

  const bytes = renderMarkdownToPdf(markdown);
  assert.equal(bytes.subarray(0, 5).toString("latin1"), "%PDF-");

  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const { totalPages, text } = await extractText(doc, { mergePages: true });
  assert.equal(totalPages, 1);
  assert.match(text, /Jane Doe/);
  assert.match(text, /Acme Corp/);
  assert.match(text, /50k req\/s/);
});
