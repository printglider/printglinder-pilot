# Edge protocol v1 (API ↔ Edge Connector)

Source of truth: `src/messages.ts` (Zod). The JSON Schema files in `json-schema/` are generated from it with
`pnpm --filter @selfprint/edge-protocol gen:json-schema`, for the Go connector.

## 1. Connection

1. **Pairing (once):** an admin creates an agent in the panel and gets an 8-character code, valid for 15 minutes.
   The connector sends `POST /agent/v1/pair` with the code and receives `agentId`, `agentKey` and `wsUrl`.
   The key is stored on the device (file with 0600 permissions); the cloud stores only its hash.
2. **Socket:** the connector opens `wss://<api>/agent/v1` with `Authorization: Bearer <agentKey>`.
   The connection is always outbound from the shop: no open ports, works behind NAT and firewalls.
   A missing, wrong or revoked key is refused during the HTTP upgrade with `401`: the socket never opens. Do not retry a 401 in a loop; the connector needs to be paired again.
3. The connector sends `hello`; the cloud answers `welcome`, then `config.sync`. Any other first message closes the socket.
   The cloud sends `config.sync` again whenever the shop changes one of this connector's printers in the admin (D-117).
   Each one carries the **full** printer list and a higher `configVersion`: apply it whole, and ignore a `config.sync`
   whose `configVersion` is lower than the one already applied.
   The list only has the printers **linked to a device**, that is, with an `ippUri`. A printer the shop created in the
   admin but has not linked yet is not in it: for the connector it does not exist (D-131). A printer may carry
   `deviceUuid`: see §5, rule 9.
4. Reconnection uses exponential backoff with jitter: 1 s, 2 s, 4 s… up to a 60 s cap.
5. Close codes sent by the cloud:

| Code | Meaning | What the connector does |
|---|---|---|
| 4401 | The key was revoked, or the shop issued a new pairing code for this connector (admin, D-118) | **Do not reconnect.** Delete the stored key and ask for a new pairing code |
| 4400 | First message was not `hello` | Fix the connector; reconnect sends `hello` first |
| 4403 | `hello.agentId` does not match the key | Stop; stored credentials are inconsistent |
| 4409 | Another connection with the same key replaced this one | Do not reconnect in a tight loop: two installs share a key |
| 4503 | Server shutting down (deploy) | Reconnect with backoff |
| 1003 | Binary frame received | Send JSON text frames only |

   Frames are limited to 64 KiB.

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
   - jobs the agent knows about wait for their final event;
   - a job the agent had **accepted** but no longer lists is never resent (it may have printed): the cloud marks it `UNKNOWN` and a person decides. So the SQLite store must survive restarts.
8. Local files are deleted when the job reaches a final state, and never kept longer than 24 h.
9. **Device check** (D-130). When the printer's `PrinterConfig` has `deviceUuid`, before `SUBMITTED` the connector asks
   `ippUri` for `printer-uuid` (Get-Printer-Attributes) and compares it with `deviceUuid`, ignoring case and the
   `urn:uuid:` prefix. If it differs, or the printer reports none, the job is `job.rejected(DEVICE_MISMATCH)`: the address
   now belongs to another printer (for example, DHCP gave the IP to another device), and printing there would hand a
   customer's document to the wrong machine. Without `deviceUuid` there is no check. The connector may cache the answer
   for a few minutes per printer.

## 6. Agent event → order state

The rule is implemented in `@selfprint/domain` → `decideJobEvent`. Duplicated or out-of-order events are ignored; contradictory ones (printed after cancel) return `CONFLICT` so a human is alerted. A fast printer may report `job.completed` with no `job.progress` before it: `QUEUED → COMPLETED` is allowed.

| Agent event | Order goes to | Money |
|---|---|---|
| `job.accepted` | stays `QUEUED` | — |
| `job.progress` | `PRINTING` | — |
| `job.completed`, impressions = expected or null | `COMPLETED` | capture |
| `job.completed`, impressions < expected | `PARTIAL` | manual review |
| `job.rejected` (any reason, `DEVICE_MISMATCH` included) | `NEEDS_ATTENTION` | manual review (*) |
| `job.failed` (any outcome) | `NEEDS_ATTENTION` | manual review |

(*) A rejection guarantees nothing was printed, so it could be cancelled and voided automatically. That is pending a business decision (see `docs/decisiones/domain.md`).

## 7. Local development

With the backend running (`docker compose up -d --build --wait`, see the repo README/AGENTS.md):

1. `docker compose logs setup` prints a pairing code for the demo shop's connector (valid 15 min). For a new one: `docker compose run --rm -e REPAIR_AGENT=1 setup`, or from the admin API: `POST /admin/tenants/<shop>/agents/<agent>/pairing-code` with `Authorization: Bearer fake-admin:dev_owner`.
2. `POST http://localhost:3000/agent/v1/pair` with that code returns the key and `wsUrl` = `ws://localhost:3000/agent/v1` (plain `ws://` only in local; production is `wss://`).
3. To get a job: `node apps/api/scripts/dev-order.ts` (D-148). It does what the checkout will: creates an order from the printer's QR, uploads a file, chooses options and pays with the fake provider (`fake-ok`). The order goes `QUEUED` and the connector receives `job.dispatch`; the script then prints every state change. The download URL points to `http://localhost:9000` (local S3), so the connector must run on the same machine as Docker. Step by step, in Spanish: `docs/entorno-local.md`.
4. `GET /orders/:id` shows how the order reacts to each event the connector sends.

## 8. Printer discovery (D-129)

The shop creates printers in the admin first ("Printer 1", "Printer 2"…), without an address. Then, from the admin,
it asks its connector which printers it can see on the LAN and links each one to a printer of the admin.
The connector only searches and reports; linking is done in the cloud, and arrives as a normal `config.sync`.

```mermaid
sequenceDiagram
  participant Ad as Admin (browser)
  participant C as Cloud (API)
  participant A as Edge Connector
  participant P as Printers (LAN)
  Ad->>C: POST …/agents/:agentId/discovery { probe }
  C-->>Ad: 202 { discoveryId, status: PENDING }
  C->>A: printers.discover(discoveryId, probe)
  A-->>C: ack
  A->>P: DNS-SD browse _ipp._tcp, _ipps._tcp
  A->>P: Get-Printer-Attributes (each one found + each probe)
  A-->>C: printers.discovered(discoveryId, printers, unreachable)
  C-->>A: ack
  Ad->>C: GET …/agents/:agentId/discovery (every 2 s while PENDING)
  C-->>Ad: { status: DONE, printers }
  Ad->>C: PATCH …/printers/:id { agentId, ippUri, deviceUuid }
  C->>A: config.sync (now with that printer)
```

What the connector does on `printers.discover`:

1. **Browse DNS-SD** for `_ipp._tcp` and `_ipps._tcp` on every LAN interface for a few seconds, and resolve each
   instance (SRV for host and port, TXT `rp` for the resource path, TXT `UUID` when present).
2. **Probe each `probe` entry**, for networks where mDNS is blocked. Each one is an IP address, a host name (optionally
   with `:port`) or an `ipp://`/`ipps://` URI, typed by the shop and **untrusted**:
   - a URI is used as it is; an address or host name is tried as `ipp://<host>:631/ipp/print`, then `ipp://<host>:631/ipp`;
   - only IPP requests, no redirects, about 3 s per address;
   - only **private addresses** (RFC 1918, 169.254.0.0/16, fc00::/7, fe80::/10, and `.local` names): resolve first,
     and treat anything else as unreachable. The connector must not become a scanner of the internet;
   - an entry that does not answer as an IPP printer goes to `unreachable`, exactly as it was received.
3. **Ask each printer** for `printer-uuid`, `printer-name`, `printer-info`, `printer-make-and-model`, `printer-state`,
   `document-format-supported`, `color-supported` and `sides-supported`, and fill `DiscoveredPrinter`:

   | Field | From |
   |---|---|
   | `uri` | The address the connector would print to |
   | `deviceUuid` | `printer-uuid` without `urn:uuid:` (or TXT `UUID`); null if none |
   | `name` | `printer-info`, else `printer-name`, else the DNS-SD instance name |
   | `makeAndModel` | `printer-make-and-model`, or null |
   | `host` | The host of `uri` |
   | `state` | `printer-state`: 3 `IDLE`, 4 `PROCESSING`, 5 `STOPPED`; `UNKNOWN` if it did not answer |
   | `acceptsPdf` | `document-format-supported` contains `application/pdf`; null if unknown |
   | `color` | `color-supported`; null if unknown |
   | `duplex` | `sides-supported` has a `two-sided-*` value; null if unknown |

   One entry per device: the same `deviceUuid` seen as `ipp` and `ipps`, or on two interfaces, is reported once.
4. **Clean the text**: every string comes from the LAN. Strip control characters and cut to the limits of the schema
   (`name` and `makeAndModel` 127 characters, `uri` 255, `host` 253). A message that breaks the schema is dropped by the
   cloud without an ack.
5. **Answer within 30 s** (`PRINTER_DISCOVERY.answerWithinSec`) with `printers.discovered`, even with partial results.
   At most 32 printers (`maxPrinters`); with more, the probed ones go first. The cloud marks the search `EXPIRED` 60 s
   after the shop asked, and ignores an answer that arrives later.

Both messages are reliable (§3). If the same `discoveryId` arrives again (a resend, or after a reconnect), it is the same
search: do not start a second one; if it already finished, send the same result again. The cloud keeps the first answer
for each `discoveryId`, and only the last search of each connector.

Linking (in the cloud, not the connector): the admin sends the chosen `uri` and `deviceUuid` with
`PATCH …/printers/:id`, and the connector receives the printer in its next `config.sync`, with `deviceUuid`. From then
on rule 9 of §5 applies.

## 9. Known limits

- `impressionsCompleted` depends on the printer's firmware. Some models do not report it, or report it only once the job finishes. Null means "unknown", never 0.
- When a printer has Job Accounting (Kyocera) or Account Track (Konica Minolta) enabled, it may hold jobs that have no account code. That would surface as a `job.failed` with an IPP `errorCode`. It has to be checked with the pilot store.
