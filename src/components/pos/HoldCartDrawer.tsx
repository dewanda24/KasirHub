"use client";

import React from "react";
import { PauseCircle, Play, Trash2, X } from "lucide-react";
import { formatDateTime, formatRupiah } from "@/lib/format";
import type { HeldCart } from "@/lib/types";

interface HoldCartDrawerProps {
  open: boolean;
  heldCarts: HeldCart[];
  timezone: string;
  onClose: () => void;
  onRestore: (cart: HeldCart) => void;
  onDelete: (id: string) => void;
}

export function HoldCartDrawer({
  open,
  heldCarts,
  timezone,
  onClose,
  onRestore,
  onDelete,
}: HoldCartDrawerProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[74] flex items-center justify-center bg-zinc-950/50 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-md rounded-2xl bg-white border border-zinc-200 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
          <div className="flex items-center gap-2 font-semibold text-sm text-zinc-900">
            <PauseCircle className="h-4 w-4 text-teal-700" />
            Daftar Keranjang Ditahan ({heldCarts.length})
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
          {heldCarts.length === 0 ? (
            <p className="text-center text-xs text-zinc-500 py-8">
              Belum ada keranjang yang ditahan.
            </p>
          ) : (
            heldCarts.map((hc) => {
              const subtotal = hc.items.reduce(
                (s, it) => s + it.unit_price * it.qty - it.discount_amount,
                0
              );
              const total = Math.max(0, subtotal - hc.order_discount_amount);
              return (
                <div
                  key={hc.id}
                  className="rounded-xl border border-zinc-200 p-3.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-medium text-sm text-zinc-900">
                        {hc.label}
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        {hc.items.length} item ·{" "}
                        {formatDateTime(hc.created_at, timezone)}
                      </div>
                      {hc.customer && (
                        <div className="text-[11px] text-teal-700 mt-0.5">
                          {hc.customer.name}
                        </div>
                      )}
                    </div>
                    <div className="font-mono text-sm font-semibold tabular-nums text-zinc-900">
                      {formatRupiah(total)}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onRestore(hc);
                        onClose();
                      }}
                      className="flex-1 flex items-center justify-center gap-1.5 rounded-lg bg-zinc-900 py-2 text-xs font-medium text-white hover:bg-zinc-800"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Lanjutkan
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(hc.id)}
                      className="rounded-lg border border-zinc-200 px-3 py-2 text-rose-600 hover:bg-rose-50"
                      aria-label="Hapus hold cart"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
