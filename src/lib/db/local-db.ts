import Dexie, { type Table } from "dexie";
import type {
  AttributeDefinition,
  AuditLog,
  CashDrawerMovement,
  Category,
  Customer,
  HeldCart,
  InventoryRecord,
  Organization,
  Product,
  ProductVariant,
  Shift,
  StockMovement,
  Store,
  SyncQueueItem,
  Transaction,
} from "@/lib/types";
import {
  SEED_ATTRIBUTES,
  SEED_AUDIT_LOGS,
  SEED_CATEGORIES,
  SEED_CUSTOMERS,
  SEED_INVENTORY,
  SEED_MOVEMENTS,
  SEED_ORGANIZATION,
  SEED_PRODUCTS,
  SEED_STORES,
  SEED_TRANSACTIONS,
  SEED_VARIANTS,
} from "@/lib/seed-data";
import { DEMO_OWNER_PIN_PLAIN, hashPin } from "@/lib/pin";
import { IS_SUPABASE_CONFIGURED } from "@/lib/supabase/config";

class KasirHubLocalDB extends Dexie {
  organizations!: Table<Organization, string>;
  stores!: Table<Store, string>;
  categories!: Table<Category, string>;
  attribute_definitions!: Table<AttributeDefinition, string>;
  products!: Table<Product, string>;
  product_variants!: Table<ProductVariant, string>;
  inventory!: Table<InventoryRecord, string>;
  stock_movements!: Table<StockMovement, string>;
  customers!: Table<Customer, string>;
  shifts!: Table<Shift, string>;
  cash_drawer_movements!: Table<CashDrawerMovement, string>;
  transactions!: Table<Transaction, string>;
  audit_logs!: Table<AuditLog, string>;
  held_carts!: Table<HeldCart, string>;
  sync_queue!: Table<SyncQueueItem, number>;

  constructor() {
    super("kasirhub_db_v1");
    this.version(1).stores({
      organizations: "id, slug",
      stores: "id, organization_id, code",
      categories: "id, organization_id, slug, sort_order",
      attribute_definitions: "id, organization_id, key, sort_order",
      products: "id, organization_id, category_id, name, is_active",
      product_variants:
        "id, organization_id, product_id, sku, barcode, is_active",
      inventory: "id, [store_id+variant_id], store_id, variant_id",
      stock_movements: "id, store_id, variant_id, reason, created_at",
      customers: "id, organization_id, name, wa_number",
      shifts: "id, store_id, status, opened_at",
      cash_drawer_movements: "id, shift_id, store_id, created_at",
      transactions:
        "id, client_tx_id, store_id, status, occurred_at, needs_reconciliation, sync_state",
      audit_logs: "id, store_id, action, created_at",
      held_carts: "id, created_at",
      sync_queue: "++id, client_tx_id, status, created_at",
    });
  }
}

let dbInstance: KasirHubLocalDB | null = null;
let seedPromise: Promise<void> | null = null;

export function getLocalDB(): KasirHubLocalDB {
  if (typeof window === "undefined") {
    throw new Error("IndexedDB hanya tersedia di browser.");
  }
  if (!dbInstance) {
    dbInstance = new KasirHubLocalDB();
  }
  return dbInstance;
}

export async function ensureLocalSeeded(): Promise<void> {
  if (typeof window === "undefined") return;
  // Never inject demo seed records into IndexedDB when connected to live Supabase!
  if (IS_SUPABASE_CONFIGURED) return;
  if (!seedPromise) {
    seedPromise = (async () => {
      const db = getLocalDB();
      const orgCount = await db.organizations.count();
      if (orgCount > 0) return;

      const pinHash = await hashPin(DEMO_OWNER_PIN_PLAIN);
      await db.transaction(
        "rw",
        [
          db.organizations,
          db.stores,
          db.categories,
          db.attribute_definitions,
          db.products,
          db.product_variants,
          db.inventory,
          db.customers,
          db.transactions,
          db.stock_movements,
          db.audit_logs,
        ],
        async () => {
          await db.organizations.put({
            ...SEED_ORGANIZATION,
            owner_pin_hash: pinHash,
          });
          await db.stores.bulkPut(SEED_STORES);
          await db.categories.bulkPut(SEED_CATEGORIES);
          await db.attribute_definitions.bulkPut(SEED_ATTRIBUTES);
          await db.products.bulkPut(SEED_PRODUCTS);
          await db.product_variants.bulkPut(SEED_VARIANTS);
          await db.inventory.bulkPut(SEED_INVENTORY);
          await db.customers.bulkPut(SEED_CUSTOMERS);
          await db.transactions.bulkPut(SEED_TRANSACTIONS);
          await db.stock_movements.bulkPut(SEED_MOVEMENTS);
          await db.audit_logs.bulkPut(SEED_AUDIT_LOGS);
        }
      );
    })();
  }
  await seedPromise;
}

export async function resetLocalDemoData(): Promise<void> {
  const db = getLocalDB();
  await db.delete();
  dbInstance = null;
  seedPromise = null;
  await ensureLocalSeeded();
}

/**
 * Clears cached catalog/transactions/variants (including any owner cost_price)
 * when a user logs out of Supabase mode on a shared device.
 * Preserves unsynced offline transactions and held carts!
 */
export async function clearSupabaseCacheOnLogout(): Promise<void> {
  if (typeof window === "undefined") return;
  const db = getLocalDB();
  await db.transaction(
    "rw",
    [
      db.products,
      db.product_variants,
      db.categories,
      db.inventory,
      db.stock_movements,
      db.audit_logs,
      db.shifts,
      db.cash_drawer_movements,
      db.customers,
    ],
    async () => {
      await Promise.all([
        db.products.clear(),
        db.product_variants.clear(),
        db.categories.clear(),
        db.inventory.clear(),
        db.stock_movements.clear(),
        db.audit_logs.clear(),
        db.shifts.clear(),
        db.cash_drawer_movements.clear(),
        db.customers.clear(),
      ]);
    }
  );
}
