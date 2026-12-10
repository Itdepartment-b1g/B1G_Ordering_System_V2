-- Standard Accounts consignments.
-- Stock leaves agent_inventory when the consignment is created.
-- A client order is inserted only on convert, and that insert does not deduct stock again.

-- ---------------------------------------------------------------------------
-- Stock movement types
-- Allowed types = types already stored + types already on the check + consignment types.
-- regexp_matches must be in FROM. A scalar subquery only keeps the first quoted value.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_def text;
  v_from_rows text[];
  v_from_check text[];
  v_types text[];
BEGIN
  SELECT pg_get_constraintdef(c.oid)
  INTO v_def
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'inventory_transactions'
    AND c.conname = 'inventory_transactions_transaction_type_check';

  IF v_def IS NOT NULL AND v_def LIKE '%consignment_issued%' THEN
    RETURN;
  END IF;

  SELECT COALESCE(array_agg(DISTINCT transaction_type ORDER BY transaction_type), ARRAY[]::text[])
  INTO v_from_rows
  FROM public.inventory_transactions
  WHERE transaction_type IS NOT NULL;

  SELECT COALESCE(array_agg(m[1] ORDER BY m[1]), ARRAY[]::text[])
  INTO v_from_check
  FROM regexp_matches(COALESCE(v_def, ''), $re$'([^']+)'::text$re$, 'g') AS m
  WHERE m[1] IS DISTINCT FROM 'text';

  SELECT ARRAY(
    SELECT DISTINCT x
    FROM unnest(
      v_from_rows
      || v_from_check
      || ARRAY['consignment_issued', 'consignment_returned']::text[]
      || CASE
           WHEN v_def IS NULL OR COALESCE(array_length(v_from_check, 1), 0) = 0 THEN ARRAY[
             'purchase_order_received',
             'allocated_to_agent',
             'order_fulfilled',
             'adjustment',
             'return',
             'return_to_main',
             'warehouse_transfer_out',
             'warehouse_transfer_in',
             'warehouse_allocate_to_sub',
             'warehouse_return_from_sub',
             'rebate_return_in',
             'rebate_return_disposed',
             'warehouse_stock_receive',
             'warehouse_return_in',
             'warehouse_return_disposed',
             'internal_stock_request_reserve',
             'internal_stock_request_receive',
             'internal_stock_request_short_release',
             'client_return_out',
             'client_return_cancel_in',
             'client_return_in',
             'client_return_disposed',
             'client_order_return'
           ]::text[]
           ELSE ARRAY[]::text[]
         END
    ) AS x
    WHERE x IS NOT NULL AND btrim(x) <> ''
    ORDER BY 1
  )
  INTO v_types;

  ALTER TABLE public.inventory_transactions
    DROP CONSTRAINT IF EXISTS inventory_transactions_transaction_type_check;

  EXECUTE format(
    'ALTER TABLE public.inventory_transactions
       ADD CONSTRAINT inventory_transactions_transaction_type_check
       CHECK (transaction_type = ANY (%L::text[])) NOT VALID',
    v_types
  );

  ALTER TABLE public.inventory_transactions
    VALIDATE CONSTRAINT inventory_transactions_transaction_type_check;
END $$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.consignment_number_counters (
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  year_month text NOT NULL,
  last_number integer NOT NULL DEFAULT 0,
  PRIMARY KEY (company_id, year_month)
);

CREATE TABLE IF NOT EXISTS public.consignment_orders (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  consignment_number text NOT NULL,
  agent_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  agent_name text NOT NULL,
  agent_role text NOT NULL,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  client_name text NOT NULL,
  order_date date NOT NULL,
  pricing_strategy text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  notes text,
  signature_url text,
  quantity_floated integer NOT NULL DEFAULT 0,
  quantity_paid integer NOT NULL DEFAULT 0,
  quantity_remaining integer NOT NULL DEFAULT 0,
  quantity_returned integer NOT NULL DEFAULT 0,
  amount_total numeric(12,2) NOT NULL DEFAULT 0,
  amount_paid numeric(12,2) NOT NULL DEFAULT 0,
  amount_remaining numeric(12,2) NOT NULL DEFAULT 0,
  client_order_id uuid REFERENCES public.client_orders(id) ON DELETE RESTRICT,
  client_order_number text,
  closed_at timestamptz,
  converted_at timestamptz,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT consignment_orders_number_unique UNIQUE (company_id, consignment_number),
  CONSTRAINT consignment_orders_client_order_unique UNIQUE (client_order_id),
  CONSTRAINT consignment_orders_pricing_strategy_check CHECK (
    pricing_strategy = ANY (ARRAY['rsp'::text, 'dsp'::text, 'special'::text])
  ),
  CONSTRAINT consignment_orders_status_check CHECK (
    status = ANY (ARRAY['open'::text, 'partial'::text, 'settled'::text, 'closed'::text, 'converted'::text])
  )
);

CREATE TABLE IF NOT EXISTS public.consignment_order_items (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  consignment_order_id uuid NOT NULL REFERENCES public.consignment_orders(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL REFERENCES public.variants(id) ON DELETE RESTRICT,
  variant_name text NOT NULL,
  brand_name text NOT NULL,
  variant_type text,
  quantity_floated integer NOT NULL,
  quantity_paid integer NOT NULL DEFAULT 0,
  quantity_remaining integer NOT NULL,
  quantity_returned integer NOT NULL DEFAULT 0,
  unit_price numeric(12,2) NOT NULL,
  selling_price numeric(12,2) NOT NULL DEFAULT 0,
  dsp_price numeric(12,2) NOT NULL DEFAULT 0,
  rsp_price numeric(12,2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT consignment_order_items_qty_check CHECK (
    quantity_floated >= 0
    AND quantity_paid >= 0
    AND quantity_remaining >= 0
    AND quantity_returned >= 0
    AND quantity_paid + quantity_remaining + quantity_returned = quantity_floated
  ),
  CONSTRAINT consignment_order_items_price_check CHECK (unit_price > 0)
);

CREATE TABLE IF NOT EXISTS public.consignment_payments (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  consignment_order_id uuid NOT NULL REFERENCES public.consignment_orders(id) ON DELETE CASCADE,
  amount numeric(12,2) NOT NULL,
  quantity_settled integer NOT NULL,
  proof_url text NOT NULL,
  signature_url text NOT NULL,
  notes text,
  recorded_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  recorded_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT consignment_payments_amount_check CHECK (amount > 0),
  CONSTRAINT consignment_payments_qty_check CHECK (quantity_settled > 0)
);

CREATE TABLE IF NOT EXISTS public.consignment_payment_items (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  payment_id uuid NOT NULL REFERENCES public.consignment_payments(id) ON DELETE CASCADE,
  consignment_order_item_id uuid NOT NULL REFERENCES public.consignment_order_items(id) ON DELETE RESTRICT,
  variant_id uuid NOT NULL,
  quantity integer NOT NULL,
  unit_price numeric(12,2) NOT NULL,
  amount numeric(12,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT consignment_payment_items_qty_check CHECK (quantity > 0),
  CONSTRAINT consignment_payment_items_amount_check CHECK (amount > 0)
);

CREATE INDEX IF NOT EXISTS idx_consignment_orders_company_status
  ON public.consignment_orders (company_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_consignment_orders_agent
  ON public.consignment_orders (agent_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_consignment_order_items_order
  ON public.consignment_order_items (consignment_order_id);
CREATE INDEX IF NOT EXISTS idx_consignment_payments_order
  ON public.consignment_payments (consignment_order_id, created_at);
CREATE INDEX IF NOT EXISTS idx_consignment_payment_items_payment
  ON public.consignment_payment_items (payment_id);

COMMENT ON TABLE public.consignment_orders IS
  'Standard Accounts consignment. Floating stock already left agent inventory. Becomes a client order only when converted.';

-- ---------------------------------------------------------------------------
-- Storage
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'consignment-files',
  'consignment-files',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf']::text[]
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Consignment files: insert own company" ON storage.objects;
CREATE POLICY "Consignment files: insert own company"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'consignment-files'
    AND (storage.foldername(name))[1] = public.get_auth_company_id()::text
    AND NOT public.is_warehouse()
  );

DROP POLICY IF EXISTS "Consignment files: read own company" ON storage.objects;
CREATE POLICY "Consignment files: read own company"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'consignment-files'
    AND (storage.foldername(name))[1] = public.get_auth_company_id()::text
    AND NOT public.is_warehouse()
  );

-- ---------------------------------------------------------------------------
-- Access helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_consignment_number(p_company_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_company_name text;
  v_initials text;
  v_year_month text;
  v_next integer;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'Company ID cannot be NULL';
  END IF;

  SELECT company_name INTO v_company_name
  FROM public.companies
  WHERE id = p_company_id;

  IF v_company_name IS NULL THEN
    RAISE EXCEPTION 'Company not found';
  END IF;

  v_initials := upper(btrim(public.get_unique_company_initials(p_company_id, v_company_name)));
  IF v_initials IS NULL OR length(v_initials) = 0 THEN
    RAISE EXCEPTION 'Failed to generate company initials';
  END IF;

  v_year_month := to_char((now() AT TIME ZONE 'Asia/Manila'), 'YYYYMM');

  INSERT INTO public.consignment_number_counters (company_id, year_month, last_number)
  VALUES (p_company_id, v_year_month, 1)
  ON CONFLICT (company_id, year_month)
  DO UPDATE SET last_number = public.consignment_number_counters.last_number + 1
  RETURNING last_number INTO v_next;

  RETURN 'CS-' || v_initials || '-' || v_year_month || '-' || lpad(v_next::text, 6, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.assert_standard_accounts_company(p_company_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_type text;
BEGIN
  SELECT company_account_type INTO v_type
  FROM public.companies
  WHERE id = p_company_id;

  IF v_type IS DISTINCT FROM 'Standard Accounts' THEN
    RAISE EXCEPTION 'Consignment is only available for Standard Accounts companies';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.can_view_consignment(p_company_id uuid, p_agent_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT
    p_company_id IS NOT DISTINCT FROM public.get_auth_company_id()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.company_id = p_company_id
        AND (
          p.role = 'super_admin'
          OR (
            p.role IN ('mobile_sales', 'sales_agent', 'team_leader')
            AND p.id = p_agent_id
          )
          OR (
            p.role = 'team_leader'
            AND EXISTS (
              SELECT 1
              FROM public.leader_teams lt
              WHERE lt.leader_id = p.id
                AND lt.company_id = p_company_id
                AND lt.agent_id = p_agent_id
            )
          )
        )
    );
$$;

CREATE OR REPLACE FUNCTION public.can_manage_consignment(p_company_id uuid, p_agent_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.company_id = p_company_id
      AND p.company_id IS NOT DISTINCT FROM public.get_auth_company_id()
      AND p.role IN ('mobile_sales', 'sales_agent', 'team_leader')
      AND (
        p.id = p_agent_id
        OR (
          p.role = 'team_leader'
          AND EXISTS (
            SELECT 1
            FROM public.leader_teams lt
            WHERE lt.leader_id = p.id
              AND lt.company_id = p_company_id
              AND lt.agent_id = p_agent_id
          )
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.consignment_refresh_totals(p_consignment_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_floated integer;
  v_paid integer;
  v_remaining integer;
  v_returned integer;
  v_total numeric(12,2);
  v_paid_amount numeric(12,2);
  v_remaining_amount numeric(12,2);
BEGIN
  SELECT
    COALESCE(SUM(quantity_floated), 0),
    COALESCE(SUM(quantity_paid), 0),
    COALESCE(SUM(quantity_remaining), 0),
    COALESCE(SUM(quantity_returned), 0),
    COALESCE(SUM(round(quantity_floated * unit_price, 2)), 0),
    COALESCE(SUM(round(quantity_paid * unit_price, 2)), 0),
    COALESCE(SUM(round(quantity_remaining * unit_price, 2)), 0)
  INTO
    v_floated,
    v_paid,
    v_remaining,
    v_returned,
    v_total,
    v_paid_amount,
    v_remaining_amount
  FROM public.consignment_order_items
  WHERE consignment_order_id = p_consignment_id;

  UPDATE public.consignment_orders
  SET
    quantity_floated = v_floated,
    quantity_paid = v_paid,
    quantity_remaining = v_remaining,
    quantity_returned = v_returned,
    amount_total = v_total,
    amount_paid = v_paid_amount,
    amount_remaining = v_remaining_amount,
    updated_at = now()
  WHERE id = p_consignment_id;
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
    WHERE ai.agent_id = v_user_id
      AND ai.variant_id = v_variant_id
      AND ai.company_id = v_company_id
    FOR UPDATE OF ai;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'That item is not in your inventory';
    END IF;

    IF v_stock < v_qty THEN
      RAISE EXCEPTION 'Not enough stock for %. Available: %, requested: %', v_variant_name, v_stock, v_qty;
    END IF;

    IF p_pricing_strategy = 'dsp' THEN
      v_unit := CASE WHEN v_dsp > 0 THEN v_dsp WHEN v_selling > 0 THEN v_selling ELSE 0 END;
    ELSIF p_pricing_strategy = 'rsp' THEN
      v_unit := CASE WHEN v_rsp > 0 THEN v_rsp WHEN v_selling > 0 THEN v_selling ELSE 0 END;
    ELSE
      v_unit := round(v_submitted_price, 2);
    END IF;

    IF v_unit IS NULL OR v_unit <= 0 THEN
      RAISE EXCEPTION 'No price for % under the selected pricing strategy', v_variant_name;
    END IF;

    IF p_pricing_strategy <> 'special' AND abs(round(v_submitted_price, 2) - v_unit) > 0.01 THEN
      RAISE EXCEPTION 'Price for % changed. Close this form and start again.', v_variant_name;
    END IF;

    INSERT INTO public.consignment_order_items (
      company_id,
      consignment_order_id,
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
      v_company_id,
      v_id,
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
    WHERE agent_id = v_user_id
      AND variant_id = v_variant_id
      AND company_id = v_company_id;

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
      v_company_id,
      v_variant_id,
      'consignment_issued',
      v_qty,
      'agent_inventory:' || v_user_id::text,
      'client_consignment',
      'consignment',
      v_id,
      v_user_id,
      'Consignment ' || v_number || ' — ' || v_client_name,
      now()
    );

    v_line_count := v_line_count + 1;
  END LOOP;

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
-- Payment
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
-- Close: unpaid float returns to the agent. Paid quantity stays out.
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

  IF NOT public.can_manage_consignment(v_header.company_id, v_header.agent_id) THEN
    RAISE EXCEPTION 'You cannot close this consignment';
  END IF;

  IF v_header.status NOT IN ('open', 'partial') THEN
    RAISE EXCEPTION 'Only an open or partial consignment can be closed';
  END IF;

  IF v_header.quantity_remaining <= 0 THEN
    RAISE EXCEPTION 'Nothing is left to return. Convert this consignment instead.';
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
    'message', 'Unpaid quantity returned to inventory',
    'data', json_build_object('quantity_returned', v_returned)
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN json_build_object('success', false, 'message', SQLERRM);
END;
$$;

-- ---------------------------------------------------------------------------
-- Convert paid lines into a client order. Does not deduct inventory.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.convert_consignment_to_client_order(
  p_consignment_id uuid,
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
  v_header public.consignment_orders%ROWTYPE;
  v_line public.consignment_order_items%ROWTYPE;
  v_user_id uuid;
  v_client_account text;
  v_order_id uuid;
  v_order_number text;
  v_subtotal numeric(12,2) := 0;
  v_item_count integer := 0;
  v_stage text;
  v_remitted boolean;
  v_bank text;
  v_deposit_id uuid;
  v_reference text;
  v_bank_account text;
  v_deposit_type text;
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
    RAISE EXCEPTION 'You cannot convert this consignment';
  END IF;

  IF v_header.client_order_id IS NOT NULL OR v_header.status = 'converted' THEN
    RAISE EXCEPTION 'This consignment is already an order';
  END IF;

  IF NOT (
    v_header.status = 'settled'
    OR (v_header.status = 'closed' AND v_header.quantity_paid > 0)
  ) THEN
    RAISE EXCEPTION 'Convert only when the consignment is settled, or closed with paid items';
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

  SELECT COALESCE(SUM(round(quantity_paid * unit_price, 2)), 0)
  INTO v_subtotal
  FROM public.consignment_order_items
  WHERE consignment_order_id = v_header.id
    AND quantity_paid > 0;

  IF v_subtotal <= 0 THEN
    RAISE EXCEPTION 'There are no paid items to turn into an order';
  END IF;

  IF p_payment_method IN ('BANK_TRANSFER', 'GCASH') THEN
    v_stage := 'finance_pending';
    v_remitted := false;
  ELSIF v_header.agent_role = 'team_leader' THEN
    v_stage := 'agent_pending';
    v_remitted := true;
  ELSE
    v_stage := 'agent_pending';
    v_remitted := false;
  END IF;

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
    v_header.order_date,
    v_subtotal,
    0,
    0,
    0,
    v_subtotal,
    trim(both ' ' FROM concat_ws(
      E'\n',
      'Converted from consignment ' || v_header.consignment_number,
      NULLIF(btrim(COALESCE(p_notes, '')), '')
    )),
    p_signature_url,
    p_payment_method,
    v_bank,
    p_payment_proof_url,
    'FULL',
    '[]'::jsonb,
    'pending',
    v_stage,
    v_remitted,
    v_header.pricing_strategy
  )
  RETURNING id INTO v_order_id;

  FOR v_line IN
    SELECT *
    FROM public.consignment_order_items
    WHERE consignment_order_id = v_header.id
      AND quantity_paid > 0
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
      v_line.quantity_paid,
      v_line.unit_price,
      v_line.selling_price,
      v_line.dsp_price,
      v_line.rsp_price,
      round(v_line.quantity_paid * v_line.unit_price, 2)
    );
    v_item_count := v_item_count + 1;
  END LOOP;

  IF v_remitted AND p_payment_method IN ('CASH', 'CHEQUE') THEN
    IF p_payment_method = 'CHEQUE' THEN
      v_deposit_type := 'CHEQUE';
      v_bank_account := 'Cheque Remittance';
      v_reference := 'CS-CHQ-' || to_char(CURRENT_DATE, 'YYYYMMDD') || '-' || substring(replace(v_order_id::text, '-', ''), 1, 12);
    ELSE
      v_deposit_type := 'CASH';
      v_bank_account := 'Cash Remittance';
      v_reference := 'CS-CASH-' || to_char(CURRENT_DATE, 'YYYYMMDD') || '-' || substring(replace(v_order_id::text, '-', ''), 1, 12);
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
      'Opened from consignment ' || v_header.consignment_number || ' so the team leader can record the deposit without an agent remittance.'
    )
    RETURNING id INTO v_deposit_id;

    UPDATE public.client_orders
    SET deposit_id = v_deposit_id, updated_at = now()
    WHERE id = v_order_id;

    INSERT INTO public.financial_transactions (
      company_id,
      transaction_date,
      transaction_type,
      category,
      amount,
      reference_type,
      reference_id,
      agent_id,
      description,
      status,
      created_by
    ) VALUES (
      v_header.company_id,
      CURRENT_DATE,
      'revenue',
      'cash_deposit',
      v_subtotal,
      'cash_deposit',
      v_deposit_id,
      v_header.agent_id,
      format('Consignment deposit: %s', v_reference),
      'pending',
      v_user_id
    );
  END IF;

  UPDATE public.consignment_orders
  SET
    status = 'converted',
    client_order_id = v_order_id,
    client_order_number = v_order_number,
    converted_at = now(),
    updated_at = now()
  WHERE id = v_header.id;

  RETURN json_build_object(
    'success', true,
    'message', 'Consignment converted to an order',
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

-- ---------------------------------------------------------------------------
-- RLS: read for agent, their team leader, and super admin. Writes go through RPCs.
-- ---------------------------------------------------------------------------
ALTER TABLE public.consignment_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consignment_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consignment_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consignment_payment_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Consignments: select visible" ON public.consignment_orders;
CREATE POLICY "Consignments: select visible"
  ON public.consignment_orders FOR SELECT TO authenticated
  USING (public.can_view_consignment(company_id, agent_id));

DROP POLICY IF EXISTS "Consignment items: select visible" ON public.consignment_order_items;
CREATE POLICY "Consignment items: select visible"
  ON public.consignment_order_items FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.consignment_orders o
      WHERE o.id = consignment_order_id
        AND public.can_view_consignment(o.company_id, o.agent_id)
    )
  );

DROP POLICY IF EXISTS "Consignment payments: select visible" ON public.consignment_payments;
CREATE POLICY "Consignment payments: select visible"
  ON public.consignment_payments FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.consignment_orders o
      WHERE o.id = consignment_order_id
        AND public.can_view_consignment(o.company_id, o.agent_id)
    )
  );

DROP POLICY IF EXISTS "Consignment payment items: select visible" ON public.consignment_payment_items;
CREATE POLICY "Consignment payment items: select visible"
  ON public.consignment_payment_items FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.consignment_payments pay
      JOIN public.consignment_orders o ON o.id = pay.consignment_order_id
      WHERE pay.id = payment_id
        AND public.can_view_consignment(o.company_id, o.agent_id)
    )
  );

GRANT SELECT ON public.consignment_orders TO authenticated;
GRANT SELECT ON public.consignment_order_items TO authenticated;
GRANT SELECT ON public.consignment_payments TO authenticated;
GRANT SELECT ON public.consignment_payment_items TO authenticated;

REVOKE ALL ON FUNCTION public.generate_consignment_number(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.assert_standard_accounts_company(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_view_consignment(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.can_manage_consignment(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.consignment_refresh_totals(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_consignment_order(uuid, jsonb, date, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_consignment_payment(uuid, jsonb, numeric, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.close_consignment(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.convert_consignment_to_client_order(uuid, text, text, text, text, text) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.can_view_consignment(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_consignment_order(uuid, jsonb, date, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_consignment_payment(uuid, jsonb, numeric, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.close_consignment(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.convert_consignment_to_client_order(uuid, text, text, text, text, text) TO authenticated;
