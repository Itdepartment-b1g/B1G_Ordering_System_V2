-- Align convert_consignment_payment_to_order with normal ORD creation:
--   * order_date = payment date (Asia/Manila)
--   * remitted stays false for cash/cheque, including team leaders
--   * team-leader cash/cheque opens the same remittance deposit placeholder
--   * no extra financial_transactions revenue row
--   * same variant + same unit price merge into one ORD line
--   * inventory_transactions order_fulfilled is logged (no second stock deduction)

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

REVOKE ALL ON FUNCTION public.convert_consignment_payment_to_order(uuid, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.convert_consignment_payment_to_order(uuid, text, text, text, text, text) TO authenticated;
