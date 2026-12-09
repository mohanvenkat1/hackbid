import { createRequire } from 'module';

const require = createRequire(import.meta.url);
// Import internal implementation directly to avoid pdf-parse's index.js test-file bug
const pdfParse = require('pdf-parse/lib/pdf-parse.js');

const LINE_ID_PATTERNS = [
  // e.g. "PS-01: Build an AI..." or "PS_01 - ..." or "PROB-1 | ..."
  /^((?:PS|PROB|P|ID)[-_]?\d{1,4})\s*[:\-–—|.]\s*(.+)$/i,
  // e.g. "1. Build an AI..." or "01) Build an AI..."
  /^(\d{1,3})\s*[.):\-–—]\s+(.+)$/,
];

/**
 * Extracts Problem ID + Problem Statement pairs from an uploaded PDF buffer.
 * Supports multi-line statements and falls back to numbered rows if no ID prefix is found.
 */
export async function parseProblemsFromPdf(buffer) {
  const data = await pdfParse(buffer);
  const rawLines = (data.text || '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const parsed = [];
  let current = null;

  for (const line of rawLines) {
    let matched = false;
    for (const pattern of LINE_ID_PATTERNS) {
      const m = line.match(pattern);
      if (m) {
        if (current) parsed.push(current);
        const rawId = m[1].trim();
        const normalizedId = /^\d+$/.test(rawId)
          ? `PS-${rawId.padStart(2, '0')}`
          : rawId.toUpperCase();
        current = {
          problemId: normalizedId,
          statement: m[2].trim(),
        };
        matched = true;
        break;
      }
    }

    if (!matched && current) {
      current.statement = `${current.statement} ${line}`.trim();
    }
  }

  if (current) {
    parsed.push(current);
  }

  // Fallback if PDF has plain lines without explicit IDs
  if (parsed.length === 0 && rawLines.length > 0) {
    return rawLines.map((line, idx) => ({
      problemId: `PS-${String(idx + 1).padStart(2, '0')}`,
      statement: line,
    }));
  }

  return parsed;
}
