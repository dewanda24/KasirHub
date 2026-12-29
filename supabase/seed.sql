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
