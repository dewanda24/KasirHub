-- ============================================================================
-- KasirHub — Security Hardening: Tenant-Isolated Storage & Strict Write RLS
-- 1) Scope product-images storage writes/updates/deletes to the owner's
--    organization_id folder prefix (`<organization_id>/<filename>.webp`).
-- 2) Remove direct client INSERT policies on transactions, transaction_items,
--    and transaction_payments (all sales must go through process_sale RPC).
-- 3) Restrict direct stock_movements INSERT to org owners (for initial stock
--    on new products); cashier sales/voids/adjustments run via SECURITY DEFINER RPCs.
-- 4) Restrict cashier direct audit_logs INSERT to operational shift events
--    (cash_out, shift_cash_difference) with pin_verified = false only.
-- ============================================================================

-- 1. Tenant-isolated Storage Bucket Policies (product-images)
drop policy if exists "product_images_owner_write" on storage.objects;
drop policy if exists "product_images_owner_update" on storage.objects;
drop policy if exists "product_images_owner_delete" on storage.objects;

create policy "product_images_owner_write"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-images'
    and position('/' in name) > 0
    and exists (
      select 1 from public.user_roles ur
      where ur.user_id = auth.uid()
        and ur.role = 'owner'
        and ur.is_active = true
        and split_part(name, '/', 1) = ur.organization_id::text
    )
  );

create policy "product_images_owner_update"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'product-images'
    and position('/' in name) > 0
    and exists (
      select 1 from public.user_roles ur
      where ur.user_id = auth.uid()
        and ur.role = 'owner'
        and ur.is_active = true
        and split_part(name, '/', 1) = ur.organization_id::text
    )
  )
  with check (
    bucket_id = 'product-images'
    and position('/' in name) > 0
    and exists (
      select 1 from public.user_roles ur
      where ur.user_id = auth.uid()
        and ur.role = 'owner'
        and ur.is_active = true
        and split_part(name, '/', 1) = ur.organization_id::text
    )
  );

create policy "product_images_owner_delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-images'
    and position('/' in name) > 0
    and exists (
      select 1 from public.user_roles ur
      where ur.user_id = auth.uid()
        and ur.role = 'owner'
        and ur.is_active = true
        and split_part(name, '/', 1) = ur.organization_id::text
    )
  );

-- 2. Block direct REST inserts into transaction tables (must use process_sale RPC)
drop policy if exists tx_insert on public.transactions;
drop policy if exists tx_items_insert on public.transaction_items;
drop policy if exists tx_pay_insert on public.transaction_payments;

-- 3. Restrict direct stock_movements inserts to organization owners only
drop policy if exists stock_mov_insert on public.stock_movements;
create policy stock_mov_insert on public.stock_movements for insert to authenticated
  with check (
    public.is_org_owner(organization_id)
    and public.has_store_access(store_id)
  );

-- 4. Restrict cashier direct audit_logs inserts to non-PIN shift events only
drop policy if exists audit_insert on public.audit_logs;
create policy audit_insert on public.audit_logs for insert to authenticated
  with check (
    public.has_store_access(store_id)
    and (
      public.is_org_owner(organization_id)
      or (
        action in ('cash_out', 'shift_cash_difference')
        and pin_verified = false
      )
    )
  );
