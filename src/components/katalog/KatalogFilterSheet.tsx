"use client";

import React, { useEffect, useMemo, useState } from "react";
import { SlidersHorizontal, X, Search, RotateCcw } from "lucide-react";
import { formatRupiah } from "@/lib/format";
import type { PublicCatalogItem } from "@/lib/types";

export type StockFilterMode = "all" | "hide_out" | "available" | "low";
export type SortOption = "name" | "price_asc" | "price_desc" | "available";

export interface KatalogFilters {
  catSlug: string;
  stockMode: StockFilterMode;
  brands: string[];
  attributes: Record<string, string[]>;
  minPrice: string;
  maxPrice: string;
  sortBy: SortOption;
}

export const EMPTY_KATALOG_FILTERS: KatalogFilters = {
  catSlug: "all",
  stockMode: "all",
  brands: [],
  attributes: {},
  minPrice: "",
  maxPrice: "",
  sortBy: "name",
};

export function countActiveFilters(f: KatalogFilters): number {
  let n = 0;
  if (f.catSlug !== "all") n++;
  if (f.stockMode !== "all") n++;
  n += f.brands.length;
  for (const vals of Object.values(f.attributes)) {
    n += vals.length;
  }
  if (f.minPrice.trim() || f.maxPrice.trim()) n++;
  return n;
}

export const ATTR_LABELS: Record<string, string> = {
  kadar_nikotin: "Kadar Nikotin",
  ukuran_ml: "Ukuran Botol (ml)",
  tahun_cukai: "Tahun Pita Cukai",
  resistansi: "Resistansi (Ohm)",
  warna: "Warna",
  rasa: "Rasa",
};

export function formatAttrLabel(key: string): string {
  if (ATTR_LABELS[key]) return ATTR_LABELS[key];
  return key
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Shared filter predicate so live preview count inside sheet matches catalog list exactly */
export function itemMatchesFilters(
  it: PublicCatalogItem,
  f: KatalogFilters,
  searchQuery: string
): boolean {
  if (f.catSlug !== "all" && it.category_slug !== f.catSlug) return false;
  if (f.stockMode === "hide_out" && it.stock_status === "Habis") return false;
  if (f.stockMode === "available" && it.stock_status !== "Tersedia") return false;
  if (f.stockMode === "low" && it.stock_status !== "Menipis") return false;

  if (f.brands.length > 0) {
    const b = (it.brand ?? "").trim();
    if (!b || !f.brands.includes(b)) return false;
  }

  for (const [key, selectedVals] of Object.entries(f.attributes)) {
    if (selectedVals.length === 0) continue;
    const rawVal = it.attributes?.[key];
    if (rawVal === undefined || rawVal === null) return false;
    if (!selectedVals.includes(String(rawVal))) return false;
  }

  const minP = f.minPrice.trim() ? Number(f.minPrice) : null;
  const maxP = f.maxPrice.trim() ? Number(f.maxPrice) : null;
  if (minP !== null && Number.isFinite(minP) && it.display_price < minP) {
    return false;
  }
  if (maxP !== null && Number.isFinite(maxP) && it.display_price > maxP) {
    return false;
  }

  const q = searchQuery.trim().toLowerCase();
  if (q) {
    const attrText = Object.values(it.attributes ?? {})
      .join(" ")
      .toLowerCase();
    const hit =
      it.product_name.toLowerCase().includes(q) ||
      (it.brand ?? "").toLowerCase().includes(q) ||
      it.variant_label.toLowerCase().includes(q) ||
      it.sku.toLowerCase().includes(q) ||
      attrText.includes(q);
    if (!hit) return false;
  }

  return true;
}

const PRICE_PRESETS = [
  { label: "< 50rb", min: "", max: "50000" },
  { label: "50rb–150rb", min: "50000", max: "150000" },
  { label: "150rb–300rb", min: "150000", max: "300000" },
  { label: "> 300rb", min: "300000", max: "" },
];

interface KatalogFilterSheetProps {
  open: boolean;
  items: PublicCatalogItem[];
  categories: Array<[string, string]>;
  searchQuery: string;
  applied: KatalogFilters;
  onClose: () => void;
  onApply: (next: KatalogFilters) => void;
}

export function KatalogFilterSheet({
  open,
  items,
  categories,
  searchQuery,
  applied,
  onClose,
  onApply,
}: KatalogFilterSheetProps) {
  const [draft, setDraft] = useState<KatalogFilters>(applied);
  const [brandQuery, setBrandQuery] = useState("");

  useEffect(() => {
    if (open) {
      setDraft({
        ...applied,
        brands: [...applied.brands],
        attributes: Object.fromEntries(
          Object.entries(applied.attributes).map(([k, v]) => [k, [...v]])
        ),
      });
      setBrandQuery("");
    }
  }, [open, applied]);

  // Extract distinct brands from catalog
  const allBrands = useMemo(() => {
    const set = new Set<string>();
    for (const it of items) {
      const b = it.brand?.trim();
      if (b) set.add(b);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "id"));
  }, [items]);

  const visibleBrands = useMemo(() => {
    const q = brandQuery.trim().toLowerCase();
    if (!q) return allBrands;
    return allBrands.filter((b) => b.toLowerCase().includes(q));
  }, [allBrands, brandQuery]);

  // Extract dynamic facet attributes (skip free-text "rasa" if too many values)
  const attrFacets = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const it of items) {
      for (const [k, raw] of Object.entries(it.attributes ?? {})) {
        if (k === "rasa") continue; // better searched via search bar
        const val = String(raw).trim();
        if (!val) continue;
        if (!map.has(k)) map.set(k, new Set());
        map.get(k)!.add(val);
      }
    }
    return Array.from(map.entries())
      .map(([key, set]) => ({
        key,
        label: formatAttrLabel(key),
        values: Array.from(set).sort((a, b) =>
          a.localeCompare(b, "id", { numeric: true })
        ),
      }))
      .filter((f) => f.values.length > 1 && f.values.length <= 24);
  }, [items]);

  // Live preview count of distinct parent products matching draft filters
  const previewCount = useMemo(() => {
    const prodIds = new Set<string>();
    for (const it of items) {
      if (itemMatchesFilters(it, draft, searchQuery)) {
        prodIds.add(it.product_id);
      }
    }
    return prodIds.size;
  }, [items, draft, searchQuery]);

  if (!open) return null;

  const toggleBrand = (brand: string) => {
    setDraft((prev) => ({
      ...prev,
      brands: prev.brands.includes(brand)
        ? prev.brands.filter((b) => b !== brand)
        : [...prev.brands, brand],
    }));
  };

  const toggleAttr = (key: string, value: string) => {
    setDraft((prev) => {
      const cur = prev.attributes[key] ?? [];
      const nextVals = cur.includes(value)
        ? cur.filter((v) => v !== value)
        : [...cur, value];
      const nextAttrs = { ...prev.attributes };
      if (nextVals.length > 0) nextAttrs[key] = nextVals;
      else delete nextAttrs[key];
      return { ...prev, attributes: nextAttrs };
    });
  };

  const draftCount = countActiveFilters(draft);

  return (
    <div
      className="fixed inset-0 z-[85] bg-zinc-950/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
      >
        {/* Mobile grab handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
          <div className="h-1 w-10 rounded-full bg-zinc-300" />
        </div>

        {/* Header */}
        <div className="px-5 pt-2 sm:pt-4 pb-3 border-b border-zinc-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-teal-700" />
            <h2 className="font-semibold text-base text-zinc-900">
              Filter Katalog
            </h2>
            {draftCount > 0 && (
              <span className="rounded-full bg-teal-700 text-white px-2 py-0.5 text-[10px] font-mono font-bold">
                {draftCount}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup filter"
            className="h-8 w-8 rounded-full bg-zinc-100 text-zinc-600 flex items-center justify-center hover:bg-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Vertical Scrollable Body — ZERO Horizontal Scroll */}
        <div className="p-5 space-y-6 overflow-y-auto flex-1">
          {/* Status Stok */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Status Stok
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: "all", label: "Semua Status" },
                  { id: "hide_out", label: "Sembunyikan Habis" },
                  { id: "available", label: "Tersedia Saja" },
                  { id: "low", label: "Stok Menipis" },
                ] as const
              ).map((opt) => {
                const active = draft.stockMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, stockMode: opt.id }))}
                    className={`min-h-[38px] rounded-xl border px-3 py-2 text-xs font-medium text-left transition-colors ${
                      active
                        ? "border-zinc-900 bg-zinc-900 text-white"
                        : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Kategori (wrap grid) */}
          {categories.length > 0 && (
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Kategori
              </h3>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setDraft((p) => ({ ...p, catSlug: "all" }))}
                  className={`min-h-[36px] rounded-xl border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                    draft.catSlug === "all"
                      ? "border-zinc-900 bg-zinc-900 text-white"
                      : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400"
                  }`}
                >
                  Semua
                </button>
                {categories.map(([slug, name]) => {
                  const active = draft.catSlug === slug;
                  return (
                    <button
                      key={slug}
                      type="button"
                      onClick={() => setDraft((p) => ({ ...p, catSlug: slug }))}
                      className={`min-h-[36px] rounded-xl border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? "border-zinc-900 bg-zinc-900 text-white"
                          : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400"
                      }`}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Brand */}
          {allBrands.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                  Brand ({allBrands.length})
                </h3>
                {draft.brands.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, brands: [] }))}
                    className="text-[11px] font-medium text-teal-700 hover:underline"
                  >
                    Reset brand
                  </button>
                )}
              </div>

              {allBrands.length > 8 && (
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-zinc-400" />
                  <input
                    type="text"
                    value={brandQuery}
                    onChange={(e) => setBrandQuery(e.target.value)}
                    placeholder="Cari nama brand..."
                    className="w-full h-9 rounded-lg border border-zinc-200 bg-zinc-50 pl-8 pr-3 text-xs outline-none focus:bg-white focus:border-zinc-900"
                  />
                </div>
              )}

              <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto">
                {visibleBrands.map((brand) => {
                  const active = draft.brands.includes(brand);
                  return (
                    <button
                      key={brand}
                      type="button"
                      onClick={() => toggleBrand(brand)}
                      className={`min-h-[34px] rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? "border-zinc-900 bg-zinc-900 text-white"
                          : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400"
                      }`}
                    >
                      {brand}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Dynamic Variant Attributes (Kadar Nikotin, Ukuran ml, Cukai, Ohm, Warna, etc.) */}
          {attrFacets.map((facet) => (
            <section key={facet.key} className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                {facet.label}
              </h3>
              <div className="flex flex-wrap gap-2">
                {facet.values.map((val) => {
                  const active = (draft.attributes[facet.key] ?? []).includes(
                    val
                  );
                  return (
                    <button
                      key={val}
                      type="button"
                      onClick={() => toggleAttr(facet.key, val)}
                      className={`min-h-[34px] rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? "border-zinc-900 bg-zinc-900 text-white"
                          : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400"
                      }`}
                    >
                      {val}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}

          {/* Price Range */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Rentang Harga
            </h3>
            <div className="flex flex-wrap gap-2">
              {PRICE_PRESETS.map((pr) => {
                const active =
                  draft.minPrice === pr.min && draft.maxPrice === pr.max;
                return (
                  <button
                    key={pr.label}
                    type="button"
                    onClick={() =>
                      setDraft((p) => ({
                        ...p,
                        minPrice: active ? "" : pr.min,
                        maxPrice: active ? "" : pr.max,
                      }))
                    }
                    className={`min-h-[34px] rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? "border-zinc-900 bg-zinc-900 text-white"
                        : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400"
                    }`}
                  >
                    {pr.label}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[10px] font-medium text-zinc-400 mb-1">
                  Harga Min (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  value={draft.minPrice}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, minPrice: e.target.value }))
                  }
                  placeholder="0"
                  className="w-full h-10 rounded-xl border border-zinc-200 px-3 text-xs font-mono outline-none focus:border-zinc-900"
                />
              </div>
              <div>
                <label className="block text-[10px] font-medium text-zinc-400 mb-1">
                  Harga Max (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  value={draft.maxPrice}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, maxPrice: e.target.value }))
                  }
                  placeholder="Tanpa batas"
                  className="w-full h-10 rounded-xl border border-zinc-200 px-3 text-xs font-mono outline-none focus:border-zinc-900"
                />
              </div>
            </div>
            {(draft.minPrice || draft.maxPrice) && (
              <p className="text-[11px] text-zinc-500 font-mono">
                {draft.minPrice ? formatRupiah(Number(draft.minPrice)) : "Rp 0"} –{" "}
                {draft.maxPrice ? formatRupiah(Number(draft.maxPrice)) : "∞"}
              </p>
            )}
          </section>
        </div>

        {/* Sticky Thumb-Zone Footer */}
        <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-zinc-200 bg-zinc-50 flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              setDraft({ ...EMPTY_KATALOG_FILTERS, sortBy: draft.sortBy })
            }
            className="h-12 px-4 rounded-xl border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-100 inline-flex items-center gap-1.5"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
          <button
            type="button"
            onClick={() => {
              onApply(draft);
              onClose();
            }}
            className="flex-1 h-12 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 transition-colors"
          >
            Terapkan ({previewCount} produk)
          </button>
        </div>
      </div>
    </div>
  );
}
