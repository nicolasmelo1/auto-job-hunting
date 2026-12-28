type ResumeTemplate = "classic" | "modern" | "compact";

type PdfRenderOptions = {
  template?: ResumeTemplate;
  sectionOrder?: readonly string[];
  maxPages?: number;
};

type StyledLine = { text: string; font: "F1" | "F2"; size: number; indent: number; spaceBefore: number };

type TemplateStyle = {
  marginX: number;
  marginTop: number;
  marginBottom: number;
  h1Size: number;
  h2Size: number;
  h3Size: number;
  bodySize: number;
  lineHeight: number;
  uppercaseH2: boolean;
};

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;

const TEMPLATES: Record<ResumeTemplate, TemplateStyle> = {
  classic: { marginX: 48, marginTop: 48, marginBottom: 44, h1Size: 16, h2Size: 11, h3Size: 10, bodySize: 9.5, lineHeight: 1.35, uppercaseH2: true },
  modern: { marginX: 42, marginTop: 42, marginBottom: 40, h1Size: 17, h2Size: 11.5, h3Size: 10, bodySize: 9.5, lineHeight: 1.32, uppercaseH2: false },
  compact: { marginX: 36, marginTop: 34, marginBottom: 32, h1Size: 14.5, h2Size: 10, h3Size: 9.5, bodySize: 8.8, lineHeight: 1.24, uppercaseH2: true },
};

/** Reorders top-level `## Section` blocks according to `sectionOrder`, preserving the header and unlisted sections. */
export function reorderMarkdownSections(markdown: string, sectionOrder?: readonly string[]): string {
  if (!sectionOrder || sectionOrder.length === 0) return markdown;
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const header: string[] = [];
  const sections: { title: string; lines: string[] }[] = [];

  for (const line of lines) {
    if (line.trim().startsWith("## ")) {
      sections.push({ title: line.trim().slice(3).trim(), lines: [line] });
    } else if (sections.length === 0) {
      header.push(line);
    } else {
      sections[sections.length - 1].lines.push(line);
    }
  }

  const orderNorm = sectionOrder.map((s) => s.trim().toLowerCase());
  const used = new Set<number>();
  const ordered: { title: string; lines: string[] }[] = [];

  for (const wanted of orderNorm) {
    const idx = sections.findIndex((s, i) => !used.has(i) && s.title.toLowerCase().includes(wanted));
    if (idx >= 0) {
      used.add(idx);
      ordered.push(sections[idx]);
    }
  }
  for (let i = 0; i < sections.length; i += 1) {
    if (!used.has(i)) ordered.push(sections[i]);
  }

  return [...header, ...ordered.flatMap((s) => s.lines)].join("\n");
}

/** Renders plain resume Markdown into a clean, selectable-text PDF with WinAnsi accents and proportional width wrapping. */
export function renderMarkdownToPdf(markdown: string, options: PdfRenderOptions = {}): Buffer {
  const style = TEMPLATES[options.template ?? "classic"] ?? TEMPLATES.classic;
  const maxPages = options.maxPages ?? 1;
  const ordered = reorderMarkdownSections(markdown, options.sectionOrder);
  const lines = parseMarkdownLines(ordered, style);
  const pages = paginate(lines, style);
  if (Number.isFinite(maxPages) && maxPages > 0 && pages.length > maxPages) {
    throw new Error(
      `PDF excedeu o limite configurado de ${maxPages} página(s): gerou ${pages.length} páginas. Reduza o conteúdo ou aumente maxPages no config.yaml.`,
    );
  }
  return buildPdf(pages);
}

function charWidthRatio(ch: string): number {
  if ("iljtfI1.,;:'|! ".includes(ch)) return 0.28;
  if ("r()-/[]".includes(ch)) return 0.34;
  if ("mwMW@%".includes(ch)) return 0.84;
  if (ch >= "A" && ch <= "Z") return 0.68;
  return 0.54;
}

function measureTextWidth(text: string, font: "F1" | "F2", size: number): number {
  let ratio = 0;
  for (const ch of text) ratio += charWidthRatio(ch);
  const boldFactor = font === "F2" ? 1.07 : 1;
  return ratio * size * boldFactor;
}

function parseMarkdownLines(markdown: string, style: TemplateStyle): StyledLine[] {
  const result: StyledLine[] = [];
  const contentWidth = PAGE_WIDTH - style.marginX * 2;
  for (const raw of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) {
      result.push({ text: "", font: "F1", size: 5.5, indent: 0, spaceBefore: 0 });
      continue;
    }
    const clean = stripInlineMarkdown(line);
    if (line.startsWith("# ")) {
      result.push(...wrapLineByWidth(clean.slice(2).trim(), "F2", style.h1Size, 0, 4, contentWidth));
    } else if (line.startsWith("## ")) {
      const heading = clean.slice(3).trim();
      result.push(...wrapLineByWidth(style.uppercaseH2 ? heading.toUpperCase() : heading, "F2", style.h2Size, 0, 8, contentWidth));
    } else if (line.startsWith("### ")) {
      result.push(...wrapLineByWidth(clean.slice(4).trim(), "F2", style.h3Size, 0, 4, contentWidth));
    } else if (/^[-*]\s+/.test(line)) {
      const body = stripInlineMarkdown(line.replace(/^[-*]\s+/, ""));
      const wrapped = wrapLineByWidth(body, "F1", style.bodySize, 12, 1, contentWidth - 12);
      if (wrapped[0]) wrapped[0].text = `- ${wrapped[0].text}`;
      result.push(...wrapped);
    } else {
      result.push(...wrapLineByWidth(clean, "F1", style.bodySize, 0, 1, contentWidth));
    }
  }
  return result;
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1");
}

function wrapLineByWidth(
  text: string,
  font: "F1" | "F2",
  size: number,
  indent: number,
  spaceBefore: number,
  maxWidth: number,
): StyledLine[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const out: StyledLine[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (measureTextWidth(next, font, size) > maxWidth && current) {
      out.push({ text: current, font, size, indent, spaceBefore: out.length === 0 ? spaceBefore : 0 });
      current = word;
    } else {
      current = next;
    }
  }
  if (current) {
    out.push({ text: current, font, size, indent, spaceBefore: out.length === 0 ? spaceBefore : 0 });
  }
  return out;
}

function paginate(lines: StyledLine[], style: TemplateStyle): string[] {
  const pages: string[] = [];
  let commands: string[] = [];
  let y = PAGE_HEIGHT - style.marginTop;

  for (const line of lines) {
    const step = line.size * style.lineHeight + line.spaceBefore;
    if (y - step < style.marginBottom && commands.length > 0) {
      pages.push(commands.join("\n"));
      commands = [];
      y = PAGE_HEIGHT - style.marginTop;
    }
    y -= line.spaceBefore;
    if (line.text) {
      const x = style.marginX + line.indent;
      commands.push(`BT /${line.font} ${line.size} Tf ${x} ${y.toFixed(1)} Td (${escapePdfText(line.text)}) Tj ET`);
    }
    y -= line.size * style.lineHeight;
  }
  if (commands.length > 0 || pages.length === 0) {
    pages.push(commands.join("\n"));
  }
  return pages;
}

const WINANSI_SPECIAL: Readonly<Record<string, number>> = {
  "\u20AC": 0x80, // €
  "\u201A": 0x82, // ‚
  "\u0192": 0x83, // ƒ
  "\u201E": 0x84, // „
  "\u2026": 0x85, // …
  "\u2020": 0x86, // †
  "\u2021": 0x87, // ‡
  "\u02C6": 0x88, // ˆ
  "\u2030": 0x89, // ‰
  "\u0160": 0x8A, // Š
  "\u2039": 0x8B, // ‹
  "\u0152": 0x8C, // Œ
  "\u017D": 0x8E, // Ž
  "\u2018": 0x91, // ‘
  "\u2019": 0x92, // ’
  "\u201C": 0x93, // “
  "\u201D": 0x94, // ”
  "\u2022": 0x95, // •
  "\u2013": 0x96, // –
  "\u2014": 0x97, // —
  "\u02DC": 0x98, // ˜
  "\u2122": 0x99, // ™
  "\u0161": 0x9A, // š
  "\u203A": 0x9B, // ›
  "\u0153": 0x9C, // œ
  "\u017E": 0x9E, // ž
  "\u0178": 0x9F, // Ÿ
};

/** Encodes text to PDF WinAnsi string literal; throws on unsupported Unicode characters instead of silently dropping them. */
function escapePdfText(text: string): string {
  const nfc = text.normalize("NFC");
  let out = "";
  const unsupported = new Set<string>();
  for (const ch of nfc) {
    const special = WINANSI_SPECIAL[ch];
    if (special !== undefined) {
      out += `\\${special.toString(8).padStart(3, "0")}`;
      continue;
    }
    const code = ch.charCodeAt(0);
    if (ch === "\\" || ch === "(" || ch === ")") {
      out += `\\${ch}`;
    } else if (code >= 0x20 && code <= 0x7e) {
      out += ch;
    } else if (code >= 0xa0 && code <= 0xff) {
      out += `\\${code.toString(8).padStart(3, "0")}`;
    } else if (code >= 0x20) {
      unsupported.add(`${ch} (U+${code.toString(16).toUpperCase().padStart(4, "0")})`);
    }
  }
  if (unsupported.size > 0) {
    throw new Error(
      `PDF contém caractere(s) fora do mapa WinAnsi que seriam corrompidos: ${[...unsupported].join(", ")}. Substitua-os ou use um renderizador Unicode.`,
    );
  }
  return out;
}

function buildPdf(pageStreams: string[]): Buffer {
  const objects: string[] = [];
  const pageIds: number[] = [];
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj");
  objects.push("");
  objects.push("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj");
  objects.push("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj");

  for (const stream of pageStreams) {
    const contentId = objects.length + 1;
    const pageId = contentId + 1;
    const byteLength = Buffer.byteLength(stream, "latin1");
    objects.push(`${contentId} 0 obj\n<< /Length ${byteLength} >>\nstream\n${stream}\nendstream\nendobj`);
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj`,
    );
    pageIds.push(pageId);
  }

  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>\nendobj`;

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${obj}\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
