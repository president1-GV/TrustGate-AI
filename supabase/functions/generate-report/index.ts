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
const WRITE_ROLES = new Set(["officer", "supervisor", "admin"]);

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

    const effectiveRoles = roles.length > 0 ? roles : ["officer"];
    if (!effectiveRoles.some((r) => WRITE_ROLES.has(r))) {
      return respond({ error: "Forbidden: analysts cannot generate mutating reports" }, 403);
    }

    const { data: callerProfile } = await supabaseAdmin
      .from("profiles")
      .select("status")
      .eq("id", caller.id)
      .maybeSingle();

    if (!callerProfile || callerProfile.status !== "approved") {
      return respond({ error: "Forbidden: active clearance approval required" }, 403);
    }

    const isSupervisorOrAdmin =
      effectiveRoles.includes("supervisor") || effectiveRoles.includes("admin");

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return respond({ error: "Invalid JSON payload" }, 400);
    }

    const caseId = typeof body.caseId === "string" ? body.caseId.trim() : "";
    if (!UUID_REGEX.test(caseId)) {
      return respond({ error: "Invalid caseId UUID" }, 400);
    }

    const format = body.format === "pdf" ? "pdf" : "json";

    const { data: caseRow, error: caseError } = await supabaseAdmin
      .from("cases")
      .select("*")
      .eq("id", caseId)
      .maybeSingle();

    if (caseError) {
      return respond({ error: "Failed to query case" }, 500);
    }
    if (!caseRow) {
      return respond({ error: "Case not found" }, 404);
    }

    const isOwner = caseRow.created_by === caller.id || caseRow.assigned_to === caller.id;
    if (!isOwner && !isSupervisorOrAdmin) {
      return respond({ error: "Forbidden: case belongs to another operator" }, 403);
    }

    const [docsRes, valRes, riskRes, findingsRes, auditsRes] = await Promise.all([
      supabaseAdmin.from("documents").select("*").eq("case_id", caseId).order("created_at", { ascending: false }),
      supabaseAdmin.from("validation_results").select("*").eq("case_id", caseId),
      supabaseAdmin.from("risk_scores").select("*").eq("case_id", caseId).order("created_at", { ascending: false }).limit(1),
      supabaseAdmin.from("findings").select("*").eq("case_id", caseId),
      supabaseAdmin.from("audit_logs").select("*").eq("case_id", caseId).order("created_at", { ascending: false }).limit(20),
    ]);

    const docs = docsRes.data ?? [];
    const docIds = docs.map((d: { id: string }) => d.id);
    const riskScore = riskRes.data?.[0] ?? null;

    const [ocrRes, mrzRes, tampRes, faceRes, factorsRes] = await Promise.all([
      docIds.length ? supabaseAdmin.from("ocr_results").select("*").in("document_id", docIds).order("created_at", { ascending: false }) : Promise.resolve({ data: [] }),
      docIds.length ? supabaseAdmin.from("mrz_results").select("*").in("document_id", docIds).order("created_at", { ascending: false }) : Promise.resolve({ data: [] }),
      docIds.length ? supabaseAdmin.from("tampering_results").select("*").in("document_id", docIds).order("created_at", { ascending: false }) : Promise.resolve({ data: [] }),
      docIds.length ? supabaseAdmin.from("face_results").select("*").in("document_id", docIds).order("created_at", { ascending: false }) : Promise.resolve({ data: [] }),
      riskScore?.id ? supabaseAdmin.from("risk_factors").select("*").eq("risk_score_id", riskScore.id) : Promise.resolve({ data: [] }),
    ]);

    const ocrIds = (ocrRes.data ?? []).map((o: { id: string }) => o.id);
    const ocrFieldsRes = ocrIds.length
      ? await supabaseAdmin.from("ocr_fields").select("*").in("ocr_result_id", ocrIds)
      : { data: [] };

    const enrichedDocs = docs.map((d: Record<string, unknown>) => {
      const ocr = (ocrRes.data ?? []).find((o: { document_id: string }) => o.document_id === d.id) ?? null;
      return {
        ...d,
        ocr: ocr
          ? {
              ...ocr,
              fields: (ocrFieldsRes.data ?? []).filter((f: { ocr_result_id: string }) => f.ocr_result_id === ocr.id),
            }
          : null,
        mrz: (mrzRes.data ?? []).find((m: { document_id: string }) => m.document_id === d.id) ?? null,
        tampering: (tampRes.data ?? []).find((t: { document_id: string }) => t.document_id === d.id) ?? null,
        face: (faceRes.data ?? []).find((f: { document_id: string }) => f.document_id === d.id) ?? null,
      };
    });

    const riskFactors = factorsRes.data ?? [];
    const now = new Date().toISOString();
    const payload = {
      version: "2.6.0",
      case_id: caseId,
      case_code: caseRow.case_code,
      processing_run_id: docs[0]?.processing_run_id ?? null,
      generated_at: now,
      generated_by: caller.id,
      incomplete_evidence: !riskScore || riskFactors.length === 0,
      sections: {
        overview: caseRow,
        documents: enrichedDocs,
        risk: riskScore ? { ...riskScore, factors: riskFactors } : null,
        findings: findingsRes.data ?? [],
        validations: valRes.data ?? [],
        audits: auditsRes.data ?? [],
      },
      disclaimer:
        "AI-generated screening assistance. A composite risk score is an operational triage index, not a calibrated probability of fraud or authenticity. File ingestion SHA-256 hashes prove byte integrity only. Final determination remains with authorized personnel.",
    };

    const primaryDoc = docs[0];
    const { data: reportRow, error: repError } = await supabaseAdmin
      .from("reports")
      .insert([
        {
          case_id: caseId,
          generated_by: caller.id,
          format,
          payload,
          storage_bucket: primaryDoc?.storage_bucket ?? null,
          storage_key: primaryDoc?.storage_key ?? null,
          storage_url: primaryDoc?.storage_url ?? caseRow.storage_url ?? null,
        },
      ])
      .select("id, created_at")
      .single();

    if (repError || !reportRow?.id) {
      return respond({ error: repError?.message ?? "Report generation failed" }, 500);
    }

    await supabaseAdmin.from("audit_logs").insert([
      {
        actor_id: caller.id,
        action: "REPORT_GENERATED",
        case_id: caseId,
        event_type: "report.generated",
        result: "SUCCESS",
        metadata: {
          report_id: reportRow.id,
          case_code: caseRow.case_code,
          format,
        },
      },
    ]);

    return respond(
      {
        reportId: reportRow.id,
        caseId,
        createdAt: reportRow.created_at,
        format,
      },
      201
    );
  } catch (err) {
    console.error("[generate-report] Unhandled error:", err);
    return respond({ error: err instanceof Error ? err.message : "Internal server error" }, 500);
  }
});
