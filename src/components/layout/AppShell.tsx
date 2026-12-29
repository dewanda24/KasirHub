"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ShoppingBag,
  LayoutDashboard,
  Boxes,
  ExternalLink,
  Wifi,
  WifiOff,
  RefreshCw,
  AlertCircle,
  Shield,
  User,
  LogOut,
  Lock,
  Store as StoreIcon,
} from "lucide-react";
import { useAppContext } from "@/hooks/useAppContext";

interface AppShellProps {
  children: React.ReactNode;
  fullHeight?: boolean;
}

const NAV_ITEMS = [
  { href: "/pos", label: "Kasir", icon: ShoppingBag, ownerOnly: false },
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, ownerOnly: true },
  { href: "/stok", label: "Stok", icon: Boxes, ownerOnly: true },
  { href: "/katalog", label: "Katalog", icon: ExternalLink, ownerOnly: false },
];

export function AppShell({ children, fullHeight = false }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    mode,
    authLoading,
    isAuthenticated,
    session,
    stores,
    activeStore,
    isOnline,
    simulatedOffline,
    pendingSyncCount,
    failedSyncCount,
    isSyncing,
    setDemoRole,
    setActiveStoreId,
    setSimulatedOffline,
    syncNow,
    signOut,
  } = useAppContext();

  const visibleNav = NAV_ITEMS.filter(
    (item) => !item.ownerOnly || session.role === "owner"
  );

  // Supabase auth guard for internal pages (POS / Dashboard / Stok)
  if (mode === "supabase" && !authLoading && !isAuthenticated) {
    return (
      <div className="min-h-screen bg-[#fafaf9] flex items-center justify-center p-4">
        <div className="w-full max-w-sm rounded-2xl bg-white border border-zinc-200 p-7 text-center space-y-4 shadow-sm">
          <div className="h-12 w-12 rounded-2xl bg-zinc-900 text-white mx-auto flex items-center justify-center">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-zinc-900">
              Login Diperlukan
            </h1>
            <p className="text-xs text-zinc-500 mt-1 leading-relaxed">
              KasirHub terhubung ke Supabase produksi. Masuk dengan akun{" "}
              <strong>Owner</strong> atau <strong>Kasir</strong> untuk
              mengakses halaman ini.
            </p>
          </div>
          <Link
            href="/login"
            className="block w-full rounded-xl bg-zinc-900 py-3 text-sm font-medium text-white hover:bg-zinc-800 transition-colors"
          >
            Masuk ke KasirHub
          </Link>
          <Link
            href="/katalog"
            className="block text-xs font-medium text-teal-700 hover:underline"
          >
            Buka Katalog Publik (21+) →
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`min-h-screen flex flex-col bg-[#fafaf9] text-zinc-900 ${
        fullHeight ? "lg:h-screen lg:overflow-hidden" : ""
      }`}
    >
      {/* Top Bar */}
      <header className="sticky top-0 z-40 h-14 border-b border-zinc-200 bg-white/95 backdrop-blur px-3 sm:px-5 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-4 min-w-0">
          <Link href="/pos" className="flex items-center gap-2 shrink-0">
            <span className="h-8 w-8 rounded-lg bg-zinc-900 text-white flex items-center justify-center">
              <StoreIcon className="h-4 w-4" />
            </span>
            <span className="font-semibold tracking-tight text-sm sm:text-base text-zinc-900">
              KasirHub
            </span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider border ${
                mode === "supabase"
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-amber-50 text-amber-800 border-amber-200"
              }`}
            >
              {mode === "supabase" ? "LIVE" : "DEMO"}
            </span>
          </Link>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex items-center gap-1">
            {visibleNav.map((item) => {
              const active = pathname.startsWith(item.href);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                    active
                      ? "bg-zinc-900 text-white"
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-2 shrink-0">
          {stores.length > 1 && (
            <select
              aria-label="Pilih cabang aktif"
              value={activeStore?.id ?? ""}
              onChange={(e) => setActiveStoreId(e.target.value)}
              className="hidden sm:block max-w-[190px] truncate rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 outline-none focus:border-zinc-400"
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.name.replace("Vape Store Pusat — ", "")}
                </option>
              ))}
            </select>
          )}

          {/* Sync Status Pill */}
          <button
            type="button"
            onClick={() => {
              if (pendingSyncCount > 0 && isOnline) {
                void syncNow();
              } else {
                setSimulatedOffline(!simulatedOffline);
              }
            }}
            title={
              pendingSyncCount > 0 && isOnline
                ? "Klik untuk sinkronisasi sekarang"
                : simulatedOffline
                ? "Mode simulasi offline aktif — klik untuk kembali online"
                : "Klik untuk simulasi mode offline POS"
            }
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
              failedSyncCount > 0
                ? "border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100"
                : !isOnline
                ? "border-amber-300 bg-amber-50 text-amber-800"
                : pendingSyncCount > 0
                ? "border-teal-300 bg-teal-50 text-teal-800"
                : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
            }`}
          >
            {isSyncing ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-teal-700" />
            ) : failedSyncCount > 0 ? (
              <AlertCircle className="h-3.5 w-3.5 text-rose-600" />
            ) : isOnline ? (
              <Wifi className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <WifiOff className="h-3.5 w-3.5 text-amber-600" />
            )}
            <span className="hidden sm:inline">
              {isSyncing
                ? "Sync..."
                : failedSyncCount > 0
                ? `${failedSyncCount} Gagal Sync`
                : !isOnline
                ? "Offline"
                : pendingSyncCount > 0
                ? `${pendingSyncCount} Antrian`
                : "Online"}
            </span>
            {pendingSyncCount > 0 && !isSyncing && (
              <span className="sm:hidden tabular-nums">{pendingSyncCount}</span>
            )}
          </button>

          {/* Role Switcher ONLY in demo mode; User badge + Logout in Supabase mode */}
          {mode === "demo" ? (
            <button
              type="button"
              onClick={() =>
                setDemoRole(session.role === "owner" ? "cashier" : "owner")
              }
              title="Quick role switcher (hanya aktif di mode demo)"
              className="flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-100 hover:bg-zinc-200/80 px-2.5 py-1 text-xs font-medium text-zinc-800 transition-colors"
            >
              {session.role === "owner" ? (
                <Shield className="h-3.5 w-3.5 text-teal-700" />
              ) : (
                <User className="h-3.5 w-3.5 text-zinc-600" />
              )}
              <span className="capitalize">
                {session.role === "owner" ? "Owner" : "Kasir"}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={async () => {
                await signOut();
                router.push("/login");
              }}
              title="Keluar akun"
              className="flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white hover:bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-700 transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline capitalize">{session.role}</span>
            </button>
          )}
        </div>
      </header>

      {/* Offline vs Failed Sync Banner */}
      {failedSyncCount > 0 ? (
        <div className="bg-rose-50 border-b border-rose-200 px-4 py-2 text-xs text-rose-900 flex items-center justify-between gap-3 shrink-0">
          <span className="flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
            <span>
              <strong>{failedSyncCount} transaksi gagal sinkron</strong> ke server.
              Periksa koneksi lalu coba lagi.
            </span>
          </span>
          <button
            type="button"
            disabled={!isOnline || isSyncing}
            onClick={() => void syncNow()}
            className="shrink-0 rounded-lg bg-rose-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
          >
            {isSyncing ? "Mencoba..." : "Coba Lagi"}
          </button>
        </div>
      ) : !isOnline ? (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-900 flex items-center justify-between gap-3 shrink-0">
          <span className="flex items-center gap-1.5">
            <WifiOff className="h-3.5 w-3.5 text-amber-600 shrink-0" />
            <span>
              <strong>Mode Offline</strong> — transaksi tetap aman tersimpan di
              antrian lokal
              {pendingSyncCount > 0 ? ` (${pendingSyncCount} menunggu sync).` : "."}
            </span>
          </span>
        </div>
      ) : null}

      {/* Main Content */}
      <main
        className={`flex-1 pb-16 md:pb-0 ${
          fullHeight ? "min-h-0 flex flex-col" : ""
        }`}
      >
        {children}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 border-t border-zinc-200 bg-white flex items-center justify-around px-2">
        {visibleNav.map((item) => {
          const active = pathname.startsWith(item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center justify-center gap-0.5 px-3 py-1 rounded-lg text-[11px] font-medium ${
                active ? "text-zinc-900" : "text-zinc-400"
              }`}
            >
              <Icon className={`h-5 w-5 ${active ? "stroke-[2.2]" : ""}`} />
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
