import { BadRequestException } from '@nestjs/common';
import { PDFParse } from 'pdf-parse';
import * as mammoth from 'mammoth';
import * as path from 'path';

/**
 * Plain-text extraction for uploaded documents (Phase 5).
 *
 * The upload endpoint already validates magic bytes, so this only has to deal
 * with the two formats we accept. Anything else is rejected with a message the
 * candidate can act on — a scanned PDF is the most common case, and pretending
 * it parsed would waste their time.
 */

/**
 * Styled headings in some PDFs extract one character per text run, e.g.
 * "T E C H N I C A L S K I L L S". The section parser only sees keywords it can
 * match, so collapse those lines back into a canonical heading. Content lines
 * are never touched: only lines that are mostly single-character tokens and
 * that contain a known heading keyword are rewritten.
 */
const SPACED_HEADINGS: [RegExp, string][] = [
  [/summary|profile|objective|aboutme/i, 'PROFESSIONAL SUMMARY'],
  [/experience|internship|employment|workhistory/i, 'EXPERIENCE'],
  [/education/i, 'EDUCATION'],
  [/skills|competencies|expertise/i, 'SKILLS'],
  [/projects/i, 'PROJECTS'],
  [/certifications?|certificates?/i, 'CERTIFICATIONS'],
  [/languages?/i, 'LANGUAGES'],
  [/references?/i, 'REFERENCES'],
];

function collapseSpacedHeading(line: string): string | null {
  const tokens = line.trim().split(/\s+/);
  if (tokens.length < 3) return null;
  const singles = tokens.filter((token) => token.length === 1).length;
  if (singles / tokens.length < 0.6) return null;
  const joined = tokens.join('');
  const hit = SPACED_HEADINGS.find(([rx]) => rx.test(joined));
  return hit ? hit[1] : null;
}

/**
 * The same styling trick is used for the professional title line, e.g.
 * "F u l l - S t a c k S o f t w a r e E n g i n e e r". Word boundaries are
 * lost during extraction, so restore them before capital letters.
 */
function despaceStyledLine(line: string): string | null {
  const tokens = line.trim().split(/\s+/);
  if (tokens.length < 3) return null;
  const singles = tokens.filter((token) => token.length === 1).length;
  if (singles / tokens.length < 0.6) return null;
  return tokens.join('').replace(/([a-z])([A-Z])/g, '$1 $2');
}

/** Exposed for tests: rewrites letter-spaced headings into canonical ones. */
export function normalizeCvText(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => collapseSpacedHeading(line) ?? despaceStyledLine(line) ?? line)
    .join('\n');
}

export async function extractCvText(buffer: Buffer, originalName: string): Promise<string> {
  const ext = path.extname(originalName || '').toLowerCase();

  if (ext === '.pdf') {
    let parser: PDFParse | null = null;
    try {
      parser = new PDFParse({ data: buffer });
      const { text } = await parser.getText();
      const cleaned = (text || '').trim();
      if (cleaned.replace(/\s/g, '').length < 40) {
        throw new BadRequestException(
          'This PDF has almost no readable text — it is probably a scan. Upload a text-based PDF/DOCX or fill the profile manually.',
        );
      }
      return normalizeCvText(cleaned);
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(
        'Could not read this PDF. Try re-exporting it as DOCX or fill the profile manually.',
      );
    } finally {
      await parser?.destroy().catch(() => undefined);
    }
  }

  if (ext === '.docx') {
    try {
      const { value } = await mammoth.extractRawText({ buffer });
      const cleaned = (value || '').trim();
      if (cleaned.replace(/\s/g, '').length < 40) {
        throw new BadRequestException('This DOCX appears to be empty.');
      }
      return normalizeCvText(cleaned);
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException('Could not read this DOCX file.');
    }
  }

  throw new BadRequestException('Only .pdf or .docx CVs can be imported.');
}
