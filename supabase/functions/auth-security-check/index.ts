import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  Vary: "Origin",
};
const ORIGINS = [
  "https://trustgate-ai-ten.vercel.app",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173",
];
function corsFor(req: Request) {
  const allow = (Deno.env.get("ALLOWED_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const list = allow.length ? allow : ORIGINS;
  const orig = (req.headers.get("Origin") ?? "").trim();
  if (!orig) return { h: { ...CORS }, ok: true };
  const ok = list.includes(orig);
  return { h: ok ? { ...CORS, "Access-Control-Allow-Origin": orig } : { ...CORS }, ok };
}
const json = (b: unknown, s = 200, h: Record<string, string> = CORS) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...h, "Content-Type": "application/json" } });
const HEX5 = /^[0-9A-F]{5}$/;

Deno.serve(async (req: Request) => {
  const { h, ok } = corsFor(req);
  const send = (b: unknown, s = 200) => json(b, s, h);
  if (!ok) return send({ error: "Origin not allowed" }, 403);
  if (req.method === "OPTIONS") return new Response("ok", { headers: h });
  if (req.method !== "POST") return send({ error: "Method not allowed" }, 405);
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") return send({ error: "Invalid JSON" }, 400);
    const action = typeof body.action === "string" ? body.action.trim() : "";

    if (action === "hibp-check") {
      const prefix = typeof body.sha1Prefix === "string" ? body.sha1Prefix.trim().toUpperCase() : "";
      if (!HEX5.test(prefix)) return send({ error: "Invalid sha1Prefix" }, 400);
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3500);
      try {
        const r = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
          headers: { "Add-Padding": "true" },
          signal: ctrl.signal,
        });
        if (!r.ok) return send({ error: `HIBP status ${r.status}` }, 502);
        return send({ ok: true, prefix, rangeBody: await r.text(), provider: "supabase-edge-hibp-k-anonymity", checkedAt: new Date().toISOString() }, 200);
      } finally { clearTimeout(t); }
    }

    const url = Deno.env.get("SUPABASE_URL") ?? "";
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!url || !key) return send({ error: "Server configuration missing" }, 500);
    const ah = req.headers.get("Authorization") ?? "";
    if (!ah.startsWith("Bearer ")) return send({ error: "Missing or invalid Authorization header" }, 401);

    const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: uData, error: uErr } = await admin.auth.getUser(ah.slice(7).trim());
    if (uErr || !uData?.user) return send({ error: "Unauthorized session" }, 401);
    const caller = uData.user;

    const [{ data: profile }, { data: rRows }] = await Promise.all([
      admin.from("profiles").select("status, badge_id, station, display_name").eq("id", caller.id).maybeSingle(),
      admin.from("user_roles").select("roles(name)").eq("user_id", caller.id),
    ]);
    if (!profile || profile.status !== "approved") return send({ error: "Forbidden: approved station clearance required" }, 403);

    const names = (rRows ?? []).map((r: { roles?: { name?: string } | { name?: string }[] | null }) =>
      Array.isArray(r.roles) ? r.roles[0]?.name : r.roles?.name).filter((n): n is string => Boolean(n));
    const role = ["admin", "supervisor", "officer", "analyst"].find((x) => names.includes(x)) ?? "officer";
    const canClear = role === "admin" || role === "supervisor";
    const now = new Date().toISOString();

    if (action === "record-hibp-outcome") {
      const clean = body.clean === true;
      const breachCount = typeof body.breachCount === "number" && body.breachCount >= 0 ? Math.floor(body.breachCount) : (clean ? 0 : 1);
      const prefix = typeof body.sha1Prefix === "string" && HEX5.test(body.sha1Prefix.trim().toUpperCase()) ? body.sha1Prefix.trim().toUpperCase() : null;
      const originHost = typeof body.originHost === "string" ? body.originHost.trim().slice(0, 120) : null;
      await admin.from("station_credential_registry").upsert({
        user_id: caller.id, email: caller.email ?? "", assigned_role: role, badge_id: profile.badge_id ?? null,
        station: profile.station ?? null, approval_status: profile.status, email_confirmed: Boolean(caller.email_confirmed_at),
        can_clear_cases: canClear, last_hibp_check_at: now, last_hibp_clean: clean, updated_at: now,
      }, { onConflict: "user_id" });
      const { data: runRow, error: insErr } = await admin.from("auth_security_verification_runs").insert([{
        actor_id: caller.id, actor_role: role, verification_kind: "HIBP_K_ANONYMITY_CHECK", status: clean ? "PASS" : "FAIL",
        target_email: caller.email ?? null, hibp_prefix: prefix, hibp_breach_count: breachCount, origin_host: originHost,
        details: { context: typeof body.context === "string" ? body.context.slice(0, 40) : "password_update", provider: "haveibeenpwned-k-anonymity" },
      }]).select("id").single();
      if (insErr) {
        console.error("[auth-security-check] record-hibp-outcome insert error:", insErr.message);
        return send({ error: "Failed to record security verification outcome" }, 500);
      }
      return send({ recorded: true, runId: runRow?.id, clean, breachCount, checkedAt: now }, 200);
    }

    if (action === "verify-session") {
      const reqKind = typeof body.verificationKind === "string" ? body.verificationKind.trim() : "SESSION_JWT_CHECK";
      const kind = new Set(["SESSION_JWT_CHECK", "CROSS_BROWSER_RBAC_CHECK", "SUPERVISOR_CLEARANCE_CHECK"]).has(reqKind) ? reqKind : "SESSION_JWT_CHECK";
      if (kind === "SUPERVISOR_CLEARANCE_CHECK" && !canClear) return send({ error: "Forbidden: supervisor or admin role required" }, 403);
      const originHost = typeof body.originHost === "string" ? body.originHost.trim().slice(0, 120) : null;
      const browserLabel = typeof body.browserLabel === "string" ? body.browserLabel.trim().slice(0, 80) : null;
      await admin.from("station_credential_registry").upsert({
        user_id: caller.id, email: caller.email ?? "", assigned_role: role, badge_id: profile.badge_id ?? null,
        station: profile.station ?? null, approval_status: profile.status, email_confirmed: Boolean(caller.email_confirmed_at),
        can_clear_cases: canClear, last_live_login_at: now,
        ...(kind === "CROSS_BROWSER_RBAC_CHECK" ? { last_cross_browser_verified_at: now, verified_by: caller.id } : {}),
        updated_at: now,
      }, { onConflict: "user_id" });
      const { data: runRow, error: runErr } = await admin.from("auth_security_verification_runs").insert([{
        actor_id: caller.id, actor_role: role, verification_kind: kind, status: "PASS", target_email: caller.email ?? null,
        origin_host: originHost, details: { can_clear_cases: canClear, approval_status: profile.status, browser_label: browserLabel, email_confirmed: Boolean(caller.email_confirmed_at) },
      }]).select("id").single();
      if (runErr) {
        console.error("[auth-security-check] verify-session insert error:", runErr.message);
        return send({ error: "Failed to record session verification" }, 500);
      }
      return send({ verified: true, runId: runRow?.id, userId: caller.id, email: caller.email, role, approvalStatus: profile.status, canClearCases: canClear, verifiedAt: now }, 200);
    }

    return send({ error: "Unsupported action" }, 400);
  } catch (err) {
    console.error("[auth-security-check] unhandled error:", err instanceof Error ? err.message : String(err));
    return send({ error: "Internal server error" }, 500);
  }
});
