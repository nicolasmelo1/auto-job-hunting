type StyledLine = { text: string; font: "F1" | "F2"; size: number; indent: number; spaceBefore: number };

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN_X = 48;
const MARGIN_TOP = 48;
const MARGIN_BOTTOM = 44;

/** Renders plain resume Markdown into a clean, selectable-text PDF without LaTeX or external binaries. */
export function renderMarkdownToPdf(markdown: string): Buffer {
  const lines = parseMarkdownLines(markdown);
  const pages = paginate(lines);
  return buildPdf(pages);
}

function parseMarkdownLines(markdown: string): StyledLine[] {
  const result: StyledLine[] = [];
  for (const raw of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) {
      result.push({ text: "", font: "F1", size: 6, indent: 0, spaceBefore: 0 });
      continue;
    }
    const clean = stripInlineMarkdown(line);
    if (line.startsWith("# ")) {
      result.push(...wrapLine(clean.slice(2).trim(), "F2", 16, 0, 4, 58));
    } else if (line.startsWith("## ")) {
      result.push(...wrapLine(clean.slice(3).trim().toUpperCase(), "F2", 11, 0, 8, 78));
    } else if (line.startsWith("### ")) {
      result.push(...wrapLine(clean.slice(4).trim(), "F2", 10, 0, 4, 84));
    } else if (/^[-*]\s+/.test(line)) {
      const body = stripInlineMarkdown(line.replace(/^[-*]\s+/, ""));
      const wrapped = wrapLine(body, "F1", 9.5, 12, 1, 84);
      if (wrapped[0]) wrapped[0].text = `- ${wrapped[0].text}`;
      result.push(...wrapped);
    } else {
      result.push(...wrapLine(clean, "F1", 9.5, 0, 1, 88));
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

function wrapLine(
  text: string,
  font: "F1" | "F2",
  size: number,
  indent: number,
  spaceBefore: number,
  maxChars: number,
): StyledLine[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const out: StyledLine[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > maxChars && current) {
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

function paginate(lines: StyledLine[]): string[] {
  const pages: string[] = [];
  let commands: string[] = [];
  let y = PAGE_HEIGHT - MARGIN_TOP;

  for (const line of lines) {
    const step = line.size * 1.35 + line.spaceBefore;
    if (y - step < MARGIN_BOTTOM && commands.length > 0) {
      pages.push(commands.join("\n"));
      commands = [];
      y = PAGE_HEIGHT - MARGIN_TOP;
    }
    y -= line.spaceBefore;
    if (line.text) {
      const x = MARGIN_X + line.indent;
      commands.push(`BT /${line.font} ${line.size} Tf ${x} ${y.toFixed(1)} Td (${escapePdfText(line.text)}) Tj ET`);
    }
    y -= line.size * 1.35;
  }
  if (commands.length > 0 || pages.length === 0) {
    pages.push(commands.join("\n"));
  }
  return pages;
}

function escapePdfText(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function buildPdf(pageStreams: string[]): Buffer {
  const objects: string[] = [];
  const pageIds: number[] = [];
  // 1: Catalog, 2: Pages, 3: Helvetica, 4: Helvetica-Bold
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj");
  objects.push(""); // placeholder for Pages
  objects.push("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj");
  objects.push("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj");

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
