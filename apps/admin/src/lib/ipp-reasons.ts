import { listInWords } from './format';
import type { Glyph } from './glyph';
import { TONE_URGENCY, type Tone } from './tone';

/**
 * A reason in the shop's words, with the glyph of the part of the printer it is about and how urgent it is (D-157):
 * the printer can't print until someone acts (bad), it soon won't (warn), or there is nothing to fix (idle).
 */
interface IppReason {
  readonly text: string;
  readonly glyph: Glyph;
  readonly tone: Tone;
}

/**
 * IPP reasons (printer-state-reasons and job-state-reasons, RFC 8011) in the shop's words. A printer may add a
 * severity suffix (-report, -warning, -error): the words, the glyph and the tone are the same.
 */
const IPP_REASON: Readonly<Record<string, IppReason>> = {
  'media-empty': { text: 'out of paper', glyph: 'paper', tone: 'bad' },
  'media-needed': { text: 'out of paper', glyph: 'paper', tone: 'bad' },
  'media-low': { text: 'paper is low', glyph: 'paper', tone: 'warn' },
  'media-jam': { text: 'paper jam', glyph: 'paper', tone: 'bad' },
  'toner-empty': { text: 'out of toner', glyph: 'toner', tone: 'bad' },
  'toner-low': { text: 'toner is low', glyph: 'toner', tone: 'warn' },
  'marker-supply-empty': { text: 'out of ink or toner', glyph: 'toner', tone: 'bad' },
  'marker-supply-low': { text: 'ink or toner is low', glyph: 'toner', tone: 'warn' },
  'door-open': { text: 'a door is open', glyph: 'door', tone: 'bad' },
  'cover-open': { text: 'a cover is open', glyph: 'door', tone: 'bad' },
  'input-tray-missing': { text: 'a paper tray is missing', glyph: 'tray', tone: 'bad' },
  'output-area-full': { text: 'the output tray is full', glyph: 'tray', tone: 'bad' },
  'output-area-almost-full': { text: 'the output tray is almost full', glyph: 'tray', tone: 'warn' },
  paused: { text: 'paused', glyph: 'paused', tone: 'idle' },
  offline: { text: 'offline', glyph: 'offline', tone: 'warn' },
  'job-canceled-at-device': { text: 'someone canceled it at the printer', glyph: 'stopped', tone: 'idle' },
  'aborted-by-system': { text: 'the printer stopped it', glyph: 'stopped', tone: 'bad' },
};

const SEVERITY_SUFFIX = /-(report|warning|error)$/;

function ippReason(reason: string): IppReason | null {
  const bare = reason.replace(SEVERITY_SUFFIX, '');
  return Object.hasOwn(IPP_REASON, bare) ? (IPP_REASON[bare] ?? null) : null;
}

/** A common reason in the shop's words, or null when the panel doesn't know it. */
export function ippReasonText(reason: string): string | null {
  return ippReason(reason)?.text ?? null;
}

/**
 * What a code looks like (D-156): letters, digits, ".", "_" and "-", starting with a letter, as IPP keywords
 * (RFC 8011 §5.1.4) and the connector's own codes are, and short. The printer and the connector can send any text,
 * and the API stores it as it comes: the panel repeats only what looks like a code.
 */
const CODE = /^[A-Za-z][\w.-]{0,63}$/;

/** The code as it came, if it looks like one; null if the panel shouldn't repeat it. */
export function printableCode(code: string): string | null {
  return CODE.test(code) ? code : null;
}

/** How many codes the panel doesn't know a sentence or a line names. The rest are only counted. */
const MAX_UNKNOWN_CODES = 3;

/**
 * The printer's reasons sorted out: the ones the panel knows, each said once and the most urgent first (D-157); the
 * codes it doesn't know, as they came; and whether text came that doesn't look like a code (D-156).
 */
function sortReasons(reasons: readonly string[]): { known: IppReason[]; codes: string[]; unreadable: boolean } {
  const known = new Map<string, IppReason>();
  const codes = new Set<string>();
  let unreadable = false;
  for (const reason of reasons) {
    const entry = ippReason(reason);
    if (entry !== null) {
      if (!known.has(entry.text)) known.set(entry.text, entry);
    } else if (printableCode(reason) !== null) codes.add(reason);
    else unreadable = true;
  }
  // Array sort is stable: reasons as urgent as each other keep the printer's order.
  return { known: [...known.values()].sort((a, b) => TONE_URGENCY[a.tone] - TONE_URGENCY[b.tone]), codes: [...codes], unreadable };
}

function unknownCodesSentence(codes: readonly string[], afterWords: boolean): string {
  const named = codes.slice(0, MAX_UNKNOWN_CODES);
  const more = codes.length - named.length;
  const list = more > 0 ? `${named.join(', ')} and ${more} more` : listInWords(named);
  const who = afterWords ? 'It also sends' : 'The printer sends';
  return `${who} ${codes.length === 1 ? 'a code' : 'codes'} PrintGlider doesn't recognize: ${list}.`;
}

/**
 * What the printer says, in one or two sentences: "The printer says: out of paper and toner is low." A reason the
 * panel doesn't know goes after it, named as a code the shop can look up in the printer's manual (D-146), never in
 * the panel's own words (D-156). Text that doesn't look like a code is not repeated.
 */
export function printerSays(reasons: readonly string[]): string {
  const { known, codes, unreadable } = sortReasons(reasons);
  const sentences: string[] = [];
  if (known.length > 0) sentences.push(`The printer says: ${listInWords(known.map((reason) => reason.text))}.`);
  if (codes.length > 0) sentences.push(unknownCodesSentence(codes, known.length > 0));
  if (sentences.length === 0 && unreadable) sentences.push("The printer sends something PrintGlider can't read.");
  return sentences.join(' ');
}

/**
 * One thing reported about a printer, as a line of its own (D-157): the glyph of what it is about in its tone, then
 * the words. Codes the panel doesn't know come after the words and are shown as codes (D-156).
 */
export interface PrinterReport {
  readonly glyph: Glyph;
  readonly tone: Tone;
  readonly text: string;
  /** At most three codes the panel doesn't know, as they came. */
  readonly codes: readonly string[];
  /** How many more of those codes came. */
  readonly moreCodes: number;
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * What the printer says, one line per thing, where the panel has room for a list (D-157): the same reasons as
 * printerSays, in the same order, with the same codes. Text that isn't a code is only mentioned when nothing else came.
 */
export function printerReasonReports(reasons: readonly string[]): PrinterReport[] {
  const { known, codes, unreadable } = sortReasons(reasons);
  const reports: PrinterReport[] = known.map((reason) => ({ glyph: reason.glyph, tone: reason.tone, text: capitalized(reason.text), codes: [], moreCodes: 0 }));
  if (codes.length > 0) {
    reports.push({
      glyph: 'unknown-code',
      tone: 'idle',
      text: codes.length === 1 ? "A code PrintGlider doesn't recognize" : "Codes PrintGlider doesn't recognize",
      codes: codes.slice(0, MAX_UNKNOWN_CODES),
      moreCodes: Math.max(codes.length - MAX_UNKNOWN_CODES, 0),
    });
  }
  if (reports.length === 0 && unreadable) reports.push({ glyph: 'unreadable', tone: 'idle', text: "Something PrintGlider can't read", codes: [], moreCodes: 0 });
  return reports;
}
