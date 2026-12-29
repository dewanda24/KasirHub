import crypto from "node:crypto";

export type GatewayChargeStatus =
  | "pending"
  | "paid"
  | "expired"
  | "cancelled"
  | "failed";

export interface MidtransChargeResult {
  orderId: string;
  externalTransactionId: string | null;
  status: GatewayChargeStatus;
  amount: number;
  qrUrl: string | null;
  qrString: string | null;
  expiresAt: string | null;
  acquirer: string | null;
  isSandbox: boolean;
}

export interface MidtransStatusResult {
  orderId: string;
  externalTransactionId: string | null;
  status: GatewayChargeStatus;
  rawStatus: string;
  grossAmount: number;
  issuer: string | null;
  acquirer: string | null;
  paidAt: string | null;
}

export function getMidtransConfig() {
  const serverKey = process.env.MIDTRANS_SERVER_KEY?.trim() || "";
  const isProduction = process.env.MIDTRANS_IS_PRODUCTION === "true";
  const baseUrl = isProduction
    ? "https://api.midtrans.com"
    : "https://api.sandbox.midtrans.com";
  const acquirer = process.env.MIDTRANS_QRIS_ACQUIRER?.trim() || "gopay";

  return {
    serverKey,
    isConfigured: serverKey.length > 0,
    isProduction,
    isSandbox: !isProduction,
    baseUrl,
    acquirer,
  };
}

export function buildMidtransAuthHeader(serverKey: string): string {
  const encoded = Buffer.from(`${serverKey}:`).toString("base64");
  return `Basic ${encoded}`;
}

/**
 * Midtrans order_id max length is 50 chars; keep it compact, URL-safe, and unique.
 */
export function buildMidtransOrderId(storeCode = "KH"): string {
  const cleanCode = storeCode.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 6) || "KH";
  const ts = Date.now().toString(36).toUpperCase();
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `KHQ-${cleanCode}-${ts}-${rand}`.slice(0, 50);
}

/**
 * Maps Midtrans transaction_status values to KasirHub gateway charge statuses.
 */
export function mapMidtransStatus(
  transactionStatus?: string | null,
  fraudStatus?: string | null
): GatewayChargeStatus {
  const s = (transactionStatus ?? "").toLowerCase();
  const f = (fraudStatus ?? "").toLowerCase();

  if (s === "settlement") return "paid";
  if (s === "capture") return f === "challenge" ? "pending" : "paid";
  if (s === "pending") return "pending";
  if (s === "expire") return "expired";
  if (s === "cancel") return "cancelled";
  return "failed";
}

/**
 * Verifies official Midtrans webhook signature:
 * SHA-512(order_id + status_code + gross_amount + server_key)
 */
export function verifyMidtransSignature(params: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  signatureKey: string;
  serverKey: string;
}): boolean {
  const { orderId, statusCode, grossAmount, signatureKey, serverKey } = params;
  if (!orderId || !statusCode || !grossAmount || !signatureKey || !serverKey) {
    return false;
  }

  const expectedHex = crypto
    .createHash("sha512")
    .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
    .digest("hex");

  const expectedBuf = Buffer.from(expectedHex, "utf8");
  const actualBuf = Buffer.from(signatureKey.trim().toLowerCase(), "utf8");
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

function parseMidtransTimeToIso(value?: string | null): string | null {
  if (!value) return null;
  // Midtrans returns "YYYY-MM-DD HH:mm:ss" in WIB (+07:00)
  const normalized = value.includes("T")
    ? value
    : `${value.replace(" ", "T")}+07:00`;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export async function createMidtransQrisCharge(params: {
  orderId: string;
  amount: number;
  expiryMinutes?: number;
  customerName?: string | null;
  customerPhone?: string | null;
  itemName?: string;
}): Promise<MidtransChargeResult> {
  const cfg = getMidtransConfig();
  if (!cfg.isConfigured) {
    throw new Error("MIDTRANS_SERVER_KEY belum dikonfigurasi di server.");
  }

  const grossAmount = Math.round(params.amount);
  if (!Number.isFinite(grossAmount) || grossAmount <= 0) {
    throw new Error("Nominal QRIS harus lebih dari 0.");
  }

  const body: Record<string, unknown> = {
    payment_type: "qris",
    transaction_details: {
      order_id: params.orderId,
      gross_amount: grossAmount,
    },
    qris: {
      acquirer: cfg.acquirer,
    },
    custom_expiry: {
      expiry_duration: params.expiryMinutes ?? 10,
      unit: "minute",
    },
    item_details: [
      {
        id: "POS-QRIS",
        price: grossAmount,
        quantity: 1,
        name: (params.itemName || "Pembayaran POS KasirHub").slice(0, 50),
      },
    ],
  };

  if (params.customerName || params.customerPhone) {
    body.customer_details = {
      first_name: (params.customerName || "Pelanggan").slice(0, 50),
      ...(params.customerPhone ? { phone: params.customerPhone } : {}),
    };
  }

  const res = await fetch(`${cfg.baseUrl}/v2/charge`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: buildMidtransAuthHeader(cfg.serverKey),
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });

  const data = (await res.json()) as {
    status_code?: string;
    status_message?: string;
    transaction_id?: string;
    order_id?: string;
    transaction_status?: string;
    fraud_status?: string;
    expiry_time?: string;
    qr_string?: string;
    acquirer?: string;
    actions?: Array<{ name?: string; url?: string }>;
  };

  if (!res.ok || (data.status_code && !data.status_code.startsWith("2"))) {
    throw new Error(
      data.status_message || `Midtrans menolak permintaan QRIS (HTTP ${res.status}).`
    );
  }

  const qrAction = (data.actions ?? []).find(
    (a) => a.name === "generate-qr-code" || a.name === "generate-qr-code-v2"
  );

  return {
    orderId: data.order_id || params.orderId,
    externalTransactionId: data.transaction_id ?? null,
    status: mapMidtransStatus(data.transaction_status, data.fraud_status),
    amount: grossAmount,
    qrUrl: qrAction?.url ?? null,
    qrString: data.qr_string ?? null,
    expiresAt:
      parseMidtransTimeToIso(data.expiry_time) ??
      new Date(Date.now() + (params.expiryMinutes ?? 10) * 60 * 1000).toISOString(),
    acquirer: data.acquirer ?? cfg.acquirer,
    isSandbox: cfg.isSandbox,
  };
}

export async function fetchMidtransStatus(
  orderId: string
): Promise<MidtransStatusResult> {
  const cfg = getMidtransConfig();
  if (!cfg.isConfigured) {
    throw new Error("MIDTRANS_SERVER_KEY belum dikonfigurasi di server.");
  }

  const res = await fetch(
    `${cfg.baseUrl}/v2/${encodeURIComponent(orderId)}/status`,
    {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: buildMidtransAuthHeader(cfg.serverKey),
      },
      cache: "no-store",
    }
  );

  const data = (await res.json()) as {
    status_code?: string;
    status_message?: string;
    transaction_id?: string;
    order_id?: string;
    transaction_status?: string;
    fraud_status?: string;
    gross_amount?: string;
    settlement_time?: string;
    issuer?: string;
    acquirer?: string;
  };

  if (!res.ok || data.status_code === "404") {
    throw new Error(
      data.status_message || `Gagal mengecek status QRIS (HTTP ${res.status}).`
    );
  }

  const status = mapMidtransStatus(data.transaction_status, data.fraud_status);

  return {
    orderId: data.order_id || orderId,
    externalTransactionId: data.transaction_id ?? null,
    status,
    rawStatus: data.transaction_status || "unknown",
    grossAmount: Number(data.gross_amount ?? 0),
    issuer: data.issuer ?? null,
    acquirer: data.acquirer ?? null,
    paidAt:
      status === "paid"
        ? parseMidtransTimeToIso(data.settlement_time) ?? new Date().toISOString()
        : null,
  };
}

export async function cancelMidtransCharge(orderId: string): Promise<void> {
  const cfg = getMidtransConfig();
  if (!cfg.isConfigured) return;

  await fetch(`${cfg.baseUrl}/v2/${encodeURIComponent(orderId)}/cancel`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      Authorization: buildMidtransAuthHeader(cfg.serverKey),
    },
    cache: "no-store",
  }).catch(() => {});
}
