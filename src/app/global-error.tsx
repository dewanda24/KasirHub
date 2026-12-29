"use client";

import React, { useState } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [showDetail, setShowDetail] = useState(false);

  return (
    <html lang="id">
      <body className="bg-[#fafaf9] text-zinc-900 min-h-screen flex items-center justify-center p-6 font-sans">
        <div className="w-full max-w-md rounded-2xl bg-white border border-zinc-200 p-7 text-center shadow-sm space-y-5">
          <h1 className="text-lg font-semibold text-zinc-900">
            Aplikasi mengalami gangguan sistem
          </h1>
          <p className="text-xs text-zinc-500 leading-relaxed">
            Coba muat ulang aplikasi. Data lokal dan transaksi yang sudah
            tersimpan di perangkat Anda tetap aman.
          </p>
          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={() => reset()}
              className="flex-1 h-11 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800"
            >
              Muat Ulang
            </button>
            <a
              href="/pos"
              className="flex-1 h-11 rounded-xl border border-zinc-200 bg-white text-zinc-700 text-xs font-medium flex items-center justify-center hover:bg-zinc-50"
            >
              Ke Kasir
            </a>
          </div>
          <div className="pt-2 border-t border-zinc-100 text-left">
            <button
              type="button"
              onClick={() => setShowDetail((v) => !v)}
              className="text-[11px] font-medium text-zinc-400 hover:text-zinc-600"
            >
              {showDetail ? "Sembunyikan Detail Teknis" : "Lihat Detail Teknis"}
            </button>
            {showDetail && (
              <pre className="mt-2 rounded-xl bg-zinc-50 border border-zinc-200 p-3 text-[10px] font-mono text-zinc-600 whitespace-pre-wrap break-all">
                {error.message || "Critical application error"}
                {error.digest ? `\nDigest: ${error.digest}` : ""}
              </pre>
            )}
          </div>
        </div>
      </body>
    </html>
  );
}
