import { NextResponse } from "next/server";
import { fetchMidtransStatus, getMidtransConfig } from "@/lib/midtrans";
import { IS_SUPABASE_CONFIGURED } from "@/lib/supabase/config";
import { verifyStoreRequestAuth } from "@/lib/supabase/server";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const orderId = searchParams.get("orderId")?.trim() || "";
    const storeId = searchParams.get("storeId")?.trim() || "";

    if (!orderId || !storeId) {
      return NextResponse.json(
        { error: "orderId dan storeId wajib diisi." },
        { status: 400 }
      );
    }

    const cfg = getMidtransConfig();
    if (!cfg.isConfigured) {
      return NextResponse.json(
        { error: "MIDTRANS_SERVER_KEY belum dikonfigurasi." },
        { status: 503 }
      );
    }

    let actor: Awaited<ReturnType<typeof verifyStoreRequestAuth>> | null = null;
    if (IS_SUPABASE_CONFIGURED) {
      actor = await verifyStoreRequestAuth(req, storeId);
    }

    const statusRes = await fetchMidtransStatus(orderId);

    if (actor) {
      await actor.dbClient
        .from("payment_gateway_charges")
        .update({
          status: statusRes.status,
          external_transaction_id: statusRes.externalTransactionId,
          issuer: statusRes.issuer,
          acquirer: statusRes.acquirer,
          paid_at: statusRes.paidAt,
        })
        .eq("order_id", orderId)
        .eq("store_id", actor.storeId);
    }

    return NextResponse.json(statusRes);
  } catch (err) {
    const msg =
      err instanceof Error ? err.message : "Gagal mengecek status QRIS.";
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
