"use client";

import React, { useState } from "react";
import { Printer, MessageCircle, Image as ImageIcon, CheckCircle2, X, Copy } from "lucide-react";
import { formatDateTime, formatQty, formatRupiah } from "@/lib/format";
import {
  buildReceiptWaText,
  buildWhatsAppUrl,
  generateReceiptPngDataUrl,
} from "@/lib/receipt";
import type { Store, Transaction } from "@/lib/types";

interface ReceiptModalProps {
  transaction: Transaction | null;
  store: Store | null;
  onClose: () => void;
  onToast: (msg: string, kind?: "success" | "error" | "info") => void;
}

const PAY_LABEL: Record<string, string> = {
  cash: "Tunai",
  qris: "QRIS",
  transfer: "Transfer",
};

export function ReceiptModal({
  transaction,
  store,
  onClose,
  onToast,
}: ReceiptModalProps) {
  const [paper, setPaper] = useState<"58mm" | "80mm">("58mm");
  const [downloading, setDownloading] = useState(false);

  if (!transaction || !store) return null;

  const waText = buildReceiptWaText(transaction, store);
  const waUrl = buildWhatsAppUrl(transaction.customer_wa_snapshot, waText);

  const handleDownloadPng = async () => {
    setDownloading(true);
    try {
      const dataUrl = await generateReceiptPngDataUrl(transaction, store);
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = `struk-${transaction.receipt_no}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      onToast("Gambar struk PNG siap dikirim via WhatsApp.", "success");
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : "Gagal membuat gambar struk.",
        "error"
      );
    } finally {
      setDownloading(false);
    }
  };

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(waText);
      onToast("Teks struk disalin ke clipboard.", "success");
    } catch {
      onToast("Gagal menyalin teks.", "error");
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-zinc-950/60 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-md rounded-2xl bg-white border border-zinc-200 shadow-xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            <div>
              <h2 className="font-semibold text-sm text-zinc-900">
                Transaksi Berhasil
              </h2>
              <p className="text-[11px] font-mono text-zinc-500">
                {transaction.receipt_no}
                {transaction.sync_state === "pending" ? " · Tersimpan Offline" : ""}
              </p>
            </div>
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

        {/* Thermal Receipt Preview (printed via @media print) */}
        <div className="p-4 overflow-y-auto flex-1 bg-zinc-100 flex justify-center">
          <div
            id="thermal-receipt-root"
            data-paper={paper}
            className={`bg-white border border-zinc-200 shadow-sm p-4 font-mono text-[11px] leading-relaxed text-zinc-900 ${
              paper === "58mm" ? "w-[260px]" : "w-[320px]"
            }`}
          >
            <div className="text-center pb-2 border-b border-dashed border-zinc-300">
              <div className="font-bold text-xs">{store.name}</div>
              {store.address && (
                <div className="text-[10px] text-zinc-600">{store.address}</div>
              )}
              {store.phone && (
                <div className="text-[10px] text-zinc-600">
                  Telp: {store.phone}
                </div>
              )}
            </div>

            <div className="py-2 border-b border-dashed border-zinc-300 space-y-0.5 text-[10px]">
              <div className="flex justify-between">
                <span>Nota</span>
                <span>{transaction.receipt_no}</span>
              </div>
              <div className="flex justify-between">
                <span>Waktu</span>
                <span>{formatDateTime(transaction.occurred_at, store.timezone)}</span>
              </div>
              <div className="flex justify-between">
                <span>Kasir</span>
                <span>{transaction.cashier_name}</span>
              </div>
              {transaction.customer_name_snapshot && (
                <div className="flex justify-between">
                  <span>Pelanggan</span>
                  <span>{transaction.customer_name_snapshot}</span>
                </div>
              )}
            </div>

            <div className="py-2 border-b border-dashed border-zinc-300 space-y-1.5">
              {transaction.items.map((it) => (
                <div key={it.id}>
                  <div className="font-semibold">{it.product_name_snapshot}</div>
                  <div className="text-[10px] text-zinc-500">
                    {it.variant_label_snapshot}
                  </div>
                  <div className="flex justify-between tabular-nums">
                    <span>
                      {formatQty(it.qty)} x {formatRupiah(it.unit_price_snapshot)}
                    </span>
                    <span>{formatRupiah(it.line_total)}</span>
                  </div>
                  {it.discount_amount > 0 && (
                    <div className="text-[10px] text-zinc-500">
                      Diskon item: -{formatRupiah(it.discount_amount)}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="py-2 border-b border-dashed border-zinc-300 space-y-0.5 tabular-nums">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>{formatRupiah(transaction.subtotal)}</span>
              </div>
              {transaction.item_discount_total + transaction.order_discount_amount >
                0 && (
                <div className="flex justify-between">
                  <span>Diskon</span>
                  <span>
                    -
                    {formatRupiah(
                      transaction.item_discount_total +
                        transaction.order_discount_amount
                    )}
                  </span>
                </div>
              )}
              <div className="flex justify-between font-bold text-xs pt-1">
                <span>TOTAL</span>
                <span>{formatRupiah(transaction.total)}</span>
              </div>
              {transaction.payments.map((p) => (
                <div key={p.id} className="space-y-0.5">
                  <div className="flex justify-between text-[10px]">
                    <span>
                      {PAY_LABEL[p.method] ?? p.method}
                      {p.reference_no ? ` (${p.reference_no})` : ""}
                    </span>
                    <span>{formatRupiah(p.amount)}</span>
                  </div>
                  {p.status === "pending_verification" && (
                    <div className="text-[9px] font-semibold text-amber-800">
                      [Menunggu Verifikasi]
                    </div>
                  )}
                </div>
              ))}
              {transaction.change_amount > 0 && (
                <div className="flex justify-between text-[10px] font-semibold">
                  <span>Kembali</span>
                  <span>{formatRupiah(transaction.change_amount)}</span>
                </div>
              )}
            </div>

            <div className="pt-2 text-center text-[10px] text-zinc-500">
              {transaction.status === "voided" ? (
                <span className="font-bold text-rose-700">
                  DIBATALKAN (VOID)
                </span>
              ) : (
                <>
                  <div>Terima kasih sudah berbelanja!</div>
                  <div className="mt-0.5">KasirHub POS</div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="p-4 border-t border-zinc-200 bg-white space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-500 font-medium">Ukuran Kertas Thermal</span>
            <div className="flex rounded-lg bg-zinc-100 p-0.5">
              {(["58mm", "80mm"] as const).map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => setPaper(size)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                    paper === size
                      ? "bg-white text-zinc-900 shadow-sm"
                      : "text-zinc-500"
                  }`}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <a
              href={waUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-2.5 text-xs font-medium text-white hover:bg-emerald-700"
            >
              <MessageCircle className="h-4 w-4" />
              Kirim WA (Teks)
            </a>
            <button
              type="button"
              onClick={handleDownloadPng}
              disabled={downloading}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-white py-2.5 text-xs font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50"
            >
              <ImageIcon className="h-4 w-4" />
              {downloading ? "Membuat..." : "Gambar Struk"}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-zinc-900 py-2.5 text-xs font-medium text-white hover:bg-zinc-800"
            >
              <Printer className="h-4 w-4" />
              Cetak {paper}
            </button>
            <button
              type="button"
              onClick={handleCopyText}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 py-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
            >
              <Copy className="h-4 w-4" />
              Salin Teks
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2 text-xs font-medium text-zinc-500 hover:text-zinc-900"
          >
            Selesai & Transaksi Baru
          </button>
        </div>
      </div>
    </div>
  );
}
