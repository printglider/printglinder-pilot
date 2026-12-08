import { z } from 'zod';

/**
 * API <-> Edge Connector protocol, version 1.
 * Transport: one WebSocket per agent, opened by the agent (outbound only) to wss://<api>/agent/v1.
 * Every frame is a JSON envelope. Human-readable spec with flows: ../PROTOCOL.md
 */
export const PROTOCOL_VERSION = 1;

// ---------- shared pieces ----------

export const PaperSize = z.enum(['LETTER', 'LEGAL', 'TABLOID']);
export const ColorMode = z.enum(['BW', 'COLOR']);

export const PrintOptions = z.object({
  paperSize: PaperSize,
  colorMode: ColorMode,
  duplex: z.boolean(),
  copies: z.int().min(1),
});

export const PrinterStatus = z.enum(['ONLINE', 'OFFLINE', 'ERROR']);

export const PrinterState = z.object({
  printerId: z.uuid(),
  status: PrinterStatus,
  /** Raw IPP printer-state-reasons, e.g. "media-empty", "toner-low". Empty when none. */
  reasons: z.array(z.string()),
  /** Jobs the printer itself reports as pending (not ours only). Null if unknown. */
  queuedJobs: z.int().min(0).nullable(),
});

/** Job lifecycle as the agent sees it, persisted in its local SQLite. */
export const AgentJobState = z.enum([
  'RECEIVED', // stored locally, nothing done yet
  'DOWNLOADING', // fetching the PDF from S3
  'SUBMITTED', // sent to the printer over IPP
  'PRINTING', // printer reports it is processing
  'DONE',
  'FAILED',
  'UNKNOWN', // lost track of the job after submission (e.g. printer rebooted)
]);

/**
 * IPP `printer-uuid` without its `urn:uuid:` prefix, e.g. 4509a320-00a0-008f-00b6-002507510eca. Any hex case on the
 * wire; the cloud stores it in lowercase. Firmware does not always follow RFC 4122 versions, so only the shape counts.
 */
export const DeviceUuid = z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/);

/** ipp:// or ipps:// address inside the shop's LAN, e.g. ipp://192.168.1.50:631/ipp/print */
const IppUri = z.string().max(255).regex(/^ipps?:\/\/\S+$/);

/** Only printers linked to a device (with an address) are sent: an unlinked printer does not exist for the agent (D-131). */
export const PrinterConfig = z.object({
  printerId: z.uuid(),
  name: z.string().min(1),
  vendor: z.enum(['KYOCERA', 'KONICA_MINOLTA', 'OTHER']),
  ippUri: IppUri,
  /**
   * The device this printer was linked to (D-130). When present, before every job the agent reads `printer-uuid`
   * from `ippUri` and rejects the job with DEVICE_MISMATCH if it differs: the address now belongs to another printer
   * (DHCP gave it away). Absent: the address was typed by hand or the printer has no uuid; no check.
   */
  deviceUuid: DeviceUuid.optional(),
  enabled: z.boolean(),
});

// ---------- printer discovery (D-129) ----------

/** Limits of a discovery, so the answer fits in one 64 KiB frame. PROTOCOL.md §9. */
export const PRINTER_DISCOVERY = {
  /** Addresses the shop typed by hand, for networks where mDNS is blocked. */
  maxProbes: 10,
  /** Printers in one answer. With more on the LAN, the probed ones go first. */
  maxPrinters: 32,
  /** The agent answers within this time, even with partial results. The cloud gives up at 60 s. */
  answerWithinSec: 30,
} as const;

/** IPP printer-state (RFC 8011 §5.4.11): 3 idle, 4 processing, 5 stopped. UNKNOWN when it did not answer. */
export const DiscoveredPrinterState = z.enum(['IDLE', 'PROCESSING', 'STOPPED', 'UNKNOWN']);

/**
 * One printer the agent found. Everything here comes from the LAN (mDNS TXT records, IPP attributes) and is
 * untrusted text: the agent strips control characters and truncates to these limits before sending, and the
 * admin shows it as plain text.
 */
export const DiscoveredPrinter = z.object({
  /** The address to put in the printer's config: `ippUri` when the shop links it. */
  uri: IppUri,
  /** IPP printer-uuid, null when the printer does not report one. */
  deviceUuid: DeviceUuid.nullable(),
  /** printer-info, printer-name or the mDNS instance name, in that order. */
  name: z.string().min(1).max(127),
  /** printer-make-and-model, e.g. "Kyocera ECOSYS M3655idn". */
  makeAndModel: z.string().max(127).nullable(),
  /** Host name or IP address from the URI. */
  host: z.string().min(1).max(253),
  state: DiscoveredPrinterState,
  /** document-format-supported lists application/pdf. Null: unknown. */
  acceptsPdf: z.boolean().nullable(),
  /** color-supported. Null: unknown. */
  color: z.boolean().nullable(),
  /** sides-supported lists a two-sided value. Null: unknown. */
  duplex: z.boolean().nullable(),
});
export type DiscoveredPrinter = z.output<typeof DiscoveredPrinter>;

// ---------- envelope ----------

function envelope<T extends string, P extends z.ZodType>(type: T, payload: P) {
  return z.object({
    v: z.literal(PROTOCOL_VERSION),
    /** Unique per message. Receivers use it to drop duplicates and to ack. */
    id: z.uuid(),
    type: z.literal(type),
    sentAt: z.iso.datetime(),
    payload,
  });
}

// ---------- agent -> cloud ----------

export const Hello = envelope(
  'hello',
  z.object({
    agentId: z.uuid(),
    agentVersion: z.string(),
    /** Jobs not yet reported as final, so the cloud can reconcile after a disconnect. */
    inFlightJobs: z.array(
      z.object({
        jobId: z.uuid(),
        state: AgentJobState,
        impressionsCompleted: z.int().min(0).nullable(),
      }),
    ),
  }),
);

export const Heartbeat = envelope('heartbeat', z.object({ printers: z.array(PrinterState) }));

export const PrinterStatusChanged = envelope('printer.status', PrinterState);

/** Agent stored the job and will submit it. From here the cloud must not resend it as new. */
export const JobAccepted = envelope('job.accepted', z.object({ jobId: z.uuid() }));

/** Job refused before anything reached the printer: guaranteed NOT printed. */
export const JobRejected = envelope(
  'job.rejected',
  z.object({
    jobId: z.uuid(),
    reason: z.enum([
      'PRINTER_UNKNOWN',
      'PRINTER_DISABLED',
      'PRINTER_OFFLINE',
      'UNSUPPORTED_OPTIONS',
      'DOWNLOAD_FAILED',
      'CHECKSUM_MISMATCH',
      'DOCUMENT_EXPIRED',
      'CANCELLED',
      /** The printer at ippUri reports another printer-uuid than PrinterConfig.deviceUuid (D-130). */
      'DEVICE_MISMATCH',
    ]),
    detail: z.string().optional(),
  }),
);

export const JobProgress = envelope(
  'job.progress',
  z.object({
    jobId: z.uuid(),
    state: z.enum(['SUBMITTED', 'PRINTING']),
    /** IPP job-id assigned by the printer. */
    ippJobId: z.int().nullable(),
    impressionsCompleted: z.int().min(0).nullable(),
  }),
);

export const JobCompleted = envelope(
  'job.completed',
  z.object({
    jobId: z.uuid(),
    ippJobId: z.int().nullable(),
    /** From IPP job-impressions-completed. Null when the printer does not report it. */
    impressionsCompleted: z.int().min(0).nullable(),
  }),
);

/** Job failed after it reached the printer. `outcome` says what we know about paper output. */
export const JobFailed = envelope(
  'job.failed',
  z.object({
    jobId: z.uuid(),
    outcome: z.enum(['NOT_PRINTED', 'PARTIAL', 'UNKNOWN']),
    impressionsCompleted: z.int().min(0).nullable(),
    /** IPP job-state-reasons or connector error, e.g. "job-canceled-at-device", "media-jam". */
    errorCode: z.string(),
    detail: z.string().optional(),
  }),
);

// ---------- cloud -> agent ----------

export const Welcome = envelope(
  'welcome',
  z.object({
    agentId: z.uuid(),
    heartbeatIntervalSec: z.int().min(5),
    /** Resend an unacked reliable message after this many seconds. */
    ackTimeoutSec: z.int().min(1),
  }),
);

/** Full printer list for this agent. Sent after welcome and whenever an admin changes a printer. */
export const ConfigSync = envelope(
  'config.sync',
  z.object({
    configVersion: z.int().min(1),
    printers: z.array(PrinterConfig),
  }),
);

export const JobDispatch = envelope(
  'job.dispatch',
  z.object({
    /** Idempotency key for the agent: the same jobId is never printed twice. */
    jobId: z.uuid(),
    orderId: z.uuid(),
    printerId: z.uuid(),
    /** Short label shown on the printer panel and the shop's job log, e.g. "SP-7F3K". */
    jobName: z.string().max(64),
    document: z.object({
      /** Pre-signed S3 GET URL of the sanitized PDF. */
      url: z.url(),
      urlExpiresAt: z.iso.datetime(),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      sizeBytes: z.int().min(1),
      pageCount: z.int().min(1),
    }),
    options: PrintOptions,
    expectedImpressions: z.int().min(1),
  }),
);

/** Only effective while the agent has not submitted the job. Answered with job.rejected(CANCELLED). */
export const JobCancel = envelope('job.cancel', z.object({ jobId: z.uuid() }));

/**
 * The shop asked from the admin which printers this agent can see (D-129). The agent browses DNS-SD
 * (_ipp._tcp, _ipps._tcp), asks each one and every `probe` for its attributes (Get-Printer-Attributes) and answers
 * with printers.discovered within PRINTER_DISCOVERY.answerWithinSec. The same discoveryId again means the same search.
 */
export const PrintersDiscover = envelope(
  'printers.discover',
  z.object({
    discoveryId: z.uuid(),
    /** IP addresses, host names (optionally with :port) or ipp(s):// URIs typed by the shop. Untrusted: probe with IPP only. */
    probe: z.array(z.string().min(1).max(255)).max(PRINTER_DISCOVERY.maxProbes),
  }),
);

/** Answer to printers.discover. Sent once per discoveryId; the cloud keeps the first answer and ignores late ones. */
export const PrintersDiscovered = envelope(
  'printers.discovered',
  z.object({
    discoveryId: z.uuid(),
    printers: z.array(DiscoveredPrinter).max(PRINTER_DISCOVERY.maxPrinters),
    /** The `probe` entries that did not answer as an IPP printer, as they were received. */
    unreachable: z.array(z.string().min(1).max(255)).max(PRINTER_DISCOVERY.maxProbes),
  }),
);

// ---------- both directions ----------

export const Ack = envelope('ack', z.object({ ackOf: z.uuid() }));

// ---------- unions ----------

export const AgentToCloud = z.discriminatedUnion('type', [
  Hello,
  Heartbeat,
  PrinterStatusChanged,
  JobAccepted,
  JobRejected,
  JobProgress,
  JobCompleted,
  JobFailed,
  PrintersDiscovered,
  Ack,
]);
export type AgentToCloud = z.infer<typeof AgentToCloud>;

export const CloudToAgent = z.discriminatedUnion('type', [Welcome, ConfigSync, JobDispatch, JobCancel, PrintersDiscover, Ack]);
export type CloudToAgent = z.infer<typeof CloudToAgent>;

/**
 * Messages that must be acked by the receiver and resent by the sender until acked.
 * Heartbeats are not: the next one replaces a lost one.
 */
export const RELIABLE_TYPES: ReadonlySet<string> = new Set([
  'printer.status',
  'job.accepted',
  'job.rejected',
  'job.progress',
  'job.completed',
  'job.failed',
  'config.sync',
  'job.dispatch',
  'job.cancel',
  'printers.discover',
  'printers.discovered',
]);

// ---------- pairing (HTTPS, before the socket exists) ----------

/** POST /agent/v1/pair. The code is shown once in the admin panel and expires in 15 minutes. */
export const PairRequest = z.object({
  pairingCode: z.string().regex(/^[A-Z0-9]{8}$/),
  agentVersion: z.string(),
  hostname: z.string(),
});

export const PairResponse = z.object({
  agentId: z.uuid(),
  /** Long-lived secret. Sent as `Authorization: Bearer <agentKey>` when opening the socket. Stored hashed in the cloud. */
  agentKey: z.string().min(43),
  wsUrl: z.url(),
});
