"use client";

import React from "react";
import type { LucideIcon } from "lucide-react";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: string;
  tone?: "neutral" | "success" | "warning";
  compact?: boolean;
  action?: {
    label: string;
    onClick: () => void;
    variant?: "primary" | "secondary";
  };
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  tone = "neutral",
  compact = false,
  action,
}: EmptyStateProps) {
  const iconStyle =
    tone === "success"
      ? "bg-emerald-50 text-emerald-600 border-emerald-100"
      : tone === "warning"
      ? "bg-amber-50 text-amber-600 border-amber-100"
      : "bg-zinc-100 text-zinc-400 border-zinc-200/70";

  return (
    <div
      className={`flex flex-col items-center justify-center text-center ${
        compact ? "py-8 px-4" : "py-14 px-6"
      }`}
    >
      <div
        className={`flex items-center justify-center rounded-full border ${iconStyle} ${
          compact ? "h-11 w-11 mb-3" : "h-14 w-14 mb-4"
        }`}
      >
        <Icon className={compact ? "h-5 w-5 stroke-[1.6]" : "h-6 w-6 stroke-[1.5]"} />
      </div>
      <h3
        className={`font-semibold text-zinc-900 ${
          compact ? "text-xs" : "text-sm"
        }`}
      >
        {title}
      </h3>
      {description && (
        <p
          className={`text-zinc-500 mt-1 max-w-xs leading-relaxed ${
            compact ? "text-[11px]" : "text-xs"
          }`}
        >
          {description}
        </p>
      )}
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          className={`mt-4 rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
            action.variant === "secondary"
              ? "border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
              : "bg-teal-700 text-white hover:bg-teal-800"
          }`}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}
