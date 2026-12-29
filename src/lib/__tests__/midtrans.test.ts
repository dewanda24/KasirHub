import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildMidtransAuthHeader,
  buildMidtransOrderId,
  mapMidtransStatus,
  verifyMidtransSignature,
} from "@/lib/midtrans";

describe("Midtrans Core API helpers", () => {
  it("builds valid Basic auth header with trailing colon", () => {
    const header = buildMidtransAuthHeader("SB-Mid-server-TEST123");
    expect(header).toBe(
      `Basic ${Buffer.from("SB-Mid-server-TEST123:").toString("base64")}`
    );
  });

  it("builds unique order IDs within Midtrans 50-char limit", () => {
    const id1 = buildMidtransOrderId("VSP-01");
    const id2 = buildMidtransOrderId("VSP-01");
    expect(id1).toMatch(/^KHQ-VSP01-/);
    expect(id1.length).toBeLessThanOrEqual(50);
    expect(id1).not.toBe(id2);
  });

  it("maps Midtrans transaction statuses accurately", () => {
    expect(mapMidtransStatus("settlement")).toBe("paid");
    expect(mapMidtransStatus("capture", "accept")).toBe("paid");
    expect(mapMidtransStatus("capture", "challenge")).toBe("pending");
    expect(mapMidtransStatus("pending")).toBe("pending");
    expect(mapMidtransStatus("expire")).toBe("expired");
    expect(mapMidtransStatus("cancel")).toBe("cancelled");
    expect(mapMidtransStatus("deny")).toBe("failed");
    expect(mapMidtransStatus("failure")).toBe("failed");
  });

  it("verifies SHA-512 Midtrans webhook signature strictly", () => {
    const serverKey = "SB-Mid-server-SECRETKEY";
    const orderId = "KHQ-VSP01-ABC123";
    const statusCode = "200";
    const grossAmount = "150000.00";
    const validSig = crypto
      .createHash("sha512")
      .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
      .digest("hex");

    expect(
      verifyMidtransSignature({
        orderId,
        statusCode,
        grossAmount,
        signatureKey: validSig,
        serverKey,
      })
    ).toBe(true);

    // Tampered gross amount must fail
    expect(
      verifyMidtransSignature({
        orderId,
        statusCode,
        grossAmount: "15000.00",
        signatureKey: validSig,
        serverKey,
      })
    ).toBe(false);

    // Wrong server key must fail
    expect(
      verifyMidtransSignature({
        orderId,
        statusCode,
        grossAmount,
        signatureKey: validSig,
        serverKey: "SB-Mid-server-WRONG",
      })
    ).toBe(false);

    // Malformed / short signature must fail safely
    expect(
      verifyMidtransSignature({
        orderId,
        statusCode,
        grossAmount,
        signatureKey: "deadbeef",
        serverKey,
      })
    ).toBe(false);
  });
});
