import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { supabase } from "@/lib/supabase";
import {
  checkDatabaseIdentity,
  listCasesForDashboard,
  listCasesForManagement,
  fetchCaseDetails,
  listReports,
  sanitizeMediaUrl,
  saveScreeningCase,
  saveReport,
} from "@/lib/db";

function makeActiveJwt(): string {
  const encode = (obj: Record<string, unknown>) =>
    btoa(JSON.stringify(obj))
      .replace(/=+$/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
  const h = encode({ alg: "HS256", typ: "JWT" });
  const p = encode({ sub: "officer-uuid", exp: Math.floor(Date.now() / 1000) + 3600 });
  return `${h}.${p}.sig_active`;
}

function makeChainWithResult(result: { data: any; error: any }) {
  const chain: any = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    neq: vi.fn(() => chain),
    gt: vi.fn(() => chain),
    gte: vi.fn(() => chain),
    lt: vi.fn(() => chain),
    lte: vi.fn(() => chain),
    ilike: vi.fn(() => chain),
    like: vi.fn(() => chain),
    or: vi.fn(() => chain),
    in: vi.fn(() => chain),
    is: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    single: vi.fn(() => Promise.resolve(result)),
    maybeSingle: vi.fn(() => Promise.resolve(result)),
    then: (resolve: (v: any) => any) => Promise.resolve(result).then(resolve),
  };
  return chain;
}

describe("DB Hardening & Real-Data Integrity (src/lib/db.ts)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("checkDatabaseIdentity()", () => {
    it("joins mrz_results with documents!inner(case_id) and returns prior encounter details", async () => {
      const mrzSelectSpy = vi.fn();
      const fromSpy = vi.spyOn(supabase, "from").mockImplementation((table: string) => {
        if (table === "mrz_results") {
          const chain = makeChainWithResult({
            data: [
              {
                document_id: "doc-111",
                document_number: "P9988776",
                created_at: "2026-11-01T10:00:00Z",
                documents: { case_id: "case-uuid-111" },
              },
            ],
            error: null,
          });
          chain.select = mrzSelectSpy.mockImplementation(() => chain);
          return chain;
        }
        if (table === "cases") {
          return makeChainWithResult({
            data: {
              case_code: "TG-PREV-001",
              created_at: "2026-11-01T10:00:00Z",
              risk_score: 12,
              status: "CLEARED",
              officer_decision: "CLEARED",
            },
            error: null,
          });
        }
        return makeChainWithResult({ data: null, error: null });
      });

      const res = await checkDatabaseIdentity({
        documentNumber: "P9988776",
        fullName: "ARJUN MEHTA",
      });

      expect(fromSpy).toHaveBeenCalledWith("mrz_results");
      expect(mrzSelectSpy).toHaveBeenCalledWith(
        "document_id,document_number,created_at,documents!inner(case_id)"
      );
      expect(res.checked).toBe(true);
      expect(res.matchFound).toBe(true);
      expect(res.status).toBe("MATCH_FOUND");
      expect(res.previousCasesCount).toBe(1);
      expect(res.lastEncounter?.caseCode).toBe("TG-PREV-001");
      expect(res.recommendedAction).toBe("AUTO_CLEAR");
    });

    it("falls back to documents lookup when joined documents.case_id is absent", async () => {
      const fromSpy = vi.spyOn(supabase, "from").mockImplementation((table: string) => {
        if (table === "mrz_results") {
          return makeChainWithResult({
            data: [
              {
                document_id: "doc-fallback-222",
                document_number: "M2210987",
                created_at: "2026-11-02T10:00:00Z",
                documents: null,
              },
              {
                document_id: "doc-fallback-221",
                document_number: "M2210987",
                created_at: "2026-10-02T10:00:00Z",
                documents: null,
              },
            ],
            error: null,
          });
        }
        if (table === "documents") {
          return makeChainWithResult({
            data: { case_id: "case-fallback-222" },
            error: null,
          });
        }
        if (table === "cases") {
          return makeChainWithResult({
            data: {
              case_code: "TG-WATCH-222",
              created_at: "2026-11-02T10:00:00Z",
              risk_score: 94,
              status: "FLAGGED",
              officer_decision: "FLAGGED",
            },
            error: null,
          });
        }
        return makeChainWithResult({ data: null, error: null });
      });

      const res = await checkDatabaseIdentity({ documentNumber: "M2210987" });

      expect(fromSpy).toHaveBeenCalledWith("documents");
      expect(fromSpy).toHaveBeenCalledWith("cases");
      expect(res.status).toBe("MULTIPLE_MATCHES");
      expect(res.watchlistHit).toBe(true);
      expect(res.recommendedAction).toBe("ESCALATE_ALERT");
      expect(res.lastEncounter?.caseCode).toBe("TG-WATCH-222");
    });
  });

  describe("Zero fabricated records & authoritative persistence", () => {
    it("listCasesForDashboard returns honest zero totalCases when database is empty (never 143)", async () => {
      const token = makeActiveJwt();
      vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: { access_token: token } as any },
        error: null,
      });
      vi.spyOn(supabase, "from").mockImplementation(() =>
        makeChainWithResult({ data: [], error: null })
      );

      const summary = await listCasesForDashboard();
      expect(summary.totalCases).toBe(0);
      expect(summary.recentCases).toEqual([]);
    });

    it("listReports returns [] when database has no reports (never fabricates rep-* or snapshots)", async () => {
      const token = makeActiveJwt();
      vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: { access_token: token } as any },
        error: null,
      });
      vi.spyOn(supabase, "from").mockImplementation(() =>
        makeChainWithResult({ data: [], error: null })
      );

      const reports = await listReports();
      expect(reports).toEqual([]);
    });

    it("fetchCaseDetails returns null when case does not exist and never fabricates fake OCR/face results", async () => {
      const token = makeActiveJwt();
      vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: { access_token: token } as any },
        error: null,
      });
      vi.spyOn(supabase, "from").mockImplementation((table: string) => {
        if (table === "cases") {
          return makeChainWithResult({
            data: {
              id: "case-no-docs-1",
              case_code: "TG-NODOC-1",
              created_by: "officer-uuid",
              created_at: "2026-12-14T10:00:00Z",
              updated_at: "2026-12-14T10:00:00Z",
              document_type: "aadhaar",
              status: "UNDER_REVIEW",
              risk_score: 40,
              risk_level: "MEDIUM",
            },
            error: null,
          });
        }
        return makeChainWithResult({ data: [], error: null });
      });

      const bundle = await fetchCaseDetails("TG-NODOC-1");
      expect(bundle).not.toBeNull();
      expect(bundle!.documents).toEqual([]);
      expect(bundle!.reports).toEqual([]);

      vi.spyOn(supabase, "from").mockImplementation(() =>
        makeChainWithResult({ data: null, error: null })
      );
      expect(await fetchCaseDetails("TG-MISSING")).toBeNull();
    });

    it("listCasesForManagement propagates DB error online rather than returning hidden offline fixtures", async () => {
      const token = makeActiveJwt();
      vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: { access_token: token } as any },
        error: null,
      });
      vi.spyOn(supabase, "from").mockImplementation(() =>
        makeChainWithResult({
          data: null,
          error: { message: "permission denied for table cases", code: "42501" },
        })
      );

      await expect(listCasesForManagement({})).rejects.toMatchObject({
        message: "permission denied for table cases",
      });
    });

    it("saveScreeningCase invokes create-screening-case Edge Function and throws if persistence fails", async () => {
      const token = makeActiveJwt();
      vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: { access_token: token } as any },
        error: null,
      });

      const invokeSpy = vi.spyOn(supabase.functions, "invoke").mockResolvedValueOnce({
        data: { caseId: "real-pg-case-uuid", caseCode: "TG-REAL-1", documentId: "doc-1", reportId: "rep-1" },
        error: null,
      });

      const fakePipeline: any = {
        totalMs: 1100,
        docDetect: { documentType: "aadhaar", confidence: 0.91 },
        imageQuality: { score: 82 },
        ocr: { provider: "tesseract.js", rawText: "AADHAAR", overallConfidence: 0.85, fields: [] },
        mrz: { present: false, applicability: "NOT_APPLICABLE" },
        validation: { issues: [] },
        tampering: { probability: 0.05, confidence: 0.8, severity: "NONE", regions: [] },
        face: { detected: true, quality: 0.85, similarity: 0.9 },
        risk: { score: 25, level: "LOW", recommendedAction: "MANUAL_REVIEW", engineVersion: "explainable-v1", factors: [] },
        findings: [],
      };

      const savedId = await saveScreeningCase({
        userId: "officer-uuid",
        caseCode: "TG-REAL-1",
        result: fakePipeline,
        isDemo: false,
      });

      expect(savedId).toBe("real-pg-case-uuid");
      expect(invokeSpy).toHaveBeenCalledWith(
        "create-screening-case",
        expect.objectContaining({
          headers: { Authorization: `Bearer ${token}` },
        })
      );

      vi.spyOn(supabase.functions, "invoke").mockResolvedValueOnce({
        data: null,
        error: { message: "Edge Function persistence failure" } as any,
      });

      await expect(
        saveScreeningCase({
          userId: "officer-uuid",
          caseCode: "TG-FAIL-1",
          result: fakePipeline,
          isDemo: false,
        })
      ).rejects.toThrow(/Edge Function persistence failure/i);
    });

    it("saveReport invokes generate-report Edge Function and surfaces errors honestly", async () => {
      const token = makeActiveJwt();
      vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: { access_token: token } as any },
        error: null,
      });
      const invokeSpy = vi.spyOn(supabase.functions, "invoke").mockResolvedValueOnce({
        data: { reportId: "rep-real-uuid" },
        error: null,
      });

      const repId = await saveReport({
        caseId: "real-pg-case-uuid",
        generatedBy: "officer-uuid",
        payload: { test: true },
        format: "json",
      });
      expect(repId).toBe("rep-real-uuid");
      expect(invokeSpy).toHaveBeenCalledWith("generate-report", {
        body: { caseId: "real-pg-case-uuid", format: "json" },
        headers: { Authorization: `Bearer ${token}` },
      });

      vi.spyOn(supabase.functions, "invoke").mockResolvedValueOnce({
        data: null,
        error: { message: "Forbidden: case belongs to another operator" } as any,
      });
      await expect(
        saveReport({
          caseId: "foreign-case-uuid",
          generatedBy: "officer-uuid",
          payload: {},
        })
      ).rejects.toThrow(/Forbidden/i);
    });

    it("resolves live Supabase Storage createSignedUrls thumbnails and filters dead legacy URLs (insforge.app, insforge.site, blob:)", async () => {
      expect(sanitizeMediaUrl("blob:https://trustgate-ai-ten.vercel.app/123")).toBeNull();
      expect(sanitizeMediaUrl("https://i8yy29ec.us-east.insforge.app/api/storage/buckets/screening-documents/a.jpg")).toBeNull();
      expect(sanitizeMediaUrl("https://i8yy29ec.insforge.site/capture.jpg")).toBeNull();
      expect(sanitizeMediaUrl("supabase://storage/screening-documents/cases/TG-1/doc.jpg")).toBeNull();
      expect(sanitizeMediaUrl("https://alpqjoebpzvllhjfbfqo.supabase.co/storage/v1/object/sign/screening-documents/a.jpg?token=ok")).toContain("supabase.co");
      expect(sanitizeMediaUrl("/specimens/capture.jpg")).toBe("/specimens/capture.jpg");

      const token = makeActiveJwt();
      vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: { access_token: token } as any },
        error: null,
      });

      const caseRow = {
        id: "case-signed-1",
        case_code: "TG-SIGNED-01",
        created_by: "90cb3e0d-6bb6-435b-b9b2-8cf4afdbcbf8",
        created_at: "2026-10-15T10:00:00Z",
        updated_at: "2026-10-15T10:00:00Z",
        document_type: "aadhaar",
        country_code: "IND",
        status: "UNDER_REVIEW",
        risk_score: 22,
        risk_level: "LOW",
        review_status: "PENDING",
        priority: "NORMAL",
        is_demo: false,
        storage_url: "https://i8yy29ec.us-east.insforge.app/api/storage/stale.jpg",
      };

      const docRow = {
        id: "doc-signed-1",
        case_id: "case-signed-1",
        document_type: "aadhaar",
        storage_url: "blob:https://old-host/dead-blob-uuid",
        storage_key: "cases/TG-SIGNED-01/documents/capture.jpg",
        storage_bucket: "screening-documents",
      };

      const reportRow = {
        id: "rep-signed-1",
        case_id: "case-signed-1",
        generated_by: "90cb3e0d-6bb6-435b-b9b2-8cf4afdbcbf8",
        format: "json",
        payload: { risk: { score: 22, level: "LOW" } },
        storage_url: "https://i8yy29ec.insforge.site/dead-report.jpg",
        storage_key: null,
        created_at: "2026-10-15T10:01:00Z",
      };

      const createSignedUrlsMock = vi.fn(async (paths: string[]) => ({
        data: paths.map((p) => ({
          path: p,
          signedUrl: `https://alpqjoebpzvllhjfbfqo.supabase.co/storage/v1/object/sign/screening-documents/${p}?token=live_signed_tok`,
          error: null,
        })),
        error: null,
      }));
      vi.spyOn(supabase.storage, "from").mockImplementation(() => ({
        createSignedUrls: createSignedUrlsMock,
      }) as any);

      vi.spyOn(supabase, "from").mockImplementation((table: string) => {
        if (table === "cases") return makeChainWithResult({ data: [caseRow], error: null });
        if (table === "documents") return makeChainWithResult({ data: [docRow], error: null });
        if (table === "reports") return makeChainWithResult({ data: [reportRow], error: null });
        if (table === "profiles") return makeChainWithResult({ data: [], error: null });
        return makeChainWithResult({ data: [], error: null });
      });

      const managed = await listCasesForManagement({});
      expect(managed).toHaveLength(1);
      expect(managed[0].storage_url).toBe(
        "https://alpqjoebpzvllhjfbfqo.supabase.co/storage/v1/object/sign/screening-documents/cases/TG-SIGNED-01/documents/capture.jpg?token=live_signed_tok"
      );
      expect(managed[0].image_url).toBe(managed[0].storage_url);

      const dash = await listCasesForDashboard();
      expect(dash.recentCases[0].image_url).toContain("token=live_signed_tok");
      expect(dash.recentCases[0].image_url).not.toContain("insforge");
      expect(dash.recentCases[0].image_url).not.toContain("blob:");

      const reps = await listReports();
      expect(reps).toHaveLength(1);
      expect(reps[0].storage_url).toContain("token=live_signed_tok");
      expect(reps[0].cases?.image_url).toContain("token=live_signed_tok");

      // When createSignedUrls fails and DB holds dead legacy URLs, dead URLs must be stripped to null
      createSignedUrlsMock.mockResolvedValueOnce({ data: null as any, error: { message: "unavailable" } as any });
      const fallbackManaged = await listCasesForManagement({});
      expect(fallbackManaged[0].storage_url).toBeNull();
      expect(fallbackManaged[0].image_url).toBeNull();
    });
  });
});
