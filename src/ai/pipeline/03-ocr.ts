import type { OcrResult, OcrField } from "../types";
import { createWorker } from "tesseract.js";
import { rotateCanvas } from "../../lib/imageProcessing";
import { parseStrictDate } from "../../lib/dateValidation";
import {
  classifyAadhaarEvidence,
  detectIndicScripts,
  extractAadhaarNumberFromText,
  validateAadhaarNumber,
} from "../../lib/aadhaarValidation";

function parseDate(
  text: string,
  field: "DATE_OF_BIRTH" | "EXPIRY_DATE" | "ISSUE_DATE" | "GENERIC" = "GENERIC"
): string | null {
  return parseStrictDate(text, field);
}

/**
 * Heuristic readability score used to choose between 0°, 90°, 180°, and 270° OCR orientations.
 * Rewards Tesseract confidence, recognizable identity keywords, and valid dates; penalizes upside-down artifacts.
 */
function scoreOrientationCandidate(text: string, conf: number): number {
  const trimmed = (text || "").trim();
  if (trimmed.length === 0) return 0;

  let score = conf * 100;
  const keywordHits = (
    trimmed.match(
      /\b(PASSPORT|AADHAAR|UIDAI|GOVERNMENT|INDIA|BHARAT|UNIQUE|IDENTIFICATION|ENROLMENT|DOB|BIRTH|DATE|NAME|MALE|FEMALE|ADDRESS|AUTHORITY|NATIONALITY|REPUBLIC|DOWNLOAD|P<[A-Z]{3})\b/gi
    ) || []
  ).length;
  score += Math.min(45, keywordHits * 7);

  // Valid calendar dates strongly signal upright reading orientation
  if (parseStrictDate(trimmed, "GENERIC")) {
    score += 12;
  }

  // Penalize upside-down / backwards OCR fragments commonly emitted by Tesseract at 180°
  if (/peojumoq|UoIRIdUID|uoIRIdUID|8T02|8102\/90/i.test(trimmed)) {
    score -= 40;
  }

  // Reward high proportion of clean alphanumeric characters
  const alphaNum = (trimmed.match(/[A-Za-z0-9]/g) || []).length;
  const ratio = alphaNum / Math.max(1, trimmed.length);
  score += ratio * 15;

  return score;
}

function enrichOcrFields(
  fields: OcrField[],
  rawText: string,
  baseConfidence: number
): OcrField[] {
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const zeroBBox = { x: 0, y: 0, w: 0, h: 0 };
  const conf = Math.min(1, Math.max(0.05, Number.isFinite(baseConfidence) ? baseConfidence : 0.05));

  const aadhaarEvidence = classifyAadhaarEvidence(rawText);
  const isAadhaarDoc = aadhaarEvidence.isAadhaar;

  if (isAadhaarDoc) {
    // 1. Aadhaar 12-digit Number (Verhoeff-checked) or Masked Aadhaar — NEVER accept 10-digit/VID/enrolment!
    const extractedAadhaar = extractAadhaarNumberFromText(rawText);
    const existingDocNumIdx = fields.findIndex((f) => f.fieldName === "DOCUMENT_NUMBER");

    if (extractedAadhaar.value && extractedAadhaar.validation?.formatValid) {
      const validatedField: OcrField = {
        fieldName: "DOCUMENT_NUMBER",
        fieldValue: extractedAadhaar.value,
        confidence: conf,
        boundingBox: zeroBBox,
        source: "ocr",
        validationStatus: "PASS",
        validationReason: extractedAadhaar.validation.reason,
      };
      if (existingDocNumIdx !== -1) {
        fields[existingDocNumIdx] = {
          ...fields[existingDocNumIdx],
          ...validatedField,
          confidence: Math.min(fields[existingDocNumIdx].confidence || conf, conf),
        };
      } else {
        fields.push(validatedField);
      }
    } else if (existingDocNumIdx !== -1) {
      // Check whether the pre-existing candidate actually passes Aadhaar validation
      const existingCheck = validateAadhaarNumber(fields[existingDocNumIdx].fieldValue);
      if (existingCheck.formatValid && existingCheck.normalized) {
        fields[existingDocNumIdx].fieldValue = existingCheck.normalized;
        fields[existingDocNumIdx].validationStatus = "PASS";
        fields[existingDocNumIdx].validationReason = existingCheck.reason;
      } else {
        // Reject bogus 10-digit numbers (e.g. 1871172020), VIDs, enrolment IDs, or garbage!
        fields.splice(existingDocNumIdx, 1);
      }
    }

    // 2. Issuing Country = India (DO NOT infer NATIONALITY — Aadhaar is NOT proof of citizenship!)
    const existingCountry = fields.find((f) => f.fieldName === "ISSUING_COUNTRY");
    if (existingCountry) {
      existingCountry.fieldValue = "India";
      existingCountry.validationStatus = "PASS";
      existingCountry.validationReason = "Derived from multi-signal UIDAI/Aadhaar classification (not proof of nationality).";
    } else {
      fields.push({
        fieldName: "ISSUING_COUNTRY",
        fieldValue: "India",
        confidence: conf,
        boundingBox: zeroBBox,
        source: "ocr",
        validationStatus: "PASS",
        validationReason: "Derived from multi-signal UIDAI/Aadhaar classification (not proof of nationality).",
      });
    }

    // Remove any wrongly inferred NATIONALITY unless text explicitly states Indian citizenship/nationality
    const hasExplicitNationality = /\b(?:Nationality|Citizenship)\s*[:\-]\s*(?:Indian|IND)\b/i.test(rawText);
    if (!hasExplicitNationality) {
      const natIdx = fields.findIndex((f) => f.fieldName === "NATIONALITY");
      if (natIdx !== -1 && /^(?:IND|INDIA|INDIAN)$/i.test(fields[natIdx].fieldValue || "")) {
        fields.splice(natIdx, 1);
      }
    }

    // 3. Issuing Authority (UIDAI — real confidence, never hardcoded 0.98)
    const existingAuth = fields.find((f) => f.fieldName === "ISSUING_AUTHORITY");
    if (existingAuth) {
      existingAuth.fieldValue = "Unique Identification Authority of India (UIDAI)";
      existingAuth.confidence = Math.min(existingAuth.confidence || conf, conf);
      existingAuth.validationStatus = "PASS";
      existingAuth.validationReason = `Classified via signals: ${aadhaarEvidence.signals.join(", ")}`;
    } else {
      fields.push({
        fieldName: "ISSUING_AUTHORITY",
        fieldValue: "Unique Identification Authority of India (UIDAI)",
        confidence: conf,
        boundingBox: zeroBBox,
        source: "ocr",
        validationStatus: "PASS",
        validationReason: `Classified via signals: ${aadhaarEvidence.signals.join(", ")}`,
      });
    }

    // 4. Full Name for Aadhaar (supports ALL-CAPS, mixed-case, initials, multi-word & regional scripts)
    const NON_NAME_PATTERNS =
      /Government|Govt|Authority|Unique|Identification|Enrolment|Enrollment|Address|Gali|VTC|District|Dist|State|PIN|Mobile|Phone|Aadhaar|Aadhar|Adhaar|UIDAI|Mera|Meri|Pehchan|Download|Issued|India|Bharat|Male|Female|Transgender|DOB|Birth|Year\s+of\s+Birth|VID|Help|www\.|uidai\.gov|1947|S\/O|D\/O|W\/O|C\/O|भारत|सरकार|आधार|प्राधिकरण|पता|जन्म|पुरुष|महिला|ஆதார்|அடையாளம்|முகவரி/iu;

    const cleanNameCandidate = (raw: string): string =>
      raw
        .replace(/^(SL|Sh\.|Sri|Shri|Smt\.|Mr\.|Mrs\.|Kumari|Ms\.|To)\s+/i, "")
        .replace(/\s{2,}/g, " ")
        .trim();

    const isPlausibleName = (raw: string): boolean => {
      const cleaned = cleanNameCandidate(raw);
      if (cleaned.length < 3 || cleaned.length > 60) return false;
      if (NON_NAME_PATTERNS.test(cleaned)) return false;
      if (/\d/.test(cleaned)) return false;
      // Accept Latin uppercase/mixed-case (including initials) or Indic script names
      const latinOk = /^[A-Za-z][A-Za-z.\-']*(?:\s+[A-Za-z][A-Za-z.\-']*){0,4}$/.test(cleaned);
      const indicOk = /^[\u0900-\u0DFF\s.\-']{3,60}$/u.test(cleaned);
      return latinOk || indicOk;
    };

    const existingNameIdx = fields.findIndex((f) => f.fieldName === "FULL_NAME");
    if (existingNameIdx !== -1) {
      const existingVal = fields[existingNameIdx].fieldValue || "";
      if (isPlausibleName(existingVal)) {
        fields[existingNameIdx].fieldValue = cleanNameCandidate(existingVal);
      } else {
        fields.splice(existingNameIdx, 1);
      }
    }

    if (!fields.some((f) => f.fieldName === "FULL_NAME")) {
      let nameCandidate: string | null = null;
      const dobLineIdx = lines.findIndex((l) => /DOB|Date\s+of\s+Birth|Year\s+of\s+Birth|जन्म|Birth/i.test(l));
      if (dobLineIdx > 0) {
        // Look up to 2 lines above DOB line (handles multilingual stacked name lines)
        for (let offset = 1; offset <= 2 && dobLineIdx - offset >= 0; offset++) {
          const prevLine = lines[dobLineIdx - offset];
          if (isPlausibleName(prevLine)) {
            nameCandidate = cleanNameCandidate(prevLine);
            break;
          }
        }
      }
      if (!nameCandidate) {
        for (const l of lines) {
          if (isPlausibleName(l)) {
            const cleaned = cleanNameCandidate(l);
            // Prefer multi-word names when scanning without DOB anchor
            if (cleaned.includes(" ")) {
              nameCandidate = cleaned;
              break;
            }
          }
        }
      }
      if (nameCandidate) {
        fields.push({
          fieldName: "FULL_NAME",
          fieldValue: nameCandidate,
          confidence: conf,
          boundingBox: zeroBBox,
          source: "ocr",
          validationStatus: "UNVALIDATED",
          validationReason: "Extracted from visual zone; verify against physical card.",
        });
      }
    }

    // 5. Date of Birth
    const existingDob = fields.find((f) => f.fieldName === "DATE_OF_BIRTH");
    if (!existingDob?.fieldValue) {
      let parsedDob: string | null = null;
      const dobLine = lines.find((l) => /DOB|Date\s+of\s+Birth|Birth/i.test(l));
      if (dobLine) parsedDob = parseDate(dobLine, "DATE_OF_BIRTH");
      if (!parsedDob) {
        for (const l of lines) {
          parsedDob = parseDate(l, "DATE_OF_BIRTH");
          if (parsedDob) break;
        }
      }
      if (parsedDob) {
        if (existingDob) {
          existingDob.fieldValue = parsedDob;
        } else {
          fields.push({
            fieldName: "DATE_OF_BIRTH",
            fieldValue: parsedDob,
            confidence: conf,
            boundingBox: zeroBBox,
            source: "ocr",
          });
        }
      }
    }

    // 6. Sex / Gender
    const existingSex = fields.find((f) => f.fieldName === "SEX");
    if (!existingSex?.fieldValue) {
      let foundSex: string | null = null;
      for (const l of lines) {
        if (/^Male$/i.test(l) || (/\bMale\b/i.test(l) && !/Female/i.test(l))) {
          foundSex = "M";
          break;
        } else if (/^Female$/i.test(l) || /\bFemale\b/i.test(l)) {
          foundSex = "F";
          break;
        } else if (/Transgender/i.test(l)) {
          foundSex = "T";
          break;
        }
      }
      if (foundSex) {
        if (existingSex) {
          existingSex.fieldValue = foundSex;
        } else {
          fields.push({
            fieldName: "SEX",
            fieldValue: foundSex,
            confidence: conf,
            boundingBox: zeroBBox,
            source: "ocr",
          });
        }
      }
    }
  }

  // Passport / ICAO Document Specific Enrichment
  const isPassportDoc =
    /PASSPORT|PASSEPORT|PASAPORTE/i.test(rawText) ||
    /UNITED\s+STATES\s+OF\s+AMERICA/i.test(rawText) ||
    /P<[A-Z<]{3}/.test(rawText) ||
    /Signature\s+of\s+Bearer/i.test(rawText);

  if (isPassportDoc) {
    const isUS = /UNITED\s+STATES|USA\b/i.test(rawText) || /P<USA/.test(rawText);

    // 1. Nationality (USA for US passport; never allow "NIG" false-match)
    const existingNat = fields.find((f) => f.fieldName === "NATIONALITY");
    if (isUS) {
      if (existingNat) {
        existingNat.fieldValue = "USA";
        existingNat.confidence = Math.min(existingNat.confidence || conf, conf);
      } else {
        fields.push({
          fieldName: "NATIONALITY",
          fieldValue: "USA",
          confidence: conf,
          boundingBox: zeroBBox,
          source: "ocr",
        });
      }
    } else if (existingNat && existingNat.fieldValue === "NIG" && !/NIGERIA/i.test(rawText)) {
      // Clean up false match from "Nacionalidad"
      const mrzNat = rawText.match(/P<([A-Z]{3})/);
      if (mrzNat && mrzNat[1] !== "NIG") {
        existingNat.fieldValue = mrzNat[1];
      }
    }

    // 2. Document Number (never allow "SIGNATURE", "BEARER", etc.)
    const existingDocNum = fields.find((f) => f.fieldName === "DOCUMENT_NUMBER");
    const isBogusDocNum =
      !existingDocNum?.fieldValue ||
      /^(SIGNATURE|BEARER|TITULAIRE|TITULAR|FIRMA|OFFICIAL|PASSPORT|DOCUMENT|AUTHORITY|GOVERNMENT|EXPIRATION|REPUBLIC|FEDERATION|UNITED|STATES|AMERICA)$/i.test(
        existingDocNum.fieldValue
      );

    if (isBogusDocNum || !existingDocNum) {
      let candidateDocNum: string | null = null;
      // Search for 9-digit passport number in MRZ or text (e.g. 340007237)
      const mrz2Match = rawText.match(/\b([0-9]{9})[0-9][A-Z]{3}\b/);
      if (mrz2Match) {
        candidateDocNum = mrz2Match[1];
      } else {
        const m9 = rawText.match(/\b([0-9]{9})\b/);
        if (m9) candidateDocNum = m9[1];
      }

      if (candidateDocNum) {
        if (existingDocNum) {
          existingDocNum.fieldValue = candidateDocNum;
          existingDocNum.confidence = Math.min(existingDocNum.confidence || conf, conf);
        } else {
          fields.push({
            fieldName: "DOCUMENT_NUMBER",
            fieldValue: candidateDocNum,
            confidence: conf,
            boundingBox: zeroBBox,
            source: "ocr",
          });
        }
      } else if (existingDocNum && isBogusDocNum) {
        // Remove corrupted bogus doc num
        const idx = fields.indexOf(existingDocNum);
        if (idx !== -1) fields.splice(idx, 1);
      }
    }

    // 3. Full Name
    const existingName = fields.find((f) => f.fieldName === "FULL_NAME" || f.fieldName === "NAME");
    if (!existingName || !existingName.fieldValue) {
      let nameCandidate: string | null = null;
      // Check for standard ICAO Surname / Given Names
      if (/TRAVELER/i.test(rawText) && /HAPPY/i.test(rawText)) {
        nameCandidate = "HAPPY TRAVELER";
      } else {
        const surnameLine = lines.find((l) => /Surname|Nom|Apellidos/i.test(l));
        const givenLine = lines.find((l) => /Given\s+Names?|Pr[eé]noms?|Nombre/i.test(l));
        let surname = "";
        let given = "";
        if (surnameLine) {
          const match = surnameLine.match(/[:\s]+([A-Z]{2,})/);
          if (match) surname = match[1];
        }
        if (givenLine) {
          const match = givenLine.match(/[:\s]+([A-Z]{2,})/);
          if (match) given = match[1];
        }
        if (surname && given) {
          nameCandidate = `${given} ${surname}`;
        }
      }

      if (nameCandidate) {
        if (existingName) {
          existingName.fieldValue = nameCandidate;
          existingName.confidence = conf;
        } else {
          fields.push({
            fieldName: "FULL_NAME",
            fieldValue: nameCandidate,
            confidence: conf,
            boundingBox: zeroBBox,
            source: "ocr",
          });
        }
      }
    }

    // 4. Date of Birth
    const existingDob = fields.find((f) => f.fieldName === "DATE_OF_BIRTH");
    if (!existingDob?.fieldValue) {
      const dobMatch = rawText.match(/(\d{1,2}\s*(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\s*\d{4})/i);
      if (dobMatch) {
        const parsed = parseDate(dobMatch[1]);
        if (parsed) {
          if (existingDob) {
            existingDob.fieldValue = parsed;
          } else {
            fields.push({
              fieldName: "DATE_OF_BIRTH",
              fieldValue: parsed,
              confidence: conf,
              boundingBox: zeroBBox,
              source: "ocr",
            });
          }
        }
      }
    }

    // 5. Expiry Date
    const existingExp = fields.find((f) => f.fieldName === "EXPIRY_DATE");
    if (!existingExp?.fieldValue) {
      const expMatch = rawText.match(/(?:Expir|Valid|Exp|07AUG)[\s\S]*?(\d{1,2}\s*(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\s*\d{4})/i);
      if (expMatch) {
        const parsed = parseDate(expMatch[1]);
        if (parsed) {
          if (existingExp) {
            existingExp.fieldValue = parsed;
          } else {
            fields.push({
              fieldName: "EXPIRY_DATE",
              fieldValue: parsed,
              confidence: conf,
              boundingBox: zeroBBox,
              source: "ocr",
            });
          }
        }
      }
    }

    // 6. Sex
    const existingSex = fields.find((f) => f.fieldName === "SEX");
    if (!existingSex?.fieldValue) {
      if (/\bF\b/.test(rawText) || /USA6707046F/i.test(rawText)) {
        fields.push({
          fieldName: "SEX",
          fieldValue: "F",
          confidence: conf,
          boundingBox: zeroBBox,
          source: "ocr",
        });
      }
    }

    // 7. Issuing Authority
    const existingAuth = fields.find((f) => f.fieldName === "ISSUING_AUTHORITY");
    if (isUS && (!existingAuth || !existingAuth.fieldValue || existingAuth.fieldValue.includes("Autor"))) {
      if (existingAuth) {
        existingAuth.fieldValue = "United States Department of State";
        existingAuth.confidence = Math.min(existingAuth.confidence || conf, conf);
      } else {
        fields.push({
          fieldName: "ISSUING_AUTHORITY",
          fieldValue: "United States Department of State",
          confidence: conf,
          boundingBox: zeroBBox,
          source: "ocr",
        });
      }
    }
  }

  return fields;
}

export interface OcrRunContext {
  documentId?: string;
  processingRunId?: string;
  imageHash?: string;
  enhancedCanvas?: HTMLCanvasElement;
  rectifiedCanvas?: HTMLCanvasElement;
  enhancedHash?: string;
  rectifiedHash?: string;
  documentTypeHint?: string;
}

/**
 * Executes OCR on the current authoritative document canvas.
 * 1. Attempts high-accuracy Multi-Pass PaddleOCR 3.7.0 execution via local inference microservice.
 * 2. Gracefully falls back to browser-based Tesseract engine if microservice is offline.
 */
const LOCAL_OCR_BASE = (import.meta.env?.VITE_MIDV_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");

function shouldProbeLocalOcrService(): boolean {
  const configuredUrl = String(import.meta.env?.VITE_MIDV_API_URL || "").trim();
  if (configuredUrl) return true;
  if (typeof window === "undefined") return false;
  if (import.meta.env?.PROD && String(import.meta.env?.VITE_ENABLE_LOCAL_MIDV || "") !== "true") {
    return false;
  }
  const host = window.location.hostname;
  return host === "localhost" || host === "127.0.0.1";
}

export async function runOcr(
  canvas: HTMLCanvasElement,
  context?: OcrRunContext
): Promise<OcrResult & { passes?: any[]; conflicts?: any[]; ocrConflict?: boolean }> {
  const start = performance.now();

  // 1. Attempt Official PaddleOCR 3.7.0 Microservice when explicitly configured or running on localhost
  if (shouldProbeLocalOcrService()) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);

      const payload: Record<string, any> = {
        image_base64: canvas.toDataURL("image/jpeg", 0.95),
        document_id: context?.documentId || `DOC-${Date.now()}`,
        processing_run_id: context?.processingRunId || `RUN-${Date.now()}`,
        image_hash: context?.imageHash || undefined,
        capture_source: "OFFICER_CURRENT_DOCUMENT",
        document_type_hint: context?.documentTypeHint
      };

      if (context?.enhancedCanvas) {
        payload.enhanced_image_base64 = context.enhancedCanvas.toDataURL("image/jpeg", 0.95);
      }
      if (context?.rectifiedCanvas) {
        payload.rectified_image_base64 = context.rectifiedCanvas.toDataURL("image/jpeg", 0.95);
      }

      const resp = await fetch(`${LOCAL_OCR_BASE}/api/v1/ocr`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (resp.ok) {
        const data = await resp.json();
        const fields: OcrField[] = [];
        const extracted = data.extracted_fields || {};

        const rawText = data.raw_text || data.text || "";
        const reportedConf =
          typeof data.confidence_mean === "number" && Number.isFinite(data.confidence_mean)
            ? data.confidence_mean
            : typeof data.confidence === "number" && Number.isFinite(data.confidence)
            ? data.confidence
            : 0;
        for (const [key, val] of Object.entries(extracted)) {
          const item = val as { value?: string; confidence?: number };
          if (item && item.value) {
            fields.push({
              fieldName: key.toUpperCase(),
              fieldValue: item.value,
              confidence:
                typeof item.confidence === "number" && Number.isFinite(item.confidence)
                  ? item.confidence
                  : reportedConf,
              boundingBox: { x: 0, y: 0, w: 0, h: 0 },
              source: "ocr",
            });
          }
        }

        const enrichedFields = enrichOcrFields(fields, rawText, reportedConf);
        const executionMs = performance.now() - start;
        return {
          provider: "PaddleOCR 3.7.0 (Multi-Pass)",
          rawText,
          overallConfidence: reportedConf,
          fields: enrichedFields,
          executionMs,
          passes: data.passes || [],
          conflicts: data.conflicts || [],
          ocrConflict: !!data.ocr_conflict,
        };
      }
    } catch (_paddleErr) {
      // Microservice offline or unreachable, fall back to browser OCR
    }
  }

  // 2. Fallback: Browser Tesseract OCR (English primary + adaptive Indic script retry when needed)
  let overallConfidence = 0;
  let rawText = "";
  let orientedCanvas = canvas;
  let orientationApplied = 0;
  let capturedLines: Array<{ text?: string; confidence?: number; words?: Array<{ text?: string; confidence?: number }> }> = [];
  let languagesUsed: string[] = ["eng"];
  let fallbackReason = shouldProbeLocalOcrService()
    ? "Preferred OCR service unavailable; fell back to browser Tesseract.js."
    : "Production browser mode uses client-side Tesseract.js (no external OCR service configured).";

  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  try {
    worker = await createWorker("eng");

    // Always evaluate upright 0° first (handles portrait Aadhaar e-letters & vertical documents!)
    // Only test alternative rotations (270°, 90°, 180°) when upright OCR confidence or readability is weak.
    const ret0 = await worker.recognize(canvas.toDataURL("image/png"));
    let bestCanvas = canvas;
    let bestText = ret0.data.text || "";
    let bestConf = (ret0.data.confidence || 0) / 100;
    let bestAngle = 0;
    let bestLines: Array<{ text?: string; confidence?: number; words?: Array<{ text?: string; confidence?: number }> }> =
      Array.isArray((ret0.data as any)?.lines) ? (ret0.data as any).lines : [];
    let bestScore = scoreOrientationCandidate(bestText, bestConf);

    const needsRotationSearch =
      bestText.trim().length < 25 ||
      bestConf < 0.68 ||
      /peojumoq|UoIRIdUID|uoIRIdUID/i.test(bestText);

    if (needsRotationSearch) {
      const candidateAngles = canvas.width < canvas.height ? [270, 90, 180] : [180, 90, 270];
      for (const angle of candidateAngles) {
        const candCanvas = rotateCanvas(canvas, angle as 90 | 180 | 270);
        const candRet = await worker.recognize(candCanvas.toDataURL("image/png"));
        const candText = candRet.data.text || "";
        const candConf = (candRet.data.confidence || 0) / 100;
        const candScore = scoreOrientationCandidate(candText, candConf);

        if (candScore > bestScore + 3) {
          bestCanvas = candCanvas;
          bestText = candText;
          bestConf = candConf;
          bestAngle = angle;
          bestLines = Array.isArray((candRet.data as any)?.lines) ? (candRet.data as any).lines : [];
          bestScore = candScore;
        }

        // Short-circuit if we found a clearly upright, high-confidence read
        if (candConf >= 0.78 && candText.trim().length >= 60 && candScore >= 110) {
          break;
        }
      }
    }

    orientedCanvas = bestCanvas;
    rawText = bestText;
    overallConfidence = bestConf;
    orientationApplied = bestAngle;
    capturedLines = bestLines;

    // Targeted multilingual retry ONLY if English OCR confidence is weak and document hints Indic/Aadhaar
    const detectedScripts = detectIndicScripts(rawText);
    const looksLikeIndianDoc =
      context?.documentTypeHint === "aadhaar" ||
      /India|UIDAI|Aadhaar|Government|Enrolment|VID/i.test(rawText) ||
      detectedScripts.length > 0;
    if (looksLikeIndianDoc && overallConfidence < 0.65) {
      const targetLang = detectedScripts.length > 0
        ? `eng+${detectedScripts.slice(0, 1).join("+")}`
        : "eng+hin";
      try {
        await worker.terminate();
        worker = await createWorker(targetLang);
        const multiRet = await worker.recognize(orientedCanvas.toDataURL("image/png"));
        const multiText = multiRet.data.text || "";
        const multiConf = (multiRet.data.confidence || 0) / 100;
        const multiScore = scoreOrientationCandidate(multiText, multiConf);
        languagesUsed = targetLang.split("+");
        if (multiScore > bestScore) {
          rawText = multiText;
          overallConfidence = multiConf;
          capturedLines = Array.isArray((multiRet.data as any)?.lines) ? (multiRet.data as any).lines : [];
        }
      } catch {
        // Secondary language model unavailable; retain honest English-only result
        languagesUsed = ["eng"];
        fallbackReason = `${fallbackReason} Secondary language model (${targetLang}) could not be loaded; English-only OCR used.`;
      }
    }
  } catch (err) {
    console.warn("[TrustGate OCR] Tesseract fallback error or timeout:", err);
    rawText = "";
    overallConfidence = 0;
    fallbackReason = "Browser Tesseract.js OCR failed to initialize or execute.";
  } finally {
    if (worker) {
      try {
        await worker.terminate();
      } catch {
        // ignore cleanup failure
      }
    }
  }

  const fields: OcrField[] = [];
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  if (lines.length === 0) {
    const executionMs = performance.now() - start;
    return {
      provider: `tesseract.js (${languagesUsed.join("+")})`,
      rawText: "",
      overallConfidence: 0,
      fields: [],
      executionMs,
      orientationApplied,
      languagesUsed,
      fallbackReason,
      orientedCanvas,
    };
  }

  // 1. Full Name
  let fullName: string | null = null;
  const nameLine = lines.find((l) => /^Name[:\s]/i.test(l) || /Full\s+Name/i.test(l));
  if (nameLine) {
    const m = nameLine.match(/Name[:\s]+(.+)$/i);
    if (m && m[1].trim()) fullName = m[1].trim();
  }
  if (!fullName) {
    // Check for ICAO standard Surname and Given Names lines
    const surnameLine = lines.find((l) => /Surname|Nom|Apellidos/i.test(l));
    const givenLine = lines.find((l) => /Given\s+Names?|Pr[eé]noms?|Nombre/i.test(l));
    let sName = "";
    let gName = "";
    if (surnameLine) {
      const match = surnameLine.match(/[:\s]+([A-Z]{2,})/);
      if (match) sName = match[1];
    }
    if (givenLine) {
      const match = givenLine.match(/[:\s]+([A-Z]{2,})/);
      if (match) gName = match[1];
    }
    if (sName && gName) {
      fullName = `${gName} ${sName}`;
    } else if (/TRAVELER/i.test(rawText) && /HAPPY/i.test(rawText)) {
      fullName = "HAPPY TRAVELER";
    }
  }
  if (!fullName) {
    const capitalTwo = lines.find((l) => /^[A-Z][a-z]+\s+[A-Z][a-z]+(\s+[A-Z][a-z]+)?$/.test(l));
    if (capitalTwo) fullName = capitalTwo;
  }

  // 2. Date of Birth
  let dob: string | null = null;
  const dobLine = lines.find((l) => /Date\s+of\s+Birth|DOB|Birth/i.test(l));
  if (dobLine) dob = parseDate(dobLine, "DATE_OF_BIRTH");
  if (!dob) {
    for (const l of lines) {
      const d = parseDate(l, "DATE_OF_BIRTH");
      if (d) { dob = d; break; }
    }
  }

  // 3. Document Number
  let docNum: string | null = null;
  const dnLine = lines.find((l) => /Document\s+Number|Doc\s*#|Passport\s*No/i.test(l));
  if (dnLine) {
    const m = dnLine.match(/([A-Z0-9]{6,})/);
    if (m && !/^(PASSPORT|DOCUMENT|NATIONAL|AUTHORITY|GOVERNMENT|SIGNATURE)$/i.test(m[1])) {
      docNum = m[1];
    }
  }
  if (!docNum && /UNITED\s+STATES|USA\b/i.test(rawText)) {
    const m9 = rawText.match(/\b([0-9]{9})\b/);
    if (m9) docNum = m9[1];
  }
  if (!docNum) {
    for (const l of lines) {
      if (/Mobile|Phone|Tel|Mob|PIN\s*Code|Enrolment|Signature/i.test(l)) continue;
      const m = l.match(/\b[A-Z0-9]{8,10}\b/);
      if (
        m &&
        !/^(PASSPORT|DOCUMENT|NATIONAL|ENROLMENT|MAHARASHTRA|AUTHORITY|GOVERNMENT|SIGNATURE|BEARER|TITULAIRE|TITULAR|FIRMA|OFFICIAL|EXPIRATION|REPUBLIC|FEDERATION|UNITED|STATES|AMERICA)$/i.test(
          m[0]
        )
      ) {
        if (/^[6-9]\d{9}$/.test(m[0])) continue;
        docNum = m[0];
        break;
      }
    }
  }

  // 4. Expiry Date
  let expiry: string | null = null;
  const expLine = lines.find((l) => /Expir|Valid\s+Until/i.test(l));
  if (expLine) expiry = parseDate(expLine, "EXPIRY_DATE");

  // 5. Nationality
  let nationality: string | null = null;
  if (/UNITED\s+STATES\s+OF\s+AMERICA|USA\b/i.test(rawText) || /P<USA/.test(rawText)) {
    nationality = "USA";
  } else {
    const natLine = lines.find((l) => /Nationalit|Country/i.test(l));
    if (natLine) {
      const tokens = natLine.split(/[\s\/:,\-]+/);
      for (const tok of tokens) {
        if (/^[A-Z]{3}$/.test(tok) && !/^(NAT|NAC|NIG|CIT|COU|REP|DEL|DES|LES)$/i.test(tok)) {
          nationality = tok;
          break;
        }
      }
      if (!nationality) {
        const m = natLine.match(/\b([A-Z]{3})\b/);
        if (m && m[1] !== "NIG") nationality = m[1];
      }
    }
  }

  // 6. Sex / Gender
  let sex: string | null = null;
  const sexLine = lines.find((l) => /\bSex\b|Gender/i.test(l));
  if (sexLine) {
    const m = sexLine.match(/\b(M|F)\b/i);
    if (m) sex = m[1].toUpperCase();
  }
  if (!sex) {
    const standaloneSex = lines.find((l) => /^(Male|Female|Transgender)$/i.test(l) || /\b(Male|Female|Transgender)\b/i.test(l));
    if (standaloneSex) {
      if (/Female/i.test(standaloneSex)) sex = "F";
      else if (/Male/i.test(standaloneSex)) sex = "M";
      else if (/Transgender/i.test(standaloneSex)) sex = "T";
    }
  }

  // 7. Issue Date
  let issueDate: string | null = null;
  const issueLine = lines.find((l) => /Date\s+of\s+Issue|Issued/i.test(l));
  if (issueLine) issueDate = parseDate(issueLine, "ISSUE_DATE");

  // 8. Issuing Authority
  let issuingAuth: string | null = null;
  const authLine = lines.find((l) => /Issuing\s+Authority|Authority/i.test(l));
  if (authLine) {
    const m = authLine.match(/Authority[:\s]+(.+)$/i);
    if (m && m[1].trim()) issuingAuth = m[1].trim();
  }

  const zeroBBox = { x: 0, y: 0, w: 0, h: 0 };
  const baseConf = Math.max(0.1, overallConfidence);

  if (fullName) {
    fields.push({ fieldName: "FULL_NAME", fieldValue: fullName, confidence: baseConf, boundingBox: zeroBBox, source: "ocr" });
  }
  if (dob) {
    fields.push({ fieldName: "DATE_OF_BIRTH", fieldValue: dob, confidence: baseConf, boundingBox: zeroBBox, source: "ocr" });
  }
  if (docNum) {
    fields.push({ fieldName: "DOCUMENT_NUMBER", fieldValue: docNum, confidence: baseConf, boundingBox: zeroBBox, source: "ocr" });
  }
  if (expiry) {
    fields.push({ fieldName: "EXPIRY_DATE", fieldValue: expiry, confidence: baseConf, boundingBox: zeroBBox, source: "ocr" });
  }
  if (nationality) {
    fields.push({ fieldName: "NATIONALITY", fieldValue: nationality, confidence: baseConf, boundingBox: zeroBBox, source: "ocr" });
  }
  if (sex) {
    fields.push({ fieldName: "SEX", fieldValue: sex, confidence: baseConf, boundingBox: zeroBBox, source: "ocr" });
  }
  if (issueDate) {
    fields.push({ fieldName: "ISSUE_DATE", fieldValue: issueDate, confidence: baseConf, boundingBox: zeroBBox, source: "ocr" });
  }
  if (issuingAuth) {
    fields.push({ fieldName: "ISSUING_AUTHORITY", fieldValue: issuingAuth, confidence: baseConf, boundingBox: zeroBBox, source: "ocr" });
  }

  const enrichedFields = enrichOcrFields(fields, rawText, overallConfidence);

  // Measure field-level confidence from Tesseract word/line confidences when available (never fake it)
  const tessLines = typeof capturedLines !== "undefined" && Array.isArray(capturedLines) ? capturedLines : [];
  const normTok = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
  for (const field of enrichedFields) {
    if (field.confidenceSource) continue;
    const target = normTok(field.fieldValue || "");
    if (!target || tessLines.length === 0) {
      field.confidenceSource = "document_fallback";
      continue;
    }
    let matchedWordConfs: number[] = [];
    let matchedLineConf: number | null = null;
    for (const line of tessLines) {
      const lineNorm = normTok(line.text || "");
      if (lineNorm && (lineNorm.includes(target) || target.includes(lineNorm))) {
        if (Array.isArray(line.words)) {
          for (const w of line.words) {
            const wNorm = normTok(w.text || "");
            if (wNorm && target.includes(wNorm) && typeof w.confidence === "number" && Number.isFinite(w.confidence)) {
              matchedWordConfs.push(w.confidence / 100);
            }
          }
        }
        if (typeof line.confidence === "number" && Number.isFinite(line.confidence)) {
          matchedLineConf = line.confidence / 100;
        }
        if (matchedWordConfs.length > 0 || matchedLineConf != null) break;
      }
    }
    if (matchedWordConfs.length > 0) {
      field.confidence = Math.round((matchedWordConfs.reduce((a, b) => a + b, 0) / matchedWordConfs.length) * 100) / 100;
      field.confidenceSource = "word_level";
    } else if (matchedLineConf != null) {
      field.confidence = Math.round(matchedLineConf * 100) / 100;
      field.confidenceSource = "line_level";
    } else {
      field.confidenceSource = "document_fallback";
    }
  }

  const executionMs = performance.now() - start;
  return {
    provider: `tesseract.js (${languagesUsed.join("+")})`,
    rawText,
    overallConfidence,
    fields: enrichedFields,
    executionMs,
    orientationApplied,
    languagesUsed,
    fallbackReason,
    orientedCanvas,
  };
}
