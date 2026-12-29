"use client";

import React, { useEffect, useState } from "react";
import { Tag, X } from "lucide-react";
import { formatQty, formatRupiah } from "@/lib/format";
import type { CartItem } from "@/lib/types";

interface ItemDiscountModalProps {
  item: CartItem | null;
  onClose: () => void;
  onApply: (variantId: string, discountRp: number) => void;
}

export function ItemDiscountModal({
  item,
  onClose,
  onApply,
}: ItemDiscountModalProps) {
  const [mode, setMode] = useState<"rp" | "pct">("rp");
  const [raw, setRaw] = useState("");

  useEffect(() => {
    if (item) {
      setMode("rp");
      setRaw(item.discount_amount > 0 ? String(item.discount_amount) : "");
    }
  }, [item]);

  if (!item) return null;

  const lineGross = item.unit_price * item.qty;
  const num = Math.max(0, Number(raw) || 0);
  const computedRp = Math.round(
    Math.min(lineGross, mode === "pct" ? (lineGross * Math.min(100, num)) / 100 : num)
  );
  const finalTotal = Math.max(0, lineGross - computedRp);

  return (
    <div className="fixed inset-0 z-[78] flex items-center justify-center bg-zinc-950/50 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white border border-zinc-200 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
          <div className="flex items-center gap-2 font-semibold text-sm text-zinc-900">
            <Tag className="h-4 w-4 text-teal-700" />
            Diskon Item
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

        <div className="p-5 space-y-4">
          <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-3 text-xs">
            <div className="font-semibold text-zinc-900">{item.product_name}</div>
            <div className="text-zinc-500 mt-0.5">
              {item.variant_label} · {formatQty(item.qty)} ×{" "}
              {formatRupiah(item.unit_price)}
            </div>
            <div className="mt-1 font-mono font-semibold text-zinc-900 tabular-nums">
              Subtotal: {formatRupiah(lineGross)}
            </div>
          </div>

          {/* Toggle Rp / % */}
          <div className="grid grid-cols-2 rounded-xl bg-zinc-100 p-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => {
                setMode("rp");
                setRaw("");
              }}
              className={`rounded-lg py-2 transition-colors ${
                mode === "rp" ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500"
              }`}
            >
              Nominal (Rp)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("pct");
                setRaw("");
              }}
              className={`rounded-lg py-2 transition-colors ${
                mode === "pct" ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500"
              }`}
            >
              Persentase (%)
            </button>
          </div>

          {/* Quick Chips */}
          <div className="flex flex-wrap gap-2">
            {mode === "pct"
              ? [5, 10, 15, 20].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setRaw(String(pct))}
                    className="h-9 px-3.5 rounded-lg border border-zinc-200 bg-white text-xs font-mono font-medium hover:border-zinc-900"
                  >
                    {pct}%
                  </button>
                ))
              : [5000, 10000, 15000, 25000].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setRaw(String(val))}
                    className="h-9 px-3 rounded-lg border border-zinc-200 bg-white text-xs font-mono font-medium hover:border-zinc-900"
                  >
                    {formatRupiah(val)}
                  </button>
                ))}
          </div>

          <div>
            <input
              type="number"
              min={0}
              max={mode === "pct" ? 100 : lineGross}
              value={raw}
              onChange={(e) => setRaw(e.target.value)}
              placeholder={mode === "pct" ? "Contoh: 10" : "Contoh: 10000"}
              autoFocus
              className="w-full h-12 rounded-xl border border-zinc-200 px-4 text-lg font-mono font-semibold tabular-nums outline-none focus:border-zinc-900"
            />
          </div>

          <div className="flex justify-between text-xs rounded-xl bg-teal-50 border border-teal-200 px-4 py-2.5">
            <span className="text-teal-900 font-medium">Harga Akhir Item</span>
            <span className="font-mono font-bold text-teal-900 tabular-nums">
              {formatRupiah(finalTotal)}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                onApply(item.variant_id, 0);
                onClose();
              }}
              className="h-11 rounded-xl border border-zinc-200 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
            >
              Reset Diskon
            </button>
            <button
              type="button"
              onClick={() => {
                onApply(item.variant_id, computedRp);
                onClose();
              }}
              className="h-11 rounded-xl bg-zinc-900 text-xs font-semibold text-white hover:bg-zinc-800"
            >
              Terapkan Diskon
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
