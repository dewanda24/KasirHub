import { NextResponse } from "next/server";
import { cancelMidtransCharge, getMidtransConfig } from "@/lib/midtrans";
import { IS_SUPABASE_CONFIGURED } from "@/lib/supabase/config";
import { verifyStoreRequestAuth } from "@/lib/supabase/server";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      orderId?: string;
      storeId?: string;
    };

    const orderId = body.orderId?.trim() || "";
    const storeId = body.storeId?.trim() || "";
    if (!orderId || !storeId) {
      return NextResponse.json(
        { error: "orderId dan storeId wajib diisi." },
        { status: 400 }
      );
    }

    let actor: Awaited<ReturnType<typeof verifyStoreRequestAuth>> | null = null;
    if (IS_SUPABASE_CONFIGURED) {
      actor = await verifyStoreRequestAuth(req, storeId);
    }

    if (getMidtransConfig().isConfigured) {
      await cancelMidtransCharge(orderId);
    }

    if (actor) {
      await actor.dbClient
        .from("payment_gateway_charges")
        .update({ status: "cancelled" })
        .eq("order_id", orderId)
        .eq("store_id", actor.storeId)
        .eq("status", "pending");
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Gagal membatalkan tagihan QRIS.";
    const status = msg.startsWith("UNAUTHORIZED:")
      ? 401
      : msg.startsWith("FORBIDDEN:")
      ? 403
      : 500;
    return NextResponse.json(
      { error: msg.replace(/^(UNAUTHORIZED|FORBIDDEN):\s*/, "") },
      { status }
    );
  }
}
