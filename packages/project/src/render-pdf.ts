import { readFile, writeFile } from "node:fs/promises";
import { renderMarkdownToPdf } from "./pdf.ts";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("Usage: pnpm resume:pdf <input.md> <output.pdf>");
  process.exit(1);
}

const markdown = await readFile(input, "utf8");
await writeFile(output, renderMarkdownToPdf(markdown));
console.log(`Generated ${output}`);
