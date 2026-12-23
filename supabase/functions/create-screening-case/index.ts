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

const CASE_CODE_REGEX = /^[A-Za-z0-9_-]{3,64}$/;
const RISK_LEVELS = new Set(["LOW", "MEDIUM", "HIGH"]);
const WRITE_ROLES = new Set(["officer", "supervisor", "admin"]);
const ALLOWED_UPLOAD_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

function jsonResponse(body: unknown, status = 200, corsHeaders: Record<string, string> = { ...STATIC_CORS_HEADERS }): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

function clampScore(value: unknown, fallback = 50): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function normalizePct(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  // Convert legacy 0..1 fractions without inflating valid integer percentages (e.g. 1 => 1%, not 100%)
  const pct = num > 0 && num < 1 ? num * 100 : num;
  return Math.max(0, Math.min(100, Math.round(pct)));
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
    const canWrite = effectiveRoles.some((r) => WRITE_ROLES.has(r));
    const isSupervisorOrAdmin =
      effectiveRoles.includes("admin") || effectiveRoles.includes("supervisor");

    if (!canWrite) {
      return respond({ error: "Forbidden: insufficient role to create cases" }, 403);
    }

    // Enforce approved clearance profile before permitting screening persistence or case lookup
    const { data: existingProfile, error: profileError } = await supabaseAdmin
      .from("profiles")
      .select("id, status")
      .eq("id", caller.id)
      .maybeSingle();

    if (profileError) {
      return respond({ error: "Failed to verify operator clearance profile" }, 500);
    }
    if (!existingProfile || existingProfile.status !== "approved") {
      return respond({ error: "Forbidden: active clearance approval required" }, 403);
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return respond({ error: "Invalid JSON payload" }, 400);
    }

    const caseCode = typeof body.caseCode === "string" ? body.caseCode.trim() : "";
    if (!CASE_CODE_REGEX.test(caseCode)) {
      return respond({ error: "Invalid caseCode format" }, 400);
    }

    const result = body.result;
    if (!result || typeof result !== "object") {
      return respond({ error: "Missing pipeline result payload" }, 400);
    }

    const storageKey =
      typeof body.storageKey === "string" && body.storageKey.trim().length > 0
        ? body.storageKey.trim()
        : null;
    if (storageKey) {
      if (storageKey.includes("..") || storageKey.startsWith("/")) {
        return respond({ error: "Invalid storageKey path" }, 400);
      }
      if (!isSupervisorOrAdmin && !storageKey.startsWith(`${caller.id}/`)) {
        return respond({ error: "Forbidden: storageKey must belong to authenticated user" }, 403);
      }
    }

    const processingRunId =
      typeof result.provenance?.processingRunId === "string" && result.provenance.processingRunId.trim()
        ? result.provenance.processingRunId.trim()
        : null;

    // Idempotency guard: avoid duplicate cases for same case_code / processingRunId
    const { data: existingCase } = await supabaseAdmin
      .from("cases")
      .select("id, created_by")
      .eq("case_code", caseCode)
      .maybeSingle();

    if (existingCase?.id) {
      if (existingCase.created_by !== caller.id && !isSupervisorOrAdmin) {
        return respond({ error: "Case code already exists" }, 409);
      }
      const { data: existingDoc } = await supabaseAdmin
        .from("documents")
        .select("id, processing_run_id")
        .eq("case_id", existingCase.id)
        .limit(1)
        .maybeSingle();

      const { data: existingRep } = await supabaseAdmin
        .from("reports")
        .select("id")
        .eq("case_id", existingCase.id)
        .limit(1)
        .maybeSingle();

      if (!processingRunId || existingDoc?.processing_run_id === processingRunId) {
        return respond(
          {
            caseId: existingCase.id,
            caseCode,
            documentId: existingDoc?.id ?? null,
            reportId: existingRep?.id ?? null,
            reportStatus: existingRep?.id ? "READY" : "PENDING",
            duplicate: true,
          },
          200
        );
      }
      return respond({ error: "Case code conflict with different processing run" }, 409);
    }

    const rawRiskLevel = typeof result.risk?.level === "string" ? result.risk.level.toUpperCase() : "MEDIUM";
    const riskLevel = RISK_LEVELS.has(rawRiskLevel) ? rawRiskLevel : "MEDIUM";
    const riskScore = clampScore(result.risk?.score, 50);
    const priority =
      riskLevel === "HIGH" ? (riskScore >= 85 ? "CRITICAL" : "HIGH") : riskLevel === "MEDIUM" ? "NORMAL" : "LOW";

    const rawOcrUpper = typeof result.ocr?.rawText === "string" ? result.ocr.rawText.toUpperCase() : "";
    const rawDocType = typeof result.docDetect?.documentType === "string" ? result.docDetect.documentType : "unknown";
    const isPassport =
      rawDocType === "passport" ||
      result.mrz?.format === "TD3" ||
      (Array.isArray(result.mrz?.rawLines) && result.mrz.rawLines.some((l: string) => l.startsWith("P<"))) ||
      rawOcrUpper.includes("PASSPORT") ||
      rawOcrUpper.includes("PASSEPORT") ||
      rawOcrUpper.includes("PASAPORTE");

    const effectiveDocType = isPassport ? "passport" : rawDocType;

    const ocrFields = Array.isArray(result.ocr?.fields) ? result.ocr.fields : [];
    const ocrNatField = ocrFields.find(
      (f: { fieldName?: string; fieldValue?: string }) =>
        f.fieldName === "NATIONALITY" || f.fieldName === "COUNTRY"
    )?.fieldValue;
    const cleanOcrNat =
      typeof ocrNatField === "string" && !/^(NIG|SO|NA|UNKNOWN)$/i.test(ocrNatField) ? ocrNatField : null;
    const reqCountry = typeof body.countryCode === "string" ? body.countryCode.trim() : "";

    const effectiveCountryCode =
      result.mrz?.nationality && result.mrz.nationality !== "NIG"
        ? String(result.mrz.nationality)
        : reqCountry && reqCountry !== "NIG"
        ? reqCountry
        : cleanOcrNat ||
          (rawOcrUpper.includes("UNITED STATES") || rawOcrUpper.includes("USA") ? "USA" : null) ||
          (rawOcrUpper.includes("INDIA") || rawOcrUpper.includes("BHARAT") ? "IND" : null) ||
          null;

    const storageBucket = typeof body.storageBucket === "string" ? body.storageBucket.trim() : null;
    const storageUrl = typeof body.storageUrl === "string" ? body.storageUrl.trim() : null;
    const mimeType = typeof body.mime === "string" ? body.mime.trim().toLowerCase() : null;
    const fileSizeBytes = typeof body.fileSizeBytes === "number" ? Math.round(body.fileSizeBytes) : null;
    if (mimeType && !ALLOWED_UPLOAD_MIMES.has(mimeType)) {
      return respond({ error: `Unsupported upload MIME type: ${mimeType}` }, 400);
    }
    if (fileSizeBytes !== null && (fileSizeBytes <= 0 || fileSizeBytes > MAX_UPLOAD_BYTES)) {
      return respond({ error: "File size must be between 1 byte and 20 MB" }, 400);
    }
    const imageWidth = typeof body.imageWidth === "number" ? Math.round(body.imageWidth) : null;
    const imageHeight = typeof body.imageHeight === "number" ? Math.round(body.imageHeight) : null;
    const isDemo = Boolean(body.isDemo) && effectiveRoles.includes("admin");
    const totalMs = Number.isFinite(Number(result.totalMs)) ? Math.round(Number(result.totalMs)) : 0;

    const { data: caseRow, error: caseError } = await supabaseAdmin
      .from("cases")
      .insert([
        {
          case_code: caseCode,
          created_by: caller.id,
          assigned_to: caller.id,
          document_type: effectiveDocType,
          country_code: effectiveCountryCode,
          status: "UNDER_REVIEW",
          risk_score: riskScore,
          risk_level: riskLevel,
          processing_time_ms: totalMs,
          review_status: "OPEN",
          priority,
          is_demo: isDemo,
          ai_risk_score: riskScore,
          storage_url: storageUrl,
        },
      ])
      .select("id")
      .single();

    if (caseError || !caseRow?.id) {
      return respond({ error: caseError?.message ?? "Failed to create case" }, 500);
    }

    const caseId = caseRow.id;
    const docHash =
      typeof result.originalHash === "string"
        ? result.originalHash
        : typeof result.provenance?.documentHash === "string"
        ? result.provenance.documentHash
        : null;

    const { data: docRow, error: docError } = await supabaseAdmin
      .from("documents")
      .insert([
        {
          case_id: caseId,
          document_type: effectiveDocType,
          country_code: effectiveCountryCode,
          image_quality_score: clampScore(result.imageQuality?.score, 0),
          image_width: imageWidth,
          image_height: imageHeight,
          processing_status: "COMPLETED",
          storage_bucket: storageBucket,
          storage_key: storageKey,
          storage_url: storageUrl,
          mime_type: mimeType,
          file_size_bytes: fileSizeBytes,
          document_hash: docHash,
          processing_run_id: processingRunId,
        },
      ])
      .select("id")
      .single();

    if (docError || !docRow?.id) {
      await supabaseAdmin.from("cases").delete().eq("id", caseId);
      return respond({ error: docError?.message ?? "Failed to persist document metadata" }, 500);
    }

    const documentId = docRow.id;
    const childWarnings: string[] = [];

    const imageInserts: Record<string, unknown>[] = [
      {
        document_id: documentId,
        kind: "original",
        storage_bucket: storageBucket,
        storage_key: storageKey,
        storage_url: storageUrl,
        image_hash: docHash,
        metadata: {
          source: result.provenance?.source ?? "FILE_UPLOAD",
          mime: mimeType ?? "image/jpeg",
          dimensions: imageWidth && imageHeight ? { width: imageWidth, height: imageHeight } : undefined,
        },
      },
    ];

    const enhancedHash = result.enhancedHash || result.enhancement?.enhancedHash || null;
    if (enhancedHash) {
      imageInserts.push({
        document_id: documentId,
        kind: "enhanced",
        storage_bucket: storageBucket,
        storage_key: null,
        storage_url: null,
        image_hash: enhancedHash,
        metadata: {
          parent_hash: docHash,
          transformations: result.enhancement?.transformationsApplied ?? [],
          details: result.enhancement?.transformationDetails ?? {},
        },
      });
    }

    const rectifiedHash = result.rectifiedHash || result.enhancement?.rectifiedHash || null;
    if (rectifiedHash) {
      imageInserts.push({
        document_id: documentId,
        kind: "rectified",
        storage_bucket: storageBucket,
        storage_key: null,
        storage_url: null,
        image_hash: rectifiedHash,
        metadata: {
          parent_hash: enhancedHash || docHash,
          document_detected: result.enhancement?.documentDetection?.detected ?? false,
          perspective: result.enhancement?.documentDetection?.perspective ?? null,
        },
      });
    }

    const { error: imgError } = await supabaseAdmin.from("document_images").insert(imageInserts);
    if (imgError) childWarnings.push(`document_images: ${imgError.message}`);

    const { data: ocrRow, error: ocrError } = await supabaseAdmin
      .from("ocr_results")
      .insert([
        {
          document_id: documentId,
          provider: String(result.ocr?.provider ?? "tesseract.js"),
          raw_text: result.ocr?.rawText ?? null,
          overall_confidence: Number(result.ocr?.overallConfidence ?? 0),
        },
      ])
      .select("id")
      .single();

    if (ocrError) {
      childWarnings.push(`ocr_results: ${ocrError.message}`);
    } else if (ocrRow?.id && ocrFields.length > 0) {
      const { error: fieldError } = await supabaseAdmin.from("ocr_fields").insert(
        ocrFields.map((f: Record<string, unknown>) => ({
          ocr_result_id: ocrRow.id,
          field_name: String(f.fieldName ?? "UNKNOWN"),
          field_value: f.fieldValue != null ? String(f.fieldValue) : null,
          confidence: Number(f.confidence ?? 0),
          bounding_box: f.boundingBox ?? null,
          source: String(f.source ?? "ocr"),
          validation_status: String(f.validationStatus ?? "UNVALIDATED"),
        }))
      );
      if (fieldError) childWarnings.push(`ocr_fields: ${fieldError.message}`);
    }

    const { error: mrzError } = await supabaseAdmin.from("mrz_results").insert([
      {
        document_id: documentId,
        present: Boolean(result.mrz?.present),
        format: result.mrz?.format ?? null,
        document_number: result.mrz?.documentNumber ?? null,
        date_of_birth: result.mrz?.dateOfBirth ?? null,
        expiry_date: result.mrz?.expiryDate ?? null,
        nationality: result.mrz?.nationality ?? null,
        sex: result.mrz?.sex ?? null,
        check_digits_valid: result.mrz?.checkDigitsValid ?? null,
        composite_valid: result.mrz?.compositeValid ?? null,
        raw_lines: Array.isArray(result.mrz?.rawLines) ? JSON.stringify(result.mrz.rawLines) : null,
      },
    ]);
    if (mrzError) childWarnings.push(`mrz_results: ${mrzError.message}`);

    const valIssues = Array.isArray(result.validation?.issues) ? result.validation.issues : [];
    if (valIssues.length > 0) {
      const { error: valError } = await supabaseAdmin.from("validation_results").insert(
        valIssues.map((i: Record<string, unknown>) => ({
          case_id: caseId,
          rule_code: String(i.ruleCode ?? "RULE"),
          severity: ["PASS", "WARNING", "HIGH", "CRITICAL"].includes(String(i.severity))
            ? String(i.severity)
            : "WARNING",
          message: String(i.message ?? ""),
          details: i.details ?? null,
        }))
      );
      if (valError) childWarnings.push(`validation_results: ${valError.message}`);
    }

    const { data: tampRow, error: tampError } = await supabaseAdmin
      .from("tampering_results")
      .insert([
        {
          document_id: documentId,
          probability: normalizePct(result.tampering?.probability, 0),
          confidence: Number(result.tampering?.confidence ?? 0),
          severity: result.tampering?.severity ?? null,
        },
      ])
      .select("id")
      .single();

    if (tampError) {
      childWarnings.push(`tampering_results: ${tampError.message}`);
    } else if (tampRow?.id && Array.isArray(result.tampering?.regions) && result.tampering.regions.length > 0) {
      const { error: regError } = await supabaseAdmin.from("tampering_regions").insert(
        result.tampering.regions.map((r: Record<string, unknown>) => ({
          tampering_result_id: tampRow.id,
          manipulation_type: r.manipulationType ?? null,
          region_label: r.regionLabel ?? null,
          bounding_box: r.boundingBox ?? null,
          evidence: r.evidence ?? null,
          probability: normalizePct(r.probability, 0),
        }))
      );
      if (regError) childWarnings.push(`tampering_regions: ${regError.message}`);
    }

    const { error: faceError } = await supabaseAdmin.from("face_results").insert([
      {
        document_id: documentId,
        detected: Boolean(result.face?.detected),
        quality: typeof result.face?.quality === "number" ? normalizePct(result.face.quality, 0) : null,
        similarity:
          typeof result.face?.similarity === "number" ? normalizePct(result.face.similarity, 0) : null,
        pose_yaw: result.face?.poseYaw ?? null,
        pose_pitch: result.face?.posePitch ?? null,
        blur_score: result.face?.blurScore ?? null,
        result_label: result.face?.resultLabel ?? null,
        bounding_box: result.face?.boundingBox ?? null,
      },
    ]);
    if (faceError) childWarnings.push(`face_results: ${faceError.message}`);

    const { data: riskRow, error: riskError } = await supabaseAdmin
      .from("risk_scores")
      .insert([
        {
          case_id: caseId,
          score: riskScore,
          level: riskLevel,
          recommended_action: String(result.risk?.recommendedAction ?? "MANUAL_REVIEW"),
          engine_version: String(result.risk?.engineVersion ?? "explainable-v1"),
        },
      ])
      .select("id")
      .single();

    if (riskError) {
      childWarnings.push(`risk_scores: ${riskError.message}`);
    } else if (riskRow?.id && Array.isArray(result.risk?.factors) && result.risk.factors.length > 0) {
      const { error: factorError } = await supabaseAdmin.from("risk_factors").insert(
        result.risk.factors.map((f: Record<string, unknown>) => ({
          risk_score_id: riskRow.id,
          code: String(f.code ?? "FACTOR"),
          weight: clampScore(f.weight, 0),
          contribution: clampScore(f.contribution, 0),
          explanation: String(f.explanation ?? ""),
        }))
      );
      if (factorError) childWarnings.push(`risk_factors: ${factorError.message}`);
    }

    if (Array.isArray(result.findings) && result.findings.length > 0) {
      const { error: fndError } = await supabaseAdmin.from("findings").insert(
        result.findings.map((f: Record<string, unknown>) => ({
          case_id: caseId,
          title: String(f.title ?? "Finding"),
          severity: String(f.severity ?? "INFO"),
          location: f.location ?? null,
          confidence:
            typeof f.confidence === "number" && Number.isFinite(f.confidence) ? f.confidence : null,
          evidence: f.evidence ?? null,
          model_name: f.modelName ?? null,
          recommendation: f.recommendation ?? null,
        }))
      );
      if (fndError) childWarnings.push(`findings: ${fndError.message}`);
    }

    await supabaseAdmin.from("audit_logs").insert([
      {
        actor_id: caller.id,
        action: "CASE_CREATED",
        case_id: caseId,
        event_type: "screening.completed",
        result: "SUCCESS",
        metadata: {
          caseCode,
          processingRunId,
          documentType: effectiveDocType,
          riskScore,
          riskLevel,
          isDemo,
          pipelineMs: totalMs,
        },
      },
    ]);

    // Persist live operational alert into notifications & security_events
    try {
      const tamperingRegions = Array.isArray(result.tampering?.regions) ? result.tampering.regions : [];
      const isHighAlert = riskLevel === "HIGH" || tamperingRegions.length > 0;
      const notifKind = isHighAlert ? "high_risk" : "review";
      const notifTitle = isHighAlert
        ? `${riskLevel} Risk Document Screened (${caseCode})`
        : `Screening Completed (${caseCode})`;
      const notifBody = isHighAlert
        ? `Document ${effectiveDocType} scored ${riskScore}/100 (${riskLevel}) with ${tamperingRegions.length} anomaly region(s).`
        : `Document ${effectiveDocType} persisted (${riskScore}/100 ${riskLevel}) for review.`;

      const recipientSet = new Set<string>([caller.id]);
      if (isHighAlert) {
        const { data: supervisors } = await supabaseAdmin
          .from("user_roles")
          .select("user_id, roles!inner(name)")
          .in("roles.name", ["supervisor", "admin"]);
        if (Array.isArray(supervisors)) {
          for (const row of supervisors as Array<{ user_id?: string | null }>) {
            if (row?.user_id) recipientSet.add(row.user_id);
          }
        }
      }

      const notifRows = Array.from(recipientSet).map((uid) => ({
        user_id: uid,
        title: notifTitle,
        body: notifBody,
        kind: notifKind,
        case_id: caseId,
      }));
      await supabaseAdmin.from("notifications").insert(notifRows);

      if (isHighAlert) {
        await supabaseAdmin.from("security_events").insert([
          {
            actor_id: caller.id,
            event_type: "screening.high_risk_detected",
            severity: riskLevel === "HIGH" ? "HIGH" : "MEDIUM",
            message: notifBody,
            metadata: { caseId, caseCode, riskScore, riskLevel, documentType: effectiveDocType },
          },
        ]);
      }
    } catch (obsErr) {
      console.warn("[create-screening-case] Notification/security_events note:", obsErr);
    }

    const now = new Date().toISOString();
    const reportPayload = {
      version: "2.5.0",
      generated_at: now,
      generated_by: caller.id,
      case_id: caseId,
      case_code: caseCode,
      document: {
        document_id: documentId,
        document_type: effectiveDocType,
        country_code: effectiveCountryCode,
        storage_bucket: storageBucket,
        storage_key: storageKey,
        storage_url: storageUrl,
        mrz: result.mrz ?? null,
        ocr: result.ocr ?? null,
      },
      risk: result.risk,
      tampering: result.tampering ?? null,
      face: result.face ?? null,
      findings: result.findings ?? [],
      sections: {
        overview: {
          case_id: caseId,
          case_code: caseCode,
          document_type: effectiveDocType,
          country_code: effectiveCountryCode,
          risk_level: riskLevel,
          risk_score: riskScore,
          status: "UNDER_REVIEW",
          created_at: now,
        },
        documents: [
          {
            id: documentId,
            case_id: caseId,
            document_type: effectiveDocType,
            country_code: effectiveCountryCode,
            storage_bucket: storageBucket,
            storage_key: storageKey,
            storage_url: storageUrl,
            mrz: result.mrz ?? null,
            ocr: result.ocr ?? null,
          },
        ],
        risk: result.risk,
        findings: result.findings ?? [],
        validations: valIssues,
      },
      provenance: result.provenance ?? null,
      disclaimer:
        "AI-generated screening assistance. Final determination remains with authorized personnel.",
    };

    let reportId: string | null = null;
    let reportStatus: "READY" | "FAILED" = "READY";
    let reportError: string | null = null;

    const { data: reportRow, error: repErr } = await supabaseAdmin
      .from("reports")
      .insert([
        {
          case_id: caseId,
          generated_by: caller.id,
          format: "json",
          payload: reportPayload,
          storage_bucket: storageBucket,
          storage_key: storageKey,
          storage_url: storageUrl,
        },
      ])
      .select("id")
      .single();

    if (repErr || !reportRow?.id) {
      reportStatus = "FAILED";
      reportError = repErr?.message ?? "Report persistence failed";
    } else {
      reportId = reportRow.id;
    }

    return respond(
      {
        caseId,
        caseCode,
        documentId,
        reportId,
        reportStatus,
        reportError,
        duplicate: false,
        warnings: childWarnings,
      },
      201
    );
  } catch (err) {
    console.error("[create-screening-case] Unhandled error:", err);
    return respond({ error: err instanceof Error ? err.message : "Internal server error" }, 500);
  }
});
