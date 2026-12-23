import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CaseDetailPage } from "@/pages/CaseDetailPage";
import { ReportsPage } from "@/pages/ReportsPage";
import { ExtractionPanel } from "@/components/screening/ExtractionPanel";
import { useAuthStore } from "@/store/auth";

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useParams: () => ({ id: "TG-LIVE-SYNC-999" }),
  };
});

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    fetchCaseDetails: vi.fn(),
    saveReport: vi.fn(),
    listReports: vi.fn(),
    fetchBlockchainAnchor: vi.fn().mockResolvedValue(null),
  };
});

import * as dbModule from "@/lib/db";

const AUTHORITATIVE_CASE_UUID = "99999999-aaaa-4bbb-8ccc-111111111111";

function makeCaseBundle(reports: any[] = [], status = "UNDER_REVIEW"): dbModule.CaseDetailBundle {
  return {
    row: {
      id: AUTHORITATIVE_CASE_UUID,
      case_code: "TG-LIVE-SYNC-999",
      created_by: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
      created_at: "2026-12-22T10:00:00Z",
      updated_at: "2026-12-22T10:00:00Z",
      document_type: "aadhaar",
      country_code: "IND",
      status: status as any,
      risk_score: 14,
      risk_level: "LOW",
      processing_time_ms: 900,
      review_status: "OPEN",
      priority: "LOW",
      is_demo: false,
      notes: null,
      profiles: { display_name: "Officer Sarah Chen", badge_id: "FO-8921" },
      assigned: { display_name: "Officer Sarah Chen" },
    },
    documents: [
      {
        id: "doc-live-999",
        case_id: AUTHORITATIVE_CASE_UUID,
        document_type: "aadhaar",
        country_code: "IND",
        image_quality_score: 88,
        processing_status: "COMPLETED",
        created_at: "2026-12-22T10:00:00Z",
        images: [],
        ocr: {
          id: "ocr-live-999",
          provider: "tesseract.js",
          raw_text: "Aadhaar Test",
          overall_confidence: 0.91,
          fields: [
            {
              id: "fld-1",
              field_name: "FULL_NAME",
              field_value: "Aarav Sharma",
              confidence: 0.93,
              source: "ocr",
              validation_status: "VALID",
            },
          ],
        },
        mrz: null,
        tampering: { id: "tamp-1", probability: 2, confidence: 90, severity: "NONE", regions: [] },
        face: { id: "face-1", detected: true, quality: 88, similarity: 94 },
      },
    ],
    validations: [],
    risk: {
      id: "risk-live-999",
      score: 14,
      level: "LOW",
      recommended_action: "CLEAR",
      engine_version: "v2.1",
      factors: [],
    },
    findings: [],
    reports,
    audits: [],
  };
}

describe("TRUSTGATE AI — Case Study & Reports Frontend Live Sync Suite", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });
    useAuthStore.getState().setSession({
      id: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
      email: "officer@trustgate.ai",
      name: "Officer Sarah Chen",
      role: "supervisor",
      badgeId: "SUP-4402",
      station: "ICP Raxaul",
    });
  });

  it("SYNC-UI-01: CaseDetailPage automatically refreshes and updates dossier when trustgate:report_saved fires, and uses row.id UUID for saveReport", async () => {
    vi.mocked(dbModule.fetchCaseDetails)
      .mockResolvedValueOnce(
        makeCaseBundle([
          {
            id: "rep-initial-1111",
            generated_by: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
            format: "json",
            payload: {},
            created_at: "2026-12-22T10:01:00Z",
          },
        ])
      )
      .mockResolvedValue(
        makeCaseBundle([
          {
            id: "rep-updated-2222",
            generated_by: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
            format: "json",
            payload: {},
            created_at: "2026-12-22T10:05:00Z",
          },
        ])
      );

    vi.mocked(dbModule.saveReport).mockResolvedValueOnce("rep-generated-3333");

    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/cases/TG-LIVE-SYNC-999"]}>
          <Routes>
            <Route path="/cases/:id" element={<CaseDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    // Switch to the Report tab where official dossier & live report preview are displayed
    const reportTab = await screen.findByRole("button", { name: /^Report$/i });
    fireEvent.click(reportTab);

    await waitFor(() => {
      expect(screen.getByText(/Saved dossier #rep-init/i)).toBeInTheDocument();
    });

    // Simulate background / another-tab screening report save
    await act(async () => {
      window.dispatchEvent(new CustomEvent("trustgate:report_saved"));
    });

    await waitFor(() => {
      expect(screen.getByText(/Saved dossier #rep-upda/i)).toBeInTheDocument();
    });

    // Now regenerate dossier from CaseDetailPage (which was opened via case_code TG-LIVE-SYNC-999)
    const regenBtns = screen.getAllByRole("button", { name: /Regenerate Dossier/i });
    fireEvent.click(regenBtns[0]);

    await waitFor(() => {
      expect(dbModule.saveReport).toHaveBeenCalledWith(
        expect.objectContaining({
          caseId: AUTHORITATIVE_CASE_UUID,
          generatedBy: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
          format: "json",
        })
      );
    });

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["case", "TG-LIVE-SYNC-999"] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["case", AUTHORITATIVE_CASE_UUID] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["reports"] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["cases"] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["dashboard"] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["audit"] });
    });
  });

  it("SYNC-UI-02: ReportsPage keeps open report modal live-synchronized when backend report or case data updates", async () => {
    vi.mocked(dbModule.listReports)
      .mockResolvedValueOnce([
        {
          id: "rep-sync-1",
          case_id: AUTHORITATIVE_CASE_UUID,
          generated_by: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
          format: "json",
          payload: { executive_summary: "Initial screening summary" },
          created_at: "2026-12-22T10:00:00Z",
          cases: {
            case_code: "TG-LIVE-SYNC-999",
            document_type: "aadhaar",
            country_code: "IND",
            status: "UNDER_REVIEW",
            risk_score: 42,
            risk_level: "MEDIUM",
          },
          generator: { display_name: "Officer Sarah Chen", badge_id: "FO-8921" },
        },
      ])
      .mockResolvedValueOnce([
        {
          id: "rep-sync-2",
          case_id: AUTHORITATIVE_CASE_UUID,
          generated_by: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
          format: "json",
          payload: {
            executive_summary: "Supervisor cleared after dossier regeneration",
            sections: {
              findings: [
                {
                  severity: "PASS",
                  title: "Document profile verified against Aadhaar schema",
                  location: "PROFILE_VALIDATION",
                },
              ],
            },
          },
          created_at: "2026-12-22T10:06:00Z",
          cases: {
            case_code: "TG-LIVE-SYNC-999",
            document_type: "aadhaar",
            country_code: "IND",
            status: "CLEARED",
            risk_score: 12,
            risk_level: "LOW",
          },
          generator: { display_name: "Supervisor Vance", badge_id: "SUP-4402" },
        },
      ]);

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/reports?caseId=TG-LIVE-SYNC-999"]}>
          <Routes>
            <Route path="/reports" element={<ReportsPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Screening Report Dossier/i)).toBeInTheDocument();
      expect(screen.getAllByText(/MEDIUM \(42\)/i).length).toBeGreaterThan(0);
    });

    await act(async () => {
      window.dispatchEvent(new CustomEvent("trustgate:report_saved"));
    });

    await waitFor(() => {
      expect(screen.getAllByText(/LOW \(12\)/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/CLEARED/i).length).toBeGreaterThan(0);
      expect(screen.getByText(/Document profile verified against Aadhaar schema/i)).toBeInTheDocument();
      const dialog = screen.getByRole("dialog", { name: /Screening Report Dossier/i });
      expect(dialog).toHaveAttribute("aria-modal", "true");
    });
  });

  it("SYNC-UI-03: CaseDetailPage preserves newer regenerated reportPreview even before case refetch returns", async () => {
    const staleReport = {
      id: "rep-stale-0001",
      generated_by: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
      format: "json",
      payload: {},
      created_at: "2026-12-22T10:00:00Z",
    };

    // Keep returning stale report to simulate delayed refetch
    vi.mocked(dbModule.fetchCaseDetails).mockResolvedValue(makeCaseBundle([staleReport]));
    vi.mocked(dbModule.saveReport).mockResolvedValueOnce("rep-fresh-9999");

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/cases/TG-LIVE-SYNC-999"]}>
          <Routes>
            <Route path="/cases/:id" element={<CaseDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const reportTab = await screen.findByRole("button", { name: /^Report$/i });
    fireEvent.click(reportTab);

    await waitFor(() => {
      expect(screen.getByText(/Saved dossier #rep-stal/i)).toBeInTheDocument();
    });

    const regenBtns = screen.getAllByRole("button", { name: /Regenerate Dossier/i });
    fireEvent.click(regenBtns[0]);

    await waitFor(() => {
      expect(screen.getByText(/Saved dossier #rep-fres/i)).toBeInTheDocument();
    });

    // Wait a tick to ensure the sync effect does not revert back to #rep-stal
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.getByText(/Saved dossier #rep-fres/i)).toBeInTheDocument();
    expect(screen.queryByText(/Saved dossier #rep-stal/i)).not.toBeInTheDocument();
  });

  it("SCALE-UI-01: ExtractionPanel renders percentage weights without inflating 0..100 values by 100x", () => {
    const result: any = {
      imageQuality: { score: 85, blur: 10, brightness: 120, contrast: 50, resolution: { width: 800, height: 600 }, issues: [] },
      docDetect: { documentType: "passport", confidence: 0.95, aspectRatio: 1.42 },
      ocr: { provider: "tesseract.js", rawText: "PASSPORT", overallConfidence: 0.9, fields: [] },
      mrz: { present: false, applicability: "NOT_APPLICABLE", rawLines: [] },
      validation: { issues: [], status: "PASS", summaryPass: 0, summaryWarn: 0, summaryHigh: 0, summaryCritical: 0 },
      tampering: { probability: 1, confidence: 92, severity: "NONE", regions: [], verdict: "NO_ANOMALY_DETECTED" },
      face: { detected: true, quality: 88, resultLabel: "FACE_DETECTED" },
      identity: { score: 90, perField: [] },
      risk: {
        score: 22,
        level: "LOW",
        recommendedAction: "CLEAR",
        engineVersion: "v2.5.0",
        factors: [
          { code: "tampering_risk", weight: 30, contribution: 0.3, explanation: "ELA clean." },
          { code: "legacy_fraction", weight: 0.15, contribution: 1.5, explanation: "Legacy fraction weight." },
        ],
      },
      findings: [],
    };

    render(<ExtractionPanel result={result} />);

    // Open section 6 (risk) if collapsed
    const riskToggle = screen.getByRole("button", { name: /6\. AI Risk Analysis/i });
    if (!screen.queryByText(/Weight: 30%/i)) {
      fireEvent.click(riskToggle);
    }

    expect(screen.getByText("Weight: 30%")).toBeInTheDocument();
    expect(screen.getByText("Weight: 15%")).toBeInTheDocument();
    expect(screen.queryByText("Weight: 3000%")).not.toBeInTheDocument();
  });
});
