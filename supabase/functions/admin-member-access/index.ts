import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const STATIC_CORS_HEADERS = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  Vary: "Origin",
};

const DEFAULT_ALLOWED_ORIGINS = [
  "https://trustgate-ai-ten.vercel.app",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173",
];

function resolveCors(req: Request): { headers: Record<string, string>; originAllowed: boolean } {
  const configured = (Deno.env.get("ALLOWED_ORIGINS") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowList = configured.length > 0 ? configured : DEFAULT_ALLOWED_ORIGINS;
  const reqOrigin = (req.headers.get("Origin") ?? "").trim();
  if (!reqOrigin) {
    return { headers: { ...STATIC_CORS_HEADERS }, originAllowed: true };
  }
  const originAllowed = allowList.includes(reqOrigin);
  return {
    headers: originAllowed
      ? { ...STATIC_CORS_HEADERS, "Access-Control-Allow-Origin": reqOrigin }
      : { ...STATIC_CORS_HEADERS },
    originAllowed,
  };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_ROLES = new Set(["officer", "supervisor", "admin", "analyst"]);

function jsonResponse(body: unknown, status = 200, corsHeaders: Record<string, string> = { ...STATIC_CORS_HEADERS }): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

Deno.serve(async (req: Request) => {
  const { headers: corsHeaders, originAllowed } = resolveCors(req);
  const respond = (body: unknown, status = 200) => jsonResponse(body, status, corsHeaders);
  if (!originAllowed) {
    return respond({ error: "Origin not allowed" }, 403);
  }
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return respond({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !serviceRoleKey) {
      return respond({ error: "Server configuration missing" }, 500);
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return respond({ error: "Missing or invalid Authorization header" }, 401);
    }

    const token = authHeader.slice(7).trim();
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: authError } = await supabaseAdmin.auth.getUser(token);
    if (authError || !userData?.user) {
      return respond({ error: "Unauthorized session" }, 401);
    }
    const caller = userData.user;

    const { data: roleRows, error: roleError } = await supabaseAdmin
      .from("user_roles")
      .select("roles(name)")
      .eq("user_id", caller.id);

    if (roleError) {
      return respond({ error: "Failed to verify caller role" }, 500);
    }

    const roles = (roleRows ?? [])
      .map((r: { roles?: { name?: string } | { name?: string }[] | null }) =>
        Array.isArray(r.roles) ? r.roles[0]?.name : r.roles?.name
      )
      .filter((n): n is string => Boolean(n));

    if (!roles.includes("admin")) {
      return respond({ error: "Forbidden: admin role required" }, 403);
    }

    const { data: callerProfile } = await supabaseAdmin
      .from("profiles")
      .select("status")
      .eq("id", caller.id)
      .maybeSingle();

    if (!callerProfile || callerProfile.status !== "approved") {
      return respond({ error: "Forbidden: active administrator approval required" }, 403);
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return respond({ error: "Invalid JSON payload" }, 400);
    }

    const action = typeof body.action === "string" ? body.action.trim().toLowerCase() : "";
    const requestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    const targetRole =
      typeof body.targetRole === "string" && VALID_ROLES.has(body.targetRole.trim().toLowerCase())
        ? body.targetRole.trim().toLowerCase()
        : null;

    if (!["admit", "deny"].includes(action)) {
      return respond({ error: "Invalid action: expected 'admit' or 'deny'" }, 400);
    }
    if (!UUID_REGEX.test(requestId)) {
      return respond({ error: "Invalid requestId UUID" }, 400);
    }

    const { data: existingReq, error: fetchError } = await supabaseAdmin
      .from("member_access_requests")
      .select("*")
      .eq("id", requestId)
      .maybeSingle();

    if (fetchError) {
      return respond({ error: "Database lookup failed" }, 500);
    }
    if (!existingReq) {
      return respond({ error: "Authorization request not found" }, 404);
    }

    if (action === "deny" && existingReq.user_id === caller.id) {
      return respond({ error: "Administrators cannot deny their own active account" }, 400);
    }

    const now = new Date().toISOString();
    const isAdmit = action === "admit";
    const rejectionReason = isAdmit
      ? null
      : reason || "Administrative security protocol clearance not met.";

    const { data: updatedReq, error: updateReqError } = await supabaseAdmin
      .from("member_access_requests")
      .update({
        status: isAdmit ? "approved" : "rejected",
        approved_by: caller.id,
        approved_at: now,
        rejection_reason: rejectionReason,
        updated_at: now,
      })
      .eq("id", requestId)
      .select("*")
      .single();

    if (updateReqError || !updatedReq) {
      return respond({ error: updateReqError?.message ?? "Failed to update request" }, 500);
    }

    if (existingReq.user_id) {
      await supabaseAdmin
        .from("profiles")
        .update({
          status: isAdmit ? "approved" : "rejected",
          approved_by: caller.id,
          approved_at: now,
          updated_at: now,
        })
        .eq("id", existingReq.user_id);

      if (isAdmit && targetRole) {
        const { data: roleRow } = await supabaseAdmin
          .from("roles")
          .select("id")
          .eq("name", targetRole)
          .maybeSingle();
        if (roleRow?.id) {
          await supabaseAdmin.from("user_roles").delete().eq("user_id", existingReq.user_id);
          await supabaseAdmin.from("user_roles").insert([
            {
              user_id: existingReq.user_id,
              role_id: roleRow.id,
              assigned_by: caller.id,
              assigned_at: now,
            },
          ]);
        }
      }
    }

    await supabaseAdmin.from("audit_logs").insert([
      {
        actor_id: caller.id,
        action: isAdmit ? "MEMBER_ACCESS_ADMITTED" : "MEMBER_ACCESS_DENIED",
        event_type: isAdmit ? "authorization.admitted" : "authorization.denied",
        result: "SUCCESS",
        metadata: {
          request_id: requestId,
          process_id: existingReq.process_id,
          target_user_id: existingReq.user_id,
          target_email: existingReq.email,
          target_role: targetRole ?? existingReq.requested_role,
          rejection_reason: rejectionReason,
        },
      },
    ]);

    try {
      await supabaseAdmin.from("security_events").insert([
        {
          actor_id: caller.id,
          event_type: isAdmit ? "auth.member.admitted" : "auth.member.denied",
          severity: isAdmit ? "INFO" : "MEDIUM",
          message: isAdmit
            ? `Administrator admitted ${existingReq.email} (${existingReq.process_id})`
            : `Administrator rejected ${existingReq.email} (${existingReq.process_id})`,
          metadata: {
            request_id: requestId,
            target_user_id: existingReq.user_id,
            target_role: targetRole ?? existingReq.requested_role,
          },
        },
      ]);
      if (existingReq.user_id) {
        await supabaseAdmin.from("notifications").insert([
          {
            user_id: existingReq.user_id,
            title: isAdmit ? "Station Clearance Approved" : "Station Clearance Rejected",
            body: isAdmit
              ? `Your station authorization (${existingReq.process_id}) has been approved.`
              : `Your authorization request (${existingReq.process_id}) was declined${rejectionReason ? `: ${rejectionReason}` : "."}`,
            kind: isAdmit ? "security" : "high_risk",
          },
        ]);
      }
    } catch {
      // Non-blocking security observability insert
    }

    return respond({ success: true, request: updatedReq }, 200);
  } catch (err) {
    console.error("[admin-member-access] Unhandled error:", err);
    return respond({ error: err instanceof Error ? err.message : "Internal server error" }, 500);
  }
});
