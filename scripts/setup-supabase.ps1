# KasirHub — Script Otomasi Setup Supabase (Akun Baru / Mandiri)
# Menjalankan: login -> link project -> push migrasi -> seed -> tulis .env.local
# Jalankan di PowerShell: powershell -ExecutionPolicy Bypass -File .\scripts\setup-supabase.ps1

$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

Write-Host "`n=== KasirHub Supabase Auto-Setup ===" -ForegroundColor Cyan

# 1. Login ke akun Supabase lain (membuka browser)
Write-Host "`n[1/5] Login ke akun Supabase yang diinginkan..." -ForegroundColor Yellow
npx --yes supabase@latest login

# 2. Minta Project Ref dari akun tersebut (atau tampilkan daftar project)
Write-Host "`n[2/5] Daftar project di akun Supabase Anda:" -ForegroundColor Yellow
npx --yes supabase@latest projects list

$ProjectRef = Read-Host "`nMasukkan PROJECT_REF (kolom 'REFERENCE ID') yang ingin dipakai untuk KasirHub"
if ([string]::IsNullOrWhiteSpace($ProjectRef)) {
    Write-Host "Dibatalkan: PROJECT_REF kosong." -ForegroundColor Red
    exit 1
}

# 3. Link project lokal ke Supabase remote
Write-Host "`n[3/5] Menghubungkan folder lokal ke project $ProjectRef..." -ForegroundColor Yellow
npx --yes supabase@latest link --project-ref $ProjectRef

# 4. Push migrasi SQL + seed
Write-Host "`n[4/5] Menjalankan migrasi database & seed Vape Store Pusat..." -ForegroundColor Yellow
npx --yes supabase@latest db push --include-seed

# 5. Ambil API keys dan tulis .env.local (hanya URL + Publishable/Anon key publik)
Write-Host "`n[5/5] Membuat file .env.local..." -ForegroundColor Yellow
$KeysJson = npx --yes supabase@latest projects api-keys --project-ref $ProjectRef --output json | ConvertFrom-Json
$AnonKey = ($KeysJson | Where-Object { $_.name -eq "publishable" -or $_.name -eq "anon" } | Select-Object -First 1).api_key
$ProjectUrl = "https://$ProjectRef.supabase.co"

if ([string]::IsNullOrWhiteSpace($AnonKey)) {
    Write-Host "Tidak bisa membaca anon/publishable key otomatis. Silakan isi manual di .env.local." -ForegroundColor DarkYellow
    $AnonKey = Read-Host "Tempel NEXT_PUBLIC_SUPABASE_ANON_KEY"
}

$EnvContent = @"
NEXT_PUBLIC_SUPABASE_URL=$ProjectUrl
NEXT_PUBLIC_SUPABASE_ANON_KEY=$AnonKey
NEXT_PUBLIC_DISCOUNT_PIN_THRESHOLD=10
"@

Set-Content -Path ".env.local" -Value $EnvContent -Encoding UTF8
Write-Host "`nSelesai! File .env.local berhasil dibuat dan database siap dipakai." -ForegroundColor Green
Write-Host "Jalankan 'npm run dev' untuk mulai memakai KasirHub dengan Supabase asli.`n" -ForegroundColor Cyan
