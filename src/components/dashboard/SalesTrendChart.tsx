"use client";

import React from "react";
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

export function SalesTrendChart({ data }: SalesTrendChartProps) {
  const maxVal = Math.max(1, ...data.map((d) => d.revenue));
  const total = data.reduce((s, d) => s + d.revenue, 0);

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-2">
        <div>
          <p className="text-[11px] text-zinc-500">Total Periode Grafik</p>
          <p className="font-mono text-lg font-semibold tabular-nums text-zinc-900">
            {formatRupiah(total)}
          </p>
        </div>
        <span className="text-[11px] text-zinc-400">
          {data.reduce((s, d) => s + d.txCount, 0)} transaksi
        </span>
      </div>

      <div className="h-44 flex items-end gap-1.5 sm:gap-2 pt-6 border-b border-zinc-200 pb-1">
        {data.map((d) => {
          const pct = Math.max(d.revenue > 0 ? 6 : 2, (d.revenue / maxVal) * 100);
          return (
            <div
              key={d.dateKey}
              className="flex-1 h-full flex flex-col items-center justify-end group relative"
            >
              {/* Hover tooltip */}
              <div className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute -top-9 left-1/2 -translate-x-1/2 z-10 whitespace-nowrap rounded-lg bg-zinc-900 px-2 py-1 text-[10px] font-mono text-white shadow-md">
                {formatRupiah(d.revenue)} · {d.txCount} tx
              </div>
              <div
                style={{ height: `${pct}%` }}
                className={`w-full max-w-[36px] rounded-t-md transition-all ${
                  d.revenue > 0
                    ? "bg-teal-600 group-hover:bg-teal-700"
                    : "bg-zinc-200/80"
                }`}
              />
            </div>
          );
        })}
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2">
        {data.map((d, i) => {
          const showLabel =
            data.length <= 10 || i === 0 || i === data.length - 1 || i % 5 === 0;
          return (
            <div
              key={d.dateKey}
              className="flex-1 text-center text-[10px] text-zinc-500 font-mono truncate"
            >
              {showLabel ? d.label : ""}
            </div>
          );
        })}
      </div>
    </div>
  );
}
