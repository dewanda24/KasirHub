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
