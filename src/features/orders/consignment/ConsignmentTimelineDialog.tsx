import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, ChevronDown, Clock, Expand, HandCoins, Printer, RefreshCw, ShoppingCart } from 'lucide-react';
import { useAuth } from '@/features/auth';
import { PaymentProofPreviewContent } from '@/features/key-accounts/components/KeyAccountPaymentProofPreview';
import { paymentProofPathIsPdf } from '@/features/key-accounts/kaPaymentProofUpload';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { money } from './consignmentApi';
import {
  generateAndOpenConsignmentPaymentPrint,
  generateAndOpenConsignmentPrint,
} from './generateConsignmentPrint';
import type { ConsignmentOrder } from './types';

type Tone = 'neutral' | 'success' | 'warning' | 'order' | 'reorder';

type TimelineEvent = {
  id: string;
  at: string;
  title: string;
  tone: Tone;
  rows: Array<{ label: string; value: string }>;
  proofUrl?: string | null;
  signatureUrl?: string | null;
  orderNumber?: string | null;
  paymentIndex?: number;
};

const TONE_CLASS: Record<Tone, { wrap: string; rail: string }> = {
  neutral: { wrap: 'border-muted-foreground/30 bg-muted text-muted-foreground', rail: 'bg-border' },
  success: { wrap: 'border-emerald-200 bg-emerald-50 text-emerald-700', rail: 'bg-emerald-200' },
  warning: { wrap: 'border-amber-200 bg-amber-50 text-amber-700', rail: 'bg-amber-200' },
  order: { wrap: 'border-violet-200 bg-violet-50 text-violet-700', rail: 'bg-violet-200' },
  reorder: { wrap: 'border-sky-200 bg-sky-50 text-sky-700', rail: 'bg-sky-200' },
};

function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function pricingLabel(strategy: string): string {
  return strategy === 'dsp' ? 'DSP' : strategy === 'special' ? 'Special' : 'RSP';
}

function batchItemLines(consignment: ConsignmentOrder, batchId: string): string {
  return consignment.items
    .filter((item) => item.batch_id === batchId)
    .map(
      (item) =>
        `${item.variant_name} × ${item.quantity_floated} @ ${money(item.unit_price)} = ${money(
          item.quantity_floated * item.unit_price
        )}`
    )
    .join('\n');
}

function buildEvents(consignment: ConsignmentOrder): TimelineEvent[] {
  const firstBatch = consignment.batches.find((batch) => batch.batch_number === 1);
  const events: TimelineEvent[] = [
    {
      id: 'created',
      at: consignment.created_at,
      title: 'Consignment created',
      tone: 'neutral',
      rows: [
        { label: 'Client', value: consignment.client_name },
        { label: 'Created by', value: consignment.agent_name },
        {
          label: 'Floated',
          value: firstBatch
            ? `${firstBatch.quantity_total} pcs · ${money(firstBatch.amount_total)}`
            : `${consignment.quantity_floated} pcs · ${money(consignment.amount_total)}`,
        },
        ...(firstBatch ? [{ label: 'Items', value: batchItemLines(consignment, firstBatch.id) }] : []),
        { label: 'Pricing', value: pricingLabel(consignment.pricing_strategy) },
      ],
      signatureUrl: consignment.signature_url,
    },
  ];

  consignment.batches
    .filter((batch) => batch.batch_number > 1)
    .forEach((batch) => {
      events.push({
        id: `batch-${batch.id}`,
        at: batch.created_at,
        title: `Reorder ${batch.batch_number - 1}`,
        tone: 'reorder',
        rows: [
          { label: 'Quantity', value: `${batch.quantity_total} pcs` },
          { label: 'Total', value: money(batch.amount_total) },
          { label: 'Items and prices', value: batchItemLines(consignment, batch.id) },
          { label: 'Pricing', value: pricingLabel(batch.pricing_strategy) },
          { label: 'Added by', value: batch.created_by_name },
          ...(batch.notes ? [{ label: 'Notes', value: batch.notes }] : []),
        ],
        signatureUrl: batch.signature_url,
      });
    });

  consignment.payments.forEach((payment, index) => {
    if (payment.converted_at && payment.client_order_number) {
      events.push({
        id: `order-${payment.id}`,
        at: payment.converted_at,
        title: `Payment ${index + 1} turned into an order`,
        tone: 'order',
        orderNumber: payment.client_order_number,
        rows: [
          { label: 'Order', value: payment.client_order_number },
          { label: 'Amount', value: money(payment.amount) },
          { label: 'Stock', value: 'Not deducted again' },
        ],
      });
    }
    const lines = payment.lines
      .map((line) => {
        const item = consignment.items.find((entry) => entry.id === line.consignment_order_item_id);
        return `${item?.variant_name || 'Item'} × ${line.quantity}`;
      })
      .join(', ');
    events.push({
      id: payment.id,
      at: payment.created_at,
      title: `Payment ${index + 1} recorded`,
      tone: 'success',
      paymentIndex: index,
      rows: [
        { label: 'Amount', value: money(payment.amount) },
        { label: 'Quantity', value: `${payment.quantity_settled} pcs` },
        { label: 'Items', value: lines || '—' },
        { label: 'Recorded by', value: payment.recorded_by_name },
        ...(payment.notes ? [{ label: 'Notes', value: payment.notes }] : []),
      ],
      proofUrl: payment.proof_url,
      signatureUrl: payment.signature_url,
    });
  });

  if (consignment.closed_at) {
    const returnedLines = consignment.items
      .filter((item) => item.quantity_returned > 0)
      .map((item) => `${item.variant_name} × ${item.quantity_returned}`)
      .join(', ');
    events.push({
      id: 'closed',
      at: consignment.closed_at,
      title: 'Consignment closed',
      tone: 'warning',
      rows: [
        {
          label: 'Returned to inventory',
          value:
            consignment.quantity_returned > 0
              ? returnedLines || `${consignment.quantity_returned} pcs`
              : 'Nothing was left to return',
        },
        { label: 'Paid', value: `${consignment.quantity_paid} pcs · ${money(consignment.amount_paid)}` },
      ],
    });
  }

  return events.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
}

function EventIcon({ tone }: { tone: Tone }) {
  if (tone === 'order') return <ShoppingCart className="h-3.5 w-3.5" />;
  if (tone === 'reorder') return <RefreshCw className="h-3.5 w-3.5" />;
  if (tone === 'success') return <CheckCircle2 className="h-3.5 w-3.5" />;
  return <Clock className="h-3.5 w-3.5" />;
}

export function orderListPath(role: string | undefined, ownOrder: boolean, orderNumber: string) {
  const q = encodeURIComponent(orderNumber);
  if (role === 'super_admin' || role === 'finance' || role === 'accounting' || role === 'admin') {
    return `/orders?q=${q}`;
  }
  if (role === 'team_leader' && !ownOrder) {
    return `/leader-orders?q=${q}`;
  }
  return `/my-orders?q=${q}`;
}

interface ConsignmentTimelineDialogProps {
  consignment: ConsignmentOrder | null;
  onOpenChange: (open: boolean) => void;
}

export function ConsignmentTimelineDialog({ consignment, onOpenChange }: ConsignmentTimelineDialogProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const events = consignment ? buildEvents(consignment) : [];

  const openOrder = (orderNumber: string) => {
    const path = orderListPath(user?.role, consignment?.agent_id === user?.id, orderNumber);
    onOpenChange(false);
    navigate(path);
  };

  return (
    <Dialog open={!!consignment} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl w-[95vw] max-h-[90vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 flex-wrap">
            <HandCoins className="h-5 w-5 text-muted-foreground" />
            Consignment timeline
            <Badge variant="outline" className="font-normal">
              {events.length} event{events.length === 1 ? '' : 's'}
            </Badge>
          </DialogTitle>
          <DialogDescription>
            {consignment
              ? `${consignment.consignment_number} · ${consignment.client_name}`
              : 'Consignment events'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto pr-1">
          {events.length === 0 ? (
            <p className="text-sm text-muted-foreground">No timeline events yet.</p>
          ) : (
            <ol className="space-y-0">
              {events.map((event, index) => {
                const tone = TONE_CLASS[event.tone];
                const isLast = index === events.length - 1;
                return (
                  <li key={event.id} className="relative flex gap-3">
                    <div className="flex flex-col items-center shrink-0 w-7">
                      <span
                        className={cn(
                          'flex h-7 w-7 items-center justify-center rounded-full border shrink-0',
                          tone.wrap
                        )}
                      >
                        <EventIcon tone={event.tone} />
                      </span>
                      {!isLast ? <span className={cn('mt-1 w-px flex-1 min-h-[18px]', tone.rail)} /> : null}
                    </div>
                    <div className={cn('min-w-0 flex-1 space-y-0.5', !isLast && 'pb-4')}>
                      <p className="text-sm font-medium leading-5">{event.title}</p>
                      <p className="text-xs text-muted-foreground">{formatWhen(event.at)}</p>
                      <details open className="mt-0.5 group">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-1.5 text-xs text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                          Details
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-180" />
                        </summary>
                        <div className="grid gap-2 pt-1 text-xs sm:grid-cols-2">
                          {event.rows.map((row) => (
                            <div key={row.label}>
                              <div className="text-muted-foreground">{row.label}</div>
                              {row.label === 'Order' && event.orderNumber ? (
                                <button
                                  type="button"
                                  className="font-medium text-primary underline break-words text-left"
                                  onClick={() => openOrder(event.orderNumber!)}
                                >
                                  {row.value}
                                </button>
                              ) : (
                                <div className="font-medium text-foreground break-words whitespace-pre-line">
                                  {row.value}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                        {event.proofUrl || event.signatureUrl ? (
                          <div className="mt-3 grid gap-3 sm:grid-cols-2">
                            {event.proofUrl ? (
                              <TimelineImage url={event.proofUrl} label="Proof of payment" />
                            ) : null}
                            {event.signatureUrl ? (
                              <TimelineImage url={event.signatureUrl} label="Signature" />
                            ) : null}
                          </div>
                        ) : null}
                        {event.paymentIndex != null && consignment ? (
                          <div className="mt-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7"
                              onClick={() => {
                                const payment =
                                  consignment.payments.find((entry) => entry.id === event.id) ||
                                  consignment.payments[event.paymentIndex!];
                                if (!payment) return;
                                const index = Math.max(
                                  0,
                                  consignment.payments.findIndex((entry) => entry.id === payment.id)
                                );
                                generateAndOpenConsignmentPaymentPrint(consignment, payment, index);
                              }}
                            >
                              <Printer className="mr-1 h-3.5 w-3.5" />
                              Print payment
                            </Button>
                          </div>
                        ) : null}
                      </details>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          {consignment ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => generateAndOpenConsignmentPrint(consignment)}
            >
              <Printer className="mr-2 h-4 w-4" />
              Print consignment
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TimelineImage({ url, label }: { url: string; label: string }) {
  const [fullOpen, setFullOpen] = useState(false);
  const isPdf = paymentProofPathIsPdf(url);

  return (
    <>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">{label}</span>
          {!isPdf ? (
            <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setFullOpen(true)}>
              <Expand className="mr-1 h-3.5 w-3.5" />
              View full
            </Button>
          ) : null}
        </div>
        <PaymentProofPreviewContent
          previewUrl={url}
          isImage={!isPdf}
          isPdf={isPdf}
          alt={label}
          maxImageHeightClass="max-h-[160px]"
          onImageClick={!isPdf ? () => setFullOpen(true) : undefined}
        />
      </div>
      <Dialog open={fullOpen} onOpenChange={setFullOpen}>
        <DialogContent className="max-w-4xl w-[95vw] z-[80]" overlayClassName="z-[70]">
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
          </DialogHeader>
          <div className="flex max-h-[80vh] items-center justify-center overflow-auto rounded-md border bg-muted/20 p-2">
            <img src={url} alt={label} className="h-auto max-h-[75vh] w-auto max-w-full object-contain" />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
