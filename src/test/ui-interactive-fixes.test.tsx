import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { CasesPage } from "@/pages/CasesPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { SihScreeningDashboard } from "@/components/screening/SihScreeningDashboard";
import { SecurityPage } from "@/pages/SecurityPage";
import { ScreeningProvider } from "@/providers/ScreeningContext";
import { useAuthStore } from "@/store/auth";
import { supabase } from "@/lib/supabase";

const {
  mockListCasesForManagement,
  mockListOfficers,
  mockFetchLiveAuditLogs,
  mockFetchCaseDetails,
  mockSaveReport,
  mockUpdateCaseStatus,
  mockFetchAuthSecurityDashboard,
  mockRunLiveAuthVerification,
} = vi.hoisted(() => ({
  mockListCasesForManagement: vi.fn().mockResolvedValue([]),
  mockListOfficers: vi.fn().mockResolvedValue([]),
  mockFetchLiveAuditLogs: vi.fn().mockResolvedValue([]),
  mockFetchCaseDetails: vi.fn().mockResolvedValue(null),
  mockSaveReport: vi.fn().mockResolvedValue("report-uuid-1"),
  mockUpdateCaseStatus: vi.fn().mockResolvedValue(undefined),
  mockFetchAuthSecurityDashboard: vi.fn().mockResolvedValue({
    policy: {
      id: "pol-1",
      policy_key: "default",
      min_password_length: 12,
      require_uppercase: true,
      require_lowercase: true,
      require_number: true,
      require_special_char: true,
      hibp_client_kanonymity_enabled: true,
      hibp_edge_verification_enabled: true,
      hibp_supabase_dashboard_enabled: false,
      session_idle_timeout_minutes: 15,
      require_admin_approval: true,
      block_plaintext_demo_passwords: true,
      updated_at: "2026-12-20T00:00:00Z",
    },
    station_accounts: [
      {
        user_id: "90cb3e0d-9d99-46ee-a103-64e0e0881960",
        email: "supervisor@trustgate.ai",
        assigned_role: "supervisor",
        badge_id: "SUP-4402",
        station: "Northern Command HQ",
        approval_status: "approved",
        email_confirmed: true,
        can_clear_cases: true,
        last_live_login_at: "2026-12-20T08:00:00Z",
        last_hibp_check_at: null,
        last_hibp_clean: null,
        last_cross_browser_verified_at: null,
        verified_by: null,
        updated_at: "2026-12-20T08:00:00Z",
      },
    ],
    recent_verifications: [],
    metrics: {
      total_checks: 1,
      clean_checks: 1,
      blocked_leaks: 0,
      cross_browser_checks: 1,
    },
    auth_users_with_profile: 4,
    auth_users_confirmed: 4,
    dashboard_remediation: {
      advisor_lint: "auth_leaked_password_protection",
      requires_pro_plan_toggle: true,
      dashboard_path: "Authentication -> Providers -> Email -> Prevent use of leaked passwords",
      management_api_patch: "PATCH https://api.supabase.com/v1/projects/alpqjoebpzvllhjfbfqo/config/auth",
      sql_note: "Control-plane toggle; enforced via HIBP k-Anonymity Edge Function.",
    },
  }),
  mockRunLiveAuthVerification: vi.fn().mockResolvedValue({
    verified: true,
    runId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    userId: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
    email: "admin@trustgate.ai",
    role: "admin",
    approvalStatus: "approved",
    canClearCases: true,
    verifiedAt: "2026-12-20T08:15:00Z",
  }),
}));

vi.mock("@/lib/authSecurityDb", () => ({
  fetchAuthSecurityPolicy: vi.fn().mockResolvedValue(null),
  fetchAuthSecurityDashboard: mockFetchAuthSecurityDashboard,
  runLiveAuthVerification: mockRunLiveAuthVerification,
  recordHibpCheckOutcome: vi.fn().mockResolvedValue(undefined),
  syncStationLoginToDb: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    listCasesForManagement: mockListCasesForManagement,
    listOfficers: mockListOfficers,
    fetchLiveAuditLogs: mockFetchLiveAuditLogs,
    fetchCaseDetails: mockFetchCaseDetails,
    saveReport: mockSaveReport,
    updateCaseStatus: mockUpdateCaseStatus,
    isOfflineOrAirGap: () => false,
  };
});

vi.mock("@/lib/midvService", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/midvService")>();
  return {
    ...actual,
    verifyWithMidvLlm: vi.fn().mockResolvedValue({
      evaluation: { conformity_level: "CONFORMANT" },
      neural_classification: { authenticity_score: 88 },
    }),
  };
});

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({
    updatePassword: vi.fn().mockResolvedValue({ error: null }),
    signOut: vi.fn().mockResolvedValue(undefined),
  }),
  useAuthStore: (selector: (s: ReturnType<typeof useAuthStore.getState>) => unknown) =>
    useAuthStore(selector),
}));

vi.mock("@/providers/ThemeProvider", () => ({
  useTheme: () => ({
    theme: "light",
    setTheme: vi.fn(),
    toggleTheme: vi.fn(),
  }),
}));

describe("Interactive UI & Handler Fixes", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    useAuthStore.getState().setSession({
      id: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
      email: "officer@trustgate.ai",
      name: "Checkpoint Officer",
      role: "officer",
      badgeId: "FO-8921",
      station: "ICP Raxaul",
    });
  });

  it("DialogContent close button invokes Dialog onOpenChange(false)", () => {
    const onOpenChange = vi.fn();
    render(
      <Dialog open={true} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Test Modal</DialogTitle>
          </DialogHeader>
          <p>Modal content</p>
        </DialogContent>
      </Dialog>
    );

    const closeBtn = screen.getByRole("button", { name: /Close dialog/i });
    fireEvent.click(closeBtn);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("CasesPage initializes search from ?q= URL parameter and resets cleanly", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/cases?q=TG-SEARCH-99"]}>
          <CasesPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const searchInput = screen.getByDisplayValue("TG-SEARCH-99");
    expect(searchInput).toBeInTheDocument();

    await waitFor(() => {
      expect(mockListCasesForManagement).toHaveBeenCalledWith(
        expect.objectContaining({ search: "TG-SEARCH-99" })
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /Reset Filters/i }));
    await waitFor(() => {
      expect((searchInput as HTMLInputElement).value).toBe("");
      expect(mockListCasesForManagement).toHaveBeenCalledWith(
        expect.objectContaining({ search: "" })
      );
    });
  });

  it("SettingsPage marks Supabase-managed session switches as disabled and locked", async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <SettingsPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /^Security$/i }));

    await waitFor(() => {
      expect(screen.getByText("Persist Session")).toBeInTheDocument();
    });

    const switches = screen.getAllByRole("switch");
    expect(switches.length).toBeGreaterThanOrEqual(2);
    expect(switches[0]).toBeDisabled();
    expect(switches[0]).toHaveAttribute("aria-checked", "true");
    expect(switches[1]).toBeDisabled();
    expect(switches[1]).toHaveAttribute("aria-checked", "true");
    expect(screen.getAllByText("Locked").length).toBeGreaterThanOrEqual(2);
  });

  it("SihScreeningDashboard disables Final Approve for Officer and surfaces report save errors cleanly", async () => {
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ScreeningProvider>
            <SihScreeningDashboard />
          </ScreeningProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const approveBtn = await screen.findByRole("button", { name: /^Approve$/i });
    expect(approveBtn).toBeDisabled();
    expect(
      screen.getByText(/Final Approve clearance is restricted to Supervisor or Administrator roles/i)
    ).toBeInTheDocument();

    useAuthStore.getState().setSession({
      id: "90cb3e0d-9d99-46ee-a103-64e0e0881960",
      email: "supervisor@trustgate.ai",
      name: "Duty Supervisor",
      role: "supervisor",
      badgeId: "SUP-4402",
      station: "ICP Raxaul",
    });

    rerender(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ScreeningProvider>
            <SihScreeningDashboard />
          </ScreeningProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const supApproveBtn = await screen.findByRole("button", { name: /^Approve$/i });
    expect(supApproveBtn).not.toBeDisabled();

    // Open Formal Report modal without an active persisted DB case
    const genReportBtn = screen.getByRole("button", { name: /Generate Report/i });
    fireEvent.click(genReportBtn);

    // Ensure only the single canonical dossier modal opens (no duplicate overlapping overlay)
    expect(screen.queryByText(/Official Border Screening Dossier/i)).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Save to Database/i })).toHaveLength(1);

    const saveDbBtn = await screen.findByRole("button", { name: /Save to Database/i });
    fireEvent.click(saveDbBtn);

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(
        /Select a persisted database case or screen a live document before saving a report/i
      );
    });
    expect(mockSaveReport).not.toHaveBeenCalled();
  });

  it("SihScreeningDashboard passes real case UUID and actor UUID to updateCaseStatus and saveReport", async () => {
    const sampleCaseUuid = "0d6a0eb6-6e91-471a-b8ab-9a8845ae9dec";
    const supUuid = "90cb3e0d-9d99-46ee-a103-64e0e0881960";

    useAuthStore.getState().setSession({
      id: supUuid,
      email: "supervisor@trustgate.ai",
      name: "Duty Supervisor",
      role: "supervisor",
      badgeId: "SUP-4402",
      station: "ICP Raxaul",
    });

    const fromSpy = vi.spyOn(supabase, "from").mockImplementation((table: string) => {
      if (table === "cases") {
        const q: any = {
          select: () => q,
          order: () => q,
          limit: () =>
            Promise.resolve({
              data: [
                {
                  id: sampleCaseUuid,
                  case_code: "TG-LIVE-001",
                  document_type: "passport",
                  country_code: "IND",
                  status: "UNDER_REVIEW",
                  risk_score: 25,
                  risk_level: "LOW",
                  created_at: "2026-12-10T00:00:00Z",
                },
              ],
              error: null,
            }),
        };
        return q;
      }
      const emptyChain: any = {
        select: () => emptyChain,
        order: () => emptyChain,
        eq: () => emptyChain,
        limit: () => Promise.resolve({ data: [], error: null }),
        insert: () => Promise.resolve({ data: [], error: null }),
      };
      return emptyChain;
    });

    mockFetchCaseDetails.mockResolvedValue({
      row: {
        id: sampleCaseUuid,
        case_code: "TG-LIVE-001",
        created_by: supUuid,
        created_at: "2026-12-10T00:00:00Z",
        updated_at: "2026-12-10T00:00:00Z",
        document_type: "passport",
        country_code: "IND",
        status: "UNDER_REVIEW",
        risk_score: 25,
        risk_level: "LOW",
        processing_time_ms: 1200,
        review_status: "OPEN",
        priority: "LOW",
        is_demo: false,
        notes: null,
      },
      documents: [
        {
          id: "doc-uuid-1",
          case_id: sampleCaseUuid,
          document_type: "passport",
          country_code: "IND",
          document_hash: "abcdef1234567890abcdef",
          ocr: { fields: [] },
          mrz: null,
          tampering: { probability: 2, regions: [] },
          face: null,
        },
      ],
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <ScreeningProvider>
            <SihScreeningDashboard />
          </ScreeningProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(mockFetchCaseDetails).toHaveBeenCalledWith(sampleCaseUuid);
    });

    fireEvent.click(screen.getByRole("button", { name: /^Escalate$/i }));
    await waitFor(() => {
      expect(mockUpdateCaseStatus).toHaveBeenCalledWith(
        expect.objectContaining({
          caseId: sampleCaseUuid,
          actorId: supUuid,
          patch: expect.objectContaining({
            status: "ESCALATED",
            officer_decision: "ESCALATED",
            review_status: "IN_REVIEW",
          }),
        })
      );
    });

    fireEvent.click(screen.getByRole("button", { name: /Generate Report/i }));
    const saveDbBtn = await screen.findByRole("button", { name: /Save to Database/i });
    fireEvent.click(saveDbBtn);

    await waitFor(() => {
      expect(mockSaveReport).toHaveBeenCalledWith(
        expect.objectContaining({
          caseId: sampleCaseUuid,
          generatedBy: supUuid,
          format: "json",
        })
      );
    });

    fromSpy.mockRestore();
  });

  it("SecurityPage renders Auth Security DBMS tab and triggers live session verification", async () => {
    useAuthStore.getState().setSession({
      id: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
      email: "admin@trustgate.ai",
      name: "Admin",
      role: "admin",
      badgeId: "ADM-001",
      station: "Central Command",
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <SecurityPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    const dbmsTab = await screen.findByRole("button", { name: /Auth Security DBMS/i });
    fireEvent.click(dbmsTab);

    expect(await screen.findByText(/Supabase Authentication Security DBMS/i)).toBeInTheDocument();
    expect(screen.getByText("supervisor@trustgate.ai")).toBeInTheDocument();
    expect(screen.getByText(/ACTIVE \(5-CHAR PREFIX\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Verify Live Session & RBAC/i }));

    await waitFor(() => {
      expect(mockRunLiveAuthVerification).toHaveBeenCalledWith(
        expect.objectContaining({ verificationKind: "CROSS_BROWSER_RBAC_CHECK" })
      );
      expect(screen.getByRole("alert")).toHaveTextContent(/Verified live Supabase session/i);
    });
  });
});
