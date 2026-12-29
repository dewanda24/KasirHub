import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  IS_SUPABASE_CONFIGURED,
  SUPABASE_ANON_KEY,
  SUPABASE_URL,
} from "@/lib/supabase/config";

export function getSupabaseServiceClient(): SupabaseClient | null {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "";
  if (!IS_SUPABASE_CONFIGURED || !serviceKey) return null;
  return createClient(SUPABASE_URL, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function getSupabaseUserClient(accessToken: string): SupabaseClient | null {
  if (!IS_SUPABASE_CONFIGURED || !accessToken) return null;
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface VerifiedStoreActor {
  userId: string;
  organizationId: string;
  storeId: string;
  storeCode: string;
  role: "owner" | "cashier";
  dbClient: SupabaseClient;
}

/**
 * Verifies the caller's Supabase Bearer JWT and confirms they have active access
 * to the requested store_id.
 */
export async function verifyStoreRequestAuth(
  req: Request,
  storeId: string
): Promise<VerifiedStoreActor> {
  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7).trim()
    : "";
  if (!token) {
    throw new Error("UNAUTHORIZED: Token sesi login tidak ditemukan.");
  }

  const userClient = getSupabaseUserClient(token);
  if (!userClient) {
    throw new Error("Supabase belum dikonfigurasi.");
  }

  const { data: userData, error: userErr } = await userClient.auth.getUser(token);
  if (userErr || !userData.user) {
    throw new Error("UNAUTHORIZED: Sesi login tidak valid atau kedaluwarsa.");
  }

  const dbClient = getSupabaseServiceClient() ?? userClient;

  const { data: storeRow, error: storeErr } = await dbClient
    .from("stores")
    .select("id, organization_id, code")
    .eq("id", storeId)
    .maybeSingle();

  if (storeErr || !storeRow) {
    throw new Error("FORBIDDEN: Cabang tidak ditemukan.");
  }

  const { data: roleRows, error: roleErr } = await dbClient
    .from("user_roles")
    .select("role, store_id")
    .eq("user_id", userData.user.id)
    .eq("organization_id", storeRow.organization_id)
    .eq("is_active", true);

  if (roleErr || !roleRows || roleRows.length === 0) {
    throw new Error("FORBIDDEN: Anda tidak memiliki akses ke cabang ini.");
  }

  const matchedRole = roleRows.find(
    (r) => r.store_id === null || r.store_id === storeId
  );
  if (!matchedRole) {
    throw new Error("FORBIDDEN: Akses cabang ditolak.");
  }

  return {
    userId: userData.user.id,
    organizationId: storeRow.organization_id,
    storeId: storeRow.id,
    storeCode: storeRow.code || "KH",
    role: matchedRole.role as "owner" | "cashier",
    dbClient,
  };
}
