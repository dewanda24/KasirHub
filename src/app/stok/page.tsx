"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Plus,
  Search,
  Download,
  ArrowDownToLine,
  SlidersHorizontal,
  Edit3,
  History,
  Lock,
  X,
  Boxes,
  Camera,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { BarcodeScannerModal } from "@/components/pos/BarcodeScannerModal";
import { ProductFormModal } from "@/components/stok/ProductFormModal";
import { StockInModal } from "@/components/stok/StockInModal";
import { StockAdjustmentModal } from "@/components/stok/StockAdjustmentModal";
import { EmptyState } from "@/components/ui/EmptyState";
import { useAppContext } from "@/hooks/useAppContext";
import { useBarcodeWedge } from "@/hooks/useBarcodeWedge";
import { playScanBeep } from "@/lib/audio";
import { exportToCsv, formatDateTime, formatQty, formatRupiah } from "@/lib/format";
import { dataRepo } from "@/lib/repository";
import {
  STOCK_REASON_LABELS,
  type AttributeDefinition,
  type CatalogVariantItem,
  type Category,
  type Product,
  type ProductVariant,
  type StockMovement,
  type StockMovementReason,
} from "@/lib/types";

const REASON_OPTIONS = Object.keys(STOCK_REASON_LABELS) as StockMovementReason[];

export default function StokPage() {
  const { ready, session, activeStore, showToast } = useAppContext();
  const [items, setItems] = useState<CatalogVariantItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [attributes, setAttributes] = useState<AttributeDefinition[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "low" | "out">("all");
  const [tab, setTab] = useState<"inventory" | "movements">("inventory");
  const [movSearch, setMovSearch] = useState("");
  const [movReason, setMovReason] = useState<"all" | StockMovementReason>("all");

  const [formOpen, setFormOpen] = useState(false);
  const [editProduct, setEditProduct] = useState<Product | null>(null);
  const [editVariants, setEditVariants] = useState<ProductVariant[]>([]);
  const [editMinStockMap, setEditMinStockMap] = useState<Record<string, number>>({});
  const [stockInTarget, setStockInTarget] = useState<CatalogVariantItem | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<CatalogVariantItem | null>(null);
  const [historyFilterVariant, setHistoryFilterVariant] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  const handleBarcodeSearch = useCallback(
    (code: string) => {
      const trimmed = code.trim();
      if (!trimmed) return;
      setTab("inventory");
      setStatusFilter("all");
      setSearch(trimmed);
      playScanBeep("success");
      showToast(`Mencari barcode: ${trimmed}`, "info");
    },
    [showToast]
  );

  useBarcodeWedge(
    handleBarcodeSearch,
    ready &&
      session.role === "owner" &&
      !formOpen &&
      !stockInTarget &&
      !adjustTarget &&
      !scannerOpen
  );

  const loadData = useCallback(async () => {
    if (!activeStore || session.role !== "owner") return;
    setLoading(true);
    try {
      const [catalog, cats, attrs, movs] = await Promise.all([
        dataRepo.getCatalogVariants(activeStore.id, "owner", true),
        dataRepo.getCategories(activeStore.organization_id),
        dataRepo.getAttributes(activeStore.organization_id),
        dataRepo.getStockMovements(activeStore.id),
      ]);
      setItems(catalog);
      setCategories(cats);
      setAttributes(attrs);
      setMovements(movs);
    } finally {
      setLoading(false);
    }
  }, [activeStore, session.role]);

  useEffect(() => {
    if (ready && activeStore && session.role === "owner") {
      void loadData();
    }
  }, [ready, activeStore, session.role, loadData]);

  const variantLabelMap = useMemo(
    () =>
      new Map(
        items.map((it) => [
          it.variant.id,
          `${it.product.name} (${it.variant.variant_label})`,
        ])
      ),
    [items]
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (statusFilter === "low" && it.stock_status !== "Menipis") return false;
      if (statusFilter === "out" && it.stock_status !== "Habis") return false;
      if (!q) return true;
      return (
        it.product.name.toLowerCase().includes(q) ||
        it.variant.variant_label.toLowerCase().includes(q) ||
        it.variant.sku.toLowerCase().includes(q) ||
        (it.variant.barcode ?? "").toLowerCase().includes(q)
      );
    });
  }, [items, search, statusFilter]);

  const filteredMovements = useMemo(() => {
    const q = movSearch.trim().toLowerCase();
    return movements.filter((m) => {
      if (historyFilterVariant && m.variant_id !== historyFilterVariant) {
        return false;
      }
      if (movReason !== "all" && m.reason !== movReason) return false;
      if (!q) return true;
      const vLabel = (variantLabelMap.get(m.variant_id) ?? "").toLowerCase();
      return (
        vLabel.includes(q) ||
        (m.reference_no ?? "").toLowerCase().includes(q) ||
        (m.note ?? "").toLowerCase().includes(q) ||
        m.actor_name.toLowerCase().includes(q)
      );
    });
  }, [movements, historyFilterVariant, movReason, movSearch, variantLabelMap]);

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
            Manajemen produk, HPP WAC, dan penyesuaian stok hanya tersedia untuk
            role Owner.
          </p>
          <Link
            href="/pos"
            className="inline-flex rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-teal-800"
          >
            Kembali ke Layar Kasir
          </Link>
        </div>
      </AppShell>
    );
  }

  const handleOpenEdit = (item: CatalogVariantItem) => {
    const prodItems = items.filter((i) => i.product.id === item.product.id);
    const minMap: Record<string, number> = {};
    for (const pi of prodItems) {
      minMap[pi.variant.id] = pi.inventory.min_stock;
    }
    setEditProduct(item.product);
    setEditVariants(prodItems.map((i) => i.variant));
    setEditMinStockMap(minMap);
    setFormOpen(true);
  };

  const handleExportCsv = () => {
    const headers = [
      "Produk",
      "Kategori",
      "Varian",
      "SKU",
      "Barcode",
      "Stok",
      "Stok Min",
      "Satuan",
      "HPP WAC",
      "Harga Jual",
      "Status",
    ];
    const rows = filteredItems.map((it) => [
      it.product.name,
      it.category?.name ?? "",
      it.variant.variant_label,
      it.variant.sku,
      it.variant.barcode ?? "",
      it.inventory.qty,
      it.inventory.min_stock,
      it.product.unit,
      it.variant.cost_price ?? 0,
      it.effective_price,
      it.stock_status,
    ]);
    exportToCsv(`kasirhub-stok-${activeStore?.code ?? "store"}.csv`, headers, rows);
    showToast("CSV stok berhasil diunduh.", "success");
  };

  return (
    <AppShell>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
              {activeStore?.name ?? "Vape Store Pusat"}
            </p>
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-zinc-900 mt-1">
              Manajemen Produk & Stok
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => {
                setEditProduct(null);
                setEditVariants([]);
                setEditMinStockMap({});
                setFormOpen(true);
              }}
              className="flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 transition-colors"
            >
              <Plus className="h-4 w-4" />
              Tambah Produk
            </button>
          </div>
        </div>

        {/* Tabs & Contextual Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex rounded-xl border border-zinc-200 bg-white p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => setTab("inventory")}
              className={`rounded-lg px-4 py-1.5 transition-colors ${
                tab === "inventory"
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-600 hover:text-zinc-900"
              }`}
            >
              Daftar Stok ({items.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setHistoryFilterVariant(null);
                setTab("movements");
              }}
              className={`rounded-lg px-4 py-1.5 transition-colors ${
                tab === "movements"
                  ? "bg-zinc-900 text-white"
                  : "text-zinc-600 hover:text-zinc-900"
              }`}
            >
              Buku Besar ({movements.length})
            </button>
          </div>

          {tab === "inventory" ? (
            <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial justify-end">
              <div className="relative flex-1 sm:w-64">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari produk, SKU, barcode..."
                  className="w-full rounded-xl border border-zinc-200 bg-white pl-9 pr-3 py-2 text-xs outline-none focus:border-zinc-900"
                />
              </div>
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                title="Scan barcode dengan kamera"
                className="flex items-center gap-1.5 rounded-xl bg-zinc-900 px-3 py-2 text-xs font-medium text-white hover:bg-zinc-800 shrink-0"
              >
                <Camera className="h-3.5 w-3.5" />
                <span>Scan</span>
              </button>
              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as "all" | "low" | "out")
                }
                className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs outline-none focus:border-zinc-900"
              >
                <option value="all">Semua Status</option>
                <option value="low">Stok Menipis</option>
                <option value="out">Habis</option>
              </select>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial justify-end">
              <div className="relative flex-1 sm:w-56">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400" />
                <input
                  type="text"
                  value={movSearch}
                  onChange={(e) => setMovSearch(e.target.value)}
                  placeholder="Cari varian, nota, catatan..."
                  className="w-full rounded-xl border border-zinc-200 bg-white pl-9 pr-3 py-2 text-xs outline-none focus:border-zinc-900"
                />
              </div>
              <select
                value={movReason}
                onChange={(e) =>
                  setMovReason(e.target.value as "all" | StockMovementReason)
                }
                className="rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs outline-none focus:border-zinc-900"
              >
                <option value="all">Semua Alasan</option>
                {REASON_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {STOCK_REASON_LABELS[r]}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Skeleton Loading */}
        {loading && items.length === 0 ? (
          <div className="space-y-2.5">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="h-16 rounded-2xl border border-zinc-200 bg-zinc-200/50 animate-pulse"
              />
            ))}
          </div>
        ) : tab === "inventory" ? (
          filteredItems.length === 0 ? (
            <div className="rounded-2xl border border-zinc-200 bg-white">
              <EmptyState
                icon={Boxes}
                title="Data stok tidak ditemukan"
                description="Coba ubah filter status atau kata kunci pencarian."
                action={{
                  label: "Reset Filter",
                  onClick: () => {
                    setSearch("");
                    setStatusFilter("all");
                  },
                  variant: "secondary",
                }}
              />
            </div>
          ) : (
            <>
              {/* Mobile Card List (< md) */}
              <div className="md:hidden space-y-3">
                {filteredItems.map((it) => (
                  <div
                    key={it.variant.id}
                    className="rounded-2xl border border-zinc-200 bg-white p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-zinc-900">
                          {it.product.name}
                        </div>
                        <div className="text-xs text-zinc-500 mt-0.5">
                          {it.variant.variant_label}
                        </div>
                        <div className="font-mono text-[10px] text-zinc-400 mt-0.5">
                          {it.variant.sku}
                          {it.variant.barcode ? ` · ${it.variant.barcode}` : ""}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-medium ${
                          it.stock_status === "Habis"
                            ? "bg-rose-50 text-rose-700"
                            : it.stock_status === "Menipis"
                            ? "bg-amber-50 text-amber-800"
                            : "bg-emerald-50 text-emerald-700"
                        }`}
                      >
                        {it.stock_status}
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 rounded-xl bg-zinc-50 border border-zinc-100 p-2.5 text-[11px]">
                      <div>
                        <div className="text-zinc-400">Stok</div>
                        <div className="font-mono font-semibold text-zinc-900 tabular-nums">
                          {formatQty(it.inventory.qty)} {it.product.unit}
                        </div>
                      </div>
                      <div>
                        <div className="text-zinc-400">HPP WAC</div>
                        <div className="font-mono text-zinc-700 tabular-nums">
                          {formatRupiah(it.variant.cost_price ?? 0)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-zinc-400">Harga Jual</div>
                        <div className="font-mono font-semibold text-zinc-900 tabular-nums">
                          {formatRupiah(it.effective_price)}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-1.5">
                      <button
                        type="button"
                        onClick={() => setStockInTarget(it)}
                        className="rounded-lg border border-teal-200 bg-teal-50 py-2 text-[11px] font-medium text-teal-800 flex items-center justify-center gap-1"
                      >
                        <ArrowDownToLine className="h-3 w-3" /> In
                      </button>
                      <button
                        type="button"
                        onClick={() => setAdjustTarget(it)}
                        className="rounded-lg border border-zinc-200 bg-white py-2 text-[11px] font-medium text-zinc-700 flex items-center justify-center gap-1"
                      >
                        <SlidersHorizontal className="h-3 w-3" /> Opname
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(it)}
                        className="rounded-lg border border-zinc-200 bg-white py-2 text-[11px] font-medium text-zinc-700 flex items-center justify-center gap-1"
                      >
                        <Edit3 className="h-3 w-3" /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setHistoryFilterVariant(it.variant.id);
                          setTab("movements");
                        }}
                        className="rounded-lg border border-zinc-200 bg-white py-2 text-[11px] font-medium text-zinc-700 flex items-center justify-center gap-1"
                      >
                        <History className="h-3 w-3" /> Log
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Table (>= md) */}
              <div className="hidden md:block rounded-2xl border border-zinc-200 bg-white overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-zinc-50 text-zinc-500 font-medium border-b border-zinc-100">
                      <tr>
                        <th className="px-4 py-3">Produk & Varian</th>
                        <th className="px-4 py-3">SKU / Barcode</th>
                        <th className="px-4 py-3 text-right">Stok</th>
                        <th className="px-4 py-3 text-right">HPP (WAC)</th>
                        <th className="px-4 py-3 text-right">Harga Jual</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {filteredItems.map((it) => (
                        <tr key={it.variant.id} className="hover:bg-zinc-50/70">
                          <td className="px-4 py-3">
                            <div className="font-medium text-zinc-900">
                              {it.product.name}
                            </div>
                            <div className="text-[11px] text-zinc-500 mt-0.5">
                              {it.variant.variant_label}
                              {!it.variant.is_active && (
                                <span className="ml-1.5 rounded bg-zinc-200 px-1.5 py-0.5 text-[10px]">
                                  Discontinued
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-zinc-600">
                            <div>{it.variant.sku}</div>
                            {it.variant.barcode && (
                              <div className="text-zinc-400">
                                {it.variant.barcode}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                            {formatQty(it.inventory.qty)} {it.product.unit}
                            <div className="text-[10px] font-normal text-zinc-400">
                              Min {formatQty(it.inventory.min_stock)}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-zinc-600">
                            {formatRupiah(it.variant.cost_price ?? 0)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-zinc-900">
                            {formatRupiah(it.effective_price)}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                it.stock_status === "Habis"
                                  ? "bg-rose-50 text-rose-700"
                                  : it.stock_status === "Menipis"
                                  ? "bg-amber-50 text-amber-800"
                                  : "bg-emerald-50 text-emerald-700"
                              }`}
                            >
                              {it.stock_status}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => setStockInTarget(it)}
                                title="Stock In (Hitung Ulang WAC)"
                                className="rounded-lg border border-teal-200 bg-teal-50 px-2 py-1.5 text-[11px] font-medium text-teal-800 hover:bg-teal-100 inline-flex items-center gap-1"
                              >
                                <ArrowDownToLine className="h-3 w-3" />
                                In
                              </button>
                              <button
                                type="button"
                                onClick={() => setAdjustTarget(it)}
                                title="Stock Out / Opname"
                                className="rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 inline-flex items-center gap-1"
                              >
                                <SlidersHorizontal className="h-3 w-3" />
                                Opname
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenEdit(it)}
                                title="Edit produk & varian"
                                className="rounded-lg border border-zinc-200 p-1.5 text-zinc-600 hover:bg-zinc-50"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setHistoryFilterVariant(it.variant.id);
                                  setTab("movements");
                                }}
                                title="Riwayat pergerakan stok"
                                className="rounded-lg border border-zinc-200 p-1.5 text-zinc-600 hover:bg-zinc-50"
                              >
                                <History className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )
        ) : (
          <div className="rounded-2xl border border-zinc-200 bg-white overflow-hidden">
            {historyFilterVariant && (
              <div className="px-4 py-2.5 bg-zinc-50 border-b border-zinc-200 flex items-center justify-between text-xs">
                <span>
                  Filter varian:{" "}
                  <strong>{variantLabelMap.get(historyFilterVariant)}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setHistoryFilterVariant(null)}
                  className="text-zinc-600 hover:text-zinc-900 inline-flex items-center gap-1"
                >
                  <X className="h-3.5 w-3.5" /> Hapus filter
                </button>
              </div>
            )}
            {filteredMovements.length === 0 ? (
              <EmptyState
                icon={History}
                title="Belum ada pergerakan stok"
                description="Mutasi dari pembelian, penjualan POS, opname, dan void akan tercatat otomatis di sini."
                action={
                  movSearch || movReason !== "all" || historyFilterVariant
                    ? {
                        label: "Reset Filter",
                        onClick: () => {
                          setMovSearch("");
                          setMovReason("all");
                          setHistoryFilterVariant(null);
                        },
                        variant: "secondary",
                      }
                    : undefined
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-zinc-50 text-zinc-500 font-medium border-b border-zinc-100">
                    <tr>
                      <th className="px-4 py-3">Waktu</th>
                      <th className="px-4 py-3">Varian</th>
                      <th className="px-4 py-3">Alasan</th>
                      <th className="px-4 py-3 text-right">Perubahan</th>
                      <th className="px-4 py-3 text-right">Sebelum → Sesudah</th>
                      <th className="px-4 py-3">Catatan / Ref</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {filteredMovements.map((m) => (
                      <tr key={m.id} className="hover:bg-zinc-50/70">
                        <td className="px-4 py-3 text-zinc-500 whitespace-nowrap">
                          {formatDateTime(m.created_at, activeStore?.timezone)}
                        </td>
                        <td className="px-4 py-3 font-medium text-zinc-900">
                          {variantLabelMap.get(m.variant_id) ?? m.variant_id}
                        </td>
                        <td className="px-4 py-3">
                          <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-700">
                            {STOCK_REASON_LABELS[m.reason] ?? m.reason}
                          </span>
                        </td>
                        <td
                          className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${
                            m.qty_delta > 0 ? "text-emerald-700" : "text-rose-700"
                          }`}
                        >
                          {m.qty_delta > 0
                            ? `+${formatQty(m.qty_delta)}`
                            : formatQty(m.qty_delta)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-zinc-500 tabular-nums">
                          {formatQty(m.qty_before)} → {formatQty(m.qty_after)}
                        </td>
                        <td className="px-4 py-3 text-zinc-600">
                          {m.reference_no && (
                            <span className="font-mono text-[10px] mr-1.5 text-zinc-400">
                              [{m.reference_no}]
                            </span>
                          )}
                          {m.note ?? "-"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>

      {activeStore && (
        <>
          <ProductFormModal
            open={formOpen}
            orgId={activeStore.organization_id}
            storeId={activeStore.id}
            categories={categories}
            attributes={attributes}
            editingProduct={editProduct}
            editingVariants={editVariants}
            editingMinStockMap={editMinStockMap}
            onClose={() => setFormOpen(false)}
            onSaved={loadData}
            onToast={showToast}
          />
          <StockInModal
            item={stockInTarget}
            storeId={activeStore.id}
            actorName={session.name}
            onClose={() => setStockInTarget(null)}
            onSaved={loadData}
            onToast={showToast}
          />
          <StockAdjustmentModal
            item={adjustTarget}
            storeId={activeStore.id}
            actorName={session.name}
            onClose={() => setAdjustTarget(null)}
            onSaved={loadData}
            onToast={showToast}
          />
          <BarcodeScannerModal
            open={scannerOpen}
            title="Scan Barcode Cari Stok"
            showDemoHint={false}
            onClose={() => setScannerOpen(false)}
            onDetected={handleBarcodeSearch}
          />
        </>
      )}
    </AppShell>
  );
}
