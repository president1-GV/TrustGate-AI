import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_ROLES = new Set(["officer", "supervisor", "admin", "analyst"]);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json",
    },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ error: "Server configuration missing" }, 500);
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return jsonResponse({ error: "Missing or invalid Authorization header" }, 401);
    }

    const token = authHeader.slice(7).trim();
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: userData, error: authError } = await supabaseAdmin.auth.getUser(token);
    if (authError || !userData?.user) {
      return jsonResponse({ error: "Unauthorized session" }, 401);
    }
    const caller = userData.user;

    const { data: roleRows, error: roleError } = await supabaseAdmin
      .from("user_roles")
      .select("roles(name)")
      .eq("user_id", caller.id);

    if (roleError) {
      return jsonResponse({ error: "Failed to verify caller role" }, 500);
    }

    const roles = (roleRows ?? [])
      .map((r: { roles?: { name?: string } | { name?: string }[] | null }) =>
        Array.isArray(r.roles) ? r.roles[0]?.name : r.roles?.name
      )
      .filter((n): n is string => Boolean(n));

    if (!roles.includes("admin")) {
      return jsonResponse({ error: "Forbidden: admin role required" }, 403);
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return jsonResponse({ error: "Invalid JSON payload" }, 400);
    }

    const action = typeof body.action === "string" ? body.action.trim().toLowerCase() : "";
    const requestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    const targetRole =
      typeof body.targetRole === "string" && VALID_ROLES.has(body.targetRole.trim().toLowerCase())
        ? body.targetRole.trim().toLowerCase()
        : null;

    if (!["admit", "deny"].includes(action)) {
      return jsonResponse({ error: "Invalid action: expected 'admit' or 'deny'" }, 400);
    }
    if (!UUID_REGEX.test(requestId)) {
      return jsonResponse({ error: "Invalid requestId UUID" }, 400);
    }

    const { data: existingReq, error: fetchError } = await supabaseAdmin
      .from("member_access_requests")
      .select("*")
      .eq("id", requestId)
      .maybeSingle();

    if (fetchError) {
      return jsonResponse({ error: "Database lookup failed" }, 500);
    }
    if (!existingReq) {
      return jsonResponse({ error: "Authorization request not found" }, 404);
    }

    if (action === "deny" && existingReq.user_id === caller.id) {
      return jsonResponse({ error: "Administrators cannot deny their own active account" }, 400);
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
      return jsonResponse({ error: updateReqError?.message ?? "Failed to update request" }, 500);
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

    return jsonResponse({ success: true, request: updatedReq }, 200);
  } catch (err) {
    console.error("[admin-member-access] Unhandled error:", err);
    return jsonResponse({ error: err instanceof Error ? err.message : "Internal server error" }, 500);
  }
});
