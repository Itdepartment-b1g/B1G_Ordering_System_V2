-- Keep original floated qty on close. Unpaid pieces move into quantity_returned
-- so the UI can show what went back to inventory vs what can become an order.

ALTER TABLE public.consignment_order_items
  ADD COLUMN IF NOT EXISTS quantity_returned integer NOT NULL DEFAULT 0;

ALTER TABLE public.consignment_orders
  ADD COLUMN IF NOT EXISTS quantity_returned integer NOT NULL DEFAULT 0;

-- Restore floated for consignments already closed with floated shrunk to paid.
UPDATE public.consignment_order_items i
SET
  quantity_returned = GREATEST(t.returned_qty - COALESCE(i.quantity_remaining, 0), 0),
  quantity_floated = GREATEST(
    i.quantity_paid + COALESCE(i.quantity_remaining, 0) + GREATEST(t.returned_qty - COALESCE(i.quantity_remaining, 0), 0),
    i.quantity_floated
  )
FROM (
  SELECT
    it.reference_id AS consignment_order_id,
    it.variant_id,
    SUM(it.quantity)::integer AS returned_qty
  FROM public.inventory_transactions it
  WHERE it.transaction_type = 'consignment_returned'
    AND it.reference_type = 'consignment'
  GROUP BY it.reference_id, it.variant_id
) t
WHERE i.consignment_order_id = t.consignment_order_id
  AND i.variant_id = t.variant_id
  AND COALESCE(i.quantity_returned, 0) = 0
  AND t.returned_qty > 0;

ALTER TABLE public.consignment_order_items
  DROP CONSTRAINT IF EXISTS consignment_order_items_qty_check;

ALTER TABLE public.consignment_order_items
  ADD CONSTRAINT consignment_order_items_qty_check CHECK (
    quantity_floated >= 0
    AND quantity_paid >= 0
    AND quantity_remaining >= 0
    AND quantity_returned >= 0
    AND quantity_paid + quantity_remaining + quantity_returned = quantity_floated
  );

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

-- Refresh header totals after backfill.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT DISTINCT consignment_order_id
    FROM public.consignment_order_items
    WHERE quantity_returned > 0
  LOOP
    PERFORM public.consignment_refresh_totals(r.consignment_order_id);
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.close_consignment(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.consignment_refresh_totals(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.close_consignment(uuid) TO authenticated;
