"use client";

import React, { useEffect, useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { formatQty } from "@/lib/format";
import { dataRepo } from "@/lib/repository";
import {
  STOCK_REASON_LABELS,
  type CatalogVariantItem,
  type StockMovementReason,
} from "@/lib/types";

interface StockAdjustmentModalProps {
  item: CatalogVariantItem | null;
  storeId: string;
  actorName: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onToast: (msg: string, kind?: "success" | "error" | "info") => void;
}

const ADJUST_REASONS: StockMovementReason[] = [
  "opname",
  "tester",
  "rusak",
  "hilang",
  "expired",
  "pemakaian_internal",
  "retur_supplier",
  "retur_pelanggan",
];

export function StockAdjustmentModal({
  item,
  storeId,
  actorName,
  onClose,
  onSaved,
  onToast,
}: StockAdjustmentModalProps) {
  const [reason, setReason] = useState<StockMovementReason>("opname");
  const [deltaStr, setDeltaStr] = useState("-1");
  const [actualQty, setActualQty] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (item) {
      setReason("opname");
      setDeltaStr("-1");
      setActualQty(String(item.inventory.qty));
      setNote("");
    }
  }, [item]);

  if (!item) return null;

  const isOpname = reason === "opname";
  const computedDelta = isOpname
    ? Number(((Number(actualQty) || 0) - item.inventory.qty).toFixed(3))
    : Number(deltaStr) || 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (computedDelta === 0) {
      onToast("Tidak ada perubahan stok.", "info");
      return;
    }
    setBusy(true);
    try {
      const res = await dataRepo.recordStockAdjustment({
        storeId,
        variantId: item.variant.id,
        qtyDelta: computedDelta,
        reason,
        note,
        actorName,
        pinVerified: false,
      });
      await onSaved();
      onToast(
        `Stok diperbarui (${STOCK_REASON_LABELS[reason]}). Stok akhir: ${formatQty(res.qty_after)}`,
        "success"
      );
      onClose();
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : "Gagal menyimpan penyesuaian stok.",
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
            <SlidersHorizontal className="h-4 w-4 text-zinc-700" />
            Stock Out / Opname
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
            <div className="text-zinc-500 mt-0.5">
              {item.variant.variant_label} · Stok Sistem:{" "}
              <strong className="font-mono text-zinc-900">
                {formatQty(item.inventory.qty)} {item.product.unit}
              </strong>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">
              Alasan Pergerakan Stok
            </label>
            <select
              value={reason}
              onChange={(e) => {
                const next = e.target.value as StockMovementReason;
                setReason(next);
                if (next === "retur_pelanggan") setDeltaStr("1");
                else if (next !== "opname") setDeltaStr("-1");
              }}
              className="w-full rounded-xl border border-zinc-200 px-3 py-2.5 text-sm bg-white outline-none focus:border-zinc-900"
            >
              {ADJUST_REASONS.map((r) => (
                <option key={r} value={r}>
                  {STOCK_REASON_LABELS[r]}
                </option>
              ))}
            </select>
          </div>

          {isOpname ? (
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Jumlah Fisik Aktual Hasil Hitung
              </label>
              <input
                type="number"
                min={0}
                step="0.001"
                value={actualQty}
                onChange={(e) => setActualQty(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm font-mono outline-none focus:border-zinc-900"
              />
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1">
                Perubahan Jumlah (negatif untuk keluar, positif untuk masuk)
              </label>
              <input
                type="number"
                step="0.001"
                value={deltaStr}
                onChange={(e) => setDeltaStr(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm font-mono outline-none focus:border-zinc-900"
              />
            </div>
          )}

          <div className="rounded-xl bg-zinc-50 border border-zinc-200 px-4 py-2.5 text-xs flex justify-between font-mono">
            <span>Delta Tercatat</span>
            <span
              className={
                computedDelta < 0
                  ? "text-rose-700 font-semibold"
                  : computedDelta > 0
                  ? "text-emerald-700 font-semibold"
                  : "text-zinc-500"
              }
            >
              {computedDelta > 0 ? `+${computedDelta}` : computedDelta}{" "}
              {item.product.unit}
            </span>
          </div>

          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Catatan alasan (mis. botol tester meja depan)"
            className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-900"
          />

          <button
            type="submit"
            disabled={busy || computedDelta === 0}
            className="w-full h-11 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-40"
          >
            {busy ? "Menyimpan..." : "Simpan ke Buku Besar Stok"}
          </button>
        </div>
      </form>
    </div>
  );
}
