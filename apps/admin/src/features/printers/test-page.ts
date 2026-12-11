import type { AdminOrderResponse, CreateOrderResponse, DocumentUploadResponse, OrderResponse, PrinterResponse } from '@selfprint/api-contract';
import type { PaperSize } from '@selfprint/domain';
import type { ApiCall } from '@/lib/api/client';
import { API_URL } from '@/lib/config';
import { COLOR_MODE_LABEL, ORDER_STATUS_LABEL, PAPER_SIZE_LABEL } from '@/lib/labels';
import { orderProblem } from '../orders/resolution';
import { testPageFailureText, type TestPageChoice } from './printer-rules';

/**
 * Pilot only: "Print test page" runs the whole real flow (QR order, upload, doc-worker, fake payment,
 * job.dispatch to the connector, printing) with a generated one-page PDF, the same steps as
 * apps/api/scripts/dev-order.ts (D-148). Payment uses the fake provider, so no money moves.
 * Before it starts, the dialog checks what a customer order needs (the printer on, linked and online, and a
 * price) and offers only the paper sizes and colors with a price.
 */
const FINAL = ['COMPLETED', 'PARTIAL', 'NEEDS_ATTENTION', 'CANCELLED', 'EXPIRED', 'REJECTED'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call<T>(method: string, path: string, token: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const h: Record<string, string> = token ? { authorization: `Bearer ${token}`, ...headers } : { ...headers };
  if (body !== undefined) h['content-type'] = 'application/json';
  const res = await fetch(`${API_URL}${path}`, { method, headers: h, body: body === undefined ? null : JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) {
    let code = `HTTP ${res.status}`;
    try {
      code = (JSON.parse(text) as { code?: string }).code ?? code;
    } catch {
      // not JSON
    }
    throw new Error(code);
  }
  return (text ? JSON.parse(text) : null) as T;
}

/** PDF text: only printable ASCII, with ( ) \ escaped. */
const pdfText = (s: string) => s.replace(/[^\x20-\x7e]/g, '?').replace(/([()\\])/g, '\\$1');

/** Page size in points (1/72 inch) of each paper a shop can price. */
const PAGE_POINTS: Record<PaperSize, readonly [width: number, height: number]> = {
  LETTER: [612, 792],
  LEGAL: [612, 1008],
  TABLOID: [792, 1224],
};

/** Color patches of a color test page, in RGB: cyan, magenta, yellow, red, green and blue. */
const COLOR_PATCHES = ['0 1 1', '1 0 1', '1 1 0', '1 0 0', '0 1 0', '0 0 1'];

/**
 * The test document: one page of the chosen paper, built by hand, with a correct xref table. The layout is drawn for
 * Letter and stays at the top of taller sheets; a color test adds color patches under the gray scale.
 */
export function testPagePdf(lines: { printer: string; shop: string; code: string; when: string } & TestPageChoice): Uint8Array {
  const [width, height] = PAGE_POINTS[lines.paperSize];
  const top = height - 792;
  const rows: [number, number, string][] = [
    [22, 660 + top, 'PrintGlider - Test page'],
    [13, 610 + top, 'If you can read this, the whole flow works:'],
    [12, 588 + top, 'admin panel > cloud > Edge Connector > printer.'],
    [12, 540 + top, `Printer: ${lines.printer}`],
    [12, 520 + top, `Shop: ${lines.shop}`],
    [12, 500 + top, `Paper: ${PAPER_SIZE_LABEL[lines.paperSize]}, ${COLOR_MODE_LABEL[lines.colorMode].toLowerCase()}`],
    [12, 480 + top, `Test code: ${lines.code}`],
    [12, 460 + top, `Sent: ${lines.when}`],
    [10, 120, 'Pilot test. No charge: the payment is simulated.'],
  ];
  const text = rows.map(([size, y, t]) => `BT /F1 ${size} Tf 72 ${y} Td (${pdfText(t)}) Tj ET`).join('\n');
  // A frame and a gray scale, to see margins and toner at a glance, and color patches on a color test.
  const art = [
    `2 w 54 54 ${width - 108} ${height - 108} re S`,
    ...[0, 1, 2, 3, 4].map((i) => `${(i * 0.25).toFixed(2)} g ${72 + i * 90} ${380 + top} 80 60 re f`),
    ...(lines.colorMode === 'COLOR' ? COLOR_PATCHES.map((rgb, i) => `${rgb} rg ${72 + i * 75} ${290 + top} 60 60 re f`) : []),
    '0 g',
  ].join('\n');
  const stream = `${art}\n${text}`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>`,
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
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}

/** The steps the dialog shows, in order. Uploading goes with creating: to the shop, it is one step. */
export const TEST_PAGE_STEPS = ['Creating the test order', 'Checking the file', 'Sending it to the printer', 'Printing'] as const;

/** How the test ended: printed, or what stopped it, in the shop's words, with the test order's code when there is one. */
export type TestPageOutcome = { readonly printed: boolean; readonly text: string };

/**
 * Why a test page didn't print, in the words of the order page (D-155): what the printer said, and how many sides
 * came out. Without the admin view of the order, its state.
 */
export function testPageNotPrintedText(
  order: Pick<AdminOrderResponse, 'status' | 'printer' | 'jobs'> | null,
  status: OrderResponse['status'],
  shortCode: string,
): string {
  const why = order ? orderProblem(order) : `The printer didn't finish it: ${ORDER_STATUS_LABEL[status].toLowerCase()}.`;
  return `${why} Test code ${shortCode}.`;
}

/**
 * Runs the whole real flow with the generated page (D-148): the order from the printer's QR, the upload, the
 * doc-worker's check, the fake payment and the job to the connector. `onStep` gets the index of TEST_PAGE_STEPS
 * that starts. Payment uses the fake provider, so no money moves.
 */
export async function runTestPage({
  api,
  tenantId,
  printer,
  shopName,
  choice,
  onStep,
}: {
  api: ApiCall;
  tenantId: string;
  printer: Pick<PrinterResponse, 'id' | 'name' | 'location'>;
  shopName: string;
  choice: TestPageChoice;
  onStep: (step: number) => void;
}): Promise<TestPageOutcome> {
  try {
    onStep(0);
    const qr = await api('getPrinterQr', { params: { tenantId, printerId: printer.id } });
    const order = await call<CreateOrderResponse>('POST', `/q/${qr.token}/orders`, '');
    const token = order.accessToken;
    const file = testPagePdf({ printer: printer.name, shop: `${shopName} - ${printer.location.name}`, code: order.shortCode, when: new Date().toUTCString(), ...choice });
    const upload = await call<DocumentUploadResponse>('POST', `/orders/${order.orderId}/document`, token, {
      filename: 'printglider-test-page.pdf',
      contentType: 'application/pdf',
      sizeBytes: file.length,
    });
    const form = new FormData();
    for (const [k, v] of Object.entries(upload.fields)) form.append(k, v);
    form.append('file', new Blob([file as BlobPart], { type: 'application/pdf' }), 'printglider-test-page.pdf');
    const s3 = await fetch(upload.url, { method: 'POST', body: form });
    if (!s3.ok) throw new Error(`storage refused the file (HTTP ${s3.status})`);
    await call('POST', `/orders/${order.orderId}/document/complete`, token);

    onStep(1);
    let view = await call<OrderResponse>('GET', `/orders/${order.orderId}`, token);
    for (let i = 0; view.status === 'PROCESSING' && i < 60; i++) {
      await sleep(1000);
      view = await call<OrderResponse>('GET', `/orders/${order.orderId}`, token);
    }
    if (view.status !== 'READY') throw new Error(`file not accepted (${view.status})`);

    onStep(2);
    await call('PUT', `/orders/${order.orderId}/options`, token, { ...choice, duplex: false, copies: 1 });
    await call('POST', `/orders/${order.orderId}/payment`, token, { sourceToken: 'fake-ok' }, { 'idempotency-key': crypto.randomUUID() });

    onStep(3);
    for (let i = 0; i < 180; i++) {
      view = await call<OrderResponse>('GET', `/orders/${order.orderId}`, token);
      if (FINAL.includes(view.status)) break;
      await sleep(1000);
    }
    if (view.status === 'COMPLETED') return { printed: true, text: `Printed. Check the tray of ${printer.name}. Test code ${order.shortCode}.` };
    if (FINAL.includes(view.status)) {
      // The admin view of the order has the job: its state, the printer's reason and the sides that came out.
      const adminView = await api('getAdminOrder', { params: { tenantId, orderId: order.orderId } }).catch(() => null);
      return { printed: false, text: testPageNotPrintedText(adminView, view.status, order.shortCode) };
    }
    return { printed: false, text: `No answer from the connector after 3 minutes. Is the shop's PC on? Test code ${order.shortCode}.` };
  } catch (e) {
    return { printed: false, text: testPageFailureText(e instanceof Error ? e.message : String(e)) };
  }
}
