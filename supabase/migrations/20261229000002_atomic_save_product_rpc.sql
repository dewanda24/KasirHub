-- ============================================================================
-- KasirHub — Atomic Product + Variants + Initial Inventory RPC
-- Prevents partial writes when creating/updating multi-variant products
-- (e.g. if variant #3 hits a duplicate SKU constraint, the entire save rolls back).
-- ============================================================================

create or replace function public.save_product_with_variants(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store_id uuid := (p_payload->>'store_id')::uuid;
  v_org_id uuid := (p_payload->>'organization_id')::uuid;
  v_store_org_id uuid;
  v_product_id uuid := coalesce(nullif(p_payload->>'product_id', '')::uuid, gen_random_uuid());
  v_existing_prod_org uuid;
  v_category_id uuid := nullif(p_payload->>'category_id', '')::uuid;
  v_name text := trim(coalesce(p_payload->>'name', ''));
  v_brand text := nullif(trim(coalesce(p_payload->>'brand', '')), '');
  v_description text := nullif(trim(coalesce(p_payload->>'description', '')), '');
  v_image_url text := nullif(trim(coalesce(p_payload->>'image_url', '')), '');
  v_unit text := coalesce(nullif(trim(coalesce(p_payload->>'unit', '')), ''), 'pcs');
  v_is_active boolean := coalesce((p_payload->>'is_active')::boolean, true);
  v_product public.products%rowtype;
  v_var jsonb;
  v_variant_id uuid;
  v_existing_var record;
  v_sku text;
  v_barcode text;
  v_variant_label text;
  v_attrs jsonb;
  v_cost numeric(14,2);
  v_sell numeric(14,2);
  v_var_active boolean;
  v_track_stock boolean;
  v_init_qty numeric(14,3);
  v_min_stock numeric(14,3);
  v_existing_inv_id uuid;
begin
  select organization_id into v_store_org_id
  from public.stores
  where id = v_store_id;

  if v_store_org_id is null or v_store_org_id <> v_org_id then
    raise exception 'Cabang tidak cocok dengan organisasi.';
  end if;

  if not public.is_org_owner(v_org_id) or not public.has_store_access(v_store_id) then
    raise exception 'Hanya owner yang dapat menyimpan produk dan varian.';
  end if;

  if length(v_name) = 0 then
    raise exception 'Nama produk wajib diisi.';
  end if;

  if coalesce(jsonb_array_length(p_payload->'variants'), 0) = 0 then
    raise exception 'Produk minimal harus memiliki 1 varian.';
  end if;

  -- Prevent cross-tenant product ID overwrite
  select organization_id into v_existing_prod_org
  from public.products
  where id = v_product_id;

  if found and v_existing_prod_org <> v_org_id then
    raise exception 'Akses produk ditolak.';
  end if;

  insert into public.products (
    id, organization_id, category_id, name, brand, description, image_url, unit, is_active
  ) values (
    v_product_id, v_org_id, v_category_id, v_name, v_brand, v_description, v_image_url, v_unit, v_is_active
  )
  on conflict (id) do update set
    category_id = excluded.category_id,
    name = excluded.name,
    brand = excluded.brand,
    description = excluded.description,
    image_url = excluded.image_url,
    unit = excluded.unit,
    is_active = excluded.is_active
  returning * into v_product;

  for v_var in select * from jsonb_array_elements(p_payload->'variants')
  loop
    v_variant_id := coalesce(nullif(v_var->>'id', '')::uuid, gen_random_uuid());
    v_sku := upper(trim(coalesce(v_var->>'sku', '')));
    if length(v_sku) = 0 then
      raise exception 'SKU varian wajib diisi.';
    end if;

    -- Prevent cross-tenant or cross-product variant overwrite
    select organization_id, product_id into v_existing_var
    from public.product_variants
    where id = v_variant_id;

    if found and (v_existing_var.organization_id <> v_org_id or v_existing_var.product_id <> v_product.id) then
      raise exception 'Akses varian ditolak.';
    end if;

    v_barcode := nullif(trim(coalesce(v_var->>'barcode', '')), '');
    v_variant_label := coalesce(nullif(trim(coalesce(v_var->>'variant_label', '')), ''), 'Standar');
    v_attrs := coalesce(v_var->'attributes', '{}'::jsonb);
    v_cost := greatest(0, coalesce((v_var->>'cost_price')::numeric(14,2), 0));
    v_sell := greatest(0, coalesce((v_var->>'sell_price')::numeric(14,2), 0));
    v_var_active := coalesce((v_var->>'is_active')::boolean, true);
    v_track_stock := coalesce((v_var->>'is_track_stock')::boolean, true);
    v_init_qty := greatest(0, coalesce((v_var->>'initial_qty')::numeric(14,3), 0));
    v_min_stock := greatest(0, coalesce((v_var->>'min_stock')::numeric(14,3), 5));

    insert into public.product_variants (
      id, organization_id, product_id, sku, barcode, variant_label,
      attributes, cost_price, sell_price, is_active, is_track_stock
    ) values (
      v_variant_id, v_org_id, v_product.id, v_sku, v_barcode, v_variant_label,
      v_attrs, v_cost, v_sell, v_var_active, v_track_stock
    )
    on conflict (id) do update set
      sku = excluded.sku,
      barcode = excluded.barcode,
      variant_label = excluded.variant_label,
      attributes = excluded.attributes,
      cost_price = excluded.cost_price,
      sell_price = excluded.sell_price,
      is_active = excluded.is_active,
      is_track_stock = excluded.is_track_stock;

    select id into v_existing_inv_id
    from public.inventory
    where store_id = v_store_id and variant_id = v_variant_id
    for update;

    if not found then
      insert into public.inventory (
        organization_id, store_id, variant_id, qty, min_stock
      ) values (
        v_org_id, v_store_id, v_variant_id, v_init_qty, v_min_stock
      );

      if v_init_qty > 0 then
        insert into public.stock_movements (
          organization_id, store_id, variant_id, reason,
          qty_delta, qty_before, qty_after, unit_cost,
          reference_no, note, actor_user_id, actor_name
        ) values (
          v_org_id, v_store_id, v_variant_id, 'pembelian',
          v_init_qty, 0, v_init_qty, v_cost,
          'INIT', 'Stok awal produk baru', auth.uid(), 'Owner'
        );
      end if;
    elsif (v_var ? 'min_stock') and nullif(v_var->>'min_stock', '') is not null then
      update public.inventory
      set min_stock = v_min_stock
      where id = v_existing_inv_id;
    end if;
  end loop;

  return to_jsonb(v_product);
end;
$$;
