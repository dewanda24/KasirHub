const DEFAULT_SALT = "kasirhub-v1-salt:";

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Pure salted SHA-256 hash using Web Crypto API for demo/local mode.
 * In Supabase mode, PIN verification always runs server-side via pgcrypto RPC.
 */
export async function hashPin(pin: string, salt = DEFAULT_SALT): Promise<string> {
  const normalized = `${salt}${pin.trim()}`;
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const enc = new TextEncoder().encode(normalized);
    const digest = await crypto.subtle.digest("SHA-256", enc);
    return `sha256:${toHex(digest)}`;
  }
  // Fallback deterministic hash only for non-secure contexts
  let h = 5381;
  for (let i = 0; i < normalized.length; i++) {
    h = (h * 33) ^ normalized.charCodeAt(i);
  }
  return `fb:${(h >>> 0).toString(16)}`;
}

export async function verifyPinHash(
  pin: string,
  expectedHash?: string | null
): Promise<boolean> {
  if (!expectedHash || !pin.trim()) return false;
  const computed = await hashPin(pin);
  return computed === expectedHash;
}

/** Precomputed salted SHA-256 hash for default demo PIN "123456" */
export const DEMO_OWNER_PIN_PLAIN = "123456";
