"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Search,
  MessageCircle,
  ShieldAlert,
  MapPin,
  Plus,
  Check,
  X,
  Trash2,
  LayoutGrid,
  List,
  Store,
  SlidersHorizontal,
} from "lucide-react";
import { formatRupiah } from "@/lib/format";
import { buildWhatsAppUrl } from "@/lib/receipt";
import { getActiveMode, localRepo, supabaseRepo } from "@/lib/repository";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  KatalogFilterSheet,
  EMPTY_KATALOG_FILTERS,
  countActiveFilters,
  formatAttrLabel,
  itemMatchesFilters,
  type KatalogFilters,
  type SortOption,
} from "@/components/katalog/KatalogFilterSheet";
import type { PublicCatalogItem } from "@/lib/types";

const AGE_KEY = "kasirhub_age_21_verified";
const PAGE_SIZE = 24;

interface GroupedProduct {
  product_id: string;
  product_name: string;
  brand?: string | null;
  category_name: string;
  category_slug: string;
  description?: string | null;
  image_url?: string | null;
  unit: string;
  variants: PublicCatalogItem[];
  min_price: number;
  max_price: number;
  best_status: "Tersedia" | "Menipis" | "Habis";
}

function getInitials(name: string): string {
  const words = name.trim().split(/\s+/).slice(0, 2);
  return words.map((w) => w[0]?.toUpperCase() ?? "").join("") || "KH";
}

function computeGroupStatus(
  variants: PublicCatalogItem[]
): "Tersedia" | "Menipis" | "Habis" {
  if (variants.some((v) => v.stock_status === "Tersedia")) return "Tersedia";
  if (variants.some((v) => v.stock_status === "Menipis")) return "Menipis";
  return "Habis";
}

const STATUS_RANK = { Tersedia: 0, Menipis: 1, Habis: 2 };
const STOCK_MODE_LABELS = {
  all: "Semua Status",
  hide_out: "Stok Ada",
  available: "Tersedia Saja",
  low: "Menipis",
};

export default function KatalogPage() {
  const [verified, setVerified] = useState(false);
  const [checkedStorage, setCheckedStorage] = useState(false);
  const [rejected, setRejected] = useState(false);
  const [items, setItems] = useState<PublicCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<KatalogFilters>(EMPTY_KATALOG_FILTERS);
  const [filterOpen, setFilterOpen] = useState(false);
  const [viewMode, setViewMode] = useState<"grid" | "list">("list");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [selectedStoreId, setSelectedStoreId] = useState<string>("");

  const [activeProduct, setActiveProduct] = useState<GroupedProduct | null>(null);
  const [selectedVariantByProduct, setSelectedVariantByProduct] = useState<
    Record<string, string>
  >({});
  const [inquiryCart, setInquiryCart] = useState<PublicCatalogItem[]>([]);
  const [inquiryOpen, setInquiryOpen] = useState(false);

  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setVerified(window.sessionStorage.getItem(AGE_KEY) === "true");
      if (window.innerWidth >= 640) {
        setViewMode("grid");
      }
    }
    setCheckedStorage(true);
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const mode = getActiveMode();
        const rows =
          mode === "supabase"
            ? await supabaseRepo.getPublicCatalog()
            : await localRepo.getPublicCatalog();
        if (active) {
          setItems(rows);
          if (rows.length > 0) {
            setSelectedStoreId((cur) => cur || rows[0].store_id);
          }
        }
      } catch {
        const rows = await localRepo.getPublicCatalog();
        if (active) {
          setItems(rows);
          if (rows.length > 0) {
            setSelectedStoreId((cur) => cur || rows[0].store_id);
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [search, filters, selectedStoreId]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.body.style.overflow =
      activeProduct || inquiryOpen || filterOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [activeProduct, inquiryOpen, filterOpen]);

  const stores = useMemo(() => {
    const map = new Map<
      string,
      { id: string; name: string; address?: string | null; wa?: string | null }
    >();
    for (const it of items) {
      if (!map.has(it.store_id)) {
        map.set(it.store_id, {
          id: it.store_id,
          name: it.store_name,
          address: it.store_address,
          wa: it.store_wa_number,
        });
      }
    }
    return Array.from(map.values());
  }, [items]);

  const activeStore = useMemo(
    () => stores.find((s) => s.id === selectedStoreId) ?? stores[0] ?? null,
    [stores, selectedStoreId]
  );

  const storeItems = useMemo(
    () =>
      activeStore
        ? items.filter((it) => it.store_id === activeStore.id)
        : items,
    [items, activeStore]
  );

  const categories = useMemo(() => {
    const map = new Map<string, string>();
    for (const it of storeItems) {
      if (it.category_slug) map.set(it.category_slug, it.category_name);
    }
    return Array.from(map.entries()).sort((a, b) =>
      a[1].localeCompare(b[1], "id")
    );
  }, [storeItems]);

  const catNameMap = useMemo(() => new Map(categories), [categories]);

  const groupedProducts = useMemo<GroupedProduct[]>(() => {
    const map = new Map<string, GroupedProduct>();

    for (const it of storeItems) {
      if (!itemMatchesFilters(it, filters, search)) continue;

      const existing = map.get(it.product_id);
      if (existing) {
        existing.variants.push(it);
        existing.min_price = Math.min(existing.min_price, it.display_price);
        existing.max_price = Math.max(existing.max_price, it.display_price);
      } else {
        map.set(it.product_id, {
          product_id: it.product_id,
          product_name: it.product_name,
          brand: it.brand,
          category_name: it.category_name,
          category_slug: it.category_slug,
          description: it.description,
          image_url: it.image_url,
          unit: it.unit,
          variants: [it],
          min_price: it.display_price,
          max_price: it.display_price,
          best_status: it.stock_status,
        });
      }
    }

    const groups = Array.from(map.values()).map((g) => ({
      ...g,
      best_status: computeGroupStatus(g.variants),
    }));

    return groups.sort((a, b) => {
      if (filters.sortBy === "price_asc") return a.min_price - b.min_price;
      if (filters.sortBy === "price_desc") return b.max_price - a.max_price;
      if (filters.sortBy === "available") {
        const diff = STATUS_RANK[a.best_status] - STATUS_RANK[b.best_status];
        return diff !== 0
          ? diff
          : a.product_name.localeCompare(b.product_name, "id");
      }
      return a.product_name.localeCompare(b.product_name, "id");
    });
  }, [storeItems, filters, search]);

  const visibleProducts = useMemo(
    () => groupedProducts.slice(0, visibleCount),
    [groupedProducts, visibleCount]
  );
  const hasMore = visibleCount < groupedProducts.length;
  const activeFilterCount = countActiveFilters(filters);

  // Active filter pills (wrapped vertically — only rendered when filters are active!)
  const activeFilterPills = useMemo(() => {
    const pills: Array<{ id: string; label: string; remove: () => void }> = [];

    if (filters.catSlug !== "all") {
      pills.push({
        id: "cat",
        label: catNameMap.get(filters.catSlug) ?? filters.catSlug,
        remove: () => setFilters((p) => ({ ...p, catSlug: "all" })),
      });
    }
    if (filters.stockMode !== "all") {
      pills.push({
        id: "stock",
        label: STOCK_MODE_LABELS[filters.stockMode],
        remove: () => setFilters((p) => ({ ...p, stockMode: "all" })),
      });
    }
    for (const b of filters.brands) {
      pills.push({
        id: `brand-${b}`,
        label: b,
        remove: () =>
          setFilters((p) => ({
            ...p,
            brands: p.brands.filter((x) => x !== b),
          })),
      });
    }
    for (const [key, vals] of Object.entries(filters.attributes)) {
      for (const v of vals) {
        pills.push({
          id: `attr-${key}-${v}`,
          label: `${formatAttrLabel(key)}: ${v}`,
          remove: () =>
            setFilters((p) => {
              const nextVals = (p.attributes[key] ?? []).filter((x) => x !== v);
              const nextAttrs = { ...p.attributes };
              if (nextVals.length) nextAttrs[key] = nextVals;
              else delete nextAttrs[key];
              return { ...p, attributes: nextAttrs };
            }),
        });
      }
    }
    if (filters.minPrice || filters.maxPrice) {
      const label = `${filters.minPrice ? formatRupiah(Number(filters.minPrice)) : "0"} – ${
        filters.maxPrice ? formatRupiah(Number(filters.maxPrice)) : "∞"
      }`;
      pills.push({
        id: "price",
        label,
        remove: () => setFilters((p) => ({ ...p, minPrice: "", maxPrice: "" })),
      });
    }
    return pills;
  }, [filters, catNameMap]);

  useEffect(() => {
    if (!hasMore || !sentinelRef.current) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisibleCount((c) => Math.min(groupedProducts.length, c + PAGE_SIZE));
        }
      },
      { rootMargin: "240px" }
    );
    obs.observe(sentinelRef.current);
    return () => obs.disconnect();
  }, [hasMore, groupedProducts.length]);

  const storeName = activeStore?.name ?? "Vape Store Pusat";
  const storeAddress = activeStore?.address;
  const storeWa = activeStore?.wa ?? "6281234567890";

  const handleConfirmAge = () => {
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem(AGE_KEY, "true");
    }
    setVerified(true);
  };

  const toggleInquiryItem = (variant: PublicCatalogItem) => {
    setInquiryCart((prev) => {
      const exists = prev.some((p) => p.variant_id === variant.variant_id);
      if (exists) return prev.filter((p) => p.variant_id !== variant.variant_id);
      return [...prev, variant];
    });
  };

  const combinedWaMsg = useMemo(() => {
    if (inquiryCart.length === 0) return "";
    const lines = [
      `Halo admin ${storeName}, saya ingin tanya / keep beberapa barang:`,
      "",
      ...inquiryCart.map(
        (it, i) =>
          `${i + 1}. *${it.product_name}* (${it.variant_label}) — ${formatRupiah(it.display_price)} [${it.stock_status}]`
      ),
      "",
      "Mohon konfirmasi ketersediaan stok terbarunya. Terima kasih!",
    ];
    return lines.join("\n");
  }, [inquiryCart, storeName]);

  const sheetActiveVariant = activeProduct
    ? activeProduct.variants.find(
        (v) => v.variant_id === selectedVariantByProduct[activeProduct.product_id]
      ) ?? activeProduct.variants[0]
    : null;

  const statusBadgeClass = (status: "Tersedia" | "Menipis" | "Habis") =>
    status === "Habis"
      ? "bg-rose-600 text-white"
      : status === "Menipis"
      ? "bg-amber-500 text-white"
      : "bg-emerald-600 text-white";

  const statusDotClass = (status: "Tersedia" | "Menipis" | "Habis") =>
    status === "Habis"
      ? "bg-rose-500"
      : status === "Menipis"
      ? "bg-amber-500"
      : "bg-emerald-500";

  const formatPriceRange = (g: GroupedProduct) =>
    g.min_price === g.max_price
      ? formatRupiah(g.min_price)
      : `${formatRupiah(g.min_price)}+`;

  return (
    <div className="min-h-screen bg-[#fafaf9] text-zinc-900">
      {/* 21+ Age Gate Overlay */}
      {checkedStorage && !verified && (
        <div className="fixed inset-0 z-[100] bg-zinc-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white border border-zinc-200 p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:p-7 text-center shadow-2xl space-y-5">
            <div className="h-14 w-14 rounded-2xl bg-zinc-900 text-white mx-auto flex items-center justify-center">
              <ShieldAlert className="h-7 w-7 text-amber-400" />
            </div>

            {rejected ? (
              <div className="space-y-3">
                <h1 className="text-xl font-semibold text-zinc-900">
                  Akses Dibatasi
                </h1>
                <p className="text-sm text-zinc-600 leading-relaxed">
                  Maaf, katalog ini hanya ditujukan bagi pengunjung berusia{" "}
                  <strong>21 tahun ke atas</strong>.
                </p>
                <button
                  type="button"
                  onClick={() => setRejected(false)}
                  className="text-xs text-zinc-500 hover:text-zinc-800 underline py-2"
                >
                  Kembali ke verifikasi
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <div className="inline-flex items-center rounded-full bg-amber-50 border border-amber-200 px-3 py-1 text-[11px] font-semibold text-amber-900">
                    VERIFIKASI USIA 21+
                  </div>
                  <h1 className="text-xl font-semibold text-zinc-900">
                    Apakah Anda berusia 21 tahun ke atas?
                  </h1>
                  <p className="text-xs text-zinc-600 leading-relaxed">
                    Katalog <strong>{storeName}</strong> menampilkan produk
                    khusus dewasa (21+). Dengan melanjutkan, Anda menyatakan
                    telah memenuhi batas usia legal.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => setRejected(true)}
                    className="h-12 rounded-xl border border-zinc-200 bg-white text-sm font-medium text-zinc-700 hover:bg-zinc-50"
                  >
                    Belum 21+
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmAge}
                    className="h-12 rounded-xl bg-teal-700 text-sm font-semibold text-white hover:bg-teal-800"
                  >
                    Ya, Saya 21+
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Compact Sticky Header — ZERO Horizontal Scroll */}
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/95 backdrop-blur">
        <div className="max-w-6xl mx-auto px-3 sm:px-6 pt-2.5 pb-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="h-8 w-8 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
                <Store className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h1 className="font-semibold text-sm tracking-tight text-zinc-900 truncate leading-tight">
                  {storeName}
                </h1>
                {storeAddress && (
                  <p className="text-[10px] text-zinc-500 flex items-center gap-1 truncate">
                    <MapPin className="h-2.5 w-2.5 shrink-0" />
                    {storeAddress}
                  </p>
                )}
              </div>
            </div>

            {stores.length > 1 && (
              <select
                aria-label="Pilih cabang"
                value={activeStore?.id ?? ""}
                onChange={(e) => {
                  setSelectedStoreId(e.target.value);
                  setFilters(EMPTY_KATALOG_FILTERS);
                  setInquiryCart([]);
                }}
                className="shrink-0 max-w-[120px] sm:max-w-none rounded-lg border border-zinc-200 bg-zinc-50 px-2 py-1 text-[11px] font-medium text-zinc-700 outline-none focus:border-zinc-900"
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name.replace("Vape Store Pusat — ", "")}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Row 1: Search + View Toggle */}
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari liquid, rasa, brand, SKU..."
                className="w-full h-9 rounded-xl border border-zinc-200 bg-zinc-50 pl-8 pr-7 text-xs sm:text-sm outline-none focus:bg-white focus:border-zinc-900 transition-colors"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 p-0.5"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setViewMode("list")}
                aria-label="Tampilan daftar ringkas"
                className={`h-8 w-8 rounded-md flex items-center justify-center transition-colors ${
                  viewMode === "list"
                    ? "bg-white shadow-sm text-zinc-900"
                    : "text-zinc-400"
                }`}
              >
                <List className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                aria-label="Tampilan grid"
                className={`h-8 w-8 rounded-md flex items-center justify-center transition-colors ${
                  viewMode === "grid"
                    ? "bg-white shadow-sm text-zinc-900"
                    : "text-zinc-400"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Row 2: [Category Dropdown] [Filter Sheet Button] [Sort Dropdown] — ALL visible, ZERO side-scroll! */}
          <div className="grid grid-cols-[1fr_auto_auto] gap-1.5 items-center">
            <select
              aria-label="Pilih kategori"
              value={filters.catSlug}
              onChange={(e) =>
                setFilters((p) => ({ ...p, catSlug: e.target.value }))
              }
              className={`h-9 min-w-0 truncate rounded-xl border px-2.5 text-xs font-medium outline-none transition-colors ${
                filters.catSlug !== "all"
                  ? "border-zinc-900 bg-zinc-900 text-white"
                  : "border-zinc-200 bg-white text-zinc-700"
              }`}
            >
              <option value="all" className="bg-white text-zinc-900">
                Semua Kategori
              </option>
              {categories.map(([slug, name]) => (
                <option key={slug} value={slug} className="bg-white text-zinc-900">
                  {name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setFilterOpen(true)}
              className={`h-9 px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 shrink-0 transition-colors ${
                activeFilterCount > 0
                  ? "border-teal-700 bg-teal-50 text-teal-900"
                  : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Filter</span>
              {activeFilterCount > 0 && (
                <span className="h-4 min-w-[16px] px-1 rounded-full bg-teal-700 text-white text-[10px] font-mono font-bold flex items-center justify-center">
                  {activeFilterCount}
                </span>
              )}
            </button>

            <select
              aria-label="Urutkan produk"
              value={filters.sortBy}
              onChange={(e) =>
                setFilters((p) => ({
                  ...p,
                  sortBy: e.target.value as SortOption,
                }))
              }
              className="h-9 rounded-xl border border-zinc-200 bg-white px-2 text-xs font-medium text-zinc-700 outline-none focus:border-zinc-900 shrink-0"
            >
              <option value="name">A–Z</option>
              <option value="available">Stok Ada</option>
              <option value="price_asc">Termurah</option>
              <option value="price_desc">Termahal</option>
            </select>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-3 sm:px-6 pt-2.5 pb-28 space-y-2.5">
        {/* Active Filter Pills (wrapped — only shown when filters are active!) */}
        {activeFilterPills.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {activeFilterPills.map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={pill.remove}
                className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-medium text-teal-900 hover:bg-teal-100"
              >
                <span>{pill.label}</span>
                <X className="h-3 w-3" />
              </button>
            ))}
            <button
              type="button"
              onClick={() =>
                setFilters({ ...EMPTY_KATALOG_FILTERS, sortBy: filters.sortBy })
              }
              className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 underline px-1"
            >
              Reset
            </button>
          </div>
        )}

        {/* Result Count */}
        {!loading && (
          <div className="flex items-center justify-between text-[11px] text-zinc-500">
            <span>
              Menampilkan{" "}
              <strong className="text-zinc-800 font-mono">
                {visibleProducts.length}
              </strong>{" "}
              dari{" "}
              <strong className="text-zinc-800 font-mono">
                {groupedProducts.length}
              </strong>{" "}
              produk
            </span>
          </div>
        )}

        {/* Loading Skeletons */}
        {loading ? (
          viewMode === "list" ? (
            <div className="rounded-2xl border border-zinc-200 bg-white divide-y divide-zinc-100 overflow-hidden">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="p-2.5 flex items-center gap-2.5">
                  <div className="h-12 w-12 rounded-lg bg-zinc-200/70 animate-pulse shrink-0" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3 w-2/3 rounded bg-zinc-200/70 animate-pulse" />
                    <div className="h-2.5 w-1/3 rounded bg-zinc-100 animate-pulse" />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-3">
              {Array.from({ length: 10 }).map((_, i) => (
                <div
                  key={i}
                  className="h-44 rounded-xl bg-zinc-200/60 animate-pulse"
                />
              ))}
            </div>
          )
        ) : groupedProducts.length === 0 ? (
          <div className="rounded-2xl border border-zinc-200 bg-white">
            <EmptyState
              icon={Search}
              title="Produk tidak ditemukan"
              description="Coba ubah filter atau gunakan kata kunci pencarian lain."
              action={{
                label: "Reset Semua Filter",
                onClick: () => {
                  setSearch("");
                  setFilters(EMPTY_KATALOG_FILTERS);
                },
                variant: "secondary",
              }}
            />
          </div>
        ) : viewMode === "list" ? (
          <div className="rounded-2xl border border-zinc-200 bg-white divide-y divide-zinc-100 overflow-hidden">
            {visibleProducts.map((group) => {
              const firstVar =
                group.variants.find(
                  (v) =>
                    v.variant_id === selectedVariantByProduct[group.product_id]
                ) ?? group.variants[0];
              const inList = group.variants.some((v) =>
                inquiryCart.some((i) => i.variant_id === v.variant_id)
              );
              return (
                <div
                  key={group.product_id}
                  onClick={() => setActiveProduct(group)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setActiveProduct(group);
                    }
                  }}
                  className="flex items-center gap-2.5 px-2.5 py-2 hover:bg-zinc-50 active:bg-zinc-100/80 transition-colors cursor-pointer"
                >
                  <div className="h-12 w-12 rounded-lg bg-gradient-to-br from-stone-100 to-stone-200/80 overflow-hidden flex items-center justify-center shrink-0">
                    {group.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={group.image_url}
                        alt={group.product_name}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="text-xs font-semibold tracking-tighter text-zinc-400">
                        {getInitials(group.brand || group.product_name)}
                      </span>
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <h2 className="font-medium text-[13px] text-zinc-900 truncate leading-tight">
                      {group.product_name}
                    </h2>
                    <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-zinc-500">
                      <span
                        className={`inline-block h-1.5 w-1.5 rounded-full shrink-0 ${statusDotClass(
                          group.best_status
                        )}`}
                      />
                      <span className="shrink-0">{group.best_status}</span>
                      <span className="text-zinc-300">·</span>
                      <span className="truncate">
                        {group.variants.length > 1
                          ? `${group.variants.length} varian`
                          : firstVar.variant_label}
                      </span>
                    </div>
                  </div>

                  <div className="shrink-0 flex items-center gap-2">
                    <span className="font-mono font-semibold text-xs text-zinc-900 tabular-nums">
                      {formatPriceRange(group)}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (group.variants.length === 1) {
                          toggleInquiryItem(firstVar);
                        } else {
                          setActiveProduct(group);
                        }
                      }}
                      aria-label={
                        inList ? "Ada di daftar tanya" : "Tambah ke daftar"
                      }
                      className={`h-7 w-7 rounded-full flex items-center justify-center transition-colors ${
                        inList
                          ? "bg-zinc-900 text-white"
                          : "bg-zinc-100 text-zinc-700 hover:bg-teal-700 hover:text-white"
                      }`}
                    >
                      {inList ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-3">
            {visibleProducts.map((group) => {
              const firstVar =
                group.variants.find(
                  (v) =>
                    v.variant_id === selectedVariantByProduct[group.product_id]
                ) ?? group.variants[0];
              const inList = group.variants.some((v) =>
                inquiryCart.some((i) => i.variant_id === v.variant_id)
              );

              return (
                <article
                  key={group.product_id}
                  onClick={() => setActiveProduct(group)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setActiveProduct(group);
                    }
                  }}
                  className="rounded-xl border border-zinc-200 bg-white overflow-hidden flex flex-col justify-between cursor-pointer active:scale-[0.98] transition-all hover:shadow-sm"
                >
                  <div>
                    <div className="relative aspect-[4/3] bg-gradient-to-br from-stone-100 via-zinc-100 to-stone-200/80 flex items-center justify-center overflow-hidden">
                      {group.image_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={group.image_url}
                          alt={group.product_name}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="text-center select-none px-2">
                          <div className="text-xl font-semibold tracking-tighter text-zinc-400/90">
                            {getInitials(group.brand || group.product_name)}
                          </div>
                        </div>
                      )}
                      <span
                        className={`absolute top-1.5 right-1.5 rounded-full px-1.5 py-0.5 text-[9px] font-semibold shadow-sm ${statusBadgeClass(
                          group.best_status
                        )}`}
                      >
                        {group.best_status}
                      </span>
                      {group.variants.length > 1 && (
                        <span className="absolute bottom-1.5 left-1.5 rounded bg-white/90 backdrop-blur px-1.5 py-0.5 text-[9px] font-medium text-zinc-700 border border-zinc-200/70">
                          {group.variants.length} var
                        </span>
                      )}
                    </div>

                    <div className="p-2 space-y-0.5">
                      <h2 className="font-medium text-xs text-zinc-900 leading-snug line-clamp-2 min-h-[2rem]">
                        {group.product_name}
                      </h2>
                    </div>
                  </div>

                  <div className="px-2 pb-2 flex items-center justify-between gap-1">
                    <span className="font-mono font-semibold text-[11px] sm:text-xs tabular-nums text-zinc-900 truncate">
                      {formatPriceRange(group)}
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (group.variants.length === 1) {
                          toggleInquiryItem(firstVar);
                        } else {
                          setActiveProduct(group);
                        }
                      }}
                      aria-label={inList ? "Ada di daftar tanya" : "Pilih / tambah"}
                      className={`h-7 w-7 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                        inList
                          ? "bg-zinc-900 text-white"
                          : "bg-zinc-100 text-zinc-700 hover:bg-teal-700 hover:text-white"
                      }`}
                    >
                      {inList ? (
                        <Check className="h-3 w-3" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Progressive Pagination / Infinite Scroll Sentinel */}
        {!loading && hasMore && (
          <div ref={sentinelRef} className="pt-2 flex justify-center">
            <button
              type="button"
              onClick={() =>
                setVisibleCount((c) =>
                  Math.min(groupedProducts.length, c + PAGE_SIZE)
                )
              }
              className="rounded-xl border border-zinc-200 bg-white px-5 py-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              Muat {Math.min(PAGE_SIZE, groupedProducts.length - visibleCount)}{" "}
              produk lagi (tersisa {groupedProducts.length - visibleCount})
            </button>
          </div>
        )}

        <footer className="text-center text-[10px] text-zinc-400 pt-6 pb-4 space-y-1.5">
          <p>
            Khusus 21+ · Noindex · Pesan WA belum mengunci stok sebelum
            dikonfirmasi admin.
          </p>
          <Link
            href="/pos"
            className="inline-block text-[10px] text-zinc-400 hover:text-zinc-600 underline"
          >
            Masuk Mode Kasir / Owner
          </Link>
        </footer>
      </main>

      {/* Vertical Filter Bottom Sheet */}
      <KatalogFilterSheet
        open={filterOpen}
        items={storeItems}
        categories={categories}
        searchQuery={search}
        applied={filters}
        onClose={() => setFilterOpen(false)}
        onApply={setFilters}
      />

      {/* Product Detail & Variant Picker Bottom Sheet */}
      {activeProduct && sheetActiveVariant && (
        <div
          className="fixed inset-0 z-[80] bg-zinc-950/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center"
          onClick={() => setActiveProduct(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
          >
            <div className="sm:hidden flex justify-center pt-2.5 pb-1">
              <div className="h-1 w-10 rounded-full bg-zinc-300" />
            </div>

            <div className="px-5 pt-2 sm:pt-4 pb-3 border-b border-zinc-100 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-400 truncate">
                  {activeProduct.category_name}
                  {activeProduct.brand ? ` · ${activeProduct.brand}` : ""}
                </div>
                <h2 className="font-semibold text-base text-zinc-900 truncate">
                  {activeProduct.product_name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setActiveProduct(null)}
                aria-label="Tutup detail"
                className="h-8 w-8 rounded-full bg-zinc-100 text-zinc-600 flex items-center justify-center shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <div className="flex gap-3.5 items-center">
                <div className="h-20 w-20 rounded-2xl bg-gradient-to-br from-stone-100 to-stone-200/80 overflow-hidden flex items-center justify-center shrink-0">
                  {activeProduct.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={activeProduct.image_url}
                      alt={activeProduct.product_name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="text-xl font-semibold tracking-tighter text-zinc-400">
                      {getInitials(
                        activeProduct.brand || activeProduct.product_name
                      )}
                    </span>
                  )}
                </div>

                <div className="space-y-1.5 min-w-0">
                  <div className="font-mono text-xl font-bold text-zinc-900 tabular-nums">
                    {formatRupiah(sheetActiveVariant.display_price)}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusBadgeClass(
                        sheetActiveVariant.stock_status
                      )}`}
                    >
                      {sheetActiveVariant.stock_status}
                    </span>
                    <span className="text-[11px] text-zinc-400 font-mono">
                      {sheetActiveVariant.sku}
                    </span>
                  </div>
                </div>
              </div>

              {activeProduct.description && (
                <p className="text-xs text-zinc-600 leading-relaxed">
                  {activeProduct.description}
                </p>
              )}

              <div className="space-y-2">
                <div className="text-xs font-semibold text-zinc-700">
                  Pilih Varian ({activeProduct.variants.length})
                </div>
                <div className="flex flex-wrap gap-2">
                  {activeProduct.variants.map((v) => {
                    const selected =
                      v.variant_id === sheetActiveVariant.variant_id;
                    return (
                      <button
                        key={v.variant_id}
                        type="button"
                        onClick={() =>
                          setSelectedVariantByProduct((prev) => ({
                            ...prev,
                            [activeProduct.product_id]: v.variant_id,
                          }))
                        }
                        className={`min-h-[40px] rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors ${
                          selected
                            ? "border-zinc-900 bg-zinc-900 text-white"
                            : v.stock_status === "Habis"
                            ? "border-zinc-200 bg-zinc-50 text-zinc-400 line-through"
                            : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400"
                        }`}
                      >
                        {v.variant_label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-zinc-100 bg-zinc-50 space-y-2">
              {(() => {
                const inList = inquiryCart.some(
                  (i) => i.variant_id === sheetActiveVariant.variant_id
                );
                const waMsg = [
                  `Halo admin ${storeName}, saya ingin tanya / keep barang:`,
                  `• Produk: ${sheetActiveVariant.product_name}`,
                  `• Varian: ${sheetActiveVariant.variant_label}`,
                  `• SKU: ${sheetActiveVariant.sku}`,
                  `• Harga katalog: ${formatRupiah(sheetActiveVariant.display_price)}`,
                  `• Status di web: ${sheetActiveVariant.stock_status}`,
                  "",
                  "Mohon info ketersediaan terbarunya. Terima kasih!",
                ].join("\n");

                return (
                  <div className="grid grid-cols-[1fr_auto] gap-2">
                    <a
                      href={buildWhatsAppUrl(storeWa, waMsg)}
                      target="_blank"
                      rel="noreferrer"
                      className={`h-12 rounded-xl flex items-center justify-center gap-2 text-sm font-semibold transition-colors ${
                        sheetActiveVariant.stock_status === "Habis"
                          ? "border border-zinc-200 bg-white text-zinc-800"
                          : "bg-emerald-600 text-white hover:bg-emerald-700"
                      }`}
                    >
                      <MessageCircle className="h-4 w-4" />
                      {sheetActiveVariant.stock_status === "Habis"
                        ? "Tanya Jadwal Restock"
                        : "Keep via WhatsApp"}
                    </a>
                    <button
                      type="button"
                      onClick={() => toggleInquiryItem(sheetActiveVariant)}
                      className={`h-12 px-4 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                        inList
                          ? "border-zinc-900 bg-zinc-900 text-white"
                          : "border-zinc-200 bg-white text-zinc-800"
                      }`}
                    >
                      {inList ? (
                        <Check className="h-4 w-4" />
                      ) : (
                        <Plus className="h-4 w-4" />
                      )}
                      {inList ? "Ada" : "List"}
                    </button>
                  </div>
                );
              })()}
              <p className="text-[10px] text-center text-zinc-400">
                Stok belum terkunci sebelum dikonfirmasi admin via WhatsApp.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Floating Multi-Item WA Inquiry Bar */}
      {inquiryCart.length > 0 &&
        !activeProduct &&
        !inquiryOpen &&
        !filterOpen && (
          <div className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] left-3 right-3 z-40 max-w-xl mx-auto">
            <button
              type="button"
              onClick={() => setInquiryOpen(true)}
              className="w-full py-3 px-4 rounded-2xl bg-zinc-900 text-white shadow-xl flex items-center justify-between gap-3 active:scale-[0.99] transition-transform"
            >
              <div className="flex items-center gap-2.5 text-xs sm:text-sm font-medium">
                <span className="h-6 min-w-[24px] px-1.5 rounded-full bg-teal-600 text-white text-xs font-mono font-bold flex items-center justify-center">
                  {inquiryCart.length}
                </span>
                <span>barang di daftar tanya WA</span>
              </div>
              <span className="text-xs font-semibold text-emerald-400">
                Kirim 1 Chat →
              </span>
            </button>
          </div>
        )}

      {/* Multi-Item WhatsApp Inquiry Sheet */}
      {inquiryOpen && (
        <div
          className="fixed inset-0 z-[82] bg-zinc-950/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center"
          onClick={() => setInquiryOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
          >
            <div className="sm:hidden flex justify-center pt-2.5 pb-1">
              <div className="h-1 w-10 rounded-full bg-zinc-300" />
            </div>
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-100">
              <div>
                <h2 className="font-semibold text-sm text-zinc-900">
                  Daftar Tanya / Keep via WA ({inquiryCart.length})
                </h2>
                <p className="text-[11px] text-zinc-500">
                  Kirim semua pilihan dalam 1 pesan WhatsApp
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInquiryOpen(false)}
                className="h-8 w-8 rounded-full bg-zinc-100 text-zinc-600 flex items-center justify-center"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-4 space-y-2.5 overflow-y-auto flex-1">
              {inquiryCart.map((it) => (
                <div
                  key={it.variant_id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 p-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-zinc-900 truncate">
                      {it.product_name}
                    </div>
                    <div className="text-zinc-500 truncate">
                      {it.variant_label} · {it.stock_status}
                    </div>
                    <div className="font-mono font-semibold text-zinc-900 mt-0.5 tabular-nums">
                      {formatRupiah(it.display_price)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setInquiryCart((prev) =>
                        prev.filter((p) => p.variant_id !== it.variant_id)
                      )
                    }
                    className="text-zinc-400 hover:text-rose-600 p-2"
                    aria-label="Hapus dari daftar"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>

            <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-zinc-200 bg-zinc-50 space-y-2.5">
              <p className="text-[11px] text-zinc-500 text-center">
                Stok <strong>belum terkunci</strong> sebelum dikonfirmasi admin.
              </p>
              <a
                href={buildWhatsAppUrl(storeWa, combinedWaMsg)}
                target="_blank"
                rel="noreferrer"
                className="w-full h-12 rounded-xl bg-emerald-600 text-white text-sm font-semibold flex items-center justify-center gap-2 hover:bg-emerald-700"
              >
                <MessageCircle className="h-4 w-4" />
                Kirim Pesan Gabungan ke WA
              </a>
              <button
                type="button"
                onClick={() => {
                  setInquiryCart([]);
                  setInquiryOpen(false);
                }}
                className="w-full py-2 text-xs text-zinc-500 hover:text-zinc-800"
              >
                Kosongkan Daftar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
