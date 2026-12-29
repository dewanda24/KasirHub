-- ============================================================================
-- KasirHub (Fase 1) — Initial Multi-Tenant Schema, RLS, RPC & Public View
-- Tenancy 2 Level: organization_id (Brand/Usaha) + store_id (Cabang)
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. Helper updated_at trigger
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- 2. Core Multi-Tenant Tables
-- ----------------------------------------------------------------------------
create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  owner_pin_hash text, -- pgcrypto crypt() salted hash for supervisor/owner override
  discount_pin_threshold_pct numeric(5,2) not null default 10.00,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_organizations_updated_at
  before update on public.organizations
  for each row execute function public.set_updated_at();

create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  code text not null,
  address text,
  phone text,
  wa_number text,
  timezone text not null default 'Asia/Jakarta',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, code)
);

create trigger trg_stores_updated_at
  before update on public.stores
  for each row execute function public.set_updated_at();

create table if not exists public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  store_id uuid references public.stores(id) on delete cascade,
  role text not null check (role in ('owner', 'cashier')),
  full_name text not null default '',
  pin_hash text, -- optional per-owner/supervisor PIN hash
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (user_id, organization_id, store_id)
);

-- ----------------------------------------------------------------------------
-- 3. Catalog & Dynamic Hybrid Attributes
-- ----------------------------------------------------------------------------
create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  slug text not null,
  sort_order int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, slug)
);

create table if not exists public.attribute_definitions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  category_id uuid references public.categories(id) on delete set null,
  key text not null,
  label text not null,
  data_type text not null check (data_type in ('text', 'number', 'select')),
  options jsonb not null default '[]'::jsonb,
  is_required boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (organization_id, key)
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  category_id uuid references public.categories(id) on delete set null,
  name text not null,
  brand text,
  description text,
  image_url text,
  unit text not null default 'pcs',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_products_updated_at
  before update on public.products
  for each row execute function public.set_updated_at();

create table if not exists public.product_variants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  sku text not null,
  barcode text, -- intentionally NOT UNIQUE: supports identical barcode across excise years / batches
  variant_label text not null,
  attributes jsonb not null default '{}'::jsonb,
  cost_price numeric(14,2) not null default 0 check (cost_price >= 0), -- WAC
  sell_price numeric(14,2) not null default 0 check (sell_price >= 0),
  is_active boolean not null default true,
  is_track_stock boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, sku)
);

create index if not exists idx_variants_attributes_gin
  on public.product_variants using gin (attributes);
create index if not exists idx_variants_barcode
  on public.product_variants (organization_id, barcode)
  where barcode is not null;
create index if not exists idx_variants_product
  on public.product_variants (product_id);

create trigger trg_product_variants_updated_at
  before update on public.product_variants
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Store-Level Inventory & Append-Only Stock Ledger
-- ----------------------------------------------------------------------------
create table if not exists public.inventory (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  variant_id uuid not null references public.product_variants(id) on delete cascade,
  qty numeric(14,3) not null default 0,
  min_stock numeric(14,3) not null default 5,
  price_override numeric(14,2) check (price_override is null or price_override >= 0),
  updated_at timestamptz not null default now(),
  unique (store_id, variant_id)
);

create index if not exists idx_inventory_store on public.inventory (store_id);
create index if not exists idx_inventory_variant on public.inventory (variant_id);

create trigger trg_inventory_updated_at
  before update on public.inventory
  for each row execute function public.set_updated_at();

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  variant_id uuid not null references public.product_variants(id) on delete restrict,
  reason text not null check (reason in (
    'pembelian',
    'penjualan',
    'void_restock',
    'retur_pelanggan',
    'opname',
    'rusak',
    'hilang',
    'expired',
    'tester',
    'pemakaian_internal',
    'retur_supplier'
  )),
  qty_delta numeric(14,3) not null,
  qty_before numeric(14,3) not null,
  qty_after numeric(14,3) not null,
  unit_cost numeric(14,2),
  reference_no text,
  note text,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_name text not null default 'Sistem',
  created_at timestamptz not null default now()
);

create index if not exists idx_stock_movements_store_created
  on public.stock_movements (store_id, created_at desc);
create index if not exists idx_stock_movements_variant
  on public.stock_movements (variant_id, created_at desc);

-- Prevent updates/deletes on append-only stock_movements
create or replace function public.prevent_ledger_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Tabel stock_movements bersifat append-only dan tidak dapat diubah/dihapus.';
end;
$$;

create trigger trg_stock_movements_immutable
  before update or delete on public.stock_movements
  for each row execute function public.prevent_ledger_mutation();

-- ----------------------------------------------------------------------------
-- 5. Customers, Shifts, Cash Drawer
-- ----------------------------------------------------------------------------
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  wa_number text,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_customers_org on public.customers (organization_id);

create table if not exists public.shifts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  cashier_user_id uuid references auth.users(id) on delete set null,
  cashier_name text not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  opening_cash numeric(14,2) not null default 0 check (opening_cash >= 0),
  expected_cash numeric(14,2),
  actual_cash numeric(14,2),
  cash_difference numeric(14,2),
  note text,
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);

create index if not exists idx_shifts_store_status on public.shifts (store_id, status);

create table if not exists public.cash_drawer_movements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  shift_id uuid not null references public.shifts(id) on delete cascade,
  type text not null check (type in ('in', 'out')),
  amount numeric(14,2) not null check (amount > 0),
  reason text not null,
  actor_name text not null,
  created_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 6. Transactions, Items (Snapshots), Split Payments & Audit Logs
-- ----------------------------------------------------------------------------
create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  shift_id uuid references public.shifts(id) on delete set null,
  customer_id uuid references public.customers(id) on delete set null,
  customer_name_snapshot text,
  customer_wa_snapshot text,
  receipt_no text not null,
  client_tx_id text not null unique, -- idempotency key for offline sync
  status text not null default 'completed' check (status in ('completed', 'voided')),
  subtotal numeric(14,2) not null default 0,
  item_discount_total numeric(14,2) not null default 0,
  order_discount_amount numeric(14,2) not null default 0,
  tax_amount numeric(14,2) not null default 0, -- reserved for cross-sector Fase 2+
  rounding_amount numeric(14,2) not null default 0, -- reserved for cross-sector Fase 2+
  total numeric(14,2) not null default 0,
  total_paid numeric(14,2) not null default 0,
  change_amount numeric(14,2) not null default 0,
  cashier_user_id uuid references auth.users(id) on delete set null,
  cashier_name text not null default 'Kasir',
  needs_reconciliation boolean not null default false,
  reconciliation_note text,
  void_reason text,
  voided_at timestamptz,
  voided_by text,
  note text,
  occurred_at timestamptz not null default now(),
  synced_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_transactions_store_occurred
  on public.transactions (store_id, occurred_at desc);
create index if not exists idx_transactions_reconcile
  on public.transactions (store_id)
  where needs_reconciliation = true;

create table if not exists public.transaction_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  variant_id uuid references public.product_variants(id) on delete set null,
  product_name_snapshot text not null,
  variant_label_snapshot text not null,
  attributes_snapshot jsonb not null default '{}'::jsonb,
  qty numeric(14,3) not null check (qty > 0),
  unit_price_snapshot numeric(14,2) not null,
  cost_price_snapshot numeric(14,2) not null default 0, -- protected from cashier
  discount_amount numeric(14,2) not null default 0,
  line_total numeric(14,2) not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_tx_items_tx on public.transaction_items (transaction_id);

create table if not exists public.transaction_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  method text not null check (method in ('cash', 'qris', 'transfer')),
  amount numeric(14,2) not null check (amount > 0),
  status text not null default 'paid' check (status in ('paid', 'pending_verification')),
  reference_no text,
  created_at timestamptz not null default now()
);

create index if not exists idx_tx_payments_tx on public.transaction_payments (transaction_id);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  action text not null,
  entity_type text not null,
  entity_id text,
  summary text not null,
  metadata jsonb not null default '{}'::jsonb,
  pin_verified boolean not null default false,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_name text not null default 'Sistem',
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_store_created
  on public.audit_logs (store_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 7. Security Helper Functions (for RLS)
-- ----------------------------------------------------------------------------
create or replace function public.has_org_access(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = auth.uid()
      and ur.organization_id = p_org_id
      and ur.is_active = true
  );
$$;

create or replace function public.has_store_access(p_store_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_roles ur
    join public.stores s on s.id = p_store_id
    where ur.user_id = auth.uid()
      and ur.organization_id = s.organization_id
      and (ur.store_id is null or ur.store_id = p_store_id)
      and ur.is_active = true
  );
$$;

create or replace function public.is_org_owner(p_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = auth.uid()
      and ur.organization_id = p_org_id
      and ur.role = 'owner'
      and ur.is_active = true
  );
$$;

-- ----------------------------------------------------------------------------
-- 8. Column-level protection for HPP (cost_price)
--    Cashier CANNOT select cost_price or cost_price_snapshot directly.
-- ----------------------------------------------------------------------------
revoke select on public.product_variants from authenticated;
grant select (
  id, organization_id, product_id, sku, barcode, variant_label,
  attributes, sell_price, is_active, is_track_stock, created_at, updated_at
) on public.product_variants to authenticated;

revoke select on public.transaction_items from authenticated;
grant select (
  id, organization_id, transaction_id, product_id, variant_id,
  product_name_snapshot, variant_label_snapshot, attributes_snapshot,
  qty, unit_price_snapshot, discount_amount, line_total, created_at
) on public.transaction_items to authenticated;

-- Safe view for owners only (includes cost_price)
create or replace view public.owner_product_variants
with (security_invoker = false) as
select pv.*
from public.product_variants pv
where public.is_org_owner(pv.organization_id);

grant select on public.owner_product_variants to authenticated;

-- ----------------------------------------------------------------------------
-- 9. Public Catalog View (anon read-only — NO HPP, NO exact stock qty)
-- ----------------------------------------------------------------------------
create or replace view public.public_catalog_view
with (security_invoker = false) as
select
  s.id as store_id,
  s.name as store_name,
  s.code as store_code,
  s.wa_number as store_wa_number,
  s.address as store_address,
  c.id as category_id,
  c.name as category_name,
  c.slug as category_slug,
  p.id as product_id,
  p.name as product_name,
  p.brand,
  p.description,
  p.image_url,
  p.unit,
  pv.id as variant_id,
  pv.sku,
  pv.variant_label,
  pv.attributes,
  coalesce(i.price_override, pv.sell_price) as display_price,
  case
    when pv.is_track_stock = false then 'Tersedia'
    when coalesce(i.qty, 0) <= 0 then 'Habis'
    when coalesce(i.qty, 0) <= coalesce(i.min_stock, 5) then 'Menipis'
    else 'Tersedia'
  end as stock_status
from public.stores s
join public.products p on p.organization_id = s.organization_id and p.is_active = true
join public.product_variants pv on pv.product_id = p.id and pv.is_active = true
left join public.categories c on c.id = p.category_id
left join public.inventory i on i.store_id = s.id and i.variant_id = pv.id
where s.is_active = true;

grant select on public.public_catalog_view to anon, authenticated;

-- Explicitly revoke direct anon access to all core tables
revoke all on public.organizations, public.stores, public.user_roles,
  public.categories, public.attribute_definitions, public.products,
  public.product_variants, public.inventory, public.stock_movements,
  public.customers, public.shifts, public.cash_drawer_movements,
  public.transactions, public.transaction_items, public.transaction_payments,
  public.audit_logs
from anon;

-- ----------------------------------------------------------------------------
-- 10. Row Level Security (USING + WITH CHECK on every table)
-- ----------------------------------------------------------------------------
alter table public.organizations enable row level security;
alter table public.stores enable row level security;
alter table public.user_roles enable row level security;
alter table public.categories enable row level security;
alter table public.attribute_definitions enable row level security;
alter table public.products enable row level security;
alter table public.product_variants enable row level security;
alter table public.inventory enable row level security;
alter table public.stock_movements enable row level security;
alter table public.customers enable row level security;
alter table public.shifts enable row level security;
alter table public.cash_drawer_movements enable row level security;
alter table public.transactions enable row level security;
alter table public.transaction_items enable row level security;
alter table public.transaction_payments enable row level security;
alter table public.audit_logs enable row level security;

create policy org_select on public.organizations for select to authenticated
  using (public.has_org_access(id));
create policy org_update on public.organizations for update to authenticated
  using (public.is_org_owner(id)) with check (public.is_org_owner(id));

create policy stores_select on public.stores for select to authenticated
  using (public.has_store_access(id));
create policy stores_manage on public.stores for all to authenticated
  using (public.is_org_owner(organization_id)) with check (public.is_org_owner(organization_id));

create policy roles_select on public.user_roles for select to authenticated
  using (user_id = auth.uid() or public.is_org_owner(organization_id));
create policy roles_manage on public.user_roles for all to authenticated
  using (public.is_org_owner(organization_id)) with check (public.is_org_owner(organization_id));

create policy categories_select on public.categories for select to authenticated
  using (public.has_org_access(organization_id));
create policy categories_manage on public.categories for all to authenticated
  using (public.is_org_owner(organization_id)) with check (public.is_org_owner(organization_id));

create policy attrs_select on public.attribute_definitions for select to authenticated
  using (public.has_org_access(organization_id));
create policy attrs_manage on public.attribute_definitions for all to authenticated
  using (public.is_org_owner(organization_id)) with check (public.is_org_owner(organization_id));

create policy products_select on public.products for select to authenticated
  using (public.has_org_access(organization_id));
create policy products_manage on public.products for all to authenticated
  using (public.is_org_owner(organization_id)) with check (public.is_org_owner(organization_id));

create policy variants_select on public.product_variants for select to authenticated
  using (public.has_org_access(organization_id));
create policy variants_manage on public.product_variants for all to authenticated
  using (public.is_org_owner(organization_id)) with check (public.is_org_owner(organization_id));

create policy inventory_select on public.inventory for select to authenticated
  using (public.has_store_access(store_id));
create policy inventory_manage on public.inventory for all to authenticated
  using (public.is_org_owner(organization_id)) with check (public.is_org_owner(organization_id));

create policy stock_mov_select on public.stock_movements for select to authenticated
  using (public.is_org_owner(organization_id));
create policy stock_mov_insert on public.stock_movements for insert to authenticated
  with check (public.has_store_access(store_id));

create policy customers_select on public.customers for select to authenticated
  using (public.has_org_access(organization_id));
create policy customers_insert on public.customers for insert to authenticated
  with check (public.has_org_access(organization_id));
create policy customers_update on public.customers for update to authenticated
  using (public.has_org_access(organization_id)) with check (public.has_org_access(organization_id));

create policy shifts_select on public.shifts for select to authenticated
  using (public.has_store_access(store_id));
create policy shifts_insert on public.shifts for insert to authenticated
  with check (public.has_store_access(store_id));
create policy shifts_update on public.shifts for update to authenticated
  using (public.has_store_access(store_id)) with check (public.has_store_access(store_id));

create policy drawer_select on public.cash_drawer_movements for select to authenticated
  using (public.has_store_access(store_id));
create policy drawer_insert on public.cash_drawer_movements for insert to authenticated
  with check (public.has_store_access(store_id));

create policy tx_select on public.transactions for select to authenticated
  using (public.has_store_access(store_id));
create policy tx_insert on public.transactions for insert to authenticated
  with check (public.has_store_access(store_id));
create policy tx_update on public.transactions for update to authenticated
  using (public.is_org_owner(organization_id)) with check (public.is_org_owner(organization_id));

create policy tx_items_select on public.transaction_items for select to authenticated
  using (public.has_org_access(organization_id));
create policy tx_items_insert on public.transaction_items for insert to authenticated
  with check (public.has_org_access(organization_id));

create policy tx_pay_select on public.transaction_payments for select to authenticated
  using (public.has_org_access(organization_id));
create policy tx_pay_insert on public.transaction_payments for insert to authenticated
  with check (public.has_org_access(organization_id));

create policy audit_select on public.audit_logs for select to authenticated
  using (public.is_org_owner(organization_id));
create policy audit_insert on public.audit_logs for insert to authenticated
  with check (public.has_store_access(store_id));

-- ----------------------------------------------------------------------------
-- 11. Atomic PostgreSQL RPC Functions
-- ----------------------------------------------------------------------------

-- 11.1 Verify Owner/Supervisor PIN (salted pgcrypto hash)
create or replace function public.verify_owner_pin(p_org_id uuid, p_pin text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org_hash text;
  v_match boolean := false;
begin
  if not public.has_org_access(p_org_id) then
    return false;
  end if;

  if p_pin is null or length(trim(p_pin)) = 0 then
    return false;
  end if;

  select owner_pin_hash into v_org_hash
  from public.organizations
  where id = p_org_id;

  if v_org_hash is not null and crypt(p_pin, v_org_hash) = v_org_hash then
    return true;
  end if;

  select exists (
    select 1 from public.user_roles
    where organization_id = p_org_id
      and role = 'owner'
      and is_active = true
      and pin_hash is not null
      and crypt(p_pin, pin_hash) = pin_hash
  ) into v_match;

  return v_match;
end;
$$;

-- 11.2 Process Sale (idempotent on client_tx_id, WAC snapshot, offline conflict flag)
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
  v_tx_id uuid;
  v_receipt_no text;
  v_shift_id uuid := nullif(p_payload->>'shift_id', '')::uuid;
  v_customer_id uuid := nullif(p_payload->>'customer_id', '')::uuid;
  v_customer_name text := p_payload->>'customer_name';
  v_customer_wa text := p_payload->>'customer_wa';
  v_order_discount numeric(14,2) := coalesce((p_payload->>'order_discount_amount')::numeric, 0);
  v_tax numeric(14,2) := coalesce((p_payload->>'tax_amount')::numeric, 0);
  v_rounding numeric(14,2) := coalesce((p_payload->>'rounding_amount')::numeric, 0);
  v_cashier_name text := coalesce(p_payload->>'cashier_name', 'Kasir');
  v_note text := p_payload->>'note';
  v_occurred_at timestamptz := coalesce((p_payload->>'occurred_at')::timestamptz, now());
  v_pin_override text := p_payload->>'pin_override';
  v_subtotal numeric(14,2) := 0;
  v_item_disc_total numeric(14,2) := 0;
  v_total numeric(14,2) := 0;
  v_total_paid numeric(14,2) := 0;
  v_needs_recon boolean := false;
  v_recon_notes text[] := array[]::text[];
  v_item jsonb;
  v_pay jsonb;
  v_var record;
  v_inv public.inventory%rowtype;
  v_qty numeric(14,3);
  v_unit_price numeric(14,2);
  v_disc numeric(14,2);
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

  select organization_id into v_org_id from public.stores where id = v_store_id;
  if v_org_id is null or not public.has_store_access(v_store_id) then
    raise exception 'Akses cabang ditolak.';
  end if;

  select discount_pin_threshold_pct into v_threshold from public.organizations where id = v_org_id;

  -- First pass: compute subtotal
  for v_item in select * from jsonb_array_elements(p_payload->'items')
  loop
    v_qty := (v_item->>'qty')::numeric(14,3);
    select pv.*, p.name as product_name, i.price_override
      into v_var
    from public.product_variants pv
    join public.products p on p.id = pv.product_id
    left join public.inventory i on i.store_id = v_store_id and i.variant_id = pv.id
    where pv.id = (v_item->>'variant_id')::uuid and pv.organization_id = v_org_id;

    if not found then
      raise exception 'Varian produk tidak ditemukan: %', v_item->>'variant_id';
    end if;

    v_unit_price := coalesce(nullif(v_item->>'unit_price', '')::numeric, v_var.price_override, v_var.sell_price);
    v_disc := coalesce((v_item->>'discount_amount')::numeric, 0);
    v_subtotal := v_subtotal + round(v_unit_price * v_qty, 2);
    v_item_disc_total := v_item_disc_total + v_disc;
  end loop;

  v_total := greatest(0, v_subtotal - v_item_disc_total - v_order_discount + v_tax + v_rounding);

  if v_subtotal > 0 then
    v_disc_pct := ((v_item_disc_total + v_order_discount) / v_subtotal) * 100;
    if v_disc_pct > v_threshold and not public.is_org_owner(v_org_id) then
      if not public.verify_owner_pin(v_org_id, v_pin_override) then
        raise exception 'Diskon %.1f%% melebihi batas %.1f%%. PIN Override Owner tidak valid.', v_disc_pct, v_threshold;
      end if;
    end if;
  end if;

  -- Payments total
  for v_pay in select * from jsonb_array_elements(p_payload->'payments')
  loop
    v_total_paid := v_total_paid + (v_pay->>'amount')::numeric(14,2);
  end loop;

  v_receipt_no := coalesce(
    nullif(p_payload->>'receipt_no', ''),
    'KH-' || to_char(v_occurred_at at time zone 'Asia/Jakarta', 'YYMMDD') || '-' || upper(substring(md5(v_client_tx_id), 1, 5))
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

    v_unit_price := coalesce(nullif(v_item->>'unit_price', '')::numeric, v_var.price_override, v_var.sell_price);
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

  -- Insert payments
  for v_pay in select * from jsonb_array_elements(p_payload->'payments')
  loop
    insert into public.transaction_payments (
      organization_id, transaction_id, method, amount, status, reference_no
    ) values (
      v_org_id, v_tx_id, v_pay->>'method', (v_pay->>'amount')::numeric(14,2),
      coalesce(v_pay->>'status', 'paid'), v_pay->>'reference_no'
    );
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
      true, auth.uid(), v_cashier_name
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

-- 11.3 Record Stock In (recalculates Weighted Average Cost / WAC)
create or replace function public.record_stock_in(
  p_store_id uuid,
  p_variant_id uuid,
  p_qty numeric,
  p_unit_cost numeric,
  p_note text default null,
  p_ref text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org_id uuid;
  v_var public.product_variants%rowtype;
  v_inv public.inventory%rowtype;
  v_total_qty_before numeric(14,3);
  v_new_wac numeric(14,2);
begin
  select organization_id into v_org_id from public.stores where id = p_store_id;
  if v_org_id is null or not public.is_org_owner(v_org_id) then
    raise exception 'Hanya owner yang dapat mencatat Stock In.';
  end if;
  if p_qty <= 0 or p_unit_cost < 0 then
    raise exception 'Qty harus > 0 dan harga beli >= 0.';
  end if;

  select * into v_var from public.product_variants where id = p_variant_id and organization_id = v_org_id for update;
  if not found then
    raise exception 'Varian tidak ditemukan.';
  end if;

  select coalesce(sum(greatest(qty, 0)), 0) into v_total_qty_before
  from public.inventory
  where variant_id = p_variant_id;

  if (v_total_qty_before + p_qty) > 0 then
    v_new_wac := round(
      ((v_total_qty_before * v_var.cost_price) + (p_qty * p_unit_cost)) / (v_total_qty_before + p_qty),
      2
    );
  else
    v_new_wac := p_unit_cost;
  end if;

  update public.product_variants set cost_price = v_new_wac where id = p_variant_id;

  insert into public.inventory (organization_id, store_id, variant_id, qty)
  values (v_org_id, p_store_id, p_variant_id, 0)
  on conflict (store_id, variant_id) do nothing;

  select * into v_inv from public.inventory
  where store_id = p_store_id and variant_id = p_variant_id for update;

  update public.inventory set qty = qty + p_qty where id = v_inv.id;

  insert into public.stock_movements (
    organization_id, store_id, variant_id, reason,
    qty_delta, qty_before, qty_after, unit_cost,
    reference_no, note, actor_user_id, actor_name
  ) values (
    v_org_id, p_store_id, p_variant_id, 'pembelian',
    p_qty, v_inv.qty, v_inv.qty + p_qty, p_unit_cost,
    p_ref, p_note, auth.uid(), 'Owner'
  );

  return jsonb_build_object(
    'qty_after', v_inv.qty + p_qty,
    'previous_wac', v_var.cost_price,
    'new_wac', v_new_wac
  );
end;
$$;

-- 11.4 Record Stock Adjustment / Out / Opname
create or replace function public.record_stock_adjustment(
  p_store_id uuid,
  p_variant_id uuid,
  p_qty_delta numeric,
  p_reason text,
  p_note text default null,
  p_pin text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org_id uuid;
  v_inv public.inventory%rowtype;
  v_var public.product_variants%rowtype;
begin
  select organization_id into v_org_id from public.stores where id = p_store_id;
  if v_org_id is null or not public.has_store_access(p_store_id) then
    raise exception 'Akses ditolak.';
  end if;

  if not public.is_org_owner(v_org_id) and not public.verify_owner_pin(v_org_id, p_pin) then
    raise exception 'Penyesuaian stok memerlukan akses Owner atau PIN Override.';
  end if;

  select * into v_var from public.product_variants where id = p_variant_id and organization_id = v_org_id;
  insert into public.inventory (organization_id, store_id, variant_id, qty)
  values (v_org_id, p_store_id, p_variant_id, 0)
  on conflict (store_id, variant_id) do nothing;

  select * into v_inv from public.inventory
  where store_id = p_store_id and variant_id = p_variant_id for update;

  update public.inventory set qty = qty + p_qty_delta where id = v_inv.id;

  insert into public.stock_movements (
    organization_id, store_id, variant_id, reason,
    qty_delta, qty_before, qty_after, unit_cost,
    note, actor_user_id, actor_name
  ) values (
    v_org_id, p_store_id, p_variant_id, p_reason,
    p_qty_delta, v_inv.qty, v_inv.qty + p_qty_delta, v_var.cost_price,
    p_note, auth.uid(), case when public.is_org_owner(v_org_id) then 'Owner' else 'Kasir (PIN)' end
  );

  insert into public.audit_logs (
    organization_id, store_id, action, entity_type, entity_id,
    summary, metadata, pin_verified, actor_user_id, actor_name
  ) values (
    v_org_id, p_store_id, 'stock_adjustment', 'product_variant', p_variant_id::text,
    format('Penyesuaian stok (%s): %s', p_reason, p_qty_delta),
    jsonb_build_object('reason', p_reason, 'qty_delta', p_qty_delta, 'note', p_note),
    true, auth.uid(), case when public.is_org_owner(v_org_id) then 'Owner' else 'Kasir (PIN)' end
  );

  return jsonb_build_object('qty_after', v_inv.qty + p_qty_delta);
end;
$$;

-- 11.5 Void Transaction with PIN Override
create or replace function public.void_transaction_with_pin(
  p_tx_id uuid,
  p_pin text,
  p_reason text default 'Void transaksi'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tx public.transactions%rowtype;
  v_item public.transaction_items%rowtype;
  v_inv public.inventory%rowtype;
  v_track boolean;
begin
  select * into v_tx from public.transactions where id = p_tx_id for update;
  if not found then
    raise exception 'Transaksi tidak ditemukan.';
  end if;
  if not public.has_store_access(v_tx.store_id) then
    raise exception 'Akses cabang ditolak.';
  end if;
  if v_tx.status = 'voided' then
    raise exception 'Transaksi sudah dibatalkan sebelumnya.';
  end if;
  if not public.verify_owner_pin(v_tx.organization_id, p_pin) then
    raise exception 'PIN Override Owner tidak valid.';
  end if;

  update public.transactions
  set status = 'voided',
      void_reason = p_reason,
      voided_at = now(),
      voided_by = auth.uid()::text
  where id = p_tx_id;

  for v_item in select * from public.transaction_items where transaction_id = p_tx_id
  loop
    select is_track_stock into v_track from public.product_variants where id = v_item.variant_id;
    if coalesce(v_track, true) then
      select * into v_inv from public.inventory
      where store_id = v_tx.store_id and variant_id = v_item.variant_id for update;

      if found then
        update public.inventory set qty = qty + v_item.qty where id = v_inv.id;
        insert into public.stock_movements (
          organization_id, store_id, variant_id, reason,
          qty_delta, qty_before, qty_after, unit_cost,
          reference_no, note, actor_user_id, actor_name
        ) values (
          v_tx.organization_id, v_tx.store_id, v_item.variant_id, 'void_restock',
          v_item.qty, v_inv.qty, v_inv.qty + v_item.qty, v_item.cost_price_snapshot,
          v_tx.receipt_no, p_reason, auth.uid(), 'Owner PIN Override'
        );
      end if;
    end if;
  end loop;

  insert into public.audit_logs (
    organization_id, store_id, action, entity_type, entity_id,
    summary, metadata, pin_verified, actor_user_id, actor_name
  ) values (
    v_tx.organization_id, v_tx.store_id, 'void_transaction', 'transaction', v_tx.id::text,
    format('Void nota %s — %s', v_tx.receipt_no, p_reason),
    jsonb_build_object('receipt_no', v_tx.receipt_no, 'total', v_tx.total, 'reason', p_reason),
    true, auth.uid(), 'Owner PIN Override'
  );

  return jsonb_build_object('id', p_tx_id, 'status', 'voided');
end;
$$;

-- 11.6 Owner Dashboard Metrics (timezone-aware, owner-only)
create or replace function public.get_owner_dashboard_metrics(
  p_store_id uuid,
  p_days int default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org_id uuid;
  v_tz text;
  v_start timestamptz;
  v_revenue numeric(14,2) := 0;
  v_profit numeric(14,2) := 0;
  v_tx_count int := 0;
  v_recon_count int := 0;
  v_low_stock_count int := 0;
  v_top_products jsonb := '[]'::jsonb;
begin
  select organization_id, timezone into v_org_id, v_tz from public.stores where id = p_store_id;
  if v_org_id is null or not public.is_org_owner(v_org_id) then
    raise exception 'Akses metrik profit hanya untuk Owner.';
  end if;

  v_start := (date_trunc('day', now() at time zone v_tz) - ((greatest(p_days, 1) - 1) || ' days')::interval) at time zone v_tz;

  select coalesce(sum(total), 0), count(*)
    into v_revenue, v_tx_count
  from public.transactions
  where store_id = p_store_id
    and status = 'completed'
    and occurred_at >= v_start;

  select coalesce(sum(ti.line_total - (ti.cost_price_snapshot * ti.qty)), 0)
    into v_profit
  from public.transaction_items ti
  join public.transactions t on t.id = ti.transaction_id
  where t.store_id = p_store_id
    and t.status = 'completed'
    and t.occurred_at >= v_start;

  select count(*) into v_recon_count
  from public.transactions
  where store_id = p_store_id and needs_reconciliation = true;

  select count(*) into v_low_stock_count
  from public.inventory i
  join public.product_variants pv on pv.id = i.variant_id
  where i.store_id = p_store_id
    and pv.is_active = true
    and pv.is_track_stock = true
    and i.qty <= i.min_stock;

  select coalesce(jsonb_agg(row_to_json(top_rows)), '[]'::jsonb)
    into v_top_products
  from (
    select
      ti.product_name_snapshot as product_name,
      ti.variant_label_snapshot as variant_label,
      sum(ti.qty) as qty_sold,
      sum(ti.line_total) as revenue
    from public.transaction_items ti
    join public.transactions t on t.id = ti.transaction_id
    where t.store_id = p_store_id
      and t.status = 'completed'
      and t.occurred_at >= v_start
    group by ti.product_name_snapshot, ti.variant_label_snapshot
    order by sum(ti.qty) desc
    limit 5
  ) top_rows;

  return jsonb_build_object(
    'timezone', v_tz,
    'period_start', v_start,
    'revenue', v_revenue,
    'estimated_profit', v_profit,
    'tx_count', v_tx_count,
    'reconciliation_count', v_recon_count,
    'low_stock_count', v_low_stock_count,
    'top_products', v_top_products
  );
end;
$$;

-- ----------------------------------------------------------------------------
-- 12. Storage Bucket & Policy (product-images — WebP)
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('product-images', 'product-images', true)
on conflict (id) do nothing;

create policy "product_images_public_read"
  on storage.objects for select
  using (bucket_id = 'product-images');

create policy "product_images_owner_write"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'product-images');

-- ============================================================================
-- KasirHub — Security Hardening: Restrict product-images writes to Owners only
-- ============================================================================

drop policy if exists "product_images_owner_write" on storage.objects;
drop policy if exists "product_images_owner_update" on storage.objects;
drop policy if exists "product_images_owner_delete" on storage.objects;

create policy "product_images_owner_write"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'product-images'
    and exists (
      select 1 from public.user_roles ur
      where ur.user_id = auth.uid()
        and ur.role = 'owner'
        and ur.is_active = true
    )
  );

create policy "product_images_owner_update"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'product-images'
    and exists (
      select 1 from public.user_roles ur
      where ur.user_id = auth.uid()
        and ur.role = 'owner'
        and ur.is_active = true
    )
  )
  with check (
    bucket_id = 'product-images'
    and exists (
      select 1 from public.user_roles ur
      where ur.user_id = auth.uid()
        and ur.role = 'owner'
        and ur.is_active = true
    )
  );

create policy "product_images_owner_delete"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'product-images'
    and exists (
      select 1 from public.user_roles ur
      where ur.user_id = auth.uid()
        and ur.role = 'owner'
        and ur.is_active = true
    )
  );

-- ============================================================================
-- KasirHub — Bug Fixes for Atomic RPC Functions
-- 1) process_sale: validate qty > 0, discount >= 0, total_paid >= total,
--    enforce server price for cashiers, use stores.timezone for receipt_no
-- 2) get_owner_dashboard_metrics: subtract order_discount_amount from profit
-- 3) record_stock_adjustment: log pin_verified accurately
-- 4) void_transaction_with_pin: store readable actor name in voided_by
-- ============================================================================

-- 1. process_sale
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
    -- Cashiers must use server price unless Owner role overrides it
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

  -- Payments validation
  for v_pay in select * from jsonb_array_elements(coalesce(p_payload->'payments', '[]'::jsonb))
  loop
    v_pay_amt := coalesce((v_pay->>'amount')::numeric(14,2), 0);
    if v_pay_amt < 0 then
      raise exception 'Nominal pembayaran tidak boleh negatif.';
    end if;
    v_total_paid := v_total_paid + v_pay_amt;
  end loop;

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

-- 2. get_owner_dashboard_metrics (subtract order_discount_amount from profit!)
create or replace function public.get_owner_dashboard_metrics(
  p_store_id uuid,
  p_days int default 1
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org_id uuid;
  v_tz text;
  v_start timestamptz;
  v_revenue numeric(14,2) := 0;
  v_gross_profit numeric(14,2) := 0;
  v_order_discounts numeric(14,2) := 0;
  v_profit numeric(14,2) := 0;
  v_tx_count int := 0;
  v_recon_count int := 0;
  v_low_stock_count int := 0;
  v_top_products jsonb := '[]'::jsonb;
begin
  select organization_id, timezone into v_org_id, v_tz from public.stores where id = p_store_id;
  if v_org_id is null or not public.is_org_owner(v_org_id) then
    raise exception 'Akses metrik profit hanya untuk Owner.';
  end if;

  v_start := (date_trunc('day', now() at time zone v_tz) - ((greatest(p_days, 1) - 1) || ' days')::interval) at time zone v_tz;

  select coalesce(sum(total), 0), coalesce(sum(order_discount_amount), 0), count(*)
    into v_revenue, v_order_discounts, v_tx_count
  from public.transactions
  where store_id = p_store_id
    and status = 'completed'
    and occurred_at >= v_start;

  select coalesce(sum(ti.line_total - (ti.cost_price_snapshot * ti.qty)), 0)
    into v_gross_profit
  from public.transaction_items ti
  join public.transactions t on t.id = ti.transaction_id
  where t.store_id = p_store_id
    and t.status = 'completed'
    and t.occurred_at >= v_start;

  v_profit := v_gross_profit - v_order_discounts;

  select count(*) into v_recon_count
  from public.transactions
  where store_id = p_store_id and needs_reconciliation = true;

  select count(*) into v_low_stock_count
  from public.inventory i
  join public.product_variants pv on pv.id = i.variant_id
  where i.store_id = p_store_id
    and pv.is_active = true
    and pv.is_track_stock = true
    and i.qty <= i.min_stock;

  select coalesce(jsonb_agg(row_to_json(top_rows)), '[]'::jsonb)
    into v_top_products
  from (
    select
      ti.product_name_snapshot as product_name,
      ti.variant_label_snapshot as variant_label,
      sum(ti.qty) as qty_sold,
      sum(ti.line_total) as revenue
    from public.transaction_items ti
    join public.transactions t on t.id = ti.transaction_id
    where t.store_id = p_store_id
      and t.status = 'completed'
      and t.occurred_at >= v_start
    group by ti.product_name_snapshot, ti.variant_label_snapshot
    order by sum(ti.qty) desc
    limit 5
  ) top_rows;

  return jsonb_build_object(
    'timezone', v_tz,
    'period_start', v_start,
    'revenue', v_revenue,
    'estimated_profit', v_profit,
    'tx_count', v_tx_count,
    'reconciliation_count', v_recon_count,
    'low_stock_count', v_low_stock_count,
    'top_products', v_top_products
  );
end;
$$;

-- 3. record_stock_adjustment (accurate pin_verified flag)
create or replace function public.record_stock_adjustment(
  p_store_id uuid,
  p_variant_id uuid,
  p_qty_delta numeric,
  p_reason text,
  p_note text default null,
  p_pin text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org_id uuid;
  v_inv public.inventory%rowtype;
  v_var public.product_variants%rowtype;
  v_is_owner boolean := false;
  v_pin_ok boolean := false;
begin
  select organization_id into v_org_id from public.stores where id = p_store_id;
  if v_org_id is null or not public.has_store_access(p_store_id) then
    raise exception 'Akses ditolak.';
  end if;

  v_is_owner := public.is_org_owner(v_org_id);
  if p_pin is not null and length(trim(p_pin)) > 0 then
    v_pin_ok := public.verify_owner_pin(v_org_id, p_pin);
  end if;

  if not v_is_owner and not v_pin_ok then
    raise exception 'Penyesuaian stok memerlukan akses Owner atau PIN Override.';
  end if;

  select * into v_var from public.product_variants where id = p_variant_id and organization_id = v_org_id;
  insert into public.inventory (organization_id, store_id, variant_id, qty)
  values (v_org_id, p_store_id, p_variant_id, 0)
  on conflict (store_id, variant_id) do nothing;

  select * into v_inv from public.inventory
  where store_id = p_store_id and variant_id = p_variant_id for update;

  update public.inventory set qty = qty + p_qty_delta where id = v_inv.id;

  insert into public.stock_movements (
    organization_id, store_id, variant_id, reason,
    qty_delta, qty_before, qty_after, unit_cost,
    note, actor_user_id, actor_name
  ) values (
    v_org_id, p_store_id, p_variant_id, p_reason,
    p_qty_delta, v_inv.qty, v_inv.qty + p_qty_delta, v_var.cost_price,
    p_note, auth.uid(), case when v_is_owner then 'Owner' else 'Kasir (PIN)' end
  );

  insert into public.audit_logs (
    organization_id, store_id, action, entity_type, entity_id,
    summary, metadata, pin_verified, actor_user_id, actor_name
  ) values (
    v_org_id, p_store_id, 'stock_adjustment', 'product_variant', p_variant_id::text,
    format('Penyesuaian stok (%s): %s', p_reason, p_qty_delta),
    jsonb_build_object('reason', p_reason, 'qty_delta', p_qty_delta, 'note', p_note),
    v_pin_ok, auth.uid(), case when v_is_owner then 'Owner' else 'Kasir (PIN)' end
  );

  return jsonb_build_object('qty_after', v_inv.qty + p_qty_delta);
end;
$$;

-- 4. void_transaction_with_pin (readable voided_by name)
create or replace function public.void_transaction_with_pin(
  p_tx_id uuid,
  p_pin text,
  p_reason text default 'Void transaksi'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tx public.transactions%rowtype;
  v_item public.transaction_items%rowtype;
  v_inv public.inventory%rowtype;
  v_track boolean;
  v_actor_name text;
begin
  select * into v_tx from public.transactions where id = p_tx_id for update;
  if not found then
    raise exception 'Transaksi tidak ditemukan.';
  end if;
  if not public.has_store_access(v_tx.store_id) then
    raise exception 'Akses cabang ditolak.';
  end if;
  if v_tx.status = 'voided' then
    raise exception 'Transaksi sudah dibatalkan sebelumnya.';
  end if;
  if not public.verify_owner_pin(v_tx.organization_id, p_pin) then
    raise exception 'PIN Override Owner tidak valid.';
  end if;

  select coalesce(nullif(full_name, ''), role) into v_actor_name
  from public.user_roles
  where user_id = auth.uid() and organization_id = v_tx.organization_id
  limit 1;
  v_actor_name := coalesce(v_actor_name, 'Owner PIN Override');

  update public.transactions
  set status = 'voided',
      void_reason = p_reason,
      voided_at = now(),
      voided_by = v_actor_name
  where id = p_tx_id;

  for v_item in select * from public.transaction_items where transaction_id = p_tx_id
  loop
    select is_track_stock into v_track from public.product_variants where id = v_item.variant_id;
    if coalesce(v_track, true) then
      select * into v_inv from public.inventory
      where store_id = v_tx.store_id and variant_id = v_item.variant_id for update;

      if found then
        update public.inventory set qty = qty + v_item.qty where id = v_inv.id;
        insert into public.stock_movements (
          organization_id, store_id, variant_id, reason,
          qty_delta, qty_before, qty_after, unit_cost,
          reference_no, note, actor_user_id, actor_name
        ) values (
          v_tx.organization_id, v_tx.store_id, v_item.variant_id, 'void_restock',
          v_item.qty, v_inv.qty, v_inv.qty + v_item.qty, v_item.cost_price_snapshot,
          v_tx.receipt_no, p_reason, auth.uid(), v_actor_name || ' (PIN)'
        );
      end if;
    end if;
  end loop;

  insert into public.audit_logs (
    organization_id, store_id, action, entity_type, entity_id,
    summary, metadata, pin_verified, actor_user_id, actor_name
  ) values (
    v_tx.organization_id, v_tx.store_id, 'void_transaction', 'transaction', v_tx.id::text,
    format('Void nota %s — %s', v_tx.receipt_no, p_reason),
    jsonb_build_object('receipt_no', v_tx.receipt_no, 'total', v_tx.total, 'reason', p_reason),
    true, auth.uid(), v_actor_name
  );

  return jsonb_build_object('id', p_tx_id, 'status', 'voided');
end;
$$;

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

-- ============================================================================
-- KasirHub — Dynamic QRIS (Midtrans MPM) Gateway Charges Table & Realtime
-- Tracks dynamic QRIS charges generated via Midtrans Core API, synced via
-- signed webhook and/or active status check, and linked to POS transactions.
-- ============================================================================

create table if not exists public.payment_gateway_charges (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  transaction_id uuid unique references public.transactions(id) on delete set null,
  provider text not null default 'midtrans' check (provider in ('midtrans', 'xendit', 'simulator')),
  order_id text not null unique,
  external_transaction_id text,
  amount numeric(14,2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending', 'paid', 'expired', 'cancelled', 'failed')),
  qr_url text,
  qr_string text,
  issuer text,
  acquirer text,
  expires_at timestamptz,
  paid_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_pg_charges_store_created
  on public.payment_gateway_charges (store_id, created_at desc);

create trigger trg_payment_gateway_charges_updated_at
  before update on public.payment_gateway_charges
  for each row execute function public.set_updated_at();

alter table public.payment_gateway_charges enable row level security;

revoke all on public.payment_gateway_charges from anon;

create policy pg_charges_select on public.payment_gateway_charges
  for select to authenticated
  using (public.has_store_access(store_id));

create policy pg_charges_insert on public.payment_gateway_charges
  for insert to authenticated
  with check (public.has_store_access(store_id));

create policy pg_charges_update on public.payment_gateway_charges
  for update to authenticated
  using (public.has_store_access(store_id))
  with check (public.has_store_access(store_id));

-- Enable Supabase Realtime so POS screens receive instant webhook settlement updates
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.payment_gateway_charges;
    exception
      when duplicate_object then null;
    end;
  end if;
end;
$$;

-- ============================================================================
-- KasirHub — Seed Data Studi Kasus Awal: "Vape Store Pusat"
-- PIN Override Owner default: 123456 (di-hash dengan pgcrypto bcrypt)
-- ============================================================================

do $$
declare
  v_org_id uuid := '11111111-1111-1111-1111-111111111111';
  v_store_id uuid := '22222222-2222-2222-2222-222222222222';
  v_cat_device uuid := '33333333-0001-0001-0001-000000000001';
  v_cat_salt uuid := '33333333-0001-0001-0001-000000000002';
  v_cat_free uuid := '33333333-0001-0001-0001-000000000003';
  v_cat_coil uuid := '33333333-0001-0001-0001-000000000004';
  v_cat_acc uuid := '33333333-0001-0001-0001-000000000005';
  v_prod_oat uuid := '44444444-0001-0001-0001-000000000001';
  v_prod_berry uuid := '44444444-0001-0001-0001-000000000002';
  v_prod_oxva uuid := '44444444-0001-0001-0001-000000000003';
  v_prod_cart uuid := '44444444-0001-0001-0001-000000000004';
  v_prod_cotton uuid := '44444444-0001-0001-0001-000000000005';
  v_v1 uuid := '55555555-0001-0001-0001-000000000001';
  v_v2 uuid := '55555555-0001-0001-0001-000000000002';
  v_v3 uuid := '55555555-0001-0001-0001-000000000003';
  v_v4 uuid := '55555555-0001-0001-0001-000000000004';
  v_v5 uuid := '55555555-0001-0001-0001-000000000005';
  v_v6 uuid := '55555555-0001-0001-0001-000000000006';
  v_v7 uuid := '55555555-0001-0001-0001-000000000007';
  v_v8 uuid := '55555555-0001-0001-0001-000000000008';
begin
  insert into public.organizations (id, name, slug, owner_pin_hash, discount_pin_threshold_pct)
  values (v_org_id, 'Vape Store Pusat', 'vape-store-pusat', crypt('123456', gen_salt('bf')), 10.00)
  on conflict (id) do nothing;

  insert into public.stores (id, organization_id, name, code, address, phone, wa_number, timezone)
  values (
    v_store_id, v_org_id, 'Vape Store Pusat — Kemang', 'VSP-01',
    'Jl. Kemang Raya No. 42, Jakarta Selatan', '021-7190042', '6281234567890', 'Asia/Jakarta'
  )
  on conflict (id) do nothing;

  insert into public.categories (id, organization_id, name, slug, sort_order) values
    (v_cat_device, v_org_id, 'Device & Pod', 'device-pod', 1),
    (v_cat_salt, v_org_id, 'Liquid Saltnic', 'liquid-saltnic', 2),
    (v_cat_free, v_org_id, 'Liquid Freebase', 'liquid-freebase', 3),
    (v_cat_coil, v_org_id, 'Coil & Cartridge', 'coil-cartridge', 4),
    (v_cat_acc, v_org_id, 'Aksesoris', 'aksesoris', 5)
  on conflict (id) do nothing;

  insert into public.attribute_definitions (organization_id, key, label, data_type, options, sort_order) values
    (v_org_id, 'rasa', 'Rasa', 'text', '[]'::jsonb, 1),
    (v_org_id, 'kadar_nikotin', 'Kadar Nikotin', 'select', '["0mg","3mg","6mg","9mg","12mg","15mg","20mg","25mg","30mg","35mg","50mg"]'::jsonb, 2),
    (v_org_id, 'ukuran_ml', 'Ukuran Botol (ml)', 'select', '["15ml","30ml","60ml","100ml"]'::jsonb, 3),
    (v_org_id, 'tahun_cukai', 'Tahun Pita Cukai', 'select', '["2024","2025","2026"]'::jsonb, 4),
    (v_org_id, 'warna', 'Warna', 'text', '[]'::jsonb, 5),
    (v_org_id, 'resistansi', 'Resistansi (Ohm)', 'select', '["0.4","0.6","0.8","1.0","1.2"]'::jsonb, 6)
  on conflict (organization_id, key) do nothing;

  insert into public.products (id, organization_id, category_id, name, brand, description, unit) values
    (v_prod_oat, v_org_id, v_cat_free, 'Oat Drips V1 Original', 'Steam Queen Juice', 'Creamy oat milk klasik dengan rasa gurih manis.', 'botol'),
    (v_prod_berry, v_org_id, v_cat_salt, 'Foom Berry Ice', 'FOOM Lab', 'Saltnic berry dingin dengan throat hit halus.', 'botol'),
    (v_prod_oxva, v_org_id, v_cat_device, 'OXVA Xlim Pro 2 Pod Kit', 'OXVA', 'Pod system layar HD, baterai 1300mAh, output hingga 30W.', 'unit'),
    (v_prod_cart, v_org_id, v_cat_coil, 'OXVA Xlim Top Fill Cartridge', 'OXVA', 'Cartridge pengganti anti bocor untuk seri Xlim.', 'pcs'),
    (v_prod_cotton, v_org_id, v_cat_acc, 'Cotton Bacon Prime', 'Wick N Vape', 'Kapas organik murni untuk RDA/RTA.', 'pack')
  on conflict (id) do nothing;

  -- Note: v1 and v2 share barcode 8991002003001 (beda tahun pita cukai 2025 vs 2026)
  insert into public.product_variants (id, organization_id, product_id, sku, barcode, variant_label, attributes, cost_price, sell_price) values
    (v_v1, v_org_id, v_prod_oat, 'OAT-V1-3MG-25', '8991002003001', '3mg · 60ml · Cukai 2025', '{"rasa":"Original Oat","kadar_nikotin":"3mg","ukuran_ml":"60ml","tahun_cukai":"2025"}'::jsonb, 108000, 145000),
    (v_v2, v_org_id, v_prod_oat, 'OAT-V1-3MG-26', '8991002003001', '3mg · 60ml · Cukai 2026', '{"rasa":"Original Oat","kadar_nikotin":"3mg","ukuran_ml":"60ml","tahun_cukai":"2026"}'::jsonb, 118000, 155000),
    (v_v3, v_org_id, v_prod_oat, 'OAT-V1-6MG-26', '8991002003002', '6mg · 60ml · Cukai 2026', '{"rasa":"Original Oat","kadar_nikotin":"6mg","ukuran_ml":"60ml","tahun_cukai":"2026"}'::jsonb, 118000, 155000),
    (v_v4, v_org_id, v_prod_berry, 'FOM-BRY-30MG-26', '8992001001001', '30mg · 30ml · Cukai 2026', '{"rasa":"Berry Ice","kadar_nikotin":"30mg","ukuran_ml":"30ml","tahun_cukai":"2026"}'::jsonb, 82000, 115000),
    (v_v5, v_org_id, v_prod_oxva, 'OXV-XLIM2-BLK', '6973000101011', 'Carbon Black', '{"warna":"Carbon Black"}'::jsonb, 265000, 340000),
    (v_v6, v_org_id, v_prod_oxva, 'OXV-XLIM2-SLV', '6973000101012', 'Platinum Gray', '{"warna":"Platinum Gray"}'::jsonb, 265000, 340000),
    (v_v7, v_org_id, v_prod_cart, 'OXV-CRT-06', '6973000202006', '0.6 Ohm (Eceran)', '{"resistansi":"0.6"}'::jsonb, 27000, 40000),
    (v_v8, v_org_id, v_prod_cotton, 'ACC-CBP-01', '8500001122334', 'Standard Pack', '{}'::jsonb, 42000, 65000)
  on conflict (id) do nothing;

  insert into public.inventory (organization_id, store_id, variant_id, qty, min_stock) values
    (v_org_id, v_store_id, v_v1, 4, 5),
    (v_org_id, v_store_id, v_v2, 18, 5),
    (v_org_id, v_store_id, v_v3, 12, 5),
    (v_org_id, v_store_id, v_v4, 22, 6),
    (v_org_id, v_store_id, v_v5, 7, 3),
    (v_org_id, v_store_id, v_v6, 2, 3),
    (v_org_id, v_store_id, v_v7, 35, 10),
    (v_org_id, v_store_id, v_v8, 0, 4)
  on conflict (store_id, variant_id) do nothing;
end;
$$;
