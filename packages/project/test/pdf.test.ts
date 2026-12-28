import { extractText, getDocumentProxy } from "unpdf";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { readAmyResumeDefaults, resolveRenderOptions, writePdfWithLockRetry } from "../src/render-pdf.ts";
import { renderMarkdownToPdf, reorderMarkdownSections } from "../src/pdf.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { seedCurrentBase } from "../src/profile.ts";
import test from "node:test";
import { tmpdir } from "node:os";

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

test("renderMarkdownToPdf preserves accents across languages, supports templates and section reordering", async () => {
  const ptMd = [
    "# João Conceição",
    "Enfermeiro de Terapia Intensiva | São Paulo, Brasil",
    "",
    "## Educação",
    "- Pós-graduação em Gestão Hospitalar",
    "",
    "## Experiência",
    "- Coordenação de atenção clínica e redução de infecções em 30%.",
  ].join("\n");

  const reordered = reorderMarkdownSections(ptMd, ["Experiência", "Educação"]);
  assert.ok(reordered.indexOf("## Experiência") < reordered.indexOf("## Educação"));

  const bytes = renderMarkdownToPdf(ptMd, { template: "modern", sectionOrder: ["Experiência", "Educação"] });
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const { totalPages, text } = await extractText(doc, { mergePages: true });
  assert.equal(totalPages, 1);
  assert.match(text, /João Conceição/);
  assert.match(text, /São Paulo/);
  assert.match(text, /Gestão Hospitalar/);
  assert.ok(text.indexOf("Experiência") < text.indexOf("Educação"));

  const compact = renderMarkdownToPdf("# María García\nDiseño de Producto | España\n- Optimización de métricas.", { template: "compact" });
  const docEs = await getDocumentProxy(new Uint8Array(compact));
  const { text: textEs } = await extractText(docEs, { mergePages: true });
  assert.match(textEs, /María García/);
  assert.match(textEs, /Diseño/);
});

test("seedCurrentBase extracts text from PDF-only baseResume and replaces placeholder template", async () => {
  const dir = await mkdtemp(join(tmpdir(), "career-pdf-seed-"));
  try {
    await mkdir(join(dir, "master-resume"), { recursive: true });
    await writeFile(join(dir, "master-resume", "base-resume-current.md"), "# Your Name\nReplace this file with your base resume.\n");
    const pdfBytes = renderMarkdownToPdf("# Ana Silva\nProduct Manager | Lisbon, Portugal\n- Built B2B SaaS roadmaps and increased retention by 25%.\n");
    const pdfPath = join(dir, "master-resume", "base-resume-current.pdf");
    await writeFile(pdfPath, pdfBytes);

    await seedCurrentBase(dir, pdfPath);
    const seeded = await readFile(join(dir, "master-resume", "base-resume-current.md"), "utf8");
    assert.match(seeded, /Ana Silva/);
    assert.match(seeded, /Product Manager/);
    assert.doesNotMatch(seeded, /Your Name/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("renderMarkdownToPdf enforces maxPages, supports extended WinAnsi (Œ, Š, …, ™), and rejects unsupported characters", async () => {
  const extended = renderMarkdownToPdf("# Œuvre Štefan\n- Built platforms… Acme™\n");
  const doc = await getDocumentProxy(new Uint8Array(extended));
  const { text } = await extractText(doc, { mergePages: true });
  assert.match(text, /Œuvre/);
  assert.match(text, /Štefan/);
  assert.match(text, /…/);

  assert.throws(
    () => renderMarkdownToPdf("# Łódź Engineer\n- Built APIs → scale\n"),
    /fora do mapa WinAnsi/,
  );

  const longResume = ["# Long CV", ...Array.from({ length: 80 }, (_, i) => `- Achievement item ${i} with measurable impact.`)].join("\n");
  assert.throws(() => renderMarkdownToPdf(longResume, { maxPages: 1 }), /excedeu o limite configurado de 1/);
  const multiPage = renderMarkdownToPdf(longResume, { maxPages: 3 });
  const multiDoc = await getDocumentProxy(new Uint8Array(multiPage));
  const { totalPages } = await extractText(multiDoc, { mergePages: true });
  assert.ok(totalPages >= 2 && totalPages <= 3);
});

test("readAmyResumeDefaults parses inline comments, multiline lists, AMY_HOME, and rejects invalid CLI flags", async () => {
  const customAmyHome = await mkdtemp(join(tmpdir(), "career-amy-home-"));
  try {
    await writeFile(
      join(customAmyHome, "config.yaml"),
      [
        "workflows:",
        "  other-profile:",
        "    settings:",
        "      resumeTemplate: compact",
        "      maxPages: 9",
        "  career:",
        "    settings:",
        "      resumeTemplate: modern # visual",
        "      maxPages: 3 # limite",
        "      resumeSections:",
        "        - Experience # principais",
        "        - Skills",
        "        - Education",
      ].join("\n") + "\n",
    );

    const defaults = await readAmyResumeDefaults(customAmyHome);
    assert.equal(defaults.template, "modern");
    assert.equal(defaults.maxPages, 3);
    assert.deepEqual(defaults.sectionOrder, ["Experience", "Skills", "Education"]);

    assert.throws(() => resolveRenderOptions(["--template", "fancy"], defaults), /Invalid --template/);
    assert.throws(() => resolveRenderOptions(["--max-pages", "0"], defaults), /Invalid --max-pages/);
    assert.throws(() => resolveRenderOptions(["--max-pages", "abc"], defaults), /Invalid --max-pages/);
  } finally {
    await rm(customAmyHome, { recursive: true, force: true });
  }
});

test("writePdfWithLockRetry retries EBUSY/EPERM/EACCES and fails clearly when still locked", async () => {
  let attempts = 0;
  const pdfBytes = Buffer.from("%PDF-1.4 test");

  // Locked twice, then released on 3rd attempt
  await writePdfWithLockRetry("/tmp/resume.pdf", pdfBytes, {
    maxAttempts: 3,
    delayMs: 5,
    writer: async () => {
      attempts += 1;
      if (attempts < 3) {
        const err = new Error("resource busy") as NodeJS.ErrnoException;
        err.code = "EBUSY";
        throw err;
      }
    },
  });
  assert.equal(attempts, 3);

  // Permanently locked -> clear Portuguese message
  await assert.rejects(
    () => writePdfWithLockRetry("/tmp/resume.pdf", pdfBytes, {
      maxAttempts: 2,
      delayMs: 5,
      writer: async () => {
        const err = new Error("permission denied") as NodeJS.ErrnoException;
        err.code = "EPERM";
        throw err;
      },
    }),
    /resume\.pdf está aberto em outro programa\. Feche-o para continuar\./,
  );
});
