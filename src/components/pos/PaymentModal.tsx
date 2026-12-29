"use client";

import React, { useEffect, useState } from "react";
import {
  Banknote,
  QrCode,
  Landmark,
  Plus,
  Trash2,
  X,
  Check,
  CheckCircle2,
  WifiOff,
} from "lucide-react";
import { formatRupiah } from "@/lib/format";
import {
  DynamicQrisModal,
  type DynamicQrisPaidPayload,
} from "./DynamicQrisModal";
import type { PaymentMethod, PaymentStatus } from "@/lib/types";

export interface PaymentEntry {
  id: string;
  method: PaymentMethod;
  amount: number;
  status: PaymentStatus;
  reference_no: string;
  gateway_order_id?: string;
  verified_by_gateway?: boolean;
}

interface PaymentModalProps {
  open: boolean;
  total: number;
  busy: boolean;
  storeId: string;
  storeName: string;
  isOnline: boolean;
  customerName?: string | null;
  customerPhone?: string | null;
  onClose: () => void;
  onConfirm: (payments: PaymentEntry[]) => Promise<void>;
  onToast: (msg: string, kind?: "success" | "error" | "info") => void;
}

const METHODS: Array<{
  id: PaymentMethod;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "cash", label: "Tunai", icon: Banknote },
  { id: "qris", label: "QRIS", icon: QrCode },
  { id: "transfer", label: "Transfer", icon: Landmark },
];

export function PaymentModal({
  open,
  total,
  busy,
  storeId,
  storeName,
  isOnline,
  customerName,
  customerPhone,
  onClose,
  onConfirm,
  onToast,
}: PaymentModalProps) {
  const [entries, setEntries] = useState<PaymentEntry[]>([]);
  const [activeQrisEntryId, setActiveQrisEntryId] = useState<string | null>(
    null
  );

  useEffect(() => {
    if (open) {
      setEntries([
        {
          id: "pay-1",
          method: "cash",
          amount: total,
          status: "paid",
          reference_no: "",
        },
      ]);
      setActiveQrisEntryId(null);
    }
  }, [open, total]);

  if (!open) return null;

  const totalPaid = entries.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const nonCashTotal = entries
    .filter((e) => e.method !== "cash")
    .reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const nonCashOverpaid = nonCashTotal > total;
  const remaining = Math.max(0, total - totalPaid);
  const change = Math.max(0, totalPaid - total);
  const canSubmit =
    total === 0
      ? nonCashTotal === 0
      : !nonCashOverpaid &&
        totalPaid >= total &&
        entries.every((e) => e.amount > 0);

  const updateEntry = (id: string, patch: Partial<PaymentEntry>) => {
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  };

  const addSplitPayment = () => {
    const rem = Math.max(0, total - totalPaid);
    setEntries((prev) => [
      ...prev,
      {
        id: `pay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        method: "qris",
        amount: rem,
        status: "paid",
        reference_no: "",
      },
    ]);
  };

  const cashSuggestions = Array.from(
    new Set([
      total,
      Math.ceil(total / 10000) * 10000,
      Math.ceil(total / 50000) * 50000,
      Math.ceil(total / 100000) * 100000,
    ])
  )
    .filter((v) => v >= total)
    .slice(0, 4);

  const activeQrisEntry =
    entries.find((e) => e.id === activeQrisEntryId) ?? null;

  const handleDynamicQrisPaid = (result: DynamicQrisPaidPayload) => {
    if (!activeQrisEntryId) return;
    const updatedEntries = entries.map((e) =>
      e.id === activeQrisEntryId
        ? {
            ...e,
            status: "paid" as const,
            reference_no: result.referenceNo,
            gateway_order_id: result.orderId,
            verified_by_gateway: true,
          }
        : e
    );
    setEntries(updatedEntries);
    setActiveQrisEntryId(null);

    // If this single verified QRIS payment covers the full bill, auto-finish checkout!
    const nextTotalPaid = updatedEntries.reduce(
      (s, e) => s + (Number(e.amount) || 0),
      0
    );
    const nextNonCash = updatedEntries
      .filter((e) => e.method !== "cash")
      .reduce((s, e) => s + (Number(e.amount) || 0), 0);
    if (
      updatedEntries.length === 1 &&
      nextNonCash <= total &&
      nextTotalPaid >= total
    ) {
      void onConfirm(updatedEntries);
    } else {
      onToast(
        "Pembayaran QRIS terverifikasi otomatis! Selesaikan sisa metode bayar.",
        "success"
      );
    }
  };

  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-zinc-950/55 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white border border-zinc-200 shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
          <div>
            <h2 className="font-semibold text-base text-zinc-900">
              Pembayaran & Split Payment
            </h2>
            <p className="text-xs text-zinc-500">
              Total Tagihan:{" "}
              <strong className="font-mono text-zinc-900 tabular-nums">
                {formatRupiah(total)}
              </strong>
            </p>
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

        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {entries.map((entry, idx) => (
            <div
              key={entry.id}
              className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-3.5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-600">
                  Metode #{idx + 1}
                </span>
                {entries.length > 1 && !entry.verified_by_gateway && (
                  <button
                    type="button"
                    onClick={() =>
                      setEntries((prev) => prev.filter((e) => e.id !== entry.id))
                    }
                    className="text-rose-600 hover:text-rose-700 text-xs flex items-center gap-1"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Hapus
                  </button>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2">
                {METHODS.map((m) => {
                  const Icon = m.icon;
                  const active = entry.method === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={Boolean(entry.verified_by_gateway)}
                      onClick={() => {
                        const otherNonCash = entries
                          .filter((e) => e.id !== entry.id && e.method !== "cash")
                          .reduce((s, e) => s + (Number(e.amount) || 0), 0);
                        const maxNonCash = Math.max(0, total - otherNonCash);
                        updateEntry(entry.id, {
                          method: m.id,
                          status: m.id === "cash" ? "paid" : entry.status,
                          amount:
                            m.id !== "cash" && entry.amount > maxNonCash
                              ? maxNonCash
                              : entry.amount,
                        });
                      }}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-medium transition-colors disabled:opacity-60 ${
                        active
                          ? "border-zinc-900 bg-zinc-900 text-white"
                          : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {m.label}
                    </button>
                  );
                })}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                  Nominal Dibayar (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  disabled={Boolean(entry.verified_by_gateway)}
                  value={entry.amount || ""}
                  onChange={(e) =>
                    updateEntry(entry.id, { amount: Number(e.target.value) || 0 })
                  }
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 text-lg font-mono font-semibold tabular-nums outline-none focus:border-zinc-900 disabled:bg-zinc-100 disabled:text-zinc-600"
                />
                {idx === 0 && entry.method === "cash" && entries.length === 1 && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {cashSuggestions.map((val) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => updateEntry(entry.id, { amount: val })}
                        className="rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs font-mono tabular-nums hover:border-zinc-900"
                      >
                        {val === total ? "Uang Pas" : formatRupiah(val)}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {entry.method === "qris" && (
                <div>
                  {entry.verified_by_gateway ? (
                    <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                      <span>
                        Lunas · Terverifikasi Otomatis ({entry.reference_no})
                      </span>
                    </div>
                  ) : isOnline ? (
                    <button
                      type="button"
                      disabled={entry.amount <= 0 || nonCashOverpaid || busy}
                      onClick={() => setActiveQrisEntryId(entry.id)}
                      className="w-full flex items-center justify-center gap-2 rounded-xl bg-teal-700 py-2.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-40 transition-colors"
                    >
                      <QrCode className="h-4 w-4" />
                      Tampilkan QRIS Dinamis (Auto-Verifikasi)
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                      <WifiOff className="h-3.5 w-3.5 shrink-0" />
                      Mode offline — gunakan QRIS statis manual di meja kasir.
                    </div>
                  )}
                </div>
              )}

              {entry.method !== "cash" && !entry.verified_by_gateway && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                      No. Referensi (opsional)
                    </label>
                    <input
                      type="text"
                      value={entry.reference_no}
                      onChange={(e) =>
                        updateEntry(entry.id, { reference_no: e.target.value })
                      }
                      placeholder="Ref QRIS / Transfer"
                      className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-mono outline-none focus:border-zinc-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                      Status Verifikasi
                    </label>
                    <select
                      value={entry.status}
                      onChange={(e) =>
                        updateEntry(entry.id, {
                          status: e.target.value as PaymentStatus,
                        })
                      }
                      className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-zinc-900"
                    >
                      <option value="paid">Lunas / Terverifikasi</option>
                      <option value="pending_verification">
                        Menunggu Verifikasi
                      </option>
                    </select>
                  </div>
                </div>
              )}
            </div>
          ))}

          <button
            type="button"
            onClick={addSplitPayment}
            className="w-full flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-zinc-300 py-2.5 text-xs font-medium text-zinc-600 hover:border-zinc-500 hover:text-zinc-900 transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            Tambah Metode Pembayaran (Split Payment)
          </button>
        </div>

        <div className="border-t border-zinc-200 bg-zinc-50 p-5 space-y-3">
          <div className="flex justify-between text-sm">
            <span className="text-zinc-600">Total Dibayar</span>
            <span className="font-mono font-semibold tabular-nums">
              {formatRupiah(totalPaid)}
            </span>
          </div>
          {nonCashOverpaid ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
              Total pembayaran non-tunai (QRIS/Transfer:{" "}
              <span className="font-mono">{formatRupiah(nonCashTotal)}</span>)
              tidak boleh melebihi total tagihan.
            </div>
          ) : remaining > 0 ? (
            <div className="flex justify-between text-sm text-rose-700 font-medium">
              <span>Kurang Bayar</span>
              <span className="font-mono tabular-nums">
                {formatRupiah(remaining)}
              </span>
            </div>
          ) : (
            <div className="flex justify-between text-base text-teal-800 font-semibold">
              <span>Kembalian</span>
              <span className="font-mono tabular-nums">
                {formatRupiah(change)}
              </span>
            </div>
          )}

          <button
            type="button"
            disabled={!canSubmit || busy}
            onClick={() => void onConfirm(entries)}
            className="w-full h-12 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-40 flex items-center justify-center gap-2 transition-colors"
          >
            <Check className="h-4 w-4" />
            {busy ? "Menyimpan Transaksi..." : "Selesaikan Transaksi"}
          </button>
        </div>
      </div>

      {activeQrisEntry && (
        <DynamicQrisModal
          open={Boolean(activeQrisEntry)}
          storeId={storeId}
          storeName={storeName}
          amount={activeQrisEntry.amount}
          customerName={customerName}
          customerPhone={customerPhone}
          onClose={() => setActiveQrisEntryId(null)}
          onPaid={handleDynamicQrisPaid}
          onToast={onToast}
        />
      )}
    </div>
  );
}
