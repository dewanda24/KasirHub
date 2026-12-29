import { ensureLocalSeeded, getLocalDB } from "@/lib/db/local-db";
import {
  computeStockStatus,
  generateId,
  generateReceiptNo,
  getStoreDayStartUtc,
  slugify,
} from "@/lib/format";
import { verifyPinHash } from "@/lib/pin";
import type {
  AttributeDefinition,
  AuditLog,
  CashDrawerMovement,
  CatalogVariantItem,
  Category,
  Customer,
  HeldCart,
  Organization,
  OwnerDashboardMetrics,
  Product,
  ProductVariant,
  PublicCatalogItem,
  SalePayload,
  Shift,
  StockMovement,
  StockMovementReason,
  Store,
  SyncQueueItem,
  Transaction,
  TransactionItem,
  TransactionPayment,
  TransactionQueryOptions,
  UserRole,
} from "@/lib/types";

export interface SaveProductInput {
  productId?: string;
  organization_id: string;
  category_id?: string | null;
  name: string;
  brand?: string | null;
  description?: string | null;
  image_url?: string | null;
  unit: string;
  is_active: boolean;
  variants: Array<{
    id?: string;
    sku: string;
    barcode?: string | null;
    variant_label: string;
    attributes: Record<string, string | number>;
    cost_price: number;
    sell_price: number;
    is_active: boolean;
    is_track_stock: boolean;
    initial_qty?: number;
    min_stock?: number;
  }>;
}

export const localRepo = {
  async init() {
    await ensureLocalSeeded();
  },

  async getOrganization(orgId: string): Promise<Organization | null> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    return (await db.organizations.get(orgId)) ?? null;
  },

  async getStores(orgId?: string): Promise<Store[]> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    if (orgId) {
      return db.stores.where("organization_id").equals(orgId).toArray();
    }
    return db.stores.toArray();
  },

  async getCategories(orgId: string): Promise<Category[]> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const rows = await db.categories
      .where("organization_id")
      .equals(orgId)
      .toArray();
    return rows.sort((a, b) => a.sort_order - b.sort_order);
  },

  async createCategory(orgId: string, name: string): Promise<Category> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const existing = await db.categories
      .where("organization_id")
      .equals(orgId)
      .count();
    const cat: Category = {
      id: generateId(),
      organization_id: orgId,
      name: name.trim(),
      slug: slugify(name),
      sort_order: existing + 1,
      is_active: true,
    };
    await db.categories.put(cat);
    return cat;
  },

  async getAttributes(orgId: string): Promise<AttributeDefinition[]> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const rows = await db.attribute_definitions
      .where("organization_id")
      .equals(orgId)
      .toArray();
    return rows.sort((a, b) => a.sort_order - b.sort_order);
  },

  /**
   * Lists joined product variants for a store.
   * Mirrors DB security rule: cashier role NEVER receives cost_price.
   */
  async getCatalogVariants(
    storeId: string,
    role: UserRole,
    includeInactive = false
  ): Promise<CatalogVariantItem[]> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const store = await db.stores.get(storeId);
    if (!store) return [];

    const [products, variants, categories, inventory] = await Promise.all([
      db.products.where("organization_id").equals(store.organization_id).toArray(),
      db.product_variants
        .where("organization_id")
        .equals(store.organization_id)
        .toArray(),
      db.categories.where("organization_id").equals(store.organization_id).toArray(),
      db.inventory.where("store_id").equals(storeId).toArray(),
    ]);

    const productMap = new Map(products.map((p) => [p.id, p]));
    const catMap = new Map(categories.map((c) => [c.id, c]));
    const invMap = new Map(inventory.map((i) => [i.variant_id, i]));

    const result: CatalogVariantItem[] = [];
    for (const v of variants) {
      const p = productMap.get(v.product_id);
      if (!p) continue;
      if (!includeInactive && (!p.is_active || !v.is_active)) continue;

      const inv = invMap.get(v.id) ?? {
        id: `virtual-${storeId}-${v.id}`,
        organization_id: store.organization_id,
        store_id: storeId,
        variant_id: v.id,
        qty: 0,
        min_stock: 5,
        updated_at: new Date().toISOString(),
      };

      const safeVariant: ProductVariant =
        role === "owner" ? v : { ...v, cost_price: undefined };

      result.push({
        product: p,
        variant: safeVariant,
        category: p.category_id ? catMap.get(p.category_id) ?? null : null,
        inventory: inv,
        effective_price: inv.price_override ?? v.sell_price,
        stock_status: computeStockStatus(inv.qty, inv.min_stock, v.is_track_stock),
      });
    }

    return result.sort((a, b) =>
      a.product.name.localeCompare(b.product.name, "id")
    );
  },

  /** Public catalog projection — NO cost_price & NO exact stock qty */
  async getPublicCatalog(storeId?: string): Promise<PublicCatalogItem[]> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const stores = await db.stores.toArray();
    const targetStore =
      (storeId ? stores.find((s) => s.id === storeId) : stores[0]) ?? stores[0];
    if (!targetStore) return [];

    const items = await this.getCatalogVariants(targetStore.id, "cashier", false);
    return items.map((item) => ({
      store_id: targetStore.id,
      store_name: targetStore.name,
      store_wa_number: targetStore.wa_number,
      store_address: targetStore.address,
      category_id: item.category?.id ?? null,
      category_name: item.category?.name ?? "Lainnya",
      category_slug: item.category?.slug ?? "lainnya",
      product_id: item.product.id,
      product_name: item.product.name,
      brand: item.product.brand,
      description: item.product.description,
      image_url: item.product.image_url,
      unit: item.product.unit,
      variant_id: item.variant.id,
      sku: item.variant.sku,
      variant_label: item.variant.variant_label,
      attributes: item.variant.attributes,
      display_price: item.effective_price,
      stock_status: item.stock_status,
    }));
  },

  async saveProduct(
    input: SaveProductInput,
    storeId: string
  ): Promise<Product> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const now = new Date().toISOString();
    const productId = input.productId ?? generateId();
    const existing = input.productId
      ? await db.products.get(input.productId)
      : undefined;

    const product: Product = {
      id: productId,
      organization_id: input.organization_id,
      category_id: input.category_id || null,
      name: input.name.trim(),
      brand: input.brand?.trim() || null,
      description: input.description?.trim() || null,
      image_url: input.image_url ?? existing?.image_url ?? null,
      unit: input.unit.trim() || "pcs",
      is_active: input.is_active,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };

    await db.transaction(
      "rw",
      [db.products, db.product_variants, db.inventory, db.stock_movements],
      async () => {
        await db.products.put(product);

        for (const vInput of input.variants) {
          const variantId = vInput.id ?? generateId();
          const existingVar = vInput.id
            ? await db.product_variants.get(vInput.id)
            : undefined;

          const variant: ProductVariant = {
            id: variantId,
            organization_id: input.organization_id,
            product_id: productId,
            sku: vInput.sku.trim().toUpperCase(),
            barcode: vInput.barcode?.trim() || null,
            variant_label: vInput.variant_label.trim() || "Standar",
            attributes: vInput.attributes,
            cost_price: Math.max(0, Number(vInput.cost_price) || 0),
            sell_price: Math.max(0, Number(vInput.sell_price) || 0),
            is_active: vInput.is_active,
            is_track_stock: vInput.is_track_stock,
            created_at: existingVar?.created_at ?? now,
            updated_at: now,
          };
          await db.product_variants.put(variant);

          const existingInv = await db.inventory
            .where("[store_id+variant_id]")
            .equals([storeId, variantId])
            .first();

          if (!existingInv) {
            const initQty = Math.max(0, Number(vInput.initial_qty) || 0);
            await db.inventory.put({
              id: generateId(),
              organization_id: input.organization_id,
              store_id: storeId,
              variant_id: variantId,
              qty: initQty,
              min_stock: Math.max(0, Number(vInput.min_stock) || 5),
              updated_at: now,
            });
            if (initQty > 0) {
              await db.stock_movements.put({
                id: generateId(),
                organization_id: input.organization_id,
                store_id: storeId,
                variant_id: variantId,
                reason: "pembelian",
                qty_delta: initQty,
                qty_before: 0,
                qty_after: initQty,
                unit_cost: variant.cost_price ?? 0,
                reference_no: "INIT",
                note: "Stok awal produk baru",
                actor_name: "Owner",
                created_at: now,
              });
            }
          } else if (vInput.min_stock !== undefined) {
            await db.inventory.update(existingInv.id, {
              min_stock: Math.max(0, Number(vInput.min_stock)),
              updated_at: now,
            });
          }
        }
      }
    );

    return product;
  },

  async verifyOwnerPin(orgId: string, pin: string): Promise<boolean> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const org = await db.organizations.get(orgId);
    if (!org) return false;
    return verifyPinHash(pin, org.owner_pin_hash);
  },

  /** Stock In with automatic Weighted Average Cost (WAC) recalculation */
  async recordStockIn(params: {
    storeId: string;
    variantId: string;
    qty: number;
    unitCost: number;
    referenceNo?: string;
    note?: string;
    actorName: string;
  }): Promise<{ qty_after: number; previous_wac: number; new_wac: number }> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const now = new Date().toISOString();

    if (params.qty <= 0) throw new Error("Jumlah stok masuk harus lebih dari 0.");
    if (params.unitCost < 0) throw new Error("Harga beli tidak boleh negatif.");

    return db.transaction(
      "rw",
      [db.product_variants, db.inventory, db.stock_movements, db.stores],
      async () => {
        const store = await db.stores.get(params.storeId);
        const variant = await db.product_variants.get(params.variantId);
        if (!store || !variant) throw new Error("Toko atau varian tidak ditemukan.");

        const allInv = await db.inventory
          .where("variant_id")
          .equals(params.variantId)
          .toArray();
        const totalQtyBefore = allInv.reduce(
          (sum, row) => sum + Math.max(0, row.qty),
          0
        );
        const prevWac = variant.cost_price ?? 0;
        const newWac =
          totalQtyBefore + params.qty > 0
            ? Math.round(
                (totalQtyBefore * prevWac + params.qty * params.unitCost) /
                  (totalQtyBefore + params.qty)
              )
            : params.unitCost;

        await db.product_variants.update(variant.id, {
          cost_price: newWac,
          updated_at: now,
        });

        let storeInv = allInv.find((i) => i.store_id === params.storeId);
        const qtyBefore = storeInv?.qty ?? 0;
        const qtyAfter = Number((qtyBefore + params.qty).toFixed(3));

        if (!storeInv) {
          storeInv = {
            id: generateId(),
            organization_id: store.organization_id,
            store_id: store.id,
            variant_id: variant.id,
            qty: qtyAfter,
            min_stock: 5,
            updated_at: now,
          };
          await db.inventory.put(storeInv);
        } else {
          await db.inventory.update(storeInv.id, {
            qty: qtyAfter,
            updated_at: now,
          });
        }

        await db.stock_movements.put({
          id: generateId(),
          organization_id: store.organization_id,
          store_id: store.id,
          variant_id: variant.id,
          reason: "pembelian",
          qty_delta: params.qty,
          qty_before: qtyBefore,
          qty_after: qtyAfter,
          unit_cost: params.unitCost,
          reference_no: params.referenceNo?.trim() || null,
          note: params.note?.trim() || null,
          actor_name: params.actorName,
          created_at: now,
        });

        return { qty_after: qtyAfter, previous_wac: prevWac, new_wac: newWac };
      }
    );
  },

  async recordStockAdjustment(params: {
    storeId: string;
    variantId: string;
    qtyDelta: number;
    reason: StockMovementReason;
    note?: string;
    actorName: string;
    pinVerified?: boolean;
  }): Promise<{ qty_after: number }> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const now = new Date().toISOString();

    return db.transaction(
      "rw",
      [db.stores, db.product_variants, db.inventory, db.stock_movements, db.audit_logs],
      async () => {
        const store = await db.stores.get(params.storeId);
        const variant = await db.product_variants.get(params.variantId);
        if (!store || !variant) throw new Error("Data tidak ditemukan.");

        let inv = await db.inventory
          .where("[store_id+variant_id]")
          .equals([params.storeId, params.variantId])
          .first();

        const qtyBefore = inv?.qty ?? 0;
        const qtyAfter = Number((qtyBefore + params.qtyDelta).toFixed(3));

        if (!inv) {
          inv = {
            id: generateId(),
            organization_id: store.organization_id,
            store_id: store.id,
            variant_id: variant.id,
            qty: qtyAfter,
            min_stock: 5,
            updated_at: now,
          };
          await db.inventory.put(inv);
        } else {
          await db.inventory.update(inv.id, { qty: qtyAfter, updated_at: now });
        }

        await db.stock_movements.put({
          id: generateId(),
          organization_id: store.organization_id,
          store_id: store.id,
          variant_id: variant.id,
          reason: params.reason,
          qty_delta: params.qtyDelta,
          qty_before: qtyBefore,
          qty_after: qtyAfter,
          unit_cost: variant.cost_price ?? 0,
          note: params.note?.trim() || null,
          actor_name: params.actorName,
          created_at: now,
        });

        await db.audit_logs.put({
          id: generateId(),
          organization_id: store.organization_id,
          store_id: store.id,
          action: "stock_adjustment",
          entity_type: "product_variant",
          entity_id: variant.id,
          summary: `Penyesuaian stok (${params.reason}): ${params.qtyDelta > 0 ? "+" : ""}${params.qtyDelta} pada ${variant.variant_label}`,
          metadata: {
            reason: params.reason,
            qty_delta: params.qtyDelta,
            note: params.note ?? null,
          },
          pin_verified: Boolean(params.pinVerified),
          actor_name: params.actorName,
          created_at: now,
        });

        return { qty_after: qtyAfter };
      }
    );
  },

  async getStockMovements(
    storeId: string,
    variantId?: string
  ): Promise<StockMovement[]> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    let rows = await db.stock_movements
      .where("store_id")
      .equals(storeId)
      .toArray();
    if (variantId) {
      rows = rows.filter((r) => r.variant_id === variantId);
    }
    return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  },

  // ---------------- Customers ----------------
  async getCustomers(orgId: string): Promise<Customer[]> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const rows = await db.customers
      .where("organization_id")
      .equals(orgId)
      .toArray();
    return rows.sort((a, b) => a.name.localeCompare(b.name, "id"));
  },

  async createCustomer(
    orgId: string,
    data: { name: string; wa_number?: string; note?: string }
  ): Promise<Customer> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const customer: Customer = {
      id: generateId(),
      organization_id: orgId,
      name: data.name.trim(),
      wa_number: data.wa_number?.trim() || null,
      note: data.note?.trim() || null,
      created_at: new Date().toISOString(),
    };
    await db.customers.put(customer);
    return customer;
  },

  // ---------------- Held Carts ----------------
  async getHeldCarts(): Promise<HeldCart[]> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const rows = await db.held_carts.toArray();
    return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  },

  async saveHeldCart(cart: HeldCart): Promise<void> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    await db.held_carts.put(cart);
  },

  async deleteHeldCart(id: string): Promise<void> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    await db.held_carts.delete(id);
  },

  // ---------------- Shifts & Cash Drawer ----------------
  async getActiveShift(storeId: string): Promise<Shift | null> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const open = await db.shifts
      .where("store_id")
      .equals(storeId)
      .filter((s) => s.status === "open")
      .first();
    return open ?? null;
  },

  async openShift(params: {
    orgId: string;
    storeId: string;
    cashierName: string;
    openingCash: number;
  }): Promise<Shift> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const shift: Shift = {
      id: generateId(),
      organization_id: params.orgId,
      store_id: params.storeId,
      cashier_name: params.cashierName,
      status: "open",
      opening_cash: Math.max(0, params.openingCash),
      opened_at: new Date().toISOString(),
    };
    await db.shifts.put(shift);
    return shift;
  },

  async getShiftMovements(shiftId: string): Promise<CashDrawerMovement[]> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const rows = await db.cash_drawer_movements
      .where("shift_id")
      .equals(shiftId)
      .toArray();
    return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  },

  async addCashDrawerMovement(params: {
    orgId: string;
    storeId: string;
    shiftId: string;
    type: "in" | "out";
    amount: number;
    reason: string;
    actorName: string;
  }): Promise<CashDrawerMovement> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const now = new Date().toISOString();
    const mov: CashDrawerMovement = {
      id: generateId(),
      organization_id: params.orgId,
      store_id: params.storeId,
      shift_id: params.shiftId,
      type: params.type,
      amount: Math.max(0, params.amount),
      reason: params.reason.trim(),
      actor_name: params.actorName,
      created_at: now,
    };
    await db.cash_drawer_movements.put(mov);

    if (params.type === "out") {
      await db.audit_logs.put({
        id: generateId(),
        organization_id: params.orgId,
        store_id: params.storeId,
        action: "cash_out",
        entity_type: "shift",
        entity_id: params.shiftId,
        summary: `Kas keluar operasional Rp ${params.amount.toLocaleString("id-ID")} — ${mov.reason}`,
        metadata: { amount: params.amount, reason: mov.reason },
        pin_verified: false,
        actor_name: params.actorName,
        created_at: now,
      });
    }
    return mov;
  },

  async computeExpectedCash(shiftId: string): Promise<{
    openingCash: number;
    cashSales: number;
    cashIn: number;
    cashOut: number;
    expectedCash: number;
  }> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const shift = await db.shifts.get(shiftId);
    if (!shift) {
      return { openingCash: 0, cashSales: 0, cashIn: 0, cashOut: 0, expectedCash: 0 };
    }
    const [txs, movs] = await Promise.all([
      db.transactions
        .where("store_id")
        .equals(shift.store_id)
        .filter((t) => t.shift_id === shiftId && t.status === "completed")
        .toArray(),
      db.cash_drawer_movements.where("shift_id").equals(shiftId).toArray(),
    ]);

    const cashSales = txs.reduce((sum, tx) => {
      let remChange = tx.change_amount;
      let netCash = 0;
      for (const p of tx.payments) {
        if (p.method !== "cash") continue;
        const deduct = Math.min(p.amount, remChange);
        netCash += p.amount - deduct;
        remChange -= deduct;
      }
      return sum + netCash;
    }, 0);

    const cashIn = movs
      .filter((m) => m.type === "in")
      .reduce((s, m) => s + m.amount, 0);
    const cashOut = movs
      .filter((m) => m.type === "out")
      .reduce((s, m) => s + m.amount, 0);

    return {
      openingCash: shift.opening_cash,
      cashSales,
      cashIn,
      cashOut,
      expectedCash: shift.opening_cash + cashSales + cashIn - cashOut,
    };
  },

  async closeShift(params: {
    shiftId: string;
    actualCash: number;
    note?: string;
    actorName: string;
  }): Promise<Shift> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const shift = await db.shifts.get(params.shiftId);
    if (!shift) throw new Error("Shift tidak ditemukan.");

    const calc = await this.computeExpectedCash(params.shiftId);
    const diff = params.actualCash - calc.expectedCash;
    const now = new Date().toISOString();

    const updated: Shift = {
      ...shift,
      status: "closed",
      expected_cash: calc.expectedCash,
      actual_cash: params.actualCash,
      cash_difference: diff,
      note: params.note?.trim() || null,
      closed_at: now,
    };
    await db.shifts.put(updated);

    if (diff !== 0) {
      await db.audit_logs.put({
        id: generateId(),
        organization_id: shift.organization_id,
        store_id: shift.store_id,
        action: "shift_cash_difference",
        entity_type: "shift",
        entity_id: shift.id,
        summary: `Selisih kas tutup shift: ${diff > 0 ? "+" : ""}Rp ${diff.toLocaleString("id-ID")}`,
        metadata: {
          expected: calc.expectedCash,
          actual: params.actualCash,
          difference: diff,
        },
        pin_verified: false,
        actor_name: params.actorName,
        created_at: now,
      });
    }
    return updated;
  },

  // ---------------- Transactions (Idempotent Offline-First) ----------------
  async processSale(
    payload: SalePayload,
    options?: { queueIfOffline?: boolean; syncState?: "synced" | "pending" }
  ): Promise<Transaction> {
    await ensureLocalSeeded();
    const db = getLocalDB();

    // Idempotency check
    const existing = await db.transactions
      .where("client_tx_id")
      .equals(payload.client_tx_id)
      .first();
    if (existing) return existing;

    const now = new Date().toISOString();

    return db.transaction(
      "rw",
      [
        db.stores,
        db.products,
        db.product_variants,
        db.inventory,
        db.stock_movements,
        db.transactions,
        db.audit_logs,
        db.sync_queue,
        db.organizations,
      ],
      async () => {
        const store = await db.stores.get(payload.store_id);
        if (!store) throw new Error("Cabang tidak ditemukan.");
        const org = await db.organizations.get(store.organization_id);

        const txId = generateId();
        const receiptNo = generateReceiptNo(payload.client_tx_id, store.timezone);
        let subtotal = 0;
        let itemDiscountTotal = 0;
        let needsRecon = false;
        const reconNotes: string[] = [];

        const txItems: TransactionItem[] = [];

        for (const item of payload.items) {
          const variant = await db.product_variants.get(item.variant_id);
          if (!variant) throw new Error("Varian produk tidak ditemukan.");
          const product = await db.products.get(variant.product_id);
          const productName = product?.name ?? variant.sku;

          const lineSub = Math.round(item.unit_price * item.qty);
          const lineTotal = Math.max(0, lineSub - item.discount_amount);
          subtotal += lineSub;
          itemDiscountTotal += item.discount_amount;

          txItems.push({
            id: generateId(),
            transaction_id: txId,
            product_id: variant.product_id,
            variant_id: variant.id,
            product_name_snapshot: productName,
            variant_label_snapshot: variant.variant_label,
            attributes_snapshot: variant.attributes,
            qty: item.qty,
            unit_price_snapshot: item.unit_price,
            cost_price_snapshot: variant.cost_price ?? 0,
            discount_amount: item.discount_amount,
            line_total: lineTotal,
          });

          if (variant.is_track_stock) {
            let inv = await db.inventory
              .where("[store_id+variant_id]")
              .equals([store.id, variant.id])
              .first();
            const qtyBefore = inv?.qty ?? 0;
            const qtyAfter = Number((qtyBefore - item.qty).toFixed(3));

            if (!inv) {
              inv = {
                id: generateId(),
                organization_id: store.organization_id,
                store_id: store.id,
                variant_id: variant.id,
                qty: qtyAfter,
                min_stock: 5,
                updated_at: now,
              };
              await db.inventory.put(inv);
            } else {
              await db.inventory.update(inv.id, {
                qty: qtyAfter,
                updated_at: now,
              });
            }

            if (qtyAfter < 0) {
              needsRecon = true;
              reconNotes.push(
                `Stok minus ${productName} (${variant.variant_label}): ${qtyBefore} → ${qtyAfter}`
              );
            }

            await db.stock_movements.put({
              id: generateId(),
              organization_id: store.organization_id,
              store_id: store.id,
              variant_id: variant.id,
              reason: "penjualan",
              qty_delta: -item.qty,
              qty_before: qtyBefore,
              qty_after: qtyAfter,
              unit_cost: variant.cost_price ?? 0,
              reference_no: receiptNo,
              note:
                options?.syncState === "pending"
                  ? "Penjualan POS (Offline Queue)"
                  : "Penjualan POS",
              actor_name: payload.cashier_name,
              created_at: now,
            });
          }
        }

        const total = Math.max(
          0,
          subtotal -
            itemDiscountTotal -
            payload.order_discount_amount +
            (payload.tax_amount ?? 0) +
            (payload.rounding_amount ?? 0)
        );
        const nonCashPaid = payload.payments
          .filter((p) => p.method !== "cash")
          .reduce((s, p) => s + p.amount, 0);
        if (nonCashPaid > total) {
          throw new Error(
            "Total pembayaran non-tunai (QRIS/Transfer) tidak boleh melebihi total tagihan."
          );
        }
        const totalPaid = payload.payments.reduce((s, p) => s + p.amount, 0);
        if (totalPaid < total) {
          throw new Error("Total bayar kurang dari total tagihan.");
        }
        const changeAmount = Math.max(0, totalPaid - total);

        const payments: TransactionPayment[] = payload.payments.map((p) => ({
          id: generateId(),
          transaction_id: txId,
          method: p.method,
          amount: p.amount,
          status: p.status,
          reference_no: p.reference_no ?? null,
        }));

        const tx: Transaction = {
          id: txId,
          organization_id: store.organization_id,
          store_id: store.id,
          shift_id: payload.shift_id ?? null,
          customer_id: payload.customer_id ?? null,
          customer_name_snapshot: payload.customer_name ?? null,
          customer_wa_snapshot: payload.customer_wa ?? null,
          receipt_no: receiptNo,
          client_tx_id: payload.client_tx_id,
          status: "completed",
          subtotal,
          item_discount_total: itemDiscountTotal,
          order_discount_amount: payload.order_discount_amount,
          tax_amount: payload.tax_amount ?? 0,
          rounding_amount: payload.rounding_amount ?? 0,
          total,
          total_paid: totalPaid,
          change_amount: changeAmount,
          cashier_name: payload.cashier_name,
          needs_reconciliation: needsRecon,
          reconciliation_note: reconNotes.length ? reconNotes.join("; ") : null,
          note: payload.note ?? null,
          occurred_at: payload.occurred_at,
          synced_at: options?.syncState === "pending" ? null : now,
          sync_state: options?.syncState ?? "synced",
          items: txItems,
          payments,
        };

        await db.transactions.put(tx);

        const threshold = org?.discount_pin_threshold_pct ?? 10;
        const totalDisc = itemDiscountTotal + payload.order_discount_amount;
        if (subtotal > 0 && (totalDisc / subtotal) * 100 > threshold) {
          await db.audit_logs.put({
            id: generateId(),
            organization_id: store.organization_id,
            store_id: store.id,
            action: "large_discount",
            entity_type: "transaction",
            entity_id: tx.id,
            summary: `Diskon besar Rp ${totalDisc.toLocaleString("id-ID")} pada nota ${receiptNo}`,
            metadata: { receipt_no: receiptNo, discount: totalDisc, subtotal },
            pin_verified: Boolean(payload.pin_override),
            actor_name: payload.cashier_name,
            created_at: now,
          });
        }

        if (options?.queueIfOffline) {
          await db.sync_queue.add({
            client_tx_id: payload.client_tx_id,
            payload,
            status: "pending",
            attempts: 0,
            created_at: now,
          });
        }

        return tx;
      }
    );
  },

  async voidTransactionWithPin(params: {
    txId: string;
    orgId: string;
    pin: string;
    reason: string;
    actorName: string;
  }): Promise<Transaction> {
    await ensureLocalSeeded();
    const ok = await this.verifyOwnerPin(params.orgId, params.pin);
    if (!ok) throw new Error("PIN Override Owner tidak valid.");

    const db = getLocalDB();
    const now = new Date().toISOString();

    return db.transaction(
      "rw",
      [
        db.transactions,
        db.product_variants,
        db.inventory,
        db.stock_movements,
        db.audit_logs,
      ],
      async () => {
        const tx = await db.transactions.get(params.txId);
        if (!tx) throw new Error("Transaksi tidak ditemukan.");
        if (tx.status === "voided") {
          throw new Error("Transaksi sudah dibatalkan sebelumnya.");
        }

        const updated: Transaction = {
          ...tx,
          status: "voided",
          void_reason: params.reason.trim() || "Void transaksi",
          voided_at: now,
          voided_by: params.actorName,
        };
        await db.transactions.put(updated);

        for (const item of tx.items) {
          if (!item.variant_id) continue;
          const variant = await db.product_variants.get(item.variant_id);
          if (variant && !variant.is_track_stock) continue;

          const inv = await db.inventory
            .where("[store_id+variant_id]")
            .equals([tx.store_id, item.variant_id])
            .first();
          if (inv) {
            const qtyAfter = Number((inv.qty + item.qty).toFixed(3));
            await db.inventory.update(inv.id, { qty: qtyAfter, updated_at: now });
            await db.stock_movements.put({
              id: generateId(),
              organization_id: tx.organization_id,
              store_id: tx.store_id,
              variant_id: item.variant_id,
              reason: "void_restock",
              qty_delta: item.qty,
              qty_before: inv.qty,
              qty_after: qtyAfter,
              unit_cost: item.cost_price_snapshot ?? 0,
              reference_no: tx.receipt_no,
              note: updated.void_reason,
              actor_name: `${params.actorName} (PIN)`,
              created_at: now,
            });
          }
        }

        await db.audit_logs.put({
          id: generateId(),
          organization_id: tx.organization_id,
          store_id: tx.store_id,
          action: "void_transaction",
          entity_type: "transaction",
          entity_id: tx.id,
          summary: `Void nota ${tx.receipt_no} — ${updated.void_reason}`,
          metadata: { receipt_no: tx.receipt_no, total: tx.total },
          pin_verified: true,
          actor_name: params.actorName,
          created_at: now,
        });

        return updated;
      }
    );
  },

  async resolveReconciliation(txId: string, actorName: string): Promise<void> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const tx = await db.transactions.get(txId);
    if (!tx) return;
    await db.transactions.update(txId, {
      needs_reconciliation: false,
      reconciliation_note: `Selesai direkonsiliasi oleh ${actorName}`,
    });
    await db.audit_logs.put({
      id: generateId(),
      organization_id: tx.organization_id,
      store_id: tx.store_id,
      action: "resolve_reconciliation",
      entity_type: "transaction",
      entity_id: tx.id,
      summary: `Rekonsiliasi konflik sync nota ${tx.receipt_no} ditandai selesai`,
      metadata: { receipt_no: tx.receipt_no },
      pin_verified: false,
      actor_name: actorName,
      created_at: new Date().toISOString(),
    });
  },

  async verifyTransactionPayment(params: {
    paymentId: string;
    referenceNo?: string | null;
    actorName: string;
  }): Promise<{ id: string; status: "paid"; reference_no: string | null }> {
    await ensureLocalSeeded();
    const db = getLocalDB();

    return db.transaction("rw", [db.transactions, db.audit_logs], async () => {
      const allTxs = await db.transactions.toArray();
      const targetTx = allTxs.find((tx) =>
        tx.payments.some((p) => p.id === params.paymentId)
      );
      if (!targetTx) {
        throw new Error("Data pembayaran tidak ditemukan.");
      }
      if (targetTx.status === "voided") {
        throw new Error(
          "Transaksi sudah dibatalkan (void) dan tidak dapat diverifikasi."
        );
      }

      const targetPay = targetTx.payments.find(
        (p) => p.id === params.paymentId
      )!;
      const nextRef =
        params.referenceNo?.trim() || targetPay.reference_no || null;

      if (targetPay.status === "paid") {
        return { id: targetPay.id, status: "paid" as const, reference_no: nextRef };
      }

      const updatedPayments = targetTx.payments.map((p) =>
        p.id === params.paymentId
          ? { ...p, status: "paid" as const, reference_no: nextRef }
          : p
      );

      await db.transactions.update(targetTx.id, { payments: updatedPayments });
      await db.audit_logs.put({
        id: generateId(),
        organization_id: targetTx.organization_id,
        store_id: targetTx.store_id,
        action: "verify_payment",
        entity_type: "transaction_payment",
        entity_id: targetPay.id,
        summary: `Verifikasi pembayaran ${targetPay.method.toUpperCase()} Rp ${targetPay.amount.toLocaleString("id-ID")} pada nota ${targetTx.receipt_no}`,
        metadata: {
          receipt_no: targetTx.receipt_no,
          method: targetPay.method,
          amount: targetPay.amount,
          reference_no: nextRef,
        },
        pin_verified: false,
        actor_name: params.actorName,
        created_at: new Date().toISOString(),
      });

      return { id: targetPay.id, status: "paid" as const, reference_no: nextRef };
    });
  },

  async getTransactions(
    storeId: string,
    role: UserRole,
    options?: TransactionQueryOptions
  ): Promise<Transaction[]> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    let rows = await db.transactions
      .where("store_id")
      .equals(storeId)
      .toArray();

    const fromMs = options?.fromIso ? new Date(options.fromIso).getTime() : null;
    const toMs = options?.toIso ? new Date(options.toIso).getTime() : null;

    if (fromMs !== null || toMs !== null) {
      rows = rows.filter((tx) => {
        if (options?.includeUnreconciled && tx.needs_reconciliation) {
          return true;
        }
        const ts = new Date(tx.occurred_at).getTime();
        if (fromMs !== null && ts < fromMs) return false;
        if (toMs !== null && ts > toMs) return false;
        return true;
      });
    }

    rows.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));

    if (options?.limit && options.limit > 0) {
      rows = rows.slice(0, options.limit);
    }

    if (role === "owner") return rows;
    // Strip cost_price_snapshot for cashier
    return rows.map((tx) => ({
      ...tx,
      items: tx.items.map((it) => ({ ...it, cost_price_snapshot: undefined })),
    }));
  },

  async getAuditLogs(storeId: string): Promise<AuditLog[]> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const rows = await db.audit_logs
      .where("store_id")
      .equals(storeId)
      .toArray();
    return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  },

  async getOwnerDashboardMetrics(
    storeId: string,
    days = 1
  ): Promise<OwnerDashboardMetrics> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const store = await db.stores.get(storeId);
    const tz = store?.timezone ?? "Asia/Jakarta";
    const start = getStoreDayStartUtc(tz, Math.max(1, days) - 1);

    const [txs, invRows, variants] = await Promise.all([
      db.transactions.where("store_id").equals(storeId).toArray(),
      db.inventory.where("store_id").equals(storeId).toArray(),
      store
        ? db.product_variants
            .where("organization_id")
            .equals(store.organization_id)
            .toArray()
        : Promise.resolve([]),
    ]);

    const periodTxs = txs.filter(
      (t) => t.status === "completed" && new Date(t.occurred_at) >= start
    );

    const revenue = periodTxs.reduce((s, t) => s + t.total, 0);
    const estimatedProfit = periodTxs.reduce((s, t) => {
      const txProfit = t.items.reduce(
        (is, it) =>
          is + (it.line_total - (it.cost_price_snapshot ?? 0) * it.qty),
        0
      );
      return s + txProfit - t.order_discount_amount;
    }, 0);

    const activeTrackMap = new Map(
      variants.map((v) => [v.id, v.is_active && v.is_track_stock])
    );
    const lowStockCount = invRows.filter(
      (i) => activeTrackMap.get(i.variant_id) && i.qty <= i.min_stock
    ).length;

    const reconCount = txs.filter((t) => t.needs_reconciliation).length;

    const agg = new Map<
      string,
      { product_name: string; variant_label: string; qty_sold: number; revenue: number }
    >();
    for (const tx of periodTxs) {
      for (const it of tx.items) {
        const key = `${it.product_name_snapshot}||${it.variant_label_snapshot}`;
        const prev = agg.get(key) ?? {
          product_name: it.product_name_snapshot,
          variant_label: it.variant_label_snapshot,
          qty_sold: 0,
          revenue: 0,
        };
        prev.qty_sold += it.qty;
        prev.revenue += it.line_total;
        agg.set(key, prev);
      }
    }

    const topProducts = Array.from(agg.values())
      .sort((a, b) => b.qty_sold - a.qty_sold)
      .slice(0, 5);

    return {
      timezone: tz,
      revenue,
      estimated_profit: estimatedProfit,
      tx_count: periodTxs.length,
      reconciliation_count: reconCount,
      low_stock_count: lowStockCount,
      top_products: topProducts,
    };
  },

  // ---------------- Sync Queue ----------------
  async getSyncQueue(): Promise<SyncQueueItem[]> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    return db.sync_queue.toArray();
  },

  async flushDemoSyncQueue(): Promise<number> {
    await ensureLocalSeeded();
    const db = getLocalDB();
    const pending = await db.sync_queue.toArray();
    if (pending.length === 0) return 0;

    const now = new Date().toISOString();
    let count = 0;
    for (const item of pending) {
      const tx = await db.transactions
        .where("client_tx_id")
        .equals(item.client_tx_id)
        .first();
      if (tx) {
        await db.transactions.update(tx.id, {
          sync_state: "synced",
          synced_at: now,
        });
      }
      if (item.id !== undefined) {
        await db.sync_queue.delete(item.id);
      }
      count++;
    }
    return count;
  },
};
