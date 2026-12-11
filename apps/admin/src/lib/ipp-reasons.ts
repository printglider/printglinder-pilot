import { listInWords } from './format';

/**
 * IPP reasons (printer-state-reasons and job-state-reasons, RFC 8011) in the shop's words. A printer may add a
 * severity suffix (-report, -warning, -error): the words are the same.
 */
const IPP_REASON_TEXT: Readonly<Record<string, string>> = {
  'media-empty': 'out of paper',
  'media-needed': 'out of paper',
  'media-low': 'paper is low',
  'media-jam': 'paper jam',
  'toner-empty': 'out of toner',
  'toner-low': 'toner is low',
  'marker-supply-empty': 'out of ink or toner',
  'marker-supply-low': 'ink or toner is low',
  'door-open': 'a door is open',
  'cover-open': 'a cover is open',
  'input-tray-missing': 'a paper tray is missing',
  'output-area-full': 'the output tray is full',
  'output-area-almost-full': 'the output tray is almost full',
  paused: 'paused',
  offline: 'offline',
  'job-canceled-at-device': 'someone canceled it at the printer',
  'aborted-by-system': 'the printer stopped it',
};

const SEVERITY_SUFFIX = /-(report|warning|error)$/;

/** A common reason in the shop's words, or null when the panel doesn't know it. */
export function ippReasonText(reason: string): string | null {
  const bare = reason.replace(SEVERITY_SUFFIX, '');
  return Object.hasOwn(IPP_REASON_TEXT, bare) ? (IPP_REASON_TEXT[bare] ?? null) : null;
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

/** How many codes the panel doesn't know one sentence names. The rest are only counted. */
const MAX_UNKNOWN_CODES = 3;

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
  const words = new Set<string>();
  const codes = new Set<string>();
  let unreadable = false;
  for (const reason of reasons) {
    const text = ippReasonText(reason);
    if (text !== null) words.add(text);
    else if (printableCode(reason) !== null) codes.add(reason);
    else unreadable = true;
  }
  const sentences: string[] = [];
  if (words.size > 0) sentences.push(`The printer says: ${listInWords([...words])}.`);
  if (codes.size > 0) sentences.push(unknownCodesSentence([...codes], words.size > 0));
  if (sentences.length === 0 && unreadable) sentences.push("The printer sends something PrintGlider can't read.");
  return sentences.join(' ');
}
