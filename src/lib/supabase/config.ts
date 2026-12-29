export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || "";
export const SUPABASE_ANON_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || "";

export const IS_SUPABASE_CONFIGURED = Boolean(
  SUPABASE_URL &&
    SUPABASE_ANON_KEY &&
    SUPABASE_URL.startsWith("http") &&
    !SUPABASE_URL.includes("your-project")
);

export const DISCOUNT_PIN_THRESHOLD_PCT = Number(
  process.env.NEXT_PUBLIC_DISCOUNT_PIN_THRESHOLD ?? 10
);
