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
  Search,
  Receipt,
  ArrowUpRight,
  Copy,
  Boxes,
  Clock,
  AlertCircle,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { PinOverrideModal } from "@/components/ui/PinOverrideModal";
import { EmptyState } from "@/components/ui/EmptyState";
import { StockInModal } from "@/components/stok/StockInModal";
import { ReceiptModal } from "@/components/pos/ReceiptModal";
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
  formatTimeOnly,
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

const AUDIT_BADGE_MAP: Record<
  string,
  { label: string; className: string }
> = {
  void_transaction: {
    label: "VOID",
    className: "bg-rose-100 text-rose-800 border-rose-200",
  },
  large_discount: {
    label: "DISKON",
    className: "bg-amber-100 text-amber-900 border-amber-200",
  },
  cash_out: {
    label: "KAS KELUAR",
    className: "bg-orange-100 text-orange-900 border-orange-200",
  },
  shift_cash_difference: {
    label: "SELISIH KAS",
    className: "bg-rose-100 text-rose-800 border-rose-200",
  },
  stock_adjustment: {
    label: "OPNAME",
    className: "bg-indigo-100 text-indigo-800 border-indigo-200",
  },
  verify_payment: {
    label: "VERIFIKASI",
    className: "bg-teal-100 text-teal-800 border-teal-200",
  },
  resolve_reconciliation: {
    label: "REKONSILIASI",
    className: "bg-emerald-100 text-emerald-800 border-emerald-200",
  },
};

function getPaymentMethodSummary(tx: Transaction): string {
  if (tx.payments.length === 0) return "-";
  if (tx.payments.length > 1) return "Split";
  const m = tx.payments[0].method;
  return m === "cash" ? "Tunai" : m === "qris" ? "QRIS" : "Transfer";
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
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  // Interactive states
  const [voidTarget, setVoidTarget] = useState<Transaction | null>(null);
  const [receiptTarget, setReceiptTarget] = useState<Transaction | null>(null);
  const [stockInTarget, setStockInTarget] = useState<CatalogVariantItem | null>(
    null
  );
  const [verifyingPayId, setVerifyingPayId] = useState<string | null>(null);
  const [verifyRefs, setVerifyRefs] = useState<Record<string, string>>({});
  const [txSearch, setTxSearch] = useState("");
  const [txFilter, setTxFilter] = useState<
    "all" | "completed" | "pending" | "voided"
  >("all");

  const tz = metrics?.timezone ?? activeStore?.timezone ?? "Asia/Jakarta";

  const loadDashboard = useCallback(async () => {
    if (!activeStore || session.role !== "owner") return;
    setLoading(true);
    setLoadError(null);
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
        catalog
          .filter(
            (c) =>
              c.variant.is_active &&
              c.variant.is_track_stock &&
              c.inventory.qty <= c.inventory.min_stock
          )
          .sort((a, b) => a.inventory.qty - b.inventory.qty)
      );
      setReconTxs(txs.filter((t) => t.needs_reconciliation));
      setTransactions(txs);
      setAuditLogs(logs.slice(0, 20));
      setActiveShift(shift);
      if (shift) {
        const calc = await dataRepo.computeExpectedCash(shift.id);
        setExpectedCash(calc.expectedCash);
      } else {
        setExpectedCash(0);
      }
      setLastUpdated(new Date());
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Gagal memuat data dashboard. Periksa koneksi internet Anda.";
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, [activeStore, session.role, days]);

  useEffect(() => {
    if (ready && activeStore && session.role === "owner") {
      void loadDashboard();
    }
  }, [ready, activeStore, session.role, loadDashboard]);

  // Transactions within selected period (1 / 7 / 30 days)
  const periodTransactions = useMemo(() => {
    const start = getStoreDayStartUtc(tz, Math.max(1, days) - 1);
    return transactions.filter((t) => new Date(t.occurred_at) >= start);
  }, [transactions, tz, days]);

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
    const completed = periodTransactions.filter((t) => t.status === "completed");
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
  }, [periodTransactions]);

  // Filtered recent transactions for the interactive table/cards
  const filteredTxs = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (txFilter === "completed" && tx.status !== "completed") return false;
      if (txFilter === "voided" && tx.status !== "voided") return false;
      if (
        txFilter === "pending" &&
        !(
          tx.status === "completed" &&
          tx.payments.some((p) => p.status === "pending_verification")
        )
      ) {
        return false;
      }
      if (!q) return true;
      return (
        tx.receipt_no.toLowerCase().includes(q) ||
        tx.cashier_name.toLowerCase().includes(q) ||
        (tx.customer_name_snapshot ?? "").toLowerCase().includes(q)
      );
    });
  }, [transactions, txFilter, txSearch]);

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

  // Derived KPI insights
  const revenue = metrics?.revenue ?? 0;
  const profit = metrics?.estimated_profit ?? 0;
  const txCount = metrics?.tx_count ?? 0;
  const profitMarginPct = revenue > 0 ? (profit / revenue) * 100 : 0;
  const avgOrderValue = txCount > 0 ? Math.round(revenue / txCount) : 0;
  const voidedInPeriod = useMemo(
    () => periodTransactions.filter((t) => t.status === "voided").length,
    [periodTransactions]
  );
  const outOfStockCount = useMemo(
    () => lowStockItems.filter((i) => i.inventory.qty <= 0).length,
    [lowStockItems]
  );
  const lowOnlyCount = lowStockItems.length - outOfStockCount;
  const maxTopProductRevenue = useMemo(
    () => Math.max(1, ...(metrics?.top_products.map((p) => p.revenue) ?? [1])),
    [metrics]
  );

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
    const rows = periodTransactions.map((t) => [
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
    const periodSlug = days === 1 ? "hari-ini" : `${days}-hari`;
    exportToCsv(
      `kasirhub-transaksi-${activeStore?.code ?? "store"}-${periodSlug}.csv`,
      headers,
      rows
    );
    showToast(
      `CSV ${rows.length} transaksi (${days === 1 ? "Hari Ini" : `${days} Hari`}) berhasil diunduh.`,
      "success"
    );
  };

  const handleCopyCatalogUrl = async () => {
    if (typeof window === "undefined") return;
    const url = `${window.location.origin}/katalog`;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Tautan Katalog Publik 21+ disalin ke clipboard.", "success");
    } catch {
      showToast("Gagal menyalin tautan katalog.", "error");
    }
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
        {/* Header & Controls */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-zinc-500">
              <span className="uppercase tracking-wider">
                {activeStore?.name ?? "Vape Store Pusat"}
              </span>
              <span className="text-zinc-300">·</span>
              <span>{tz}</span>
              {lastUpdated && (
                <>
                  <span className="text-zinc-300">·</span>
                  <span className="inline-flex items-center gap-1 text-zinc-400">
                    <Clock className="h-3 w-3" />
                    Diperbarui {formatTimeOnly(lastUpdated, tz)}
                  </span>
                </>
              )}
            </div>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-900">
              Dashboard Owner
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Period Segmented Switcher */}
            <div className="flex rounded-xl border border-zinc-200 bg-white p-1 text-xs font-medium shadow-xs">
              {[
                { v: 1, label: "Hari Ini" },
                { v: 7, label: "7 Hari" },
                { v: 30, label: "30 Hari" },
              ].map((opt) => (
                <button
                  key={opt.v}
                  type="button"
                  onClick={() => setDays(opt.v)}
                  className={`rounded-lg px-3 py-1.5 transition-all ${
                    days === opt.v
                      ? "bg-zinc-900 text-white shadow-xs"
                      : "text-zinc-600 hover:text-zinc-900"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void loadDashboard()}
              disabled={loading}
              title="Muat ulang data dashboard"
              className="flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 shadow-xs"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin text-teal-700" : ""}`}
              />
              <span className="hidden sm:inline">Muat Ulang</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              className="flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 shadow-xs"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* Quick Actions Strip */}
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/pos"
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 transition-colors shadow-xs"
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            Buka Layar Kasir
          </Link>
          <Link
            href="/stok"
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition-colors"
          >
            <Boxes className="h-3.5 w-3.5 text-zinc-500" />
            Kelola Produk & Stok
          </Link>
          <button
            type="button"
            onClick={() => void handleCopyCatalogUrl()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition-colors"
          >
            <Copy className="h-3.5 w-3.5 text-zinc-500" />
            Salin Link Katalog 21+
          </button>
        </div>

        {/* Load Error Banner */}
        {loadError && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
              <span>{loadError}</span>
            </span>
            <button
              type="button"
              onClick={() => void loadDashboard()}
              className="rounded-lg bg-rose-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-rose-800"
            >
              Coba Lagi
            </button>
          </div>
        )}

        {/* Actionable Alerts: Reconciliation & Pending Non-Cash Verification */}
        {reconTxs.length > 0 && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50/90 p-4 space-y-3">
            <div className="flex items-center gap-2 text-amber-950 font-semibold text-sm">
              <RefreshCw className="h-4 w-4 text-amber-700" />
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

        {/* 4 Hero KPI Cards */}
        {loading && !metrics ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-32 rounded-2xl border border-zinc-200 bg-zinc-200/50 animate-pulse"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* KPI 1: Revenue */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
                <span>Omzet {days === 1 ? "Hari Ini" : `${days} Hari`}</span>
                <span className="h-7 w-7 rounded-lg bg-zinc-100 text-zinc-700 flex items-center justify-center">
                  <ShoppingBag className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="text-2xl sm:text-[26px] font-semibold font-mono tabular-nums tracking-tight text-zinc-900 mt-3">
                {formatRupiah(revenue)}
              </div>
              <div className="mt-2 pt-2 border-t border-zinc-100 flex items-center justify-between text-[11px] text-zinc-500">
                <span>Rata-rata / nota</span>
                <span className="font-mono font-medium text-zinc-800 tabular-nums">
                  {formatRupiah(avgOrderValue)}
                </span>
              </div>
            </div>

            {/* KPI 2: Estimated Profit + Margin % */}
            <div className="rounded-2xl border border-teal-200/80 bg-gradient-to-br from-white to-teal-50/40 p-5 shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs font-medium text-zinc-600">
                <span>Estimasi Profit</span>
                <span className="h-7 w-7 rounded-lg bg-teal-100 text-teal-800 flex items-center justify-center">
                  <TrendingUp className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="text-2xl sm:text-[26px] font-semibold font-mono tabular-nums tracking-tight text-teal-800 mt-3">
                {formatRupiah(profit)}
              </div>
              <div className="mt-2 pt-2 border-t border-teal-100 flex items-center justify-between text-[11px]">
                <span className="text-zinc-500">Margin bersih (HPP)</span>
                <span
                  className={`rounded-full px-2 py-0.5 font-mono font-semibold tabular-nums text-[10px] ${
                    profitMarginPct >= 20
                      ? "bg-teal-100 text-teal-900"
                      : profitMarginPct > 0
                      ? "bg-amber-100 text-amber-900"
                      : "bg-zinc-100 text-zinc-600"
                  }`}
                >
                  {profitMarginPct.toFixed(1)}%
                </span>
              </div>
            </div>

            {/* KPI 3: Transaction Count */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
                <span>Transaksi Selesai</span>
                <span className="h-7 w-7 rounded-lg bg-zinc-100 text-zinc-700 flex items-center justify-center">
                  <Receipt className="h-3.5 w-3.5" />
                </span>
              </div>
              <div className="text-2xl sm:text-[26px] font-semibold font-mono tabular-nums tracking-tight text-zinc-900 mt-3">
                {txCount}
              </div>
              <div className="mt-2 pt-2 border-t border-zinc-100 flex items-center justify-between text-[11px] text-zinc-500">
                <span>Nota dibatalkan</span>
                <span
                  className={`font-mono font-medium tabular-nums ${
                    voidedInPeriod > 0 ? "text-rose-600" : "text-zinc-600"
                  }`}
                >
                  {voidedInPeriod} void
                </span>
              </div>
            </div>

            {/* KPI 4: Critical Stock */}
            <Link
              href="/stok"
              className="group rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs hover:border-zinc-300 transition-colors flex flex-col justify-between"
            >
              <div className="flex items-center justify-between text-xs font-medium text-zinc-500">
                <span>Stok Kritis (Aktif)</span>
                <span
                  className={`h-7 w-7 rounded-lg flex items-center justify-center ${
                    lowStockItems.length > 0
                      ? "bg-rose-50 text-rose-600"
                      : "bg-emerald-50 text-emerald-700"
                  }`}
                >
                  <PackageX className="h-3.5 w-3.5" />
                </span>
              </div>
              <div
                className={`text-2xl sm:text-[26px] font-semibold font-mono tabular-nums tracking-tight mt-3 ${
                  lowStockItems.length > 0 ? "text-rose-600" : "text-zinc-900"
                }`}
              >
                {lowStockItems.length}
              </div>
              <div className="mt-2 pt-2 border-t border-zinc-100 flex items-center justify-between text-[11px]">
                <span className="text-zinc-500">
                  <strong className="text-rose-700 font-mono">
                    {outOfStockCount}
                  </strong>{" "}
                  habis ·{" "}
                  <strong className="text-amber-800 font-mono">
                    {lowOnlyCount}
                  </strong>{" "}
                  menipis
                </span>
                <ArrowUpRight className="h-3.5 w-3.5 text-zinc-400 group-hover:text-teal-700 transition-colors" />
              </div>
            </Link>
          </div>
        )}

        {/* Trend Chart + Payment Breakdown + Active Shift */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold text-sm text-zinc-900">
                  Tren Omzet ({days >= 30 ? "30 Hari" : "7 Hari"} Terakhir)
                </h2>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  Ketuk atau arahkan kursor ke batang grafik untuk rincian harian
                </p>
              </div>
              <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-[10px] font-medium text-zinc-600 shrink-0">
                {tz}
              </span>
            </div>
            <SalesTrendChart data={trendData} />
          </div>

          <div className="space-y-4 flex flex-col">
            {/* Payment Breakdown */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs space-y-4 flex-1">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-semibold text-sm text-zinc-900">
                    Metode Pembayaran
                  </h2>
                  <p className="text-[11px] text-zinc-400">
                    Periode {days === 1 ? "Hari Ini" : `${days} Hari`}
                  </p>
                </div>
                {paymentBreakdown.pendingVerify > 0 && (
                  <span className="rounded-full bg-sky-50 border border-sky-200 px-2.5 py-0.5 text-[10px] font-semibold text-sky-800">
                    {paymentBreakdown.pendingVerify} perlu cek
                  </span>
                )}
              </div>

              <div className="space-y-3.5">
                {paymentRows.map((row) => {
                  const Icon = row.icon;
                  const pct =
                    paymentBreakdown.total > 0
                      ? Math.round((row.amount / paymentBreakdown.total) * 100)
                      : 0;
                  return (
                    <div key={row.label} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1.5 text-zinc-700 font-medium">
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
                          className={`h-full rounded-full transition-all duration-300 ${row.barColor}`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Active Shift Card */}
            <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-900 flex items-center gap-1.5">
                  <Wallet className="h-4 w-4 text-teal-700" />
                  Shift Laci Kas
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                    activeShift
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-zinc-100 text-zinc-500"
                  }`}
                >
                  {activeShift ? "Shift Aktif" : "Belum Dibuka"}
                </span>
              </div>
              {activeShift ? (
                <div className="text-xs space-y-1.5 text-zinc-600">
                  <div className="flex justify-between">
                    <span>Kasir</span>
                    <strong className="text-zinc-900">
                      {activeShift.cashier_name}
                    </strong>
                  </div>
                  <div className="flex justify-between">
                    <span>Dibuka</span>
                    <span className="font-mono text-[11px] text-zinc-700">
                      {formatTimeOnly(activeShift.opened_at, tz)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Modal Awal</span>
                    <span className="font-mono tabular-nums">
                      {formatRupiah(activeShift.opening_cash)}
                    </span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-zinc-100 font-semibold text-zinc-900">
                    <span>Expected Cash</span>
                    <span className="font-mono tabular-nums text-teal-800">
                      {formatRupiah(expectedCash)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    Belum ada shift kasir yang sedang dibuka di cabang ini.
                  </p>
                  <Link
                    href="/pos"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
                  >
                    Buka Shift di Layar Kasir →
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Top 5 Products & Critical Stock (with Quick Stock In!) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-sm text-zinc-900">
                Top 5 Produk Terlaris
              </h2>
              <span className="text-[11px] text-zinc-400">
                {days === 1 ? "Hari Ini" : `${days} Hari`}
              </span>
            </div>
            {(metrics?.top_products.length ?? 0) === 0 ? (
              <EmptyState
                icon={ShoppingBag}
                title="Belum ada penjualan di periode ini"
                description="Transaksi yang selesai akan dirangkum sebagai produk terlaris."
                compact
              />
            ) : (
              <div className="space-y-3">
                {metrics?.top_products.map((tp, i) => {
                  const sharePct = Math.max(
                    6,
                    Math.round((tp.revenue / maxTopProductRevenue) * 100)
                  );
                  return (
                    <div
                      key={`${tp.product_name}-${tp.variant_label}`}
                      className="space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`h-6 w-6 rounded-lg text-[11px] font-mono font-semibold flex items-center justify-center shrink-0 ${
                              i === 0
                                ? "bg-zinc-900 text-white"
                                : "bg-zinc-100 text-zinc-600"
                            }`}
                          >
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
                      <div className="h-1.5 rounded-full bg-zinc-100 overflow-hidden ml-8">
                        <div
                          style={{ width: `${sharePct}%` }}
                          className={`h-full rounded-full ${
                            i === 0 ? "bg-teal-600" : "bg-zinc-400/70"
                          }`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs space-y-4">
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
              <div className="divide-y divide-zinc-100 max-h-72 overflow-y-auto pr-1">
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
                            ? "bg-rose-50 text-rose-700 border border-rose-200"
                            : "bg-amber-50 text-amber-800 border border-amber-200"
                        }`}
                      >
                        {formatQty(it.inventory.qty)} {it.product.unit}
                      </span>
                      <button
                        type="button"
                        onClick={() => setStockInTarget(it)}
                        title="Stock In Cepat"
                        className="rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 inline-flex items-center gap-1 transition-colors"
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

        {/* Recent Transactions (Interactive + Receipt Modal) & Categorized Audit Logs */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 rounded-2xl border border-zinc-200 bg-white shadow-xs overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-zinc-100 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-sm text-zinc-900">
                  Riwayat Transaksi ({filteredTxs.length})
                </h2>
                <div className="flex flex-wrap items-center gap-1 text-[11px]">
                  {(
                    [
                      { id: "all", label: "Semua" },
                      { id: "completed", label: "Selesai" },
                      { id: "pending", label: "Perlu Cek" },
                      { id: "voided", label: "Void" },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTxFilter(f.id)}
                      className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                        txFilter === f.id
                          ? "bg-zinc-900 text-white"
                          : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400" />
                <input
                  type="text"
                  value={txSearch}
                  onChange={(e) => setTxSearch(e.target.value)}
                  placeholder="Cari no. nota, kasir, atau pelanggan..."
                  className="w-full rounded-xl border border-zinc-200 bg-zinc-50 pl-9 pr-3 py-2 text-xs outline-none focus:bg-white focus:border-zinc-900 transition-colors"
                />
              </div>
            </div>

            {filteredTxs.length === 0 ? (
              <EmptyState
                icon={Receipt}
                title="Tidak ada transaksi cocok"
                description="Transaksi yang selesai atau cocok dengan filter akan tampil di sini."
                compact
                action={
                  txSearch || txFilter !== "all"
                    ? {
                        label: "Reset Filter",
                        onClick: () => {
                          setTxSearch("");
                          setTxFilter("all");
                        },
                        variant: "secondary",
                      }
                    : undefined
                }
              />
            ) : (
              <>
                {/* Mobile Card List (< md) */}
                <div className="md:hidden divide-y divide-zinc-100">
                  {filteredTxs.slice(0, 15).map((tx) => {
                    const hasPendingPay =
                      tx.status === "completed" &&
                      tx.payments.some((p) => p.status === "pending_verification");
                    return (
                      <div key={tx.id} className="p-4 space-y-2.5 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-mono font-semibold text-zinc-900">
                              {tx.receipt_no}
                            </div>
                            <div className="text-[11px] text-zinc-500 mt-0.5">
                              {formatDateTime(tx.occurred_at, tz)} ·{" "}
                              {tx.cashier_name}
                            </div>
                          </div>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              tx.status === "voided"
                                ? "bg-rose-50 text-rose-700"
                                : hasPendingPay
                                ? "bg-sky-50 text-sky-800"
                                : tx.sync_state === "pending"
                                ? "bg-amber-50 text-amber-800"
                                : "bg-emerald-50 text-emerald-700"
                            }`}
                          >
                            {tx.status === "voided"
                              ? "VOID"
                              : hasPendingPay
                              ? "Perlu Cek"
                              : tx.sync_state === "pending"
                              ? "Offline"
                              : "Selesai"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between pt-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-sm tabular-nums text-zinc-900">
                              {formatRupiah(tx.total)}
                            </span>
                            <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-600">
                              {getPaymentMethodSummary(tx)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setReceiptTarget(tx)}
                              className="rounded-lg border border-zinc-200 px-2.5 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50"
                            >
                              Struk
                            </button>
                            {tx.status === "completed" && (
                              <button
                                type="button"
                                onClick={() => setVoidTarget(tx)}
                                className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700"
                              >
                                Void
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-zinc-50 text-zinc-500 font-medium border-b border-zinc-100">
                      <tr>
                        <th className="px-4 py-3">Nota</th>
                        <th className="px-4 py-3">Waktu</th>
                        <th className="px-4 py-3">Kasir</th>
                        <th className="px-4 py-3">Bayar</th>
                        <th className="px-4 py-3 text-right">Total</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {filteredTxs.slice(0, 15).map((tx) => {
                        const hasPendingPay =
                          tx.status === "completed" &&
                          tx.payments.some(
                            (p) => p.status === "pending_verification"
                          );
                        return (
                          <tr key={tx.id} className="hover:bg-zinc-50/70">
                            <td className="px-4 py-3">
                              <div className="font-mono font-medium text-zinc-900">
                                {tx.receipt_no}
                              </div>
                              {tx.customer_name_snapshot && (
                                <div className="text-[10px] text-zinc-400">
                                  {tx.customer_name_snapshot}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-zinc-500 whitespace-nowrap">
                              {formatDateTime(tx.occurred_at, tz)}
                            </td>
                            <td className="px-4 py-3 text-zinc-700">
                              {tx.cashier_name}
                            </td>
                            <td className="px-4 py-3">
                              <span className="rounded-md bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-700">
                                {getPaymentMethodSummary(tx)}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                              {formatRupiah(tx.total)}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                  tx.status === "voided"
                                    ? "bg-rose-50 text-rose-700"
                                    : hasPendingPay
                                    ? "bg-sky-50 text-sky-800"
                                    : tx.sync_state === "pending"
                                    ? "bg-amber-50 text-amber-800"
                                    : "bg-emerald-50 text-emerald-700"
                                }`}
                              >
                                {tx.status === "voided"
                                  ? "VOID"
                                  : hasPendingPay
                                  ? "Perlu Cek"
                                  : tx.sync_state === "pending"
                                  ? "Offline"
                                  : "Selesai"}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setReceiptTarget(tx)}
                                  className="text-zinc-700 hover:text-teal-700 font-medium inline-flex items-center gap-1"
                                >
                                  <Receipt className="h-3 w-3" />
                                  Struk
                                </button>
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
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {/* Categorized Audit Logs */}
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-sm text-zinc-900 flex items-center gap-1.5">
                <ShieldAlert className="h-4 w-4 text-zinc-600" />
                Log Audit Kasir
              </h2>
              <span className="text-[11px] font-mono text-zinc-400">
                {auditLogs.length} terbaru
              </span>
            </div>
            <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
              {auditLogs.length === 0 ? (
                <EmptyState
                  icon={ShieldAlert}
                  title="Belum ada catatan audit"
                  description="Void nota, diskon besar, kas keluar, dan opname akan tercatat di sini."
                  compact
                />
              ) : (
                auditLogs.map((log) => {
                  const badge = AUDIT_BADGE_MAP[log.action] ?? {
                    label: log.action.toUpperCase(),
                    className: "bg-zinc-100 text-zinc-700 border-zinc-200",
                  };
                  return (
                    <div
                      key={log.id}
                      className="rounded-xl bg-zinc-50/80 border border-zinc-100 p-3 text-xs space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[9px] font-bold tracking-wider ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        {log.pin_verified && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-teal-50 border border-teal-200 px-1.5 py-0.5 text-[9px] font-semibold text-teal-800">
                            <Lock className="h-2.5 w-2.5" />
                            PIN
                          </span>
                        )}
                      </div>
                      <div className="font-medium text-zinc-900 leading-snug">
                        {log.summary}
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-zinc-500">
                        <span>{log.actor_name}</span>
                        <span>{formatDateTime(log.created_at, tz)}</span>
                      </div>
                    </div>
                  );
                })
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
          <ReceiptModal
            transaction={receiptTarget}
            store={activeStore}
            onClose={() => setReceiptTarget(null)}
            onToast={showToast}
          />
        </>
      )}
    </AppShell>
  );
}
