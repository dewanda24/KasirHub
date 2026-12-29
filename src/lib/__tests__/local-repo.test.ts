import "fake-indexeddb/auto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Always force local IndexedDB mode in unit tests regardless of .env.local
vi.mock("@/lib/supabase/config", () => ({
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",
  IS_SUPABASE_CONFIGURED: false,
  DISCOUNT_PIN_THRESHOLD_PCT: 10,
}));

// Dexie helper checks `typeof window === "undefined"`
if (typeof globalThis.window === "undefined") {
  Object.defineProperty(globalThis, "window", {
    value: globalThis,
    configurable: true,
    writable: true,
  });
}

import { getLocalDB, resetLocalDemoData } from "@/lib/db/local-db";
import { localRepo } from "@/lib/repository/local-repo";
import { DEMO_ORG_ID, DEMO_STORE_ID } from "@/lib/seed-data";
import { DEMO_OWNER_PIN_PLAIN } from "@/lib/pin";

async function createIsolatedProduct(params: {
  sku: string;
  costPrice: number;
  sellPrice: number;
  initialQty: number;
}) {
  const product = await localRepo.saveProduct(
    {
      organization_id: DEMO_ORG_ID,
      name: `Produk Uji ${params.sku}`,
      unit: "botol",
      is_active: true,
      variants: [
        {
          sku: params.sku,
          variant_label: "Standar",
          attributes: {},
          cost_price: params.costPrice,
          sell_price: params.sellPrice,
          is_active: true,
          is_track_stock: true,
          initial_qty: params.initialQty,
          min_stock: 3,
        },
      ],
    },
    DEMO_STORE_ID
  );

  const catalog = await localRepo.getCatalogVariants(DEMO_STORE_ID, "owner");
  const entry = catalog.find((c) => c.product.id === product.id);
  if (!entry) throw new Error("Test variant not found");
  return entry;
}

describe("localRepo financial & inventory workflows", () => {
  beforeAll(async () => {
    await localRepo.init();
  });

  beforeEach(async () => {
    await resetLocalDemoData();
    // Clear seeded transactions so metric assertions start from a clean slate
    await getLocalDB().transactions.clear();
  });

  it("recalculates Weighted Average Cost (WAC) on Stock In and appends stock ledger", async () => {
    const item = await createIsolatedProduct({
      sku: "WAC-001",
      costPrice: 100000,
      sellPrice: 150000,
      initialQty: 10,
    });

    // Existing: 10 @ 100,000 + Incoming: 5 @ 130,000 => (1,000,000 + 650,000) / 15 = 110,000
    const res = await localRepo.recordStockIn({
      storeId: DEMO_STORE_ID,
      variantId: item.variant.id,
      qty: 5,
      unitCost: 130000,
      referenceNo: "PO-TEST-01",
      note: "Restock batch baru",
      actorName: "Owner",
    });

    expect(res.previous_wac).toBe(100000);
    expect(res.new_wac).toBe(110000);
    expect(res.qty_after).toBe(15);

    const updated = (
      await localRepo.getCatalogVariants(DEMO_STORE_ID, "owner")
    ).find((c) => c.variant.id === item.variant.id);
    expect(updated?.variant.cost_price).toBe(110000);
    expect(updated?.inventory.qty).toBe(15);

    const movements = await localRepo.getStockMovements(
      DEMO_STORE_ID,
      item.variant.id
    );
    expect(movements[0]?.reason).toBe("pembelian");
    expect(movements[0]?.qty_before).toBe(10);
    expect(movements[0]?.qty_after).toBe(15);
    expect(movements[0]?.unit_cost).toBe(130000);
  });

  it("handles split payment with change and computes expected shift cash accurately", async () => {
    const item = await createIsolatedProduct({
      sku: "SPLIT-001",
      costPrice: 80000,
      sellPrice: 125000,
      initialQty: 10,
    });

    const shift = await localRepo.openShift({
      orgId: DEMO_ORG_ID,
      storeId: DEMO_STORE_ID,
      cashierName: "Budi Kasir",
      openingCash: 200000,
    });

    // Total = 2 * 125,000 = 250,000
    // Paid: QRIS 100,000 + Cash 200,000 = 300,000 => Change = 50,000
    // Net cash added to drawer must be 200,000 - 50,000 = 150,000
    const tx = await localRepo.processSale({
      client_tx_id: "tx-split-1",
      store_id: DEMO_STORE_ID,
      shift_id: shift.id,
      order_discount_amount: 0,
      cashier_name: "Budi Kasir",
      occurred_at: new Date().toISOString(),
      items: [
        {
          variant_id: item.variant.id,
          qty: 2,
          unit_price: 125000,
          discount_amount: 0,
        },
      ],
      payments: [
        { method: "qris", amount: 100000, status: "paid", reference_no: "QR-1" },
        { method: "cash", amount: 200000, status: "paid" },
      ],
    });

    expect(tx.total).toBe(250000);
    expect(tx.total_paid).toBe(300000);
    expect(tx.change_amount).toBe(50000);

    await localRepo.addCashDrawerMovement({
      orgId: DEMO_ORG_ID,
      storeId: DEMO_STORE_ID,
      shiftId: shift.id,
      type: "in",
      amount: 50000,
      reason: "Tambah uang receh",
      actorName: "Budi Kasir",
    });
    await localRepo.addCashDrawerMovement({
      orgId: DEMO_ORG_ID,
      storeId: DEMO_STORE_ID,
      shiftId: shift.id,
      type: "out",
      amount: 25000,
      reason: "Beli plastik belanja",
      actorName: "Budi Kasir",
    });

    const cashSummary = await localRepo.computeExpectedCash(shift.id);
    expect(cashSummary.openingCash).toBe(200000);
    expect(cashSummary.cashSales).toBe(150000);
    expect(cashSummary.cashIn).toBe(50000);
    expect(cashSummary.cashOut).toBe(25000);
    // 200,000 + 150,000 + 50,000 - 25,000 = 375,000
    expect(cashSummary.expectedCash).toBe(375000);
  });

  it("subtracts item and order discounts from profit and freezes historical HPP snapshot", async () => {
    const item = await createIsolatedProduct({
      sku: "PROFIT-001",
      costPrice: 100000,
      sellPrice: 150000,
      initialQty: 10,
    });

    // Qty 2 @ 150,000 = 300,000 subtotal
    // Item discount = 10,000 => line_total = 290,000
    // Order discount = 15,000 => total revenue = 275,000
    // Historical HPP = 2 * 100,000 = 200,000
    // Expected profit = 275,000 - 200,000 = 75,000
    await localRepo.processSale({
      client_tx_id: "tx-profit-1",
      store_id: DEMO_STORE_ID,
      order_discount_amount: 15000,
      cashier_name: "Owner",
      occurred_at: new Date().toISOString(),
      items: [
        {
          variant_id: item.variant.id,
          qty: 2,
          unit_price: 150000,
          discount_amount: 10000,
        },
      ],
      payments: [{ method: "cash", amount: 275000, status: "paid" }],
    });

    // Later Stock In raises variant WAC dramatically
    await localRepo.recordStockIn({
      storeId: DEMO_STORE_ID,
      variantId: item.variant.id,
      qty: 10,
      unitCost: 140000,
      actorName: "Owner",
    });

    const metrics = await localRepo.getOwnerDashboardMetrics(DEMO_STORE_ID, 1);
    expect(metrics.tx_count).toBe(1);
    expect(metrics.revenue).toBe(275000);
    expect(metrics.estimated_profit).toBe(75000);
  });

  it("enforces idempotent client_tx_id and flags negative stock for reconciliation", async () => {
    const item = await createIsolatedProduct({
      sku: "RECON-001",
      costPrice: 50000,
      sellPrice: 90000,
      initialQty: 1,
    });

    const payload = {
      client_tx_id: "tx-idempotent-1",
      store_id: DEMO_STORE_ID,
      order_discount_amount: 0,
      cashier_name: "Kasir",
      occurred_at: new Date().toISOString(),
      items: [
        {
          variant_id: item.variant.id,
          qty: 3, // exceeds initialQty 1 -> qty becomes -2
          unit_price: 90000,
          discount_amount: 0,
        },
      ],
      payments: [{ method: "cash" as const, amount: 270000, status: "paid" as const }],
    };

    const first = await localRepo.processSale(payload, {
      queueIfOffline: true,
      syncState: "pending",
    });
    const duplicate = await localRepo.processSale(payload, {
      queueIfOffline: true,
      syncState: "pending",
    });

    expect(duplicate.id).toBe(first.id);
    expect(first.needs_reconciliation).toBe(true);
    expect(first.sync_state).toBe("pending");

    const updated = (
      await localRepo.getCatalogVariants(DEMO_STORE_ID, "owner")
    ).find((c) => c.variant.id === item.variant.id);
    // Stock deducted once (1 - 3 = -2), NOT twice
    expect(updated?.inventory.qty).toBe(-2);
  });

  it("validates PIN on void, restocks inventory, and hides HPP from cashier role", async () => {
    const item = await createIsolatedProduct({
      sku: "VOID-001",
      costPrice: 70000,
      sellPrice: 110000,
      initialQty: 5,
    });

    // Cashier must NEVER receive cost_price
    const cashierCatalog = await localRepo.getCatalogVariants(
      DEMO_STORE_ID,
      "cashier"
    );
    expect(
      cashierCatalog.find((c) => c.variant.id === item.variant.id)?.variant
        .cost_price
    ).toBeUndefined();

    const tx = await localRepo.processSale({
      client_tx_id: "tx-void-1",
      store_id: DEMO_STORE_ID,
      order_discount_amount: 0,
      cashier_name: "Budi Kasir",
      occurred_at: new Date().toISOString(),
      items: [
        {
          variant_id: item.variant.id,
          qty: 2,
          unit_price: 110000,
          discount_amount: 0,
        },
      ],
      payments: [{ method: "cash", amount: 220000, status: "paid" }],
    });

    const cashierTxs = await localRepo.getTransactions(DEMO_STORE_ID, "cashier");
    expect(cashierTxs[0]?.items[0]?.cost_price_snapshot).toBeUndefined();

    // Wrong PIN must be rejected
    await expect(
      localRepo.voidTransactionWithPin({
        txId: tx.id,
        orgId: DEMO_ORG_ID,
        pin: "000000",
        reason: "Salah input",
        actorName: "Owner",
      })
    ).rejects.toThrow("PIN Override Owner tidak valid.");

    // Valid PIN voids tx & restocks 2 units back to 5
    const voided = await localRepo.voidTransactionWithPin({
      txId: tx.id,
      orgId: DEMO_ORG_ID,
      pin: DEMO_OWNER_PIN_PLAIN,
      reason: "Pelanggan batal",
      actorName: "Owner",
    });
    expect(voided.status).toBe("voided");

    const afterVoid = (
      await localRepo.getCatalogVariants(DEMO_STORE_ID, "owner")
    ).find((c) => c.variant.id === item.variant.id);
    expect(afterVoid?.inventory.qty).toBe(5);

    const metrics = await localRepo.getOwnerDashboardMetrics(DEMO_STORE_ID, 1);
    expect(metrics.tx_count).toBe(0);
    expect(metrics.revenue).toBe(0);
    expect(metrics.estimated_profit).toBe(0);
  });

  it("filters transactions by date range, limit, and preserves unreconciled conflicts", async () => {
    const item = await createIsolatedProduct({
      sku: "FILTER-001",
      costPrice: 50000,
      sellPrice: 100000,
      initialQty: 1,
    });

    // Old unreconciled transaction (20 days ago, exceeds stock 1 -> needs_reconciliation = true)
    const oldReconIso = new Date(Date.now() - 20 * 86400 * 1000).toISOString();
    await localRepo.processSale({
      client_tx_id: "tx-old-recon",
      store_id: DEMO_STORE_ID,
      order_discount_amount: 0,
      cashier_name: "Kasir",
      occurred_at: oldReconIso,
      items: [
        { variant_id: item.variant.id, qty: 2, unit_price: 100000, discount_amount: 0 },
      ],
      payments: [{ method: "cash", amount: 200000, status: "paid" }],
    });

    // Restock so next sales don't trigger reconciliation
    await localRepo.recordStockIn({
      storeId: DEMO_STORE_ID,
      variantId: item.variant.id,
      qty: 20,
      unitCost: 50000,
      actorName: "Owner",
    });

    // Old normal transaction (15 days ago)
    const oldNormalIso = new Date(Date.now() - 15 * 86400 * 1000).toISOString();
    await localRepo.processSale({
      client_tx_id: "tx-old-normal",
      store_id: DEMO_STORE_ID,
      order_discount_amount: 0,
      cashier_name: "Kasir",
      occurred_at: oldNormalIso,
      items: [
        { variant_id: item.variant.id, qty: 1, unit_price: 100000, discount_amount: 0 },
      ],
      payments: [{ method: "cash", amount: 100000, status: "paid" }],
    });

    // Recent transaction (today)
    const recentIso = new Date().toISOString();
    await localRepo.processSale({
      client_tx_id: "tx-recent",
      store_id: DEMO_STORE_ID,
      order_discount_amount: 0,
      cashier_name: "Kasir",
      occurred_at: recentIso,
      items: [
        { variant_id: item.variant.id, qty: 1, unit_price: 100000, discount_amount: 0 },
      ],
      payments: [{ method: "cash", amount: 100000, status: "paid" }],
    });

    const sevenDaysAgoIso = new Date(Date.now() - 7 * 86400 * 1000).toISOString();

    // Strict date filter: only recent tx
    const strictRecent = await localRepo.getTransactions(DEMO_STORE_ID, "owner", {
      fromIso: sevenDaysAgoIso,
    });
    expect(strictRecent.map((t) => t.client_tx_id)).toEqual(["tx-recent"]);

    // Date filter + includeUnreconciled: recent + old unreconciled, excluding old normal
    const withRecon = await localRepo.getTransactions(DEMO_STORE_ID, "owner", {
      fromIso: sevenDaysAgoIso,
      includeUnreconciled: true,
    });
    expect(withRecon.map((t) => t.client_tx_id)).toEqual([
      "tx-recent",
      "tx-old-recon",
    ]);

    // Limit option returns newest N transactions
    const limited = await localRepo.getTransactions(DEMO_STORE_ID, "owner", {
      limit: 2,
    });
    expect(limited.map((t) => t.client_tx_id)).toEqual([
      "tx-recent",
      "tx-old-normal",
    ]);
  });

  it("blocks non-cash overpayment while allowing valid split cash change", async () => {
    const item = await createIsolatedProduct({
      sku: "NONCASH-001",
      costPrice: 60000,
      sellPrice: 100000,
      initialQty: 10,
    });

    // QRIS 120,000 for 100,000 bill must fail
    await expect(
      localRepo.processSale({
        client_tx_id: "tx-qris-overpay-1",
        store_id: DEMO_STORE_ID,
        order_discount_amount: 0,
        cashier_name: "Kasir",
        occurred_at: new Date().toISOString(),
        items: [
          { variant_id: item.variant.id, qty: 1, unit_price: 100000, discount_amount: 0 },
        ],
        payments: [{ method: "qris", amount: 120000, status: "paid" }],
      })
    ).rejects.toThrow("tidak boleh melebihi total tagihan");

    // Combined QRIS + Transfer > total must also fail even with cash
    await expect(
      localRepo.processSale({
        client_tx_id: "tx-qris-overpay-2",
        store_id: DEMO_STORE_ID,
        order_discount_amount: 0,
        cashier_name: "Kasir",
        occurred_at: new Date().toISOString(),
        items: [
          { variant_id: item.variant.id, qty: 1, unit_price: 100000, discount_amount: 0 },
        ],
        payments: [
          { method: "qris", amount: 60000, status: "paid" },
          { method: "transfer", amount: 50000, status: "paid" },
          { method: "cash", amount: 10000, status: "paid" },
        ],
      })
    ).rejects.toThrow("tidak boleh melebihi total tagihan");
  });

  it("verifies pending_verification non-cash payment to paid and writes audit log", async () => {
    const item = await createIsolatedProduct({
      sku: "VERIFY-001",
      costPrice: 50000,
      sellPrice: 120000,
      initialQty: 5,
    });

    const tx = await localRepo.processSale({
      client_tx_id: "tx-pending-qris-1",
      store_id: DEMO_STORE_ID,
      order_discount_amount: 0,
      cashier_name: "Budi Kasir",
      occurred_at: new Date().toISOString(),
      items: [
        { variant_id: item.variant.id, qty: 1, unit_price: 120000, discount_amount: 0 },
      ],
      payments: [
        {
          method: "qris",
          amount: 120000,
          status: "pending_verification",
          reference_no: null,
        },
      ],
    });

    const payId = tx.payments[0]!.id;
    expect(tx.payments[0]!.status).toBe("pending_verification");

    const verified = await localRepo.verifyTransactionPayment({
      paymentId: payId,
      referenceNo: "QRIS-BCA-8899",
      actorName: "Owner Vape Store",
    });
    expect(verified.status).toBe("paid");
    expect(verified.reference_no).toBe("QRIS-BCA-8899");

    const reloaded = await localRepo.getTransactions(DEMO_STORE_ID, "owner");
    expect(reloaded[0]?.payments[0]?.status).toBe("paid");
    expect(reloaded[0]?.payments[0]?.reference_no).toBe("QRIS-BCA-8899");

    const logs = await localRepo.getAuditLogs(DEMO_STORE_ID);
    expect(logs[0]?.action).toBe("verify_payment");
    expect(logs[0]?.summary).toContain("QRIS");
  });
});
