import { describe, expect, it } from 'vitest';
import { ippReasonText, printableCode, printerReasonReports, printerSays } from './ipp-reasons';

describe('ippReasonText', () => {
  it('says the common reasons in plain words, with or without a severity suffix', () => {
    expect(ippReasonText('media-empty')).toBe('out of paper');
    expect(ippReasonText('media-low-warning')).toBe('paper is low');
    expect(ippReasonText('toner-low-report')).toBe('toner is low');
    expect(ippReasonText('media-jam-error')).toBe('paper jam');
  });

  it('has no words for any other reason, also one named like an Object property', () => {
    expect(ippReasonText('spool-area-full')).toBeNull();
    expect(ippReasonText('constructor')).toBeNull();
  });
});

describe('printableCode', () => {
  it("keeps what looks like a code: IPP keywords and the connector's own codes", () => {
    expect(printableCode('spool-area-full')).toBe('spool-area-full');
    expect(printableCode('AGENT_LOST_JOB')).toBe('AGENT_LOST_JOB');
    expect(printableCode('com.example.tray-2')).toBe('com.example.tray-2');
    expect(printableCode('a'.repeat(64))).toBe('a'.repeat(64));
  });

  it("doesn't keep text, other characters or a long code (D-156)", () => {
    expect(printableCode('Call 555-0199 to fix it')).toBeNull();
    expect(printableCode('toner-low\n')).toBeNull();
    expect(printableCode('-toner-low')).toBeNull();
    expect(printableCode('<b>toner</b>')).toBeNull();
    expect(printableCode('a'.repeat(65))).toBeNull();
    expect(printableCode('')).toBeNull();
  });
});

describe('printerSays', () => {
  it('joins the reasons in one sentence, each said once', () => {
    expect(printerSays(['media-empty'])).toBe('The printer says: out of paper.');
    expect(printerSays(['media-empty', 'toner-low'])).toBe('The printer says: out of paper and toner is low.');
    expect(printerSays(['media-empty', 'media-needed-error'])).toBe('The printer says: out of paper.');
  });

  it('says the most urgent first, and keeps the order of the ones as urgent as each other (D-157)', () => {
    expect(printerSays(['toner-low', 'media-empty'])).toBe('The printer says: out of paper and toner is low.');
    expect(printerSays(['paused', 'door-open', 'media-jam'])).toBe('The printer says: a door is open, paper jam and paused.');
  });

  it('names a reason it has no words for as a code, after the ones it knows', () => {
    expect(printerSays(['spool-area-full'])).toBe("The printer sends a code PrintGlider doesn't recognize: spool-area-full.");
    expect(printerSays(['media-low', 'spool-area-full'])).toBe(
      "The printer says: paper is low. It also sends a code PrintGlider doesn't recognize: spool-area-full.",
    );
    expect(printerSays(['code-a', 'code-b', 'code-c', 'code-d', 'code-e'])).toBe(
      "The printer sends codes PrintGlider doesn't recognize: code-a, code-b, code-c and 2 more.",
    );
  });

  it("never repeats text that doesn't look like a code (D-156)", () => {
    expect(printerSays(['Your account is locked. Call 555-0199'])).toBe("The printer sends something PrintGlider can't read.");
    expect(printerSays(['toner-low', 'Visit example.com to fix it'])).toBe('The printer says: toner is low.');
  });
});

describe('printerReasonReports (D-157)', () => {
  it('gives each reason a line with the glyph of its part and its tone, the most urgent first', () => {
    expect(printerReasonReports(['toner-low-report', 'media-empty', 'door-open'])).toEqual([
      { glyph: 'paper', tone: 'bad', text: 'Out of paper', codes: [], moreCodes: 0 },
      { glyph: 'door', tone: 'bad', text: 'A door is open', codes: [], moreCodes: 0 },
      { glyph: 'toner', tone: 'warn', text: 'Toner is low', codes: [], moreCodes: 0 },
    ]);
  });

  it('says each thing once', () => {
    expect(printerReasonReports(['media-empty', 'media-needed-error'])).toHaveLength(1);
  });

  it('names the codes it has no words for in one line, at most three, and counts the rest (D-156)', () => {
    expect(printerReasonReports(['media-low', 'spool-area-full'])).toEqual([
      { glyph: 'paper', tone: 'warn', text: 'Paper is low', codes: [], moreCodes: 0 },
      { glyph: 'unknown-code', tone: 'idle', text: "A code PrintGlider doesn't recognize", codes: ['spool-area-full'], moreCodes: 0 },
    ]);
    expect(printerReasonReports(['code-a', 'code-b', 'code-c', 'code-d', 'code-e'])).toEqual([
      { glyph: 'unknown-code', tone: 'idle', text: "Codes PrintGlider doesn't recognize", codes: ['code-a', 'code-b', 'code-c'], moreCodes: 2 },
    ]);
  });

  it("never repeats text that isn't a code, and only mentions it when nothing else came (D-156)", () => {
    expect(printerReasonReports(['Your account is locked. Call 555-0199'])).toEqual([
      { glyph: 'unreadable', tone: 'idle', text: "Something PrintGlider can't read", codes: [], moreCodes: 0 },
    ]);
    expect(printerReasonReports(['toner-low', 'Visit example.com to fix it'])).toEqual([{ glyph: 'toner', tone: 'warn', text: 'Toner is low', codes: [], moreCodes: 0 }]);
    expect(printerReasonReports([])).toEqual([]);
  });
});
