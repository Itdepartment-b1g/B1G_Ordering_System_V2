import { supabase } from '@/lib/supabase';
import type {
  ConsignmentCreateItem,
  ConsignmentOrder,
  ConsignmentPaymentMethod,
  ConsignmentPricingStrategy,
} from './types';

type RpcResult = { success?: boolean; message?: string; data?: Record<string, unknown> };

function asNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function rpcMessage(data: RpcResult | null, error: { message?: string } | null): string {
  if (error?.message) return error.message;
  if (data && data.success === false) return data.message || 'Request failed';
  return '';
}

async function callRpc(name: string, args: Record<string, unknown>): Promise<RpcResult> {
  const { data, error } = await supabase.rpc(name, args);
  const parsed = typeof data === 'string' ? JSON.parse(data) : data;
  const result = (parsed || null) as RpcResult | null;
  const message = rpcMessage(result, error);
  if (error || result?.success === false) {
    throw new Error(message || 'Request failed');
  }
  return result || { success: true };
}

export function money(value: number): string {
  return `₱${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function lineAmount(quantity: number, unitPrice: number): number {
  return Math.round(quantity * unitPrice * 100) / 100;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(',');
  const mime = header.match(/:(.*?);/)?.[1] || 'image/png';
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function uploadConsignmentFile(
  companyId: string,
  folder: string,
  file: Blob,
  extension: string,
  contentType: string
): Promise<string> {
  const safeExt = extension.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) || 'bin';
  const path = `${companyId}/${folder}/${Date.now()}.${safeExt}`;
  const { error } = await supabase.storage.from('consignment-files').upload(path, file, {
    contentType,
    upsert: false,
  });
  if (error) throw new Error(error.message || 'Upload failed');

  const { data, error: urlError } = await supabase.storage
    .from('consignment-files')
    .createSignedUrl(path, 31536000);
  if (urlError || !data?.signedUrl) throw new Error('Could not open the uploaded file');
  return data.signedUrl;
}

export async function uploadConsignmentSignature(companyId: string, dataUrl: string): Promise<string> {
  return uploadConsignmentFile(companyId, 'signatures', dataUrlToBlob(dataUrl), 'png', 'image/png');
}

export async function fetchCompanyAccountType(companyId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('companies')
    .select('company_account_type')
    .eq('id', companyId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.company_account_type ?? null;
}

export async function fetchMyConsignmentClients(agentId: string) {
  const { data, error } = await supabase
    .from('clients')
    .select('id, name, company, email')
    .eq('agent_id', agentId)
    .eq('status', 'active')
    .eq('approval_status', 'approved')
    .eq('account_type', 'Standard Accounts')
    .order('name');
  if (error) throw new Error(error.message);
  return (data || []) as Array<{ id: string; name: string; company: string | null; email: string | null }>;
}

function mapOrder(row: any): ConsignmentOrder {
  const items = Array.isArray(row.items) ? row.items : [];
  const payments = Array.isArray(row.payments) ? row.payments : [];
  const batches = Array.isArray(row.batches) ? row.batches : [];
  return {
    ...row,
    quantity_floated: asNumber(row.quantity_floated),
    quantity_paid: asNumber(row.quantity_paid),
    quantity_remaining: asNumber(row.quantity_remaining),
    quantity_returned: asNumber(row.quantity_returned),
    amount_total: asNumber(row.amount_total),
    amount_paid: asNumber(row.amount_paid),
    amount_remaining: asNumber(row.amount_remaining),
    batches: batches
      .map((batch: any) => ({
        ...batch,
        batch_number: asNumber(batch.batch_number),
        quantity_total: asNumber(batch.quantity_total),
        amount_total: asNumber(batch.amount_total),
      }))
      .sort((a: { batch_number: number }, b: { batch_number: number }) => a.batch_number - b.batch_number),
    items: items.map((item: any) => ({
      ...item,
      quantity_floated: asNumber(item.quantity_floated),
      quantity_paid: asNumber(item.quantity_paid),
      quantity_remaining: asNumber(item.quantity_remaining),
      quantity_returned: asNumber(item.quantity_returned),
      unit_price: asNumber(item.unit_price),
      selling_price: asNumber(item.selling_price),
      dsp_price: asNumber(item.dsp_price),
      rsp_price: asNumber(item.rsp_price),
    })),
    payments: payments
      .map((payment: any) => ({
        ...payment,
        amount: asNumber(payment.amount),
        quantity_settled: asNumber(payment.quantity_settled),
        lines: (Array.isArray(payment.lines) ? payment.lines : []).map((line: any) => ({
          ...line,
          quantity: asNumber(line.quantity),
          unit_price: asNumber(line.unit_price),
          amount: asNumber(line.amount),
        })),
      }))
      .sort((a: { created_at: string }, b: { created_at: string }) => a.created_at.localeCompare(b.created_at)),
  };
}

export async function fetchConsignments(): Promise<ConsignmentOrder[]> {
  const { data, error } = await supabase
    .from('consignment_orders')
    .select(`
      *,
      items:consignment_order_items(*),
      batches:consignment_batches(*),
      payments:consignment_payments(
        *,
        lines:consignment_payment_items(*)
      )
    `)
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data || []).map(mapOrder);
}

export async function createConsignment(input: {
  clientId: string;
  items: ConsignmentCreateItem[];
  orderDate: string;
  pricingStrategy: ConsignmentPricingStrategy;
  notes: string;
  signatureUrl: string;
}) {
  return callRpc('create_consignment_order', {
    p_client_id: input.clientId,
    p_items: input.items.map((item) => ({
      variant_id: item.variant_id,
      quantity: item.quantity,
      unit_price: item.unit_price,
    })),
    p_order_date: input.orderDate,
    p_pricing_strategy: input.pricingStrategy,
    p_notes: input.notes || null,
    p_signature_url: input.signatureUrl,
  });
}

export async function recordConsignmentPayment(input: {
  consignmentId: string;
  items: Array<{ consignment_order_item_id: string; quantity: number }>;
  amount: number;
  proofUrl: string;
  signatureUrl: string;
  notes: string;
}) {
  return callRpc('record_consignment_payment', {
    p_consignment_id: input.consignmentId,
    p_items: input.items,
    p_amount: input.amount,
    p_proof_url: input.proofUrl,
    p_signature_url: input.signatureUrl,
    p_notes: input.notes || null,
  });
}

export async function closeConsignment(consignmentId: string) {
  return callRpc('close_consignment', { p_consignment_id: consignmentId });
}

export async function reorderConsignment(input: {
  consignmentId: string;
  items: Array<{ variant_id: string; quantity: number; unit_price: number }>;
  notes: string;
  signatureUrl: string;
}) {
  return callRpc('reorder_consignment', {
    p_consignment_id: input.consignmentId,
    p_items: input.items,
    p_notes: input.notes || null,
    p_signature_url: input.signatureUrl,
  });
}

export async function convertConsignmentPayment(input: {
  paymentId: string;
  paymentMethod: ConsignmentPaymentMethod;
  bankType: string | null;
  proofUrl: string;
  signatureUrl: string;
  notes: string;
}) {
  return callRpc('convert_consignment_payment_to_order', {
    p_payment_id: input.paymentId,
    p_payment_method: input.paymentMethod,
    p_bank_type: input.bankType,
    p_payment_proof_url: input.proofUrl,
    p_signature_url: input.signatureUrl,
    p_notes: input.notes || null,
  });
}
