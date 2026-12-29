"use client";

import React, { useState } from "react";
import { UserPlus, X, Search } from "lucide-react";
import { dataRepo } from "@/lib/repository";
import type { Customer } from "@/lib/types";

interface CustomerModalProps {
  open: boolean;
  orgId: string;
  customers: Customer[];
  selected: Customer | null;
  onClose: () => void;
  onSelect: (c: Customer | null) => void;
  onCreated: (c: Customer) => void;
}

export function CustomerModal({
  open,
  orgId,
  customers,
  selected,
  onClose,
  onSelect,
  onCreated,
}: CustomerModalProps) {
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const [wa, setWa] = useState("");
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const filtered = customers.filter(
    (c) =>
      c.name.toLowerCase().includes(query.toLowerCase()) ||
      (c.wa_number ?? "").includes(query)
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const created = await dataRepo.createCustomer(orgId, {
        name,
        wa_number: wa,
      });
      onCreated(created);
      onSelect(created);
      setName("");
      setWa("");
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[74] flex items-center justify-center bg-zinc-950/50 backdrop-blur-[2px] p-4">
      <div className="w-full max-w-md rounded-2xl bg-white border border-zinc-200 shadow-xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
          <div className="flex items-center gap-2 font-semibold text-sm text-zinc-900">
            <UserPlus className="h-4 w-4 text-teal-700" />
            Pelanggan (Opsional)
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

        <div className="p-4 space-y-4 overflow-y-auto">
          <form onSubmit={handleCreate} className="rounded-xl bg-zinc-50 border border-zinc-200 p-3 space-y-2.5">
            <div className="text-xs font-semibold text-zinc-700">
              Tambah Pelanggan Baru
            </div>
            <input
              type="text"
              required
              placeholder="Nama pelanggan"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-900"
            />
            <input
              type="tel"
              placeholder="No. WhatsApp (mis. 08123456789)"
              value={wa}
              onChange={(e) => setWa(e.target.value)}
              className="w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm outline-none focus:border-zinc-900"
            />
            <button
              type="submit"
              disabled={saving}
              className="w-full rounded-lg bg-zinc-900 py-2 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50"
            >
              Simpan & Pilih
            </button>
          </form>

          <div className="space-y-2">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-400" />
              <input
                type="text"
                placeholder="Cari pelanggan..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-full rounded-lg border border-zinc-200 pl-8 pr-3 py-2 text-xs outline-none focus:border-zinc-900"
              />
            </div>

            {selected && (
              <button
                type="button"
                onClick={() => {
                  onSelect(null);
                  onClose();
                }}
                className="w-full rounded-lg border border-dashed border-zinc-300 py-2 text-xs text-zinc-600 hover:bg-zinc-50"
              >
                Hapus pilihan pelanggan (Umum / Walk-in)
              </button>
            )}

            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {filtered.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    onSelect(c);
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between rounded-xl border p-3 text-left text-xs transition-colors ${
                    selected?.id === c.id
                      ? "border-zinc-900 bg-zinc-50"
                      : "border-zinc-200 hover:bg-zinc-50"
                  }`}
                >
                  <div>
                    <div className="font-medium text-zinc-900">{c.name}</div>
                    {c.wa_number && (
                      <div className="text-[11px] font-mono text-zinc-500">
                        {c.wa_number}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
