export type UserRole = "owner" | "cashier";

export type PaymentMethod = "cash" | "qris" | "transfer";
export type PaymentStatus = "paid" | "pending_verification";

export type StockMovementReason =
  | "pembelian"
  | "penjualan"
  | "void_restock"
  | "retur_pelanggan"
  | "opname"
  | "rusak"
  | "hilang"
  | "expired"
  | "tester"
  | "pemakaian_internal"
  | "retur_supplier";

export const STOCK_REASON_LABELS: Record<StockMovementReason, string> = {
  pembelian: "Pembelian / Stock In",
  penjualan: "Penjualan POS",
  void_restock: "Restock Void Nota",
  retur_pelanggan: "Retur Pelanggan",
  opname: "Stock Opname",
  rusak: "Barang Rusak",
  hilang: "Barang Hilang",
  expired: "Kedaluwarsa / Expired",
  tester: "Tester / Sampel",
  pemakaian_internal: "Pemakaian Internal",
  retur_supplier: "Retur Supplier",
};

export interface Organization {
  id: string;
  name: string;
  slug: string;
  owner_pin_hash?: string;
  discount_pin_threshold_pct: number;
}

export interface Store {
  id: string;
  organization_id: string;
  name: string;
  code: string;
  address?: string | null;
  phone?: string | null;
  wa_number?: string | null;
  timezone: string;
  is_active: boolean;
}

export interface Category {
  id: string;
  organization_id: string;
  name: string;
  slug: string;
  sort_order: number;
  is_active: boolean;
}

export type AttributeDataType = "text" | "number" | "select";

export interface AttributeDefinition {
  id: string;
  organization_id: string;
  category_id?: string | null;
  key: string;
  label: string;
  data_type: AttributeDataType;
  options: string[];
  is_required: boolean;
  sort_order: number;
}

export interface Product {
  id: string;
  organization_id: string;
  category_id?: string | null;
  name: string;
  brand?: string | null;
  description?: string | null;
  image_url?: string | null;
  unit: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ProductVariant {
  id: string;
  organization_id: string;
  product_id: string;
  sku: string;
  barcode?: string | null;
  variant_label: string;
  attributes: Record<string, string | number>;
  /** Only populated for owner role */
  cost_price?: number;
  sell_price: number;
  is_active: boolean;
  is_track_stock: boolean;
  created_at: string;
  updated_at: string;
}

export interface InventoryRecord {
  id: string;
  organization_id: string;
  store_id: string;
  variant_id: string;
  qty: number;
  min_stock: number;
  price_override?: number | null;
  updated_at: string;
}

/** Joined view used across POS & Manajemen Stok */
export interface CatalogVariantItem {
  product: Product;
  variant: ProductVariant;
  category?: Category | null;
  inventory: InventoryRecord;
  effective_price: number;
  stock_status: "Tersedia" | "Menipis" | "Habis";
}

export interface StockMovement {
  id: string;
  organization_id: string;
  store_id: string;
  variant_id: string;
  reason: StockMovementReason;
  qty_delta: number;
  qty_before: number;
  qty_after: number;
  unit_cost?: number | null;
  reference_no?: string | null;
  note?: string | null;
  actor_name: string;
  created_at: string;
}

export interface Customer {
  id: string;
  organization_id: string;
  name: string;
  wa_number?: string | null;
  note?: string | null;
  created_at: string;
}

export interface Shift {
  id: string;
  organization_id: string;
  store_id: string;
  cashier_name: string;
  status: "open" | "closed";
  opening_cash: number;
  expected_cash?: number | null;
  actual_cash?: number | null;
  cash_difference?: number | null;
  note?: string | null;
  opened_at: string;
  closed_at?: string | null;
}

export interface CashDrawerMovement {
  id: string;
  organization_id: string;
  store_id: string;
  shift_id: string;
  type: "in" | "out";
  amount: number;
  reason: string;
  actor_name: string;
  created_at: string;
}

export interface TransactionPayment {
  id: string;
  transaction_id: string;
  method: PaymentMethod;
  amount: number;
  status: PaymentStatus;
  reference_no?: string | null;
}

export interface TransactionItem {
  id: string;
  transaction_id: string;
  product_id?: string | null;
  variant_id?: string | null;
  product_name_snapshot: string;
  variant_label_snapshot: string;
  attributes_snapshot: Record<string, string | number>;
  qty: number;
  unit_price_snapshot: number;
  /** Hidden from cashier role */
  cost_price_snapshot?: number;
  discount_amount: number;
  line_total: number;
}

export interface Transaction {
  id: string;
  organization_id: string;
  store_id: string;
  shift_id?: string | null;
  customer_id?: string | null;
  customer_name_snapshot?: string | null;
  customer_wa_snapshot?: string | null;
  receipt_no: string;
  client_tx_id: string;
  status: "completed" | "voided";
  subtotal: number;
  item_discount_total: number;
  order_discount_amount: number;
  tax_amount: number;
  rounding_amount: number;
  total: number;
  total_paid: number;
  change_amount: number;
  cashier_name: string;
  needs_reconciliation: boolean;
  reconciliation_note?: string | null;
  void_reason?: string | null;
  voided_at?: string | null;
  voided_by?: string | null;
  note?: string | null;
  occurred_at: string;
  synced_at?: string | null;
  sync_state?: "synced" | "pending" | "failed";
  items: TransactionItem[];
  payments: TransactionPayment[];
}

export interface TransactionQueryOptions {
  /** Inclusive ISO timestamp lower bound on occurred_at */
  fromIso?: string;
  /** Inclusive ISO timestamp upper bound on occurred_at */
  toIso?: string;
  /** Maximum rows to return */
  limit?: number;
  /** Include transactions needing reconciliation even if outside date range */
  includeUnreconciled?: boolean;
}

export interface AuditLog {
  id: string;
  organization_id: string;
  store_id: string;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  summary: string;
  metadata: Record<string, unknown>;
  pin_verified: boolean;
  actor_name: string;
  created_at: string;
}

export interface PublicCatalogItem {
  store_id: string;
  store_name: string;
  store_wa_number?: string | null;
  store_address?: string | null;
  category_id?: string | null;
  category_name: string;
  category_slug: string;
  product_id: string;
  product_name: string;
  brand?: string | null;
  description?: string | null;
  image_url?: string | null;
  unit: string;
  variant_id: string;
  sku: string;
  variant_label: string;
  attributes: Record<string, string | number>;
  display_price: number;
  stock_status: "Tersedia" | "Menipis" | "Habis";
}

export interface CartItem {
  variant_id: string;
  product_id: string;
  product_name: string;
  variant_label: string;
  attributes: Record<string, string | number>;
  sku: string;
  unit: string;
  unit_price: number;
  cost_price?: number;
  qty: number;
  discount_amount: number;
  available_qty: number;
  is_track_stock: boolean;
}

export interface HeldCart {
  id: string;
  label: string;
  customer?: Customer | null;
  items: CartItem[];
  order_discount_amount: number;
  note?: string;
  created_at: string;
}

export interface SalePayload {
  client_tx_id: string;
  store_id: string;
  shift_id?: string | null;
  customer_id?: string | null;
  customer_name?: string | null;
  customer_wa?: string | null;
  order_discount_amount: number;
  tax_amount?: number;
  rounding_amount?: number;
  cashier_name: string;
  note?: string | null;
  occurred_at: string;
  pin_override?: string | null;
  items: Array<{
    variant_id: string;
    qty: number;
    unit_price: number;
    discount_amount: number;
  }>;
  payments: Array<{
    method: PaymentMethod;
    amount: number;
    status: PaymentStatus;
    reference_no?: string | null;
  }>;
}

export interface OwnerDashboardMetrics {
  timezone: string;
  revenue: number;
  estimated_profit: number;
  tx_count: number;
  reconciliation_count: number;
  low_stock_count: number;
  top_products: Array<{
    product_name: string;
    variant_label: string;
    qty_sold: number;
    revenue: number;
  }>;
}

export interface SyncQueueItem {
  id?: number;
  client_tx_id: string;
  payload: SalePayload;
  status: "pending" | "syncing" | "failed";
  attempts: number;
  last_error?: string | null;
  created_at: string;
}

export interface AppSession {
  user_id: string;
  name: string;
  email: string;
  role: UserRole;
  organization_id: string;
  store_id: string;
  mode: "demo" | "supabase";
}
