import { normalizeCvText } from './cv-text';
import { parseCv } from './cv-parser';

/**
 * Regression: some PDFs render styled headings one character per text run, so
 * extraction yields "T E C H N I C A L S K I L L S". The section parser cannot
 * recognise those, and the candidate gets an empty draft even though the body
 * text is perfectly readable. Normalisation must repair headings only.
 */
describe('CV text normalisation', () => {
  it('collapses letter-spaced headings into canonical keywords', () => {
    const text = [
      'P R O F E S S I O N A L S U M M A R Y',
      'I N T E R N S H I P',
      'T E C H N I C A L S K I L L S',
      'P E R S O N A L & A C A D E M I C P R O J E C T S',
      'E D U C A T I O N',
    ].join('\n');

    expect(normalizeCvText(text).split('\n')).toEqual([
      'PROFESSIONAL SUMMARY',
      'EXPERIENCE',
      'SKILLS',
      'PROJECTS',
      'EDUCATION',
    ]);
  });

  it('leaves ordinary content and already-readable headings untouched', () => {
    const text = [
      'ABDI GAROMA ABOMA',
      'Ethiopia | +251 934 040 899 | abdigaboma@gmail.com',
      'EDUCATION',
      'B.Sc. in Software Engineering — Bule Hora University',
      'Languages: TypeScript, JavaScript, Python, Java, PHP, SQL',
    ].join('\n');

    expect(normalizeCvText(text)).toBe(text);
  });

  it('restores word boundaries in a letter-spaced professional title', () => {
    expect(normalizeCvText('F u l l - S t a c k S o f t w a r e E n g i n e e r')).toBe(
      'Full-Stack Software Engineer',
    );
  });

  it('handles CRLF line endings', () => {
    expect(normalizeCvText('A B O U T M E\r\nPlain line')).toBe('PROFESSIONAL SUMMARY\nPlain line');
  });

  it('makes a letter-spaced CV parse into real sections', () => {
    const extracted = [
      'ABDI GAROMA ABOMA',
      'F u l l - S t a c k S o f t w a r e E n g i n e e r',
      'Ethiopia | +251 934 040 899 | abdigaboma@gmail.com',
      'P R O F E S S I O N A L S U M M A R Y',
      'Full-stack developer focused on TypeScript and NestJS.',
      'T E C H N I C A L S K I L L S',
      'Languages: TypeScript, JavaScript, Python, Java, PHP, SQL',
      'Backend: Node.js, NestJS, Express',
      'E D U C A T I O N',
      'B.Sc. in Software Engineering (Regular) — Bule Hora University, Ethiopia Graduated June 26, 2026',
    ].join('\n');

    const draft = parseCv(normalizeCvText(extracted));

    expect(draft.title).toBe('Full-Stack Software Engineer');
    expect(draft.targetRoles).toContain('Full-Stack Software Engineer');
    expect(draft.summary).toContain('Full-stack developer');
    expect(draft.skills).toEqual(
      expect.arrayContaining(['TypeScript', 'JavaScript', 'Python', 'Node.js', 'NestJS']),
    );
    expect(draft.education[0]).toMatchObject({
      institution: 'Bule Hora University, Ethiopia',
      degree: 'B.Sc. in Software Engineering (Regular)',
    });
    expect(draft.warnings).not.toContain(
      'Almost nothing could be read — this PDF may be a scan. Add your details manually.',
    );
  });
});
