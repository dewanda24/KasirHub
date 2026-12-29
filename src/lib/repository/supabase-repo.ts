import { getSupabaseClient } from "@/lib/supabase/client";
import { getLocalDB } from "@/lib/db/local-db";
import {
  computeStockStatus,
  generateId,
  slugify,
} from "@/lib/format";
import type {
  AttributeDefinition,
  AuditLog,
  CashDrawerMovement,
  CatalogVariantItem,
  Category,
  Customer,
  InventoryRecord,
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
  Transaction,
  TransactionItem,
  TransactionPayment,
  TransactionQueryOptions,
  UserRole,
} from "@/lib/types";
import type { SaveProductInput } from "./local-repo";

function requireClient() {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Supabase belum dikonfigurasi.");
  return supabase;
}

async function uploadWebpIfDataUrl(
  dataUrl: string | null | undefined,
  orgId: string,
  productId: string
): Promise<string | null> {
  if (!dataUrl) return null;
  if (!dataUrl.startsWith("data:")) return dataUrl;
  const supabase = requireClient();
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  const path = `${orgId}/${productId}-${Date.now()}.webp`;
  const { error } = await supabase.storage
    .from("product-images")
    .upload(path, blob, { contentType: "image/webp", upsert: true });
  if (error) return dataUrl; // keep inline fallback if storage policy blocks
  const { data } = supabase.storage.from("product-images").getPublicUrl(path);
  return data.publicUrl;
}

export const supabaseRepo = {
  async getOrganization(orgId: string): Promise<Organization | null> {
    const supabase = requireClient();
    const { data, error } = await supabase
      .from("organizations")
      .select("id, name, slug, discount_pin_threshold_pct")
      .eq("id", orgId)
      .maybeSingle();
    if (error) throw error;
    if (data) {
      try {
        await getLocalDB().organizations.put(data as Organization);
      } catch {
        // ignore cache errors
      }
    }
    return data as Organization | null;
  },

  async getStores(orgId: string): Promise<Store[]> {
    const supabase = requireClient();
    const { data, error } = await supabase
      .from("stores")
      .select("id, organization_id, name, code, address, phone, wa_number, timezone, is_active")
      .eq("organization_id", orgId)
      .order("code", { ascending: true });
    if (error) throw error;
    const rows = (data ?? []) as Store[];
    if (rows.length > 0) {
      try {
        await getLocalDB().stores.bulkPut(rows);
      } catch {
        // ignore cache errors
      }
    }
    return rows;
  },

  async getCategories(orgId: string): Promise<Category[]> {
    const supabase = requireClient();
    const { data, error } = await supabase
      .from("categories")
      .select("*")
      .eq("organization_id", orgId)
      .order("sort_order", { ascending: true });
    if (error) throw error;
    return (data ?? []) as Category[];
  },

  async createCategory(orgId: string, name: string): Promise<Category> {
    const supabase = requireClient();
    const { data, error } = await supabase
      .from("categories")
      .insert({
        organization_id: orgId,
        name: name.trim(),
        slug: slugify(name),
        sort_order: 99,
        is_active: true,
      })
      .select("*")
      .single();
    if (error) throw error;
    return data as Category;
  },

  async getAttributes(orgId: string): Promise<AttributeDefinition[]> {
    const supabase = requireClient();
    const { data, error } = await supabase
      .from("attribute_definitions")
      .select("*")
      .eq("organization_id", orgId)
      .order("sort_order", { ascending: true });
    if (error) throw error;
    return (data ?? []).map((r) => ({
      ...r,
      options: Array.isArray(r.options) ? r.options : [],
    })) as AttributeDefinition[];
  },

  async getCatalogVariants(
    storeId: string,
    role: UserRole,
    includeInactive = false
  ): Promise<CatalogVariantItem[]> {
    const supabase = requireClient();
    const { data: store, error: storeErr } = await supabase
      .from("stores")
      .select("id, organization_id")
      .eq("id", storeId)
      .single();
    if (storeErr || !store) return [];

    // Owner reads from owner_product_variants (includes cost_price).
    // Cashier reads only allowed columns from product_variants (DB blocks cost_price).
    const variantsQuery =
      role === "owner"
        ? supabase
            .from("owner_product_variants")
            .select(
              "id, organization_id, product_id, sku, barcode, variant_label, attributes, cost_price, sell_price, is_active, is_track_stock, created_at, updated_at"
            )
            .eq("organization_id", store.organization_id)
        : supabase
            .from("product_variants")
            .select(
              "id, organization_id, product_id, sku, barcode, variant_label, attributes, sell_price, is_active, is_track_stock, created_at, updated_at"
            )
            .eq("organization_id", store.organization_id);

    const [prodRes, varRes, catRes, invRes] = await Promise.all([
      supabase
        .from("products")
        .select("*")
        .eq("organization_id", store.organization_id),
      variantsQuery,
      supabase
        .from("categories")
        .select("*")
        .eq("organization_id", store.organization_id),
      supabase.from("inventory").select("*").eq("store_id", storeId),
    ]);

    if (prodRes.error) throw prodRes.error;
    if (varRes.error) throw varRes.error;
    if (catRes.error) throw catRes.error;
    if (invRes.error) throw invRes.error;

    const products = (prodRes.data ?? []) as Product[];
    const variants = (varRes.data ?? []) as ProductVariant[];
    const categories = (catRes.data ?? []) as Category[];
    const inventory = (invRes.data ?? []) as InventoryRecord[];

    const prodMap = new Map(products.map((p) => [p.id, p]));
    const catMap = new Map(categories.map((c) => [c.id, c]));
    const invMap = new Map(inventory.map((i) => [i.variant_id, i]));

    // Refresh offline Dexie cache silently for offline POS readiness.
    // Strictly strip cost_price when caching for non-owner roles!
    try {
      const db = getLocalDB();
      const cacheVariants: ProductVariant[] =
        role === "owner"
          ? variants
          : variants.map((v) => ({ ...v, cost_price: undefined }));
      await db.transaction(
        "rw",
        [db.products, db.product_variants, db.categories, db.inventory],
        async () => {
          if (products.length) await db.products.bulkPut(products);
          if (cacheVariants.length) await db.product_variants.bulkPut(cacheVariants);
          if (categories.length) await db.categories.bulkPut(categories);
          if (inventory.length) await db.inventory.bulkPut(inventory);
        }
      );
    } catch {
      // ignore cache errors
    }

    const result: CatalogVariantItem[] = [];
    for (const v of variants) {
      const p = prodMap.get(v.product_id);
      if (!p) continue;
      if (!includeInactive && (!p.is_active || !v.is_active)) continue;
      const inv: InventoryRecord = invMap.get(v.id) ?? {
        id: `virtual-${storeId}-${v.id}`,
        organization_id: store.organization_id,
        store_id: storeId,
        variant_id: v.id,
        qty: 0,
        min_stock: 5,
        updated_at: new Date().toISOString(),
      };
      const sellPrice = Number(v.sell_price);
      const override =
        inv.price_override !== null && inv.price_override !== undefined
          ? Number(inv.price_override)
          : null;
      const qty = Number(inv.qty);
      const minStock = Number(inv.min_stock);

      result.push({
        product: p,
        variant: {
          ...v,
          sell_price: sellPrice,
          cost_price:
            role === "owner" && v.cost_price !== undefined
              ? Number(v.cost_price)
              : undefined,
        },
        category: p.category_id ? catMap.get(p.category_id) ?? null : null,
        inventory: { ...inv, qty, min_stock: minStock, price_override: override },
        effective_price: override ?? sellPrice,
        stock_status: computeStockStatus(qty, minStock, v.is_track_stock),
      });
    }

    return result.sort((a, b) =>
      a.product.name.localeCompare(b.product.name, "id")
    );
  },

  async saveProduct(
    input: SaveProductInput,
    storeId: string
  ): Promise<Product> {
    const supabase = requireClient();
    const productId = input.productId ?? generateId();
    const uploadedUrl = await uploadWebpIfDataUrl(
      input.image_url,
      input.organization_id,
      productId
    );

    const { data, error } = await supabase.rpc("save_product_with_variants", {
      p_payload: {
        store_id: storeId,
        organization_id: input.organization_id,
        product_id: productId,
        category_id: input.category_id || null,
        name: input.name.trim(),
        brand: input.brand?.trim() || null,
        description: input.description?.trim() || null,
        image_url: uploadedUrl,
        unit: input.unit.trim() || "pcs",
        is_active: input.is_active,
        variants: input.variants.map((v) => ({
          id: v.id ?? null,
          sku: v.sku.trim().toUpperCase(),
          barcode: v.barcode?.trim() || null,
          variant_label: v.variant_label.trim() || "Standar",
          attributes: v.attributes,
          cost_price: Math.max(0, Number(v.cost_price) || 0),
          sell_price: Math.max(0, Number(v.sell_price) || 0),
          is_active: v.is_active,
          is_track_stock: v.is_track_stock,
          initial_qty: Math.max(0, Number(v.initial_qty) || 0),
          min_stock:
            v.min_stock !== undefined ? Math.max(0, Number(v.min_stock)) : 5,
        })),
      },
    });
    if (error) throw error;
    return data as Product;
  },

  async getStockMovements(
    storeId: string,
    variantId?: string
  ): Promise<StockMovement[]> {
    const supabase = requireClient();
    let q = supabase
      .from("stock_movements")
      .select("*")
      .eq("store_id", storeId)
      .order("created_at", { ascending: false })
      .limit(200);
    if (variantId) q = q.eq("variant_id", variantId);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []).map((m) => ({
      ...m,
      qty_delta: Number(m.qty_delta),
      qty_before: Number(m.qty_before),
      qty_after: Number(m.qty_after),
      unit_cost: m.unit_cost !== null ? Number(m.unit_cost) : null,
    })) as StockMovement[];
  },

  async getCustomers(orgId: string): Promise<Customer[]> {
    const supabase = requireClient();
    const { data, error } = await supabase
      .from("customers")
      .select("*")
      .eq("organization_id", orgId)
      .order("name", { ascending: true });
    if (error) throw error;
    return (data ?? []) as Customer[];
  },

  async createCustomer(
    orgId: string,
    input: { name: string; wa_number?: string; note?: string }
  ): Promise<Customer> {
    const supabase = requireClient();
    const { data, error } = await supabase
      .from("customers")
      .insert({
        organization_id: orgId,
        name: input.name.trim(),
        wa_number: input.wa_number?.trim() || null,
        note: input.note?.trim() || null,
      })
      .select("*")
      .single();
    if (error) throw error;
    return data as Customer;
  },

  async getActiveShift(storeId: string): Promise<Shift | null> {
    const supabase = requireClient();
    const { data, error } = await supabase
      .from("shifts")
      .select("*")
      .eq("store_id", storeId)
      .eq("status", "open")
      .order("opened_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return {
      ...data,
      opening_cash: Number(data.opening_cash),
      expected_cash:
        data.expected_cash !== null ? Number(data.expected_cash) : null,
      actual_cash: data.actual_cash !== null ? Number(data.actual_cash) : null,
      cash_difference:
        data.cash_difference !== null ? Number(data.cash_difference) : null,
    } as Shift;
  },

  async openShift(params: {
    orgId: string;
    storeId: string;
    cashierName: string;
    openingCash: number;
  }): Promise<Shift> {
    const supabase = requireClient();
    const { data: userRes } = await supabase.auth.getUser();
    const { data, error } = await supabase
      .from("shifts")
      .insert({
        organization_id: params.orgId,
        store_id: params.storeId,
        cashier_user_id: userRes.user?.id ?? null,
        cashier_name: params.cashierName,
        status: "open",
        opening_cash: Math.max(0, params.openingCash),
      })
      .select("*")
      .single();
    if (error) throw error;
    return { ...data, opening_cash: Number(data.opening_cash) } as Shift;
  },

  async getShiftMovements(shiftId: string): Promise<CashDrawerMovement[]> {
    const supabase = requireClient();
    const { data, error } = await supabase
      .from("cash_drawer_movements")
      .select("*")
      .eq("shift_id", shiftId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data ?? []).map((m) => ({
      ...m,
      amount: Number(m.amount),
    })) as CashDrawerMovement[];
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
    const supabase = requireClient();
    const { data, error } = await supabase
      .from("cash_drawer_movements")
      .insert({
        organization_id: params.orgId,
        store_id: params.storeId,
        shift_id: params.shiftId,
        type: params.type,
        amount: Math.max(0, params.amount),
        reason: params.reason.trim(),
        actor_name: params.actorName,
      })
      .select("*")
      .single();
    if (error) throw error;

    if (params.type === "out") {
      await supabase.from("audit_logs").insert({
        organization_id: params.orgId,
        store_id: params.storeId,
        action: "cash_out",
        entity_type: "shift",
        entity_id: params.shiftId,
        summary: `Kas keluar operasional Rp ${params.amount.toLocaleString("id-ID")} — ${params.reason.trim()}`,
        metadata: { amount: params.amount, reason: params.reason.trim() },
        pin_verified: false,
        actor_name: params.actorName,
      });
    }

    return { ...data, amount: Number(data.amount) } as CashDrawerMovement;
  },

  async computeExpectedCash(shiftId: string) {
    const supabase = requireClient();
    const { data: shift } = await supabase
      .from("shifts")
      .select("id, store_id, opening_cash")
      .eq("id", shiftId)
      .single();
    if (!shift) {
      return { openingCash: 0, cashSales: 0, cashIn: 0, cashOut: 0, expectedCash: 0 };
    }
    const [txRes, movRes] = await Promise.all([
      supabase
        .from("transactions")
        .select("change_amount, transaction_payments(method, amount)")
        .eq("shift_id", shiftId)
        .eq("status", "completed"),
      supabase
        .from("cash_drawer_movements")
        .select("type, amount")
        .eq("shift_id", shiftId),
    ]);

    const cashSales = (txRes.data ?? []).reduce((sum, tx) => {
      const payments = (tx.transaction_payments ?? []) as Array<{
        method: string;
        amount: number;
      }>;
      let remChange = Number(tx.change_amount ?? 0);
      let netCash = 0;
      for (const p of payments) {
        if (p.method !== "cash") continue;
        const amt = Number(p.amount);
        const deduct = Math.min(amt, remChange);
        netCash += amt - deduct;
        remChange -= deduct;
      }
      return sum + netCash;
    }, 0);

    const movs = (movRes.data ?? []) as Array<{ type: string; amount: number }>;
    const cashIn = movs
      .filter((m) => m.type === "in")
      .reduce((s, m) => s + Number(m.amount), 0);
    const cashOut = movs
      .filter((m) => m.type === "out")
      .reduce((s, m) => s + Number(m.amount), 0);
    const openingCash = Number(shift.opening_cash);

    return {
      openingCash,
      cashSales,
      cashIn,
      cashOut,
      expectedCash: openingCash + cashSales + cashIn - cashOut,
    };
  },

  async closeShift(params: {
    shiftId: string;
    actualCash: number;
    note?: string;
    actorName: string;
  }): Promise<Shift> {
    const supabase = requireClient();
    const calc = await this.computeExpectedCash(params.shiftId);
    const diff = params.actualCash - calc.expectedCash;
    const { data, error } = await supabase
      .from("shifts")
      .update({
        status: "closed",
        expected_cash: calc.expectedCash,
        actual_cash: params.actualCash,
        cash_difference: diff,
        note: params.note?.trim() || null,
        closed_at: new Date().toISOString(),
      })
      .eq("id", params.shiftId)
      .select("*")
      .single();
    if (error) throw error;

    if (diff !== 0) {
      await supabase.from("audit_logs").insert({
        organization_id: data.organization_id,
        store_id: data.store_id,
        action: "shift_cash_difference",
        entity_type: "shift",
        entity_id: data.id,
        summary: `Selisih kas tutup shift: ${diff > 0 ? "+" : ""}Rp ${diff.toLocaleString("id-ID")}`,
        metadata: {
          expected: calc.expectedCash,
          actual: params.actualCash,
          difference: diff,
        },
        pin_verified: false,
        actor_name: params.actorName,
      });
    }

    return {
      ...data,
      opening_cash: Number(data.opening_cash),
      expected_cash: Number(data.expected_cash),
      actual_cash: Number(data.actual_cash),
      cash_difference: Number(data.cash_difference),
    } as Shift;
  },

  async getTransactions(
    storeId: string,
    _role: UserRole,
    options?: TransactionQueryOptions
  ): Promise<Transaction[]> {
    const supabase = requireClient();
    const itemCols =
      "id, transaction_id, product_id, variant_id, product_name_snapshot, variant_label_snapshot, attributes_snapshot, qty, unit_price_snapshot, discount_amount, line_total";
    const selectCols = `*, transaction_items(${itemCols}), transaction_payments(id, transaction_id, method, amount, status, reference_no)`;

    const mapRows = (rows: Record<string, unknown>[]): Transaction[] =>
      rows.map((tx) => ({
        ...(tx as unknown as Transaction),
        subtotal: Number(tx.subtotal),
        item_discount_total: Number(tx.item_discount_total),
        order_discount_amount: Number(tx.order_discount_amount),
        tax_amount: Number(tx.tax_amount),
        rounding_amount: Number(tx.rounding_amount),
        total: Number(tx.total),
        total_paid: Number(tx.total_paid),
        change_amount: Number(tx.change_amount),
        sync_state: "synced" as const,
        items: ((tx.transaction_items ?? []) as TransactionItem[]).map((it) => ({
          ...it,
          qty: Number(it.qty),
          unit_price_snapshot: Number(it.unit_price_snapshot),
          discount_amount: Number(it.discount_amount),
          line_total: Number(it.line_total),
        })),
        payments: ((tx.transaction_payments ?? []) as TransactionPayment[]).map(
          (p) => ({
            ...p,
            amount: Number(p.amount),
          })
        ),
      }));

    const hasDateFilter = Boolean(options?.fromIso || options?.toIso);
    const maxRows = options?.limit ?? (hasDateFilter ? 5000 : 500);
    const PAGE = Math.min(1000, Math.max(1, maxRows));
    const collected: Record<string, unknown>[] = [];

    for (let offset = 0; offset < maxRows; offset += PAGE) {
      const end = Math.min(offset + PAGE - 1, maxRows - 1);
      let query = supabase
        .from("transactions")
        .select(selectCols)
        .eq("store_id", storeId)
        .order("occurred_at", { ascending: false })
        .range(offset, end);

      if (options?.fromIso) {
        query = query.gte("occurred_at", options.fromIso);
      }
      if (options?.toIso) {
        query = query.lte("occurred_at", options.toIso);
      }

      const { data, error } = await query;
      if (error) throw error;
      const chunk = (data ?? []) as unknown as Record<string, unknown>[];
      collected.push(...chunk);
      if (chunk.length < end - offset + 1) break;
    }

    const result = mapRows(collected);

    if (options?.includeUnreconciled && hasDateFilter) {
      const { data: reconData, error: reconErr } = await supabase
        .from("transactions")
        .select(selectCols)
        .eq("store_id", storeId)
        .eq("needs_reconciliation", true)
        .order("occurred_at", { ascending: false })
        .limit(200);
      if (reconErr) throw reconErr;
      const seen = new Set(result.map((t) => t.id));
      for (const tx of mapRows(
        (reconData ?? []) as unknown as Record<string, unknown>[]
      )) {
        if (!seen.has(tx.id)) {
          result.push(tx);
        }
      }
      result.sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
    }

    return result;
  },

  async getAuditLogs(storeId: string): Promise<AuditLog[]> {
    const supabase = requireClient();
    const { data, error } = await supabase
      .from("audit_logs")
      .select("*")
      .eq("store_id", storeId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    return (data ?? []) as AuditLog[];
  },

  async resolveReconciliation(txId: string, actorName: string): Promise<void> {
    const supabase = requireClient();
    const { data: tx } = await supabase
      .from("transactions")
      .update({
        needs_reconciliation: false,
        reconciliation_note: `Selesai direkonsiliasi oleh ${actorName}`,
      })
      .eq("id", txId)
      .select("id, organization_id, store_id, receipt_no")
      .single();
    if (tx) {
      await supabase.from("audit_logs").insert({
        organization_id: tx.organization_id,
        store_id: tx.store_id,
        action: "resolve_reconciliation",
        entity_type: "transaction",
        entity_id: tx.id,
        summary: `Rekonsiliasi konflik sync nota ${tx.receipt_no} ditandai selesai`,
        metadata: { receipt_no: tx.receipt_no },
        pin_verified: false,
        actor_name: actorName,
      });
    }
  },

  async processSaleRpc(payload: SalePayload) {
    const supabase = requireClient();
    const { data, error } = await supabase.rpc("process_sale", {
      p_payload: payload,
    });
    if (error) throw error;
    return data as {
      id: string;
      receipt_no: string;
      duplicate: boolean;
      needs_reconciliation: boolean;
    };
  },

  async verifyOwnerPin(orgId: string, pin: string): Promise<boolean> {
    const supabase = requireClient();
    const { data, error } = await supabase.rpc("verify_owner_pin", {
      p_org_id: orgId,
      p_pin: pin,
    });
    if (error) return false;
    return Boolean(data);
  },

  async recordStockIn(params: {
    storeId: string;
    variantId: string;
    qty: number;
    unitCost: number;
    note?: string;
    referenceNo?: string;
  }) {
    const supabase = requireClient();
    const { data, error } = await supabase.rpc("record_stock_in", {
      p_store_id: params.storeId,
      p_variant_id: params.variantId,
      p_qty: params.qty,
      p_unit_cost: params.unitCost,
      p_note: params.note ?? null,
      p_ref: params.referenceNo ?? null,
    });
    if (error) throw error;
    return data as { qty_after: number; previous_wac: number; new_wac: number };
  },

  async recordStockAdjustment(params: {
    storeId: string;
    variantId: string;
    qtyDelta: number;
    reason: StockMovementReason;
    note?: string;
    pin?: string;
  }) {
    const supabase = requireClient();
    const { data, error } = await supabase.rpc("record_stock_adjustment", {
      p_store_id: params.storeId,
      p_variant_id: params.variantId,
      p_qty_delta: params.qtyDelta,
      p_reason: params.reason,
      p_note: params.note ?? null,
      p_pin: params.pin ?? null,
    });
    if (error) throw error;
    return data as { qty_after: number };
  },

  async voidTransactionWithPin(txId: string, pin: string, reason: string) {
    const supabase = requireClient();
    const { data, error } = await supabase.rpc("void_transaction_with_pin", {
      p_tx_id: txId,
      p_pin: pin,
      p_reason: reason,
    });
    if (error) throw error;
    return data;
  },

  async verifyTransactionPayment(params: {
    paymentId: string;
    referenceNo?: string | null;
  }) {
    const supabase = requireClient();
    const { data, error } = await supabase.rpc("verify_transaction_payment", {
      p_payment_id: params.paymentId,
      p_reference_no: params.referenceNo?.trim() || null,
    });
    if (error) throw error;
    return data as { id: string; status: "paid"; reference_no: string | null };
  },

  async linkGatewayChargeToTransaction(orderId: string, transactionId: string) {
    const supabase = requireClient();
    await supabase
      .from("payment_gateway_charges")
      .update({ transaction_id: transactionId })
      .eq("order_id", orderId)
      .is("transaction_id", null);
  },

  async getOwnerDashboardMetrics(
    storeId: string,
    days = 1
  ): Promise<OwnerDashboardMetrics> {
    const supabase = requireClient();
    const { data, error } = await supabase.rpc("get_owner_dashboard_metrics", {
      p_store_id: storeId,
      p_days: days,
    });
    if (error) throw error;
    const d = data as OwnerDashboardMetrics;
    return {
      ...d,
      revenue: Number(d.revenue ?? 0),
      estimated_profit: Number(d.estimated_profit ?? 0),
      tx_count: Number(d.tx_count ?? 0),
      reconciliation_count: Number(d.reconciliation_count ?? 0),
      low_stock_count: Number(d.low_stock_count ?? 0),
      top_products: (d.top_products ?? []).map((p) => ({
        ...p,
        qty_sold: Number(p.qty_sold),
        revenue: Number(p.revenue),
      })),
    };
  },

  async getPublicCatalog(storeId?: string): Promise<PublicCatalogItem[]> {
    const supabase = requireClient();
    const PAGE = 1000;
    const all: PublicCatalogItem[] = [];
    for (let offset = 0; offset < 5000; offset += PAGE) {
      let query = supabase
        .from("public_catalog_view")
        .select("*")
        .order("product_name", { ascending: true })
        .range(offset, offset + PAGE - 1);
      if (storeId) {
        query = query.eq("store_id", storeId);
      }
      const { data, error } = await query;
      if (error) throw error;
      const chunk = (data ?? []).map((r) => ({
        ...r,
        display_price: Number(r.display_price),
      })) as PublicCatalogItem[];
      all.push(...chunk);
      if (chunk.length < PAGE) break;
    }
    return all;
  },

  /** Syncs pending offline checkout queue idempotently to Supabase */
  async flushSyncQueue(): Promise<{ synced: number; failed: number }> {
    const supabase = getSupabaseClient();
    if (!supabase) return { synced: 0, failed: 0 };

    const db = getLocalDB();
    const items = await db.sync_queue.toArray();
    let synced = 0;
    let failed = 0;

    for (const item of items) {
      if (item.id === undefined) continue;
      try {
        await db.sync_queue.update(item.id, { status: "syncing" });
        const res = await this.processSaleRpc(item.payload);
        const localTx = await db.transactions
          .where("client_tx_id")
          .equals(item.client_tx_id)
          .first();
        if (localTx) {
          await db.transactions.update(localTx.id, {
            sync_state: "synced",
            synced_at: new Date().toISOString(),
            needs_reconciliation: res.needs_reconciliation,
          });
        }
        await db.sync_queue.delete(item.id);
        synced++;
      } catch (err) {
        await db.sync_queue.update(item.id, {
          status: "failed",
          attempts: (item.attempts ?? 0) + 1,
          last_error: err instanceof Error ? err.message : String(err),
        });
        failed++;
      }
    }

    return { synced, failed };
  },
};
