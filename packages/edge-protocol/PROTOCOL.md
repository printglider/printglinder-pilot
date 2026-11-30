# Edge protocol v1 (API ↔ Edge Connector)

Source of truth: `src/messages.ts` (Zod). The JSON Schema files in `json-schema/` are generated from it with
`pnpm --filter @selfprint/edge-protocol gen:json-schema`, for the Go connector.

## 1. Connection

1. **Pairing (once):** an admin creates an agent in the panel and gets an 8-character code, valid for 15 minutes.
   The connector sends `POST /agent/v1/pair` with the code and receives `agentId`, `agentKey` and `wsUrl`.
   The key is stored on the device (file with 0600 permissions); the cloud stores only its hash.
2. **Socket:** the connector opens `wss://<api>/agent/v1` with `Authorization: Bearer <agentKey>`.
   The connection is always outbound from the shop: no open ports, works behind NAT and firewalls.
3. The connector sends `hello`; the cloud answers `welcome`, then `config.sync`.
4. Reconnection uses exponential backoff with jitter: 1 s, 2 s, 4 s… up to a 60 s cap.

## 2. Envelope

```json
{ "v": 1, "id": "<uuid>", "type": "job.dispatch", "sentAt": "2027-01-10T15:04:05Z", "payload": { } }
```

- `id` is unique per message. The receiver keeps the last N ids it has seen and drops duplicates.
- A breaking change means `v: 2` on a new path `/agent/v2`. During migration the cloud serves both versions.

## 3. Reliability

- Messages in `RELIABLE_TYPES` are answered with `ack { ackOf: id }`. The sender resends them with the **same id** every `ackTimeoutSec` until the ack arrives.
- `heartbeat` is never acked; the next one replaces a lost one. If the cloud misses 3 heartbeats in a row, it marks the agent and its printers `OFFLINE`.
- Delivery is at-least-once, so both sides must be idempotent:
  - **cloud:** dedupes by `id` and validates every change against the order state machine;
  - **agent:** dedupes by `jobId` (next section).

## 4. Print flow

```mermaid
sequenceDiagram
  participant C as Cloud (API)
  participant A as Edge Connector
  participant P as Printer (IPP)
  C->>A: job.dispatch(jobId, url, sha256, options)
  A->>A: save jobId in SQLite (RECEIVED)
  A-->>C: ack + job.accepted
  A->>A: download PDF, verify sha256
  A->>P: IPP Print-Job
  A-->>C: job.progress(SUBMITTED, ippJobId)
  P-->>A: job-state processing
  A-->>C: job.progress(PRINTING)
  P-->>A: job-state completed + impressions
  A-->>C: job.completed(impressionsCompleted)
  C-->>A: ack
```

## 5. Rules for the connector

1. **A `jobId` is printed at most once.** If a `job.dispatch` arrives for a `jobId` that already exists in SQLite, the connector does not print it again. It answers with the job's current state (`job.accepted`, `job.progress`, or the final event).
2. **No automatic retries after `SUBMITTED`.** If the connector loses track of the job (timeout, printer restart), it reports `job.failed` with `outcome: UNKNOWN`. Only a person at the shop decides whether to reprint, and a reprint arrives as a new `jobId`.
3. **Before `SUBMITTED`, every failure is `job.rejected`.** That guarantees nothing was printed and lets the cloud release the payment hold.
4. The SHA-256 of the downloaded file must match `document.sha256`, otherwise `job.rejected(CHECKSUM_MISMATCH)`.
5. If `document.urlExpiresAt` has already passed, the connector rejects with `DOCUMENT_EXPIRED`; the cloud must send a new job.
6. `job.cancel` only takes effect in `RECEIVED` or `DOWNLOADING`. Later, the connector ignores it and reports the real outcome.
7. On reconnect, `hello.inFlightJobs` lists every job not yet closed, with its local state. The cloud then reconciles:
   - jobs the agent does not know about are resent;
   - jobs the agent knows about wait for their final event.
8. Local files are deleted when the job reaches a final state, and never kept longer than 24 h.

## 6. Agent event → order state

The rule is implemented in `@selfprint/domain` → `decideJobEvent`. Duplicated or out-of-order events are ignored; contradictory ones (printed after cancel) return `CONFLICT` so a human is alerted. A fast printer may report `job.completed` with no `job.progress` before it: `QUEUED → COMPLETED` is allowed.

| Agent event | Order goes to | Money |
|---|---|---|
| `job.accepted` | stays `QUEUED` | — |
| `job.progress` | `PRINTING` | — |
| `job.completed`, impressions = expected or null | `COMPLETED` | capture |
| `job.completed`, impressions < expected | `PARTIAL` | manual review |
| `job.rejected` | `NEEDS_ATTENTION` | manual review (*) |
| `job.failed` (any outcome) | `NEEDS_ATTENTION` | manual review |

(*) A rejection guarantees nothing was printed, so it could be cancelled and voided automatically. That is pending a business decision (see `docs/decisiones/domain.md`).

## 7. Known limits

- `impressionsCompleted` depends on the printer's firmware. Some models do not report it, or report it only once the job finishes. Null means "unknown", never 0.
- When a printer has Job Accounting (Kyocera) or Account Track (Konica Minolta) enabled, it may hold jobs that have no account code. That would surface as a `job.failed` with an IPP `errorCode`. It has to be checked with the pilot store.
