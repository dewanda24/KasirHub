"use client";

import React, { useEffect, useRef, useState } from "react";
import { Camera, X, Keyboard } from "lucide-react";

interface BarcodeScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetected: (code: string) => void;
  title?: string;
  showDemoHint?: boolean;
}

export function BarcodeScannerModal({
  open,
  onClose,
  onDetected,
  title = "Scan Barcode Produk",
  showDemoHint = true,
}: BarcodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState("");
  const [manual, setManual] = useState("");

  useEffect(() => {
    if (!open) return;
    let active = true;
    let controls: { stop: () => void } | null = null;

    const start = async () => {
      setError("");
      try {
        const { BrowserMultiFormatReader } = await import("@zxing/browser");
        const reader = new BrowserMultiFormatReader();
        if (!videoRef.current || !active) return;

        controls = await reader.decodeFromVideoDevice(
          undefined,
          videoRef.current,
          (result) => {
            if (result && active) {
              const text = result.getText().trim();
              if (text) {
                controls?.stop();
                onDetected(text);
                onClose();
              }
            }
          }
        );
      } catch {
        if (active) {
          setError(
            "Kamera tidak dapat diakses. Gunakan scanner USB/Bluetooth atau ketik barcode manual di bawah."
          );
        }
      }
    };

    void start();
    return () => {
      active = false;
      controls?.stop();
    };
  }, [open, onClose, onDetected]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-zinc-950/60 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-md rounded-2xl bg-white border border-zinc-200 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-100">
          <div className="flex items-center gap-2 font-semibold text-sm text-zinc-900">
            <Camera className="h-4 w-4 text-teal-700" />
            {title}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-zinc-700 p-1"
            aria-label="Tutup scanner"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl bg-zinc-900 flex items-center justify-center">
            <video
              ref={videoRef}
              className="h-full w-full object-cover"
              muted
              playsInline
            />
            {!error && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-32 w-56 rounded-xl border-2 border-teal-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
              </div>
            )}
            {error && (
              <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-xs text-zinc-200 bg-zinc-900/90">
                {error}
              </p>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (manual.trim()) {
                onDetected(manual.trim());
                setManual("");
                onClose();
              }
            }}
            className="space-y-2"
          >
            <label className="text-xs font-medium text-zinc-600 flex items-center gap-1.5">
              <Keyboard className="h-3.5 w-3.5" />
              Input Manual / Uji Barcode Kembar
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={manual}
                onChange={(e) => setManual(e.target.value)}
                placeholder="Contoh: 8991002003001"
                className="flex-1 rounded-xl border border-zinc-200 px-3 py-2 text-sm font-mono outline-none focus:border-zinc-900"
              />
              <button
                type="submit"
                className="rounded-xl bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800"
              >
                Cari
              </button>
            </div>
            {showDemoHint && (
              <button
                type="button"
                onClick={() => {
                  onDetected("8991002003001");
                  onClose();
                }}
                className="text-[11px] text-teal-700 hover:underline font-medium"
              >
                Simulasi scan barcode kembar (8991002003001 — Cukai 2025 vs 2026)
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
