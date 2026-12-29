import { NextResponse } from "next/server";
import {
  getMidtransConfig,
  mapMidtransStatus,
  verifyMidtransSignature,
} from "@/lib/midtrans";
import { getSupabaseServiceClient } from "@/lib/supabase/server";

interface MidtransWebhookPayload {
  order_id?: string;
  status_code?: string;
  gross_amount?: string;
  signature_key?: string;
  transaction_id?: string;
  transaction_status?: string;
  fraud_status?: string;
  settlement_time?: string;
  issuer?: string;
  acquirer?: string;
}

export async function POST(req: Request) {
  try {
    const cfg = getMidtransConfig();
    if (!cfg.isConfigured) {
      return NextResponse.json(
        { error: "MIDTRANS_SERVER_KEY belum dikonfigurasi." },
        { status: 503 }
      );
    }

    const payload = (await req.json()) as MidtransWebhookPayload;
    const orderId = String(payload.order_id ?? "");
    const statusCode = String(payload.status_code ?? "");
    const grossAmount = String(payload.gross_amount ?? "");
    const signatureKey = String(payload.signature_key ?? "");

    const valid = verifyMidtransSignature({
      orderId,
      statusCode,
      grossAmount,
      signatureKey,
      serverKey: cfg.serverKey,
    });

    if (!valid) {
      return NextResponse.json(
        { error: "Invalid Midtrans webhook signature." },
        { status: 403 }
      );
    }

    const mappedStatus = mapMidtransStatus(
      payload.transaction_status,
      payload.fraud_status
    );

    const supabase = getSupabaseServiceClient();
    if (!supabase) {
      // Acknowledge signed webhook cleanly even if service role key is not yet set
      return NextResponse.json({
        ok: true,
        orderId,
        status: mappedStatus,
        persisted: false,
      });
    }

    const { data: charge } = await supabase
      .from("payment_gateway_charges")
      .select("id, amount, status, transaction_id")
      .eq("order_id", orderId)
      .maybeSingle();

    if (!charge) {
      return NextResponse.json({ ok: true, orderId, ignored: true });
    }

    // Verify gross_amount matches stored charge amount before marking paid
    if (
      mappedStatus === "paid" &&
      Math.round(Number(charge.amount)) !== Math.round(Number(grossAmount))
    ) {
      return NextResponse.json(
        { error: "Nominal pembayaran tidak cocok dengan tagihan." },
        { status: 400 }
      );
    }

    const paidAt =
      mappedStatus === "paid"
        ? payload.settlement_time
          ? new Date(
              payload.settlement_time.includes("T")
                ? payload.settlement_time
                : `${payload.settlement_time.replace(" ", "T")}+07:00`
            ).toISOString()
          : new Date().toISOString()
        : null;

    await supabase
      .from("payment_gateway_charges")
      .update({
        status: mappedStatus,
        external_transaction_id: payload.transaction_id ?? null,
        issuer: payload.issuer ?? null,
        acquirer: payload.acquirer ?? null,
        paid_at: paidAt,
      })
      .eq("id", charge.id);

    // If charge is already linked to a POS transaction with pending payment, mark paid
    if (mappedStatus === "paid" && charge.transaction_id) {
      await supabase
        .from("transaction_payments")
        .update({
          status: "paid",
          reference_no: payload.transaction_id || orderId,
        })
        .eq("transaction_id", charge.transaction_id)
        .eq("method", "qris")
        .eq("status", "pending_verification");
    }

    return NextResponse.json({ ok: true, orderId, status: mappedStatus });
  } catch (err) {
    console.error("[midtrans/webhook] error:", err);
    return NextResponse.json(
      { error: "Gagal memproses webhook Midtrans." },
      { status: 500 }
    );
  }
}
