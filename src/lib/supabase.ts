import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/supabase";

const FALLBACK_UNCONFIGURED_URL = "https://unconfigured.supabase.invalid";
const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

function readSupabaseConfig(): {
  url: string;
  anonKey: string;
  configured: boolean;
} {
  const rawUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? "";
  const rawKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? "";

  const isValidUrl = rawUrl.startsWith("https://") && rawUrl.includes(".supabase.co");
  const isValidKey =
    rawKey.length > 16 &&
    !rawKey.includes("your-supabase") &&
    !rawKey.startsWith("ik_") &&
    !rawKey.includes("service_role");

  if (!isValidUrl || !isValidKey) {
    if (typeof console !== "undefined") {
      console.error(
        "[TrustGate Supabase] Missing or invalid VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. Configure public client keys in .env.local."
      );
    }
    return {
      url: isValidUrl ? rawUrl : FALLBACK_UNCONFIGURED_URL,
      anonKey: isValidKey ? rawKey : "unconfigured-public-key",
      configured: false,
    };
  }

  return {
    url: rawUrl.replace(/\/+$/, ""),
    anonKey: rawKey,
    configured: true,
  };
}

const config = readSupabaseConfig();

export const SUPABASE_URL = config.url;
export const SUPABASE_ANON_KEY = config.anonKey;
export const isSupabaseConfigured = config.configured;

const EPHEMERAL_SESSION_FLAG = "tg_ephemeral_session";

function createAdaptiveAuthStorage(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  return {
    get length() {
      return window.localStorage.length;
    },
    clear() {
      try {
        window.sessionStorage.removeItem(EPHEMERAL_SESSION_FLAG);
        window.localStorage.clear();
      } catch {}
    },
    key(index: number) {
      return window.localStorage.key(index);
    },
    getItem(key: string) {
      try {
        if (window.sessionStorage.getItem(EPHEMERAL_SESSION_FLAG) === "1") {
          return window.sessionStorage.getItem(key);
        }
        return window.sessionStorage.getItem(key) ?? window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string) {
      try {
        if (window.sessionStorage.getItem(EPHEMERAL_SESSION_FLAG) === "1") {
          window.sessionStorage.setItem(key, value);
          window.localStorage.removeItem(key);
        } else {
          window.localStorage.setItem(key, value);
          window.sessionStorage.removeItem(key);
        }
      } catch {}
    },
    removeItem(key: string) {
      try {
        window.sessionStorage.removeItem(key);
        window.localStorage.removeItem(key);
      } catch {}
    },
  };
}

export function setAuthPersistencePreference(rememberMe: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (rememberMe) {
      window.sessionStorage.removeItem(EPHEMERAL_SESSION_FLAG);
    } else {
      window.sessionStorage.setItem(EPHEMERAL_SESSION_FLAG, "1");
      window.localStorage.removeItem("trustgate-sb-auth");
    }
  } catch {}
}

export function clearAdaptiveAuthStorage(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(EPHEMERAL_SESSION_FLAG);
    window.sessionStorage.removeItem("trustgate-sb-auth");
    window.localStorage.removeItem("trustgate-sb-auth");
  } catch {}
}

export const supabase: SupabaseClient<Database> = createClient<Database>(
  config.url,
  config.anonKey,
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      storageKey: "trustgate-sb-auth",
      storage: createAdaptiveAuthStorage(),
    },
  }
);

/**
 * Safely inspects a JWT string to determine if it is malformed or expired.
 */
export function isTokenExpired(token: string | null | undefined): boolean {
  if (!token || typeof token !== "string") return true;
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return true;
    const base64Url = parts[1];
    const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split("")
        .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
        .join("")
    );
    const parsed = JSON.parse(jsonPayload);
    if (!parsed.exp) return false;
    return parsed.exp * 1000 <= Date.now() + 30_000;
  } catch {
    return true;
  }
}

/**
 * Ensures Supabase auth session holds a valid non-expired JWT access token.
 * Refreshes session cleanly if near expiration. Returns access_token or null.
 */
export async function ensureAuthenticatedClient(): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) return null;
    const session = data?.session;
    if (!session?.access_token) return null;

    if (!isTokenExpired(session.access_token)) {
      return session.access_token;
    }

    const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession();
    if (refreshError || !refreshed?.session?.access_token) {
      return null;
    }
    return isTokenExpired(refreshed.session.access_token)
      ? null
      : refreshed.session.access_token;
  } catch {
    return null;
  }
}

export type AppRole = "officer" | "supervisor" | "admin" | "analyst";

export type Permission =
  | "cases:create"
  | "cases:view_assigned"
  | "cases:view_all"
  | "cases:review"
  | "cases:approve"
  | "cases:risk_override"
  | "documents:upload"
  | "reports:access"
  | "reports:generate"
  | "analytics:view"
  | "models:inspect"
  | "models:manage"
  | "datasets:review"
  | "datasets:manage"
  | "security:view"
  | "audit:view"
  | "users:manage"
  | "system:manage";

const ROLE_PERMISSIONS: Record<AppRole, Set<Permission>> = {
  admin: new Set<Permission>([
    "cases:create",
    "cases:view_assigned",
    "cases:view_all",
    "cases:review",
    "cases:approve",
    "cases:risk_override",
    "documents:upload",
    "reports:access",
    "reports:generate",
    "analytics:view",
    "models:inspect",
    "models:manage",
    "datasets:review",
    "datasets:manage",
    "security:view",
    "audit:view",
    "users:manage",
    "system:manage",
  ]),
  supervisor: new Set<Permission>([
    "cases:create",
    "cases:view_assigned",
    "cases:view_all",
    "cases:review",
    "cases:approve",
    "cases:risk_override",
    "documents:upload",
    "reports:access",
    "reports:generate",
    "analytics:view",
    "models:inspect",
    "datasets:review",
    "audit:view",
  ]),
  officer: new Set<Permission>([
    "cases:create",
    "cases:view_assigned",
    "documents:upload",
  ]),
  analyst: new Set<Permission>([
    "cases:view_assigned",
    "cases:view_all",
    "analytics:view",
    "models:inspect",
    "datasets:review",
  ]),
};

export function hasPermission(role: AppRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function roleAtLeast(userRole: AppRole, required: AppRole): boolean {
  const rank: Record<AppRole, number> = { analyst: 0, officer: 1, supervisor: 2, admin: 3 };
  return (rank[userRole] ?? 0) >= (rank[required] ?? 0);
}

export async function getCurrentUser() {
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  return data?.user ?? null;
}

export async function getCurrentAppRole(): Promise<AppRole> {
  try {
    const { data, error } = await supabase.rpc("current_app_role");
    if (error) return "officer";
    const role = String(data || "officer").toLowerCase() as AppRole;
    if (role === "admin" || role === "supervisor" || role === "officer" || role === "analyst") {
      return role;
    }
    return "officer";
  } catch {
    return "officer";
  }
}

/**
 * Invokes a verified Supabase Edge Function with the caller's live JWT session.
 */
export async function invokeAuthorizedFunction<T = unknown>(
  functionName: string,
  body: unknown
): Promise<T> {
  const token = await ensureAuthenticatedClient();
  if (!token) {
    throw new Error("Authentication required to call backend service.");
  }

  const { data, error } = await supabase.functions.invoke<T>(functionName, {
    body: body as Record<string, unknown>,
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (error) {
    throw new Error(error.message || `Edge Function '${functionName}' invocation failed.`);
  }
  return data as T;
}

/**
 * Generates a cryptographically random case code: TG-<timestamp36>-<8 hex chars>
 */
export function genCaseCode(): string {
  const stamp = Date.now().toString(36).toUpperCase();
  const buf = new Uint8Array(4);
  crypto.getRandomValues(buf);
  const rand = Array.from(buf)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  return `TG-${stamp}-${rand}`;
}

function normalizeStorageKey(rawKey: string, bucket: string): string {
  const clean = rawKey.trim().replace(/^\/+/, "");
  const storageScheme = `supabase://storage/${bucket}/`;
  if (clean.startsWith(storageScheme)) {
    return clean.slice(storageScheme.length);
  }
  const bucketPrefix = `${bucket}/`;
  if (clean.startsWith(bucketPrefix) && clean.split("/").length > 2) {
    return clean.slice(bucketPrefix.length);
  }
  return clean;
}

/**
 * Authenticated download helper for private Supabase Storage buckets.
 * Fetches the object via SDK blob download or short-lived signed URL (60s).
 */
export async function fetchSecureBlobUrl(bucket: string, key: string): Promise<string> {
  if (!key) return "";
  if (key.startsWith("/specimens/") || key.startsWith("data:") || key.startsWith("blob:")) {
    return key;
  }

  const normalizedKey = normalizeStorageKey(key, bucket);
  if (normalizedKey.includes("..")) {
    throw new Error("Invalid storage object path.");
  }

  const token = await ensureAuthenticatedClient();
  if (!token) {
    throw new Error("Authentication required to download protected evidence.");
  }

  const { data, error } = await supabase.storage.from(bucket).download(normalizedKey);
  if (!error && data) {
    return URL.createObjectURL(data);
  }

  const { data: signedData, error: signedError } = await supabase.storage
    .from(bucket)
    .createSignedUrl(normalizedKey, 60);
  if (!signedError && signedData?.signedUrl) {
    return signedData.signedUrl;
  }

  throw new Error(error?.message || signedError?.message || "Failed to load stored document image.");
}

function extensionForMime(mimeType: string): string {
  switch (mimeType.toLowerCase()) {
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "application/pdf":
      return "pdf";
    default:
      return "jpg";
  }
}

/**
 * Uploads an identity document or capture to the private Supabase Storage bucket
 * under `${userId}/cases/${caseCode}/documents/capture-${ts}-${uuid}.${ext}`.
 */
export async function uploadScreeningDocument(
  file: File,
  caseCode?: string
): Promise<{
  bucket: string;
  key: string;
  url: string;
  size: number;
  mimeType: string;
}> {
  const BUCKET = "screening-documents";
  const mimeType = (file.type || "image/jpeg").toLowerCase();

  if (!ALLOWED_UPLOAD_MIME_TYPES.has(mimeType)) {
    throw new Error(`Unsupported file type '${mimeType}'. Allowed: JPEG, PNG, WebP, PDF.`);
  }
  if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
    throw new Error("File size must be between 1 byte and 20 MB.");
  }

  const token = await ensureAuthenticatedClient();
  if (!token) {
    throw new Error("Authentication required before uploading sensitive documents.");
  }

  const { data: userRes, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userRes?.user?.id) {
    throw new Error("Unable to verify authenticated operator for document upload.");
  }

  const rawCode = (caseCode || genCaseCode()).replace(/[^A-Za-z0-9_-]/g, "");
  const safeCode = rawCode.slice(0, 64) || genCaseCode();
  let safeRandom: string;
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    safeRandom = crypto.randomUUID();
  } else {
    const buf = new Uint8Array(16);
    crypto.getRandomValues(buf);
    safeRandom = Array.from(buf)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  const ext = extensionForMime(mimeType);
  const key = `${userRes.user.id}/cases/${safeCode}/documents/capture-${Date.now()}-${safeRandom}.${ext}`;

  const { data, error } = await supabase.storage.from(BUCKET).upload(key, file, {
    contentType: mimeType,
    cacheControl: "private, max-age=3600",
    upsert: false,
  });

  if (error || !data?.path) {
    throw new Error(error?.message || "Failed to upload document to Supabase private storage.");
  }

  return {
    bucket: BUCKET,
    key: data.path,
    url: `supabase://storage/${BUCKET}/${data.path}`,
    size: file.size,
    mimeType,
  };
}

/**
 * Cleanly subscribes to Supabase Realtime postgres_changes and returns a teardown callback.
 */
export function subscribeToRealtimeTable(
  channelName: string,
  table: string,
  onEvent: (payload: { eventType: string; new: Record<string, unknown>; old: Record<string, unknown> }) => void,
  event: "*" | "INSERT" | "UPDATE" | "DELETE" = "*"
): () => void {
  const isOfflineOrSandbox =
    (typeof navigator !== "undefined" && !navigator.onLine) ||
    (typeof window !== "undefined" && localStorage.getItem("tg_simulate_airgap") === "true");
  if (isOfflineOrSandbox) {
    return () => {};
  }

  const channel: RealtimeChannel = supabase
    .channel(channelName)
    .on(
      "postgres_changes" as any,
      { event, schema: "public", table },
      (payload: any) => {
        onEvent({
          eventType: String(payload?.eventType ?? event),
          new: (payload?.new as Record<string, unknown>) ?? {},
          old: (payload?.old as Record<string, unknown>) ?? {},
        });
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
