import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { validateDocumentDate, parseStrictDate } from "@/lib/dateValidation";
import { computeRisk } from "@/ai/pipeline/09-risk";
import { validateCase } from "@/ai/pipeline/05-validation";
import { ForensicSpecimenCard } from "@/components/common/ForensicSpecimenCard";
import { CaseDetailPage } from "@/pages/CaseDetailPage";
import { useAuthStore } from "@/store/auth";

const CASE_UUID = "82efd521-92cd-4811-ba98-c5351fcfed97";

const mockFrom = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useParams: () => ({ id: CASE_UUID }),
  };
});

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    supabase: {
      ...actual.supabase,
      auth: {
        ...actual.supabase.auth,
        getSession: vi.fn().mockResolvedValue({
          data: { session: { access_token: "test-token", user: { id: "admin-1" } } },
          error: null,
        }),
      },
      storage: {
        from: () => ({
          createSignedUrls: vi.fn().mockResolvedValue({ data: [], error: null }),
        }),
      },
      channel: vi.fn(() => ({
        on: vi.fn().mockReturnThis(),
        subscribe: vi.fn().mockReturnThis(),
      })),
      removeChannel: vi.fn(),
      from: (...args: any[]) => mockFrom(...args),
    },
  };
});

import { fetchCaseDetails } from "@/lib/db";

function makeChain(result: any) {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    order: () => chain,
    limit: () => chain,
    in: () => chain,
    maybeSingle: () => Promise.resolve(result),
    single: () => Promise.resolve(result),
    then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject),
  };
  return chain;
}

describe("TRUSTGATE AI — Report Integrity, Date Validation & Risk Engine Repair", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().setSession({
      id: "admin-1",
      email: "admin@trustgate.ai",
      name: "Station Admin",
      role: "admin",
      badgeId: "ADM-001",
      station: "ICP Raxaul",
    });
  });

  it("DATE-01: rejects corrupted upside-down OCR dates (8102-90-02, 8102/90/02) and impossible calendar dates", () => {
    const r1 = validateDocumentDate("8102-90-02", "DATE_OF_BIRTH");
    expect(r1.status).toBe("INVALID");
    expect(r1.normalizedValue).toBeNull();
    expect(r1.displayValue).toBe("Unable to validate");

    expect(parseStrictDate("8102/90/02 :31Q peojumoq", "DATE_OF_BIRTH")).toBeNull();
    expect(validateDocumentDate("2026-02-30", "DATE_OF_BIRTH").status).toBe("INVALID");
    expect(validateDocumentDate("2099-05-12", "DATE_OF_BIRTH").status).toBe("INVALID");
    expect(validateDocumentDate("1994-08-15", "DATE_OF_BIRTH")).toMatchObject({
      status: "VALID",
      normalizedValue: "1994-08-15",
      displayValue: "1994-08-15",
    });
    expect(validateDocumentDate("15/08/1994", "DATE_OF_BIRTH")).toMatchObject({
      status: "VALID",
      normalizedValue: "1994-08-15",
    });
    expect(validateDocumentDate("1994", "DATE_OF_BIRTH")).toMatchObject({
      status: "VALID",
      normalizedValue: "1994",
      displayValue: "1994 (Year only)",
    });
  });

  it("VAL-01: validateCase flags invalid DOB '8102-90-02' as HIGH date_format failure", async () => {
    const res = await validateCase({
      docType: "aadhaar",
      ocr: {
        provider: "tesseract.js",
        rawText: "Aadhaar Test",
        overallConfidence: 0.41,
        fields: [
          {
            fieldName: "DATE_OF_BIRTH",
            fieldValue: "8102-90-02",
            confidence: 0.41,
            boundingBox: { x: 0, y: 0, w: 0, h: 0 },
            source: "ocr",
          },
        ],
        executionMs: 100,
      },
      mrz: {
        present: false,
        applicability: "NOT_APPLICABLE",
        compositeValid: false,
        checkDigitsValid: false,
        rawLines: [],
        mismatches: [],
      },
    });
    const dateRule = res.issues.find((i) => i.ruleCode === "date_format");
    expect(dateRule?.severity).toBe("HIGH");
    expect(dateRule?.message).toContain("DATE_OF_BIRTH");
  });

  it("DB-FALLBACK-01: fetchCaseDetails fallback preserves ocr_fields and marks incomplete risk fallback honestly", async () => {
    let docsCallCount = 0;
    mockFrom.mockImplementation((table: string) => {
      if (table === "cases") {
        return makeChain({
          data: {
            id: CASE_UUID,
            case_code: "TG-FALLBACK-01",
            created_by: "admin-1",
            created_at: "2026-12-22T16:31:58Z",
            updated_at: "2026-12-22T16:31:58Z",
            document_type: "aadhaar",
            status: "UNDER_REVIEW",
            risk_score: 72,
            risk_level: "HIGH",
            review_status: "OPEN",
            priority: "HIGH",
            is_demo: false,
          },
          error: null,
        });
      }
      if (table === "documents") {
        docsCallCount++;
        if (docsCallCount === 1) {
          // Simulate relational join failure triggering fallback path
          return makeChain({ data: null, error: { message: "relational join error" } });
        }
        return makeChain({
          data: [
            {
              id: "doc-fb-1",
              case_id: CASE_UUID,
              document_type: "aadhaar",
              country_code: "IND",
              processing_status: "COMPLETED",
              processing_run_id: "run_fb_1",
              created_at: "2026-12-22T16:31:58Z",
            },
          ],
          error: null,
        });
      }
      if (table === "ocr_results") {
        return makeChain({
          data: { id: "ocr-fb-1", provider: "tesseract.js", raw_text: "TEST", overall_confidence: 0.91 },
          error: null,
        });
      }
      if (table === "ocr_fields") {
        return makeChain({
          data: [
            {
              id: "fld-fb-1",
              ocr_result_id: "ocr-fb-1",
              field_name: "FULL_NAME",
              field_value: "SYNTHETIC TEST SUBJECT",
              confidence: 0.91,
              source: "ocr",
              validation_status: "VALID",
            },
          ],
          error: null,
        });
      }
      if (table === "tampering_results") {
        return makeChain({
          data: { id: "tamp-fb-1", probability: 4, confidence: 92, severity: "NONE" },
          error: null,
        });
      }
      if (table === "tampering_regions") {
        return makeChain({
          data: [
            { id: "reg-1", tampering_result_id: "tamp-fb-1", region_label: "border", probability: 12 },
          ],
          error: null,
        });
      }
      if (table === "risk_scores") {
        // Simulate missing risk_scores row -> must flag fallback honestly
        return makeChain({ data: null, error: null });
      }
      return makeChain({ data: [], error: null });
    });

    const bundle = await fetchCaseDetails(CASE_UUID);
    expect(bundle).not.toBeNull();
    expect(bundle?.fallbackUsed).toBe(true);
    expect(bundle?.retrievalWarnings?.length).toBeGreaterThan(0);
    expect(bundle?.documents[0]?.ocr?.fields).toHaveLength(1);
    expect(bundle?.documents[0]?.ocr?.fields[0]?.field_value).toBe("SYNTHETIC TEST SUBJECT");
    expect(bundle?.documents[0]?.tampering?.regions).toHaveLength(1);
    expect(bundle?.risk?.isFallback).toBe(true);
    expect(bundle?.risk?.incompleteEvidence).toBe(true);
    expect(bundle?.risk?.engine_version).not.toBe("2.1.0");
  });

  it("RISK-01: does not escalate low-confidence/empty OCR scans to 90/100 fraud floor; explains floor when OCR is readable", async () => {
    const lowOcrRisk = await computeRisk({
      imageQuality: { score: 46, grade: "POOR", blur: 10, brightness: 227, contrast: 20, noise: 20, width: 400, height: 700, issues: [] } as any,
      docDetect: { documentType: "id", confidence: 0.92, boundingBox: { x: 0, y: 0, w: 100, h: 100 } },
      ocr: {
        provider: "tesseract.js",
        rawText: "8102/90/02 peojumoq",
        overallConfidence: 0.41,
        fields: [{ fieldName: "DATE_OF_BIRTH", fieldValue: "8102-90-02", confidence: 0.41, boundingBox: { x: 0, y: 0, w: 0, h: 0 }, source: "ocr" }],
        executionMs: 100,
      },
      mrz: { present: false, applicability: "APPLICABLE", compositeValid: false, checkDigitsValid: false, rawLines: [], mismatches: [] },
      validation: { issues: [], status: "WARNING", summaryPass: 0, summaryWarn: 4, summaryHigh: 2, summaryCritical: 0 },
      tampering: { probability: 0, confidence: 98, severity: "NONE", regions: [], verdict: "NO_ANOMALY_DETECTED" },
      face: { detected: false, quality: 0, resultLabel: "NO_FACE" },
      identity: { score: 40, perField: [] },
    });
    expect(lowOcrRisk.score).toBeLessThanOrEqual(58);
    expect(lowOcrRisk.factors.some((f) => f.code === "insufficient_evidence_cap")).toBe(true);

    const readableMissingBoth = await computeRisk({
      imageQuality: { score: 85, grade: "GOOD", blur: 5, brightness: 130, contrast: 50, noise: 5, width: 1000, height: 700, issues: [] } as any,
      docDetect: { documentType: "passport", confidence: 0.92, boundingBox: { x: 0, y: 0, w: 100, h: 100 } },
      ocr: {
        provider: "tesseract.js",
        rawText: "PASSPORT SAMPLE NAME DOE JOHN DOC 123456789",
        overallConfidence: 0.88,
        fields: [
          { fieldName: "FULL_NAME", fieldValue: "JOHN DOE", confidence: 0.88, boundingBox: { x: 0, y: 0, w: 0, h: 0 }, source: "ocr" },
          { fieldName: "DOCUMENT_NUMBER", fieldValue: "123456789", confidence: 0.88, boundingBox: { x: 0, y: 0, w: 0, h: 0 }, source: "ocr" },
        ],
        executionMs: 100,
      },
      mrz: { present: false, applicability: "APPLICABLE", compositeValid: false, checkDigitsValid: false, rawLines: [], mismatches: [] },
      validation: { issues: [], status: "FAIL", summaryPass: 2, summaryWarn: 1, summaryHigh: 1, summaryCritical: 0 },
      tampering: { probability: 0, confidence: 95, severity: "NONE", regions: [], verdict: "NO_ANOMALY_DETECTED" },
      face: { detected: false, quality: 0, resultLabel: "NO_FACE" },
      identity: { score: 50, perField: [] },
    });
    expect(readableMissingBoth.score).toBeGreaterThanOrEqual(90);
    expect(readableMissingBoth.factors.some((f) => f.code === "mrz_and_portrait_absent_floor")).toBe(true);
    expect(readableMissingBoth.policyOverrides?.some((o) => o.code === "mrz_and_portrait_absent_floor")).toBe(true);
  });

  it("RISK-02: never claims Aadhaar identity verified on low risk, enforces reviewRequired, normalizes weights to 100%, and blocks broad IND bypass", async () => {
    // Low-risk Aadhaar must NOT claim "identity verified" and must list external registry as missing check
    const aadhaarLow = await computeRisk({
      imageQuality: { score: 90, grade: "EXCELLENT", blur: 2, brightness: 130, contrast: 50, noise: 3, width: 1000, height: 700, issues: [] } as any,
      docDetect: { documentType: "aadhaar", confidence: 0.94, boundingBox: { x: 0, y: 0, w: 100, h: 100 } },
      ocr: {
        provider: "tesseract.js (eng)",
        rawText: "Unique Identification Authority of India\nGovernment of India\nYour Aadhaar No: 2341 2341 2346",
        overallConfidence: 0.91,
        fields: [
          { fieldName: "FULL_NAME", fieldValue: "SYNTHETIC NAME", confidence: 0.91, source: "ocr", validationStatus: "PASS" },
          { fieldName: "DOCUMENT_NUMBER", fieldValue: "2341 2341 2346", confidence: 0.91, source: "ocr", validationStatus: "PASS" },
          { fieldName: "ISSUING_AUTHORITY", fieldValue: "Unique Identification Authority of India (UIDAI)", confidence: 0.91, source: "ocr", validationStatus: "PASS" },
        ],
        executionMs: 100,
      },
      mrz: { present: false, applicability: "NOT_APPLICABLE", compositeValid: false, checkDigitsValid: false, rawLines: [], mismatches: [] },
      validation: { issues: [], status: "PASS", summaryPass: 3, summaryWarn: 0, summaryHigh: 0, summaryCritical: 0 },
      tampering: { probability: 1, confidence: 95, severity: "NONE", regions: [], verdict: "NO_ANOMALY_DETECTED" },
      face: { detected: true, quality: 88, similarity: 90, resultLabel: "FACE_DETECTED" },
      identity: { score: 92, perField: [] },
    });

    expect(aadhaarLow.engineVersion).toBe("provisional-rules-v2.0");
    expect(aadhaarLow.weightsCalibrated).toBe(false);
    expect(aadhaarLow.recommendedAction).not.toMatch(/identity verified/i);
    expect(aadhaarLow.missingChecks).toContain("authorized_external_identity_registry");
    expect(aadhaarLow.verificationStatus).toBe("FORMAT_CHECKED");

    // Base factor weights must sum to ~100% (normalized!)
    const baseWeightSum = aadhaarLow.factors
      .filter((f) => !f.isOverride)
      .reduce((acc, f) => acc + f.weight, 0);
    expect(Math.round(baseWeightSum)).toBe(100);

    // Broad NATIONALITY=IND + 4-digit number MUST NOT bypass MRZ requirements
    const indNonAadhaar = await computeRisk({
      imageQuality: { score: 85, grade: "GOOD", blur: 5, brightness: 130, contrast: 50, noise: 5, width: 1000, height: 700, issues: [] } as any,
      docDetect: { documentType: "passport", confidence: 0.9, boundingBox: { x: 0, y: 0, w: 100, h: 100 } },
      ocr: {
        provider: "tesseract.js (eng)",
        rawText: "REPUBLIC OF INDIA PASSPORT SAMPLE 1234",
        overallConfidence: 0.85,
        fields: [
          { fieldName: "NATIONALITY", fieldValue: "IND", confidence: 0.85, source: "ocr" },
          { fieldName: "DOCUMENT_NUMBER", fieldValue: "Z1234567", confidence: 0.85, source: "ocr" },
        ],
        executionMs: 100,
      },
      mrz: { present: false, applicability: "APPLICABLE", compositeValid: false, checkDigitsValid: false, rawLines: [], mismatches: [] },
      validation: { issues: [], status: "FAIL", summaryPass: 1, summaryWarn: 1, summaryHigh: 1, summaryCritical: 0 },
      tampering: { probability: 0, confidence: 95, severity: "NONE", regions: [], verdict: "NO_ANOMALY_DETECTED" },
      face: { detected: false, quality: 0, resultLabel: "NO_FACE" },
      identity: { score: 50, perField: [] },
    });
    expect(indNonAadhaar.score).toBeGreaterThanOrEqual(90);
    expect(indNonAadhaar.reviewRequired).toBe(true);
    expect(indNonAadhaar.policyOverrides?.some((o) => o.code === "mrz_and_portrait_absent_floor")).toBe(true);
  });

  it("UI-01: ForensicSpecimenCard never claims specimen is authenticated or shows fake 98.4% match", () => {
    render(
      <ForensicSpecimenCard
        caseId={CASE_UUID}
        caseCode="TG-TEST-1"
        documentType="id"
        documentHash="f35ebbb73f10f07d5c3c67662a555ee98516b097fb169a0954e413d5a5034824"
        source="SCREEN_UPLOAD"
      />
    );
    expect(screen.getByText(/FILE HASH RECORDED \(INTEGRITY ONLY — NOT AUTHENTICITY\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/INGESTION SPECIMEN AUTHENTICATED/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/MATCH: 98\.4%/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/AUTHENTICATED TRAVELER/i)).not.toBeInTheDocument();
  });

  it("UI-02: CaseDetailPage blocks invalid DOB, removes fake Officer Conf, shows No face detected and incomplete risk warning", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "cases") {
        return makeChain({
          data: {
            id: CASE_UUID,
            case_code: "TG-MXYX8O8B-FEBA1045",
            created_by: "admin-1",
            created_at: "2026-12-22T16:31:58Z",
            updated_at: "2026-12-22T16:31:58Z",
            document_type: "id",
            status: "UNDER_REVIEW",
            risk_score: 90,
            risk_level: "HIGH",
            review_status: "OPEN",
            priority: "CRITICAL",
            is_demo: false,
          },
          error: null,
        });
      }
      if (table === "documents") {
        return makeChain({
          data: [
            {
              id: "doc-1",
              case_id: CASE_UUID,
              document_type: "id",
              country_code: null,
              processing_status: "COMPLETED",
              processing_run_id: "run_1",
              created_at: "2026-12-22T16:31:58Z",
              images: [],
              ocr: [
                {
                  id: "ocr-1",
                  provider: "tesseract.js",
                  raw_text: "8102/90/02 peojumoq",
                  overall_confidence: 0.41,
                  fields: [
                    {
                      id: "f-1",
                      field_name: "DATE_OF_BIRTH",
                      field_value: "8102-90-02",
                      confidence: 0.41,
                      source: "ocr",
                      validation_status: "UNVALIDATED",
                    },
                  ],
                },
              ],
              mrz: [{ id: "m-1", present: false, composite_valid: false, check_digits_valid: false }],
              tampering: [{ id: "t-1", probability: 0, confidence: 98, severity: "NONE", regions: [] }],
              face: [{ id: "fa-1", detected: false, quality: 0, similarity: null, result_label: "NO_FACE" }],
            },
          ],
          error: null,
        });
      }
      if (table === "risk_scores") {
        return makeChain({ data: null, error: null });
      }
      return makeChain({ data: [], error: null });
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[`/cases/${CASE_UUID}`]}>
          <Routes>
            <Route path="/cases/:id" element={<CaseDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/41%/)).toBeInTheDocument();
    });
    expect(screen.queryByText("8102-90-02")).not.toBeInTheDocument();
    expect(screen.getAllByText(/Unable to validate/i).length).toBeGreaterThan(0);
    expect(screen.getByText("OCR Conf")).toBeInTheDocument();
    expect(screen.queryByText("Officer Conf")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Report$/i }));
    await waitFor(() => {
      expect(screen.getByText("No face detected")).toBeInTheDocument();
      expect(screen.getByText(/Invalid or ambiguous OCR date/i)).toBeInTheDocument();
      expect(screen.getByText(/operational triage index, not a calibrated probability/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /^Risk$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Risk score available — supporting evidence incomplete/i)).toBeInTheDocument();
    });
  });
});
