"use client";

import React, { useEffect, useState } from "react";
import { ArrowDownToLine, X } from "lucide-react";
import { formatQty, formatRupiah } from "@/lib/format";
import { dataRepo } from "@/lib/repository";
import type { CatalogVariantItem } from "@/lib/types";

interface StockInModalProps {
  item: CatalogVariantItem | null;
  storeId: string;
  actorName: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onToast: (msg: string, kind?: "success" | "error" | "info") => void;
}

export function StockInModal({
  item,
  storeId,
  actorName,
  onClose,
  onSaved,
  onToast,
}: StockInModalProps) {
  const [qty, setQty] = useState("10");
  const [unitCost, setUnitCost] = useState("");
  const [refNo, setRefNo] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (item) {
      setQty("10");
      setUnitCost(String(item.variant.cost_price ?? 0));
      setRefNo("");
      setNote("");
    }
  }, [item]);

  if (!item) return null;

  const qtyNum = Math.max(0, Number(qty) || 0);
  const costNum = Math.max(0, Number(unitCost) || 0);
  const curQty = Math.max(0, item.inventory.qty);
  const curWac = item.variant.cost_price ?? 0;
  const projectedWac =
    curQty + qtyNum > 0
      ? Math.round((curQty * curWac + qtyNum * costNum) / (curQty + qtyNum))
      : costNum;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (qtyNum <= 0) {
      onToast("Jumlah stok masuk harus > 0.", "error");
      return;
    }
    setBusy(true);
    try {
      const res = await dataRepo.recordStockIn({
        storeId,
        variantId: item.variant.id,
        qty: qtyNum,
        unitCost: costNum,
        referenceNo: refNo,
        note,
        actorName,
      });
      await onSaved();
      onToast(
        `Stock In tersimpan! HPP WAC baru: ${formatRupiah(res.new_wac)}`,
        "success"
      );
      onClose();
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : "Gagal mencatat Stock In.",
        "error"
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[76] flex items-center justify-center bg-zinc-950/55 backdrop-blur-[2px] p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-white border border-zinc-200 shadow-xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
          <div className="flex items-center gap-2 font-semibold text-sm text-zinc-900">
            <ArrowDownToLine className="h-4 w-4 text-teal-700" />
            Stock In (Hitung Ulang HPP WAC)
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-zinc-700 p-1"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-3 text-xs">
            <div className="font-semibold text-zinc-900">{item.product.name}</div>
            <div className="text-zinc-500 mt-0.5">{item.variant.variant_label}</div>
            <div className="mt-2 flex justify-between text-zinc-600 font-mono">
              <span>Stok saat ini: {formatQty(item.inventory.qty)}</span>
              <span>WAC lama: {formatRupiah(curWac)}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Jumlah Masuk ({item.product.unit})
              </label>
              <input
                type="number"
                min="0.001"
                step="0.001"
                required
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm font-mono outline-none focus:border-zinc-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Harga Beli / Unit (Rp)
              </label>
              <input
                type="number"
                min={0}
                required
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm font-mono outline-none focus:border-zinc-900"
              />
            </div>
          </div>

          <div className="rounded-xl bg-teal-50 border border-teal-200 px-4 py-3 text-xs flex justify-between items-center">
            <span className="text-teal-900 font-medium">
              Proyeksi HPP WAC Baru
            </span>
            <span className="font-mono font-bold text-teal-900 text-sm tabular-nums">
              {formatRupiah(projectedWac)}
            </span>
          </div>

          <input
            type="text"
            value={refNo}
            onChange={(e) => setRefNo(e.target.value)}
            placeholder="No. PO / Invoice Supplier (opsional)"
            className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-900"
          />
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Catatan (opsional)"
            className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-900"
          />

          <button
            type="submit"
            disabled={busy}
            className="w-full h-11 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50"
          >
            {busy ? "Menyimpan..." : "Simpan Stock In"}
          </button>
        </div>
      </form>
    </div>
  );
}
