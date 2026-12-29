# Blueprint Arsitektur — KasirHub (Fase 1)

> Blueprint ini merangkum seluruh keputusan desain untuk membangun **KasirHub** — aplikasi **PWA Kasir & Manajemen Stok Modular** multi-tenant & multi-cabang dengan studi kasus awal **"Vape Store Pusat"** di `d:\KasirHub`.

---

## 1. Tech Stack & Prinsip Desain
- **Framework:** Next.js (App Router) + TypeScript
- **Styling & Icons:** Tailwind CSS + Lucide Icons
- **Backend:** Supabase (PostgreSQL + Auth + Storage + Realtime)
- **Offline Layer (POS):** Dexie.js (IndexedDB) + Serwist Service Worker
- **Hardware & Media:** `@zxing/browser` / `html5-qrcode` (kamera), keyboard-wedge USB/Bluetooth scanner input, WebP client-side compression (Supabase Storage)
- **UI/UX:** Light-mode default, editorial minimalis, kontras tinggi, *whitespace* lega, tipografi bersih, tombol besar *touch-friendly* (tablet & HP), Bahasa Indonesia (`id-ID`, format Rupiah).
- **Dual Mode:** Koneksi Supabase asli (`.env`) dengan **fallback mode lokal/demo otomatis** (seeded di browser/IndexedDB) jika kredensial Supabase belum diisi.

---

## 2. Arsitektur Database Multi-Tenant (2 Level)

```mermaid
flowchart TD
  ORG["organizations (Brand / Usaha)"] --> STORE["stores (Cabang + timezone + wa_number)"]
  ORG --> CAT["categories"]
  ORG --> ATTR["attribute_definitions"]
  ORG --> PROD["products (Master Katalog)"]
  PROD --> VAR["product_variants (JSONB attributes + WAC cost_price)"]
  STORE --> INV["inventory (qty NUMERIC, min_stock, price_override)"]
  VAR --> INV
  STORE --> MOV["stock_movements (Append-only Ledger)"]
  VAR --> MOV
  STORE --> SHIFT["shifts & cash_drawer_movements"]
  STORE --> TX["transactions (client_tx_id idempotent)"]
  TX --> TXI["transaction_items (snapshots HPP/harga/atribut)"]
  TX --> TXP["transaction_payments (split payment + verifikasi)"]
  ORG --> CUST["customers (nama & no. WA)"]
  STORE --> AUDIT["audit_logs"]
```

### Prinsip Skema Kunci
1. **Tenancy 2 level:** `organization_id` (usaha/brand) + `store_id` (cabang). Katalog master berada di level `organization_id`; stok, harga *override*, transaksi, shift, dan pergerakan stok berada di level `store_id`.
2. **Atribut Dinamis Hybrid:**
   - `attribute_definitions` mendefinisikan skema atribut per kategori/organisasi (tipe teks/angka/dropdown, opsi baku). Untuk vape: `Rasa`, `Kadar Nikotin`, `Ukuran Botol (ml)`, `Tahun Pita Cukai`.
   - `product_variants.attributes` bertipe `JSONB` dengan **GIN index** untuk pencarian & filter cepat.
3. **Kuantitas & Moneter:** Semua `qty` bertipe **`NUMERIC(14,3)`** (siap sektor timbangan/pecahan di masa depan); semua nominal uang bertipe **`NUMERIC(14,2)`**.
4. **HPP Weighted Average Cost (WAC) & Snapshot:**
   - Saat *Stock In* via RPC, `cost_price` varian otomatis dihitung ulang dengan *Weighted Average Cost*.
   - `transaction_items` menyimpan `cost_price_snapshot`, `unit_price_snapshot`, `variant_label_snapshot`, dan `attributes_snapshot` agar laporan profit historis tidak berubah.
5. **Buku Besar Stok (`stock_movements`):** *Append-only* dengan alasan: `pembelian`, `penjualan`, `void_restock`, `retur_pelanggan`, `opname`, `rusak`, `hilang`, `expired`, `tester`, `pemakaian_internal`, `retur_supplier`.
6. **Varian & Notifikasi Stok Kritis:** Flag `is_active` dan `is_track_stock` agar produk *discontinued* tidak memenuhi notifikasi stok kritis.
7. **Operasional Kasir:**
   - `shifts` & `cash_drawer_movements` (modal awal, kas masuk/keluar operasional, tutup shift, *expected vs actual cash*).
   - `transaction_payments` (split payment: Tunai, QRIS, Transfer + status `paid` / `pending_verification` + `reference_no`).
   - `transactions` mendukung `client_tx_id` (`UNIQUE` untuk idempotency sync offline), `needs_reconciliation`, serta kolom opsional `tax_amount` & `rounding_amount` (default `0`, disembunyikan dari UI Fase 1 agar siap lintas sektor).
   - `audit_logs` mencatat void, retur, diskon besar, penyesuaian stok, dan verifikasi PIN override.
8. **Keamanan & RLS:**
   - `user_roles` memetakan user ke `organization_id`, `store_id`, dan role (`owner` / `cashier`).
   - **PIN Override Owner/Supervisor** disimpan sebagai hash (`pgcrypto` / SHA-256 salted) dan diverifikasi via PostgreSQL RPC.
   - Seluruh policy RLS memakai `USING` dan `WITH CHECK`; `cashier` **diblokir** membaca `cost_price` & agregat profit di level DB.
   - **Katalog Publik (`anon`)** tidak mengakses tabel inti secara langsung — wajib lewat **`public_catalog_view`** (hanya kolom aman + status `Tersedia` / `Menipis` / `Habis`, tanpa HPP & tanpa angka stok pasti).
9. **Timezone Toko:** Kolom `stores.timezone` (default `Asia/Jakarta`) digunakan untuk perhitungan "Omzet Hari Ini", bukan UTC server.

---

## 3. Cakupan Modul Fase 1

| Modul | Mode | Fitur Utama |
|---|---|---|
| **Auth & Navigasi** | Online (sesi ter-cache) | Login Supabase (`owner`, `cashier`), proteksi route, navigasi responsif (Kasir, Dashboard Owner, Stok, Katalog Publik). Quick role switcher hanya aktif di *demo mode*. |
| **Kasir / POS** | **Offline-First** (Dexie + Serwist) | Filter kategori & search cepat, scan kamera + input USB/Bluetooth scanner, **picker otomatis saat barcode cocok >1 varian** (beda tahun pita cukai), **Hold Cart**, pelanggan ringan (nama + WA), diskon item/nota (PIN override di atas batas), **Split Payment** (Tunai/QRIS/Transfer + verifikasi), **Shift & Laci Kas**, antrian sync offline + indikator status sync, Void dengan PIN override, struk digital WhatsApp (teks & gambar) + print thermal 58mm/80mm. |
| **Dashboard Owner** | Online-first | Angka besar 3 detik: Omzet Hari Ini (berbasis timezone toko), Estimasi Profit, Jumlah Transaksi, Top 5 Produk; Notifikasi Stok Kritis; Notifikasi Konflik Sinkronisasi (`needs_reconciliation`); Log Audit Kasir (void, diskon, kas keluar/selisih shift); Export CSV transaksi. |
| **Manajemen Produk & Stok** | Online-first | CRUD Produk & multi-varian dinamis (berdasarkan `attribute_definitions`), upload foto WebP ke Supabase Storage + placeholder editorial, *Stock In* (otomatis hitung ulang WAC), *Stock Out / Opname* (termasuk alasan `tester`, `rusak`, `hilang`, `expired`, `pemakaian_internal`, `retur_supplier`), Riwayat `stock_movements`, Export CSV stok. |
| **Katalog Pelanggan** | Online (Read-only `anon`) | Pop-up verifikasi usia **21+**, meta `noindex`/`nofollow`, tampilan ringan status stok real-time (`Tersedia` / `Menipis` / `Habis`), tanpa HPP, tombol **"Tanya / Keep Barang via WhatsApp"** dengan pesan otomatis + disclaimer bahwa stok belum terkunci sebelum dikonfirmasi admin. |

---

## 4. Rencana Tahapan Eksekusi

1. **Pondasi Proyek & Konfigurasi PWA:** Inisialisasi Next.js App Router + Tailwind + Lucide + Serwist SW + manifest PWA (`d:\KasirHub`) + desain token editorial minimalis (light-mode).
2. **Skema SQL Supabase Lengkap:** Migrasi SQL berisi tabel, index GIN, fungsi RPC atomik (`process_sale`, `record_stock_in`, `record_stock_adjustment`, `void_transaction_with_pin`, `get_owner_dashboard_metrics`), RLS policies, `public_catalog_view`, Storage bucket policy, dan seed data realistis **Vape Store Pusat** (device, liquid saltnic/freebase variasi nikotin & pita cukai 2025/2026 termasuk contoh barcode sama, coil/cartridge, aksesoris).
3. **Data Layer & Offline Sync Engine:** Client Supabase + repository interface dengan fallback lokal otomatis (IndexedDB/Dexie) + offline checkout queue idempotent (`client_tx_id`) + flag rekonsiliasi konflik + seed lokal otomatis saat mode demo.
4. **Modul POS / Kasir:** Grid produk, filter, pencarian/scanner barcode + picker varian kembar, Hold Cart, keranjang & diskon, modal shift/laci kas, split payment & kembalian, PIN override modal, struk digital WA (teks & gambar canvas/PNG) + CSS thermal 58mm/80mm.
5. **Modul Dashboard Owner & Manajemen Stok:** Ringkasan KPI 3 detik, alert stok kritis & konflik sync, audit log & export CSV; CRUD produk + varian dinamis + kompresi foto WebP + Stock In (WAC) + Stock Opname/Out.
6. **Modul Katalog Publik (21+):** Route `/katalog` ringan, gate 21+, `noindex`, status ketersediaan real-time, tombol Keep via WhatsApp + disclaimer.
7. **Verifikasi End-to-End:** Build Next.js, uji alur penuh (tambah produk → Stock In → shift kasir → checkout POS online & offline → sync ulang → potong stok & update omzet/profit dashboard → void dengan PIN → cek katalog publik).
