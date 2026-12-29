-- ============================================================================
-- KasirHub — Payment Hardening
-- 1) Block non-cash (QRIS/Transfer) overpayment in process_sale RPC so change
--    can only ever originate from cash payments.
-- 2) Add atomic owner-only verify_transaction_payment RPC to transition
--    transaction_payments.status from 'pending_verification' -> 'paid' with
--    audit logging.
-- ============================================================================

-- 1. Update process_sale with strict non-cash overpayment check
create or replace function public.process_sale(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_client_tx_id text := p_payload->>'client_tx_id';
  v_existing public.transactions%rowtype;
  v_store_id uuid := (p_payload->>'store_id')::uuid;
  v_org_id uuid;
  v_tz text := 'Asia/Jakarta';
  v_tx_id uuid;
  v_receipt_no text;
  v_shift_id uuid := nullif(p_payload->>'shift_id', '')::uuid;
  v_customer_id uuid := nullif(p_payload->>'customer_id', '')::uuid;
  v_customer_name text := p_payload->>'customer_name';
  v_customer_wa text := p_payload->>'customer_wa';
  v_order_discount numeric(14,2) := greatest(0, coalesce((p_payload->>'order_discount_amount')::numeric, 0));
  v_tax numeric(14,2) := greatest(0, coalesce((p_payload->>'tax_amount')::numeric, 0));
  v_rounding numeric(14,2) := coalesce((p_payload->>'rounding_amount')::numeric, 0);
  v_cashier_name text := coalesce(p_payload->>'cashier_name', 'Kasir');
  v_note text := p_payload->>'note';
  v_occurred_at timestamptz := coalesce((p_payload->>'occurred_at')::timestamptz, now());
  v_pin_override text := p_payload->>'pin_override';
  v_is_owner boolean := false;
  v_pin_ok boolean := false;
  v_subtotal numeric(14,2) := 0;
  v_item_disc_total numeric(14,2) := 0;
  v_total numeric(14,2) := 0;
  v_total_paid numeric(14,2) := 0;
  v_non_cash_paid numeric(14,2) := 0;
  v_needs_recon boolean := false;
  v_recon_notes text[] := array[]::text[];
  v_item jsonb;
  v_pay jsonb;
  v_var record;
  v_inv public.inventory%rowtype;
  v_qty numeric(14,3);
  v_unit_price numeric(14,2);
  v_server_price numeric(14,2);
  v_disc numeric(14,2);
  v_pay_amt numeric(14,2);
  v_pay_method text;
  v_line_total numeric(14,2);
  v_threshold numeric(5,2);
  v_disc_pct numeric(7,2);
begin
  if v_client_tx_id is null or length(v_client_tx_id) = 0 then
    raise exception 'client_tx_id wajib diisi untuk idempotency.';
  end if;

  -- Idempotency check
  select * into v_existing from public.transactions where client_tx_id = v_client_tx_id;
  if found then
    return jsonb_build_object(
      'id', v_existing.id,
      'receipt_no', v_existing.receipt_no,
      'duplicate', true,
      'needs_reconciliation', v_existing.needs_reconciliation
    );
  end if;

  select organization_id, timezone into v_org_id, v_tz from public.stores where id = v_store_id;
  if v_org_id is null or not public.has_store_access(v_store_id) then
    raise exception 'Akses cabang ditolak.';
  end if;

  v_is_owner := public.is_org_owner(v_org_id);
  select discount_pin_threshold_pct into v_threshold from public.organizations where id = v_org_id;

  if coalesce(jsonb_array_length(p_payload->'items'), 0) = 0 then
    raise exception 'Keranjang transaksi tidak boleh kosong.';
  end if;

  -- First pass: compute subtotal with strict validation
  for v_item in select * from jsonb_array_elements(p_payload->'items')
  loop
    v_qty := (v_item->>'qty')::numeric(14,3);
    if v_qty is null or v_qty <= 0 then
      raise exception 'Jumlah barang (qty) harus lebih dari 0.';
    end if;

    select pv.*, p.name as product_name, i.price_override
      into v_var
    from public.product_variants pv
    join public.products p on p.id = pv.product_id
    left join public.inventory i on i.store_id = v_store_id and i.variant_id = pv.id
    where pv.id = (v_item->>'variant_id')::uuid and pv.organization_id = v_org_id;

    if not found then
      raise exception 'Varian produk tidak ditemukan: %', v_item->>'variant_id';
    end if;

    v_server_price := coalesce(v_var.price_override, v_var.sell_price);
    if v_is_owner then
      v_unit_price := coalesce(nullif(v_item->>'unit_price', '')::numeric, v_server_price);
    else
      v_unit_price := v_server_price;
    end if;

    if v_unit_price < 0 then
      raise exception 'Harga satuan tidak boleh negatif.';
    end if;

    v_disc := coalesce((v_item->>'discount_amount')::numeric, 0);
    if v_disc < 0 then
      raise exception 'Diskon item tidak boleh negatif.';
    end if;
    if v_disc > round(v_unit_price * v_qty, 2) then
      raise exception 'Diskon item melebihi subtotal item.';
    end if;

    v_subtotal := v_subtotal + round(v_unit_price * v_qty, 2);
    v_item_disc_total := v_item_disc_total + v_disc;
  end loop;

  if (v_item_disc_total + v_order_discount) > v_subtotal then
    v_order_discount := greatest(0, v_subtotal - v_item_disc_total);
  end if;

  v_total := greatest(0, v_subtotal - v_item_disc_total - v_order_discount + v_tax + v_rounding);

  if v_subtotal > 0 then
    v_disc_pct := ((v_item_disc_total + v_order_discount) / v_subtotal) * 100;
    if v_disc_pct > v_threshold and not v_is_owner then
      v_pin_ok := public.verify_owner_pin(v_org_id, v_pin_override);
      if not v_pin_ok then
        raise exception 'Diskon %.1f%% melebihi batas %.1f%%. PIN Override Owner tidak valid.', v_disc_pct, v_threshold;
      end if;
    end if;
  end if;

  -- Payments validation (including non-cash overpayment protection)
  for v_pay in select * from jsonb_array_elements(coalesce(p_payload->'payments', '[]'::jsonb))
  loop
    v_pay_amt := coalesce((v_pay->>'amount')::numeric(14,2), 0);
    v_pay_method := coalesce(v_pay->>'method', '');
    if v_pay_amt < 0 then
      raise exception 'Nominal pembayaran tidak boleh negatif.';
    end if;
    v_total_paid := v_total_paid + v_pay_amt;
    if v_pay_method <> 'cash' then
      v_non_cash_paid := v_non_cash_paid + v_pay_amt;
    end if;
  end loop;

  if v_non_cash_paid > v_total then
    raise exception 'Total pembayaran non-tunai (QRIS/Transfer: %) tidak boleh melebihi total tagihan (%).', v_non_cash_paid, v_total;
  end if;

  if v_total_paid < v_total then
    raise exception 'Total bayar (%) kurang dari total tagihan (%).', v_total_paid, v_total;
  end if;

  v_receipt_no := coalesce(
    nullif(p_payload->>'receipt_no', ''),
    'KH-' || to_char(v_occurred_at at time zone v_tz, 'YYMMDD') || '-' || upper(substring(md5(v_client_tx_id), 1, 5))
  );

  insert into public.transactions (
    organization_id, store_id, shift_id, customer_id,
    customer_name_snapshot, customer_wa_snapshot, receipt_no, client_tx_id,
    status, subtotal, item_discount_total, order_discount_amount,
    tax_amount, rounding_amount, total, total_paid, change_amount,
    cashier_user_id, cashier_name, note, occurred_at
  ) values (
    v_org_id, v_store_id, v_shift_id, v_customer_id,
    v_customer_name, v_customer_wa, v_receipt_no, v_client_tx_id,
    'completed', v_subtotal, v_item_disc_total, v_order_discount,
    v_tax, v_rounding, v_total, v_total_paid, greatest(0, v_total_paid - v_total),
    auth.uid(), v_cashier_name, v_note, v_occurred_at
  ) returning id into v_tx_id;

  -- Insert items & deduct stock
  for v_item in select * from jsonb_array_elements(p_payload->'items')
  loop
    v_qty := (v_item->>'qty')::numeric(14,3);
    select pv.*, p.name as product_name, i.price_override
      into v_var
    from public.product_variants pv
    join public.products p on p.id = pv.product_id
    left join public.inventory i on i.store_id = v_store_id and i.variant_id = pv.id
    where pv.id = (v_item->>'variant_id')::uuid and pv.organization_id = v_org_id;

    v_server_price := coalesce(v_var.price_override, v_var.sell_price);
    if v_is_owner then
      v_unit_price := coalesce(nullif(v_item->>'unit_price', '')::numeric, v_server_price);
    else
      v_unit_price := v_server_price;
    end if;

    v_disc := coalesce((v_item->>'discount_amount')::numeric, 0);
    v_line_total := greatest(0, round(v_unit_price * v_qty, 2) - v_disc);

    insert into public.transaction_items (
      organization_id, transaction_id, product_id, variant_id,
      product_name_snapshot, variant_label_snapshot, attributes_snapshot,
      qty, unit_price_snapshot, cost_price_snapshot, discount_amount, line_total
    ) values (
      v_org_id, v_tx_id, v_var.product_id, v_var.id,
      v_var.product_name, v_var.variant_label, v_var.attributes,
      v_qty, v_unit_price, v_var.cost_price, v_disc, v_line_total
    );

    if v_var.is_track_stock then
      insert into public.inventory (organization_id, store_id, variant_id, qty)
      values (v_org_id, v_store_id, v_var.id, 0)
      on conflict (store_id, variant_id) do nothing;

      select * into v_inv
      from public.inventory
      where store_id = v_store_id and variant_id = v_var.id
      for update;

      update public.inventory
      set qty = qty - v_qty
      where id = v_inv.id;

      if (v_inv.qty - v_qty) < 0 then
        v_needs_recon := true;
        v_recon_notes := array_append(
          v_recon_notes,
          format('Stok minus pada %s (%s): %s → %s', v_var.product_name, v_var.variant_label, v_inv.qty, v_inv.qty - v_qty)
        );
      end if;

      insert into public.stock_movements (
        organization_id, store_id, variant_id, reason,
        qty_delta, qty_before, qty_after, unit_cost,
        reference_no, note, actor_user_id, actor_name
      ) values (
        v_org_id, v_store_id, v_var.id, 'penjualan',
        -v_qty, v_inv.qty, v_inv.qty - v_qty, v_var.cost_price,
        v_receipt_no, 'Penjualan POS', auth.uid(), v_cashier_name
      );
    end if;
  end loop;

  -- Insert payments (skip zero-amount rows when order total is 0)
  for v_pay in select * from jsonb_array_elements(coalesce(p_payload->'payments', '[]'::jsonb))
  loop
    v_pay_amt := coalesce((v_pay->>'amount')::numeric(14,2), 0);
    if v_pay_amt > 0 then
      insert into public.transaction_payments (
        organization_id, transaction_id, method, amount, status, reference_no
      ) values (
        v_org_id, v_tx_id, v_pay->>'method', v_pay_amt,
        coalesce(v_pay->>'status', 'paid'), v_pay->>'reference_no'
      );
    end if;
  end loop;

  if v_needs_recon then
    update public.transactions
    set needs_reconciliation = true,
        reconciliation_note = array_to_string(v_recon_notes, '; ')
    where id = v_tx_id;
  end if;

  if v_subtotal > 0 and ((v_item_disc_total + v_order_discount) / v_subtotal) * 100 > v_threshold then
    insert into public.audit_logs (
      organization_id, store_id, action, entity_type, entity_id,
      summary, metadata, pin_verified, actor_user_id, actor_name
    ) values (
      v_org_id, v_store_id, 'large_discount', 'transaction', v_tx_id::text,
      format('Diskon besar pada nota %s', v_receipt_no),
      jsonb_build_object('receipt_no', v_receipt_no, 'discount', v_item_disc_total + v_order_discount, 'subtotal', v_subtotal),
      v_pin_ok, auth.uid(), v_cashier_name
    );
  end if;

  return jsonb_build_object(
    'id', v_tx_id,
    'receipt_no', v_receipt_no,
    'duplicate', false,
    'needs_reconciliation', v_needs_recon
  );
end;
$$;

-- 2. Owner-only RPC to verify a pending QRIS/Transfer payment
create or replace function public.verify_transaction_payment(
  p_payment_id uuid,
  p_reference_no text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pay public.transaction_payments%rowtype;
  v_tx public.transactions%rowtype;
  v_ref text;
  v_actor_name text;
begin
  select * into v_pay
  from public.transaction_payments
  where id = p_payment_id
  for update;

  if not found then
    raise exception 'Data pembayaran tidak ditemukan.';
  end if;

  select * into v_tx
  from public.transactions
  where id = v_pay.transaction_id;

  if not found or not public.is_org_owner(v_tx.organization_id) or not public.has_store_access(v_tx.store_id) then
    raise exception 'Hanya Owner cabang yang dapat memverifikasi pembayaran.';
  end if;

  if v_tx.status = 'voided' then
    raise exception 'Transaksi sudah dibatalkan (void) dan tidak dapat diverifikasi.';
  end if;

  if v_pay.status = 'paid' then
    return jsonb_build_object(
      'id', v_pay.id,
      'status', 'paid',
      'reference_no', v_pay.reference_no
    );
  end if;

  v_ref := coalesce(nullif(trim(coalesce(p_reference_no, '')), ''), v_pay.reference_no);

  update public.transaction_payments
  set status = 'paid',
      reference_no = v_ref
  where id = p_payment_id;

  select coalesce(nullif(full_name, ''), 'Owner') into v_actor_name
  from public.user_roles
  where user_id = auth.uid() and organization_id = v_tx.organization_id
  limit 1;
  v_actor_name := coalesce(v_actor_name, 'Owner');

  insert into public.audit_logs (
    organization_id, store_id, action, entity_type, entity_id,
    summary, metadata, pin_verified, actor_user_id, actor_name
  ) values (
    v_tx.organization_id, v_tx.store_id, 'verify_payment', 'transaction_payment', v_pay.id::text,
    format('Verifikasi pembayaran %s Rp %s pada nota %s', upper(v_pay.method), v_pay.amount, v_tx.receipt_no),
    jsonb_build_object(
      'receipt_no', v_tx.receipt_no,
      'method', v_pay.method,
      'amount', v_pay.amount,
      'reference_no', v_ref
    ),
    false, auth.uid(), v_actor_name
  );

  return jsonb_build_object(
    'id', v_pay.id,
    'status', 'paid',
    'reference_no', v_ref
  );
end;
$$;
