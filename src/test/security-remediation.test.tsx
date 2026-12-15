import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import * as React from "react";
import { supabase } from "@/lib/supabase";
import { useAuthStore } from "@/store/auth";
import { AuthProvider } from "@/providers/AuthProvider";
import { ThemeProvider } from "@/providers/ThemeProvider";
import { OfficerSwitcherModal } from "@/components/layout/OfficerSwitcherModal";
import { NotificationBell } from "@/components/layout/NotificationBell";
import { SecurityPage } from "@/pages/SecurityPage";
import { SettingsPage } from "@/pages/SettingsPage";
import {
  checkMidvHealth,
  getMidvArchetypes,
  getAuthoritativeDatasets,
  getModelStatus,
  verifyWithMidvLlm,
  verifyWithFaceForensics,
  runMidvBenchmark,
  runFaceForensicsBenchmark,
  fetchRealTimeCasesForTesting,
} from "@/lib/midvService";
import { runOcr } from "@/ai/pipeline/03-ocr";
import { admitMemberRequest, denyMemberRequest } from "@/lib/authRequests";
import { PermissionedBlockchainAdapter } from "@/lib/blockchain/adapter";
import { EvidenceManifestService } from "@/lib/blockchain/manifest";

vi.mock("tesseract.js", () => ({
  createWorker: vi.fn().mockResolvedValue({
    recognize: vi.fn().mockResolvedValue({ data: { text: "", confidence: 0 } }),
    terminate: vi.fn().mockResolvedValue(undefined),
  }),
}));

function wrapWithProviders(ui: React.ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <ThemeProvider>
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <AuthProvider>{ui}</AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>
    </ThemeProvider>
  );
}

describe("TRUSTGATE AI — Full Stack Security & Live DB Connectivity Remediation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    useAuthStore.getState().clearSession();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("REM-01: OfficerSwitcherModal blocks client-side role escalation in online mode", async () => {
    const officerId = "d10e0c8e-4eb6-4b4c-8e16-7e0037e1fe33";
    useAuthStore.getState().setSession({
      id: officerId,
      email: "officer@trustgate.ai",
      name: "Officer Sarah Chen",
      role: "officer",
      badgeId: "TG-OFF-702",
      status: "approved",
    });

    const signOutSpy = vi.spyOn(supabase.auth, "signOut").mockResolvedValue({ error: null });
    const onClose = vi.fn();

    render(wrapWithProviders(<OfficerSwitcherModal open onClose={onClose} />));

    const adminCard = await screen.findByText("Admin");
    fireEvent.click(adminCard);

    await waitFor(() => {
      expect(signOutSpy).toHaveBeenCalled();
    });
    expect(useAuthStore.getState().user?.role).not.toBe("admin");
    expect(localStorage.getItem("tg_authenticated_session")).toBeNull();
  });

  it("REM-02: NotificationBell queries live notifications table without fake hardcoded defaults", async () => {
    const officerId = "d10e0c8e-4eb6-4b4c-8e16-7e0037e1fe33";
    useAuthStore.getState().setSession({
      id: officerId,
      email: "officer@trustgate.ai",
      name: "Officer Sarah Chen",
      role: "officer",
      status: "approved",
    });

    const notifRow = {
      id: "11111111-1111-4111-8111-111111111111",
      user_id: officerId,
      title: "HIGH Risk Document Screened (TG-LIVE-8801)",
      body: "Live DB notification from create-screening-case.",
      kind: "high_risk",
      case_id: "22222222-2222-4222-8222-222222222222",
      read_at: null,
      created_at: new Date().toISOString(),
    };

    const fromSpy = vi.spyOn(supabase, "from").mockImplementation((table: string) => {
      if (table === "notifications") {
        const chain: any = {
          select: vi.fn(() => chain),
          eq: vi.fn(() => chain),
          order: vi.fn(() => chain),
          limit: vi.fn(() => Promise.resolve({ data: [notifRow], error: null })),
        };
        return chain;
      }
      return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: null })),
      } as any;
    });

    render(wrapWithProviders(<NotificationBell />));

    await waitFor(() => {
      expect(fromSpy).toHaveBeenCalledWith("notifications");
    });

    const trigger = screen.getByRole("button", { name: /Security Alerts/i });
    fireEvent.click(trigger);

    expect(await screen.findByText(/TG-LIVE-8801/i)).toBeInTheDocument();
    expect(screen.queryByText(/Inspector Rajesh Kumar/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Simulate Alert/i)).not.toBeInTheDocument();
  });

  it("REM-03: Production non-localhost calls never emit localhost:8000/127.0.0.1:8000 fetches", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    const canvas = document.createElement("canvas");
    canvas.width = 400;
    canvas.height = 250;

    // Force non-localhost host in jsdom window.location
    const origLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...origLocation, hostname: "trustgate-ai-ten.vercel.app" },
    });

    try {
      await checkMidvHealth();
      await getMidvArchetypes();
      await getAuthoritativeDatasets();
      await getModelStatus();
      await verifyWithMidvLlm({ doc_type: "national_id", country: "IND" });
      await verifyWithFaceForensics({ face: { detected: false } });
      await runMidvBenchmark();
      await runFaceForensicsBenchmark();
      await runOcr(canvas);

      const localCalls = fetchSpy.mock.calls.filter(([url]) =>
        String(url).includes("localhost:8000") || String(url).includes("127.0.0.1:8000")
      );
      expect(localCalls.length).toBe(0);
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: origLocation });
    }
  });

  it("REM-04: fetchRealTimeCasesForTesting scopes child queries to docIds without cross-case leakage", async () => {
    const inCalls: Array<{ table: string; col: string; vals: unknown }> = [];
    vi.spyOn(supabase, "from").mockImplementation((table: string) => {
      const chain: any = {
        select: vi.fn(() => chain),
        order: vi.fn(() => chain),
        limit: vi.fn(() => {
          if (table === "cases") {
            return Promise.resolve({
              data: [
                { id: "case-1", case_code: "TG-001", created_at: "2026-12-15T00:00:00Z", document_type: "passport", country_code: "IND", status: "UNDER_REVIEW", risk_score: 20 },
                { id: "case-2", case_code: "TG-002", created_at: "2026-12-15T00:00:00Z", document_type: "national_id", country_code: "IND", status: "FLAGGED", risk_score: 75 },
              ],
              error: null,
            });
          }
          return Promise.resolve({ data: [], error: null });
        }),
        in: vi.fn((col: string, vals: unknown[]) => {
          inCalls.push({ table, col, vals });
          if (table === "documents") {
            return Promise.resolve({
              data: [
                { id: "doc-1", case_id: "case-1", document_type: "passport", country_code: "IND", image_width: 800, image_height: 550 },
                { id: "doc-2", case_id: "case-2", document_type: "national_id", country_code: "IND", image_width: 800, image_height: 500 },
              ],
              error: null,
            });
          }
          if (table === "ocr_results") {
            return Promise.resolve({
              data: [
                { id: "ocr-1", document_id: "doc-1" },
                { id: "ocr-2", document_id: "doc-2" },
              ],
              error: null,
            });
          }
          if (table === "ocr_fields") {
            return Promise.resolve({
              data: [
                { id: "f-1", ocr_result_id: "ocr-1", field_name: "FULL_NAME", field_value: "CASE ONE HOLDER" },
                { id: "f-2", ocr_result_id: "ocr-2", field_name: "FULL_NAME", field_value: "CASE TWO HOLDER" },
              ],
              error: null,
            });
          }
          return Promise.resolve({ data: [], error: null });
        }),
      };
      return chain;
    });

    const rows = await fetchRealTimeCasesForTesting();
    expect(rows.length).toBe(2);
    expect(inCalls.some((c) => c.table === "mrz_results" && c.col === "document_id")).toBe(true);
    expect(inCalls.some((c) => c.table === "tampering_results" && c.col === "document_id")).toBe(true);
    expect(inCalls.some((c) => c.table === "face_results" && c.col === "document_id")).toBe(true);
    expect(rows[0].fields.full_name).toBe("CASE ONE HOLDER");
    expect(rows[1].fields.full_name).toBe("CASE TWO HOLDER");
  });

  it("REM-05: admit/deny member requests reject server Forbidden without localStorage fallback", async () => {
    const reqUuid = "33333333-3333-4333-8333-333333333333";
    localStorage.setItem(
      `tg_access_req_${reqUuid}`,
      JSON.stringify({ id: reqUuid, process_id: "AUTH-TEST-001", status: "pending" })
    );

    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: { access_token: "hdr.eyJleHAiOjk5OTk5OTk5OTl9.sig" } as any },
      error: null,
    });
    vi.spyOn(supabase.functions, "invoke").mockResolvedValue({
      data: null,
      error: { message: "Forbidden: admin role required" } as any,
    });
    vi.spyOn(supabase, "from").mockImplementation(() => ({
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn(() => Promise.resolve({ data: null, error: { message: "new row violates row-level security" } })),
    }) as any);

    await expect(admitMemberRequest(reqUuid)).rejects.toThrow(/row-level security|forbidden/i);
    await expect(denyMemberRequest(reqUuid, "Denied")).rejects.toThrow(/row-level security|forbidden/i);
  });

  it("REM-06: Blockchain adapter throws when live DB insert fails under an authenticated session", async () => {
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: { access_token: "hdr.eyJleHAiOjk5OTk5OTk5OTl9.sig" } as any },
      error: null,
    });
    vi.spyOn(supabase, "from").mockImplementation(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: null })),
      insert: vi.fn(() => ({
        select: vi.fn(() => ({
          maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: { message: "RLS insert violation" } })),
        })),
      })),
    }) as any);

    const built = await EvidenceManifestService.buildManifest({
      caseId: "44444444-4444-4444-8444-444444444444",
      caseCode: "TG-ANCHOR-ERR",
      documentType: "passport",
      documentId: "55555555-5555-4555-8555-555555555555",
      documentHash: "a".repeat(64),
      processingRunId: "RUN-ERR-1",
      riskScore: 15,
      riskLevel: "LOW",
      finalDecision: "PASS",
    });

    await expect(
      PermissionedBlockchainAdapter.getInstance().anchorEvidence({
        manifest: built.manifest,
        manifestHash: built.manifestHash,
        documentHash: built.manifest.document.document_hash,
        modelsProvenanceHash: built.modelsProvenanceHash,
        verdictHash: built.verdictHash,
      })
    ).rejects.toMatchObject({ message: "RLS insert violation" });
  });

  it("REM-07: SecurityPage renders dynamic PostgreSQL posture counts and live security events", async () => {
    vi.spyOn(supabase, "rpc").mockResolvedValue({
      data: {
        total_public_tables: 27,
        rls_enabled_tables: 27,
        policy_count: 64,
        storage_buckets: [
          { name: "reports", public: false },
          { name: "screening-documents", public: false },
        ],
        realtime_tables: ["audit_logs", "cases", "document_images", "documents", "member_access_requests", "notifications", "reports"],
        cases_count: 135,
        audit_logs_count: 78,
        security_events_count: 1,
        anchors_count: 109,
        pending_requests_count: 0,
        approved_profiles_count: 4,
        notifications_count: 2,
      },
      error: null,
    } as any);

    vi.spyOn(supabase, "from").mockImplementation((table: string) => {
      const rows =
        table === "security_events"
          ? [
              {
                id: "sec-1",
                actor_id: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
                event_type: "auth.member.admitted",
                severity: "INFO",
                message: "Administrator admitted test operator",
                created_at: new Date().toISOString(),
              },
            ]
          : [];
      const chain: any = {
        select: vi.fn(() => chain),
        order: vi.fn(() => chain),
        limit: vi.fn(() => Promise.resolve({ data: rows, error: null })),
      };
      return chain;
    });

    render(wrapWithProviders(<SecurityPage />));

    expect(await screen.findByText(/27 \/ 27 Tables/i)).toBeInTheDocument();
    expect(screen.getByText(/64 active RLS policies/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Security Events/i }));
    expect(await screen.findByText(/Administrator admitted test operator/i)).toBeInTheDocument();
  });

  it("REM-08: SettingsPage locks platform config writes for non-supervisors", async () => {
    const officerId = "d10e0c8e-4eb6-4b4c-8e16-7e0037e1fe33";
    const tok = `h.${btoa(JSON.stringify({ sub: officerId, exp: Math.floor(Date.now() / 1000) + 3600 }))}.s`;
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: { access_token: tok } as any },
      error: null,
    });
    vi.spyOn(supabase.auth, "getUser").mockResolvedValue({
      data: { user: { id: officerId, email: "officer@trustgate.ai", user_metadata: {} } as any },
      error: null,
    });
    vi.spyOn(supabase, "rpc").mockResolvedValue({ data: "officer", error: null } as any);
    useAuthStore.getState().setSession({
      id: officerId,
      email: "officer@trustgate.ai",
      name: "Officer Sarah Chen",
      role: "officer",
      status: "approved",
    });

    render(wrapWithProviders(<SettingsPage />));

    fireEvent.click(screen.getByRole("button", { name: /AI Configuration/i }));
    const btn = await screen.findByRole("button", { name: /Supervisor \/ Admin Only/i });
    expect(btn).toBeDisabled();
  });
});
