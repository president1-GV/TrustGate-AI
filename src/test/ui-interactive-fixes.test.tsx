import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/Dialog";
import { CasesPage } from "@/pages/CasesPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { SihScreeningDashboard } from "@/components/screening/SihScreeningDashboard";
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
} = vi.hoisted(() => ({
  mockListCasesForManagement: vi.fn().mockResolvedValue([]),
  mockListOfficers: vi.fn().mockResolvedValue([]),
  mockFetchLiveAuditLogs: vi.fn().mockResolvedValue([]),
  mockFetchCaseDetails: vi.fn().mockResolvedValue(null),
  mockSaveReport: vi.fn().mockResolvedValue("report-uuid-1"),
  mockUpdateCaseStatus: vi.fn().mockResolvedValue(undefined),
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
});
