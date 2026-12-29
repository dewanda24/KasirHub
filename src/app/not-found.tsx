import Link from "next/link";
import { ArrowLeft, ShoppingBag, ExternalLink } from "lucide-react";

export default function NotFound() {
  return (
    <div className="min-h-screen bg-[#fafaf9] text-zinc-900 flex items-center justify-center p-6">
      <div className="w-full max-w-md text-center space-y-6">
        <div className="font-mono text-7xl sm:text-8xl font-light tracking-tighter text-zinc-200 select-none">
          404
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-semibold tracking-tight text-zinc-900">
            Halaman tidak ditemukan
          </h1>
          <p className="text-sm text-zinc-500 leading-relaxed">
            Tautan yang Anda buka mungkin sudah dipindahkan atau tidak tersedia.
            Silakan kembali ke layar utama KasirHub.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
          <Link
            href="/pos"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors"
          >
            <ShoppingBag className="h-4 w-4" />
            Ke Layar Kasir
          </Link>
          <Link
            href="/katalog"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-white px-5 py-2.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 transition-colors"
          >
            <ExternalLink className="h-4 w-4" />
            Lihat Katalog
          </Link>
        </div>
        <Link
          href="/login"
          className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-700"
        >
          <ArrowLeft className="h-3 w-3" />
          Halaman Login
        </Link>
      </div>
    </div>
  );
}
