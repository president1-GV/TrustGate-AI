import type {
  DocDetectResult,
  FaceResult,
  IdentityConsistencyResult,
  ImageQualityResult,
  MrzResult,
  OcrResult,
  RiskFactor,
  RiskPolicyOverride,
  RiskResult,
  TamperingResult,
  ValidationResult,
} from "../types";
import { classifyAadhaarEvidence } from "../../lib/aadhaarValidation";

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

// Provisional uncalibrated heuristic weights (sum = 1.39; normalized to 100% for reporting)
const PROVISIONAL_WEIGHTS = {
  imageQuality: 0.10,
  docDetectConf: 0.12,
  ocrConf: 0.14,
  mrzValid: 0.20,
  expiryValid: 0.15,
  tamperingProb: 0.30,
  faceQuality: 0.08,
  faceSimilarity: 0.12,
  identityScore: 0.18,
} as const;

// Provisional similarity threshold for luminance NCC proxy (not calibrated against a production neural face model)
const PROVISIONAL_FACE_MISMATCH_THRESHOLD = 60;

export async function computeRisk(input: {
  imageQuality: ImageQualityResult;
  docDetect: DocDetectResult;
  ocr: OcrResult;
  mrz: MrzResult;
  validation: ValidationResult;
  tampering: TamperingResult;
  face: FaceResult;
  identity: IdentityConsistencyResult;
}): Promise<RiskResult> {
  const { imageQuality, docDetect, ocr, mrz, validation, tampering, face, identity } = input;

  // Require reliable multi-signal Aadhaar evidence (do NOT bypass MRZ from broad NATIONALITY="IND" + 4 digits)
  const aadhaarEvidence = classifyAadhaarEvidence(ocr.rawText || "");
  const isAadhaar = docDetect.documentType === "aadhaar" || aadhaarEvidence.isAadhaar;
  const isNonMrz = isAadhaar || mrz.applicability === "NOT_APPLICABLE";

  const mrzValid = isNonMrz
    ? 100
    : mrz.present && mrz.compositeValid
      ? 100
      : mrz.present
        ? 40
        : 0;

  const notExpiredIssue = validation.issues.find((i) => i.ruleCode === "not_expired");
  const expiryValid = isNonMrz
    ? 100
    : !notExpiredIssue || notExpiredIssue.severity === "PASS"
      ? 100
      : notExpiredIssue.severity === "CRITICAL"
        ? 0
        : 50;

  const components = {
    imageQuality: clamp(imageQuality.score, 0, 100),
    docDetectConf: clamp(docDetect.confidence * 100, 0, 100),
    ocrConf: clamp(ocr.overallConfidence * 100, 0, 100),
    mrzValid,
    expiryValid,
    tamperingProb: clamp(tampering.probability, 0, 100),
    faceQuality: face.detected ? clamp(face.quality ?? 0, 0, 100) : 0,
    faceSimilarity: face.detected ? clamp(face.similarity ?? 0, 0, 100) : 0,
    identityScore: clamp(identity.score, 0, 100),
  };

  const w = PROVISIONAL_WEIGHTS;
  const totalWeight =
    w.imageQuality +
    w.docDetectConf +
    w.ocrConf +
    w.mrzValid +
    w.expiryValid +
    w.tamperingProb +
    w.faceQuality +
    w.faceSimilarity +
    w.identityScore;

  const faceSimRisk =
    face.detected && face.similarity != null ? 100 - components.faceSimilarity : face.detected ? 20 : 50;

  const contrib = {
    imageQuality: (w.imageQuality / totalWeight) * (100 - components.imageQuality),
    docDetectConf: (w.docDetectConf / totalWeight) * (100 - components.docDetectConf),
    ocrConf: (w.ocrConf / totalWeight) * (100 - components.ocrConf),
    mrzValid: (w.mrzValid / totalWeight) * (100 - components.mrzValid),
    expiryValid: (w.expiryValid / totalWeight) * (100 - components.expiryValid),
    tamperingProb: (w.tamperingProb / totalWeight) * components.tamperingProb,
    faceQuality: (w.faceQuality / totalWeight) * (100 - components.faceQuality),
    faceSimilarity: (w.faceSimilarity / totalWeight) * faceSimRisk,
    identityScore: (w.identityScore / totalWeight) * (100 - components.identityScore),
  };

  const baseWeightedScore = clamp(
    contrib.imageQuality +
      contrib.docDetectConf +
      contrib.ocrConf +
      contrib.mrzValid +
      contrib.expiryValid +
      contrib.tamperingProb +
      contrib.faceQuality +
      contrib.faceSimilarity +
      contrib.identityScore,
    0,
    100
  );

  // Track evidence completeness separately from numerical risk score
  const missingChecks: string[] = [];
  let completedChecks = 0;
  const totalChecks = 6;

  if (imageQuality.score > 0) completedChecks++;
  else missingChecks.push("image_quality");

  if (docDetect.documentType !== "unknown" && docDetect.confidence >= 0.4) completedChecks++;
  else missingChecks.push("document_classification");

  if (ocr.fields.length > 0 && ocr.overallConfidence >= 0.5) completedChecks++;
  else missingChecks.push("ocr_extraction");

  if (isNonMrz || mrz.present) completedChecks++;
  else missingChecks.push("mrz_check");

  if (tampering.verdict !== "NOT_EVALUATED") completedChecks++;
  else missingChecks.push("tampering_ela");

  if (face.detected && face.similarity != null) completedChecks++;
  else missingChecks.push(face.detected ? "live_face_comparison" : "portrait_detection");

  // External authoritative verification (UIDAI / government DB) is always listed as unavailable in client pipeline
  missingChecks.push("authorized_external_identity_registry");

  const evidenceCompleteness = Math.round((completedChecks / totalChecks) * 100);

  // Evaluate policy overrides explicitly (separate from weighted base score)
  let rawScore = baseWeightedScore;
  const policyOverrides: RiskPolicyOverride[] = [];
  const applyOverride = (code: string, nextScore: number, reason: string) => {
    const roundedPrev = Math.round(rawScore);
    const roundedNext = Math.round(clamp(nextScore, 0, 100));
    if (roundedNext !== roundedPrev) {
      policyOverrides.push({ code, previousScore: roundedPrev, newScore: roundedNext, reason });
    }
    rawScore = nextScore;
  };

  const isBiometricMismatch =
    face.identityMatchStatus === "MISMATCH" ||
    face.resultLabel === "MISMATCH" ||
    (face.similarity != null && face.similarity < PROVISIONAL_FACE_MISMATCH_THRESHOLD);

  if (isBiometricMismatch) {
    applyOverride(
      "biometric_mismatch_floor",
      Math.max(rawScore, 78),
      `Provisional mismatch threshold (<${PROVISIONAL_FACE_MISMATCH_THRESHOLD}% similarity on luminance proxy) triggered escalation floor.`
    );
  }

  if ((docDetect.documentType === "unknown" && !isAadhaar) || (!isAadhaar && docDetect.confidence < 0.4)) {
    applyOverride(
      "unknown_document_floor",
      Math.max(rawScore, 88),
      "Document could not be classified into a supported credential format with reliable confidence."
    );
  }

  const insufficientExtraction =
    validation.status === "INSUFFICIENT_EVIDENCE" ||
    ocr.fields.length === 0 ||
    (ocr.overallConfidence < 0.5 && ocr.fields.length <= 1);

  const appliedMissingMrzFaceFloor = !mrz.present && !face.detected && !isNonMrz && !insufficientExtraction;
  if (appliedMissingMrzFaceFloor) {
    applyOverride(
      "mrz_and_portrait_absent_floor",
      Math.max(rawScore, 90),
      "Neither MRZ nor facial portrait was detected on an MRZ-applicable credential despite readable OCR."
    );
  }

  if (validation.summaryCritical > 0 && validation.status !== "INSUFFICIENT_EVIDENCE") {
    applyOverride(
      "critical_validation_floor",
      Math.max(rawScore, 85),
      `${validation.summaryCritical} critical validation rule failure(s) detected.`
    );
  } else if (insufficientExtraction && !isBiometricMismatch) {
    if (rawScore > 58) {
      applyOverride(
        "insufficient_evidence_cap",
        58,
        "OCR yielded insufficient or low-confidence text; capped triage score to avoid asserting fraud from unreadable evidence. Manual review remains mandatory."
      );
    } else {
      policyOverrides.push({
        code: "insufficient_evidence_cap",
        previousScore: Math.round(rawScore),
        newScore: Math.round(rawScore),
        reason:
          "OCR yielded insufficient or low-confidence text; numeric score not escalated to fraud floor. Manual review remains mandatory.",
      });
    }
  }

  const round1 = (n: number) => Math.round(n * 10) / 10;
  const factors: RiskFactor[] = [
    {
      code: "image_quality",
      weight: round1((w.imageQuality / totalWeight) * 100),
      rawWeight: w.imageQuality * 100,
      contribution: round1(contrib.imageQuality),
      explanation: `Image quality ${components.imageQuality.toFixed(0)}/100 (provisional normalized weight ${round1((w.imageQuality / totalWeight) * 100)}%).`,
    },
    {
      code: "doc_detect",
      weight: round1((w.docDetectConf / totalWeight) * 100),
      rawWeight: w.docDetectConf * 100,
      contribution: round1(contrib.docDetectConf),
      explanation:
        docDetect.documentType === "unknown" && !isAadhaar
          ? `Document classifier failed to identify standard credential (${components.docDetectConf.toFixed(0)}% confidence).`
          : `Document classifier ${components.docDetectConf.toFixed(0)}% — type="${isAadhaar ? "aadhaar" : docDetect.documentType}".`,
    },
    {
      code: "ocr_confidence",
      weight: round1((w.ocrConf / totalWeight) * 100),
      rawWeight: w.ocrConf * 100,
      contribution: round1(contrib.ocrConf),
      explanation:
        ocr.fields.length > 0
          ? `OCR confidence ${components.ocrConf.toFixed(0)}% — ${ocr.fields.length} field(s) extracted (not a fraud probability).`
          : "No visual text fields identified by OCR engine.",
    },
    {
      code: "mrz_validity",
      weight: round1((w.mrzValid / totalWeight) * 100),
      rawWeight: w.mrzValid * 100,
      contribution: round1(contrib.mrzValid),
      explanation: isNonMrz
        ? "MRZ not applicable for classified non-MRZ credential profile."
        : mrz.present
          ? mrz.compositeValid
            ? `MRZ composite checksum valid (${mrz.format || "ICAO"}).`
            : "MRZ present but failed checksum verification."
          : "No Machine Readable Zone (MRZ) detected on MRZ-applicable credential.",
    },
    {
      code: "expiry_status",
      weight: round1((w.expiryValid / totalWeight) * 100),
      rawWeight: w.expiryValid * 100,
      contribution: round1(contrib.expiryValid),
      explanation: isAadhaar
        ? "Aadhaar has no expiration date (permanent credential format)."
        : notExpiredIssue?.message || "Expiry date not evaluated.",
    },
    {
      code: "tampering_risk",
      weight: round1((w.tamperingProb / totalWeight) * 100),
      rawWeight: w.tamperingProb * 100,
      contribution: round1(contrib.tamperingProb),
      explanation:
        tampering.regions.length > 0
          ? `ELA tampering signal ${components.tamperingProb.toFixed(0)}% — ${tampering.severity} severity (${tampering.regions.length} region(s)).`
          : tampering.verdict === "NOT_EVALUATED"
            ? "Forensic ELA not evaluated on input."
            : "ELA found no JPEG grid anomalies (does not establish physical authenticity).",
    },
    {
      code: "face_analysis",
      weight: round1(((w.faceQuality + w.faceSimilarity) / totalWeight) * 100),
      rawWeight: (w.faceQuality + w.faceSimilarity) * 100,
      contribution: round1(contrib.faceQuality + contrib.faceSimilarity),
      explanation: isBiometricMismatch
        ? `Biometric mismatch flagged on provisional threshold (<${PROVISIONAL_FACE_MISMATCH_THRESHOLD}% similarity; ${face.similarity != null ? `${face.similarity}%` : "mismatch"}).`
        : face.detected && face.similarity != null
          ? `Face comparison similarity ${face.similarity}% (provisional proxy threshold), portrait quality ${components.faceQuality.toFixed(0)}/100.`
          : face.detected
            ? `Portrait quality ${components.faceQuality.toFixed(0)}/100 (live reference comparison unavailable).`
            : "No facial portrait detected in document image.",
    },
    {
      code: "identity_consistency",
      weight: round1((w.identityScore / totalWeight) * 100),
      rawWeight: w.identityScore * 100,
      contribution: round1(contrib.identityScore),
      explanation: `Cross-field consistency score ${components.identityScore.toFixed(0)}/100 across ${identity.perField?.length ?? 0} assertions.`,
    },
  ];

  // Append explicit policy overrides as auditable factor entries (weight 0)
  for (const ov of policyOverrides) {
    factors.push({
      code: ov.code,
      weight: 0,
      contribution: ov.newScore - ov.previousScore,
      explanation: `${ov.reason} (${ov.previousScore} → ${ov.newScore})`,
      isOverride: true,
    });
  }

  let level: RiskResult["level"];
  if (rawScore < 30) level = "LOW";
  else if (rawScore < 70) level = "MEDIUM";
  else level = "HIGH";

  // Separate mandatory human review from numeric risk score!
  const hasCriticalValidation = validation.summaryCritical > 0;
  const hasHighValidation = validation.summaryHigh > 0;
  const reviewRequired =
    insufficientExtraction ||
    isBiometricMismatch ||
    hasCriticalValidation ||
    hasHighValidation ||
    docDetect.documentType === "unknown" ||
    evidenceCompleteness < 80 ||
    level !== "LOW";

  const verificationStatus: RiskResult["verificationStatus"] = isBiometricMismatch
    ? "BIOMETRIC_MISMATCH"
    : hasCriticalValidation
      ? "CONFLICT"
      : insufficientExtraction
        ? "INCONCLUSIVE"
        : ocr.fields.some((f) => f.validationStatus === "PASS" || f.validationStatus === "FORMAT_VALID")
          ? "FORMAT_CHECKED"
          : "UNVERIFIED";

  const decisionStatus: RiskResult["decisionStatus"] =
    isBiometricMismatch || level === "HIGH"
      ? "ESCALATE"
      : insufficientExtraction || reviewRequired
        ? level === "MEDIUM"
          ? "SECONDARY_VERIFICATION"
          : "REVIEW_REQUIRED"
        : "PROVISIONAL_LOW_RISK";

  // NEVER claim identity is "verified" from a low numerical risk score!
  let recommendedAction: string;
  if (isBiometricMismatch) {
    recommendedAction =
      "Biometric mismatch flagged (provisional threshold). Escalate to supervisor for manual identity inspection.";
  } else if (docDetect.documentType === "unknown" && !isAadhaar) {
    recommendedAction =
      "Unrecognized document type. Manual review required — request supported government-issued credential.";
  } else if (insufficientExtraction) {
    recommendedAction =
      "Manual review required: OCR evidence is insufficient or low confidence (does not establish fraud or authenticity).";
  } else if (level === "HIGH") {
    recommendedAction = "Manual secondary verification and supervisor escalation required.";
  } else if (reviewRequired) {
    recommendedAction =
      "Manual review required: missing checks or validation warnings remain (low triage score does not authorize automatic clearance).";
  } else {
    recommendedAction =
      "Provisional low triage risk (format checks passed; external registry verification unavailable). Human officer determination required.";
  }

  // Assessment confidence is strictly unavailable when OCR failed or evidence completeness is low
  const assessmentConfidence =
    insufficientExtraction || ocr.overallConfidence <= 0
      ? null
      : Math.round(Math.min(100, ocr.overallConfidence * 100 * (evidenceCompleteness / 100)));

  return {
    score: Math.round(rawScore),
    baseWeightedScore: round1(baseWeightedScore),
    level,
    recommendedAction,
    engineVersion: "provisional-rules-v2.0",
    weightsCalibrated: false,
    evidenceCompleteness,
    assessmentConfidence,
    verificationStatus,
    decisionStatus,
    reviewRequired,
    policyOverrides,
    missingChecks,
    factors,
  };
}
