"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, Store, ArrowRight, ShieldCheck } from "lucide-react";
import { useAppContext } from "@/hooks/useAppContext";
import { getSupabaseClient } from "@/lib/supabase/client";
import { supabaseRepo } from "@/lib/repository";

export default function LoginPage() {
  const router = useRouter();
  const { mode, setDemoRole, setSupabaseSession, showToast } = useAppContext();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSupabaseLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const supabase = getSupabaseClient();
    if (!supabase) return;
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error || !data.user) throw error ?? new Error("Login gagal.");

      const { data: roleRow } = await supabase
        .from("user_roles")
        .select("organization_id, store_id, role, full_name")
        .eq("user_id", data.user.id)
        .eq("is_active", true)
        .limit(1)
        .single();

      if (!roleRow) {
        throw new Error("Akun belum memiliki role organisasi/cabang.");
      }

      let storeId = roleRow.store_id as string | null;
      if (!storeId) {
        const sList = await supabaseRepo.getStores(roleRow.organization_id);
        storeId = sList[0]?.id ?? "";
      }

      setSupabaseSession({
        user_id: data.user.id,
        name: roleRow.full_name || data.user.email || "Pengguna",
        email: data.user.email || "",
        role: roleRow.role,
        organization_id: roleRow.organization_id,
        store_id: storeId,
        mode: "supabase",
      });
      showToast("Berhasil masuk.", "success");
      router.push(roleRow.role === "owner" ? "/dashboard" : "/pos");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Login gagal.", "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#fafaf9] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-zinc-200 rounded-2xl p-8 shadow-sm">
        <div className="flex items-center gap-3 mb-8">
          <div className="h-11 w-11 rounded-xl bg-zinc-900 text-white flex items-center justify-center">
            <Store className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-zinc-900">
              KasirHub
            </h1>
            <p className="text-xs text-zinc-500">
              Kasir Offline-First & Manajemen Stok Modular
            </p>
          </div>
        </div>

        {mode === "demo" ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900 leading-relaxed">
              <strong className="font-semibold block mb-1">
                Mode Demo Lokal Aktif
              </strong>
              Kredensial Supabase belum diisi di <code>.env.local</code>, sehingga
              seluruh data dijalankan aman di browser (IndexedDB) dengan studi
              kasus <strong>Vape Store Pusat</strong>.
              <div className="mt-2 font-mono text-[11px] bg-white/80 rounded px-2 py-1 inline-block border border-amber-200">
                PIN Override Owner: <strong>123456</strong>
              </div>
            </div>

            <button
              onClick={() => {
                setDemoRole("owner");
                router.push("/dashboard");
              }}
              className="w-full flex items-center justify-between rounded-xl bg-zinc-900 px-5 py-4 text-left text-white hover:bg-zinc-800 transition-colors"
            >
              <div>
                <div className="font-medium text-sm flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-teal-400" />
                  Masuk sebagai Owner
                </div>
                <div className="text-xs text-zinc-400 mt-0.5">
                  Akses Dashboard, Profit, HPP, Stok & Kasir
                </div>
              </div>
              <ArrowRight className="h-4 w-4 shrink-0" />
            </button>

            <button
              onClick={() => {
                setDemoRole("cashier");
                router.push("/pos");
              }}
              className="w-full flex items-center justify-between rounded-xl border border-zinc-200 bg-white px-5 py-4 text-left text-zinc-900 hover:bg-zinc-50 transition-colors"
            >
              <div>
                <div className="font-medium text-sm">Masuk sebagai Kasir</div>
                <div className="text-xs text-zinc-500 mt-0.5">
                  Akses POS (HPP & Profit disembunyikan)
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-zinc-400 shrink-0" />
            </button>
          </div>
        ) : (
          <form onSubmit={handleSupabaseLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nama@toko.id"
                className="w-full rounded-xl border border-zinc-200 px-3.5 py-2.5 text-sm outline-none focus:border-zinc-900 transition-colors"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                Password
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-zinc-200 px-3.5 py-2.5 text-sm outline-none focus:border-zinc-900 transition-colors"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-zinc-900 py-3 text-sm font-medium text-white hover:bg-zinc-800 disabled:opacity-50 transition-colors"
            >
              <Lock className="h-4 w-4" />
              {loading ? "Memverifikasi..." : "Masuk ke KasirHub"}
            </button>
          </form>
        )}

        <div className="mt-6 pt-5 border-t border-zinc-100 text-center">
          <a
            href="/katalog"
            className="text-xs font-medium text-teal-700 hover:text-teal-800"
          >
            Buka Katalog Publik Pelanggan (21+) →
          </a>
        </div>
      </div>
    </div>
  );
}
