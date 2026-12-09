import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SignatureCanvas } from '@/components/ui/signature-canvas';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import { useAuth } from '@/features/auth';
import { useAgentInventory } from '@/features/inventory/hooks';
import { sendNotification, sendNotificationToCompanyRoles } from '@/features/shared/lib/notification.helpers';
import { supabase } from '@/lib/supabase';
import { Expand, Loader2, Printer, RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { orderListPath } from './ConsignmentTimelineDialog';
import {
  generateAndOpenConsignmentPaymentPrint,
  generateAndOpenConsignmentPrint,
} from './generateConsignmentPrint';
import { PaymentProofPreviewContent } from '@/features/key-accounts/components/KeyAccountPaymentProofPreview';
import {
  MultiProofPhotoField,
  revokePackageProofPreviews,
  type PackageProofPhotoItem,
} from '@/features/shared/components/MultiProofPhotoField';
import { paymentProofPathIsPdf } from '@/features/key-accounts/kaPaymentProofUpload';
import {
  closeConsignment,
  convertConsignmentPayment,
  lineAmount,
  money,
  recordConsignmentPayment,
  uploadConsignmentFile,
  uploadConsignmentSignature,
} from './consignmentApi';
import { ReorderConsignmentDialog } from './ReorderConsignmentDialog';
import { pendingConsignmentPayment, type ConsignmentOrder, type ConsignmentPaymentMethod } from './types';

const STATUS_LABEL: Record<ConsignmentOrder['status'], string> = {
  open: 'Open',
  partial: 'Partial',
  settled: 'Settled',
  closed: 'Closed',
};

interface ConsignmentDetailDialogProps {
  consignment: ConsignmentOrder | null;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}

export function ConsignmentDetailDialog({ consignment, onOpenChange, onChanged }: ConsignmentDetailDialogProps) {
  const { user, impersonatedCompany } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { refreshInventory } = useAgentInventory();
  const [payQty, setPayQty] = useState<Record<string, number>>({});
  const [payNotes, setPayNotes] = useState('');
  const [payPhotos, setPayPhotos] = useState<PackageProofPhotoItem[]>([]);
  const [paySigning, setPaySigning] = useState(false);
  const [paySignature, setPaySignature] = useState('');
  const [payConfirm, setPayConfirm] = useState(false);
  const [showPayForm, setShowPayForm] = useState(false);
  const [convertMethod, setConvertMethod] = useState<ConsignmentPaymentMethod | ''>('');
  const [bankType, setBankType] = useState('');
  const [convertPhotos, setConvertPhotos] = useState<PackageProofPhotoItem[]>([]);
  const [convertNotes, setConvertNotes] = useState('');
  const [convertSigning, setConvertSigning] = useState(false);
  const [convertSignature, setConvertSignature] = useState('');
  const [convertConfirm, setConvertConfirm] = useState(false);
  const [showConvertForm, setShowConvertForm] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [showReorder, setShowReorder] = useState(false);
  const [busy, setBusy] = useState(false);

  const canManage =
    !impersonatedCompany &&
    (user?.role === 'mobile_sales' || user?.role === 'sales_agent' || user?.role === 'team_leader');

  const payLines = useMemo(() => {
    if (!consignment) return [];
    return consignment.items
      .map((item) => ({
        item,
        quantity: Math.min(Math.max(0, Math.floor(Number(payQty[item.id] || 0))), item.quantity_remaining),
      }))
      .filter((line) => line.quantity > 0);
  }, [consignment, payQty]);

  const payAmount = payLines.reduce((sum, line) => sum + lineAmount(line.quantity, line.item.unit_price), 0);
  const payFile = payPhotos[0]?.file ?? null;
  const convertFile = convertPhotos[0]?.file ?? null;
  const photosRef = useRef({ pay: payPhotos, convert: convertPhotos });
  photosRef.current = { pay: payPhotos, convert: convertPhotos };

  useEffect(() => {
    return () => {
      revokePackageProofPreviews(photosRef.current.pay);
      revokePackageProofPreviews(photosRef.current.convert);
    };
  }, []);

  useEffect(() => {
    setPayPhotos((current) => {
      revokePackageProofPreviews(current);
      return [];
    });
    setConvertPhotos((current) => {
      revokePackageProofPreviews(current);
      return [];
    });
    setPayQty({});
    setPayNotes('');
    setPaySignature('');
    setPaySigning(false);
    setPayConfirm(false);
    setShowPayForm(false);
    setConvertSignature('');
    setConvertSigning(false);
    setConvertConfirm(false);
    setShowConvertForm(false);
    setShowReorder(false);
  }, [consignment?.id]);

  if (!consignment) return null;

  const isActive = consignment.status !== 'closed';
  const pendingPayment = pendingConsignmentPayment(consignment);
  const pendingPaymentNo = pendingPayment
    ? consignment.payments.findIndex((payment) => payment.id === pendingPayment.id) + 1
    : 0;
  const pendingPaymentLines = pendingPayment
    ? pendingPayment.lines.map((line) => ({
        line,
        item: consignment.items.find((entry) => entry.id === line.consignment_order_item_id),
      }))
    : [];
  const isCreator = canManage && consignment.created_by === user?.id;
  const canPay =
    canManage &&
    !pendingPayment &&
    (consignment.status === 'open' || consignment.status === 'partial');
  const canConvert = canManage && !!pendingPayment && isActive;
  const hasPayment = consignment.payments.length > 0;
  const showReorderButton = isCreator && isActive;
  const canReorder = showReorderButton && hasPayment;
  const canClose = isCreator && isActive && !pendingPayment;
  const returnedItems = consignment.items.filter((item) => item.quantity_returned > 0);
  const showReturnedColumn =
    consignment.status === 'closed' || returnedItems.length > 0 || consignment.quantity_returned > 0;
  const batchNumberById = new Map(consignment.batches.map((batch) => [batch.id, batch.batch_number]));
  const hasReorders = consignment.batches.some((batch) => batch.batch_number > 1);
  const batchLabel = (batchId: string) => {
    const number = batchNumberById.get(batchId) ?? 1;
    return number > 1 ? `Reorder ${number - 1}` : 'Initial';
  };
  const closeReturnsStock = consignment.quantity_remaining > 0;

  const resetPay = () => {
    setPayQty({});
    setPayNotes('');
    setPayPhotos((current) => {
      revokePackageProofPreviews(current);
      return [];
    });
    setPaySignature('');
    setPaySigning(false);
    setPayConfirm(false);
    setShowPayForm(false);
  };

  const startPayment = () => {
    if (payLines.length === 0) {
      toast({ title: 'Enter the quantity paid', variant: 'destructive' });
      return;
    }
    for (const line of payLines) {
      if (line.quantity > line.item.quantity_remaining) {
        toast({ title: `${line.item.variant_name} is over the remaining float`, variant: 'destructive' });
        return;
      }
    }
    if (!payFile) {
      toast({ title: 'Upload the proof of payment', variant: 'destructive' });
      return;
    }
    setPaySigning(true);
  };

  const openPaymentConfirm = () => {
    if (!paySignature) {
      toast({ title: 'Save the signature first', variant: 'destructive' });
      return;
    }
    if (!payFile) {
      toast({ title: 'Upload the proof of payment', variant: 'destructive' });
      return;
    }
    if (payLines.length === 0) {
      toast({ title: 'Enter the quantity paid', variant: 'destructive' });
      return;
    }
    for (const line of payLines) {
      if (line.quantity > line.item.quantity_remaining) {
        toast({ title: `${line.item.variant_name} is over the remaining float`, variant: 'destructive' });
        return;
      }
    }
    setPayConfirm(true);
  };

  const submitPayment = async () => {
    if (!user?.company_id || !payFile || !paySignature || busy) return;
    setBusy(true);
    try {
      const proofUrl = await uploadConsignmentFile(
        user.company_id,
        'proofs',
        payFile,
        payFile.name.split('.').pop() || 'jpg',
        payFile.type || 'image/jpeg'
      );
      const signatureUrl = await uploadConsignmentSignature(user.company_id, paySignature);
      await recordConsignmentPayment({
        consignmentId: consignment.id,
        items: payLines.map((line) => ({
          consignment_order_item_id: line.item.id,
          quantity: line.quantity,
        })),
        amount: payAmount,
        proofUrl,
        signatureUrl,
        notes: payNotes,
      });
      toast({ title: 'Payment recorded' });
      resetPay();
      onChanged();
    } catch (error) {
      toast({
        title: 'Could not record the payment',
        description: error instanceof Error ? error.message : 'Try again',
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  const submitClose = async () => {
    setBusy(true);
    try {
      await closeConsignment(consignment.id);
      await refreshInventory();
      toast({
        title: 'Consignment closed',
        description: closeReturnsStock ? 'Unpaid quantity is back in inventory.' : 'Nothing was left to return.',
      });
      setConfirmClose(false);
      onChanged();
    } catch (error) {
      toast({
        title: 'Could not close the consignment',
        description: error instanceof Error ? error.message : 'Try again',
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  const startConvert = () => {
    if (!convertMethod) {
      toast({ title: 'Select bank, GCash, cash, or cheque', variant: 'destructive' });
      return;
    }
    if (convertMethod === 'BANK_TRANSFER' && !bankType) {
      toast({ title: 'Select the bank', variant: 'destructive' });
      return;
    }
    if (!convertFile) {
      toast({ title: 'Upload the order payment proof', variant: 'destructive' });
      return;
    }
    setConvertSigning(true);
  };

  const openConvertConfirm = () => {
    if (!convertSignature) {
      toast({ title: 'Save the signature first', variant: 'destructive' });
      return;
    }
    if (!convertMethod) {
      toast({ title: 'Select bank, GCash, cash, or cheque', variant: 'destructive' });
      return;
    }
    if (convertMethod === 'BANK_TRANSFER' && !bankType) {
      toast({ title: 'Select the bank', variant: 'destructive' });
      return;
    }
    if (!convertFile) {
      toast({ title: 'Upload the order payment proof', variant: 'destructive' });
      return;
    }
    setConvertConfirm(true);
  };

  const submitConvert = async () => {
    if (!user?.company_id || !pendingPayment || !convertFile || !convertMethod || !convertSignature || busy) return;
    setBusy(true);
    try {
      const proofUrl = await uploadConsignmentFile(
        user.company_id,
        'order-proofs',
        convertFile,
        convertFile.name.split('.').pop() || 'jpg',
        convertFile.type || 'image/jpeg'
      );
      const signatureUrl = await uploadConsignmentSignature(user.company_id, convertSignature);
      const result = await convertConsignmentPayment({
        paymentId: pendingPayment.id,
        paymentMethod: convertMethod,
        bankType: convertMethod === 'BANK_TRANSFER' ? bankType : null,
        proofUrl,
        signatureUrl,
        notes: convertNotes,
      });
      const orderId = String(result.data?.order_id || '');
      const orderNumber = String(result.data?.order_number || '');

      if (orderId && consignment.company_id) {
        try {
          await sendNotificationToCompanyRoles({
            companyId: consignment.company_id,
            roles: ['admin', 'finance', 'super_admin', 'system_administrator'],
            type: 'order_created',
            title: 'New Order Created',
            message: `${consignment.agent_name || 'A sales agent'} created order #${orderNumber}.`,
            referenceType: 'client_order',
            referenceId: orderId,
          });

          const { data: leaderRow } = await supabase
            .from('leader_teams')
            .select('leader_id')
            .eq('agent_id', consignment.agent_id)
            .maybeSingle();

          if (leaderRow?.leader_id) {
            await sendNotification({
              userId: leaderRow.leader_id,
              companyId: consignment.company_id,
              type: 'order_created',
              title: 'New Order Created',
              message: `${consignment.agent_name || 'Your team member'} created order #${orderNumber}.`,
              referenceType: 'client_order',
              referenceId: orderId,
            });
          }
        } catch (notifyError) {
          console.warn('Order created notification failed (non-blocking):', notifyError);
        }
      }

      toast({
        title: 'Order created',
        description: orderNumber
          ? `${orderNumber} was created from payment ${pendingPaymentNo}. Inventory was not deducted again.`
          : 'Inventory was not deducted again.',
      });
      setConvertPhotos((current) => {
        revokePackageProofPreviews(current);
        return [];
      });
      setConvertSignature('');
      setConvertSigning(false);
      setConvertConfirm(false);
      setShowConvertForm(false);
      setConvertMethod('');
      setBankType('');
      setConvertNotes('');
      onChanged();
    } catch (error) {
      toast({
        title: 'Could not create the order',
        description: error instanceof Error ? error.message : 'Try again',
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  const convertHint =
    convertMethod === 'BANK_TRANSFER' || convertMethod === 'GCASH'
      ? 'This order goes straight to Pending Finance Review.'
      : convertMethod === 'CASH' || convertMethod === 'CHEQUE'
        ? consignment.agent_role === 'team_leader'
          ? 'The team leader already holds this cash, so it skips agent remittance and opens a deposit for the team leader to record.'
          : 'This stays with the agent until they remit it and the team leader records the deposit.'
        : 'Payment is full because these items are already paid. Choose how that money is turned over.';

  return (
    <>
      <Dialog
        open={!!consignment}
        onOpenChange={(open) => {
          if (busy) return;
          onOpenChange(open);
        }}
      >
        <DialogContent
          className="max-w-4xl max-h-[92vh] w-[calc(100vw-1rem)] overflow-y-auto p-4 sm:p-6 [&>*]:min-w-0"
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 flex-wrap">
              {consignment.consignment_number}
              <Badge variant={consignment.status === 'settled' ? 'default' : 'secondary'}>
                {STATUS_LABEL[consignment.status]}
              </Badge>
              {pendingPayment && isActive ? (
                <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">
                  Payment needs an order
                </Badge>
              ) : null}
            </DialogTitle>
            <DialogDescription>
              {consignment.client_name} · {consignment.agent_name} · {consignment.order_date}
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:justify-end">
            <Button
              type="button"
              variant="outline"
              className="w-full sm:w-auto"
              onClick={() => generateAndOpenConsignmentPrint(consignment)}
              disabled={busy}
            >
              <Printer className="mr-2 h-4 w-4 shrink-0" />
              Print consignment
            </Button>
            {showReorderButton ? (
              <Button
                type="button"
                variant="outline"
                className="w-full sm:w-auto"
                onClick={() => setShowReorder(true)}
                disabled={busy || !canReorder}
                title={!canReorder ? 'Record at least one payment before reordering' : undefined}
              >
                <RefreshCw className="mr-2 h-4 w-4 shrink-0" />
                Reorder
              </Button>
            ) : null}
            {isCreator && isActive ? (
              <Button
                type="button"
                variant="outline"
                className="w-full sm:w-auto"
                onClick={() => setConfirmClose(true)}
                disabled={busy || !canClose}
                title={!canClose ? 'Turn the payment into an order before closing' : undefined}
              >
                {closeReturnsStock ? 'Close and return unpaid stock' : 'Close consignment'}
              </Button>
            ) : null}
          </div>

          {pendingPayment && isActive && (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Payment {pendingPaymentNo} ({money(pendingPayment.amount)}) has no order yet. Turn it into an order
              before recording another payment or closing.
            </p>
          )}

          {!pendingPayment && consignment.status === 'settled' && (
            <p className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
              The client paid everything and every payment is an order.{' '}
              {isCreator ? (
                <>
                  Reorder if the client wants more, or <span className="font-medium">Close consignment</span> to finish.
                </>
              ) : (
                'The agent who created this consignment can reorder or close it.'
              )}
            </p>
          )}

          {consignment.status === 'closed' && (
            <p className="rounded-md border border-muted bg-muted/40 px-3 py-2 text-sm">
              This consignment is closed.{' '}
              {consignment.quantity_returned > 0
                ? 'Unpaid stock was returned to inventory. '
                : ''}
              No more payments or reorders can be added.
            </p>
          )}

          {(() => {
            const returnedValue = returnedItems.reduce(
              (sum, item) => sum + lineAmount(item.quantity_returned, item.unit_price),
              0,
            );
            const gridCols = showReturnedColumn ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3';
            const qtyCards = [
              { label: 'Consigned qty', value: String(consignment.quantity_floated), tone: '' },
              { label: 'Paid qty', value: String(consignment.quantity_paid), tone: 'border-emerald-200 bg-emerald-50/60' },
              {
                label: 'Remaining qty',
                value: String(consignment.quantity_remaining),
                tone: consignment.quantity_remaining > 0 ? 'border-amber-200 bg-amber-50/60' : '',
              },
              ...(showReturnedColumn
                ? [{ label: 'Returned qty', value: String(consignment.quantity_returned), tone: 'border-muted bg-muted/40' }]
                : []),
            ];
            const valueCards = [
              { label: 'Consigned value', value: money(consignment.amount_total), tone: '' },
              { label: 'Paid value', value: money(consignment.amount_paid), tone: 'border-emerald-200 bg-emerald-50/60' },
              {
                label: 'Remaining value',
                value: money(consignment.amount_remaining),
                tone: consignment.amount_remaining > 0 ? 'border-amber-200 bg-amber-50/60' : '',
              },
              ...(showReturnedColumn
                ? [{ label: 'Returned value', value: money(returnedValue), tone: 'border-muted bg-muted/40' }]
                : []),
            ];
            return (
              <div className="space-y-2">
                {[qtyCards, valueCards].map((cards, index) => (
                  <div key={index} className={`grid gap-2 ${gridCols}`}>
                    {cards.map((stat) => (
                      <Card key={stat.label} className={`shadow-none ${stat.tone}`}>
                        <CardContent className="px-2 py-1.5 sm:px-3 sm:py-2">
                          <p className="text-[10px] font-medium uppercase leading-tight tracking-wide text-muted-foreground">
                            {stat.label}
                          </p>
                          <p className="text-sm sm:text-base font-semibold break-words tabular-nums leading-tight">
                            {stat.value}
                          </p>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                ))}
              </div>
            );
          })()}

          {returnedItems.length > 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-4 space-y-2">
              <h3 className="text-sm font-medium text-amber-900">Returned to inventory</h3>
              <div className="space-y-1 text-sm">
                {returnedItems.map((item) => (
                  <div key={item.id} className="flex justify-between gap-3">
                    <span>
                      {item.variant_name} × {item.quantity_returned}
                      {hasReorders ? ` · ${batchLabel(item.batch_id)}` : ''}
                    </span>
                    <span className="text-muted-foreground">{money(lineAmount(item.quantity_returned, item.unit_price))}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="space-y-3 sm:hidden">
            {[...consignment.batches]
              .sort((a, b) => a.batch_number - b.batch_number)
              .map((batch) => {
                const batchItems = consignment.items.filter((item) => item.batch_id === batch.id);
                if (batchItems.length === 0) return null;
                const isReorderBatch = batch.batch_number > 1;
                const batchQty = batchItems.reduce((sum, item) => sum + item.quantity_floated, 0);
                const batchTotal = batchItems.reduce(
                  (sum, item) => sum + lineAmount(item.quantity_floated, item.unit_price),
                  0,
                );
                return (
                  <div key={batch.id} className="overflow-hidden rounded-lg border">
                    <div className="flex items-center justify-between gap-2 bg-muted/40 px-3 py-2">
                      <Badge
                        className={`rounded px-1.5 py-0 text-[11px] font-semibold uppercase ${
                          isReorderBatch
                            ? 'border-transparent bg-violet-600 text-white hover:bg-violet-600'
                            : 'border-transparent bg-slate-800 text-white hover:bg-slate-800'
                        }`}
                      >
                        {batchLabel(batch.id)}
                      </Badge>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {batchQty} pcs · <span className="font-semibold text-foreground">{money(batchTotal)}</span>
                      </span>
                    </div>
                    <div className="divide-y">
                      {batchItems.map((item) => {
                        const leftQty = showReturnedColumn ? item.quantity_returned : item.quantity_remaining;
                        return (
                          <div key={item.id} className="px-3 py-2 text-sm">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="min-w-0 font-medium break-words leading-tight">{item.variant_name}</span>
                              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                                {money(item.unit_price)} each
                              </span>
                            </div>
                            <div className="text-xs text-muted-foreground">{item.brand_name}</div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums">
                              <span>
                                Consigned <span className="font-semibold">{item.quantity_floated}</span>
                              </span>
                              <span>
                                Paid <span className="font-semibold text-emerald-700">{item.quantity_paid}</span>
                              </span>
                              <span>
                                {showReturnedColumn ? 'Returned' : 'Unpaid'}{' '}
                                <span className="font-semibold">{leftQty}</span>
                              </span>
                            </div>
                            <div className="mt-0.5 flex justify-between text-xs tabular-nums">
                              <span className="text-muted-foreground">
                                Paid value{' '}
                                <span className="font-semibold text-emerald-700">
                                  {money(lineAmount(item.quantity_paid, item.unit_price))}
                                </span>
                              </span>
                              <span className="text-muted-foreground">
                                {showReturnedColumn ? 'Returned' : 'Remaining'}{' '}
                                <span className="font-semibold text-foreground">
                                  {money(lineAmount(leftQty, item.unit_price))}
                                </span>
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
          </div>

          <div className="hidden overflow-x-auto rounded-lg border sm:block">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="p-2 text-left font-medium">Item</th>
                  {hasReorders ? <th className="p-2 text-left font-medium">Batch</th> : null}
                  <th className="p-2 text-right font-medium">Price</th>
                  <th className="p-2 text-right font-medium">Consigned</th>
                  <th className="p-2 text-right font-medium">Paid</th>
                  <th className="p-2 text-right font-medium">{showReturnedColumn ? 'Returned' : 'Unpaid'}</th>
                  <th className="p-2 text-right font-medium">Paid value</th>
                  <th className="p-2 text-right font-medium">{showReturnedColumn ? 'Returned value' : 'Remaining value'}</th>
                </tr>
              </thead>
              <tbody>
                {consignment.items.map((item) => {
                  const leftQty = showReturnedColumn ? item.quantity_returned : item.quantity_remaining;
                  return (
                    <tr key={item.id} className="border-t">
                      <td className="p-2">
                        <div className="font-medium">{item.variant_name}</div>
                        <div className="text-xs text-muted-foreground">{item.brand_name}</div>
                      </td>
                      {hasReorders ? (
                        <td className="p-2">
                          <Badge
                            className={`rounded px-1.5 py-0 text-[11px] font-semibold uppercase ${
                              (batchNumberById.get(item.batch_id) ?? 1) > 1
                                ? 'border-transparent bg-violet-600 text-white hover:bg-violet-600'
                                : 'border-transparent bg-slate-800 text-white hover:bg-slate-800'
                            }`}
                          >
                            {batchLabel(item.batch_id)}
                          </Badge>
                        </td>
                      ) : null}
                      <td className="p-2 text-right tabular-nums">{money(item.unit_price)}</td>
                      <td className="p-2 text-right tabular-nums">{item.quantity_floated}</td>
                      <td className="p-2 text-right tabular-nums">{item.quantity_paid}</td>
                      <td className="p-2 text-right tabular-nums">{leftQty}</td>
                      <td className="p-2 text-right tabular-nums font-medium text-emerald-700">
                        {money(lineAmount(item.quantity_paid, item.unit_price))}
                      </td>
                      <td className="p-2 text-right tabular-nums font-medium">
                        {money(lineAmount(leftQty, item.unit_price))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-t-2 bg-muted/40 font-semibold">
                <tr>
                  <td className="p-2" colSpan={hasReorders ? 3 : 2}>
                    Total
                  </td>
                  <td className="p-2 text-right tabular-nums">{consignment.quantity_floated}</td>
                  <td className="p-2 text-right tabular-nums">{consignment.quantity_paid}</td>
                  <td className="p-2 text-right tabular-nums">
                    {showReturnedColumn ? consignment.quantity_returned : consignment.quantity_remaining}
                  </td>
                  <td className="p-2 text-right tabular-nums text-emerald-700">{money(consignment.amount_paid)}</td>
                  <td className="p-2 text-right tabular-nums">
                    {money(
                      consignment.items.reduce(
                        (sum, item) =>
                          sum +
                          lineAmount(showReturnedColumn ? item.quantity_returned : item.quantity_remaining, item.unit_price),
                        0,
                      ),
                    )}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <Accordion type="single" collapsible className="rounded-lg border px-4">
            <AccordionItem value="payments" className="border-b-0">
              <AccordionTrigger className="rounded-md hover:no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="flex items-center gap-2">
                  Payment history
                  <Badge variant="secondary">{consignment.payments.length}</Badge>
                </span>
              </AccordionTrigger>
              <AccordionContent>
                {consignment.payments.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No payments yet.</p>
                ) : (
                  <div className="space-y-3">
                    {consignment.payments.map((payment, index) => (
                      <div key={payment.id} className="rounded-lg border p-3 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 font-medium">
                            <span>
                              Payment {index + 1} · {money(payment.amount)} · {payment.quantity_settled} pcs
                            </span>
                            {payment.client_order_number ? (
                              <button
                                type="button"
                                className="inline-flex"
                                title={`Open ${payment.client_order_number}`}
                                onClick={() => {
                                  const path = orderListPath(
                                    user?.role,
                                    consignment.agent_id === user?.id,
                                    payment.client_order_number!,
                                  );
                                  onOpenChange(false);
                                  navigate(path);
                                }}
                              >
                                <Badge
                                  variant="outline"
                                  className="cursor-pointer border-violet-200 bg-violet-50 text-violet-700 underline-offset-2 hover:underline"
                                >
                                  Order {payment.client_order_number}
                                </Badge>
                              </button>
                            ) : (
                              <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800">
                                Needs an order
                              </Badge>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-muted-foreground">
                              {new Date(payment.created_at).toLocaleString()} · {payment.recorded_by_name}
                            </span>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7"
                              onClick={() => generateAndOpenConsignmentPaymentPrint(consignment, payment, index)}
                            >
                              <Printer className="mr-1 h-3.5 w-3.5" />
                              Print
                            </Button>
                          </div>
                        </div>
                        <div className="mt-1 text-muted-foreground">
                          {payment.lines.map((line) => {
                            const item = consignment.items.find((entry) => entry.id === line.consignment_order_item_id);
                            return `${item?.variant_name || 'Item'} × ${line.quantity}`;
                          }).join(', ')}
                        </div>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2">
                          <StoredProofPreview url={payment.proof_url} label="Proof of payment" />
                          <StoredProofPreview url={payment.signature_url} label="Signature" />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </AccordionContent>
            </AccordionItem>
            <AccordionItem value="orders" className="border-b-0 border-t">
              <AccordionTrigger className="rounded-md hover:no-underline outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="flex items-center gap-2">
                  Order history
                  <Badge variant="secondary">{consignment.batches.length}</Badge>
                </span>
              </AccordionTrigger>
              <AccordionContent>
                {consignment.batches.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No history yet.</p>
                ) : (
                  <div className="space-y-3">
                    {consignment.batches.map((batch) => {
                      const batchItems = consignment.items.filter((item) => item.batch_id === batch.id);
                      return (
                        <div key={batch.id} className="rounded-lg border p-3 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="font-medium">
                              {batch.batch_number > 1 ? `Reorder ${batch.batch_number - 1}` : 'Initial float'} ·{' '}
                              {batch.quantity_total} pcs · {money(batch.amount_total)}
                            </div>
                            <span className="text-muted-foreground">
                              {new Date(batch.created_at).toLocaleString()} · {batch.created_by_name}
                            </span>
                          </div>
                          <div className="mt-2 space-y-1">
                            {batchItems.map((item) => (
                              <div key={item.id} className="flex justify-between gap-3">
                                <span>
                                  {item.variant_name} × {item.quantity_floated} @ {money(item.unit_price)}
                                </span>
                                <span>{money(lineAmount(item.quantity_floated, item.unit_price))}</span>
                              </div>
                            ))}
                            <div className="flex justify-between border-t pt-1 font-medium">
                              <span>Total</span>
                              <span>{money(batch.amount_total)}</span>
                            </div>
                          </div>
                          {batch.notes ? (
                            <div className="mt-2 text-muted-foreground">Notes: {batch.notes}</div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </AccordionContent>
            </AccordionItem>
          </Accordion>

          {canPay && !paySigning && !showPayForm && (
            <div className="flex justify-end">
              <Button type="button" onClick={() => setShowPayForm(true)} disabled={busy}>
                Record payment
              </Button>
            </div>
          )}

          {canPay && !paySigning && showPayForm && (
            <div className="space-y-3 rounded-lg border p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-medium">Record a payment</h3>
                  <p className="text-sm text-muted-foreground">
                    Enter what the client paid. You can cancel if you only wanted to review.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowPayForm(false)}
                  disabled={busy}
                >
                  Cancel
                </Button>
              </div>
              <div className="space-y-2">
                {consignment.items
                  .filter((item) => item.quantity_remaining > 0)
                  .map((item) => {
                    const paying = Math.min(Math.max(0, Math.floor(Number(payQty[item.id] || 0))), item.quantity_remaining);
                    const setQty = (value: number) => {
                      if (value <= 0) {
                        const next = { ...payQty };
                        delete next[item.id];
                        setPayQty(next);
                        return;
                      }
                      setPayQty({ ...payQty, [item.id]: Math.min(value, item.quantity_remaining) });
                    };
                    return (
                      <div
                        key={item.id}
                        className={`rounded-md border px-3 py-2 transition-colors ${
                          paying > 0 ? 'border-primary bg-primary/5 ring-1 ring-primary/30' : ''
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                          <div className="min-w-0 flex-1 basis-48">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge
                                className={`rounded px-1.5 py-0 text-[11px] font-semibold uppercase ${
                                  batchNumberById.get(item.batch_id) && (batchNumberById.get(item.batch_id) ?? 1) > 1
                                    ? 'border-transparent bg-violet-600 text-white hover:bg-violet-600'
                                    : 'border-transparent bg-slate-800 text-white hover:bg-slate-800'
                                }`}
                              >
                                {batchLabel(item.batch_id)}
                              </Badge>
                              <span className="text-sm font-medium break-words">{item.variant_name}</span>
                              <Badge
                                variant="outline"
                                className="rounded border-amber-300 bg-amber-100 px-1.5 py-0 text-[11px] font-semibold text-amber-900"
                              >
                                {item.quantity_remaining} left to pay
                              </Badge>
                            </div>
                            <div className="mt-0.5 text-xs text-muted-foreground">
                              {item.brand_name} · {money(item.unit_price)} each
                              {paying > 0 ? (
                                <span className="font-semibold text-primary">
                                  {' '}
                                  · {paying} × {money(item.unit_price)} = {money(lineAmount(paying, item.unit_price))}
                                </span>
                              ) : null}
                            </div>
                          </div>
                          <div className="flex w-full items-center gap-1.5 sm:w-auto">
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              className="h-9 w-9 shrink-0 sm:h-8 sm:w-8"
                              onClick={() => setQty(paying - 1)}
                              disabled={busy || paying <= 0}
                              aria-label="Decrease quantity"
                            >
                              −
                            </Button>
                            <Input
                              type="number"
                              inputMode="numeric"
                              min={0}
                              max={item.quantity_remaining}
                              placeholder="0"
                              aria-label={`Qty paid for ${item.variant_name}`}
                              className={`h-9 min-w-0 flex-1 px-1 text-center text-base font-bold tabular-nums sm:h-8 sm:w-14 sm:flex-none ${
                                paying > 0 ? 'border-primary text-primary' : ''
                              }`}
                              value={payQty[item.id] ?? ''}
                              onChange={(event) => {
                                const raw = event.target.value;
                                if (raw === '') {
                                  setQty(0);
                                  return;
                                }
                                const typed = Math.floor(Number(raw));
                                setQty(Number.isFinite(typed) ? typed : 0);
                              }}
                            />
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              className="h-9 w-9 shrink-0 sm:h-8 sm:w-8"
                              onClick={() => setQty(paying + 1)}
                              disabled={busy || paying >= item.quantity_remaining}
                              aria-label="Increase quantity"
                            >
                              +
                            </Button>
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              className="h-9 shrink-0 px-3 sm:h-8"
                              onClick={() => setQty(item.quantity_remaining)}
                              disabled={busy || paying >= item.quantity_remaining}
                            >
                              All
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
              </div>
              <div className="flex items-center justify-between rounded-md bg-primary px-3 py-2 text-primary-foreground">
                <span className="text-sm font-medium">
                  Paying {payLines.reduce((sum, line) => sum + line.quantity, 0)} pcs
                </span>
                <span className="text-base font-bold tabular-nums">{money(payAmount)}</span>
              </div>
              <MultiProofPhotoField
                label="Proof of payment"
                emptyTitle="Upload proof of payment"
                recommendedHint="Required"
                value={payPhotos}
                onChange={setPayPhotos}
                max={1}
                enableCamera
                disabled={busy}
              />
              <div className="space-y-2">
                <Label>Notes</Label>
                <Textarea value={payNotes} onChange={(event) => setPayNotes(event.target.value)} rows={2} />
              </div>
              {paySignature ? (
                <div className="space-y-2 text-center">
                  <div className="text-sm text-muted-foreground">Signature saved</div>
                  <img src={paySignature} alt="Payment signature" className="mx-auto h-24 rounded-md border bg-white" />
                </div>
              ) : null}
              <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:justify-between">
                <Button type="button" variant="outline" onClick={startPayment} disabled={busy}>
                  {paySignature ? 'Sign again' : 'Sign payment'}
                </Button>
                <Button type="button" onClick={openPaymentConfirm} disabled={busy || !paySignature}>
                  Record payment
                </Button>
              </div>
            </div>
          )}

          {paySigning && (
            <SignatureCanvas
              title="Sign this payment"
              description="Saving the signature does not record the payment yet."
              onCancel={() => setPaySigning(false)}
              onSave={(dataUrl) => {
                setPaySignature(dataUrl);
                setPaySigning(false);
              }}
            />
          )}

          {canConvert && !convertSigning && !showConvertForm && (
            <div className="flex justify-end">
              <Button type="button" onClick={() => setShowConvertForm(true)} disabled={busy}>
                Turn payment {pendingPaymentNo} into order
              </Button>
            </div>
          )}

          {canConvert && !convertSigning && showConvertForm && (
            <div className="space-y-3 rounded-lg border p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-medium">Turn payment {pendingPaymentNo} into order</h3>
                  <p className="text-sm text-muted-foreground">
                    Only the items in this payment are included. Payment is full. Stock is not deducted again.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowConvertForm(false)}
                  disabled={busy}
                >
                  Cancel
                </Button>
              </div>
              <div className="space-y-1 text-sm">
                {pendingPaymentLines.map(({ line, item }) => (
                  <div key={line.id} className="flex justify-between">
                    <span>
                      {item?.variant_name || 'Item'} × {line.quantity}
                    </span>
                    <span>{money(line.amount)}</span>
                  </div>
                ))}
                <div className="flex justify-between border-t pt-1 font-medium">
                  <span>Order total</span>
                  <span>{money(pendingPayment?.amount ?? 0)}</span>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>Payment method</Label>
                  <Select value={convertMethod} onValueChange={(value) => setConvertMethod(value as ConsignmentPaymentMethod)}>
                    <SelectTrigger>
                      <SelectValue placeholder="Bank, GCash, cash, or cheque" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="BANK_TRANSFER">Bank transfer</SelectItem>
                      <SelectItem value="GCASH">GCash</SelectItem>
                      <SelectItem value="CASH">Cash</SelectItem>
                      <SelectItem value="CHEQUE">Cheque</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {convertMethod === 'BANK_TRANSFER' && (
                  <div className="space-y-2">
                    <Label>Bank</Label>
                    <Select value={bankType} onValueChange={setBankType}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select a bank" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Unionbank">Unionbank</SelectItem>
                        <SelectItem value="BPI">BPI</SelectItem>
                        <SelectItem value="PBCOM">PBCOM</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
              <p className="text-sm text-muted-foreground">{convertHint}</p>
              <MultiProofPhotoField
                label="Order payment proof"
                emptyTitle="Upload order payment proof"
                recommendedHint="Required"
                value={convertPhotos}
                onChange={setConvertPhotos}
                max={1}
                enableCamera
                disabled={busy}
              />
              <div className="space-y-2">
                <Label>Notes</Label>
                <Textarea value={convertNotes} onChange={(event) => setConvertNotes(event.target.value)} rows={2} />
              </div>
              {convertSignature ? (
                <div className="space-y-2 text-center">
                  <div className="text-sm text-muted-foreground">Signature saved</div>
                  <img src={convertSignature} alt="Order signature" className="mx-auto h-24 rounded-md border bg-white" />
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-2">
                <Button type="button" variant="outline" onClick={startConvert} disabled={busy}>
                  {convertSignature ? 'Sign again' : 'Sign order'}
                </Button>
                <Button type="button" onClick={openConvertConfirm} disabled={busy || !convertSignature}>
                  Create order
                </Button>
              </div>
            </div>
          )}

          {convertSigning && (
            <SignatureCanvas
              title="Sign the order"
              description="Saving the signature does not create the order yet."
              onCancel={() => setConvertSigning(false)}
              onSave={(dataUrl) => {
                setConvertSignature(dataUrl);
                setConvertSigning(false);
              }}
            />
          )}

          {busy && !payConfirm && !confirmClose && !convertConfirm && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Saving
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={payConfirm}
        onOpenChange={(open) => {
          if (busy) return;
          setPayConfirm(open);
        }}
      >
        <DialogContent className="z-[80] max-w-lg max-h-[90vh] overflow-y-auto" overlayClassName="z-[70]">
          <DialogHeader>
            <DialogTitle>Are you sure you want to proceed?</DialogTitle>
            <DialogDescription>Check this payment before it is recorded.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <div className="text-muted-foreground">
              {consignment.consignment_number} · {consignment.client_name}
            </div>
            <div className="space-y-2 rounded-lg border p-3">
              {payLines.map((line) => (
                <div key={line.item.id} className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-medium">{line.item.variant_name}</div>
                    <div className="text-muted-foreground">
                      {line.quantity} × {money(line.item.unit_price)}
                    </div>
                  </div>
                  <span>{money(lineAmount(line.quantity, line.item.unit_price))}</span>
                </div>
              ))}
              <div className="flex justify-between border-t pt-2 font-medium">
                <span>Amount</span>
                <span>{money(payAmount)}</span>
              </div>
            </div>
            {payNotes ? (
              <div>
                <div className="text-muted-foreground">Notes</div>
                <div>{payNotes}</div>
              </div>
            ) : null}
            {payPhotos[0]?.previewUrl ? (
              <div className="space-y-1">
                <div className="text-muted-foreground">Proof of payment</div>
                <img
                  src={payPhotos[0].previewUrl}
                  alt="Proof of payment"
                  className="max-h-40 w-full rounded-md border bg-muted/30 object-contain"
                />
              </div>
            ) : null}
            <div className="space-y-1 text-center">
              <div className="text-muted-foreground">Signature</div>
              <img src={paySignature} alt="Payment signature" className="mx-auto h-24 rounded-md border bg-white" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setPayConfirm(false)} disabled={busy}>
              Back
            </Button>
            <Button type="button" onClick={submitPayment} disabled={busy}>
              {busy ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Recording payment
                </>
              ) : (
                'Record payment'
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={convertConfirm}
        onOpenChange={(open) => {
          if (busy) return;
          setConvertConfirm(open);
        }}
      >
        <DialogContent className="z-[80] max-w-lg max-h-[90vh] overflow-y-auto" overlayClassName="z-[70]">
          <DialogHeader>
            <DialogTitle>Are you sure you want to proceed?</DialogTitle>
            <DialogDescription>Check this order before it is created. Stock is not deducted again.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <div className="text-muted-foreground">
              {consignment.consignment_number} · {consignment.client_name}
            </div>
            <div className="space-y-2 rounded-lg border p-3">
              {pendingPaymentLines.map(({ line, item }) => (
                <div key={line.id} className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-medium">{item?.variant_name || 'Item'}</div>
                    <div className="text-muted-foreground">
                      {line.quantity} × {money(line.unit_price)}
                    </div>
                  </div>
                  <span>{money(line.amount)}</span>
                </div>
              ))}
              <div className="flex justify-between border-t pt-2 font-medium">
                <span>Order total</span>
                <span>{money(pendingPayment?.amount ?? 0)}</span>
              </div>
            </div>
            <div>
              <div className="text-muted-foreground">Payment</div>
              <div className="font-medium">
                {convertMethod === 'BANK_TRANSFER'
                  ? `Bank transfer · ${bankType}`
                  : convertMethod === 'GCASH'
                    ? 'GCash'
                    : convertMethod === 'CASH'
                      ? 'Cash'
                      : convertMethod === 'CHEQUE'
                        ? 'Cheque'
                        : 'Full'}
              </div>
              <p className="mt-1 text-muted-foreground">{convertHint}</p>
            </div>
            {convertNotes ? (
              <div>
                <div className="text-muted-foreground">Notes</div>
                <div>{convertNotes}</div>
              </div>
            ) : null}
            {convertPhotos[0]?.previewUrl ? (
              <div className="space-y-1">
                <div className="text-muted-foreground">Proof of payment</div>
                <img
                  src={convertPhotos[0].previewUrl}
                  alt="Order payment proof"
                  className="max-h-40 w-full rounded-md border bg-muted/30 object-contain"
                />
              </div>
            ) : null}
            <div className="space-y-1 text-center">
              <div className="text-muted-foreground">Signature</div>
              <img src={convertSignature} alt="Order signature" className="mx-auto h-24 rounded-md border bg-white" />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setConvertConfirm(false)} disabled={busy}>
              Back
            </Button>
            <Button type="button" onClick={submitConvert} disabled={busy}>
              {busy ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Creating order
                </>
              ) : (
                'Create order'
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={confirmClose}
        onOpenChange={(open) => {
          if (busy) return;
          setConfirmClose(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Are you sure you want to proceed?</AlertDialogTitle>
            <AlertDialogDescription>
              {closeReturnsStock
                ? `${consignment.quantity_remaining} unpaid pieces go back to ${consignment.agent_name}'s inventory. `
                : 'Everything is paid, so nothing goes back to inventory. '}
              Once closed, no more payments or reorders can be added.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep it open</AlertDialogCancel>
            <AlertDialogAction onClick={submitClose} disabled={busy}>
              {busy ? 'Closing consignment' : closeReturnsStock ? 'Close and return unpaid stock' : 'Close consignment'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ReorderConsignmentDialog
        consignment={consignment}
        open={showReorder}
        onOpenChange={setShowReorder}
        onDone={onChanged}
      />
    </>
  );
}

function StoredProofPreview({ url, label }: { url: string; label: string }) {
  const [fullOpen, setFullOpen] = useState(false);
  const isPdf = paymentProofPathIsPdf(url);

  return (
    <>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <Label className="text-xs text-muted-foreground">{label}</Label>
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
          maxImageHeightClass="max-h-[200px]"
          onImageClick={!isPdf ? () => setFullOpen(true) : undefined}
        />
      </div>
      <Dialog open={fullOpen} onOpenChange={setFullOpen}>
        <DialogContent className="max-w-4xl w-[95vw] z-[80]">
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
          </DialogHeader>
          <div className="rounded-md border bg-muted/20 overflow-auto max-h-[80vh] flex items-center justify-center p-2">
            <img src={url} alt={label} className="max-w-full max-h-[75vh] w-auto h-auto object-contain" />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
