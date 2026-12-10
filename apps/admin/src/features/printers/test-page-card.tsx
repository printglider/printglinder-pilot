'use client';

import type { CreateOrderResponse, DocumentUploadResponse, OrderResponse, PrinterResponse } from '@selfprint/api-contract';
import { CheckCircle2Icon, LoaderCircleIcon, PrinterIcon, XCircleIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { useApi } from '@/lib/api/api-provider';
import { API_URL } from '@/lib/config';
import { useShop } from '../shops/shop-context';

/**
 * Pilot only: "Print test page" runs the whole real flow (QR order, upload, doc-worker, fake payment,
 * job.dispatch to the connector, printing) with a generated one-page PDF, the same steps as
 * apps/api/scripts/dev-order.ts (D-148). Payment uses the fake provider, so no money moves.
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

/** The test document: a one-page Letter PDF built by hand, with a correct xref table. */
export function testPagePdf(lines: { printer: string; shop: string; code: string; when: string }): Uint8Array {
  const rows: [number, number, string][] = [
    [22, 660, 'PrintGlider - Test page'],
    [13, 610, 'If you can read this, the whole flow works:'],
    [12, 588, 'admin panel > cloud > Edge Connector > printer.'],
    [12, 540, `Printer: ${lines.printer}`],
    [12, 520, `Shop: ${lines.shop}`],
    [12, 500, `Test code: ${lines.code}`],
    [12, 480, `Sent: ${lines.when}`],
    [10, 120, 'Pilot test. No charge: the payment is simulated.'],
  ];
  const text = rows.map(([size, y, t]) => `BT /F1 ${size} Tf 72 ${y} Td (${pdfText(t)}) Tj ET`).join('\n');
  // A frame and a gray scale, to see margins and toner at a glance.
  const art = [
    '2 w 54 54 504 684 re S',
    ...[0, 1, 2, 3, 4].map((i) => `${(i * 0.25).toFixed(2)} g ${72 + i * 90} 380 80 60 re f`),
    '0 g',
  ].join('\n');
  const stream = `${art}\n${text}`;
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
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}

type Step = { text: string; state: 'busy' | 'ok' | 'error' };

export function TestPageCard({ printer, ready }: { printer: PrinterResponse; ready: boolean }) {
  const { tenantId, name: shopName } = useShop();
  const api = useApi();
  const [steps, setSteps] = useState<Step[]>([]);
  const [running, setRunning] = useState(false);

  const push = (text: string, state: Step['state'] = 'busy') =>
    setSteps((s) => [...s.map((x) => (x.state === 'busy' ? { ...x, state: 'ok' as const } : x)), { text, state }]);

  async function run() {
    setRunning(true);
    setSteps([]);
    try {
      push('Creating the test order…');
      const qr = await api('getPrinterQr', { params: { tenantId, printerId: printer.id } });
      const order = await call<CreateOrderResponse>('POST', `/q/${qr.token}/orders`, '');
      const token = order.accessToken;

      push('Uploading the test page…');
      const file = testPagePdf({ printer: printer.name, shop: `${shopName} - ${printer.location.name}`, code: order.shortCode, when: new Date().toUTCString() });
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

      push('Checking the file…');
      let view = await call<OrderResponse>('GET', `/orders/${order.orderId}`, token);
      for (let i = 0; view.status === 'PROCESSING' && i < 60; i++) {
        await sleep(1000);
        view = await call<OrderResponse>('GET', `/orders/${order.orderId}`, token);
      }
      if (view.status !== 'READY') throw new Error(`file not accepted (${view.status})`);

      push('Sending it to the printer…');
      await call('PUT', `/orders/${order.orderId}/options`, token, { paperSize: 'LETTER', colorMode: 'BW', duplex: false, copies: 1 });
      await call('POST', `/orders/${order.orderId}/payment`, token, { sourceToken: 'fake-ok' }, { 'idempotency-key': crypto.randomUUID() });

      push('Waiting for the printer…');
      for (let i = 0; i < 180; i++) {
        view = await call<OrderResponse>('GET', `/orders/${order.orderId}`, token);
        if (FINAL.includes(view.status)) break;
        await sleep(1000);
      }
      if (view.status === 'COMPLETED') push(`Printed. Test code ${order.shortCode}.`, 'ok');
      else if (FINAL.includes(view.status)) push(`The printer did not finish it: ${view.status}. Test code ${order.shortCode}.`, 'error');
      else push(`No answer from the connector after 3 minutes. Is the shop's PC on? Test code ${order.shortCode}.`, 'error');
    } catch (e) {
      push(`Failed: ${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setRunning(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Test page</CardTitle>
        <CardDescription>
          {ready
            ? 'Prints one page the same way a customer order does. No charge.'
            : 'Available once the printer is linked, online and taking orders.'}
        </CardDescription>
      </CardHeader>
      {steps.length > 0 ? (
        <CardContent>
          <ul className="grid gap-1 text-sm">
            {steps.map((s, i) => (
              <li key={i} className="flex items-center gap-2">
                {s.state === 'busy' ? (
                  <LoaderCircleIcon className="text-muted-foreground size-4 shrink-0 animate-spin" />
                ) : s.state === 'ok' ? (
                  <CheckCircle2Icon className="text-success size-4 shrink-0" />
                ) : (
                  <XCircleIcon className="text-destructive size-4 shrink-0" />
                )}
                {s.text}
              </li>
            ))}
          </ul>
        </CardContent>
      ) : null}
      <CardFooter className="justify-end">
        <Button onClick={() => void run()} disabled={!ready || running}>
          {running ? <LoaderCircleIcon className="animate-spin" /> : <PrinterIcon />}
          {running ? 'Printing…' : 'Print test page'}
        </Button>
      </CardFooter>
    </Card>
  );
}
