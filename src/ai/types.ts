export type PipelineStatus =
  | "IDLE"
  | "PROCESSING"
  | "PASS"
  | "WARNING"
  | "FAIL"
  | "NOT_APPLICABLE"
  | "NOT_AVAILABLE"
  | "INSUFFICIENT_EVIDENCE"
  | "NOT_EVALUATED"
  | "ERROR";

export interface PipelineModule {
  id: string;
  index: number;
  label: string;
  status: PipelineStatus;
  score?: number;
  message?: string;
  startedAt?: number;
  finishedAt?: number;
}

export interface BBox { x: number; y: number; w: number; h: number; }

export interface ImageQualityResult {
  score: number;
  blur: number;
  brightness: number;
  contrast: number;
  noise?: number;
  resolutionScore: number;
  glare: number;
  perspectiveScore?: number;
  croppingScore?: number;
  grade: "EXCELLENT" | "GOOD" | "FAIR" | "POOR";
  detailedQuality?: any;
}

export interface DocDetectResult {
  documentType: "passport" | "visa" | "id" | "permit" | "aadhaar" | "pan" | "voter_id" | "drivinglicense" | "unknown";
  confidence: number;
  boundingBox?: BBox;
  isRotated?: boolean;
  detectedOrientation?: "LANDSCAPE" | "PORTRAIT_ROTATED_90_CW" | "PORTRAIT_ROTATED_90_CCW" | "UPSIDE_DOWN_180";
  rotationDegreesNeeded?: 0 | 90 | 180 | 270;
  rawAspectRatio?: number;
  correctedAspectRatio?: number;
}

export interface OcrField {
  fieldName: string;
  fieldValue?: string | null;
  confidence: number;
  confidenceSource?: "word_level" | "line_level" | "document_fallback";
  boundingBox?: BBox;
  source: "ocr";
  validationStatus?: "UNVALIDATED" | "PASS" | "FORMAT_VALID" | "WARNING" | "FAIL" | "NOT_APPLICABLE" | "REVIEW_REQUIRED";
  validationReason?: string;
}

export interface OcrResult {
  provider: "tesseract.js" | "PaddleOCR 3.7.0" | string;
  rawText?: string;
  overallConfidence: number;
  fields: OcrField[];
  executionMs?: number;
  orientationApplied?: number;
  scriptDetected?: string;
  languagesUsed?: string[];
  fallbackReason?: string;
  orientedCanvas?: HTMLCanvasElement;
}

export interface MrzResult {
  present: boolean;
  format?: "TD1" | "TD2" | "TD3" | "MRVA" | "MRVB";
  applicability?: "APPLICABLE" | "NOT_APPLICABLE";
  nonApplicableReason?: string;
  status?: "PASS" | "WARNING" | "FAIL" | "NOT_APPLICABLE" | "INSUFFICIENT_EVIDENCE";
  documentNumber?: string;
  dateOfBirth?: string;
  expiryDate?: string;
  nationality?: string;
  sex?: string;
  names?: { primary?: string; secondary?: string };
  checkDigitsValid?: boolean;
  compositeValid?: boolean;
  rawLines?: string[];
  mismatches?: {
    field: string;
    ocr: string;
    mrz: string;
    severity: "LOW" | "MEDIUM" | "HIGH";
  }[];
}

export interface ValidationIssue {
  ruleCode: string;
  severity: "PASS" | "WARNING" | "HIGH" | "CRITICAL";
  message: string;
  details?: Record<string, unknown>;
}

export interface ValidationResult {
  issues: ValidationIssue[];
  summaryPass: number;
  summaryWarn: number;
  summaryHigh: number;
  summaryCritical: number;
  status?: "PASS" | "WARNING" | "FAIL" | "NOT_APPLICABLE" | "INSUFFICIENT_EVIDENCE" | "NOT_EVALUATED";
}

export interface TamperingRegion {
  manipulationType: string;
  regionLabel: string;
  boundingBox?: BBox;
  evidence: string;
  probability: number;
}

export interface TamperingResult {
  probability: number;
  confidence: number;
  severity: "NONE" | "LOW" | "MEDIUM" | "HIGH";
  regions: TamperingRegion[];
  analysisScope?: string;
  limitations?: string[];
  verdict?: "NO_ANOMALY_DETECTED" | "ANOMALIES_IDENTIFIED" | "INCONCLUSIVE_RESOLUTION" | "NOT_EVALUATED";
}

export interface FaceResult {
  detected: boolean;
  quality?: number;
  similarity?: number;
  poseYaw?: number;
  posePitch?: number;
  blurScore?: number;
  resultLabel?: "NO_FACE" | "POSSIBLE_MATCH" | "LIKELY_MATCH" | "MISMATCH" | "FACE_DETECTED";
  identityMatchStatus?: "MATCH" | "MISMATCH" | "INCONCLUSIVE" | "NOT_VERIFIED" | "NOT_AVAILABLE";
  boundingBox?: BBox;
  boundaryGradientDelta?: number;
  cornealReflectionDelta?: number;
  spectralEnergyRatio?: number;
  landmarkAsymmetry?: number;
  livenessScore?: number;
  deepfakeProbability?: number;
  faceForensicsVerdict?: "GENUINE_AUTHENTIC" | "SUSPICIOUS_MANIPULATION" | "DEEPFAKE_DETECTED";
}

export interface IdentityConsistencyResult {
  score: number;
  perField: {
    field: string;
    status: "PASS" | "WARNING" | "FAIL";
    note?: string;
  }[];
}

export interface RiskFactor {
  code: string;
  weight: number; // normalized percentage (0..100, summing to 100 across base factors)
  rawWeight?: number;
  contribution: number; // normalized point contribution toward base weighted score
  explanation: string;
  isOverride?: boolean;
}

export interface RiskPolicyOverride {
  code: string;
  previousScore: number;
  newScore: number;
  reason: string;
}

export interface RiskResult {
  score: number;
  baseWeightedScore?: number;
  level: "LOW" | "MEDIUM" | "HIGH";
  recommendedAction: string;
  engineVersion: string;
  weightsCalibrated?: boolean;
  evidenceCompleteness?: number; // 0..100
  assessmentConfidence?: number | null; // null when insufficient evidence
  verificationStatus?: "UNVERIFIED" | "FORMAT_CHECKED" | "INCONCLUSIVE" | "CONFLICT" | "BIOMETRIC_MISMATCH";
  decisionStatus?: "REVIEW_REQUIRED" | "SECONDARY_VERIFICATION" | "ESCALATE" | "PROVISIONAL_LOW_RISK";
  reviewRequired?: boolean;
  policyOverrides?: RiskPolicyOverride[];
  missingChecks?: string[];
  factors: RiskFactor[];
}

export interface Finding {
  id: string;
  title: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL" | "PASS";
  location?: string;
  confidence?: number;
  evidence?: string;
  modelName?: string;
  recommendation?: string;
}

export interface DocumentProvenance {
  documentId: string;
  documentVersion: number;
  processingRunId: string;
  documentHash: string; // SHA-256 hex string
  source: "LIVE_CAMERA" | "FILE_UPLOAD";
  mimeType: string;
  fileSizeBytes: number;
  dimensions?: { width: number; height: number };
  timestamp: string; // ISO-8601 string
}

export interface MrzChecksumValidation {
  documentNumberChecksum: { encoded: string; calculated: string; status: "PASS" | "FAIL" };
  dateOfBirthChecksum: { encoded: string; calculated: string; status: "PASS" | "FAIL" };
  expiryDateChecksum: { encoded: string; calculated: string; status: "PASS" | "FAIL" };
  optionalDataChecksum?: { encoded: string; calculated: string; status: "PASS" | "FAIL" };
  compositeChecksum: { encoded: string; calculated: string; status: "PASS" | "FAIL" };
  overallStatus: "PASS" | "FAIL" | "NOT_DETECTED" | "INCONCLUSIVE";
}

export interface FieldConflict {
  field: string;
  value_a: string;
  value_b: string;
  source_a: string;
  source_b: string;
  confidence: number;
  reason: string;
}

export interface MultiPassOcrResult extends OcrResult {
  passes?: {
    passName: string;
    imageSource: "ORIGINAL" | "ENHANCED" | "RECTIFIED" | "REGION";
    sourceImageHash: string;
    confidence: number;
    text: string;
    fieldsCount: number;
  }[];
  conflicts?: {
    field: string;
    competingValues: { value: string; pass: string; confidence: number }[];
  }[];
}

export interface FullPipelineResult {
  imageQuality: ImageQualityResult;
  docDetect: DocDetectResult;
  ocr: OcrResult;
  mrz: MrzResult;
  validation: ValidationResult;
  tampering: TamperingResult;
  face: FaceResult;
  identity: IdentityConsistencyResult;
  risk: RiskResult;
  findings: Finding[];
  modules: PipelineModule[];
  startedAt: number;
  finishedAt: number;
  totalMs: number;
  provenance?: DocumentProvenance;
  detailedQuality?: any;
  enhancement?: any;
  multiPassOcr?: MultiPassOcrResult;
  fieldConflicts?: FieldConflict[];
  checksums?: MrzChecksumValidation;
  originalHash?: string;
  enhancedHash?: string;
  rectifiedHash?: string;
}

export type StepCallback = (
  mod: PipelineModule,
  resultPartial: Partial<FullPipelineResult>
) => void;

export interface DemoSample {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  riskScore: number;
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
  seed: Partial<FullPipelineResult>;
}
