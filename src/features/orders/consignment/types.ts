export type ConsignmentStatus = 'open' | 'partial' | 'settled' | 'closed' | 'converted';

export type ConsignmentPricingStrategy = 'rsp' | 'dsp' | 'special';

export type ConsignmentPaymentMethod = 'GCASH' | 'BANK_TRANSFER' | 'CASH' | 'CHEQUE';

export interface ConsignmentOrderItem {
  id: string;
  consignment_order_id: string;
  variant_id: string;
  variant_name: string;
  brand_name: string;
  variant_type: string | null;
  quantity_floated: number;
  quantity_paid: number;
  quantity_remaining: number;
  quantity_returned: number;
  unit_price: number;
  selling_price: number;
  dsp_price: number;
  rsp_price: number;
}

export interface ConsignmentPaymentItem {
  id: string;
  payment_id: string;
  consignment_order_item_id: string;
  variant_id: string;
  quantity: number;
  unit_price: number;
  amount: number;
}

export interface ConsignmentPayment {
  id: string;
  consignment_order_id: string;
  amount: number;
  quantity_settled: number;
  proof_url: string;
  signature_url: string;
  notes: string | null;
  recorded_by: string;
  recorded_by_name: string;
  created_at: string;
  lines: ConsignmentPaymentItem[];
}

export interface ConsignmentOrder {
  id: string;
  company_id: string;
  consignment_number: string;
  agent_id: string;
  agent_name: string;
  agent_role: string;
  client_id: string;
  client_name: string;
  order_date: string;
  pricing_strategy: ConsignmentPricingStrategy;
  status: ConsignmentStatus;
  notes: string | null;
  signature_url: string | null;
  quantity_floated: number;
  quantity_paid: number;
  quantity_remaining: number;
  quantity_returned: number;
  amount_total: number;
  amount_paid: number;
  amount_remaining: number;
  client_order_id: string | null;
  client_order_number: string | null;
  closed_at: string | null;
  converted_at: string | null;
  created_by: string;
  created_at: string;
  items: ConsignmentOrderItem[];
  payments: ConsignmentPayment[];
  order_number?: string | null;
}

export interface ConsignmentCreateItem {
  variant_id: string;
  quantity: number;
  unit_price: number;
  variant_name: string;
  brand_name: string;
}
