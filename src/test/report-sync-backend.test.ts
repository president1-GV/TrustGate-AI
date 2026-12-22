import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { supabase } from "@/lib/supabase";
import { saveScreeningCase, fetchCaseDetails, updateCaseStatus, saveReport } from "@/lib/db";
import { saveScreeningCaseOffline, fetchCaseDetailsOffline, listReportsOffline } from "@/lib/offlineDb";
import { useAuthStore } from "@/store/auth";

function makeJwt(): string {
  const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = btoa(
    JSON.stringify({
      sub: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
      role: "authenticated",
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
  );
  return `${header}.${payload}.sig`;
}

describe("TRUSTGATE AI — Live Report & Case Synchronization Backend Suite", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
    useAuthStore.getState().setSession({
      id: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
      email: "officer@trustgate.ai",
      name: "Field Officer",
      role: "supervisor",
      badgeId: "SUP-4402",
      station: "ICP Raxaul",
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("SYNC-RPT-01: saveScreeningCase recovers missing automatic report when create-screening-case omits reportId and emits report sync events", async () => {
    const token = makeJwt();
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: { access_token: token } as any },
      error: null,
    });

    const invokeSpy = vi
      .spyOn(supabase.functions, "invoke")
      .mockResolvedValueOnce({
        data: {
          caseId: "case-uuid-recover-1",
          caseCode: "TG-RECOVER-01",
          documentId: "doc-uuid-1",
          reportId: null,
          reportStatus: "PENDING",
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { reportId: "rep-uuid-recovered-1" },
        error: null,
      });

    const reportSavedSpy = vi.fn();
    const reportsChangedSpy = vi.fn();
    window.addEventListener("trustgate:report_saved", reportSavedSpy);
    window.addEventListener("reports_changed", reportsChangedSpy);

    const savedCaseId = await saveScreeningCase({
      userId: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
      caseCode: "TG-RECOVER-01",
      result: {
        totalMs: 420,
        docDetect: { documentType: "aadhaar", confidence: 0.94 },
        imageQuality: { score: 84 },
        ocr: { provider: "tesseract.js", rawText: "AADHAAR", overallConfidence: 0.88, fields: [] },
        mrz: { present: false, applicability: "NOT_APPLICABLE" },
        validation: { issues: [] },
        tampering: { probability: 0.02, confidence: 0.9, severity: "NONE", regions: [] },
        face: { detected: true, quality: 0.85, similarity: 0.9 },
        risk: { score: 18, level: "LOW", recommendedAction: "CLEAR", engineVersion: "v2.1", factors: [] },
        findings: [],
      } as any,
      isDemo: false,
    });

    window.removeEventListener("trustgate:report_saved", reportSavedSpy);
    window.removeEventListener("reports_changed", reportsChangedSpy);

    expect(savedCaseId).toBe("case-uuid-recover-1");
    expect(invokeSpy).toHaveBeenNthCalledWith(
      1,
      "create-screening-case",
      expect.objectContaining({ headers: { Authorization: `Bearer ${token}` } })
    );
    expect(invokeSpy).toHaveBeenNthCalledWith(2, "generate-report", {
      body: { caseId: "case-uuid-recover-1", format: "json" },
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(reportSavedSpy).toHaveBeenCalledTimes(1);
    expect(reportsChangedSpy).toHaveBeenCalledTimes(1);
  });

  it("SYNC-RPT-02: fetchCaseDetails queries reports ordered newest-first (descending created_at)", async () => {
    const reportsOrderSpy = vi.fn();
    const caseUuid = "0d6a0eb6-6e91-471a-b8ab-9a8845ae9dec";

    const makeTableChain = (table: string): any => {
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        or: () => chain,
        in: () => chain,
        order: (col: string, opts: any) => {
          if (table === "reports") {
            reportsOrderSpy(col, opts);
          }
          return chain;
        },
        limit: () => chain,
        maybeSingle: () =>
          Promise.resolve({
            data:
              table === "cases"
                ? {
                    id: caseUuid,
                    case_code: "TG-ORDER-CHECK",
                    created_by: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
                    created_at: "2026-12-20T00:00:00Z",
                    updated_at: "2026-12-20T00:00:00Z",
                    document_type: "passport",
                    status: "UNDER_REVIEW",
                    risk_score: 20,
                    risk_level: "LOW",
                    is_demo: false,
                  }
                : null,
            error: null,
          }),
        then: (resolve: (v: any) => void) =>
          Promise.resolve({
            data:
              table === "reports"
                ? [
                    {
                      id: "rep-newest",
                      generated_by: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
                      format: "json",
                      payload: {},
                      created_at: "2026-12-22T12:00:00Z",
                    },
                  ]
                : [],
            error: null,
          }).then(resolve),
      };
      return chain;
    };

    const fromSpy = vi.spyOn(supabase, "from").mockImplementation((table: string) => makeTableChain(table));

    const bundle = await fetchCaseDetails(caseUuid);
    fromSpy.mockRestore();

    expect(reportsOrderSpy).toHaveBeenCalledWith("created_at", { ascending: false });
    expect(bundle?.reports?.[0]?.id).toBe("rep-newest");
  });

  it("SYNC-RPT-03: updateCaseStatus broadcasts report and case update events for synchronized UI state", async () => {
    const caseSavedSpy = vi.fn();
    const reportSavedSpy = vi.fn();
    const reportsChangedSpy = vi.fn();

    window.addEventListener("trustgate:case_saved", caseSavedSpy);
    window.addEventListener("trustgate:report_saved", reportSavedSpy);
    window.addEventListener("reports_changed", reportsChangedSpy);

    const fromSpy = vi.spyOn(supabase, "from").mockImplementation(
      () =>
        ({
          update: () => ({
            eq: () => Promise.resolve({ data: null, error: null }),
          }),
          insert: () => Promise.resolve({ data: null, error: null }),
        }) as any
    );

    await updateCaseStatus({
      caseId: "case-uuid-sync-status",
      patch: { status: "CLEARED", officer_decision: "CLEARED", review_status: "COMPLETED" },
      auditAction: "CASE_CLEARED",
      actorId: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
    });

    fromSpy.mockRestore();
    window.removeEventListener("trustgate:case_saved", caseSavedSpy);
    window.removeEventListener("trustgate:report_saved", reportSavedSpy);
    window.removeEventListener("reports_changed", reportsChangedSpy);

    expect(caseSavedSpy).toHaveBeenCalled();
    expect(reportSavedSpy).toHaveBeenCalled();
    expect(reportsChangedSpy).toHaveBeenCalled();
  });

  it("SYNC-RPT-04: saveScreeningCaseOffline automatically creates an IndexedDB report accessible to Case Study & Reports", async () => {
    const offlineCaseId = await saveScreeningCaseOffline({
      userId: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
      caseCode: "TG-OFFLINE-AUTO-RPT-1",
      isDemo: false,
      result: {
        totalMs: 650,
        docDetect: { documentType: "passport", confidence: 0.96 },
        imageQuality: { score: 89 },
        ocr: { provider: "tesseract.js", rawText: "P<IND", overallConfidence: 0.92, fields: [] },
        mrz: { present: true, format: "TD3", compositeValid: true, checkDigitsValid: true, rawLines: [] },
        validation: { issues: [] },
        tampering: { probability: 0.01, confidence: 0.95, severity: "NONE", regions: [] },
        face: { detected: true, quality: 0.9, similarity: 0.93 },
        risk: { score: 12, level: "LOW", recommendedAction: "CLEAR", engineVersion: "v2.1", factors: [] },
        findings: [],
      } as any,
    });

    const bundle = await fetchCaseDetailsOffline(offlineCaseId);
    const reports = await listReportsOffline();

    expect(bundle).not.toBeNull();
    expect(bundle?.reports.length).toBeGreaterThanOrEqual(1);
    expect((bundle?.reports[0]?.payload as any)?.case?.id).toBe(offlineCaseId);
    expect(reports.some((r) => r.case_id === offlineCaseId)).toBe(true);
  });

  it("SYNC-RPT-05: saveReport mirrors returned reportId offline with skipSyncQueue and emits unified sync events", async () => {
    const token = makeJwt();
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: { access_token: token } as any },
      error: null,
    });
    vi.spyOn(supabase.functions, "invoke").mockResolvedValueOnce({
      data: { reportId: "rep-online-uuid-5555" },
      error: null,
    });

    const caseSavedSpy = vi.fn();
    const reportSavedSpy = vi.fn();
    window.addEventListener("trustgate:case_saved", caseSavedSpy);
    window.addEventListener("trustgate:report_saved", reportSavedSpy);

    const repId = await saveReport({
      caseId: "case-online-uuid-5555",
      generatedBy: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
      payload: { ok: true },
      format: "json",
    });

    window.removeEventListener("trustgate:case_saved", caseSavedSpy);
    window.removeEventListener("trustgate:report_saved", reportSavedSpy);

    expect(repId).toBe("rep-online-uuid-5555");
    expect(caseSavedSpy).toHaveBeenCalled();
    expect(reportSavedSpy).toHaveBeenCalled();
  });
});
