"use client";

import React from "react";
import { Layers, X } from "lucide-react";
import { formatQty, formatRupiah } from "@/lib/format";
import type { CatalogVariantItem } from "@/lib/types";

interface DuplicateBarcodePickerProps {
  barcode: string | null;
  matches: CatalogVariantItem[];
  onSelect: (item: CatalogVariantItem) => void;
  onClose: () => void;
}

export function DuplicateBarcodePicker({
  barcode,
  matches,
  onSelect,
  onClose,
}: DuplicateBarcodePickerProps) {
  if (!barcode || matches.length === 0) return null;

  return (
    <div className="fixed inset-0 z-[78] flex items-center justify-center bg-zinc-950/55 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-md rounded-2xl bg-white border border-zinc-200 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
          <div className="flex items-center gap-2">
            <span className="h-8 w-8 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center">
              <Layers className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-semibold text-sm text-zinc-900">
                Pilih Varian (Barcode Kembar)
              </h2>
              <p className="text-[11px] font-mono text-zinc-500">{barcode}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-zinc-700 p-1"
            aria-label="Tutup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-2.5 max-h-[60vh] overflow-y-auto">
          <p className="text-xs text-zinc-600 mb-2">
            Ditemukan <strong>{matches.length} varian</strong> dengan barcode yang
            sama (mis. beda tahun pita cukai). Pilih varian fisik yang dipegang:
          </p>
          {matches.map((item) => {
            const year = item.variant.attributes.tahun_cukai;
            return (
              <button
                key={item.variant.id}
                type="button"
                onClick={() => {
                  onSelect(item);
                  onClose();
                }}
                className="w-full flex items-center justify-between gap-3 rounded-xl border border-zinc-200 p-3.5 text-left hover:border-zinc-900 hover:bg-zinc-50 transition-colors"
              >
                <div className="min-w-0">
                  <div className="font-medium text-sm text-zinc-900 truncate">
                    {item.product.name}
                  </div>
                  <div className="text-xs text-zinc-600 mt-0.5 flex flex-wrap items-center gap-1.5">
                    <span>{item.variant.variant_label}</span>
                    {year && (
                      <span className="inline-flex items-center rounded bg-zinc-900 px-1.5 py-0.5 text-[10px] font-medium text-white">
                        Cukai {String(year)}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-400 font-mono mt-1">
                    SKU: {item.variant.sku} · Stok: {formatQty(item.inventory.qty)}{" "}
                    {item.product.unit}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-semibold text-sm tabular-nums text-zinc-900">
                    {formatRupiah(item.effective_price)}
                  </div>
                  <span
                    className={`inline-block mt-1 text-[10px] font-medium px-2 py-0.5 rounded-full ${
                      item.stock_status === "Habis"
                        ? "bg-rose-50 text-rose-700"
                        : item.stock_status === "Menipis"
                        ? "bg-amber-50 text-amber-800"
                        : "bg-emerald-50 text-emerald-700"
                    }`}
                  >
                    {item.stock_status}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
