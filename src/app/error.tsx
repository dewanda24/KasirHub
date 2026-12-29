"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, RotateCcw, ShoppingBag, ChevronDown, ChevronUp } from "lucide-react";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [showDetail, setShowDetail] = useState(false);

  useEffect(() => {
    console.error("KasirHub runtime error:", error);
  }, [error]);

  return (
    <div className="min-h-screen bg-[#fafaf9] text-zinc-900 flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl bg-white border border-zinc-200 p-7 text-center shadow-sm space-y-5">
        <div className="h-14 w-14 rounded-full bg-rose-50 border border-rose-100 text-rose-600 mx-auto flex items-center justify-center">
          <AlertTriangle className="h-6 w-6 stroke-[1.6]" />
        </div>

        <div className="space-y-1.5">
          <h1 className="text-lg font-semibold text-zinc-900">
            Terjadi kendala pada halaman ini
          </h1>
          <p className="text-xs text-zinc-500 leading-relaxed">
            Tenang, transaksi yang sudah tersimpan tetap aman. Silakan coba muat
            ulang halaman atau kembali ke layar Kasir.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => reset()}
            className="h-11 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Coba Lagi
          </button>
          <Link
            href="/pos"
            className="h-11 rounded-xl border border-zinc-200 bg-white text-zinc-700 text-xs font-medium hover:bg-zinc-50 inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            Ke Kasir
          </Link>
        </div>

        {/* Collapsible Technical Detail for Debugging */}
        <div className="pt-2 border-t border-zinc-100 text-left">
          <button
            type="button"
            onClick={() => setShowDetail((v) => !v)}
            className="w-full flex items-center justify-between text-[11px] font-medium text-zinc-400 hover:text-zinc-600 py-1"
          >
            <span>Lihat Detail Teknis</span>
            {showDetail ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
          {showDetail && (
            <pre className="mt-2 rounded-xl bg-zinc-50 border border-zinc-200 p-3 text-[10px] font-mono text-zinc-600 whitespace-pre-wrap break-all max-h-40 overflow-y-auto">
              {error.message || "Unknown runtime error"}
              {error.digest ? `\nDigest: ${error.digest}` : ""}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
