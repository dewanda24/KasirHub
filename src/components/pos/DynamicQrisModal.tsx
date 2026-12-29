"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  QrCode,
  X,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Clock,
  Copy,
  ExternalLink,
  Sparkles,
} from "lucide-react";
import { formatRupiah } from "@/lib/format";
import { playScanBeep } from "@/lib/audio";
import { getSupabaseClient } from "@/lib/supabase/client";
import type { GatewayChargeStatus } from "@/lib/midtrans";

interface ChargeSession {
  mode: "midtrans" | "simulator";
  orderId: string;
  externalTransactionId: string | null;
  amount: number;
  status: GatewayChargeStatus;
  qrUrl: string | null;
  qrString: string | null;
  expiresAt: string | null;
  acquirer: string | null;
  isSandbox: boolean;
}

export interface DynamicQrisPaidPayload {
  orderId: string;
  referenceNo: string;
  issuer?: string | null;
  isSimulator?: boolean;
}

interface DynamicQrisModalProps {
  open: boolean;
  storeId: string;
  storeName: string;
  amount: number;
  customerName?: string | null;
  customerPhone?: string | null;
  onClose: () => void;
  onPaid: (result: DynamicQrisPaidPayload) => void;
  onToast: (msg: string, kind?: "success" | "error" | "info") => void;
}

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

export function DynamicQrisModal({
  open,
  storeId,
  storeName,
  amount,
  customerName,
  customerPhone,
  onClose,
  onPaid,
  onToast,
}: DynamicQrisModalProps) {
  const [charge, setCharge] = useState<ChargeSession | null>(null);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [notConfigured, setNotConfigured] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(600);
  const settledRef = useRef(false);
  const onPaidRef = useRef(onPaid);
  onPaidRef.current = onPaid;

  const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const supabase = getSupabaseClient();
    if (supabase) {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
    }
    return headers;
  }, []);

  const handleSettled = useCallback(
    (payload: DynamicQrisPaidPayload) => {
      if (settledRef.current) return;
      settledRef.current = true;
      setCharge((prev) => (prev ? { ...prev, status: "paid" } : prev));
      playScanBeep("success");
      setTimeout(() => {
        onPaidRef.current(payload);
      }, 650);
    },
    []
  );

  const createCharge = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    setNotConfigured(false);
    setCharge(null);
    settledRef.current = false;

    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/payments/midtrans/qris", {
        method: "POST",
        headers,
        body: JSON.stringify({
          storeId,
          amount,
          customerName,
          customerPhone,
          itemName: `Belanja ${storeName}`,
        }),
      });
      const data = (await res.json()) as Partial<ChargeSession> & {
        error?: string;
        code?: string;
      };

      if (!res.ok) {
        if (data.code === "MIDTRANS_NOT_CONFIGURED") {
          setNotConfigured(true);
        }
        setErrorMsg(data.error || "Gagal membuat QRIS dinamis.");
        return;
      }

      const nextCharge: ChargeSession = {
        mode: data.mode ?? "midtrans",
        orderId: data.orderId || "",
        externalTransactionId: data.externalTransactionId ?? null,
        amount: data.amount ?? amount,
        status: data.status ?? "pending",
        qrUrl: data.qrUrl ?? null,
        qrString: data.qrString ?? null,
        expiresAt: data.expiresAt ?? null,
        acquirer: data.acquirer ?? null,
        isSandbox: Boolean(data.isSandbox),
      };
      setCharge(nextCharge);

      if (nextCharge.expiresAt) {
        const diff = Math.round(
          (new Date(nextCharge.expiresAt).getTime() - Date.now()) / 1000
        );
        setSecondsLeft(Math.max(0, diff));
      } else {
        setSecondsLeft(600);
      }
    } catch {
      setErrorMsg("Koneksi ke server gagal. Gunakan QRIS manual jika offline.");
    } finally {
      setLoading(false);
    }
  }, [amount, customerName, customerPhone, getAuthHeaders, storeId, storeName]);

  useEffect(() => {
    if (!open) {
      setCharge(null);
      setErrorMsg("");
      setNotConfigured(false);
      settledRef.current = false;
      return;
    }
    void createCharge();
  }, [open, createCharge]);

  // Countdown ticker
  useEffect(() => {
    if (!open || !charge || charge.status !== "pending") return;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setCharge((cur) =>
            cur && cur.status === "pending"
              ? { ...cur, status: "expired" }
              : cur
          );
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [open, charge]);

  const checkStatusOnce = useCallback(async () => {
    if (!charge || charge.mode !== "midtrans" || charge.status !== "pending") {
      return;
    }
    setChecking(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(
        `/api/payments/midtrans/status?orderId=${encodeURIComponent(
          charge.orderId
        )}&storeId=${encodeURIComponent(storeId)}`,
        { headers, cache: "no-store" }
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        status?: GatewayChargeStatus;
        externalTransactionId?: string | null;
        issuer?: string | null;
      };
      if (data.status === "paid") {
        handleSettled({
          orderId: charge.orderId,
          referenceNo: data.externalTransactionId || charge.orderId,
          issuer: data.issuer,
        });
      } else if (
        data.status === "expired" ||
        data.status === "cancelled" ||
        data.status === "failed"
      ) {
        setCharge((prev) => (prev ? { ...prev, status: data.status! } : prev));
        playScanBeep("error");
      }
    } catch {
      // ignore transient polling error
    } finally {
      setChecking(false);
    }
  }, [charge, getAuthHeaders, handleSettled, storeId]);

  // Polling every 3s for real Midtrans charges (works on localhost without ngrok)
  useEffect(() => {
    if (!open || !charge || charge.mode !== "midtrans" || charge.status !== "pending") {
      return;
    }
    const interval = setInterval(() => {
      void checkStatusOnce();
    }, 3000);
    return () => clearInterval(interval);
  }, [open, charge, checkStatusOnce]);

  // Supabase Realtime instant webhook listener (production push)
  useEffect(() => {
    if (!open || !charge || charge.mode !== "midtrans" || charge.status !== "pending") {
      return;
    }
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const channel = supabase
      .channel(`qris-charge-${charge.orderId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "payment_gateway_charges",
          filter: `order_id=eq.${charge.orderId}`,
        },
        (payload) => {
          const row = payload.new as {
            status?: GatewayChargeStatus;
            external_transaction_id?: string | null;
            issuer?: string | null;
          };
          if (row.status === "paid") {
            handleSettled({
              orderId: charge.orderId,
              referenceNo: row.external_transaction_id || charge.orderId,
              issuer: row.issuer,
            });
          } else if (
            row.status === "expired" ||
            row.status === "cancelled" ||
            row.status === "failed"
          ) {
            setCharge((prev) => (prev ? { ...prev, status: row.status! } : prev));
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [open, charge, handleSettled]);

  const handleCancelAndClose = async () => {
    if (charge && charge.mode === "midtrans" && charge.status === "pending") {
      try {
        const headers = await getAuthHeaders();
        await fetch("/api/payments/midtrans/cancel", {
          method: "POST",
          headers,
          body: JSON.stringify({ orderId: charge.orderId, storeId }),
        });
      } catch {
        // ignore cancel failure on close
      }
    }
    onClose();
  };

  const handleCopy = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast(`${label} berhasil disalin.`, "info");
    } catch {
      onToast("Gagal menyalin ke clipboard.", "error");
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[85] flex items-center justify-center bg-zinc-950/65 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-md rounded-2xl bg-white border border-zinc-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
          <div className="flex items-center gap-2">
            <span className="h-8 w-8 rounded-lg bg-teal-700 text-white flex items-center justify-center">
              <QrCode className="h-4 w-4" />
            </span>
            <div>
              <div className="flex items-center gap-1.5">
                <h2 className="font-semibold text-sm text-zinc-900">
                  QRIS Dinamis Otomatis
                </h2>
                {charge?.isSandbox && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-900">
                    {charge.mode === "simulator" ? "DEMO" : "SANDBOX"}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-zinc-500">
                Nominal terkunci & terverifikasi otomatis
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleCancelAndClose()}
            className="text-zinc-400 hover:text-zinc-700 p-1"
            aria-label="Tutup QRIS"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto text-center">
          <div className="rounded-xl bg-zinc-50 border border-zinc-200 px-4 py-3">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500 font-medium">
              Total Tagihan QRIS
            </div>
            <div className="text-2xl font-mono font-bold tabular-nums text-zinc-900 mt-0.5">
              {formatRupiah(amount)}
            </div>
          </div>

          {loading ? (
            <div className="py-12 space-y-3">
              <RefreshCw className="h-8 w-8 animate-spin text-teal-700 mx-auto" />
              <p className="text-xs text-zinc-500">
                Menghubungi Midtrans untuk membuat QRIS...
              </p>
            </div>
          ) : errorMsg ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 text-left space-y-3">
              <div className="flex items-start gap-2 text-rose-900 text-xs">
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{errorMsg}</span>
              </div>
              {notConfigured && (
                <div className="rounded-lg bg-white border border-rose-200 p-3 text-[11px] text-zinc-700 space-y-1 font-mono">
                  <div className="font-sans font-semibold text-zinc-900 mb-1">
                    Tambahkan ke .env.local:
                  </div>
                  <div>MIDTRANS_SERVER_KEY=SB-Mid-server-...</div>
                  <div>MIDTRANS_IS_PRODUCTION=false</div>
                </div>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 rounded-xl border border-zinc-200 bg-white py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                >
                  Pakai QRIS Manual
                </button>
                {!notConfigured && (
                  <button
                    type="button"
                    onClick={() => void createCharge()}
                    className="flex-1 rounded-xl bg-zinc-900 py-2 text-xs font-medium text-white hover:bg-zinc-800"
                  >
                    Coba Lagi
                  </button>
                )}
              </div>
            </div>
          ) : charge?.status === "paid" ? (
            <div className="py-10 space-y-3">
              <div className="h-14 w-14 rounded-full bg-emerald-100 text-emerald-700 mx-auto flex items-center justify-center">
                <CheckCircle2 className="h-8 w-8" />
              </div>
              <div className="text-base font-semibold text-emerald-800">
                Pembayaran QRIS Diterima!
              </div>
              <p className="text-xs text-zinc-500">
                Menyelesaikan transaksi & menyiapkan struk...
              </p>
            </div>
          ) : charge?.status === "expired" ||
            charge?.status === "cancelled" ||
            charge?.status === "failed" ? (
            <div className="py-8 space-y-3">
              <AlertCircle className="h-10 w-10 text-amber-600 mx-auto" />
              <div className="text-sm font-semibold text-zinc-900">
                {charge.status === "expired"
                  ? "QRIS Kedaluwarsa"
                  : "Tagihan QRIS Dibatalkan / Gagal"}
              </div>
              <button
                type="button"
                onClick={() => void createCharge()}
                className="rounded-xl bg-teal-700 px-5 py-2.5 text-xs font-semibold text-white hover:bg-teal-800"
              >
                Buat QRIS Baru
              </button>
            </div>
          ) : charge ? (
            <>
              {/* QR Code Container */}
              <div className="mx-auto w-60 h-60 rounded-2xl border-2 border-zinc-200 bg-white p-3 flex items-center justify-center shadow-inner">
                {charge.qrUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={charge.qrUrl}
                    alt="QRIS Dinamis Midtrans"
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center gap-2 text-zinc-700">
                    <QrCode className="h-28 w-28 text-zinc-900 stroke-[1.4]" />
                    <span className="text-[10px] font-mono bg-amber-50 border border-amber-200 text-amber-900 px-2 py-0.5 rounded-full">
                      Mode Demo Simulator
                    </span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-center gap-3 text-xs">
                <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-3 py-1 font-mono font-medium text-zinc-700 tabular-nums">
                  <Clock className="h-3.5 w-3.5 text-teal-700" />
                  {formatCountdown(secondsLeft)}
                </span>
                <span className="text-[11px] font-mono text-zinc-400">
                  {charge.orderId}
                </span>
              </div>

              <p className="text-xs text-zinc-600">
                Arahkan pelanggan untuk scan QRIS di atas via m-banking atau
                e-wallet. Status akan berubah otomatis saat terbayar.
              </p>

              {/* Mode-specific controls */}
              {charge.mode === "simulator" ? (
                <button
                  type="button"
                  onClick={() =>
                    handleSettled({
                      orderId: charge.orderId,
                      referenceNo: charge.orderId,
                      issuer: "Demo E-Wallet",
                      isSimulator: true,
                    })
                  }
                  className="w-full h-11 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 flex items-center justify-center gap-1.5"
                >
                  <Sparkles className="h-4 w-4" />
                  Simulasikan Pelanggan Sudah Bayar (Demo)
                </button>
              ) : (
                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={checking}
                    onClick={() => void checkStatusOnce()}
                    className="w-full h-10 rounded-xl border border-zinc-200 bg-white text-xs font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 flex items-center justify-center gap-1.5"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${checking ? "animate-spin" : ""}`}
                    />
                    {checking ? "Memeriksa Midtrans..." : "Cek Status Sekarang"}
                  </button>

                  {charge.isSandbox && charge.qrUrl && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-left text-[11px] text-amber-950 space-y-2">
                      <div className="font-semibold">
                        Uji Bayar di Midtrans Sandbox Simulator:
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopy(charge.qrUrl!, "URL QR Midtrans")
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-white border border-amber-300 px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                        >
                          <Copy className="h-3 w-3" />
                          Salin URL QR
                        </button>
                        <a
                          href="https://simulator.sandbox.midtrans.com/v2/qris/index"
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg bg-amber-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-800"
                        >
                          Buka Simulator
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Footer */}
        {charge?.status !== "paid" && (
          <div className="px-5 py-3 border-t border-zinc-100 bg-zinc-50 flex justify-end">
            <button
              type="button"
              onClick={() => void handleCancelAndClose()}
              className="text-xs font-medium text-zinc-600 hover:text-zinc-900 px-3 py-1.5"
            >
              Batalkan & Kembali
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
