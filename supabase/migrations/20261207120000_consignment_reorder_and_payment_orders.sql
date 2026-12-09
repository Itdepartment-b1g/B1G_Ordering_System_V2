-- Consignment v2
--   * Every payment becomes its own client order (ORD). No second stock deduction.
--   * A new payment is blocked until the previous payment is turned into an ORD.
--   * Reorder: the client orders again on the same consignment. Each reorder is a batch
--     with its own price snapshot, history, and timeline entry.
--   * Close: creator only, blocked while a payment has no ORD, returns unpaid float.
--     A closed consignment accepts no more payments or reorders.
--   * The consignment itself no longer becomes an order. Statuses: open, partial, settled, closed.

-- ---------------------------------------------------------------------------
-- Batches (batch 1 = the original float, batch 2+ = reorders)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.consignment_batches (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  consignment_order_id uuid NOT NULL REFERENCES public.consignment_orders(id) ON DELETE CASCADE,
  batch_number integer NOT NULL,
  pricing_strategy text NOT NULL,
  notes text,
  signature_url text,
  quantity_total integer NOT NULL DEFAULT 0,
  amount_total numeric(12,2) NOT NULL DEFAULT 0,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT consignment_batches_number_unique UNIQUE (consignment_order_id, batch_number),
  CONSTRAINT consignment_batches_number_check CHECK (batch_number >= 1)
);

CREATE INDEX IF NOT EXISTS idx_consignment_batches_order
  ON public.consignment_batches (consignment_order_id, batch_number);

ALTER TABLE public.consignment_order_items
  ADD COLUMN IF NOT EXISTS batch_id uuid REFERENCES public.consignment_batches(id) ON DELETE RESTRICT;

-- Backfill batch 1 for any consignment that already exists.
INSERT INTO public.consignment_batches (
  company_id,
  consignment_order_id,
  batch_number,
  pricing_strategy,
  notes,
  signature_url,
  quantity_total,
  amount_total,
  created_by,
  created_by_name,
  created_at
)
SELECT
  o.company_id,
  o.id,
  1,
  o.pricing_strategy,
  o.notes,
  o.signature_url,
  o.quantity_floated,
  o.amount_total,
  o.created_by,
  o.agent_name,
  o.created_at
FROM public.consignment_orders o
WHERE NOT EXISTS (
  SELECT 1 FROM public.consignment_batches b WHERE b.consignment_order_id = o.id
);

UPDATE public.consignment_order_items i
SET batch_id = b.id
FROM public.consignment_batches b
WHERE i.batch_id IS NULL
  AND b.consignment_order_id = i.consignment_order_id
  AND b.batch_number = 1;

ALTER TABLE public.consignment_order_items
  ALTER COLUMN batch_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_consignment_order_items_batch
  ON public.consignment_order_items (batch_id);

-- ---------------------------------------------------------------------------
-- Payments carry their own ORD
-- ---------------------------------------------------------------------------
ALTER TABLE public.consignment_payments
  ADD COLUMN IF NOT EXISTS client_order_id uuid REFERENCES public.client_orders(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS client_order_number text,
  ADD COLUMN IF NOT EXISTS converted_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_consignment_payments_client_order
  ON public.consignment_payments (client_order_id);

-- Carry old whole-consignment conversions onto their payments, then drop the old columns.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'consignment_orders'
      AND column_name = 'client_order_id'
  ) THEN
    UPDATE public.consignment_payments p
    SET
      client_order_id = o.client_order_id,
      client_order_number = o.client_order_number,
      converted_at = o.converted_at
    FROM public.consignment_orders o
    WHERE o.id = p.consignment_order_id
      AND o.client_order_id IS NOT NULL
      AND p.client_order_id IS NULL;
  END IF;
END $$;

UPDATE public.consignment_orders
SET status = 'closed'
WHERE status = 'converted';

ALTER TABLE public.consignment_orders
  DROP CONSTRAINT IF EXISTS consignment_orders_status_check;

ALTER TABLE public.consignment_orders
  ADD CONSTRAINT consignment_orders_status_check CHECK (
    status = ANY (ARRAY['open'::text, 'partial'::text, 'settled'::text, 'closed'::text])
  );

ALTER TABLE public.consignment_orders
  DROP COLUMN IF EXISTS client_order_id,
  DROP COLUMN IF EXISTS client_order_number,
  DROP COLUMN IF EXISTS converted_at;

COMMENT ON TABLE public.consignment_orders IS
  'Standard Accounts consignment. Floating stock already left agent inventory. Each payment becomes its own client order.';

-- ---------------------------------------------------------------------------
-- RLS for batches
-- ---------------------------------------------------------------------------
ALTER TABLE public.consignment_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Consignment batches: select visible" ON public.consignment_batches;
CREATE POLICY "Consignment batches: select visible"
  ON public.consignment_batches FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.consignment_orders o
      WHERE o.id = consignment_order_id
        AND public.can_view_consignment(o.company_id, o.agent_id)
    )
  );

GRANT SELECT ON public.consignment_batches TO authenticated;

-- ---------------------------------------------------------------------------
-- Internal: price, deduct, and insert the items of one batch.
-- Used by create and reorder so both follow the same rules.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.consignment_add_batch_items(
  p_consignment_id uuid,
  p_batch_id uuid,
  p_items jsonb,
  p_user_id uuid,
  p_note text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_header public.consignment_orders%ROWTYPE;
  v_item jsonb;
  v_variant_id uuid;
  v_qty integer;
  v_submitted_price numeric(12,2);
  v_unit numeric(12,2);
  v_stock integer;
  v_dsp numeric(12,2);
  v_rsp numeric(12,2);
  v_selling numeric(12,2);
  v_variant_name text;
  v_brand_name text;
  v_variant_type text;
  v_line_count integer := 0;
  v_batch_qty integer := 0;
  v_batch_amount numeric(12,2) := 0;
BEGIN
  SELECT * INTO v_header
  FROM public.consignment_orders
  WHERE id = p_consignment_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Consignment not found';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Add at least one item';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    v_variant_id := (v_item->>'variant_id')::uuid;
    v_qty := (v_item->>'quantity')::integer;
    v_submitted_price := COALESCE((v_item->>'unit_price')::numeric, 0);

    IF v_variant_id IS NULL OR v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Each item needs a variant and a quantity';
    END IF;

    SELECT
      ai.stock,
      COALESCE(ai.dsp_price, 0),
      COALESCE(ai.rsp_price, 0),
      COALESCE(mi.selling_price, 0),
      v.name,
      COALESCE(b.name, 'Brand'),
      v.variant_type
    INTO
      v_stock,
      v_dsp,
      v_rsp,
      v_selling,
      v_variant_name,
      v_brand_name,
      v_variant_type
    FROM public.agent_inventory ai
    JOIN public.variants v ON v.id = ai.variant_id
    LEFT JOIN public.brands b ON b.id = v.brand_id
    LEFT JOIN public.main_inventory mi
      ON mi.variant_id = ai.variant_id
     AND mi.company_id = ai.company_id
    WHERE ai.agent_id = p_user_id
      AND ai.variant_id = v_variant_id
      AND ai.company_id = v_header.company_id
    FOR UPDATE OF ai;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'That item is not in your inventory';
    END IF;

    IF v_stock < v_qty THEN
      RAISE EXCEPTION 'Not enough stock for %. Available: %, requested: %', v_variant_name, v_stock, v_qty;
    END IF;

    IF v_header.pricing_strategy = 'dsp' THEN
      v_unit := CASE WHEN v_dsp > 0 THEN v_dsp WHEN v_selling > 0 THEN v_selling ELSE 0 END;
    ELSIF v_header.pricing_strategy = 'rsp' THEN
      v_unit := CASE WHEN v_rsp > 0 THEN v_rsp WHEN v_selling > 0 THEN v_selling ELSE 0 END;
    ELSE
      v_unit := round(v_submitted_price, 2);
    END IF;

    IF v_unit IS NULL OR v_unit <= 0 THEN
      RAISE EXCEPTION 'No price for % under the selected pricing strategy', v_variant_name;
    END IF;

    IF v_header.pricing_strategy <> 'special' AND abs(round(v_submitted_price, 2) - v_unit) > 0.01 THEN
      RAISE EXCEPTION 'Price for % changed. Close this form and start again.', v_variant_name;
    END IF;

    INSERT INTO public.consignment_order_items (
      company_id,
      consignment_order_id,
      batch_id,
      variant_id,
      variant_name,
      brand_name,
      variant_type,
      quantity_floated,
      quantity_paid,
      quantity_remaining,
      unit_price,
      selling_price,
      dsp_price,
      rsp_price
    ) VALUES (
      v_header.company_id,
      v_header.id,
      p_batch_id,
      v_variant_id,
      v_variant_name,
      v_brand_name,
      v_variant_type,
      v_qty,
      0,
      v_qty,
      v_unit,
      COALESCE(v_selling, 0),
      COALESCE(v_dsp, 0),
      COALESCE(v_rsp, 0)
    );

    UPDATE public.agent_inventory
    SET stock = stock - v_qty, updated_at = now()
    WHERE agent_id = p_user_id
      AND variant_id = v_variant_id
      AND company_id = v_header.company_id;

    INSERT INTO public.inventory_transactions (
      company_id,
      variant_id,
      transaction_type,
      quantity,
      from_location,
      to_location,
      reference_type,
      reference_id,
      performed_by,
      notes,
      created_at
    ) VALUES (
      v_header.company_id,
      v_variant_id,
      'consignment_issued',
      v_qty,
      'agent_inventory:' || p_user_id::text,
      'client_consignment',
      'consignment',
      v_header.id,
      p_user_id,
      p_note,
      now()
    );

    v_line_count := v_line_count + 1;
    v_batch_qty := v_batch_qty + v_qty;
    v_batch_amount := v_batch_amount + round(v_qty * v_unit, 2);
  END LOOP;

  UPDATE public.consignment_batches
  SET quantity_total = v_batch_qty, amount_total = v_batch_amount
  WHERE id = p_batch_id;

  RETURN v_line_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- Create
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_consignment_order(
  p_client_id uuid,
  p_items jsonb,
  p_order_date date,
  p_pricing_strategy text,
  p_notes text,
  p_signature_url text
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_user_id uuid;
  v_company_id uuid;
  v_role text;
  v_agent_name text;
  v_client_name text;
  v_client_account text;
  v_client_company uuid;
  v_number text;
  v_id uuid;
  v_batch_id uuid;
  v_line_count integer := 0;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT company_id, role, COALESCE(full_name, email, 'User')
  INTO v_company_id, v_role, v_agent_name
  FROM public.profiles
  WHERE id = v_user_id;

  IF v_company_id IS NULL THEN
    RAISE EXCEPTION 'Company not found for this user';
  END IF;

  IF v_role NOT IN ('mobile_sales', 'sales_agent', 'team_leader') THEN
    RAISE EXCEPTION 'Only an agent or team leader can create a consignment';
  END IF;

  PERFORM public.assert_standard_accounts_company(v_company_id);

  IF p_signature_url IS NULL OR btrim(p_signature_url) = '' THEN
    RAISE EXCEPTION 'Signature is required';
  END IF;

  IF p_pricing_strategy NOT IN ('rsp', 'dsp', 'special') THEN
    RAISE EXCEPTION 'Select a pricing strategy';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Add at least one item';
  END IF;

  SELECT name, account_type, company_id
  INTO v_client_name, v_client_account, v_client_company
  FROM public.clients
  WHERE id = p_client_id;

  IF v_client_company IS DISTINCT FROM v_company_id THEN
    RAISE EXCEPTION 'Client not found';
  END IF;

  IF v_client_account IS DISTINCT FROM 'Standard Accounts' THEN
    RAISE EXCEPTION 'Consignment clients must be Standard Accounts';
  END IF;

  v_number := public.generate_consignment_number(v_company_id);

  INSERT INTO public.consignment_orders (
    company_id,
    consignment_number,
    agent_id,
    agent_name,
    agent_role,
    client_id,
    client_name,
    order_date,
    pricing_strategy,
    status,
    notes,
    signature_url,
    created_by
  ) VALUES (
    v_company_id,
    v_number,
    v_user_id,
    v_agent_name,
    v_role,
    p_client_id,
    COALESCE(v_client_name, 'Client'),
    COALESCE(p_order_date, CURRENT_DATE),
    p_pricing_strategy,
    'open',
    NULLIF(btrim(COALESCE(p_notes, '')), ''),
    p_signature_url,
    v_user_id
  )
  RETURNING id INTO v_id;

  INSERT INTO public.consignment_batches (
    company_id,
    consignment_order_id,
    batch_number,
    pricing_strategy,
    notes,
    signature_url,
    created_by,
    created_by_name
  ) VALUES (
    v_company_id,
    v_id,
    1,
    p_pricing_strategy,
    NULLIF(btrim(COALESCE(p_notes, '')), ''),
    p_signature_url,
    v_user_id,
    v_agent_name
  )
  RETURNING id INTO v_batch_id;

  v_line_count := public.consignment_add_batch_items(
    v_id,
    v_batch_id,
    p_items,
    v_user_id,
    'Consignment ' || v_number || ' — ' || COALESCE(v_client_name, 'Client')
  );

  PERFORM public.consignment_refresh_totals(v_id);

  RETURN json_build_object(
    'success', true,
    'message', 'Consignment created',
    'data', json_build_object(
      'id', v_id,
      'consignment_number', v_number,
      'item_count', v_line_count
    )
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN json_build_object('success', false, 'message', SQLERRM);
END;
$$;

-- ---------------------------------------------------------------------------
-- Reorder: only the creator. Stock leaves the creator's inventory now.
-- Prices are the current prices under the consignment's pricing strategy, saved on the batch.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reorder_consignment(
  p_consignment_id uuid,
  p_items jsonb,
  p_notes text,
  p_signature_url text
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_header public.consignment_orders%ROWTYPE;
  v_user_id uuid;
  v_user_name text;
  v_batch_id uuid;
  v_batch_number integer;
  v_line_count integer;
  v_batch_amount numeric(12,2);
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_header
  FROM public.consignment_orders
  WHERE id = p_consignment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Consignment not found';
  END IF;

  PERFORM public.assert_standard_accounts_company(v_header.company_id);

  IF v_header.company_id IS DISTINCT FROM public.get_auth_company_id() THEN
    RAISE EXCEPTION 'Consignment not found';
  END IF;

  IF v_header.created_by IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'Only the person who created this consignment can reorder';
  END IF;

  IF v_header.status NOT IN ('open', 'partial', 'settled') THEN
    RAISE EXCEPTION 'A closed consignment cannot be reordered';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.consignment_payments
    WHERE consignment_order_id = v_header.id
  ) THEN
    RAISE EXCEPTION 'Record at least one payment before reordering';
  END IF;

  IF p_signature_url IS NULL OR btrim(p_signature_url) = '' THEN
    RAISE EXCEPTION 'Signature is required';
  END IF;

  SELECT COALESCE(full_name, email, 'User')
  INTO v_user_name
  FROM public.profiles
  WHERE id = v_user_id;

  SELECT COALESCE(MAX(batch_number), 0) + 1
  INTO v_batch_number
  FROM public.consignment_batches
  WHERE consignment_order_id = v_header.id;

  INSERT INTO public.consignment_batches (
    company_id,
    consignment_order_id,
    batch_number,
    pricing_strategy,
    notes,
    signature_url,
    created_by,
    created_by_name
  ) VALUES (
    v_header.company_id,
    v_header.id,
    v_batch_number,
    v_header.pricing_strategy,
    NULLIF(btrim(COALESCE(p_notes, '')), ''),
    p_signature_url,
    v_user_id,
    v_user_name
  )
  RETURNING id INTO v_batch_id;

  v_line_count := public.consignment_add_batch_items(
    v_header.id,
    v_batch_id,
    p_items,
    v_user_id,
    'Consignment ' || v_header.consignment_number || ' reorder ' || (v_batch_number - 1)::text
      || ' — ' || v_header.client_name
  );

  PERFORM public.consignment_refresh_totals(v_header.id);

  UPDATE public.consignment_orders
  SET
    status = CASE
      WHEN quantity_remaining = 0 AND amount_remaining = 0 AND quantity_paid > 0 THEN 'settled'
      WHEN quantity_paid > 0 THEN 'partial'
      ELSE 'open'
    END,
    updated_at = now()
  WHERE id = v_header.id;

  SELECT amount_total INTO v_batch_amount
  FROM public.consignment_batches
  WHERE id = v_batch_id;

  RETURN json_build_object(
    'success', true,
    'message', 'Reorder added to the consignment',
    'data', json_build_object(
      'batch_id', v_batch_id,
      'batch_number', v_batch_number,
      'item_count', v_line_count,
      'amount', v_batch_amount
    )
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN json_build_object('success', false, 'message', SQLERRM);
END;
$$;

-- ---------------------------------------------------------------------------
-- Payment: blocked until the previous payment is an ORD.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_consignment_payment(
  p_consignment_id uuid,
  p_items jsonb,
  p_amount numeric,
  p_proof_url text,
  p_signature_url text,
  p_notes text
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_header public.consignment_orders%ROWTYPE;
  v_user_id uuid;
  v_recorder_name text;
  v_item jsonb;
  v_line public.consignment_order_items%ROWTYPE;
  v_qty integer;
  v_line_amount numeric(12,2);
  v_expected numeric(12,2) := 0;
  v_qty_total integer := 0;
  v_payment_id uuid;
  v_seen uuid[] := ARRAY[]::uuid[];
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_header
  FROM public.consignment_orders
  WHERE id = p_consignment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Consignment not found';
  END IF;

  PERFORM public.assert_standard_accounts_company(v_header.company_id);

  IF NOT public.can_manage_consignment(v_header.company_id, v_header.agent_id) THEN
    RAISE EXCEPTION 'You cannot record a payment on this consignment';
  END IF;

  IF v_header.status NOT IN ('open', 'partial') THEN
    RAISE EXCEPTION 'Payments are only allowed while the consignment is open or partial';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.consignment_payments
    WHERE consignment_order_id = v_header.id
      AND client_order_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Turn the last payment into an order before recording another payment';
  END IF;

  IF p_proof_url IS NULL OR btrim(p_proof_url) = '' THEN
    RAISE EXCEPTION 'Upload the proof of payment';
  END IF;

  IF p_signature_url IS NULL OR btrim(p_signature_url) = '' THEN
    RAISE EXCEPTION 'Signature is required';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Select the items this payment covers';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantity')::integer;
    IF v_qty IS NULL OR v_qty <= 0 THEN
      CONTINUE;
    END IF;

    SELECT * INTO v_line
    FROM public.consignment_order_items
    WHERE id = (v_item->>'consignment_order_item_id')::uuid
      AND consignment_order_id = v_header.id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Payment item is not on this consignment';
    END IF;

    IF v_line.id = ANY (v_seen) THEN
      RAISE EXCEPTION 'Each item can only be paid once in the same payment';
    END IF;
    v_seen := v_seen || v_line.id;

    IF v_qty > v_line.quantity_remaining THEN
      RAISE EXCEPTION 'Payment quantity for % is higher than the remaining float', v_line.variant_name;
    END IF;

    v_line_amount := round(v_qty * v_line.unit_price, 2);
    v_expected := v_expected + v_line_amount;
    v_qty_total := v_qty_total + v_qty;
  END LOOP;

  IF v_qty_total <= 0 THEN
    RAISE EXCEPTION 'Enter the quantity paid for at least one item';
  END IF;

  IF abs(COALESCE(p_amount, 0) - v_expected) > 0.01 THEN
    RAISE EXCEPTION 'Payment amount must equal the selected items (expected %)', v_expected;
  END IF;

  SELECT COALESCE(full_name, email, 'User')
  INTO v_recorder_name
  FROM public.profiles
  WHERE id = v_user_id;

  INSERT INTO public.consignment_payments (
    company_id,
    consignment_order_id,
    amount,
    quantity_settled,
    proof_url,
    signature_url,
    notes,
    recorded_by,
    recorded_by_name
  ) VALUES (
    v_header.company_id,
    v_header.id,
    v_expected,
    v_qty_total,
    p_proof_url,
    p_signature_url,
    NULLIF(btrim(COALESCE(p_notes, '')), ''),
    v_user_id,
    v_recorder_name
  )
  RETURNING id INTO v_payment_id;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantity')::integer;
    IF v_qty IS NULL OR v_qty <= 0 THEN
      CONTINUE;
    END IF;

    SELECT * INTO v_line
    FROM public.consignment_order_items
    WHERE id = (v_item->>'consignment_order_item_id')::uuid
      AND consignment_order_id = v_header.id
    FOR UPDATE;

    v_line_amount := round(v_qty * v_line.unit_price, 2);

    UPDATE public.consignment_order_items
    SET
      quantity_paid = quantity_paid + v_qty,
      quantity_remaining = quantity_remaining - v_qty
    WHERE id = v_line.id;

    INSERT INTO public.consignment_payment_items (
      company_id,
      payment_id,
      consignment_order_item_id,
      variant_id,
      quantity,
      unit_price,
      amount
    ) VALUES (
      v_header.company_id,
      v_payment_id,
      v_line.id,
      v_line.variant_id,
      v_qty,
      v_line.unit_price,
      v_line_amount
    );
  END LOOP;

  PERFORM public.consignment_refresh_totals(v_header.id);

  UPDATE public.consignment_orders
  SET
    status = CASE
      WHEN quantity_remaining = 0 AND amount_remaining = 0 AND quantity_paid > 0 THEN 'settled'
      WHEN quantity_paid > 0 THEN 'partial'
      ELSE 'open'
    END,
    updated_at = now()
  WHERE id = v_header.id;

  RETURN json_build_object(
    'success', true,
    'message', 'Payment recorded',
    'data', json_build_object('payment_id', v_payment_id, 'amount', v_expected)
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN json_build_object('success', false, 'message', SQLERRM);
END;
$$;

-- ---------------------------------------------------------------------------
-- Close: creator only. Blocked while a payment has no ORD. Returns unpaid float.
-- Works at 0 float too, as a plain finish.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.close_consignment(p_consignment_id uuid)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_header public.consignment_orders%ROWTYPE;
  v_line public.consignment_order_items%ROWTYPE;
  v_user_id uuid;
  v_returned integer := 0;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT * INTO v_header
  FROM public.consignment_orders
  WHERE id = p_consignment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Consignment not found';
  END IF;

  PERFORM public.assert_standard_accounts_company(v_header.company_id);

  IF v_header.company_id IS DISTINCT FROM public.get_auth_company_id() THEN
    RAISE EXCEPTION 'Consignment not found';
  END IF;

  IF v_header.created_by IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'Only the person who created this consignment can close it';
  END IF;

  IF v_header.status NOT IN ('open', 'partial', 'settled') THEN
    RAISE EXCEPTION 'This consignment is already closed';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.consignment_payments
    WHERE consignment_order_id = v_header.id
      AND client_order_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Turn every payment into an order before closing';
  END IF;

  FOR v_line IN
    SELECT *
    FROM public.consignment_order_items
    WHERE consignment_order_id = v_header.id
      AND quantity_remaining > 0
    FOR UPDATE
  LOOP
    UPDATE public.agent_inventory
    SET stock = stock + v_line.quantity_remaining, updated_at = now()
    WHERE agent_id = v_header.agent_id
      AND variant_id = v_line.variant_id
      AND company_id = v_header.company_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Agent inventory row is missing for %', v_line.variant_name;
    END IF;

    INSERT INTO public.inventory_transactions (
      company_id,
      variant_id,
      transaction_type,
      quantity,
      from_location,
      to_location,
      reference_type,
      reference_id,
      performed_by,
      notes,
      created_at
    ) VALUES (
      v_header.company_id,
      v_line.variant_id,
      'consignment_returned',
      v_line.quantity_remaining,
      'client_consignment',
      'agent_inventory:' || v_header.agent_id::text,
      'consignment',
      v_header.id,
      v_user_id,
      'Closed consignment ' || v_header.consignment_number || ' — unpaid float returned',
      now()
    );

    UPDATE public.consignment_order_items
    SET
      quantity_returned = quantity_returned + quantity_remaining,
      quantity_remaining = 0
    WHERE id = v_line.id;

    v_returned := v_returned + v_line.quantity_remaining;
  END LOOP;

  PERFORM public.consignment_refresh_totals(v_header.id);

  UPDATE public.consignment_orders
  SET
    status = 'closed',
    closed_at = now(),
    updated_at = now()
  WHERE id = v_header.id;

  RETURN json_build_object(
    'success', true,
    'message', CASE WHEN v_returned > 0 THEN 'Unpaid quantity returned to inventory' ELSE 'Consignment closed' END,
    'data', json_build_object('quantity_returned', v_returned)
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN json_build_object('success', false, 'message', SQLERRM);
END;
$$;

-- ---------------------------------------------------------------------------
-- Turn ONE payment into a client order. No second stock deduction.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.convert_consignment_to_client_order(uuid, text, text, text, text, text);

CREATE OR REPLACE FUNCTION public.convert_consignment_payment_to_order(
  p_payment_id uuid,
  p_payment_method text,
  p_bank_type text,
  p_payment_proof_url text,
  p_signature_url text,
  p_notes text
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_pay public.consignment_payments%ROWTYPE;
  v_header public.consignment_orders%ROWTYPE;
  v_line record;
  v_consignment_id uuid;
  v_user_id uuid;
  v_client_account text;
  v_order_id uuid;
  v_order_number text;
  v_subtotal numeric(12,2) := 0;
  v_item_count integer := 0;
  v_payment_no integer;
  v_stage text;
  v_remitted boolean;
  v_bank text;
  v_deposit_id uuid;
  v_reference text;
  v_bank_account text;
  v_deposit_type text;
  v_label text;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT consignment_order_id INTO v_consignment_id
  FROM public.consignment_payments
  WHERE id = p_payment_id;

  IF v_consignment_id IS NULL THEN
    RAISE EXCEPTION 'Payment not found';
  END IF;

  SELECT * INTO v_header
  FROM public.consignment_orders
  WHERE id = v_consignment_id
  FOR UPDATE;

  SELECT * INTO v_pay
  FROM public.consignment_payments
  WHERE id = p_payment_id
  FOR UPDATE;

  PERFORM public.assert_standard_accounts_company(v_header.company_id);

  IF NOT public.can_manage_consignment(v_header.company_id, v_header.agent_id) THEN
    RAISE EXCEPTION 'You cannot turn this payment into an order';
  END IF;

  IF v_pay.client_order_id IS NOT NULL THEN
    RAISE EXCEPTION 'This payment is already an order';
  END IF;

  IF p_payment_method NOT IN ('GCASH', 'BANK_TRANSFER', 'CASH', 'CHEQUE') THEN
    RAISE EXCEPTION 'Select a payment method';
  END IF;

  IF p_payment_proof_url IS NULL OR btrim(p_payment_proof_url) = '' THEN
    RAISE EXCEPTION 'Upload the payment proof for the order';
  END IF;

  IF p_signature_url IS NULL OR btrim(p_signature_url) = '' THEN
    RAISE EXCEPTION 'Signature is required';
  END IF;

  v_bank := NULL;
  IF p_payment_method = 'BANK_TRANSFER' THEN
    v_bank := NULLIF(btrim(COALESCE(p_bank_type, '')), '');
    IF v_bank IS NULL OR v_bank NOT IN ('Unionbank', 'BPI', 'PBCOM') THEN
      RAISE EXCEPTION 'Select Unionbank, BPI, or PBCOM';
    END IF;
  END IF;

  SELECT account_type INTO v_client_account
  FROM public.clients
  WHERE id = v_header.client_id;

  IF v_client_account IS NULL THEN
    v_client_account := 'Standard Accounts';
  END IF;

  SELECT COALESCE(SUM(amount), 0)
  INTO v_subtotal
  FROM public.consignment_payment_items
  WHERE payment_id = v_pay.id;

  IF v_subtotal <= 0 THEN
    RAISE EXCEPTION 'This payment has no items to turn into an order';
  END IF;

  SELECT COUNT(*)::integer
  INTO v_payment_no
  FROM public.consignment_payments
  WHERE consignment_order_id = v_header.id
    AND (created_at, id) <= (v_pay.created_at, v_pay.id);

  v_label := v_header.consignment_number || ' payment ' || v_payment_no::text;

  -- Match normal ORD staging. Cash/cheque always start unremitted, including team leaders.
  IF p_payment_method IN ('BANK_TRANSFER', 'GCASH') THEN
    v_stage := 'finance_pending';
  ELSE
    v_stage := 'agent_pending';
  END IF;
  v_remitted := false;

  SELECT public.generate_order_number(v_header.company_id) INTO v_order_number;

  INSERT INTO public.client_orders (
    company_id,
    order_number,
    agent_id,
    client_id,
    client_account_type,
    order_date,
    subtotal,
    tax_rate,
    tax_amount,
    discount,
    total_amount,
    notes,
    signature_url,
    payment_method,
    bank_type,
    payment_proof_url,
    payment_mode,
    payment_splits,
    status,
    stage,
    remitted,
    pricing_strategy
  ) VALUES (
    v_header.company_id,
    v_order_number,
    v_header.agent_id,
    v_header.client_id,
    v_client_account,
    (timezone('Asia/Manila', v_pay.created_at))::date,
    v_subtotal,
    0,
    0,
    0,
    v_subtotal,
    trim(both ' ' FROM concat_ws(
      E'\n',
      'Converted from consignment ' || v_label,
      NULLIF(btrim(COALESCE(p_notes, '')), '')
    )),
    p_signature_url,
    p_payment_method,
    v_bank,
    p_payment_proof_url,
    'FULL',
    NULL,
    'pending',
    v_stage,
    v_remitted,
    v_header.pricing_strategy
  )
  RETURNING id INTO v_order_id;

  -- Consignment keeps batch lines separate. The ORD merges the same variant at the same price.
  FOR v_line IN
    SELECT
      pi.variant_id,
      SUM(pi.quantity)::integer AS quantity,
      pi.unit_price,
      SUM(pi.amount)::numeric(12,2) AS amount,
      MAX(COALESCE(oi.selling_price, 0)) AS selling_price,
      MAX(COALESCE(oi.dsp_price, 0)) AS dsp_price,
      MAX(COALESCE(oi.rsp_price, 0)) AS rsp_price
    FROM public.consignment_payment_items pi
    JOIN public.consignment_order_items oi ON oi.id = pi.consignment_order_item_id
    WHERE pi.payment_id = v_pay.id
    GROUP BY pi.variant_id, pi.unit_price
  LOOP
    INSERT INTO public.client_order_items (
      company_id,
      client_order_id,
      variant_id,
      quantity,
      unit_price,
      selling_price,
      dsp_price,
      rsp_price,
      total_price
    ) VALUES (
      v_header.company_id,
      v_order_id,
      v_line.variant_id,
      v_line.quantity,
      v_line.unit_price,
      v_line.selling_price,
      v_line.dsp_price,
      v_line.rsp_price,
      v_line.amount
    );

    -- Log the sale like a normal ORD. Stock was already deducted on float/reorder.
    INSERT INTO public.inventory_transactions (
      company_id,
      variant_id,
      transaction_type,
      quantity,
      from_location,
      to_location,
      reference_type,
      reference_id,
      performed_by,
      notes,
      created_at
    ) VALUES (
      v_header.company_id,
      v_line.variant_id,
      'order_fulfilled',
      v_line.quantity,
      'agent_inventory:' || v_header.agent_id::text,
      'client_sale',
      'client_order',
      v_order_id,
      v_user_id,
      'Client order ' || v_order_number || ' — converted from consignment ' || v_label,
      NOW()
    );

    v_item_count := v_item_count + 1;
  END LOOP;

  -- Same as a normal team-leader cash/cheque ORD: open a remittance deposit, leave remitted false.
  IF v_header.agent_role = 'team_leader' AND p_payment_method IN ('CASH', 'CHEQUE') THEN
    IF p_payment_method = 'CHEQUE' THEN
      v_deposit_type := 'CHEQUE';
      v_bank_account := 'Cheque Remittance';
      v_reference := 'ORDER-CHEQUE-' || to_char(CURRENT_DATE, 'YYYYMMDD') || '-' || right(v_order_number, 6);
    ELSE
      v_deposit_type := 'CASH';
      v_bank_account := 'Cash Remittance';
      v_reference := 'ORDER-CASH-' || to_char(CURRENT_DATE, 'YYYYMMDD') || '-' || right(v_order_number, 6);
    END IF;

    INSERT INTO public.cash_deposits (
      company_id,
      agent_id,
      performed_by,
      amount,
      bank_account,
      reference_number,
      deposit_date,
      status,
      deposit_type,
      notes
    ) VALUES (
      v_header.company_id,
      v_header.agent_id,
      v_user_id,
      v_subtotal,
      v_bank_account,
      v_reference,
      CURRENT_DATE,
      'pending_verification',
      v_deposit_type,
      'Opened from consignment ' || v_label || ' for the team leader cash/cheque deposit workflow.'
    )
    RETURNING id INTO v_deposit_id;

    UPDATE public.client_orders
    SET deposit_id = v_deposit_id, updated_at = now()
    WHERE id = v_order_id;
  END IF;

  UPDATE public.consignment_payments
  SET
    client_order_id = v_order_id,
    client_order_number = v_order_number,
    converted_at = now()
  WHERE id = v_pay.id;

  UPDATE public.consignment_orders
  SET updated_at = now()
  WHERE id = v_header.id;

  RETURN json_build_object(
    'success', true,
    'message', 'Payment converted to an order',
    'data', json_build_object(
      'order_id', v_order_id,
      'order_number', v_order_number,
      'stage', v_stage,
      'remitted', v_remitted,
      'item_count', v_item_count
    )
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN json_build_object('success', false, 'message', SQLERRM);
END;
$$;

REVOKE ALL ON FUNCTION public.consignment_add_batch_items(uuid, uuid, jsonb, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_consignment_order(uuid, jsonb, date, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reorder_consignment(uuid, jsonb, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_consignment_payment(uuid, jsonb, numeric, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.close_consignment(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.convert_consignment_payment_to_order(uuid, text, text, text, text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.create_consignment_order(uuid, jsonb, date, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reorder_consignment(uuid, jsonb, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_consignment_payment(uuid, jsonb, numeric, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.close_consignment(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.convert_consignment_payment_to_order(uuid, text, text, text, text, text) TO authenticated;
