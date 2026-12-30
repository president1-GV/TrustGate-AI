import { describe, it, expect } from "vitest";
import {
  classifyAadhaarEvidence,
  detectIndicScripts,
  extractAadhaarNumberFromText,
  validateAadhaarNumber,
  verhoeffValidate,
} from "@/lib/aadhaarValidation";
import { validateCase } from "@/ai/pipeline/05-validation";
import type { MrzResult, OcrResult } from "@/ai/types";

// Synthetically generated valid Verhoeff 12-digit test number (NOT a real person's Aadhaar)
const SYNTH_VALID_12 = "234123412346";
const SYNTH_INVALID_CHECKSUM_12 = "234123412345";

const EMPTY_MRZ: MrzResult = {
  present: false,
  applicability: "NOT_APPLICABLE",
  status: "NOT_APPLICABLE",
  rawLines: [],
  mismatches: [],
};

describe("TrustGate AI — P0 Aadhaar OCR & Validation Repair Regression Suite", () => {
  it("validates 12-digit Verhoeff checksum accurately", () => {
    expect(verhoeffValidate(SYNTH_VALID_12)).toBe(true);
    expect(verhoeffValidate(SYNTH_INVALID_CHECKSUM_12)).toBe(false);
    expect(verhoeffValidate("1871172020")).toBe(false);
  });

  it("rejects 10-digit numbers, 16-digit VIDs, and 14-digit enrolment IDs", () => {
    const mobile = validateAadhaarNumber("1871172020");
    expect(mobile.formatValid).toBe(false);
    expect(mobile.status).toBe("REJECTED_MOBILE");

    const vid = validateAadhaarNumber("9181 8038 5562 3212");
    expect(vid.formatValid).toBe(false);
    expect(vid.status).toBe("REJECTED_VID");

    const enrol = validateAadhaarNumber("0000/00112/90265");
    expect(enrol.formatValid).toBe(false);
    expect(enrol.status).toBe("REJECTED_ENROLMENT");
  });

  it("preserves masked Aadhaar format without reconstructing digits", () => {
    const masked = validateAadhaarNumber("XXXX XXXX 4321");
    expect(masked.formatValid).toBe(true);
    expect(masked.status).toBe("MASKED_FORMAT");
    expect(masked.normalized).toBe("XXXX XXXX 4321");
  });

  it("requires multi-signal UIDAI/Aadhaar evidence before classifying as Aadhaar", () => {
    expect(classifyAadhaarEvidence("Random photo text 2341 2341 2346").isAadhaar).toBe(false);
    expect(classifyAadhaarEvidence("Government of India circular").isAadhaar).toBe(false);

    const multiSignalTamil = classifyAadhaarEvidence(
      "Unique Identification Authority of India\nஎனது ஆதார்\nGovernment of India"
    );
    expect(multiSignalTamil.isAadhaar).toBe(true);

    const multiSignalMarathi = classifyAadhaarEvidence(
      "भारत सरकार\nआपला आधार क्रमांक / Your Aadhaar No.\n2341 2341 2346"
    );
    expect(multiSignalMarathi.isAadhaar).toBe(true);
  });

  it("skips VID and mobile numbers when extracting Aadhaar number from OCR text", () => {
    const syntheticText = [
      "Unique Identification Authority of India",
      "Government of India",
      "Enrolment No: 0000/00112/90265",
      "Mobile: 9876543210",
      "VID : 9181 8038 5562 3212",
      "Your Aadhaar No: 2341 2341 2346",
    ].join("\n");

    const extracted = extractAadhaarNumberFromText(syntheticText);
    expect(extracted.value).toBe("2341 2341 2346");
    expect(extracted.validation?.formatValid).toBe(true);
  });

  it("detects Indic Unicode scripts for targeted multilingual OCR loading", () => {
    expect(detectIndicScripts("आपला आधार क्रमांक")).toEqual(expect.arrayContaining(["hin", "mar"]));
    expect(detectIndicScripts("எனது ஆதார்")).toContain("tam");
    expect(detectIndicScripts("Pure English text")).toEqual([]);
  });

  it("validateCase flags bogus 10-digit Aadhaar numbers as HIGH severity instead of PASS", async () => {
    const bogusOcr: OcrResult = {
      provider: "tesseract.js (eng)",
      rawText: "Unique Identification Authority of India\nGovernment of India",
      overallConfidence: 0.31,
      fields: [
        { fieldName: "DOCUMENT_NUMBER", fieldValue: "1871172020", confidence: 0.31, source: "ocr" },
        { fieldName: "ISSUING_AUTHORITY", fieldValue: "Unique Identification Authority of India (UIDAI)", confidence: 0.31, source: "ocr" },
      ],
    };

    const res = await validateCase({ ocr: bogusOcr, mrz: EMPTY_MRZ, docType: "aadhaar" });
    const docNumIssue = res.issues.find((i) => i.ruleCode === "doc_number_format");
    expect(docNumIssue?.severity).toBe("HIGH");
    expect(docNumIssue?.message).toMatch(/REJECTED_MOBILE|Invalid Aadhaar/i);
  });

  it("validateCase reports INSUFFICIENT_EVIDENCE when OCR extracts zero fields", async () => {
    const emptyOcr: OcrResult = {
      provider: "tesseract.js (eng)",
      rawText: "",
      overallConfidence: 0.37,
      fields: [],
    };
    const res = await validateCase({ ocr: emptyOcr, mrz: EMPTY_MRZ, docType: "id" });
    expect(res.status).toBe("INSUFFICIENT_EVIDENCE");
  });
});
