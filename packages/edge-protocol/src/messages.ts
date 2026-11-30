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

export const PrinterConfig = z.object({
  printerId: z.uuid(),
  name: z.string().min(1),
  vendor: z.enum(['KYOCERA', 'KONICA_MINOLTA', 'OTHER']),
  /** Address inside the shop's LAN, e.g. ipp://192.168.1.50:631/ipp/print */
  ippUri: z.string().regex(/^ipps?:\/\//),
  enabled: z.boolean(),
});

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
  Ack,
]);
export type AgentToCloud = z.infer<typeof AgentToCloud>;

export const CloudToAgent = z.discriminatedUnion('type', [Welcome, ConfigSync, JobDispatch, JobCancel, Ack]);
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
