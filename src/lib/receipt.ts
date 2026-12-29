import { formatDateTime, formatQty, formatRupiah, normalizeWaNumber } from "./format";
import type { Store, Transaction } from "./types";

const PAYMENT_LABELS: Record<string, string> = {
  cash: "Tunai",
  qris: "QRIS",
  transfer: "Transfer",
};

export function buildReceiptWaText(tx: Transaction, store: Store): string {
  const lines: string[] = [];
  lines.push(`*${store.name}*`);
  if (store.address) lines.push(store.address);
  if (store.phone) lines.push(`Telp: ${store.phone}`);
  lines.push("--------------------------------");
  lines.push(`No. Nota : ${tx.receipt_no}`);
  lines.push(`Tanggal  : ${formatDateTime(tx.occurred_at, store.timezone)}`);
  lines.push(`Kasir    : ${tx.cashier_name}`);
  if (tx.customer_name_snapshot) {
    lines.push(`Pelanggan: ${tx.customer_name_snapshot}`);
  }
  lines.push("--------------------------------");

  for (const item of tx.items) {
    lines.push(`${item.product_name_snapshot}`);
    lines.push(`  _${item.variant_label_snapshot}_`);
    lines.push(
      `  ${formatQty(item.qty)} x ${formatRupiah(item.unit_price_snapshot)} = ${formatRupiah(item.line_total)}`
    );
    if (item.discount_amount > 0) {
      lines.push(`  (Diskon item -${formatRupiah(item.discount_amount)})`);
    }
  }

  lines.push("--------------------------------");
  lines.push(`Subtotal : ${formatRupiah(tx.subtotal)}`);
  if (tx.item_discount_total + tx.order_discount_amount > 0) {
    lines.push(
      `Diskon   : -${formatRupiah(tx.item_discount_total + tx.order_discount_amount)}`
    );
  }
  lines.push(`*TOTAL   : ${formatRupiah(tx.total)}*`);
  lines.push("");
  for (const p of tx.payments) {
    const ref = p.reference_no ? ` (${p.reference_no})` : "";
    const status = p.status === "pending_verification" ? " [Menunggu Verifikasi]" : "";
    lines.push(`${PAYMENT_LABELS[p.method] ?? p.method}${ref}: ${formatRupiah(p.amount)}${status}`);
  }
  if (tx.change_amount > 0) {
    lines.push(`Kembali  : ${formatRupiah(tx.change_amount)}`);
  }
  lines.push("--------------------------------");
  if (tx.status === "voided") {
    lines.push("*STATUS: DIBATALKAN (VOID)*");
  } else {
    lines.push("Terima kasih sudah berbelanja!");
    lines.push("Barang yang sudah dibeli tidak dapat dikembalikan kecuali cacat pabrik.");
  }
  return lines.join("\n");
}

export function buildWhatsAppUrl(phone: string | null | undefined, message: string): string {
  const normalized = normalizeWaNumber(phone || "");
  const encoded = encodeURIComponent(message);
  return normalized ? `https://wa.me/${normalized}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

/**
 * Generates a crisp PNG receipt image via HTMLCanvasElement for easy sharing on WhatsApp.
 */
export async function generateReceiptPngDataUrl(
  tx: Transaction,
  store: Store
): Promise<string> {
  const width = 520;
  const pad = 28;
  const lineH = 22;

  // Estimate height dynamically (including optional reference/verification lines)
  const itemLines = tx.items.length * 3;
  const extraPayLines = tx.payments.filter(
    (p) => p.status === "pending_verification"
  ).length;
  const payLines = tx.payments.length + extraPayLines + 2;
  const height = Math.max(460, 260 + itemLines * lineH + payLines * lineH + 90);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context tidak tersedia.");

  // Background
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  // Subtle top accent bar
  ctx.fillStyle = "#18181b";
  ctx.fillRect(0, 0, width, 6);

  let y = 42;
  ctx.textAlign = "center";
  ctx.fillStyle = "#18181b";
  ctx.font = "bold 20px system-ui, -apple-system, sans-serif";
  ctx.fillText(store.name, width / 2, y);
  y += 22;

  ctx.fillStyle = "#52525b";
  ctx.font = "13px system-ui, -apple-system, sans-serif";
  if (store.address) {
    ctx.fillText(store.address, width / 2, y);
    y += 18;
  }
  if (store.phone) {
    ctx.fillText(`Telp: ${store.phone}`, width / 2, y);
    y += 18;
  }

  const drawDivider = () => {
    y += 8;
    ctx.strokeStyle = "#d4d4d8";
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(width - pad, y);
    ctx.stroke();
    ctx.setLineDash([]);
    y += 20;
  };

  drawDivider();

  ctx.textAlign = "left";
  ctx.font = "13px ui-monospace, Menlo, monospace";
  ctx.fillStyle = "#27272a";
  ctx.fillText(`Nota   : ${tx.receipt_no}`, pad, y);
  y += 19;
  ctx.fillText(`Waktu  : ${formatDateTime(tx.occurred_at, store.timezone)}`, pad, y);
  y += 19;
  ctx.fillText(`Kasir  : ${tx.cashier_name}`, pad, y);
  y += 19;
  if (tx.customer_name_snapshot) {
    ctx.fillText(`Plggn  : ${tx.customer_name_snapshot}`, pad, y);
    y += 19;
  }

  drawDivider();

  for (const item of tx.items) {
    ctx.textAlign = "left";
    ctx.fillStyle = "#18181b";
    ctx.font = "bold 13px system-ui, -apple-system, sans-serif";
    ctx.fillText(item.product_name_snapshot.slice(0, 42), pad, y);
    y += 17;

    ctx.fillStyle = "#71717a";
    ctx.font = "12px system-ui, -apple-system, sans-serif";
    ctx.fillText(item.variant_label_snapshot.slice(0, 46), pad, y);
    y += 18;

    ctx.fillStyle = "#27272a";
    ctx.font = "13px ui-monospace, Menlo, monospace";
    ctx.textAlign = "left";
    ctx.fillText(
      `${formatQty(item.qty)} x ${formatRupiah(item.unit_price_snapshot)}`,
      pad,
      y
    );
    ctx.textAlign = "right";
    ctx.fillText(formatRupiah(item.line_total), width - pad, y);
    y += 24;
  }

  drawDivider();

  const row = (label: string, val: string, bold = false) => {
    ctx.font = bold
      ? "bold 16px ui-monospace, Menlo, monospace"
      : "13px ui-monospace, Menlo, monospace";
    ctx.fillStyle = bold ? "#18181b" : "#3f3f46";
    ctx.textAlign = "left";
    ctx.fillText(label, pad, y);
    ctx.textAlign = "right";
    ctx.fillText(val, width - pad, y);
    y += bold ? 26 : 20;
  };

  row("Subtotal", formatRupiah(tx.subtotal));
  const totalDisc = tx.item_discount_total + tx.order_discount_amount;
  if (totalDisc > 0) row("Diskon", `-${formatRupiah(totalDisc)}`);
  row("TOTAL", formatRupiah(tx.total), true);
  y += 4;
  for (const p of tx.payments) {
    const baseLabel = PAYMENT_LABELS[p.method] ?? p.method;
    const refPart = p.reference_no
      ? ` (${p.reference_no.slice(0, 18)})`
      : "";
    row(`${baseLabel}${refPart}`, formatRupiah(p.amount));
    if (p.status === "pending_verification") {
      ctx.font = "bold 11px ui-monospace, Menlo, monospace";
      ctx.fillStyle = "#b45309";
      ctx.textAlign = "left";
      ctx.fillText("  [Menunggu Verifikasi]", pad, y);
      y += 18;
    }
  }
  if (tx.change_amount > 0) {
    row("Kembali", formatRupiah(tx.change_amount));
  }

  drawDivider();

  ctx.textAlign = "center";
  ctx.fillStyle = tx.status === "voided" ? "#be123c" : "#52525b";
  ctx.font = tx.status === "voided"
    ? "bold 14px system-ui, sans-serif"
    : "12px system-ui, sans-serif";
  ctx.fillText(
    tx.status === "voided"
      ? "STATUS: DIBATALKAN (VOID)"
      : "Terima kasih telah berbelanja di " + store.name,
    width / 2,
    y + 4
  );

  ctx.fillStyle = "#a1a1aa";
  ctx.font = "11px system-ui, sans-serif";
  ctx.fillText("Dicetak oleh KasirHub", width / 2, y + 26);

  return canvas.toDataURL("image/png");
}
