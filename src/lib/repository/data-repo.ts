import { IS_SUPABASE_CONFIGURED } from "@/lib/supabase/config";
import { localRepo, type SaveProductInput } from "./local-repo";
import { supabaseRepo } from "./supabase-repo";
import type {
  StockMovementReason,
  TransactionQueryOptions,
  UserRole,
} from "@/lib/types";

const shouldUseRemote = () => IS_SUPABASE_CONFIGURED;

/**
 * Unified data repository used by UI pages/modals.
 * - Demo mode (no Supabase env): uses Dexie localRepo exclusively.
 * - Supabase mode: uses Supabase live tables/RPCs, falling back to Dexie cache
 *   only for offline reads where appropriate.
 */
export const dataRepo = {
  async getCategories(orgId: string) {
    if (shouldUseRemote()) {
      try {
        return await supabaseRepo.getCategories(orgId);
      } catch {
        return localRepo.getCategories(orgId);
      }
    }
    return localRepo.getCategories(orgId);
  },

  async getAttributes(orgId: string) {
    if (shouldUseRemote()) {
      try {
        return await supabaseRepo.getAttributes(orgId);
      } catch {
        return localRepo.getAttributes(orgId);
      }
    }
    return localRepo.getAttributes(orgId);
  },

  async getCatalogVariants(
    storeId: string,
    role: UserRole,
    includeInactive = false
  ) {
    if (shouldUseRemote()) {
      try {
        return await supabaseRepo.getCatalogVariants(
          storeId,
          role,
          includeInactive
        );
      } catch {
        return localRepo.getCatalogVariants(storeId, role, includeInactive);
      }
    }
    return localRepo.getCatalogVariants(storeId, role, includeInactive);
  },

  async saveProduct(input: SaveProductInput, storeId: string) {
    if (shouldUseRemote()) {
      return supabaseRepo.saveProduct(input, storeId);
    }
    return localRepo.saveProduct(input, storeId);
  },

  async recordStockIn(params: {
    storeId: string;
    variantId: string;
    qty: number;
    unitCost: number;
    referenceNo?: string;
    note?: string;
    actorName: string;
  }) {
    if (shouldUseRemote()) {
      return supabaseRepo.recordStockIn(params);
    }
    return localRepo.recordStockIn(params);
  },

  async recordStockAdjustment(params: {
    storeId: string;
    variantId: string;
    qtyDelta: number;
    reason: StockMovementReason;
    note?: string;
    actorName: string;
    pin?: string;
    pinVerified?: boolean;
  }) {
    if (shouldUseRemote()) {
      return supabaseRepo.recordStockAdjustment({
        storeId: params.storeId,
        variantId: params.variantId,
        qtyDelta: params.qtyDelta,
        reason: params.reason,
        note: params.note,
        pin: params.pin,
      });
    }
    return localRepo.recordStockAdjustment(params);
  },

  async getStockMovements(storeId: string, variantId?: string) {
    if (shouldUseRemote()) {
      return supabaseRepo.getStockMovements(storeId, variantId);
    }
    return localRepo.getStockMovements(storeId, variantId);
  },

  async getCustomers(orgId: string) {
    if (shouldUseRemote()) {
      try {
        return await supabaseRepo.getCustomers(orgId);
      } catch {
        return localRepo.getCustomers(orgId);
      }
    }
    return localRepo.getCustomers(orgId);
  },

  async createCustomer(
    orgId: string,
    data: { name: string; wa_number?: string; note?: string }
  ) {
    if (shouldUseRemote()) {
      return supabaseRepo.createCustomer(orgId, data);
    }
    return localRepo.createCustomer(orgId, data);
  },

  async getActiveShift(storeId: string) {
    if (shouldUseRemote()) {
      try {
        return await supabaseRepo.getActiveShift(storeId);
      } catch {
        return localRepo.getActiveShift(storeId);
      }
    }
    return localRepo.getActiveShift(storeId);
  },

  async openShift(params: {
    orgId: string;
    storeId: string;
    cashierName: string;
    openingCash: number;
  }) {
    if (shouldUseRemote()) {
      return supabaseRepo.openShift(params);
    }
    return localRepo.openShift(params);
  },

  async getShiftMovements(shiftId: string) {
    if (shouldUseRemote()) {
      return supabaseRepo.getShiftMovements(shiftId);
    }
    return localRepo.getShiftMovements(shiftId);
  },

  async addCashDrawerMovement(params: {
    orgId: string;
    storeId: string;
    shiftId: string;
    type: "in" | "out";
    amount: number;
    reason: string;
    actorName: string;
  }) {
    if (shouldUseRemote()) {
      return supabaseRepo.addCashDrawerMovement(params);
    }
    return localRepo.addCashDrawerMovement(params);
  },

  async computeExpectedCash(shiftId: string) {
    if (shouldUseRemote()) {
      return supabaseRepo.computeExpectedCash(shiftId);
    }
    return localRepo.computeExpectedCash(shiftId);
  },

  async closeShift(params: {
    shiftId: string;
    actualCash: number;
    note?: string;
    actorName: string;
  }) {
    if (shouldUseRemote()) {
      return supabaseRepo.closeShift(params);
    }
    return localRepo.closeShift(params);
  },

  async getTransactions(
    storeId: string,
    role: UserRole,
    options?: TransactionQueryOptions
  ) {
    if (shouldUseRemote()) {
      try {
        const remote = await supabaseRepo.getTransactions(storeId, role, options);
        // Merge any unsynced local offline transactions on top
        const localAll = await localRepo.getTransactions(storeId, role, options);
        const pendingLocal = localAll.filter((t) => t.sync_state === "pending");
        const remoteIds = new Set(remote.map((t) => t.client_tx_id));
        const uniquePending = pendingLocal.filter(
          (t) => !remoteIds.has(t.client_tx_id)
        );
        return [...uniquePending, ...remote];
      } catch {
        return localRepo.getTransactions(storeId, role, options);
      }
    }
    return localRepo.getTransactions(storeId, role, options);
  },

  async getAuditLogs(storeId: string) {
    if (shouldUseRemote()) {
      return supabaseRepo.getAuditLogs(storeId);
    }
    return localRepo.getAuditLogs(storeId);
  },

  async getOwnerDashboardMetrics(storeId: string, days = 1) {
    if (shouldUseRemote()) {
      return supabaseRepo.getOwnerDashboardMetrics(storeId, days);
    }
    return localRepo.getOwnerDashboardMetrics(storeId, days);
  },

  async resolveReconciliation(txId: string, actorName: string) {
    if (shouldUseRemote()) {
      return supabaseRepo.resolveReconciliation(txId, actorName);
    }
    return localRepo.resolveReconciliation(txId, actorName);
  },

  async verifyTransactionPayment(params: {
    paymentId: string;
    referenceNo?: string | null;
    actorName: string;
  }) {
    if (shouldUseRemote()) {
      return supabaseRepo.verifyTransactionPayment({
        paymentId: params.paymentId,
        referenceNo: params.referenceNo,
      });
    }
    return localRepo.verifyTransactionPayment(params);
  },

  async voidTransactionWithPin(params: {
    txId: string;
    orgId: string;
    pin: string;
    reason: string;
    actorName: string;
  }) {
    if (shouldUseRemote()) {
      return supabaseRepo.voidTransactionWithPin(
        params.txId,
        params.pin,
        params.reason
      );
    }
    return localRepo.voidTransactionWithPin(params);
  },
};
