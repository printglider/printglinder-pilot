/**
 * Local development only (D-148): makes a paid order the way the checkout will, so a connector gets a
 * job.dispatch while there is no checkout yet. Needs the Docker backend (`docker compose up -d --build --wait`).
 *
 *   node apps/api/scripts/dev-order.ts                          a generated one-page PDF, on the only linked printer
 *   node apps/api/scripts/dev-order.ts ./file.pdf               your own PDF, JPEG or PNG
 *   node apps/api/scripts/dev-order.ts --printer "Front desk"   when the shop has more than one linked printer
 *   node apps/api/scripts/dev-order.ts --copies 2 --color --duplex --paper LEGAL
 *   node apps/api/scripts/dev-order.ts --card fake-declined     also fake-insufficient-funds, fake-unavailable (D-099)
 *
 * The admin API, as the seeded owner (`fake-admin:dev_owner`, D-111), is used only to find the printer and its QR
 * token. The rest is the public checkout API (AGENTS.md §6). Then it follows the order until it is final, printing
 * each change, for up to --wait seconds (default 300). API defaults to http://localhost:3000; set API to change it.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { parseArgs } from 'node:util';
import type {
  AdminMeResponse,
  CreateOrderResponse,
  DocumentUploadResponse,
  OrderResponse,
  PrinterQrResponse,
  PrinterResponse,
} from '@selfprint/api-contract';

const API = (process.env['API'] ?? 'http://localhost:3000').replace(/\/$/, '');
const ADMIN = 'fake-admin:dev_owner';
const CONTENT_TYPES: Record<string, string> = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };
/** The order stops changing on its own here: COMPLETED waits for the capture, the others for a person. */
const FINAL = ['COMPLETED', 'PARTIAL', 'NEEDS_ATTENTION', 'CANCELLED', 'EXPIRED', 'REJECTED'];

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    printer: { type: 'string' },
    copies: { type: 'string', default: '1' },
    color: { type: 'boolean', default: false },
    duplex: { type: 'boolean', default: false },
    paper: { type: 'string', default: 'LETTER' },
    card: { type: 'string', default: 'fake-ok' },
    wait: { type: 'string', default: '300' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

const log = (msg: string) => console.log(`${new Date().toISOString().slice(11, 19)}  ${msg}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// No parameter properties: Node runs this file by stripping the types (D-046).
class ApiCallError extends Error {
  readonly code: string;
  constructor(status: number, code: string, what: string) {
    super(`${what} -> HTTP ${status} ${code}`);
    this.code = code;
  }
}

async function api<T>(method: string, path: string, init: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...init.headers };
  if (init.token) headers['authorization'] = `Bearer ${init.token}`;
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, init.body === undefined ? { method, headers } : { method, headers, body: JSON.stringify(init.body) });
  } catch {
    throw new Error(`No answer from ${API}. Is the backend running? docker compose up -d --build --wait`);
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // not JSON: only the status matters then
  }
  if (!res.ok) throw new ApiCallError(res.status, (json as { code?: string } | null)?.code ?? 'NO_CODE', `${method} ${path}`);
  return json as T;
}

/** A valid one-page PDF built by hand, with a correct xref table. */
function tinyPdf(text: string): Buffer {
  const stream = `BT /F1 24 Tf 72 700 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

async function main(): Promise<void> {
  if (opt.help) {
    console.log(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]);
    return;
  }

  // 0. Your file, checked before anything is created. Without one, a PDF is generated once the order has its code.
  const path = positionals[0];
  const own = path ? readFileSync(path) : null;
  const filename = path ? basename(path) : 'self-print-test.pdf';
  const contentType = CONTENT_TYPES[extname(filename).toLowerCase()];
  if (!contentType) throw new Error(`Only PDF, JPEG or PNG: ${filename}`);

  // 1. The printer and its QR token, through the admin API.
  const me = await api<AdminMeResponse>('GET', '/admin/me', { token: ADMIN });
  const shop = me.tenants[0];
  if (!shop) throw new Error('dev_owner has no shop. Run the seed again: docker compose up -d --build --wait');
  const printers = await api<PrinterResponse[]>('GET', `/admin/tenants/${shop.id}/printers`, { token: ADMIN });
  const wanted = opt.printer?.toLowerCase();
  const candidates = wanted ? printers.filter((p) => p.name.toLowerCase() === wanted) : printers.filter((p) => p.linked && p.enabled);
  const list = printers.map((p) => `"${p.name}" (${p.linked ? 'linked' : 'not linked'}${p.enabled ? '' : ', disabled'})`).join(', ');
  if (candidates.length !== 1) {
    throw new Error(
      wanted
        ? `No printer named "${opt.printer}". Printers: ${list}`
        : `Expected one linked printer, found ${candidates.length}. Pick one with --printer "<name>". Printers: ${list}`,
    );
  }
  const printer = candidates[0]!;
  log(`printer "${printer.name}" · ${printer.status} · ${printer.ippUri ?? 'no address'}`);
  const qr = await api<PrinterQrResponse>('GET', `/admin/tenants/${shop.id}/printers/${printer.id}/qr`, { token: ADMIN });

  // 2. The order, as the customer would make it after scanning the QR.
  const order = await api<CreateOrderResponse>('POST', `/q/${qr.token}/orders`);
  const auth = { token: order.accessToken };
  log(`order ${order.shortCode} · ${order.orderId}`);

  // 3. The file, straight to S3 (D-081).
  const file = own ?? tinyPdf(`Self Print ${order.shortCode}`);
  const upload = await api<DocumentUploadResponse>('POST', `/orders/${order.orderId}/document`, {
    ...auth,
    body: { filename, contentType, sizeBytes: file.length },
  });
  if (file.length > upload.maxBytes) throw new Error(`${filename} is larger than ${upload.maxBytes} bytes`);
  const form = new FormData();
  for (const [key, value] of Object.entries(upload.fields)) form.append(key, value);
  form.append('file', new Blob([new Uint8Array(file)], { type: contentType }), filename);
  const s3 = await fetch(upload.url, { method: 'POST', body: form });
  if (!s3.ok) throw new Error(`S3 refused the upload: HTTP ${s3.status} ${await s3.text()}`);
  await api('POST', `/orders/${order.orderId}/document/complete`, auth);

  // 4. Wait for the doc-worker.
  let view = await api<OrderResponse>('GET', `/orders/${order.orderId}`, auth);
  for (let i = 0; view.status === 'PROCESSING' && i < 60; i++) {
    await sleep(1000);
    view = await api<OrderResponse>('GET', `/orders/${order.orderId}`, auth);
  }
  if (view.status !== 'READY') throw new Error(`file not accepted: ${view.status} ${view.document?.rejectReason ?? ''}`);
  log(`file ${filename} · ${view.document?.pageCount} page(s)`);

  // 5. Options, price and payment with the fake provider. Paying sends the job to the connector (D-093).
  const quoted = await api<OrderResponse>('PUT', `/orders/${order.orderId}/options`, {
    ...auth,
    body: { paperSize: opt.paper, colorMode: opt.color ? 'COLOR' : 'BW', duplex: opt.duplex, copies: Number(opt.copies) },
  });
  log(`price ${((quoted.quote?.totalCents ?? 0) / 100).toFixed(2)} USD`);
  try {
    await api('POST', `/orders/${order.orderId}/payment`, { ...auth, headers: { 'idempotency-key': randomUUID() }, body: { sourceToken: opt.card } });
  } catch (e) {
    if (e instanceof ApiCallError) return log(`payment with ${opt.card} refused: ${e.code} (nothing goes to the printer)`);
    throw e;
  }
  log(`paid with ${opt.card}: the connector should get job.dispatch now`);

  // 6. Follow it until it stops changing on its own.
  const deadline = Date.now() + Number(opt.wait) * 1000;
  let last = '';
  while (Date.now() < deadline) {
    view = await api<OrderResponse>('GET', `/orders/${order.orderId}`, auth);
    const now = `${view.status} · payment ${view.payment?.status ?? '-'}`;
    if (now !== last) log(now);
    last = now;
    const settled = view.status !== 'COMPLETED' || view.payment?.status === 'CAPTURED';
    if (FINAL.includes(view.status) && settled) break;
    await sleep(1000);
  }
  if (!FINAL.includes(view.status)) log(`still ${view.status} after ${opt.wait} s: is the connector connected?`);
  console.log(`\nIn the admin: http://localhost:3002/shops/${shop.id}/orders/${order.orderId}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
