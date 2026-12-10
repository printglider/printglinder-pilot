import { listInWords } from './format';

/**
 * IPP reasons (printer-state-reasons and job-state-reasons, RFC 8011) in the shop's words. A printer may add a
 * severity suffix (-report, -warning, -error): the words are the same. A reason not listed here is shown as it
 * comes, since it is still the printer's own word for what happened.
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

export function ippReasonText(reason: string): string {
  const bare = reason.replace(SEVERITY_SUFFIX, '');
  return Object.hasOwn(IPP_REASON_TEXT, bare) ? (IPP_REASON_TEXT[bare] ?? reason) : reason;
}

/** What the printer says, as one sentence: "The printer says: out of paper and toner is low." */
export function printerSays(reasons: readonly string[]): string {
  return `The printer says: ${listInWords(reasons.map(ippReasonText))}.`;
}
