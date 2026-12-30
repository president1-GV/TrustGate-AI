/**
 * TrustGate AI — Strict Aadhaar Format, Verhoeff Checksum & Evidence Helpers
 *
 * NOTE: A Verhoeff checksum pass is strictly a FORMAT-INTEGRITY check.
 * It does NOT verify identity authenticity or confirm UIDAI database records.
 * Aadhaar is NOT proof of Indian citizenship or nationality.
 */

// Official Verhoeff dihedral group D5 tables (UIDAI Aadhaar format standard)
const VERHOEFF_D: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];

const VERHOEFF_P: readonly (readonly number[])[] = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

export function verhoeffValidate(rawDigits: string): boolean {
  const digits = rawDigits.replace(/\D/g, "");
  if (!/^\d{12}$/.test(digits)) return false;
  let c = 0;
  for (let i = 0; i < digits.length; i++) {
    const digit = digits.charCodeAt(digits.length - 1 - i) - 48;
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][digit]];
  }
  return c === 0;
}

export type AadhaarNumberStatus =
  | "VALID_FORMAT"
  | "MASKED_FORMAT"
  | "CHECKSUM_FAILED"
  | "REJECTED_VID"
  | "REJECTED_ENROLMENT"
  | "REJECTED_MOBILE"
  | "INVALID_FORMAT";

export interface AadhaarNumberValidation {
  status: AadhaarNumberStatus;
  normalized: string | null;
  reason: string;
  formatValid: boolean;
}

const MASKED_AADHAAR_RE = /^(?:[Xx\*•]{4})[\s\-]+(?:[Xx\*•]{4})[\s\-]+(\d{4})$/;

/**
 * Validates a candidate Aadhaar identifier without inventing or unmasking digits.
 */
export function validateAadhaarNumber(candidate: string | null | undefined): AadhaarNumberValidation {
  if (!candidate || typeof candidate !== "string") {
    return { status: "INVALID_FORMAT", normalized: null, reason: "Empty candidate.", formatValid: false };
  }

  const trimmed = candidate.trim();

  // Preserve masked Aadhaar (never reconstruct masked digits)
  const maskedMatch = trimmed.match(MASKED_AADHAAR_RE);
  if (maskedMatch) {
    return {
      status: "MASKED_FORMAT",
      normalized: `XXXX XXXX ${maskedMatch[1]}`,
      reason: "Masked Aadhaar format preserved (format-integrity check only; not identity authentication).",
      formatValid: true,
    };
  }

  // Reject enrolment ID patterns (XXXX/XXXXX/XXXXX or 14-digit)
  if (/^\d{4}\/\d{5}\/\d{5}$/.test(trimmed)) {
    return {
      status: "REJECTED_ENROLMENT",
      normalized: null,
      reason: "Enrolment number (14-digit format) is not an Aadhaar document number.",
      formatValid: false,
    };
  }

  const digits = trimmed.replace(/[\s\-]/g, "");
  if (!/^\d+$/.test(digits)) {
    return {
      status: "INVALID_FORMAT",
      normalized: null,
      reason: "Candidate contains non-digit characters.",
      formatValid: false,
    };
  }

  if (digits.length === 16) {
    return {
      status: "REJECTED_VID",
      normalized: null,
      reason: "16-digit Virtual ID (VID) must not be treated as the 12-digit Aadhaar number.",
      formatValid: false,
    };
  }

  if (digits.length === 14) {
    return {
      status: "REJECTED_ENROLMENT",
      normalized: null,
      reason: "14-digit enrolment identifier must not be treated as the 12-digit Aadhaar number.",
      formatValid: false,
    };
  }

  if (digits.length === 10) {
    return {
      status: "REJECTED_MOBILE",
      normalized: null,
      reason: "10-digit numeric sequence rejected (Aadhaar requires 12 digits; likely mobile number or OCR fragment).",
      formatValid: false,
    };
  }

  if (digits.length !== 12 || !/^[2-9]/.test(digits)) {
    return {
      status: "INVALID_FORMAT",
      normalized: null,
      reason: `Expected 12-digit Aadhaar starting with 2–9; received length ${digits.length}.`,
      formatValid: false,
    };
  }

  const formatted = digits.replace(/(\d{4})(\d{4})(\d{4})/, "$1 $2 $3");
  if (!verhoeffValidate(digits)) {
    return {
      status: "CHECKSUM_FAILED",
      normalized: formatted,
      reason: "12-digit format matches length, but Verhoeff checksum failed. Manual review required.",
      formatValid: false,
    };
  }

  return {
    status: "VALID_FORMAT",
    normalized: formatted,
    reason: "12-digit format and Verhoeff checksum passed (format integrity only — not UIDAI identity verification).",
    formatValid: true,
  };
}

export interface AadhaarEvidenceResult {
  isAadhaar: boolean;
  signalCount: number;
  signals: string[];
}

/**
 * Classifies whether OCR text contains strong multi-signal UIDAI / Aadhaar evidence.
 * Does NOT classify based on a single weak keyword or arbitrary 12-digit number.
 */
export function classifyAadhaarEvidence(rawText: string): AadhaarEvidenceResult {
  const text = rawText || "";
  const signals: string[] = [];

  if (/Unique\s+Identification\s+Authority(?:\s+of\s+India)?/i.test(text)) {
    signals.push("uidai_full_name");
  }
  if (/\bUIDAI\b/i.test(text)) {
    signals.push("uidai_acronym");
  }
  if (
    /\b(?:Aadhaar|Aadhar|Adhaar|Your\s+Aadhaar\s+No|Mera\s+Aadhaar|Meri\s+Pehchan)\b/i.test(text) ||
    /आधार|ஆதார்|ఆధార్|ಆಧಾರ್|ആധാർ|আধার|આધાર/u.test(text)
  ) {
    signals.push("aadhaar_keyword");
  }
  if (
    /Government\s+of\s+India|Govt\.?\s+of\s+India/i.test(text) ||
    /भारत\s*सरकार|இந்திய\s*அரசு/u.test(text)
  ) {
    signals.push("govt_of_india");
  }
  if (/\b(?:Enrolment\s+No\.?|Enrollment\s+No\.?|VID\s*:)\b/i.test(text)) {
    signals.push("aadhaar_auxiliary_label");
  }
  if (
    /\b[2-9]\d{3}[\s\-]\d{4}[\s\-]\d{4}\b/.test(text) ||
    /(?:[Xx\*•]{4})[\s\-]+(?:[Xx\*•]{4})[\s\-]+\d{4}/.test(text)
  ) {
    signals.push("aadhaar_number_pattern");
  }

  const hasAuthoritativeSignal =
    signals.includes("uidai_full_name") ||
    signals.includes("uidai_acronym") ||
    signals.includes("aadhaar_keyword");

  const isAadhaar = hasAuthoritativeSignal && signals.length >= 2;
  return { isAadhaar, signalCount: signals.length, signals };
}

/**
 * Extracts valid Aadhaar number candidates from OCR text while strictly skipping
 * VID lines (16 digits), enrolment IDs, mobile numbers, PIN codes, and dates.
 */
export function extractAadhaarNumberFromText(rawText: string): {
  value: string | null;
  validation: AadhaarNumberValidation | null;
  rejectedCandidates: Array<{ value: string; reason: string }>;
} {
  const lines = (rawText || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const rejectedCandidates: Array<{ value: string; reason: string }> = [];

  // Pass 1: Explicitly labeled Aadhaar number line (highest priority)
  for (const line of lines) {
    if (/\bVID\b/i.test(line)) continue;
    if (/Enrolment|Enrollment/i.test(line)) continue;
    const labeled = line.match(
      /(?:Your\s+Aadhaar\s+No\.?|Aadhaar\s+No\.?|UID\s*[:\-]?)\s*[:\-]?\s*([2-9]\d{3}[\s\-]?\d{4}[\s\-]?\d{4}|(?:[Xx\*•]{4})[\s\-]+(?:[Xx\*•]{4})[\s\-]+\d{4})/i
    );
    if (labeled) {
      const check = validateAadhaarNumber(labeled[1]);
      if (check.formatValid && check.normalized) {
        return { value: check.normalized, validation: check, rejectedCandidates };
      }
      rejectedCandidates.push({ value: labeled[1], reason: check.reason });
    }
  }

  // Pass 2: Unlabeled 12-digit grouped or masked Aadhaar (skip VID, Enrolment, Mobile, PIN lines)
  let checksumFailedFallback: { value: string; validation: AadhaarNumberValidation } | null = null;
  for (const line of lines) {
    if (/\bVID\b|Enrolment|Enrollment|Mobile|Phone|Mob|Tel|PIN\s*Code/i.test(line)) {
      const vidMatch = line.match(/\b\d{4}[\s\-]\d{4}[\s\-]\d{4}[\s\-]\d{4}\b/);
      if (vidMatch) {
        rejectedCandidates.push({
          value: vidMatch[0],
          reason: "16-digit VID excluded from Aadhaar document number extraction.",
        });
      }
      continue;
    }

    // Masked Aadhaar
    const masked = line.match(/(?:[Xx\*•]{4})[\s\-]+(?:[Xx\*•]{4})[\s\-]+\d{4}/);
    if (masked) {
      const check = validateAadhaarNumber(masked[0]);
      if (check.formatValid && check.normalized) {
        return { value: check.normalized, validation: check, rejectedCandidates };
      }
    }

    // Strip any 16-digit VID sequences from this line before scanning for 12-digit sequences
    const cleanedLine = line.replace(/\b\d{4}[\s\-]\d{4}[\s\-]\d{4}[\s\-]\d{4}\b/g, " ");

    const matches12 = cleanedLine.matchAll(/\b([2-9]\d{3}[\s\-]\d{4}[\s\-]\d{4}|[2-9]\d{11})\b/g);
    for (const m of matches12) {
      const check = validateAadhaarNumber(m[1]);
      if (check.formatValid && check.normalized) {
        return { value: check.normalized, validation: check, rejectedCandidates };
      }
      if (check.status === "CHECKSUM_FAILED" && !checksumFailedFallback && check.normalized) {
        checksumFailedFallback = { value: check.normalized, validation: check };
      }
      rejectedCandidates.push({ value: m[1], reason: check.reason });
    }
  }

  if (checksumFailedFallback) {
    return {
      value: null,
      validation: checksumFailedFallback.validation,
      rejectedCandidates,
    };
  }

  return { value: null, validation: null, rejectedCandidates };
}

/**
 * Detects Indic Unicode scripts present in text to drive targeted multilingual OCR loading.
 */
export function detectIndicScripts(text: string): string[] {
  const langs: string[] = [];
  if (/[\u0900-\u097F]/u.test(text)) langs.push("hin", "mar");
  if (/[\u0B80-\u0BFF]/u.test(text)) langs.push("tam");
  if (/[\u0C00-\u0C7F]/u.test(text)) langs.push("tel");
  if (/[\u0C80-\u0CFF]/u.test(text)) langs.push("kan");
  if (/[\u0D00-\u0D7F]/u.test(text)) langs.push("mal");
  if (/[\u0980-\u09FF]/u.test(text)) langs.push("ben");
  if (/[\u0A80-\u0AFF]/u.test(text)) langs.push("guj");
  return Array.from(new Set(langs));
}
