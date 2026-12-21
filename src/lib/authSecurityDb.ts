import {
  supabase,
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  isSupabaseConfigured,
  ensureAuthenticatedClient,
  type AppRole,
} from "@/lib/supabase";

export interface AuthSecurityPolicyRow {
  id: string;
  policy_key: string;
  min_password_length: number;
  require_uppercase: boolean;
  require_lowercase: boolean;
  require_number: boolean;
  require_special_char: boolean;
  hibp_client_kanonymity_enabled: boolean;
  hibp_edge_verification_enabled: boolean;
  hibp_supabase_dashboard_enabled: boolean;
  session_idle_timeout_minutes: number;
  require_admin_approval: boolean;
  block_plaintext_demo_passwords: boolean;
  updated_at: string;
}

export interface StationCredentialRow {
  user_id: string;
  email: string;
  assigned_role: AppRole;
  badge_id: string | null;
  station: string | null;
  approval_status: "pending" | "approved" | "rejected";
  email_confirmed: boolean;
  can_clear_cases: boolean;
  last_live_login_at: string | null;
  last_hibp_check_at: string | null;
  last_hibp_clean: boolean | null;
  last_cross_browser_verified_at: string | null;
  verified_by: string | null;
  updated_at: string;
}

export interface AuthVerificationRunRow {
  id: string;
  actor_id: string | null;
  actor_role: string;
  verification_kind:
    | "HIBP_K_ANONYMITY_CHECK"
    | "SESSION_JWT_CHECK"
    | "CROSS_BROWSER_RBAC_CHECK"
    | "POLICY_AUDIT"
    | "SUPERVISOR_CLEARANCE_CHECK";
  status: "PASS" | "WARN" | "FAIL";
  target_email: string | null;
  hibp_prefix: string | null;
  hibp_breach_count: number | null;
  origin_host: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export interface AuthSecurityDashboardPayload {
  policy: AuthSecurityPolicyRow;
  station_accounts: StationCredentialRow[];
  recent_verifications: AuthVerificationRunRow[];
  metrics: {
    total_checks: number;
    clean_checks: number;
    blocked_leaks: number;
    cross_browser_checks: number;
  };
  auth_users_with_profile: number;
  auth_users_confirmed: number;
  dashboard_remediation: {
    advisor_lint: string;
    requires_pro_plan_toggle: boolean;
    dashboard_path: string;
    management_api_patch: string;
    sql_note: string;
  };
}

export async function fetchAuthSecurityPolicy(): Promise<AuthSecurityPolicyRow | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const token = await ensureAuthenticatedClient();
    if (!token) return null;
    const { data, error } = await supabase
      .from("auth_security_policies")
      .select("*")
      .eq("policy_key", "default")
      .maybeSingle();
    if (error || !data) return null;
    return data as AuthSecurityPolicyRow;
  } catch {
    return null;
  }
}

export async function fetchAuthSecurityDashboard(): Promise<AuthSecurityDashboardPayload | null> {
  if (!isSupabaseConfigured) return null;
  const token = await ensureAuthenticatedClient();
  if (!token) return null;
  const { data, error } = await supabase.rpc("get_auth_security_dashboard");
  if (error || !data) return null;
  return data as unknown as AuthSecurityDashboardPayload;
}

export async function syncStationLoginToDb(): Promise<void> {
  if (!isSupabaseConfigured) return;
  try {
    const token = await ensureAuthenticatedClient();
    if (!token) return;
    const originHost = typeof window !== "undefined" ? window.location.host : null;
    await supabase.rpc("sync_my_station_login", { p_origin_host: originHost });
  } catch {
    // Non-blocking telemetry sync
  }
}

export async function runLiveAuthVerification(params?: {
  verificationKind?:
    | "SESSION_JWT_CHECK"
    | "CROSS_BROWSER_RBAC_CHECK"
    | "SUPERVISOR_CLEARANCE_CHECK";
  browserLabel?: string;
}): Promise<{
  verified: boolean;
  runId: string;
  userId: string;
  email: string;
  role: AppRole;
  approvalStatus: string;
  canClearCases: boolean;
  verifiedAt: string;
}> {
  if (!isSupabaseConfigured) {
    throw new Error("Supabase configuration is required for live auth verification.");
  }
  const token = await ensureAuthenticatedClient();
  if (!token) {
    throw new Error("Sign in with live Supabase credentials before verifying station session.");
  }
  const originHost = typeof window !== "undefined" ? window.location.host : null;
  const res = await fetch(`${SUPABASE_URL}/functions/v1/auth-security-check`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      apikey: SUPABASE_ANON_KEY,
    },
    body: JSON.stringify({
      action: "verify-session",
      verificationKind: params?.verificationKind ?? "CROSS_BROWSER_RBAC_CHECK",
      originHost,
      browserLabel:
        params?.browserLabel ??
        (typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 75) : "browser"),
    }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || `Live auth verification failed (${res.status})`);
  }
  return payload;
}

export async function recordHibpCheckOutcome(params: {
  clean: boolean;
  breachCount?: number;
  sha1Prefix?: string | null;
  context?: "register" | "password_update" | "policy_check";
}): Promise<void> {
  if (!isSupabaseConfigured) return;
  try {
    const token = await ensureAuthenticatedClient();
    if (!token) return;
    const originHost = typeof window !== "undefined" ? window.location.host : null;
    await fetch(`${SUPABASE_URL}/functions/v1/auth-security-check`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        apikey: SUPABASE_ANON_KEY,
      },
      body: JSON.stringify({
        action: "record-hibp-outcome",
        clean: params.clean,
        breachCount: params.breachCount ?? (params.clean ? 0 : 1),
        sha1Prefix: params.sha1Prefix ?? null,
        context: params.context ?? "password_update",
        originHost,
      }),
    });
  } catch {
    // Non-blocking audit logging
  }
}
