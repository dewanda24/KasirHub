"use client";

import React, { useState } from "react";
import { formatRupiah } from "@/lib/format";

export interface DailyTrendPoint {
  dateKey: string;
  label: string;
  revenue: number;
  txCount: number;
}

interface SalesTrendChartProps {
  data: DailyTrendPoint[];
}

function formatCompactRupiah(val: number): string {
  if (val <= 0) return "Rp 0";
  if (val >= 1_000_000_000) return `Rp ${(val / 1_000_000_000).toFixed(1)}M`;
  if (val >= 1_000_000) {
    const num = val / 1_000_000;
    return `Rp ${num % 1 === 0 ? num.toFixed(0) : num.toFixed(1)}jt`;
  }
  if (val >= 1_000) return `Rp ${Math.round(val / 1_000)}rb`;
  return formatRupiah(val);
}

export function SalesTrendChart({ data }: SalesTrendChartProps) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const maxVal = Math.max(0, ...data.map((d) => d.revenue));
  const scaleMax = maxVal > 0 ? maxVal : 1;
  const total = data.reduce((s, d) => s + d.revenue, 0);
  const totalTx = data.reduce((s, d) => s + d.txCount, 0);
  const avgDaily = data.length > 0 ? Math.round(total / data.length) : 0;
  const peakPoint =
    maxVal > 0
      ? data.reduce((best, cur) => (cur.revenue > best.revenue ? cur : best), data[0])
      : null;

  const activePoint = selectedKey
    ? data.find((d) => d.dateKey === selectedKey) ?? null
    : null;

  return (
    <div className="space-y-4">
      {/* Top summary strip */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3 rounded-xl bg-zinc-50/90 border border-zinc-100 p-3">
        <div>
          <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
            Total Grafik
          </p>
          <p className="font-mono text-sm sm:text-base font-semibold tabular-nums text-zinc-900 mt-0.5">
            {formatRupiah(total)}
          </p>
          <p className="text-[10px] text-zinc-400 tabular-nums">
            {totalTx} transaksi
          </p>
        </div>
        <div className="border-l border-zinc-200/80 pl-2.5 sm:pl-3">
          <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
            Rata-rata / Hari
          </p>
          <p className="font-mono text-sm sm:text-base font-semibold tabular-nums text-zinc-800 mt-0.5">
            {formatRupiah(avgDaily)}
          </p>
          <p className="text-[10px] text-zinc-400">
            Rentang {data.length} hari
          </p>
        </div>
        <div className="border-l border-zinc-200/80 pl-2.5 sm:pl-3">
          <p className="text-[10px] font-medium uppercase tracking-wider text-zinc-500">
            Puncak Harian
          </p>
          <p className="font-mono text-sm sm:text-base font-semibold tabular-nums text-teal-700 mt-0.5">
            {peakPoint ? formatCompactRupiah(peakPoint.revenue) : "Rp 0"}
          </p>
          <p className="text-[10px] text-zinc-400 truncate">
            {peakPoint ? `${peakPoint.label} (${peakPoint.txCount} tx)` : "Belum ada data"}
          </p>
        </div>
      </div>

      {/* Interactive selected point banner (for mobile tap) */}
      {activePoint && (
        <div className="flex items-center justify-between rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-1.5 text-xs text-teal-950">
          <span>
            <strong>{activePoint.label}</strong> ·{" "}
            <span className="font-mono font-semibold tabular-nums">
              {formatRupiah(activePoint.revenue)}
            </span>{" "}
            ({activePoint.txCount} transaksi)
          </span>
          <button
            type="button"
            onClick={() => setSelectedKey(null)}
            className="text-[11px] font-medium text-teal-700 hover:underline"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Bar chart with Y-axis guide lines */}
      <div className="relative flex gap-2.5">
        {/* Y-axis scale labels */}
        <div className="hidden sm:flex flex-col justify-between text-right text-[10px] font-mono text-zinc-400 tabular-nums py-1 w-14 shrink-0 h-48">
          <span>{formatCompactRupiah(maxVal)}</span>
          <span>{formatCompactRupiah(Math.round(maxVal / 2))}</span>
          <span>Rp 0</span>
        </div>

        <div className="flex-1 min-w-0">
          <div className="relative h-48 flex items-end gap-1 sm:gap-2 pt-5 pb-0.5 border-b border-zinc-200">
            {/* Horizontal dashed gridlines */}
            <div className="pointer-events-none absolute inset-x-0 top-5 border-t border-dashed border-zinc-200/80" />
            <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-zinc-200/70" />

            {data.map((d, idx) => {
              const pct =
                d.revenue > 0
                  ? Math.max(8, (d.revenue / scaleMax) * 100)
                  : 2.5;
              const isPeak = peakPoint?.dateKey === d.dateKey && d.revenue > 0;
              const isSelected = selectedKey === d.dateKey;
              // Smart tooltip horizontal alignment so leftmost/rightmost tooltips never clip
              const tooltipAlign =
                idx === 0
                  ? "left-0"
                  : idx === data.length - 1
                  ? "right-0"
                  : "left-1/2 -translate-x-1/2";

              return (
                <button
                  key={d.dateKey}
                  type="button"
                  onClick={() =>
                    setSelectedKey((cur) =>
                      cur === d.dateKey ? null : d.dateKey
                    )
                  }
                  aria-label={`${d.label}: ${formatRupiah(d.revenue)}, ${d.txCount} transaksi`}
                  className="flex-1 h-full flex flex-col items-center justify-end group relative focus:outline-none"
                >
                  {/* Hover tooltip */}
                  <div
                    className={`pointer-events-none opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity absolute -top-9 ${tooltipAlign} z-20 whitespace-nowrap rounded-lg bg-zinc-900 px-2.5 py-1 text-[10px] font-mono text-white shadow-lg`}
                  >
                    <span className="text-zinc-400 mr-1.5">{d.label}</span>
                    {formatRupiah(d.revenue)} · {d.txCount} tx
                  </div>
                  <div
                    style={{ height: `${pct}%` }}
                    className={`w-full max-w-[38px] rounded-t-lg transition-all duration-200 ${
                      d.revenue > 0
                        ? isSelected
                          ? "bg-zinc-900 ring-2 ring-teal-500/40"
                          : isPeak
                          ? "bg-gradient-to-t from-teal-700 to-teal-500 shadow-sm group-hover:from-teal-800 group-hover:to-teal-600"
                          : "bg-teal-600/85 group-hover:bg-teal-700"
                        : "bg-zinc-200/75 group-hover:bg-zinc-300"
                    }`}
                  />
                </button>
              );
            })}
          </div>

          {/* X-axis labels */}
          <div className="flex items-center gap-1 sm:gap-2 mt-2">
            {data.map((d, i) => {
              const showLabel =
                data.length <= 10 ||
                i === 0 ||
                i === data.length - 1 ||
                i % 5 === 0;
              const isToday = i === data.length - 1;
              return (
                <div
                  key={d.dateKey}
                  className={`flex-1 text-center text-[10px] font-mono truncate ${
                    isToday
                      ? "font-semibold text-zinc-900"
                      : "text-zinc-500"
                  }`}
                >
                  {showLabel ? d.label : ""}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
