import { NextResponse } from "next/server";
import {
  buildMidtransOrderId,
  createMidtransQrisCharge,
  getMidtransConfig,
} from "@/lib/midtrans";
import { IS_SUPABASE_CONFIGURED } from "@/lib/supabase/config";
import { verifyStoreRequestAuth } from "@/lib/supabase/server";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      storeId?: string;
      amount?: number;
      customerName?: string | null;
      customerPhone?: string | null;
      itemName?: string;
    };

    const storeId = body.storeId?.trim() || "";
    const amount = Math.round(Number(body.amount) || 0);
    if (!storeId) {
      return NextResponse.json(
        { error: "storeId wajib diisi." },
        { status: 400 }
      );
    }
    if (amount <= 0) {
      return NextResponse.json(
        { error: "Nominal QRIS harus lebih dari Rp 0." },
        { status: 400 }
      );
    }

    const cfg = getMidtransConfig();

    // In Demo mode without Midtrans key, allow local UI simulator preview
    if (!cfg.isConfigured && !IS_SUPABASE_CONFIGURED) {
      const orderId = buildMidtransOrderId("DEMO");
      return NextResponse.json({
        mode: "simulator",
        orderId,
        externalTransactionId: null,
        amount,
        status: "pending",
        qrUrl: null,
        qrString: `00020101021226610016ID.KASIRHUB.DEMO01189360000000000000000215${orderId}52045999530336054${String(amount).length.toString().padStart(2, "0")}${amount}5802ID5916VAPE STORE PUSAT6007JAKARTA6304DEMO`,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        acquirer: "demo-simulator",
        isSandbox: true,
      });
    }

    if (!cfg.isConfigured) {
      return NextResponse.json(
        {
          error:
            "MIDTRANS_SERVER_KEY belum diisi di .env.local. Dapatkan Server Key Sandbox di dashboard.sandbox.midtrans.com lalu restart server.",
          code: "MIDTRANS_NOT_CONFIGURED",
        },
        { status: 503 }
      );
    }

    let storeCode = "KH";
    let actor: Awaited<ReturnType<typeof verifyStoreRequestAuth>> | null = null;

    if (IS_SUPABASE_CONFIGURED) {
      actor = await verifyStoreRequestAuth(req, storeId);
      storeCode = actor.storeCode;
    }

    const orderId = buildMidtransOrderId(storeCode);
    const charge = await createMidtransQrisCharge({
      orderId,
      amount,
      expiryMinutes: 10,
      customerName: body.customerName,
      customerPhone: body.customerPhone,
      itemName: body.itemName,
    });

    if (actor) {
      const { error: insertErr } = await actor.dbClient
        .from("payment_gateway_charges")
        .insert({
          organization_id: actor.organizationId,
          store_id: actor.storeId,
          provider: "midtrans",
          order_id: charge.orderId,
          external_transaction_id: charge.externalTransactionId,
          amount: charge.amount,
          status: charge.status,
          qr_url: charge.qrUrl,
          qr_string: charge.qrString,
          acquirer: charge.acquirer,
          expires_at: charge.expiresAt,
          created_by: actor.userId,
        });

      if (insertErr) {
        console.error("[midtrans/qris] failed to persist charge:", insertErr);
      }
    }

    return NextResponse.json({
      mode: "midtrans",
      ...charge,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Gagal membuat QRIS.";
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
