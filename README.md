# KasirHub

[![Live App](https://img.shields.io/badge/Live_App-kasirhub--seven.vercel.app-0F766E?style=flat&logo=vercel&logoColor=white)](https://kasirhub-seven.vercel.app)
![Next.js 15](https://img.shields.io/badge/Next.js-15-000000?style=flat&logo=nextdotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat&logo=typescript&logoColor=white)
![Tailwind CSS v4](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat&logo=tailwindcss&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL_%2B_RLS-3ECF8E?style=flat&logo=supabase&logoColor=white)
![PWA Offline-First](https://img.shields.io/badge/PWA-Offline--First-0F766E?style=flat)
![Midtrans QRIS](https://img.shields.io/badge/Midtrans-QRIS_Dinamis-002855?style=flat)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

**Aplikasi PWA Kasir (POS) offline-first & manajemen stok modular multi-tenant dan multi-cabang** — dibangun dengan Next.js App Router, TypeScript, Tailwind CSS v4, Supabase, Dexie.js + Serwist PWA, dan integrasi **QRIS MPM Dinamis (Midtrans Core API)**.

* **Live App (POS & Owner):** https://kasirhub-seven.vercel.app
* **Katalog Publik (21+):** https://kasirhub-seven.vercel.app/katalog

> Studi kasus awal bawaan: **Vape Store Pusat** (dukungan pita cukai beda tahun pada barcode kembar, verifikasi usia 21+, serta katalog publik `noindex` dengan alur keep via WhatsApp). Detail desain lengkap tersedia di [`BLUEPRINT.md`](./BLUEPRINT.md).

---

## Tampilan Aplikasi

### Layar Kasir / POS (`/pos`)
![Layar Kasir POS KasirHub](./docs/screenshots/pos.png)

### Dashboard Owner (`/dashboard`)
![Dashboard Owner KasirHub](./docs/screenshots/dashboard.png)

### Katalog Publik 21+ (`/katalog`)
![Katalog Publik KasirHub](./docs/screenshots/katalog.png)

---

## Fitur Utama

### 1. Kasir / POS Offline-First (`/pos`)
* **Offline-First & Idempotent Sync:** Transaksi tetap berjalan saat internet mati (tersimpan di IndexedDB via Dexie.js + Service Worker Serwist) dan otomatis disinkronkan menggunakan `client_tx_id` idempotent saat online kembali, lengkap dengan deteksi rekonsiliasi stok minus.
* **Scan Barcode Lengkap:** Kamera HP/tablet/webcam (`@zxing/browser`), scanner USB/Bluetooth (*keyboard-wedge*), pencarian cepat (`F2`), serta **Duplicate Barcode Picker** otomatis untuk varian dengan barcode sama (mis. beda tahun pita cukai).
* **Pembayaran Fleksibel & Aman:**
  * **Tunai**, **QRIS Dinamis Otomatis (Midtrans Core API + Realtime/Polling)**, **QRIS Statis Manual** (cadangan offline), **Transfer Bank**, dan **Split Payment**.
  * Proteksi *overpayment* non-tunai (kembalian hanya dari tunai) dan verifikasi PIN Override Owner untuk diskon di atas ambang batas.
* **Shift & Laci Kas:** Modal awal, kas masuk/keluar operasional, hitung *expected cash* akurat pada *split payment*, selisih kas tutup shift, serta opsi wajib buka shift sebelum transaksi.
* **Hold Cart & Struk:** Tahan/pulihkan keranjang, cetak thermal **58mm / 80mm**, kirim struk teks WhatsApp, dan ekspor struk PNG.

### 2. Dashboard Owner (`/dashboard`)
* Ringkasan omzet, estimasi profit berbasis *snapshot* HPP historis, jumlah transaksi, grafik tren harian berbasis *timezone* cabang, dan komposisi metode pembayaran.
* Notifikasi stok kritis dengan tombol *Quick Stock In*, panel rekonsiliasi konflik sinkronisasi offline, panel verifikasi pembayaran `pending_verification → paid`, log audit kasir, void nota ber-PIN, dan Export CSV.

### 3. Manajemen Produk & Stok (`/stok`)
* CRUD produk & multi-varian dinamis (`JSONB` + skema `attribute_definitions`) melalui RPC atomik `save_product_with_variants` tanpa risiko *partial write*.
* Scan barcode kamera & USB langsung di form produk dan pencarian stok, kompresi gambar **WebP** di browser (upload terisolasi per tenant di Supabase Storage).
* **Stock In** otomatis menghitung ulang HPP **Weighted Average Cost (WAC)**, **Stock Out / Opname** (`tester`, `rusak`, `hilang`, `expired`, `retur_supplier`, dll.), dan buku besar stok *append-only* (`stock_movements`).

### 4. Katalog Publik 21+ (`/katalog`)
* Read-only melalui `public_catalog_view` (tanpa HPP dan tanpa angka stok pasti — hanya status `Tersedia` / `Menipis` / `Habis`), dilengkapi gate usia **21+**, meta `noindex`/`nofollow`, filter multi-atribut, dan tombol **Tanya / Keep via WhatsApp**.

---

## Arsitektur & Keamanan

* **Multi-Tenant 2 Level:** `organization_id` (brand/usaha) + `store_id` (cabang) dengan dukungan multi-cabang dan *timezone* per toko.
* **Defense-in-Depth di PostgreSQL:**
  * Row Level Security (`USING` + `WITH CHECK`) pada seluruh tabel.
  * Kolom HPP (`cost_price`, `cost_price_snapshot`) dicabut akses `SELECT`-nya untuk role `cashier` langsung di level kolom PostgreSQL.
  * Transaksi penjualan, void, Stock In WAC, opname, verifikasi pembayaran, dan simpan produk berjalan melalui PostgreSQL RPC `SECURITY DEFINER` atomik.
  * Bucket `product-images` dibatasi hanya untuk Owner pada folder `organization_id` miliknya.
  * Webhook Midtrans memverifikasi signature **SHA-512** (`crypto.timingSafeEqual`) serta kecocokan `gross_amount`.
* **Dual Mode Otomatis:** Jika `.env.local` belum diisi kredensial Supabase, aplikasi otomatis berjalan di **Mode Demo Lokal** (IndexedDB ter-seed otomatis, PIN Owner default `123456`).

---

## Tech Stack

* **Frontend & API:** Next.js 15 (App Router), React 19, TypeScript (`strict`), Tailwind CSS v4, Lucide Icons
* **Database & Auth:** Supabase (PostgreSQL, Auth, Storage, Realtime)
* **Offline & PWA:** Dexie.js (IndexedDB), Serwist Service Worker
* **Pembayaran & Scanner:** Midtrans Core API (QRIS MPM Dinamis), `@zxing/browser`
* **Testing & Lint:** Vitest (`fake-indexeddb`), ESLint 9 (`eslint-config-next`)

---

## Struktur Proyek

```text
KasirHub/
├── scripts/
│   └── setup-supabase.ps1     # Script otomasi link & push migrasi Supabase
├── supabase/
│   ├── migrations/            # 7 migrasi SQL terurut (skema, RLS, RPC, QRIS)
│   ├── seed.sql               # Seed data awal Vape Store Pusat
│   └── all_in_one_setup.sql   # Gabungan siap tempel di SQL Editor Supabase
├── src/
│   ├── app/
│   │   ├── api/payments/midtrans/ # Endpoint QRIS Dinamis (qris, status, cancel, webhook)
│   │   ├── dashboard/         # Dashboard Owner
│   │   ├── katalog/           # Katalog Publik 21+ (noindex)
│   │   ├── login/             # Login Supabase / Mode Demo
│   │   ├── pos/               # Layar Kasir Offline-First
│   │   └── stok/              # Manajemen Produk, Varian & Buku Besar Stok
│   ├── components/            # Komponen POS, Dashboard, Stok, Katalog & Layout
│   ├── hooks/                 # AppContext (auth/sync/shift) & USB barcode wedge
│   └── lib/                   # Repository (data/local/supabase), Midtrans, receipt, tests
├── BLUEPRINT.md               # Blueprint arsitektur lengkap
└── .env.example               # Template variabel lingkungan
```

---

## Mulai Cepat (Quick Start)

### 1. Instalasi & Mode Demo Lokal
Tanpa konfigurasi database apa pun, KasirHub bisa langsung dijalankan dalam mode demo lokal:

```bash
git clone https://github.com/dewanda24/KasirHub.git
cd KasirHub
npm install
npm run dev
```

Buka `http://localhost:3000` (PIN Override Owner di mode demo: `123456`).

### 2. Hubungkan ke Supabase (Produksi / Live)
1. Salin `.env.example` menjadi `.env.local` lalu isi `NEXT_PUBLIC_SUPABASE_URL` dan `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
2. Terapkan migrasi database ke project Supabase:
   ```bash
   npx supabase link --project-ref <PROJECT_REF>
   npx supabase db push --remote
   ```
   *(Atau jalankan `powershell -ExecutionPolicy Bypass -File .\scripts\setup-supabase.ps1`, atau tempel isi [`supabase/all_in_one_setup.sql`](./supabase/all_in_one_setup.sql) di SQL Editor Supabase.)*

### 3. Aktifkan QRIS Dinamis Otomatis (Midtrans Sandbox / Production)
1. Ambil **Server Key** dari [Midtrans Sandbox Dashboard](https://dashboard.sandbox.midtrans.com) (`Settings → Access Keys`).
2. Tambahkan ke `.env.local` (jangan pakai prefix `NEXT_PUBLIC_`):
   ```env
   MIDTRANS_SERVER_KEY=SB-Mid-server-...
   MIDTRANS_IS_PRODUCTION=false
   MIDTRANS_QRIS_ACQUIRER=gopay
   SUPABASE_SERVICE_ROLE_KEY=... # wajib untuk webhook di server produksi
   ```
3. Untuk uji coba lokal, salin URL QR dari modal QRIS Dinamis lalu bayar di [Midtrans QRIS Simulator](https://simulator.sandbox.midtrans.com/v2/qris/index).
4. Di server produksi (mis. Vercel), atur **Payment Notification URL** Midtrans ke:
   ```text
   https://<domain-anda>/api/payments/midtrans/webhook
   ```

---

## Variabel Lingkungan

| Variabel | Wajib | Keterangan |
| :--- | :---: | :--- |
| `NEXT_PUBLIC_SUPABASE_URL` | Opsional* | URL project Supabase (*kosong = Mode Demo Lokal*) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Opsional* | Anon/Publishable key Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | Produksi Webhook | Dipakai server webhook Midtrans untuk update status otomatis |
| `NEXT_PUBLIC_DISCOUNT_PIN_THRESHOLD` | Opsional | Batas diskon kasir (%) sebelum wajib PIN Owner (default `10`) |
| `MIDTRANS_SERVER_KEY` | QRIS Dinamis | Server Key Midtrans Sandbox (`SB-Mid-server-...`) atau Production |
| `MIDTRANS_IS_PRODUCTION` | Opsional | `false` untuk Sandbox (default), `true` untuk Production |
| `MIDTRANS_QRIS_ACQUIRER` | Opsional | Acquirer QRIS Midtrans (default `gopay`) |

---

## Perintah Pengembangan

```bash
npm run dev        # Menjalankan server pengembangan Next.js
npm run build      # Build produksi Next.js + bundle PWA Service Worker
npm run start      # Menjalankan hasil build produksi
npm run lint       # Pemeriksaan ESLint
npm run typecheck  # Pemeriksaan TypeScript (tsc --noEmit)
npm test           # Menjalankan seluruh unit test Vitest
```

---

## Lisensi

Proyek ini dilisensikan di bawah **MIT License** — lihat file [`LICENSE`](./LICENSE) untuk detail lengkap.
