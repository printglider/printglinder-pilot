'use client';

import type { PrinterResponse, TestPageResponse } from '@selfprint/api-contract';
import { useMutation } from '@tanstack/react-query';
import { PrinterIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { COLOR_MODE_LABEL, PAPER_SIZE_LABEL } from '@/lib/labels';
import { orderPath } from '@/lib/routes';
import { useShop } from '../shops/shop-context';
import { printTestPageError, testPageBlocker, testPageChoices, type TestPageChoice } from './printer-rules';

const choiceKey = (choice: TestPageChoice) => `${choice.paperSize}/${choice.colorMode}`;

/**
 * One free page through the connector (D-150): it shows that the printer, its connector and its prices work before a
 * customer tries. Any member may print one, as they may reprint (D-115). The API checks everything again (D-149).
 */
export function TestPageCard({ printer }: { printer: PrinterResponse }) {
  const { tenantId } = useShop();
  const api = useApi();
  const choices = testPageChoices(printer);
  const blocker = testPageBlocker(printer);
  const [picked, setPicked] = useState<string | null>(null);
  const choice = choices.find((c) => choiceKey(c) === picked) ?? choices[0];
  const [sent, setSent] = useState<TestPageResponse | null>(null);

  const print = useMutation({
    mutationFn: (body: TestPageChoice) => api('printTestPage', { params: { tenantId, printerId: printer.id }, body }),
    onSuccess: (result) => {
      setSent(result);
      toast.success(`Test page sent. Look for code ${result.shortCode} on the paper.`);
    },
    onError: (error) => toast.error(errorText(error, printTestPageError)),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <PrinterIcon className="size-4" aria-hidden />
          Test page
        </CardTitle>
        <CardDescription>
          Print one page to check the printer and its connector before customers do. It&apos;s free and never counts as a
          sale.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        {blocker ? <p className="text-muted-foreground">{blocker}</p> : null}
        {choice ? (
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid gap-2">
              <Label htmlFor="test-page-choice">Paper and color</Label>
              <Select value={choiceKey(choice)} onValueChange={setPicked}>
                <SelectTrigger id="test-page-choice" className="w-64">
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
            </div>
            <Button disabled={blocker !== null || print.isPending} onClick={() => print.mutate(choice)}>
              {print.isPending ? 'Sending…' : 'Print test page'}
            </Button>
          </div>
        ) : null}
        {sent ? (
          <p>
            Sent with code <span className="font-mono">{sent.shortCode}</span>.{' '}
            <Link href={orderPath(tenantId, sent.orderId)} className="font-medium underline underline-offset-4">
              Follow it
            </Link>{' '}
            to see when it prints.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
