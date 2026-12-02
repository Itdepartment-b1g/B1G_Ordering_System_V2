-- Close was setting quantity_remaining = 0 while leaving quantity_floated unchanged.
-- That broke consignment_order_items_qty_check (paid + remaining = floated).
-- On close, unpaid float is returned, so floated shrinks to the paid quantity.
-- Fully unpaid lines may end at floated = 0.

ALTER TABLE public.consignment_order_items
  DROP CONSTRAINT IF EXISTS consignment_order_items_qty_check;

ALTER TABLE public.consignment_order_items
  ADD CONSTRAINT consignment_order_items_qty_check CHECK (
    quantity_floated >= 0
    AND quantity_paid >= 0
    AND quantity_remaining >= 0
    AND quantity_paid + quantity_remaining = quantity_floated
  );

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

    -- Unpaid float leaves the consignment. Keep only paid quantity as floated.
    UPDATE public.consignment_order_items
    SET
      quantity_remaining = 0,
      quantity_floated = quantity_paid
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

REVOKE ALL ON FUNCTION public.close_consignment(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.close_consignment(uuid) TO authenticated;
