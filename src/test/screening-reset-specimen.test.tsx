import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { resolveSpecimenUrl } from "@/lib/specimenResolver";
import { DocumentViewer } from "@/components/screening/DocumentViewer";
import { ExtractionPanel } from "@/components/screening/ExtractionPanel";
import type { FullPipelineResult } from "@/ai/types";

describe("Screening Workspace & Reset Option Verification", () => {
  it("resolveSpecimenUrl returns empty string when no document, case, or type is provided", () => {
    expect(resolveSpecimenUrl()).toBe("");
    expect(resolveSpecimenUrl(undefined)).toBe("");
    expect(resolveSpecimenUrl(null)).toBe("");
    expect(resolveSpecimenUrl("")).toBe("");
  });

  it("resolveSpecimenUrl still correctly resolves real historical case specimens when case_code is provided", () => {
    const passportRes = resolveSpecimenUrl(null, "TG-TEST", "PASSPORT");
    expect(passportRes).toContain("/specimens/");

    const aadhaarRes = resolveSpecimenUrl(null, "TG-TEST-AADHAAR", "AADHAAR");
    expect(aadhaarRes).toContain("/specimens/");
  });

  it("DocumentViewer starts empty with DocumentPlaceholder reticle and NO pre-loaded fake image", () => {
    const handleCamera = vi.fn();
    const handleUpload = vi.fn();
    const handleReset = vi.fn();

    render(
      <DocumentViewer
        imageUrl={undefined}
        onActivateCamera={handleCamera}
        onUploadFile={handleUpload}
        onResetDocument={handleReset}
      />
    );

    // Verify DocumentPlaceholder is displayed
    expect(screen.getByText(/BORDER INSPECTION SCANNER/i)).toBeInTheDocument();
    expect(screen.getByText(/Activate Live Laptop Camera/i)).toBeInTheDocument();
    expect(screen.getByText(/Upload Passport Document/i)).toBeInTheDocument();

    // Verify NO preloaded <img> is displayed
    const images = screen.queryAllByRole("img");
    expect(images.length).toBe(0);
  });

  it("DocumentViewer renders uploaded document when imageUrl is provided", () => {
    const testUrl = "/specimens/capture-1790174249711-72192df1-1ece-4d02-8327-e1468fb5ae53.jpg";
    render(
      <DocumentViewer
        imageUrl={testUrl}
      />
    );

    const img = screen.getByRole("img");
    expect(img).toBeInTheDocument();
    expect(img.getAttribute("src")).toBe(testUrl);
  });

  it("Clicking Reset button invokes onResetDocument to clear workspace and resets view", () => {
    const handleReset = vi.fn();
    const testUrl = "/specimens/capture-1790174249711-72192df1-1ece-4d02-8327-e1468fb5ae53.jpg";

    render(
      <DocumentViewer
        imageUrl={testUrl}
        onResetDocument={handleReset}
      />
    );

    const resetBtn = screen.getByTitle(/Reset Workspace & Clear Document/i);
    expect(resetBtn).toBeInTheDocument();

    fireEvent.click(resetBtn);

    expect(handleReset).toHaveBeenCalledTimes(1);
  });

  it("DocumentViewer correctly displays blob URLs directly from file uploads", () => {
    const blobUrl = "blob:http://localhost:5173/550e8400-e29b-41d4-a716-446655440000";

    render(
      <DocumentViewer
        imageUrl={blobUrl}
      />
    );

    const img = screen.getByRole("img");
    expect(img).toBeInTheDocument();
    expect(img.getAttribute("src")).toBe(blobUrl);
  });

  it("DocumentViewer does NOT contaminate live view with unrelated stock /specimens/ images on dead legacy URLs", () => {
    localStorage.removeItem("tg_simulate_airgap");
    render(
      <DocumentViewer
        imageUrl="https://legacy.insforge.app/api/storage/buckets/screening-documents/expired.jpg"
      />
    );

    expect(screen.queryAllByRole("img").length).toBe(0);
    expect(screen.getByText(/BORDER INSPECTION SCANNER/i)).toBeInTheDocument();
  });

  it("DocumentViewer & ExtractionPanel mask 12-digit Aadhaar IDs in OCR overlay and database lookup panel", () => {
    const rawNum = "7208 5852 3813";
    const ocrFields = [
      {
        fieldName: "DOCUMENT_NUMBER",
        fieldValue: rawNum,
        confidence: 0.94,
        boundingBox: { x: 100, y: 120, w: 300, h: 40 },
        source: "ocr" as const,
      },
    ];
    const viewerView = render(
      <DocumentViewer
        imageUrl="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        ocrFields={ocrFields}
        documentType="aadhaar"
      />
    );
    expect(viewerView.container.textContent).toContain("XXXX XXXX 3813");
    expect(viewerView.container.textContent).not.toContain(rawNum);
    viewerView.unmount();

    const pipeRes: FullPipelineResult = {
      imageQuality: { score: 82, blur: 10, brightness: 120, contrast: 75, resolutionScore: 80, glare: 5, grade: "GOOD" },
      docDetect: { documentType: "aadhaar", confidence: 0.94 },
      ocr: { provider: "tesseract.js", rawText: "", overallConfidence: 0.94, fields: ocrFields },
      mrz: { present: false, applicability: "NOT_APPLICABLE", status: "NOT_APPLICABLE", rawLines: [], mismatches: [] },
      validation: { issues: [], summaryPass: 3, summaryWarn: 0, summaryHigh: 0, summaryCritical: 0, status: "PASS" },
      tampering: { probability: 0, confidence: 85, severity: "NONE", regions: [], verdict: "NO_ANOMALY_DETECTED" },
      face: { detected: true, quality: 80 },
      identity: { score: 90, perField: [] },
      risk: { score: 17, level: "LOW", recommendedAction: "Clearance approved.", engineVersion: "2.1.0", factors: [] },
      findings: [],
      modules: [],
      startedAt: Date.now(),
      finishedAt: Date.now(),
      totalMs: 100,
    };

    render(
      <ExtractionPanel
        result={pipeRes}
        databaseResult={{
          checked: true,
          matchFound: false,
          watchlistHit: false,
          watchlistReason: null,
          previousCasesCount: 0,
          status: "NO_RECORD_FOUND",
          recommendedAction: "AUTO_CLEAR",
          documentNumber: rawNum,
          fullName: "Test Specimen Citizen",
        }}
      />
    );
    expect(screen.getAllByText(/XXXX XXXX 3813/).length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toContain(rawNum);
  });
});
