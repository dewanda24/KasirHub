"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { DEMO_ORG_ID, DEMO_STORE_ID } from "@/lib/seed-data";
import {
  dataRepo,
  getActiveMode,
  localRepo,
  supabaseRepo,
} from "@/lib/repository";
import { getSupabaseClient } from "@/lib/supabase/client";
import { clearSupabaseCacheOnLogout, getLocalDB } from "@/lib/db/local-db";
import type {
  AppSession,
  Organization,
  Shift,
  Store,
  UserRole,
} from "@/lib/types";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";

type ToastKind = "success" | "error" | "info";
interface ToastItem {
  id: string;
  message: string;
  kind: ToastKind;
}

interface AppContextValue {
  ready: boolean;
  authLoading: boolean;
  isAuthenticated: boolean;
  mode: "demo" | "supabase";
  session: AppSession;
  organization: Organization | null;
  stores: Store[];
  activeStore: Store | null;
  activeShift: Shift | null;
  isOnline: boolean;
  simulatedOffline: boolean;
  pendingSyncCount: number;
  failedSyncCount: number;
  isSyncing: boolean;
  setDemoRole: (role: UserRole) => void;
  setActiveStoreId: (storeId: string) => void;
  setSimulatedOffline: (offline: boolean) => void;
  refreshShift: () => Promise<void>;
  refreshPendingSync: () => Promise<void>;
  syncNow: () => Promise<void>;
  showToast: (message: string, kind?: ToastKind) => void;
  setSupabaseSession: (s: AppSession) => void;
  signOut: () => Promise<void>;
}

const SESSION_STORAGE_KEY = "kasirhub_session_v1";

const DEFAULT_DEMO_SESSION: AppSession = {
  user_id: "demo-owner",
  name: "Owner Vape Store",
  email: "owner@vapestorepusat.id",
  role: "owner",
  organization_id: DEMO_ORG_ID,
  store_id: DEMO_STORE_ID,
  mode: "demo",
};

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const mode = getActiveMode();
  const [ready, setReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(mode === "supabase");
  const [isAuthenticated, setIsAuthenticated] = useState(mode === "demo");
  const [session, setSession] = useState<AppSession>(DEFAULT_DEMO_SESSION);
  const [organization, setOrganization] = useState<Organization | null>(null);
  const [stores, setStores] = useState<Store[]>([]);
  const [activeShift, setActiveShift] = useState<Shift | null>(null);
  const [browserOnline, setBrowserOnline] = useState(true);
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [retryableSyncCount, setRetryableSyncCount] = useState(0);
  const [failedSyncCount, setFailedSyncCount] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const isSyncingRef = React.useRef(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const isOnline = browserOnline && !simulatedOffline;

  const showToast = useCallback((message: string, kind: ToastKind = "success") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const refreshPendingSync = useCallback(async () => {
    try {
      const db = getLocalDB();
      const queue = await db.sync_queue.toArray();
      setPendingSyncCount(queue.length);
      setRetryableSyncCount(queue.filter((q) => q.status === "pending").length);
      setFailedSyncCount(queue.filter((q) => q.status === "failed").length);
    } catch {
      // ignore on SSR
    }
  }, []);

  const refreshShift = useCallback(async () => {
    try {
      if (!session.store_id) return;
      const shift = await dataRepo.getActiveShift(session.store_id);
      setActiveShift(shift);
    } catch {
      setActiveShift(null);
    }
  }, [session.store_id]);

  const loadOrgContext = useCallback(
    async (s: AppSession) => {
      if (mode === "supabase") {
        const [org, storeList, shift] = await Promise.all([
          supabaseRepo.getOrganization(s.organization_id).catch(() => null),
          supabaseRepo.getStores(s.organization_id).catch(() => []),
          dataRepo.getActiveShift(s.store_id).catch(() => null),
        ]);
        setOrganization(org);
        setStores(storeList);
        setActiveShift(shift);
      } else {
        const [org, storeList, shift] = await Promise.all([
          localRepo.getOrganization(s.organization_id),
          localRepo.getStores(s.organization_id),
          localRepo.getActiveShift(s.store_id),
        ]);
        setOrganization(org);
        setStores(storeList);
        setActiveShift(shift);
      }
    },
    [mode]
  );

  // Initial load & auth bootstrap
  useEffect(() => {
    let mounted = true;
    setBrowserOnline(typeof navigator !== "undefined" ? navigator.onLine : true);

    (async () => {
      try {
        if (mode === "demo") {
          await localRepo.init();
        }

        if (mode === "supabase") {
          const supabase = getSupabaseClient();
          if (supabase) {
            const { data } = await supabase.auth.getSession();
            const authUser = data.session?.user;
            if (authUser) {
              const { data: roleRow } = await supabase
                .from("user_roles")
                .select("organization_id, store_id, role, full_name")
                .eq("user_id", authUser.id)
                .eq("is_active", true)
                .limit(1)
                .maybeSingle();

              if (roleRow && mounted) {
                let targetStoreId = roleRow.store_id as string | null;
                if (!targetStoreId) {
                  const sList = await supabaseRepo.getStores(
                    roleRow.organization_id
                  );
                  targetStoreId = sList[0]?.id ?? DEMO_STORE_ID;
                }
                const liveSession: AppSession = {
                  user_id: authUser.id,
                  name: roleRow.full_name || authUser.email || "Pengguna",
                  email: authUser.email || "",
                  role: roleRow.role,
                  organization_id: roleRow.organization_id,
                  store_id: targetStoreId,
                  mode: "supabase",
                };
                setSession(liveSession);
                setIsAuthenticated(true);
                await loadOrgContext(liveSession);
              } else if (mounted) {
                setIsAuthenticated(false);
              }
            } else if (mounted) {
              setIsAuthenticated(false);
            }
          }
          if (mounted) setAuthLoading(false);
        } else {
          let initialSession = DEFAULT_DEMO_SESSION;
          if (typeof window !== "undefined") {
            const saved = window.localStorage.getItem(SESSION_STORAGE_KEY);
            if (saved) {
              try {
                const parsed = JSON.parse(saved) as AppSession;
                if (parsed.organization_id && parsed.store_id) {
                  initialSession = { ...parsed, mode: "demo" };
                }
              } catch {
                // ignore bad storage
              }
            }
          }
          if (!mounted) return;
          setSession(initialSession);
          setIsAuthenticated(true);
          await loadOrgContext(initialSession);
          setAuthLoading(false);
        }

        const queue = await getLocalDB().sync_queue.toArray();
        if (mounted) {
          setPendingSyncCount(queue.length);
          setRetryableSyncCount(
            queue.filter((q) => q.status === "pending").length
          );
          setFailedSyncCount(queue.filter((q) => q.status === "failed").length);
        }
      } finally {
        if (mounted) {
          setReady(true);
          setAuthLoading(false);
        }
      }
    })();

    const onOnline = () => setBrowserOnline(true);
    const onOffline = () => setBrowserOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      mounted = false;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [mode, loadOrgContext]);

  const syncNow = useCallback(async () => {
    if (!isOnline || isSyncingRef.current) return;
    isSyncingRef.current = true;
    setIsSyncing(true);
    try {
      let synced = 0;
      if (mode === "supabase") {
        const res = await supabaseRepo.flushSyncQueue();
        synced = res.synced;
        if (res.failed > 0) {
          showToast(
            `${synced} tersinkron, ${res.failed} gagal — periksa koneksi.`,
            "error"
          );
        }
      } else {
        synced = await localRepo.flushDemoSyncQueue();
      }
      await refreshPendingSync();
      if (synced > 0) {
        showToast(`${synced} transaksi offline berhasil disinkronkan.`, "success");
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Gagal menyinkronkan antrian.",
        "error"
      );
    } finally {
      isSyncingRef.current = false;
      setIsSyncing(false);
    }
  }, [isOnline, mode, refreshPendingSync, showToast]);

  // Auto-sync ONLY for fresh pending items (never infinite-loop on failed items!)
  useEffect(() => {
    if (ready && isOnline && isAuthenticated && retryableSyncCount > 0) {
      void syncNow();
    }
  }, [ready, isOnline, isAuthenticated, retryableSyncCount, syncNow]);

  const persistSession = useCallback((next: AppSession) => {
    setSession(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(next));
    }
  }, []);

  const setDemoRole = useCallback(
    (role: UserRole) => {
      if (mode !== "demo") return;
      const next: AppSession = {
        ...session,
        role,
        user_id: role === "owner" ? "demo-owner" : "demo-cashier",
        name: role === "owner" ? "Owner Vape Store" : "Budi Kasir",
        email:
          role === "owner"
            ? "owner@vapestorepusat.id"
            : "kasir@vapestorepusat.id",
      };
      persistSession(next);
      showToast(
        `Mode aktif: ${role === "owner" ? "Owner (Akses Penuh)" : "Kasir (HPP Terkunci)"}`,
        "info"
      );
    },
    [mode, persistSession, session, showToast]
  );

  const setActiveStoreId = useCallback(
    (storeId: string) => {
      const next = { ...session, store_id: storeId };
      persistSession(next);
      void dataRepo.getActiveShift(storeId).then(setActiveShift);
    },
    [persistSession, session]
  );

  const setSupabaseSession = useCallback(
    (next: AppSession) => {
      persistSession(next);
      setIsAuthenticated(true);
      void loadOrgContext(next);
    },
    [persistSession, loadOrgContext]
  );

  const signOut = useCallback(async () => {
    if (mode === "supabase") {
      const supabase = getSupabaseClient();
      await supabase?.auth.signOut();
      await clearSupabaseCacheOnLogout().catch(() => {});
      setIsAuthenticated(false);
      setOrganization(null);
      setStores([]);
      setActiveShift(null);
    }
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(SESSION_STORAGE_KEY);
    }
    showToast("Berhasil keluar.", "info");
  }, [mode, showToast]);

  const activeStore = useMemo(
    () => stores.find((s) => s.id === session.store_id) ?? stores[0] ?? null,
    [stores, session.store_id]
  );

  const value: AppContextValue = {
    ready,
    authLoading,
    isAuthenticated,
    mode,
    session,
    organization,
    stores,
    activeStore,
    activeShift,
    isOnline,
    simulatedOffline,
    pendingSyncCount,
    failedSyncCount,
    isSyncing,
    setDemoRole,
    setActiveStoreId,
    setSimulatedOffline,
    refreshShift,
    refreshPendingSync,
    syncNow,
    showToast,
    setSupabaseSession,
    signOut,
  };

  return (
    <AppContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[90] flex flex-col gap-2 max-w-sm w-full px-4 sm:px-0">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm shadow-lg bg-white ${
              t.kind === "error"
                ? "border-rose-200 text-rose-900"
                : t.kind === "info"
                ? "border-zinc-200 text-zinc-900"
                : "border-teal-200 text-zinc-900"
            }`}
          >
            {t.kind === "error" ? (
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
            ) : t.kind === "info" ? (
              <Info className="h-4 w-4 shrink-0 text-zinc-600 mt-0.5" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-teal-600 mt-0.5" />
            )}
            <span className="flex-1 leading-snug">{t.message}</span>
            <button
              onClick={() =>
                setToasts((prev) => prev.filter((item) => item.id !== t.id))
              }
              className="text-zinc-400 hover:text-zinc-700"
              aria-label="Tutup notifikasi"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
}

export function useAppContext() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useAppContext harus dipakai di dalam AppProvider.");
  return ctx;
}
