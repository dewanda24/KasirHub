import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeStockStatus,
  formatQty,
  formatRupiah,
  generateReceiptNo,
  getStoreDayStartUtc,
  normalizeWaNumber,
  slugify,
} from "@/lib/format";
import { DEMO_OWNER_PIN_PLAIN, hashPin, verifyPinHash } from "@/lib/pin";

describe("format helpers", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("getStoreDayStartUtc", () => {
    it("computes exact UTC midnight start for Asia/Jakarta (UTC+7)", () => {
      vi.useFakeTimers();
      // 2026-06-15 10:30:00 WIB == 2026-06-15 03:30:00 UTC
      vi.setSystemTime(new Date("2026-06-15T03:30:00.000Z"));

      const startToday = getStoreDayStartUtc("Asia/Jakarta", 0);
      // 2026-06-15 00:00:00 WIB == 2026-06-14 17:00:00 UTC
      expect(startToday.toISOString()).toBe("2026-06-14T17:00:00.000Z");

      const start7Days = getStoreDayStartUtc("Asia/Jakarta", 6);
      // 2026-06-09 00:00:00 WIB == 2026-06-08 17:00:00 UTC
      expect(start7Days.toISOString()).toBe("2026-06-08T17:00:00.000Z");
    });

    it("handles late-night UTC where local date in WIB is already the next day", () => {
      vi.useFakeTimers();
      // 2026-06-15 18:30:00 UTC == 2026-06-16 01:30:00 WIB
      vi.setSystemTime(new Date("2026-06-15T18:30:00.000Z"));

      const startToday = getStoreDayStartUtc("Asia/Jakarta", 0);
      // 2026-06-16 00:00:00 WIB == 2026-06-15 17:00:00 UTC
      expect(startToday.toISOString()).toBe("2026-06-15T17:00:00.000Z");
    });

    it("supports WITA (Asia/Makassar, UTC+8) and WIT (Asia/Jayapura, UTC+9)", () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-06-15T05:00:00.000Z"));

      expect(getStoreDayStartUtc("Asia/Makassar", 0).toISOString()).toBe(
        "2026-06-14T16:00:00.000Z"
      );
      expect(getStoreDayStartUtc("Asia/Jayapura", 0).toISOString()).toBe(
        "2026-06-14T15:00:00.000Z"
      );
    });
  });

  describe("computeStockStatus", () => {
    it("always returns Tersedia when stock tracking is disabled", () => {
      expect(computeStockStatus(0, 5, false)).toBe("Tersedia");
      expect(computeStockStatus(-3, 5, false)).toBe("Tersedia");
    });

    it("classifies Habis, Menipis, and Tersedia accurately", () => {
      expect(computeStockStatus(-1, 5, true)).toBe("Habis");
      expect(computeStockStatus(0, 5, true)).toBe("Habis");
      expect(computeStockStatus(1, 5, true)).toBe("Menipis");
      expect(computeStockStatus(5, 5, true)).toBe("Menipis");
      expect(computeStockStatus(6, 5, true)).toBe("Tersedia");
    });
  });

  describe("formatting & normalization", () => {
    it("formats Rupiah with negative and optional plus sign", () => {
      expect(formatRupiah(150000).replace(/\u00a0/g, " ")).toBe("Rp 150.000");
      expect(formatRupiah(-25000).replace(/\u00a0/g, " ")).toBe("-Rp 25.000");
      expect(formatRupiah(10000, true).replace(/\u00a0/g, " ")).toBe(
        "+Rp 10.000"
      );
      expect(formatRupiah(Number.NaN).replace(/\u00a0/g, " ")).toBe("Rp 0");
    });

    it("formats fractional quantities up to 3 decimal places", () => {
      expect(formatQty(12)).toBe("12");
      expect(formatQty(1.25)).toBe("1,25");
      expect(formatQty(0.125)).toBe("0,125");
    });

    it("normalizes Indonesian WhatsApp numbers", () => {
      expect(normalizeWaNumber("0812-3456-7890")).toBe("6281234567890");
      expect(normalizeWaNumber("812 3456 7890")).toBe("6281234567890");
      expect(normalizeWaNumber("+62 812-3456-7890")).toBe("6281234567890");
      expect(normalizeWaNumber("")).toBe("");
    });

    it("slugifies labels and builds timezone-aware receipt numbers", () => {
      expect(slugify("Liquid Saltnic 30ml!")).toBe("liquid-saltnic-30ml");
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-06-15T18:30:00.000Z")); // 2026-06-16 WIB
      expect(generateReceiptNo("abc-12345-xyz", "Asia/Jakarta")).toBe(
        "KH-260616-ABC12"
      );
    });
  });

  describe("PIN hashing & verification", () => {
    it("hashes and verifies owner PIN deterministically", async () => {
      const hash = await hashPin(DEMO_OWNER_PIN_PLAIN);
      expect(hash.startsWith("sha256:")).toBe(true);
      expect(await verifyPinHash("123456", hash)).toBe(true);
      expect(await verifyPinHash("654321", hash)).toBe(false);
      expect(await verifyPinHash("", hash)).toBe(false);
      expect(await verifyPinHash("123456", null)).toBe(false);
    });
  });
});
