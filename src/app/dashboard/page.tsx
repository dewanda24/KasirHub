"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Download,
  TrendingUp,
  ShoppingBag,
  PackageX,
  RefreshCw,
  ShieldAlert,
  RotateCcw,
  CheckCircle2,
  Lock,
  Banknote,
  QrCode,
  Landmark,
  ArrowDownToLine,
  Wallet,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { PinOverrideModal } from "@/components/ui/PinOverrideModal";
import { EmptyState } from "@/components/ui/EmptyState";
import { StockInModal } from "@/components/stok/StockInModal";
import {
  SalesTrendChart,
  type DailyTrendPoint,
} from "@/components/dashboard/SalesTrendChart";
import { useAppContext } from "@/hooks/useAppContext";
import {
  exportToCsv,
  formatDateTime,
  formatQty,
  formatRupiah,
  getStoreDayStartUtc,
} from "@/lib/format";
import { dataRepo } from "@/lib/repository";
import type {
  AuditLog,
  CatalogVariantItem,
  OwnerDashboardMetrics,
  Shift,
  Transaction,
} from "@/lib/types";

function getLocalDateKey(iso: string | Date, timezone: string): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export default function DashboardPage() {
  const { ready, session, activeStore, showToast } = useAppContext();
  const [days, setDays] = useState(1);
  const [metrics, setMetrics] = useState<OwnerDashboardMetrics | null>(null);
  const [lowStockItems, setLowStockItems] = useState<CatalogVariantItem[]>([]);
  const [reconTxs, setReconTxs] = useState<Transaction[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [activeShift, setActiveShift] = useState<Shift | null>(null);
  const [expectedCash, setExpectedCash] = useState(0);
  const [loading, setLoading] = useState(true);
  const [voidTarget, setVoidTarget] = useState<Transaction | null>(null);
  const [stockInTarget, setStockInTarget] = useState<CatalogVariantItem | null>(
    null
  );
  const [verifyingPayId, setVerifyingPayId] = useState<string | null>(null);
  const [verifyRefs, setVerifyRefs] = useState<Record<string, string>>({});

  const tz = metrics?.timezone ?? activeStore?.timezone ?? "Asia/Jakarta";

  const loadDashboard = useCallback(async () => {
    if (!activeStore || session.role !== "owner") return;
    setLoading(true);
    try {
      const storeTz = activeStore.timezone || "Asia/Jakarta";
      const fetchDays = Math.max(days, 7);
      const fromIso = getStoreDayStartUtc(storeTz, fetchDays - 1).toISOString();
      const [m, catalog, txs, logs, shift] = await Promise.all([
        dataRepo.getOwnerDashboardMetrics(activeStore.id, days),
        dataRepo.getCatalogVariants(activeStore.id, "owner", false),
        dataRepo.getTransactions(activeStore.id, "owner", {
          fromIso,
          includeUnreconciled: true,
        }),
        dataRepo.getAuditLogs(activeStore.id),
        dataRepo.getActiveShift(activeStore.id),
      ]);
      setMetrics(m);
      setLowStockItems(
        catalog.filter(
          (c) =>
            c.variant.is_active &&
            c.variant.is_track_stock &&
            c.inventory.qty <= c.inventory.min_stock
        )
      );
      setReconTxs(txs.filter((t) => t.needs_reconciliation));
      setTransactions(txs);
      setAuditLogs(logs.slice(0, 15));
      setActiveShift(shift);
      if (shift) {
        const calc = await dataRepo.computeExpectedCash(shift.id);
        setExpectedCash(calc.expectedCash);
      } else {
        setExpectedCash(0);
      }
    } finally {
      setLoading(false);
    }
  }, [activeStore, session.role, days]);

  useEffect(() => {
    if (ready && activeStore && session.role === "owner") {
      void loadDashboard();
    }
  }, [ready, activeStore, session.role, loadDashboard]);

  // Pending non-cash payments waiting for owner verification
  const pendingPayments = useMemo(() => {
    const list: Array<{
      tx: Transaction;
      paymentId: string;
      method: string;
      amount: number;
      referenceNo: string;
    }> = [];
    for (const tx of transactions) {
      if (tx.status !== "completed") continue;
      for (const p of tx.payments) {
        if (p.status === "pending_verification") {
          list.push({
            tx,
            paymentId: p.id,
            method: p.method,
            amount: p.amount,
            referenceNo: p.reference_no ?? "",
          });
        }
      }
    }
    return list;
  }, [transactions]);

  // Payment method breakdown for selected period
  const paymentBreakdown = useMemo(() => {
    const start = getStoreDayStartUtc(tz, Math.max(1, days) - 1);
    const completed = transactions.filter(
      (t) => t.status === "completed" && new Date(t.occurred_at) >= start
    );
    let cash = 0;
    let qris = 0;
    let transfer = 0;
    let pendingVerify = 0;

    for (const tx of completed) {
      let remChange = tx.change_amount;
      for (const p of tx.payments) {
        if (p.status === "pending_verification") pendingVerify++;
        if (p.method === "cash") {
          const deduct = Math.min(p.amount, remChange);
          cash += p.amount - deduct;
          remChange -= deduct;
        } else if (p.method === "qris") {
          qris += p.amount;
        } else if (p.method === "transfer") {
          transfer += p.amount;
        }
      }
    }
    const total = cash + qris + transfer;
    return { cash, qris, transfer, total, pendingVerify };
  }, [transactions, tz, days]);

  // Daily trend chart (7 days for "Hari Ini" & "7 Hari", 30 days for "30 Hari")
  const trendData: DailyTrendPoint[] = useMemo(() => {
    const span = days >= 30 ? 30 : 7;
    const buckets = new Map<string, DailyTrendPoint>();
    const now = new Date();
    for (let i = span - 1; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400 * 1000);
      const key = getLocalDateKey(d, tz);
      const label = new Intl.DateTimeFormat("id-ID", {
        timeZone: tz,
        day: "2-digit",
        month: "short",
      }).format(d);
      buckets.set(key, { dateKey: key, label, revenue: 0, txCount: 0 });
    }
    for (const tx of transactions) {
      if (tx.status !== "completed") continue;
      const key = getLocalDateKey(tx.occurred_at, tz);
      const b = buckets.get(key);
      if (b) {
        b.revenue += tx.total;
        b.txCount += 1;
      }
    }
    return Array.from(buckets.values());
  }, [transactions, tz, days]);

  if (ready && session.role !== "owner") {
    return (
      <AppShell>
        <div className="max-w-lg mx-auto px-4 py-24 text-center space-y-4">
          <div className="h-12 w-12 rounded-2xl bg-zinc-900 text-white mx-auto flex items-center justify-center">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-semibold text-zinc-900">
            Akses Khusus Owner
          </h1>
          <p className="text-sm text-zinc-600">
            Kasir tidak memiliki izin untuk membaca HPP, agregat profit, dan
            audit log.
          </p>
          <Link
            href="/pos"
            className="inline-flex rounded-xl bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-zinc-800"
          >
            Kembali ke Layar Kasir
          </Link>
        </div>
      </AppShell>
    );
  }

  const handleExportCsv = () => {
    const headers = [
      "No. Nota",
      "Tanggal",
      "Status",
      "Kasir",
      "Pelanggan",
      "Subtotal",
      "Diskon",
      "Total",
      "Metode Bayar",
      "Perlu Rekonsiliasi",
    ];
    const rows = transactions.map((t) => [
      t.receipt_no,
      formatDateTime(t.occurred_at, tz),
      t.status,
      t.cashier_name,
      t.customer_name_snapshot ?? "Umum",
      t.subtotal,
      t.item_discount_total + t.order_discount_amount,
      t.total,
      t.payments.map((p) => `${p.method}:${p.amount}`).join(" | "),
      t.needs_reconciliation ? "Ya" : "Tidak",
    ]);
    exportToCsv(`kasirhub-transaksi-${activeStore?.code ?? "store"}.csv`, headers, rows);
    showToast("CSV transaksi berhasil diunduh.", "success");
  };

  const handleResolveRecon = async (txId: string) => {
    await dataRepo.resolveReconciliation(txId, session.name);
    await loadDashboard();
    showToast("Konflik rekonsiliasi ditandai selesai.", "success");
  };

  const handleVerifyPayment = async (
    paymentId: string,
    defaultRef: string
  ) => {
    setVerifyingPayId(paymentId);
    try {
      const refValue =
        verifyRefs[paymentId] !== undefined ? verifyRefs[paymentId] : defaultRef;
      await dataRepo.verifyTransactionPayment({
        paymentId,
        referenceNo: refValue,
        actorName: session.name,
      });
      await loadDashboard();
      showToast("Pembayaran ditandai lunas & tercatat di audit log.", "success");
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : err && typeof err === "object" && "message" in err
          ? String((err as { message?: unknown }).message ?? "")
          : "";
      showToast(msg || "Gagal memverifikasi pembayaran.", "error");
    } finally {
      setVerifyingPayId(null);
    }
  };

  const handleVoid = async (pin: string) => {
    if (!voidTarget || !activeStore) return;
    try {
      await dataRepo.voidTransactionWithPin({
        txId: voidTarget.id,
        orgId: activeStore.organization_id,
        pin,
        reason: "Void dari Dashboard Owner",
        actorName: session.name,
      });
      setVoidTarget(null);
      await loadDashboard();
      showToast("Transaksi di-void & stok dikembalikan.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Gagal void nota.", "error");
    }
  };

  const paymentRows = [
    {
      label: "Tunai",
      amount: paymentBreakdown.cash,
      icon: Banknote,
      barColor: "bg-zinc-900",
    },
    {
      label: "QRIS",
      amount: paymentBreakdown.qris,
      icon: QrCode,
      barColor: "bg-teal-600",
    },
    {
      label: "Transfer",
      amount: paymentBreakdown.transfer,
      icon: Landmark,
      barColor: "bg-sky-600",
    },
  ];

  return (
    <AppShell>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
              {activeStore?.name ?? "Vape Store Pusat"} · Timezone {tz}
            </p>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-900 mt-1">
              Dashboard Owner
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex rounded-xl border border-zinc-200 bg-white p-1 text-xs font-medium">
              {[
                { v: 1, label: "Hari Ini" },
                { v: 7, label: "7 Hari" },
                { v: 30, label: "30 Hari" },
              ].map((opt) => (
                <button
                  key={opt.v}
                  type="button"
                  onClick={() => setDays(opt.v)}
                  className={`rounded-lg px-3 py-1.5 transition-colors ${
                    days === opt.v
                      ? "bg-zinc-900 text-white"
                      : "text-zinc-600 hover:text-zinc-900"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={handleExportCsv}
              className="flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* Reconciliation Conflicts Alert */}
        {reconTxs.length > 0 && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 space-y-3">
            <div className="flex items-center gap-2 text-amber-900 font-semibold text-sm">
              <RefreshCw className="h-4 w-4" />
              Konflik Sinkronisasi Offline ({reconTxs.length}) — Perlu Rekonsiliasi
            </div>
            <div className="space-y-2">
              {reconTxs.map((tx) => (
                <div
                  key={tx.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white border border-amber-200 px-4 py-2.5 text-xs"
                >
                  <div>
                    <span className="font-mono font-semibold text-zinc-900">
                      {tx.receipt_no}
                    </span>
                    <span className="text-zinc-600 ml-2">
                      {tx.reconciliation_note}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleResolveRecon(tx.id)}
                    className="rounded-lg bg-amber-800 text-white px-3 py-1.5 text-[11px] font-medium hover:bg-amber-900 flex items-center gap-1"
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    Tandai Selesai
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Pending Non-Cash Payment Verification Alert */}
        {pendingPayments.length > 0 && (
          <div className="rounded-2xl border border-sky-300 bg-sky-50/80 p-4 space-y-3">
            <div className="flex items-center gap-2 text-sky-950 font-semibold text-sm">
              <QrCode className="h-4 w-4 text-sky-700" />
              Pembayaran Menunggu Verifikasi ({pendingPayments.length})
            </div>
            <div className="space-y-2">
              {pendingPayments.map((item) => {
                const draftRef =
                  verifyRefs[item.paymentId] !== undefined
                    ? verifyRefs[item.paymentId]
                    : item.referenceNo;
                const busy = verifyingPayId === item.paymentId;
                return (
                  <div
                    key={item.paymentId}
                    className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl bg-white border border-sky-200 px-4 py-2.5 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-zinc-900">
                          {item.tx.receipt_no}
                        </span>
                        <span className="rounded-full bg-sky-100 text-sky-900 px-2 py-0.5 text-[10px] font-semibold uppercase">
                          {item.method === "qris" ? "QRIS" : "Transfer"}
                        </span>
                        <span className="font-mono font-semibold text-zinc-900 tabular-nums">
                          {formatRupiah(item.amount)}
                        </span>
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        {formatDateTime(item.tx.occurred_at, tz)} · Kasir{" "}
                        {item.tx.cashier_name}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      <input
                        type="text"
                        value={draftRef}
                        onChange={(e) =>
                          setVerifyRefs((prev) => ({
                            ...prev,
                            [item.paymentId]: e.target.value,
                          }))
                        }
                        placeholder="No. referensi mutasi (opsional)"
                        className="flex-1 sm:w-44 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-[11px] font-mono outline-none focus:border-zinc-900"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void handleVerifyPayment(
                            item.paymentId,
                            item.referenceNo
                          )
                        }
                        className="shrink-0 rounded-lg bg-teal-700 text-white px-3 py-1.5 text-[11px] font-medium hover:bg-teal-800 disabled:opacity-50 flex items-center gap-1"
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        {busy ? "Menyimpan..." : "Tandai Lunas"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* 3-Second Big KPIs */}
        {loading && !metrics ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-28 rounded-2xl border border-zinc-200 bg-zinc-200/50 animate-pulse"
              />
            ))}
          </div>
        ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span>Omzet {days === 1 ? "Hari Ini" : `${days} Hari`}</span>
              <ShoppingBag className="h-4 w-4 text-zinc-400" />
            </div>
            <div className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums tracking-tight text-zinc-900 mt-3">
              {formatRupiah(metrics?.revenue ?? 0)}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span>Estimasi Profit (Snapshot HPP)</span>
              <TrendingUp className="h-4 w-4 text-teal-600" />
            </div>
            <div className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums tracking-tight text-teal-700 mt-3">
              {formatRupiah(metrics?.estimated_profit ?? 0)}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span>Jumlah Transaksi</span>
              <ShoppingBag className="h-4 w-4 text-zinc-400" />
            </div>
            <div className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums tracking-tight text-zinc-900 mt-3">
              {metrics?.tx_count ?? 0}
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-5">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span>Stok Kritis (Aktif)</span>
              <PackageX className="h-4 w-4 text-rose-500" />
            </div>
            <div
              className={`text-2xl sm:text-3xl font-semibold font-mono tabular-nums tracking-tight mt-3 ${
                lowStockItems.length > 0 ? "text-rose-600" : "text-zinc-900"
              }`}
            >
              {lowStockItems.length}
            </div>
          </div>
        </div>
        )}

        {/* Trend Chart + Payment Breakdown + Active Shift */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 rounded-2xl border border-zinc-200 bg-white p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-sm text-zinc-900">
                Tren Omzet ({days >= 30 ? "30 Hari" : "7 Hari"} Terakhir)
              </h2>
              <span className="text-[11px] text-zinc-400">
                Berbasis timezone toko
              </span>
            </div>
            <SalesTrendChart data={trendData} />
          </div>

          <div className="space-y-4">
            {/* Payment Breakdown */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold text-sm text-zinc-900">
                  Metode Pembayaran
                </h2>
                {paymentBreakdown.pendingVerify > 0 && (
                  <span className="rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                    {paymentBreakdown.pendingVerify} perlu cek
                  </span>
                )}
              </div>

              <div className="space-y-3">
                {paymentRows.map((row) => {
                  const Icon = row.icon;
                  const pct =
                    paymentBreakdown.total > 0
                      ? Math.round((row.amount / paymentBreakdown.total) * 100)
                      : 0;
                  return (
                    <div key={row.label} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1.5 text-zinc-600 font-medium">
                          <Icon className="h-3.5 w-3.5 text-zinc-400" />
                          {row.label}
                        </span>
                        <span className="font-mono font-semibold tabular-nums text-zinc-900">
                          {formatRupiah(row.amount)}{" "}
                          <span className="text-zinc-400 font-normal">
                            ({pct}%)
                          </span>
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-zinc-100 overflow-hidden">
                        <div
                          style={{ width: `${pct}%` }}
                          className={`h-full rounded-full ${row.barColor}`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Active Shift Card */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-900 flex items-center gap-1.5">
                  <Wallet className="h-4 w-4 text-teal-700" />
                  Shift Laci Kas
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    activeShift
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-zinc-100 text-zinc-500"
                  }`}
                >
                  {activeShift ? "Aktif" : "Belum Dibuka"}
                </span>
              </div>
              {activeShift ? (
                <div className="text-xs space-y-1 text-zinc-600 pt-1">
                  <div className="flex justify-between">
                    <span>Kasir</span>
                    <strong className="text-zinc-900">
                      {activeShift.cashier_name}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Modal Awal</span>
                    <span className="font-mono tabular-nums">
                      {formatRupiah(activeShift.opening_cash)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-1 border-t border-zinc-100 font-semibold text-zinc-900">
                    <span>Expected Cash</span>
                    <span className="font-mono tabular-nums">
                      {formatRupiah(expectedCash)}
                    </span>
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-zinc-500">
                  Belum ada shift kasir yang sedang dibuka di cabang ini.
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Top 5 Products & Critical Stock (with Quick Stock In!) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 space-y-4">
            <h2 className="font-semibold text-sm text-zinc-900">
              Top 5 Produk Terlaris
            </h2>
            {(metrics?.top_products.length ?? 0) === 0 ? (
              <EmptyState
                icon={ShoppingBag}
                title="Belum ada penjualan di periode ini"
                description="Transaksi yang selesai akan dirangkum sebagai produk terlaris."
                compact
              />
            ) : (
              <div className="divide-y divide-zinc-100">
                {metrics?.top_products.map((tp, i) => (
                  <div
                    key={`${tp.product_name}-${tp.variant_label}`}
                    className="py-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="h-6 w-6 rounded-full bg-zinc-100 text-xs font-mono font-semibold text-zinc-600 flex items-center justify-center shrink-0">
                        {i + 1}
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-zinc-900 truncate">
                          {tp.product_name}
                        </div>
                        <div className="text-[11px] text-zinc-500 truncate">
                          {tp.variant_label}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-mono font-semibold tabular-nums text-zinc-900">
                        {formatRupiah(tp.revenue)}
                      </div>
                      <div className="text-[11px] text-zinc-500 tabular-nums">
                        {formatQty(tp.qty_sold)} terjual
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-sm text-zinc-900 flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 text-rose-500" />
                Notifikasi Stok Kritis
              </h2>
              <Link
                href="/stok"
                className="text-xs font-medium text-teal-700 hover:underline"
              >
                Kelola Semua →
              </Link>
            </div>
            {lowStockItems.length === 0 ? (
              <EmptyState
                icon={CheckCircle2}
                title="Semua stok aman"
                description="Seluruh varian aktif berada di atas batas stok minimum."
                tone="success"
                compact
              />
            ) : (
              <div className="divide-y divide-zinc-100 max-h-72 overflow-y-auto">
                {lowStockItems.map((it) => (
                  <div
                    key={it.variant.id}
                    className="py-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-zinc-900 truncate">
                        {it.product.name}
                      </div>
                      <div className="text-[11px] text-zinc-500 truncate">
                        {it.variant.variant_label} · Min:{" "}
                        {formatQty(it.inventory.min_stock)}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-mono font-semibold tabular-nums ${
                          it.inventory.qty <= 0
                            ? "bg-rose-50 text-rose-700"
                            : "bg-amber-50 text-amber-800"
                        }`}
                      >
                        {formatQty(it.inventory.qty)} {it.product.unit}
                      </span>
                      <button
                        type="button"
                        onClick={() => setStockInTarget(it)}
                        title="Stock In Cepat"
                        className="rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-medium text-teal-800 hover:bg-teal-100 inline-flex items-center gap-1"
                      >
                        <ArrowDownToLine className="h-3 w-3" />
                        In
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Recent Transactions & Audit Logs */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 rounded-2xl border border-zinc-200 bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-zinc-100">
              <h2 className="font-semibold text-sm text-zinc-900">
                Transaksi Terbaru
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-zinc-50 text-zinc-500 font-medium border-b border-zinc-100">
                  <tr>
                    <th className="px-4 py-3">Nota</th>
                    <th className="px-4 py-3">Waktu</th>
                    <th className="px-4 py-3">Kasir</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {transactions.slice(0, 12).map((tx) => (
                    <tr key={tx.id} className="hover:bg-zinc-50/70">
                      <td className="px-4 py-3 font-mono font-medium text-zinc-900">
                        {tx.receipt_no}
                      </td>
                      <td className="px-4 py-3 text-zinc-500 whitespace-nowrap">
                        {formatDateTime(tx.occurred_at, tz)}
                      </td>
                      <td className="px-4 py-3 text-zinc-700">
                        {tx.cashier_name}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                        {formatRupiah(tx.total)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            tx.status === "voided"
                              ? "bg-rose-50 text-rose-700"
                              : tx.sync_state === "pending"
                              ? "bg-amber-50 text-amber-800"
                              : "bg-emerald-50 text-emerald-700"
                          }`}
                        >
                          {tx.status === "voided"
                            ? "VOID"
                            : tx.sync_state === "pending"
                            ? "Offline"
                            : "Selesai"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {tx.status === "completed" && (
                          <button
                            type="button"
                            onClick={() => setVoidTarget(tx)}
                            className="text-rose-600 hover:underline inline-flex items-center gap-1"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Void
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-5 space-y-4">
            <h2 className="font-semibold text-sm text-zinc-900 flex items-center gap-1.5">
              <ShieldAlert className="h-4 w-4 text-zinc-600" />
              Log Audit Kasir
            </h2>
            <div className="space-y-3 max-h-96 overflow-y-auto">
              {auditLogs.length === 0 ? (
                <EmptyState
                  icon={ShieldAlert}
                  title="Belum ada catatan audit"
                  description="Void nota, diskon besar, kas keluar, dan opname akan tercatat di sini."
                  compact
                />
              ) : (
                auditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-xl bg-zinc-50 border border-zinc-100 p-3 text-xs space-y-1"
                  >
                    <div className="font-medium text-zinc-900 leading-snug">
                      {log.summary}
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-zinc-500">
                      <span>
                        {log.actor_name}
                        {log.pin_verified ? " · PIN Verified" : ""}
                      </span>
                      <span>{formatDateTime(log.created_at, tz)}</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {activeStore && (
        <>
          <PinOverrideModal
            open={Boolean(voidTarget)}
            orgId={activeStore.organization_id}
            title={`Void Nota ${voidTarget?.receipt_no ?? ""}`}
            description="Stok akan dikembalikan otomatis (void_restock) dan dicatat di log audit."
            onClose={() => setVoidTarget(null)}
            onVerified={handleVoid}
          />
          <StockInModal
            item={stockInTarget}
            storeId={activeStore.id}
            actorName={session.name}
            onClose={() => setStockInTarget(null)}
            onSaved={loadDashboard}
            onToast={showToast}
          />
        </>
      )}
    </AppShell>
  );
}
