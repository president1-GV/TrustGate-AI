import { z } from "zod";

export const PASSWORD_MIN_LENGTH = 12;

export const PASSWORD_REQUIREMENTS_HINT =
  "Min. 12 characters (uppercase, lowercase, number, special char)";

export const LEAKED_PASSWORD_ERROR =
  "This password has appeared in a known data breach and cannot be used. Please choose a unique password.";

export interface LeakCheckOptions {
  /**
   * Skip external network lookup when running under Vitest (`MODE === "test"`).
   * Defaults to true so component/unit tests stay deterministic and offline-safe.
   */
  skipExternalInTest?: boolean;
  /** Timeout in milliseconds for the HIBP k-Anonymity lookup (default: 2500ms). */
  timeoutMs?: number;
  /** Optional fetch implementation override for testing or custom runtimes. */
  fetchImpl?: typeof fetch;
}

function isVitestTestMode(): boolean {
  try {
    return (
      typeof import.meta !== "undefined" &&
      (import.meta as { env?: { MODE?: string } }).env?.MODE === "test"
    );
  } catch {
    return false;
  }
}

async function sha1HexUpper(value: string): Promise<string | null> {
  if (!globalThis.crypto?.subtle) {
    return null;
  }
  const bytes = new TextEncoder().encode(value);
  const digest = await globalThis.crypto.subtle.digest("SHA-1", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

export function validatePasswordPolicy(password: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters`;
  }
  if (!/[A-Z]/.test(password)) {
    return "Password must include at least one uppercase letter";
  }
  if (!/[a-z]/.test(password)) {
    return "Password must include at least one lowercase letter";
  }
  if (!/[0-9]/.test(password)) {
    return "Password must include at least one number";
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return "Password must include at least one special character";
  }
  return null;
}

/**
 * Checks whether a password appears in known public breaches using the
 * Have I Been Pwned k-Anonymity range API (only the first 5 uppercase hex chars
 * of the SHA-1 hash are sent; the plaintext password and full hash never leave the browser).
 * Fails open (returns null) when offline, air-gapped, or if the API is unreachable.
 */
export async function validatePasswordNotLeaked(
  password: string,
  opts: LeakCheckOptions = {}
): Promise<string | null> {
  const skipInTest = opts.skipExternalInTest ?? true;
  if (skipInTest && isVitestTestMode()) {
    return null;
  }
  if (!password) {
    return null;
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return null;
  }

  const hashHex = await sha1HexUpper(password);
  if (!hashHex || hashHex.length < 6) {
    return null;
  }

  const prefix = hashHex.slice(0, 5);
  const suffix = hashHex.slice(5);
  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== "function") {
    return null;
  }

  const timeoutMs = opts.timeoutMs ?? 2500;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : undefined;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;

  const parseRangeBody = (body: string): string | null => {
    const lines = body.split(/\r?\n/);
    for (const line of lines) {
      const [candidateSuffix, countRaw] = line.split(":");
      if (!candidateSuffix || !countRaw) continue;
      if (candidateSuffix.trim().toUpperCase() !== suffix) continue;
      const count = Number.parseInt(countRaw.trim(), 10);
      if (Number.isFinite(count) && count > 0) {
        return LEAKED_PASSWORD_ERROR;
      }
    }
    return null;
  };

  try {
    // Prefer Supabase Edge HIBP k-Anonymity check when no custom fetchImpl override is supplied
    if (!opts.fetchImpl) {
      try {
        const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
        const supaUrl = metaEnv?.VITE_SUPABASE_URL?.trim()?.replace(/\/+$/, "") ?? "";
        const anonKey = metaEnv?.VITE_SUPABASE_ANON_KEY?.trim() ?? "";
        if (supaUrl.startsWith("https://") && supaUrl.includes(".supabase.co")) {
          const edgeRes = await fetchFn(`${supaUrl}/functions/v1/auth-security-check`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(anonKey ? { apikey: anonKey } : {}),
            },
            body: JSON.stringify({ action: "hibp-check", sha1Prefix: prefix }),
            signal: controller?.signal,
          });
          if (edgeRes.ok) {
            const payload = await edgeRes.json().catch(() => null);
            if (payload && typeof payload.rangeBody === "string") {
              return parseRangeBody(payload.rangeBody);
            }
          }
        }
      } catch {
        // Fall through cleanly to direct HIBP k-Anonymity range API
      }
    }

    const response = await fetchFn(`https://api.pwnedpasswords.com/range/${prefix}`, {
      method: "GET",
      signal: controller?.signal,
    });
    if (!response.ok) {
      return null;
    }
    const body = await response.text();
    return parseRangeBody(body);
  } catch {
    return null;
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export const passwordPolicySchema = z.string().superRefine((val, ctx) => {
  const err = validatePasswordPolicy(val);
  if (err) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: err,
    });
  }
});
