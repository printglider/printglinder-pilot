'use client';

import type { CreateOrderResponse, DocumentUploadResponse, OrderResponse, PrinterResponse } from '@selfprint/api-contract';
import type { PaperSize } from '@selfprint/domain';
import { CheckCircle2Icon, LoaderCircleIcon, PrinterIcon, XCircleIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useApi } from '@/lib/api/api-provider';
import { API_URL } from '@/lib/config';
import { COLOR_MODE_LABEL, PAPER_SIZE_LABEL } from '@/lib/labels';
import { useShop } from '../shops/shop-context';
import { testPageBlocker, testPageChoices, testPageFailureText, type TestPageChoice } from './printer-rules';

/**
 * Pilot only: "Print test page" runs the whole real flow (QR order, upload, doc-worker, fake payment,
 * job.dispatch to the connector, printing) with a generated one-page PDF, the same steps as
 * apps/api/scripts/dev-order.ts (D-148). Payment uses the fake provider, so no money moves.
 * Before it starts, the card checks what a customer order needs (the printer enabled, linked and online, and a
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

type Step = { text: string; state: 'busy' | 'ok' | 'error' };

const choiceKey = (choice: TestPageChoice) => `${choice.paperSize}/${choice.colorMode}`;

export function TestPageCard({ printer }: { printer: PrinterResponse }) {
  const { tenantId, name: shopName } = useShop();
  const api = useApi();
  const [steps, setSteps] = useState<Step[]>([]);
  const [running, setRunning] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const blocker = testPageBlocker(printer);
  const choices = testPageChoices(printer);
  const choice = choices.find((c) => choiceKey(c) === picked) ?? choices[0];

  const push = (text: string, state: Step['state'] = 'busy') =>
    setSteps((s) => [...s.map((x) => (x.state === 'busy' ? { ...x, state: 'ok' as const } : x)), { text, state }]);

  async function run(paper: TestPageChoice) {
    setRunning(true);
    setSteps([]);
    try {
      push('Creating the test order…');
      const qr = await api('getPrinterQr', { params: { tenantId, printerId: printer.id } });
      const order = await call<CreateOrderResponse>('POST', `/q/${qr.token}/orders`, '');
      const token = order.accessToken;

      push('Uploading the test page…');
      const file = testPagePdf({ printer: printer.name, shop: `${shopName} - ${printer.location.name}`, code: order.shortCode, when: new Date().toUTCString(), ...paper });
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
      await call('PUT', `/orders/${order.orderId}/options`, token, { ...paper, duplex: false, copies: 1 });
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
      push(testPageFailureText(e instanceof Error ? e.message : String(e)), 'error');
    } finally {
      setRunning(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Test page</CardTitle>
        <CardDescription>{blocker ?? 'Prints one page the same way a customer order does. No charge.'}</CardDescription>
      </CardHeader>
      {choice ? (
        <CardContent className="grid gap-2">
          <Label htmlFor="test-page-paper">Paper and color</Label>
          <Select value={choiceKey(choice)} onValueChange={setPicked} disabled={running}>
            <SelectTrigger id="test-page-paper" className="w-64">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {choices.map((c) => (
                <SelectItem key={choiceKey(c)} value={choiceKey(c)}>
                  {PAPER_SIZE_LABEL[c.paperSize]} · {COLOR_MODE_LABEL[c.colorMode]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardContent>
      ) : null}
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
        <Button
          onClick={() => {
            if (choice) void run(choice);
          }}
          disabled={blocker !== null || !choice || running}
        >
          {running ? <LoaderCircleIcon className="animate-spin" /> : <PrinterIcon />}
          {running ? 'Printing…' : 'Print test page'}
        </Button>
      </CardFooter>
    </Card>
  );
}
