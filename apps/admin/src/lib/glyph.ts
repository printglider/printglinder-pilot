/**
 * The glyph of a state, by what it means (D-157): what is wrong, or which part of the printer, in one picture. The
 * rules choose a glyph as they choose a tone (lib/tone.ts); components/app/status-icon.tsx draws it, and it is the
 * only place that picks an icon for a state. One meaning, one glyph: offline is always the same picture, on a printer,
 * a connector or in what the printer reports.
 */
export type Glyph =
  // A printer's state (features/printers/printer-rules.ts)
  | 'ready'
  | 'needs-prices'
  | 'not-linked'
  | 'problem'
  | 'off'
  // A connector's state (features/connectors/connector-rules.ts), and a location without one
  | 'online'
  | 'expired'
  | 'revoked'
  | 'none'
  // Shared by printers, connectors and what is reported about them
  | 'offline'
  | 'waiting'
  // The part of the printer a report is about (lib/ipp-reasons.ts)
  | 'paper'
  | 'toner'
  | 'door'
  | 'tray'
  | 'paused'
  | 'stopped'
  | 'unknown-code'
  | 'unreadable';
