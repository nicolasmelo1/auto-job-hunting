import { access, writeFile } from "node:fs/promises";
import { applicationSlug } from "./applications.ts";

const [slug, timestamp = new Date().toISOString(), ...extra] = process.argv.slice(2);
if (!slug || !applicationSlug.test(slug) || extra.length ||
  !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp) ||
  !Number.isFinite(Date.parse(timestamp))) {
  throw new Error("Usage: pnpm career:submitted <slug> [ISO 8601 timestamp with timezone]");
}

const directory = new URL(`../../../career-search/applications/${slug}/`, import.meta.url);
await access(new URL("README.md", directory));
try {
  await writeFile(new URL("submitted-at.txt", directory), `${timestamp}\n`, { flag: "wx" });
} catch (error) {
  if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
}

console.log(`Submission recorded for ${slug}. Amy will reconcile it on its next discovery pass.`);
