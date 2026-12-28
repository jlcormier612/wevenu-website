import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ensurePdfJsDomPolyfills,
  extractPdfText,
  normalizeExtractedPdfText,
} from "@/lib/import/file-parsing";

describe("normalizeExtractedPdfText", () => {
  it("treats page-marker-only PDF text as empty (scanned / unreadable)", () => {
    assert.equal(normalizeExtractedPdfText("\n\n-- 1 of 1 --\n\n"), "");
    assert.equal(normalizeExtractedPdfText("-- 2 of 5 --"), "");
  });

  it("preserves real vendor/client content while stripping footers", () => {
    const raw = "Business: PDF Florist Co\n-- 1 of 1 --\n";
    assert.equal(normalizeExtractedPdfText(raw), "Business: PDF Florist Co");
  });
});

describe("ensurePdfJsDomPolyfills", () => {
  it("defines DOMMatrix when missing so pdf-parse can load in Node", () => {
    const g = globalThis as typeof globalThis & { DOMMatrix?: unknown };
    const prior = g.DOMMatrix;
    try {
      // @ts-expect-error intentional delete for polyfill coverage
      delete g.DOMMatrix;
      ensurePdfJsDomPolyfills();
      assert.equal(typeof g.DOMMatrix, "function");
    } finally {
      if (prior) g.DOMMatrix = prior;
    }
  });
});

/** The smallest PDF a reader accepts, with one line of text per entry. */
function pdfWith(lines: string[]): Buffer {
  const text = lines.map((line, i) => `BT /F1 12 Tf 72 ${720 - i * 18} Td (${line}) Tj ET`).join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const at = body.length;
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const table = offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
  return Buffer.from(
    `${body}xref\n0 6\n0000000000 65535 f \n${table}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`,
    "latin1",
  );
}

describe("extractPdfText", () => {
  it("reads the text of a PDF", async () => {
    const text = await extractPdfText(
      pdfWith(["Business: PDF Florist Co", "Email: pdf.florist@example.invalid"]),
    );
    assert.match(text, /PDF Florist Co/);
    assert.match(text, /pdf\.florist@example\.invalid/);
  });

  it("returns nothing for a PDF with no text", async () => {
    const text = await extractPdfText(
      pdfWith([]),
    );
    assert.equal(text, "");
  });
});
