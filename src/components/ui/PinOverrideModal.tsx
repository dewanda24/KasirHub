"use client";

import React, { useState } from "react";
import { Lock, X, Delete } from "lucide-react";
import { getActiveMode, localRepo, supabaseRepo } from "@/lib/repository";

interface PinOverrideModalProps {
  open: boolean;
  orgId: string;
  title?: string;
  description?: string;
  onClose: () => void;
  onVerified: (pin: string) => void | Promise<void>;
}

export function PinOverrideModal({
  open,
  orgId,
  title = "Verifikasi PIN Owner",
  description = "Masukkan PIN Owner/Supervisor untuk melanjutkan aksi sensitif ini.",
  onClose,
  onVerified,
}: PinOverrideModalProps) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  const mode = getActiveMode();

  const submitPin = async (value: string) => {
    if (!value.trim()) {
      setError("Masukkan PIN terlebih dahulu.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const ok =
        mode === "supabase"
          ? await supabaseRepo.verifyOwnerPin(orgId, value)
          : await localRepo.verifyOwnerPin(orgId, value);
      if (!ok) {
        setError("PIN tidak valid. Coba lagi.");
        setPin("");
        return;
      }
      setPin("");
      await onVerified(value);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memverifikasi PIN.");
    } finally {
      setLoading(false);
    }
  };

  const appendDigit = (digit: string) => {
    if (pin.length >= 8) return;
    setError("");
    setPin((prev) => prev + digit);
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-zinc-950/50 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-sm rounded-2xl bg-white border border-zinc-200 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
          <div className="flex items-center gap-2">
            <span className="h-8 w-8 rounded-lg bg-zinc-900 text-white flex items-center justify-center">
              <Lock className="h-4 w-4" />
            </span>
            <h2 className="font-semibold text-sm text-zinc-900">{title}</h2>
          </div>
          <button
            type="button"
            onClick={() => {
              setPin("");
              setError("");
              onClose();
            }}
            className="text-zinc-400 hover:text-zinc-700 p-1"
            aria-label="Tutup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs text-zinc-600 leading-relaxed">{description}</p>
          {mode === "demo" && (
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
              Demo PIN default: <strong className="font-mono">123456</strong>
            </p>
          )}

          {/* PIN Dots */}
          <input
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => {
              setError("");
              setPin(e.target.value.replace(/\D/g, "").slice(0, 8));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") void submitPin(pin);
            }}
            placeholder="••••••"
            autoFocus
            className="w-full text-center tracking-[0.5em] text-2xl font-mono rounded-xl border border-zinc-300 bg-zinc-50 py-3 outline-none focus:border-zinc-900"
          />

          {error && (
            <p className="text-xs text-rose-600 text-center font-medium">
              {error}
            </p>
          )}

          {/* Touch-friendly keypad */}
          <div className="grid grid-cols-3 gap-2">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => appendDigit(d)}
                className="h-12 rounded-xl border border-zinc-200 bg-white text-lg font-medium text-zinc-900 hover:bg-zinc-50 active:bg-zinc-100"
              >
                {d}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setPin("");
                setError("");
              }}
              className="h-12 rounded-xl border border-zinc-200 bg-zinc-50 text-xs font-medium text-zinc-600 hover:bg-zinc-100"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => appendDigit("0")}
              className="h-12 rounded-xl border border-zinc-200 bg-white text-lg font-medium text-zinc-900 hover:bg-zinc-50 active:bg-zinc-100"
            >
              0
            </button>
            <button
              type="button"
              onClick={() => setPin((p) => p.slice(0, -1))}
              className="h-12 rounded-xl border border-zinc-200 bg-zinc-50 flex items-center justify-center text-zinc-700 hover:bg-zinc-100"
              aria-label="Hapus digit"
            >
              <Delete className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            disabled={loading || pin.length === 0}
            onClick={() => void submitPin(pin)}
            className="w-full h-11 rounded-xl bg-zinc-900 text-white text-sm font-medium hover:bg-zinc-800 disabled:opacity-50 transition-colors"
          >
            {loading ? "Memverifikasi..." : "Konfirmasi PIN"}
          </button>
        </div>
      </div>
    </div>
  );
}
