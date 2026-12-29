"use client";

import React, { useEffect, useState } from "react";
import { Wallet, ArrowDownLeft, ArrowUpRight, X, CheckCircle2 } from "lucide-react";
import { formatDateTime, formatRupiah } from "@/lib/format";
import { dataRepo } from "@/lib/repository";
import type { CashDrawerMovement, Shift } from "@/lib/types";

interface ShiftModalProps {
  open: boolean;
  orgId: string;
  storeId: string;
  cashierName: string;
  timezone: string;
  activeShift: Shift | null;
  requireOpenShift?: boolean;
  canToggleRequireShift?: boolean;
  onToggleRequireShift?: (next: boolean) => void;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onToast: (msg: string, kind?: "success" | "error" | "info") => void;
}

export function ShiftModal({
  open,
  orgId,
  storeId,
  cashierName,
  timezone,
  activeShift,
  requireOpenShift = true,
  canToggleRequireShift = false,
  onToggleRequireShift,
  onClose,
  onChanged,
  onToast,
}: ShiftModalProps) {
  const [openingCash, setOpeningCash] = useState("200000");
  const [tab, setTab] = useState<"summary" | "drawer" | "close">("summary");
  const [movType, setMovType] = useState<"in" | "out">("out");
  const [movAmount, setMovAmount] = useState("");
  const [movReason, setMovReason] = useState("");
  const [actualCash, setActualCash] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [summary, setSummary] = useState({
    openingCash: 0,
    cashSales: 0,
    cashIn: 0,
    cashOut: 0,
    expectedCash: 0,
  });
  const [movements, setMovements] = useState<CashDrawerMovement[]>([]);
  const [busy, setBusy] = useState(false);

  const loadShiftDetails = async (shiftId: string) => {
    const [calc, movs] = await Promise.all([
      dataRepo.computeExpectedCash(shiftId),
      dataRepo.getShiftMovements(shiftId),
    ]);
    setSummary(calc);
    setMovements(movs);
    setActualCash(String(calc.expectedCash));
  };

  useEffect(() => {
    if (open && activeShift) {
      void loadShiftDetails(activeShift.id);
      setTab("summary");
    }
  }, [open, activeShift]);

  if (!open) return null;

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await dataRepo.openShift({
        orgId,
        storeId,
        cashierName,
        openingCash: Number(openingCash) || 0,
      });
      await onChanged();
      onToast("Shift kasir berhasil dibuka.", "success");
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal membuka shift.", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleAddMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    const amt = Number(movAmount) || 0;
    if (amt <= 0 || !movReason.trim()) {
      onToast("Nominal dan keterangan wajib diisi.", "error");
      return;
    }
    setBusy(true);
    try {
      await dataRepo.addCashDrawerMovement({
        orgId,
        storeId,
        shiftId: activeShift.id,
        type: movType,
        amount: amt,
        reason: movReason,
        actorName: cashierName,
      });
      setMovAmount("");
      setMovReason("");
      await loadShiftDetails(activeShift.id);
      onToast(
        movType === "in" ? "Kas masuk dicatat." : "Kas keluar dicatat & masuk audit log.",
        "success"
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    setBusy(true);
    try {
      const closed = await dataRepo.closeShift({
        shiftId: activeShift.id,
        actualCash: Number(actualCash) || 0,
        note: closeNote,
        actorName: cashierName,
      });
      await onChanged();
      const diff = closed.cash_difference ?? 0;
      onToast(
        diff === 0
          ? "Shift ditutup — kas klop!"
          : `Shift ditutup — selisih kas ${formatRupiah(diff, true)}`,
        diff === 0 ? "success" : "info"
      );
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Gagal menutup shift.", "error");
    } finally {
      setBusy(false);
    }
  };

  const diffPreview = (Number(actualCash) || 0) - summary.expectedCash;

  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-zinc-950/50 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-md rounded-2xl bg-white border border-zinc-200 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
          <div className="flex items-center gap-2 font-semibold text-sm text-zinc-900">
            <Wallet className="h-4 w-4 text-teal-700" />
            {activeShift ? "Shift & Laci Kas Aktif" : "Buka Shift Kasir"}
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

        {!activeShift ? (
          <form onSubmit={handleOpenShift} className="p-5 space-y-4">
            <p className="text-xs text-zinc-600 leading-relaxed">
              Catat modal uang tunai awal di laci kas sebelum memulai shift
              penjualan.
            </p>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                Modal Awal Laci Kas (Rp)
              </label>
              <input
                type="number"
                min={0}
                step={1000}
                value={openingCash}
                onChange={(e) => setOpeningCash(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 px-3.5 py-2.5 text-base font-mono tabular-nums outline-none focus:border-zinc-900"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              {[100000, 200000, 300000, 500000].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setOpeningCash(String(v))}
                  className="rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs font-medium tabular-nums hover:bg-zinc-100"
                >
                  {formatRupiah(v)}
                </button>
              ))}
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full h-11 rounded-xl bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 disabled:opacity-50"
            >
              {busy ? "Membuka..." : "Buka Shift Sekarang"}
            </button>
            {canToggleRequireShift && onToggleRequireShift && (
              <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-xs text-zinc-700 cursor-pointer">
                <span>Wajib buka shift sebelum transaksi di perangkat ini</span>
                <input
                  type="checkbox"
                  checked={requireOpenShift}
                  onChange={(e) => onToggleRequireShift(e.target.checked)}
                  className="h-4 w-4 accent-teal-700"
                />
              </label>
            )}
          </form>
        ) : (
          <div className="p-5 space-y-4">
            <div className="flex rounded-xl bg-zinc-100 p-1 text-xs font-medium">
              {[
                { id: "summary", label: "Ringkasan" },
                { id: "drawer", label: "Kas Masuk/Keluar" },
                { id: "close", label: "Tutup Shift" },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id as "summary" | "drawer" | "close")}
                  className={`flex-1 rounded-lg py-1.5 transition-colors ${
                    tab === t.id
                      ? "bg-white text-zinc-900 shadow-sm"
                      : "text-zinc-500 hover:text-zinc-800"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {tab === "summary" && (
              <div className="space-y-3">
                <div className="text-xs text-zinc-500">
                  Dibuka oleh <strong>{activeShift.cashier_name}</strong> ·{" "}
                  {formatDateTime(activeShift.opened_at, timezone)}
                </div>
                <div className="rounded-xl border border-zinc-200 divide-y divide-zinc-100 text-sm">
                  <div className="flex justify-between px-4 py-2.5">
                    <span className="text-zinc-600">Modal Awal</span>
                    <span className="font-mono tabular-nums">
                      {formatRupiah(summary.openingCash)}
                    </span>
                  </div>
                  <div className="flex justify-between px-4 py-2.5">
                    <span className="text-zinc-600">Penjualan Tunai (Bersih)</span>
                    <span className="font-mono tabular-nums text-emerald-700">
                      {formatRupiah(summary.cashSales, true)}
                    </span>
                  </div>
                  <div className="flex justify-between px-4 py-2.5">
                    <span className="text-zinc-600">Kas Masuk Operasional</span>
                    <span className="font-mono tabular-nums text-emerald-700">
                      {formatRupiah(summary.cashIn, true)}
                    </span>
                  </div>
                  <div className="flex justify-between px-4 py-2.5">
                    <span className="text-zinc-600">Kas Keluar Operasional</span>
                    <span className="font-mono tabular-nums text-rose-700">
                      {formatRupiah(-summary.cashOut)}
                    </span>
                  </div>
                  <div className="flex justify-between px-4 py-3 bg-zinc-50 font-semibold">
                    <span>Expected Cash (Seharusnya)</span>
                    <span className="font-mono tabular-nums">
                      {formatRupiah(summary.expectedCash)}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {tab === "drawer" && (
              <div className="space-y-4">
                <form onSubmit={handleAddMovement} className="space-y-3">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setMovType("out")}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-medium ${
                        movType === "out"
                          ? "border-rose-300 bg-rose-50 text-rose-800"
                          : "border-zinc-200 text-zinc-600"
                      }`}
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" />
                      Kas Keluar
                    </button>
                    <button
                      type="button"
                      onClick={() => setMovType("in")}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-medium ${
                        movType === "in"
                          ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                          : "border-zinc-200 text-zinc-600"
                      }`}
                    >
                      <ArrowDownLeft className="h-3.5 w-3.5" />
                      Kas Masuk
                    </button>
                  </div>
                  <input
                    type="number"
                    min={1}
                    placeholder="Nominal (Rp)"
                    value={movAmount}
                    onChange={(e) => setMovAmount(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm font-mono outline-none focus:border-zinc-900"
                  />
                  <input
                    type="text"
                    placeholder="Keterangan (mis. beli plastik, galon, tukar receh)"
                    value={movReason}
                    onChange={(e) => setMovReason(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-900"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full rounded-xl bg-zinc-900 py-2.5 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
                  >
                    Catat Mutasi Kas
                  </button>
                </form>

                {movements.length > 0 && (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto pt-2 border-t border-zinc-100">
                    {movements.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-center justify-between text-xs py-1.5 px-2 rounded-lg bg-zinc-50"
                      >
                        <div className="min-w-0 pr-2">
                          <div className="font-medium text-zinc-800 truncate">
                            {m.reason}
                          </div>
                          <div className="text-[10px] text-zinc-500">
                            {formatDateTime(m.created_at, timezone)}
                          </div>
                        </div>
                        <span
                          className={`font-mono font-medium tabular-nums shrink-0 ${
                            m.type === "in" ? "text-emerald-700" : "text-rose-700"
                          }`}
                        >
                          {m.type === "in" ? "+" : "-"}
                          {formatRupiah(m.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === "close" && (
              <form onSubmit={handleCloseShift} className="space-y-3">
                <div className="rounded-xl bg-zinc-50 border border-zinc-200 px-4 py-3 flex justify-between text-sm">
                  <span className="text-zinc-600">Expected Cash</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatRupiah(summary.expectedCash)}
                  </span>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Hitung Uang Fisik Aktual di Laci (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={actualCash}
                    onChange={(e) => setActualCash(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 px-3.5 py-2.5 text-base font-mono tabular-nums outline-none focus:border-zinc-900"
                  />
                </div>
                <div
                  className={`rounded-xl px-4 py-2.5 text-xs font-medium flex justify-between ${
                    diffPreview === 0
                      ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                      : "bg-amber-50 text-amber-900 border border-amber-200"
                  }`}
                >
                  <span>Selisih Kas</span>
                  <span className="font-mono tabular-nums">
                    {diffPreview === 0
                      ? "Klop (Rp 0)"
                      : formatRupiah(diffPreview, true)}
                  </span>
                </div>
                <textarea
                  rows={2}
                  placeholder="Catatan tutup shift (opsional)"
                  value={closeNote}
                  onChange={(e) => setCloseNote(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-900"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full h-11 rounded-xl bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 flex items-center justify-center gap-2"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  Tutup Shift & Simpan Rekonsiliasi
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
