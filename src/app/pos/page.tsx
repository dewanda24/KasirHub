"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Camera,
  ShoppingCart,
  Plus,
  Minus,
  Trash2,
  PauseCircle,
  Wallet,
  User,
  Receipt,
  Package,
  X,
  RotateCcw,
  RefreshCw,
  Volume2,
  VolumeX,
  LayoutGrid,
  List,
  Tag,
  AlertCircle,
} from "lucide-react";
import { AppShell } from "@/components/layout/AppShell";
import { BarcodeScannerModal } from "@/components/pos/BarcodeScannerModal";
import { DuplicateBarcodePicker } from "@/components/pos/DuplicateBarcodePicker";
import { ShiftModal } from "@/components/pos/ShiftModal";
import { HoldCartDrawer } from "@/components/pos/HoldCartDrawer";
import { CustomerModal } from "@/components/pos/CustomerModal";
import { PaymentModal, type PaymentEntry } from "@/components/pos/PaymentModal";
import { ReceiptModal } from "@/components/pos/ReceiptModal";
import { ItemDiscountModal } from "@/components/pos/ItemDiscountModal";
import { PinOverrideModal } from "@/components/ui/PinOverrideModal";
import { EmptyState } from "@/components/ui/EmptyState";
import { useAppContext } from "@/hooks/useAppContext";
import { useBarcodeWedge } from "@/hooks/useBarcodeWedge";
import { playScanBeep } from "@/lib/audio";
import { formatDateTime, formatQty, formatRupiah, generateId } from "@/lib/format";
import { DISCOUNT_PIN_THRESHOLD_PCT } from "@/lib/supabase/config";
import { dataRepo, localRepo, supabaseRepo } from "@/lib/repository";
import type {
  CartItem,
  CatalogVariantItem,
  Category,
  Customer,
  HeldCart,
  Transaction,
} from "@/lib/types";

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === "object" && "message" in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) return msg;
  }
  return fallback;
}

function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  if (!err || typeof err !== "object") return false;

  const maybe = err as {
    name?: unknown;
    code?: unknown;
    status?: unknown;
    message?: unknown;
  };

  // Explicit Postgres / PostgREST error codes (e.g. P0001, 22P02, 23505, 42501, PGRST*)
  // mean the request reached the server and was rejected — never queue offline.
  if (typeof maybe.code === "string" && maybe.code.trim().length > 0) {
    return false;
  }

  // HTTP 4xx errors are client/auth/business errors; 5xx can be retried offline.
  if (typeof maybe.status === "number") {
    if (maybe.status >= 400 && maybe.status < 500) return false;
    if (maybe.status >= 500) return true;
  }

  const name = typeof maybe.name === "string" ? maybe.name : "";
  const msg =
    typeof maybe.message === "string" ? maybe.message.toLowerCase() : "";

  if (name === "AbortError" || name === "TimeoutError") return true;
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("load failed") ||
    msg.includes("err_network") ||
    msg.includes("fetch failed") ||
    msg.includes("timeout") ||
    msg.includes("econnrefused") ||
    msg.includes("offline")
  );
}

const REQUIRE_SHIFT_STORAGE_KEY = "kasirhub_require_shift_v1";

export default function PosPage() {
  const {
    ready,
    mode,
    session,
    organization,
    activeStore,
    activeShift,
    isOnline,
    refreshShift,
    refreshPendingSync,
    showToast,
  } = useAppContext();

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [catalog, setCatalog] = useState<CatalogVariantItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [heldCarts, setHeldCarts] = useState<HeldCart[]>([]);
  const [recentTxs, setRecentTxs] = useState<Transaction[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const [selectedCat, setSelectedCat] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [lastAddedVariantId, setLastAddedVariantId] = useState<string | null>(null);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [orderDiscount, setOrderDiscount] = useState(0);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);

  // Modals
  const [scannerOpen, setScannerOpen] = useState(false);
  const [dupBarcode, setDupBarcode] = useState<string | null>(null);
  const [dupMatches, setDupMatches] = useState<CatalogVariantItem[]>([]);
  const [shiftOpen, setShiftOpen] = useState(false);
  const [holdOpen, setHoldOpen] = useState(false);
  const [customerOpen, setCustomerOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [receiptTx, setReceiptTx] = useState<Transaction | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [voidTarget, setVoidTarget] = useState<Transaction | null>(null);
  const [discountTarget, setDiscountTarget] = useState<CartItem | null>(null);
  const [pinForDiscountOpen, setPinForDiscountOpen] = useState(false);
  const [verifiedDiscountPin, setVerifiedDiscountPin] = useState<string | null>(null);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [requireOpenShift, setRequireOpenShift] = useState(true);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem(REQUIRE_SHIFT_STORAGE_KEY);
    if (saved === "false") {
      setRequireOpenShift(false);
    }
  }, []);

  const handleToggleRequireShift = useCallback(
    (next: boolean) => {
      setRequireOpenShift(next);
      if (typeof window !== "undefined") {
        window.localStorage.setItem(REQUIRE_SHIFT_STORAGE_KEY, String(next));
      }
      showToast(
        next
          ? "Wajib buka shift sebelum checkout diaktifkan."
          : "Mode transaksi tanpa buka shift diaktifkan.",
        "info"
      );
    },
    [showToast]
  );

  const loadData = useCallback(async () => {
    if (!activeStore) return;
    const [items, cats, custs, held, txs] = await Promise.all([
      dataRepo.getCatalogVariants(activeStore.id, session.role, false),
      dataRepo.getCategories(activeStore.organization_id),
      dataRepo.getCustomers(activeStore.organization_id),
      localRepo.getHeldCarts(),
      dataRepo.getTransactions(activeStore.id, session.role, { limit: 25 }),
    ]);
    setCatalog(items);
    setCategories(cats);
    setCustomers(custs);
    setHeldCarts(held);
    setRecentTxs(txs.slice(0, 15));
  }, [activeStore, session.role]);

  useEffect(() => {
    if (ready && activeStore) {
      void loadData();
    }
  }, [ready, activeStore, loadData]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([loadData(), refreshShift()]);
      showToast("Data stok & nota diperbarui.", "info");
    } finally {
      setRefreshing(false);
    }
  };

  const pulseAdded = useCallback((variantId: string) => {
    setLastAddedVariantId(variantId);
    setTimeout(() => {
      setLastAddedVariantId((cur) => (cur === variantId ? null : cur));
    }, 900);
  }, []);

  const addToCart = useCallback(
    (item: CatalogVariantItem) => {
      setCart((prev) => {
        const existing = prev.find((c) => c.variant_id === item.variant.id);
        if (existing) {
          return prev.map((c) =>
            c.variant_id === item.variant.id ? { ...c, qty: c.qty + 1 } : c
          );
        }
        return [
          ...prev,
          {
            variant_id: item.variant.id,
            product_id: item.product.id,
            product_name: item.product.name,
            variant_label: item.variant.variant_label,
            attributes: item.variant.attributes,
            sku: item.variant.sku,
            unit: item.product.unit,
            unit_price: item.effective_price,
            cost_price: item.variant.cost_price,
            qty: 1,
            discount_amount: 0,
            available_qty: item.inventory.qty,
            is_track_stock: item.variant.is_track_stock,
          },
        ];
      });
      pulseAdded(item.variant.id);
      if (soundEnabled) playScanBeep("success");
    },
    [pulseAdded, soundEnabled]
  );

  const handleBarcodeDetected = useCallback(
    (code: string) => {
      const normalized = code.trim().toLowerCase();
      const matches = catalog.filter(
        (item) =>
          item.variant.barcode?.toLowerCase() === normalized ||
          item.variant.sku.toLowerCase() === normalized
      );
      if (matches.length === 0) {
        if (soundEnabled) playScanBeep("error");
        showToast(`Barcode/SKU "${code}" tidak ditemukan.`, "error");
        return;
      }
      if (matches.length === 1) {
        addToCart(matches[0]);
        showToast(`Ditambahkan: ${matches[0].product.name}`, "info");
        return;
      }
      if (soundEnabled) playScanBeep("warn");
      setDupBarcode(code);
      setDupMatches(matches);
    },
    [catalog, addToCart, showToast, soundEnabled]
  );

  // Global USB/Bluetooth keyboard-wedge scanner listener
  useBarcodeWedge(
    handleBarcodeDetected,
    ready &&
      !scannerOpen &&
      !paymentOpen &&
      !shiftOpen &&
      !pinForDiscountOpen &&
      !voidTarget &&
      !discountTarget
  );

  const subtotal = cart.reduce((s, it) => s + it.unit_price * it.qty, 0);
  const itemDiscountTotal = cart.reduce((s, it) => s + it.discount_amount, 0);
  const totalDiscount = itemDiscountTotal + orderDiscount;
  const total = Math.max(0, subtotal - totalDiscount);
  const discountPct = subtotal > 0 ? (totalDiscount / subtotal) * 100 : 0;
  const pinThreshold =
    organization?.discount_pin_threshold_pct ?? DISCOUNT_PIN_THRESHOLD_PCT;
  const needsDiscountPin =
    session.role !== "owner" && discountPct > pinThreshold && !verifiedDiscountPin;

  const handleProceedPayment = useCallback(() => {
    if (cart.length === 0) return;
    if (requireOpenShift && !activeShift) {
      showToast(
        "Buka shift laci kas terlebih dahulu sebelum menerima pembayaran.",
        "info"
      );
      setShiftOpen(true);
      return;
    }
    if (needsDiscountPin) {
      setPinForDiscountOpen(true);
      return;
    }
    setPaymentOpen(true);
  }, [cart.length, requireOpenShift, activeShift, showToast, needsDiscountPin]);

  // Keyboard shortcuts: F2 focus search, F8 pay, Esc close modals
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "F2") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if (e.key === "F8") {
        if (cart.length > 0 && !paymentOpen && !receiptTx) {
          e.preventDefault();
          handleProceedPayment();
        }
      } else if (e.key === "Escape") {
        setScannerOpen(false);
        setDupBarcode(null);
        setDupMatches([]);
        setDiscountTarget(null);
        setPaymentOpen(false);
        setHistoryOpen(false);
        setHoldOpen(false);
        setCustomerOpen(false);
        setShiftOpen(false);
        setPinForDiscountOpen(false);
        setVoidTarget(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cart.length, paymentOpen, receiptTx, handleProceedPayment]);

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((item) => {
      if (selectedCat !== "all" && item.category?.id !== selectedCat) {
        return false;
      }
      if (!q) return true;
      const attrStr = Object.values(item.variant.attributes).join(" ").toLowerCase();
      return (
        item.product.name.toLowerCase().includes(q) ||
        (item.product.brand ?? "").toLowerCase().includes(q) ||
        item.variant.variant_label.toLowerCase().includes(q) ||
        item.variant.sku.toLowerCase().includes(q) ||
        (item.variant.barcode ?? "").toLowerCase().includes(q) ||
        attrStr.includes(q)
      );
    });
  }, [catalog, selectedCat, search]);

  const updateCartQty = (variantId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) =>
          c.variant_id === variantId
            ? { ...c, qty: Number((c.qty + delta).toFixed(3)) }
            : c
        )
        .filter((c) => c.qty > 0)
    );
  };

  const applyItemDiscount = (variantId: string, value: number) => {
    setVerifiedDiscountPin(null);
    setCart((prev) =>
      prev.map((c) =>
        c.variant_id === variantId
          ? {
              ...c,
              discount_amount: Math.max(
                0,
                Math.min(c.unit_price * c.qty, value || 0)
              ),
            }
          : c
      )
    );
  };

  const handleHoldCart = async () => {
    if (cart.length === 0) return;
    const held: HeldCart = {
      id: generateId(),
      label: selectedCustomer
        ? selectedCustomer.name
        : `Pesanan #${heldCarts.length + 1}`,
      customer: selectedCustomer,
      items: cart,
      order_discount_amount: orderDiscount,
      created_at: new Date().toISOString(),
    };
    await localRepo.saveHeldCart(held);
    setCart([]);
    setOrderDiscount(0);
    setSelectedCustomer(null);
    setVerifiedDiscountPin(null);
    await loadData();
    showToast("Keranjang berhasil ditahan (Hold Cart).", "info");
  };

  const handleRestoreHold = async (hc: HeldCart) => {
    setCart(hc.items);
    setOrderDiscount(hc.order_discount_amount);
    setSelectedCustomer(hc.customer ?? null);
    await localRepo.deleteHeldCart(hc.id);
    await loadData();
    showToast(`Keranjang "${hc.label}" dipulihkan.`, "success");
  };

  const handleDeleteHold = async (id: string) => {
    await localRepo.deleteHeldCart(id);
    await loadData();
  };

  const handleConfirmSale = async (payments: PaymentEntry[]) => {
    if (!activeStore) return;
    setCheckoutBusy(true);
    try {
      const clientTxId = generateId();
      const nowIso = new Date().toISOString();
      const payload = {
        client_tx_id: clientTxId,
        store_id: activeStore.id,
        shift_id: activeShift?.id ?? null,
        customer_id: selectedCustomer?.id ?? null,
        customer_name: selectedCustomer?.name ?? null,
        customer_wa: selectedCustomer?.wa_number ?? null,
        order_discount_amount: orderDiscount,
        tax_amount: 0,
        rounding_amount: 0,
        cashier_name: session.name,
        occurred_at: nowIso,
        pin_override: verifiedDiscountPin,
        items: cart.map((c) => ({
          variant_id: c.variant_id,
          qty: c.qty,
          unit_price: c.unit_price,
          discount_amount: c.discount_amount,
        })),
        payments: payments.map((p) => ({
          method: p.method,
          amount: p.amount,
          status: p.status,
          reference_no: p.reference_no || null,
        })),
      };

      let savedTx: Transaction;
      let queuedOffline = false;

      if (mode === "supabase" && isOnline) {
        try {
          // Use the exact id & receipt_no returned by Postgres RPC!
          const rpcRes = await supabaseRepo.processSaleRpc(payload);
          // Link any paid Midtrans QRIS gateway charges to this transaction
          for (const p of payments) {
            if (p.gateway_order_id) {
              void supabaseRepo
                .linkGatewayChargeToTransaction(p.gateway_order_id, rpcRes.id)
                .catch(() => {});
            }
          }
          const totalPaid = payments.reduce((s, p) => s + p.amount, 0);
          savedTx = {
            id: rpcRes.id,
            organization_id: activeStore.organization_id,
            store_id: activeStore.id,
            shift_id: activeShift?.id ?? null,
            customer_id: selectedCustomer?.id ?? null,
            customer_name_snapshot: selectedCustomer?.name ?? null,
            customer_wa_snapshot: selectedCustomer?.wa_number ?? null,
            receipt_no: rpcRes.receipt_no,
            client_tx_id: clientTxId,
            status: "completed",
            subtotal,
            item_discount_total: itemDiscountTotal,
            order_discount_amount: orderDiscount,
            tax_amount: 0,
            rounding_amount: 0,
            total,
            total_paid: totalPaid,
            change_amount: Math.max(0, totalPaid - total),
            cashier_name: session.name,
            needs_reconciliation: rpcRes.needs_reconciliation,
            occurred_at: nowIso,
            synced_at: nowIso,
            sync_state: "synced",
            items: cart.map((c) => ({
              id: generateId(),
              transaction_id: rpcRes.id,
              product_id: c.product_id,
              variant_id: c.variant_id,
              product_name_snapshot: c.product_name,
              variant_label_snapshot: c.variant_label,
              attributes_snapshot: c.attributes,
              qty: c.qty,
              unit_price_snapshot: c.unit_price,
              discount_amount: c.discount_amount,
              line_total: Math.max(0, c.unit_price * c.qty - c.discount_amount),
            })),
            payments: payments.map((p) => ({
              id: generateId(),
              transaction_id: rpcRes.id,
              method: p.method,
              amount: p.amount,
              status: p.status,
              reference_no: p.reference_no || null,
            })),
          };
        } catch (rpcErr) {
          if (!isLikelyNetworkError(rpcErr)) {
            throw rpcErr;
          }
          // Network/server-outage failure: fallback cleanly into offline queue
          queuedOffline = true;
          savedTx = await localRepo.processSale(payload, {
            queueIfOffline: true,
            syncState: "pending",
          });
        }
      } else {
        queuedOffline = mode === "supabase" ? true : !isOnline;
        savedTx = await localRepo.processSale(payload, {
          queueIfOffline: !isOnline,
          syncState: !isOnline ? "pending" : "synced",
        });
      }

      setCart([]);
      setOrderDiscount(0);
      setSelectedCustomer(null);
      setVerifiedDiscountPin(null);
      setPaymentOpen(false);
      setMobileCartOpen(false);
      setReceiptTx(savedTx);
      await Promise.all([loadData(), refreshPendingSync()]);

      if (savedTx.needs_reconciliation) {
        showToast(
          "Transaksi tersimpan dengan catatan stok minus (ditandai rekonsiliasi).",
          "info"
        );
      } else if (queuedOffline) {
        showToast(
          "Tersimpan di antrian offline — akan disinkronkan saat online.",
          "info"
        );
      } else {
        showToast(`Transaksi ${savedTx.receipt_no} berhasil!`, "success");
      }
    } catch (err) {
      showToast(
        extractErrorMessage(err, "Gagal memproses transaksi."),
        "error"
      );
    } finally {
      setCheckoutBusy(false);
    }
  };

  const handleVoidWithPin = async (pin: string) => {
    if (!voidTarget || !activeStore) return;
    if (mode === "supabase" && !isOnline) {
      showToast("Void transaksi membutuhkan koneksi online.", "error");
      return;
    }
    try {
      await dataRepo.voidTransactionWithPin({
        txId: voidTarget.id,
        orgId: activeStore.organization_id,
        pin,
        reason: "Void dari layar Kasir",
        actorName: session.name,
      });
      setVoidTarget(null);
      await loadData();
      showToast("Transaksi berhasil di-void & stok dikembalikan.", "success");
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Gagal membatalkan transaksi.",
        "error"
      );
    }
  };

  const CartPanel = (
    <div className="flex flex-col h-full bg-white border-l border-zinc-200">
      {/* Cart Header */}
      <div className="px-4 py-3 border-b border-zinc-200 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <ShoppingCart className="h-4 w-4 text-zinc-700 shrink-0" />
          <span className="font-semibold text-sm text-zinc-900">
            Keranjang ({formatQty(cart.reduce((s, c) => s + c.qty, 0))})
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCustomerOpen(true)}
            className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium transition-colors ${
              selectedCustomer
                ? "border-teal-300 bg-teal-50 text-teal-800"
                : "border-zinc-200 text-zinc-600 hover:bg-zinc-50"
            }`}
          >
            <User className="h-3.5 w-3.5" />
            <span className="max-w-[90px] truncate">
              {selectedCustomer ? selectedCustomer.name : "Pelanggan"}
            </span>
          </button>
          <button
            type="button"
            onClick={handleHoldCart}
            disabled={cart.length === 0}
            title="Tahan keranjang"
            className="rounded-lg border border-zinc-200 p-1.5 text-zinc-600 hover:bg-zinc-50 disabled:opacity-40"
          >
            <PauseCircle className="h-4 w-4" />
          </button>
          {mobileCartOpen && (
            <button
              type="button"
              onClick={() => setMobileCartOpen(false)}
              className="lg:hidden rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Shift Reminder Banner */}
      {ready && !activeShift && (
        <button
          type="button"
          onClick={() => setShiftOpen(true)}
          className="mx-3 mt-3 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-2 text-left text-[11px] font-medium text-amber-900 hover:bg-amber-100/70 transition-colors shrink-0"
        >
          <AlertCircle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
          <span className="flex-1">
            {requireOpenShift ? (
              <>
                Shift belum dibuka —{" "}
                <strong>wajib buka shift sebelum transaksi</strong>
              </>
            ) : (
              <>
                Shift belum dibuka — <strong>klik untuk catat modal awal</strong>
              </>
            )}
          </span>
        </button>
      )}

      {/* Cart Items */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {cart.length === 0 ? (
          <div className="h-full min-h-[200px] flex items-center justify-center">
            <EmptyState
              icon={ShoppingCart}
              title="Keranjang masih kosong"
              description="Ketuk produk atau tekan F2 / scan barcode untuk mulai transaksi."
              compact
              action={{
                label: "Scan Barcode",
                onClick: () => setScannerOpen(true),
                variant: "secondary",
              }}
            />
          </div>
        ) : (
          cart.map((it) => {
            const isHighlighted = lastAddedVariantId === it.variant_id;
            return (
              <div
                key={it.variant_id}
                className={`rounded-xl border p-3 space-y-2.5 transition-all duration-300 ${
                  isHighlighted
                    ? "border-teal-500 bg-teal-50/60 shadow-sm"
                    : "border-zinc-200 bg-zinc-50/40"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-zinc-900 leading-tight truncate">
                      {it.product_name}
                    </div>
                    <div className="text-[11px] text-zinc-500 mt-0.5 truncate">
                      {it.variant_label}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setCart((prev) =>
                        prev.filter((c) => c.variant_id !== it.variant_id)
                      )
                    }
                    className="text-zinc-400 hover:text-rose-600 p-0.5"
                    aria-label="Hapus item"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 rounded-lg border border-zinc-200 bg-white p-0.5">
                    <button
                      type="button"
                      onClick={() => updateCartQty(it.variant_id, -1)}
                      className="h-8 w-8 rounded-md flex items-center justify-center hover:bg-zinc-100"
                      aria-label="Kurangi jumlah"
                    >
                      <Minus className="h-3.5 w-3.5" />
                    </button>
                    <span className="w-8 text-center text-xs font-mono font-semibold tabular-nums">
                      {formatQty(it.qty)}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateCartQty(it.variant_id, 1)}
                      className="h-8 w-8 rounded-md flex items-center justify-center hover:bg-zinc-100"
                      aria-label="Tambah jumlah"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="text-right space-y-1">
                    <div className="text-sm font-mono font-semibold tabular-nums text-zinc-900">
                      {formatRupiah(it.unit_price * it.qty - it.discount_amount)}
                    </div>
                    <button
                      type="button"
                      onClick={() => setDiscountTarget(it)}
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                        it.discount_amount > 0
                          ? "bg-rose-50 text-rose-700 border border-rose-200"
                          : "bg-white text-zinc-500 border border-zinc-200 hover:border-zinc-400"
                      }`}
                    >
                      <Tag className="h-2.5 w-2.5" />
                      {it.discount_amount > 0
                        ? `-${formatRupiah(it.discount_amount)}`
                        : "Diskon"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Cart Footer / Checkout */}
      <div className="border-t border-zinc-200 bg-white p-4 space-y-3 shrink-0">
        <div className="flex items-center justify-between text-xs gap-2">
          <span className="text-zinc-500">Diskon Nota (Rp)</span>
          <input
            type="number"
            min={0}
            value={orderDiscount || ""}
            onChange={(e) => {
              setVerifiedDiscountPin(null);
              setOrderDiscount(Math.max(0, Number(e.target.value) || 0));
            }}
            placeholder="0"
            className="w-28 rounded-lg border border-zinc-200 px-2.5 py-1.5 text-right font-mono text-xs tabular-nums outline-none focus:border-zinc-900"
          />
        </div>

        <div className="space-y-1 text-xs">
          <div className="flex justify-between text-zinc-500">
            <span>Subtotal</span>
            <span className="font-mono tabular-nums">{formatRupiah(subtotal)}</span>
          </div>
          {totalDiscount > 0 && (
            <div className="flex justify-between text-rose-600">
              <span>Total Diskon ({discountPct.toFixed(1)}%)</span>
              <span className="font-mono tabular-nums">
                -{formatRupiah(totalDiscount)}
              </span>
            </div>
          )}
          <div className="flex justify-between items-baseline pt-1.5 border-t border-zinc-100">
            <span className="text-sm font-semibold text-zinc-900">TOTAL</span>
            <span className="text-xl font-mono font-bold tabular-nums text-zinc-900">
              {formatRupiah(total)}
            </span>
          </div>
        </div>

        {needsDiscountPin && (
          <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
            Diskon melebihi {pinThreshold}% — perlu verifikasi PIN Owner.
          </p>
        )}

        <button
          type="button"
          disabled={cart.length === 0}
          onClick={handleProceedPayment}
          className="w-full h-12 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-40 transition-colors"
        >
          Bayar Sekarang
        </button>
      </div>
    </div>
  );

  return (
    <AppShell fullHeight>
      <div className="flex-1 min-h-0 flex relative">
        {/* Left: Product Grid & Controls */}
        <section className="flex-1 min-w-0 flex flex-col min-h-0">
          {/* Toolbar */}
          <div className="p-3 sm:p-4 border-b border-zinc-200 bg-white space-y-3 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && search.trim()) {
                      handleBarcodeDetected(search.trim());
                      setSearch("");
                    }
                  }}
                  placeholder="Cari produk, SKU, barcode (F2)..."
                  className="w-full h-11 rounded-xl border border-zinc-200 bg-zinc-50 pl-10 pr-3 text-sm outline-none focus:bg-white focus:border-zinc-900 transition-colors"
                />
              </div>

              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="h-11 px-3.5 rounded-xl bg-zinc-900 text-white text-xs sm:text-sm font-medium flex items-center gap-1.5 hover:bg-zinc-800 shrink-0"
              >
                <Camera className="h-4 w-4" />
                <span className="hidden sm:inline">Scan</span>
              </button>

              <button
                type="button"
                onClick={() => setHoldOpen(true)}
                className="h-11 px-3 rounded-xl border border-zinc-200 bg-white text-xs font-medium text-zinc-700 flex items-center gap-1.5 hover:bg-zinc-50 shrink-0"
              >
                <PauseCircle className="h-4 w-4" />
                <span className="hidden sm:inline">Hold</span>
                {heldCarts.length > 0 && (
                  <span className="rounded-full bg-teal-700 text-white text-[10px] px-1.5 py-0.5 tabular-nums">
                    {heldCarts.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setShiftOpen(true)}
                className={`h-11 px-3 rounded-xl border text-xs font-medium flex items-center gap-1.5 shrink-0 ${
                  activeShift
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
                }`}
              >
                <Wallet className="h-4 w-4" />
                <span className="hidden md:inline">
                  {activeShift ? "Shift Aktif" : "Buka Shift"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                className="h-11 px-3 rounded-xl border border-zinc-200 bg-white text-xs font-medium text-zinc-700 flex items-center gap-1.5 hover:bg-zinc-50 shrink-0"
                title="Riwayat transaksi & void"
              >
                <Receipt className="h-4 w-4" />
                <span className="hidden md:inline">Nota</span>
              </button>
            </div>

            {/* Categories + View & Sound Controls */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setSelectedCat("all")}
                  className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                    selectedCat === "all"
                      ? "bg-zinc-900 text-white"
                      : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200/70"
                  }`}
                >
                  Semua ({catalog.length})
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCat(cat.id)}
                    className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors ${
                      selectedCat === cat.id
                        ? "bg-zinc-900 text-white"
                        : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200/70"
                    }`}
                  >
                    {cat.name}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setSoundEnabled((s) => !s)}
                  title={soundEnabled ? "Matikan beep scan" : "Nyalakan beep scan"}
                  className="h-8 w-8 rounded-lg border border-zinc-200 flex items-center justify-center text-zinc-600 hover:bg-zinc-50"
                >
                  {soundEnabled ? (
                    <Volume2 className="h-3.5 w-3.5" />
                  ) : (
                    <VolumeX className="h-3.5 w-3.5 text-zinc-400" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleManualRefresh}
                  title="Refresh stok terbaru"
                  className="h-8 w-8 rounded-lg border border-zinc-200 flex items-center justify-center text-zinc-600 hover:bg-zinc-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                  />
                </button>
                <div className="hidden sm:flex rounded-lg border border-zinc-200 bg-zinc-50 p-0.5">
                  <button
                    type="button"
                    onClick={() => setViewMode("grid")}
                    title="Tampilan Grid"
                    className={`h-7 w-7 rounded-md flex items-center justify-center ${
                      viewMode === "grid" ? "bg-white shadow-sm text-zinc-900" : "text-zinc-400"
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("list")}
                    title="Tampilan List Cepat"
                    className={`h-7 w-7 rounded-md flex items-center justify-center ${
                      viewMode === "list" ? "bg-white shadow-sm text-zinc-900" : "text-zinc-400"
                    }`}
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Product Grid / Fast List */}
          <div className="flex-1 overflow-y-auto p-3 sm:p-4">
            {!ready ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-40 rounded-2xl bg-zinc-200/60 animate-pulse"
                  />
                ))}
              </div>
            ) : filteredCatalog.length === 0 ? (
              <EmptyState
                icon={Search}
                title="Produk tidak ditemukan"
                description="Coba kata kunci lain atau ubah filter kategori."
                action={{
                  label: "Reset Filter",
                  onClick: () => {
                    setSearch("");
                    setSelectedCat("all");
                  },
                  variant: "secondary",
                }}
              />
            ) : viewMode === "list" ? (
              <div className="rounded-2xl border border-zinc-200 bg-white divide-y divide-zinc-100 pb-20 lg:pb-0 overflow-hidden">
                {filteredCatalog.map((item) => {
                  const inCart = cart.find(
                    (c) => c.variant_id === item.variant.id
                  );
                  return (
                    <button
                      key={item.variant.id}
                      type="button"
                      onClick={() => addToCart(item)}
                      className={`w-full flex items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${
                        inCart ? "bg-teal-50/50" : "hover:bg-zinc-50"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-sm text-zinc-900 truncate flex items-center gap-2">
                          <span>{item.product.name}</span>
                          {inCart && (
                            <span className="rounded-full bg-zinc-900 text-white text-[10px] px-1.5 py-0.5 font-mono">
                              ×{formatQty(inCart.qty)}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-zinc-500 mt-0.5 truncate">
                          {item.variant.variant_label} ·{" "}
                          <span className="font-mono">{item.variant.sku}</span>
                        </div>
                      </div>
                      <div className="text-right shrink-0 flex items-center gap-3">
                        <span
                          className={`hidden sm:inline text-[10px] font-medium px-2 py-0.5 rounded-full tabular-nums ${
                            item.stock_status === "Habis"
                              ? "bg-rose-50 text-rose-700"
                              : item.stock_status === "Menipis"
                              ? "bg-amber-50 text-amber-800"
                              : "bg-zinc-100 text-zinc-600"
                          }`}
                        >
                          {item.variant.is_track_stock
                            ? `Stok ${formatQty(item.inventory.qty)}`
                            : "Tersedia"}
                        </span>
                        <span className="font-mono font-semibold text-sm tabular-nums text-zinc-900 w-24 text-right">
                          {formatRupiah(item.effective_price)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 pb-20 lg:pb-4">
                {filteredCatalog.map((item) => {
                  const inCart = cart.find(
                    (c) => c.variant_id === item.variant.id
                  );
                  const exciseYear = item.variant.attributes.tahun_cukai;
                  return (
                    <button
                      key={item.variant.id}
                      type="button"
                      onClick={() => addToCart(item)}
                      className={`group text-left rounded-2xl border bg-white p-3.5 flex flex-col justify-between gap-3 transition-all active:scale-[0.98] ${
                        inCart
                          ? "border-zinc-900 ring-1 ring-zinc-900"
                          : "border-zinc-200 hover:border-zinc-400"
                      }`}
                    >
                      <div className="space-y-2">
                        <div className="relative aspect-[16/10] w-full rounded-xl bg-zinc-100 overflow-hidden flex items-center justify-center">
                          {item.product.image_url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={item.product.image_url}
                              alt={item.product.name}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <Package className="h-7 w-7 text-zinc-300 stroke-[1.5]" />
                          )}
                          {inCart && (
                            <span className="absolute top-2 right-2 h-6 min-w-[24px] px-1.5 rounded-full bg-zinc-900 text-white text-xs font-mono font-semibold flex items-center justify-center tabular-nums">
                              {formatQty(inCart.qty)}
                            </span>
                          )}
                          {exciseYear && (
                            <span className="absolute bottom-2 left-2 rounded bg-white/90 backdrop-blur px-1.5 py-0.5 text-[10px] font-medium text-zinc-800 border border-zinc-200/80">
                              Cukai {String(exciseYear)}
                            </span>
                          )}
                        </div>

                        <div>
                          <div className="font-medium text-sm text-zinc-900 leading-snug line-clamp-2">
                            {item.product.name}
                          </div>
                          <div className="text-[11px] text-zinc-500 mt-0.5 line-clamp-1">
                            {item.variant.variant_label}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-end justify-between gap-2 pt-1">
                        <div className="font-mono font-semibold text-sm tabular-nums text-zinc-900">
                          {formatRupiah(item.effective_price)}
                        </div>
                        <span
                          className={`text-[10px] font-medium px-2 py-0.5 rounded-full tabular-nums ${
                            item.stock_status === "Habis"
                              ? "bg-rose-50 text-rose-700"
                              : item.stock_status === "Menipis"
                              ? "bg-amber-50 text-amber-800"
                              : "bg-zinc-100 text-zinc-600"
                          }`}
                        >
                          {item.variant.is_track_stock
                            ? `Stok ${formatQty(item.inventory.qty)}`
                            : "Tersedia"}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Right: Desktop Cart Sidebar */}
        <aside className="hidden lg:flex w-[360px] xl:w-[390px] shrink-0 min-h-0 flex-col">
          {CartPanel}
        </aside>

        {/* Mobile Floating Cart Bar */}
        {cart.length > 0 && !mobileCartOpen && (
          <div className="lg:hidden fixed bottom-16 left-3 right-3 z-30">
            <button
              type="button"
              onClick={() => setMobileCartOpen(true)}
              className="w-full h-12 rounded-2xl bg-zinc-900 text-white px-4 flex items-center justify-between shadow-lg"
            >
              <span className="text-xs font-medium flex items-center gap-2">
                <ShoppingCart className="h-4 w-4" />
                {formatQty(cart.reduce((s, c) => s + c.qty, 0))} item
              </span>
              <span className="font-mono text-sm font-semibold tabular-nums">
                {formatRupiah(total)} →
              </span>
            </button>
          </div>
        )}

        {/* Mobile Cart Drawer */}
        {mobileCartOpen && (
          <div className="lg:hidden fixed inset-0 z-[70] bg-zinc-950/50 flex flex-col justify-end">
            <div className="h-[85vh] rounded-t-2xl overflow-hidden bg-white">
              {CartPanel}
            </div>
          </div>
        )}
      </div>

      {/* Recent Transactions / Void Modal */}
      {historyOpen && (
        <div className="fixed inset-0 z-[74] flex items-center justify-center bg-zinc-950/50 backdrop-blur-[2px] p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-zinc-200 shadow-xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
              <div className="font-semibold text-sm text-zinc-900">
                Riwayat Nota Terbaru
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="text-zinc-400 hover:text-zinc-700 p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5 overflow-y-auto">
              {recentTxs.length === 0 ? (
                <EmptyState
                  icon={Receipt}
                  title="Belum ada transaksi"
                  description="Nota transaksi yang selesai akan muncul di sini."
                  compact
                />
              ) : (
                recentTxs.map((tx) => (
                  <div
                    key={tx.id}
                    className="rounded-xl border border-zinc-200 p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-semibold text-zinc-900">
                          {tx.receipt_no}
                        </span>
                        {tx.status === "voided" && (
                          <span className="rounded bg-rose-50 text-rose-700 px-1.5 py-0.5 text-[10px] font-medium">
                            VOID
                          </span>
                        )}
                        {tx.sync_state === "pending" && (
                          <span className="rounded bg-amber-50 text-amber-800 px-1.5 py-0.5 text-[10px] font-medium">
                            Pending Sync
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-zinc-500 mt-0.5">
                        {formatDateTime(tx.occurred_at, activeStore?.timezone)} ·{" "}
                        {tx.cashier_name}
                      </div>
                      <div className="font-mono text-sm font-semibold tabular-nums mt-1">
                        {formatRupiah(tx.total)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setHistoryOpen(false);
                          setReceiptTx(tx);
                        }}
                        className="rounded-lg border border-zinc-200 px-2.5 py-1.5 text-xs font-medium hover:bg-zinc-50"
                      >
                        Struk
                      </button>
                      {tx.status === "completed" && (
                        <button
                          type="button"
                          onClick={() => {
                            if (mode === "supabase" && !isOnline) {
                              showToast(
                                "Void transaksi membutuhkan koneksi online.",
                                "error"
                              );
                              return;
                            }
                            setVoidTarget(tx);
                          }}
                          className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100 flex items-center gap-1"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Void
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleBarcodeDetected}
      />

      <DuplicateBarcodePicker
        barcode={dupBarcode}
        matches={dupMatches}
        onSelect={addToCart}
        onClose={() => {
          setDupBarcode(null);
          setDupMatches([]);
        }}
      />

      <ItemDiscountModal
        item={discountTarget}
        onClose={() => setDiscountTarget(null)}
        onApply={applyItemDiscount}
      />

      {activeStore && (
        <ShiftModal
          open={shiftOpen}
          orgId={activeStore.organization_id}
          storeId={activeStore.id}
          cashierName={session.name}
          timezone={activeStore.timezone}
          activeShift={activeShift}
          requireOpenShift={requireOpenShift}
          canToggleRequireShift={session.role === "owner"}
          onToggleRequireShift={handleToggleRequireShift}
          onClose={() => setShiftOpen(false)}
          onChanged={refreshShift}
          onToast={showToast}
        />
      )}

      <HoldCartDrawer
        open={holdOpen}
        heldCarts={heldCarts}
        timezone={activeStore?.timezone ?? "Asia/Jakarta"}
        onClose={() => setHoldOpen(false)}
        onRestore={(hc) => void handleRestoreHold(hc)}
        onDelete={(id) => void handleDeleteHold(id)}
      />

      {activeStore && (
        <CustomerModal
          open={customerOpen}
          orgId={activeStore.organization_id}
          customers={customers}
          selected={selectedCustomer}
          onClose={() => setCustomerOpen(false)}
          onSelect={setSelectedCustomer}
          onCreated={(c) => setCustomers((prev) => [...prev, c])}
        />
      )}

      <PaymentModal
        open={paymentOpen}
        total={total}
        busy={checkoutBusy}
        storeId={activeStore?.id ?? ""}
        storeName={activeStore?.name ?? "KasirHub"}
        isOnline={isOnline}
        customerName={selectedCustomer?.name ?? null}
        customerPhone={selectedCustomer?.wa_number ?? null}
        onClose={() => setPaymentOpen(false)}
        onConfirm={handleConfirmSale}
        onToast={showToast}
      />

      <ReceiptModal
        transaction={receiptTx}
        store={activeStore}
        onClose={() => setReceiptTx(null)}
        onToast={showToast}
      />

      {activeStore && (
        <PinOverrideModal
          open={pinForDiscountOpen}
          orgId={activeStore.organization_id}
          title="PIN Override Diskon Besar"
          description={`Total diskon ${discountPct.toFixed(1)}% melebihi batas kasir (${pinThreshold}%). Masukkan PIN Owner untuk melanjutkan.`}
          onClose={() => setPinForDiscountOpen(false)}
          onVerified={(pin) => {
            setVerifiedDiscountPin(pin);
            setPinForDiscountOpen(false);
            setPaymentOpen(true);
          }}
        />
      )}

      {activeStore && (
        <PinOverrideModal
          open={Boolean(voidTarget)}
          orgId={activeStore.organization_id}
          title={`Void Nota ${voidTarget?.receipt_no ?? ""}`}
          description="Membatalkan transaksi akan mengembalikan stok barang (void_restock) dan tercatat di audit log."
          onClose={() => setVoidTarget(null)}
          onVerified={handleVoidWithPin}
        />
      )}
    </AppShell>
  );
}
