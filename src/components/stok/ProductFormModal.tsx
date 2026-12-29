"use client";

import React, { useEffect, useState } from "react";
import { Plus, Trash2, Upload, X, Package, Camera } from "lucide-react";
import { BarcodeScannerModal } from "@/components/pos/BarcodeScannerModal";
import { playScanBeep } from "@/lib/audio";
import { compressImageToWebP, formatBytes } from "@/lib/image";
import { dataRepo } from "@/lib/repository";
import type {
  AttributeDefinition,
  Category,
  Product,
  ProductVariant,
} from "@/lib/types";

interface VariantDraft {
  id?: string;
  sku: string;
  barcode: string;
  variant_label: string;
  attributes: Record<string, string>;
  cost_price: string;
  sell_price: string;
  initial_qty: string;
  min_stock: string;
  is_active: boolean;
  is_track_stock: boolean;
}

interface ProductFormModalProps {
  open: boolean;
  orgId: string;
  storeId: string;
  categories: Category[];
  attributes: AttributeDefinition[];
  editingProduct?: Product | null;
  editingVariants?: ProductVariant[];
  editingMinStockMap?: Record<string, number>;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onToast: (msg: string, kind?: "success" | "error" | "info") => void;
}

const emptyVariant = (idx: number): VariantDraft => ({
  sku: `SKU-${Date.now().toString().slice(-4)}-${idx + 1}`,
  barcode: "",
  variant_label: "",
  attributes: {},
  cost_price: "0",
  sell_price: "0",
  initial_qty: "10",
  min_stock: "5",
  is_active: true,
  is_track_stock: true,
});

export function ProductFormModal({
  open,
  orgId,
  storeId,
  categories,
  attributes,
  editingProduct,
  editingVariants,
  editingMinStockMap,
  onClose,
  onSaved,
  onToast,
}: ProductFormModalProps) {
  const [name, setName] = useState("");
  const [brand, setBrand] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [unit, setUnit] = useState("botol");
  const [description, setDescription] = useState("");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageMeta, setImageMeta] = useState<string>("");
  const [isActive, setIsActive] = useState(true);
  const [variants, setVariants] = useState<VariantDraft[]>([emptyVariant(0)]);
  const [saving, setSaving] = useState(false);
  const [scanVariantIdx, setScanVariantIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editingProduct) {
      setName(editingProduct.name);
      setBrand(editingProduct.brand ?? "");
      setCategoryId(editingProduct.category_id ?? "");
      setUnit(editingProduct.unit);
      setDescription(editingProduct.description ?? "");
      setImageUrl(editingProduct.image_url ?? null);
      setImageMeta("");
      setIsActive(editingProduct.is_active);
      if (editingVariants && editingVariants.length > 0) {
        setVariants(
          editingVariants.map((v) => ({
            id: v.id,
            sku: v.sku,
            barcode: v.barcode ?? "",
            variant_label: v.variant_label,
            attributes: Object.fromEntries(
              Object.entries(v.attributes).map(([k, val]) => [k, String(val)])
            ),
            cost_price: String(v.cost_price ?? 0),
            sell_price: String(v.sell_price),
            initial_qty: "0",
            min_stock: String(editingMinStockMap?.[v.id] ?? 5),
            is_active: v.is_active,
            is_track_stock: v.is_track_stock,
          }))
        );
      }
    } else {
      setName("");
      setBrand("");
      setCategoryId(categories[0]?.id ?? "");
      setUnit("botol");
      setDescription("");
      setImageUrl(null);
      setImageMeta("");
      setIsActive(true);
      setVariants([emptyVariant(0)]);
    }
  }, [open, editingProduct, editingVariants, editingMinStockMap, categories]);

  if (!open) return null;

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageToWebP(file, {
        maxDimension: 900,
        quality: 0.78,
      });
      setImageUrl(compressed.dataUrl);
      setImageMeta(
        `WebP ${compressed.width}×${compressed.height} · ${formatBytes(compressed.originalSize)} → ${formatBytes(compressed.compressedSize)}`
      );
      onToast("Foto berhasil dikompresi ke WebP.", "info");
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : "Gagal memproses gambar.",
        "error"
      );
    }
  };

  const updateVariant = (idx: number, patch: Partial<VariantDraft>) => {
    setVariants((prev) =>
      prev.map((v, i) => (i === idx ? { ...v, ...patch } : v))
    );
  };

  const updateAttr = (idx: number, key: string, value: string) => {
    setVariants((prev) =>
      prev.map((v, i) => {
        if (i !== idx) return v;
        const nextAttrs = { ...v.attributes };
        if (value) nextAttrs[key] = value;
        else delete nextAttrs[key];
        // Auto-compose variant label if user didn't customize
        const autoLabel = Object.entries(nextAttrs)
          .map(([k, val]) => (k === "tahun_cukai" ? `Cukai ${val}` : val))
          .join(" · ");
        return {
          ...v,
          attributes: nextAttrs,
          variant_label: autoLabel || v.variant_label,
        };
      })
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      onToast("Nama produk wajib diisi.", "error");
      return;
    }
    setSaving(true);
    try {
      await dataRepo.saveProduct(
        {
          productId: editingProduct?.id,
          organization_id: orgId,
          category_id: categoryId || null,
          name,
          brand,
          description,
          image_url: imageUrl,
          unit,
          is_active: isActive,
          variants: variants.map((v) => ({
            id: v.id,
            sku: v.sku,
            barcode: v.barcode || null,
            variant_label: v.variant_label || "Standar",
            attributes: v.attributes,
            cost_price: Number(v.cost_price) || 0,
            sell_price: Number(v.sell_price) || 0,
            is_active: v.is_active,
            is_track_stock: v.is_track_stock,
            initial_qty: Number(v.initial_qty) || 0,
            min_stock: Number(v.min_stock) || 5,
          })),
        },
        storeId
      );
      await onSaved();
      onToast(
        editingProduct
          ? "Produk berhasil diperbarui."
          : "Produk & varian baru berhasil ditambahkan.",
        "success"
      );
      onClose();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : err && typeof err === "object" && "message" in err
          ? String((err as { message?: unknown }).message ?? "")
          : "";
      onToast(msg || "Gagal menyimpan produk.", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[76] flex items-center justify-center bg-zinc-950/55 backdrop-blur-[2px] p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-2xl rounded-2xl bg-white border border-zinc-200 shadow-xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100 shrink-0">
          <h2 className="font-semibold text-base text-zinc-900">
            {editingProduct ? "Edit Produk & Varian" : "Tambah Produk Baru"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-zinc-700 p-1"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto flex-1">
          {/* Master Product Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-2">
              <div className="aspect-square rounded-xl border border-dashed border-zinc-300 bg-zinc-50 overflow-hidden flex items-center justify-center relative">
                {imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={imageUrl}
                    alt="Preview"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Package className="h-8 w-8 text-zinc-300" />
                )}
              </div>
              <label className="w-full cursor-pointer flex items-center justify-center gap-1.5 rounded-lg border border-zinc-200 bg-white py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50">
                <Upload className="h-3.5 w-3.5" />
                Upload WebP
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImagePick}
                  className="hidden"
                />
              </label>
              {imageMeta && (
                <p className="text-[10px] text-teal-700 font-mono text-center">
                  {imageMeta}
                </p>
              )}
            </div>

            <div className="sm:col-span-2 space-y-3">
              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  Nama Produk *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Oat Drips V1 Original"
                  className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Kategori
                  </label>
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-900 bg-white"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Brand
                  </label>
                  <input
                    type="text"
                    value={brand}
                    onChange={(e) => setBrand(e.target.value)}
                    placeholder="Contoh: FOOM Lab"
                    className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1">
                    Satuan
                  </label>
                  <input
                    type="text"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="botol / pcs / unit"
                    className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-900"
                  />
                </div>
                <div className="flex items-end pb-2">
                  <label className="flex items-center gap-2 text-xs font-medium text-zinc-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isActive}
                      onChange={(e) => setIsActive(e.target.checked)}
                      className="rounded border-zinc-300"
                    />
                    Produk Aktif (tampil di POS & Katalog)
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-700 mb-1">
                  Deskripsi Singkat
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm outline-none focus:border-zinc-900"
                />
              </div>
            </div>
          </div>

          {/* Dynamic Variants Section */}
          <div className="space-y-3 pt-2 border-t border-zinc-100">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-zinc-900">
                  Varian Produk ({variants.length})
                </h3>
                <p className="text-[11px] text-zinc-500">
                  Barcode boleh sama antar varian (mis. beda tahun pita cukai).
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setVariants((prev) => [...prev, emptyVariant(prev.length)])
                }
                className="flex items-center gap-1 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs font-medium hover:bg-zinc-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Tambah Varian
              </button>
            </div>

            {variants.map((v, idx) => (
              <div
                key={v.id ?? `new-${idx}`}
                className="rounded-xl border border-zinc-200 bg-zinc-50/60 p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-700">
                    Varian #{idx + 1}
                  </span>
                  {variants.length > 1 && !v.id && (
                    <button
                      type="button"
                      onClick={() =>
                        setVariants((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="text-rose-600 text-xs flex items-center gap-1 hover:underline"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Hapus
                    </button>
                  )}
                </div>

                {/* Dynamic attribute inputs */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {attributes.map((attr) => (
                    <div key={attr.key}>
                      <label className="block text-[10px] font-medium text-zinc-500 mb-0.5">
                        {attr.label}
                      </label>
                      {attr.data_type === "select" ? (
                        <select
                          value={v.attributes[attr.key] ?? ""}
                          onChange={(e) =>
                            updateAttr(idx, attr.key, e.target.value)
                          }
                          className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-zinc-900"
                        >
                          <option value="">—</option>
                          {attr.options.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type={attr.data_type === "number" ? "number" : "text"}
                          value={v.attributes[attr.key] ?? ""}
                          onChange={(e) =>
                            updateAttr(idx, attr.key, e.target.value)
                          }
                          className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-zinc-900"
                        />
                      )}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-medium text-zinc-500 mb-0.5">
                      Label Varian *
                    </label>
                    <input
                      type="text"
                      required
                      value={v.variant_label}
                      onChange={(e) =>
                        updateVariant(idx, { variant_label: e.target.value })
                      }
                      placeholder="3mg · 60ml · Cukai 2026"
                      className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-zinc-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-zinc-500 mb-0.5">
                      SKU *
                    </label>
                    <input
                      type="text"
                      required
                      value={v.sku}
                      onChange={(e) => updateVariant(idx, { sku: e.target.value })}
                      className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-mono uppercase outline-none focus:border-zinc-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-zinc-500 mb-0.5">
                      Barcode
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        value={v.barcode}
                        onChange={(e) =>
                          updateVariant(idx, { barcode: e.target.value })
                        }
                        placeholder="Scan / ketik"
                        className="flex-1 min-w-0 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-mono outline-none focus:border-zinc-900"
                      />
                      <button
                        type="button"
                        onClick={() => setScanVariantIdx(idx)}
                        title="Scan barcode dengan kamera"
                        aria-label={`Scan barcode varian ${idx + 1}`}
                        className="shrink-0 rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-zinc-700 hover:bg-zinc-100 hover:border-zinc-400 transition-colors"
                      >
                        <Camera className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-medium text-zinc-500 mb-0.5">
                      HPP / Beli (Rp)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={v.cost_price}
                      onChange={(e) =>
                        updateVariant(idx, { cost_price: e.target.value })
                      }
                      className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-mono outline-none focus:border-zinc-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-zinc-500 mb-0.5">
                      Harga Jual (Rp)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={v.sell_price}
                      onChange={(e) =>
                        updateVariant(idx, { sell_price: e.target.value })
                      }
                      className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-mono outline-none focus:border-zinc-900"
                    />
                  </div>
                  {!v.id && (
                    <div>
                      <label className="block text-[10px] font-medium text-zinc-500 mb-0.5">
                        Stok Awal
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.001"
                        value={v.initial_qty}
                        onChange={(e) =>
                          updateVariant(idx, { initial_qty: e.target.value })
                        }
                        className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-mono outline-none focus:border-zinc-900"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-[10px] font-medium text-zinc-500 mb-0.5">
                      Stok Kritis Min.
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={v.min_stock}
                      onChange={(e) =>
                        updateVariant(idx, { min_stock: e.target.value })
                      }
                      className="w-full rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 text-xs font-mono outline-none focus:border-zinc-900"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-4 text-[11px] text-zinc-600">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={v.is_active}
                      onChange={(e) =>
                        updateVariant(idx, { is_active: e.target.checked })
                      }
                    />
                    Aktif (nonaktifkan jika discontinued)
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={v.is_track_stock}
                      onChange={(e) =>
                        updateVariant(idx, { is_track_stock: e.target.checked })
                      }
                    />
                    Lacak Stok & Notifikasi Kritis
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-4 border-t border-zinc-200 bg-zinc-50 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-zinc-200 bg-white px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-teal-700 px-5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {saving ? "Menyimpan..." : "Simpan Produk"}
          </button>
        </div>
      </form>

      <BarcodeScannerModal
        open={scanVariantIdx !== null}
        title={
          scanVariantIdx !== null
            ? `Scan Barcode Varian #${scanVariantIdx + 1}`
            : "Scan Barcode Varian"
        }
        showDemoHint={false}
        onClose={() => setScanVariantIdx(null)}
        onDetected={(code) => {
          if (scanVariantIdx !== null) {
            updateVariant(scanVariantIdx, { barcode: code });
            playScanBeep("success");
            onToast(`Barcode varian #${scanVariantIdx + 1} terisi: ${code}`, "info");
          }
          setScanVariantIdx(null);
        }}
      />
    </div>
  );
}
