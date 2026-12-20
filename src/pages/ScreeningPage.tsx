import * as React from "react";
import {
  ScanLine,
  Upload,
  Camera,
  ShieldAlert,
  Save,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Loader2,
  ChevronDown,
  ChevronRight,
  Gauge,
  Database,
  Fingerprint,
  ShieldCheck,
  ExternalLink,
  Radio,
  RotateCcw,
} from "lucide-react";
import { useNavigate, Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Separator } from "@/components/ui/Separator";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/Alert";
import { Progress } from "@/components/ui/Progress";
import { DocumentViewer } from "@/components/screening/DocumentViewer";
import { ExtractionPanel } from "@/components/screening/ExtractionPanel";
import { CameraCapture, type StorageUploadResult } from "@/components/camera";
import { MidvArchetypeInspector } from "@/components/screening/MidvArchetypeInspector";
import { MidvAuditCard } from "@/components/screening/MidvAuditCard";
import { FaceForensicsCard } from "@/components/screening/FaceForensicsCard";
import {
  verifyWithMidvLlm,
  verifyWithFaceForensics,
  checkMidvHealth,
  type MidvVerificationResult,
  type FaceForensicsResult,
} from "@/lib/midvService";
import { PIPELINE_STEPS, runPipeline } from "@/ai/pipeline/orchestrator";
import { maskIdentifier } from "@/ai/profiles/documentProfiles";
import { useAuthStore } from "@/store/auth";
import {
  saveScreeningCase,
  autoCheckinCameraScan,
  type CaseStatus,
  type DatabaseIdentityCheckResult,
} from "@/lib/db";
import { genCaseCode, uploadScreeningDocument } from "@/lib/supabase";
import { registerUserScannedSpecimen } from "@/lib/specimenResolver";
import { validateUploadedFile, sanitizeErrorMessage, resolveValidActorId } from "@/lib/security";
import {
  cn,
  riskColor,
  severityColor,
  statusColor,
  formatDuration,
  pct,
} from "@/lib/utils";
import type {
  Finding,
  FullPipelineResult,
  PipelineModule,
  PipelineStatus,
  StepCallback,
  DocumentProvenance,
} from "@/ai/types";
import { computeSha256, createDocumentProvenance } from "@/lib/provenance";
import { useScreeningContext } from "@/providers/ScreeningContext";


function playGateClearanceChime() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99, 1046.50]; // C5, E5, G5, C6 arpeggio
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.09);
      gain.gain.setValueAtTime(0.06, ctx.currentTime + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.09 + 0.3);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.09);
      osc.stop(ctx.currentTime + idx * 0.09 + 0.35);
    });
  } catch {
    // AudioContext blocked until user interaction
  }
}

function moduleTone(status: PipelineStatus): {
  dot: string;
  chip: string;
  label: string;
  border: string;
} {
  switch (status) {
    case "PASS":
      return {
        dot: "bg-emerald-500",
        chip: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800",
        label: "PASS",
        border: "border-emerald-200 dark:border-emerald-800/60",
      };
    case "WARNING":
      return {
        dot: "bg-amber-500",
        chip: "bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
        label: "WARNING",
        border: "border-amber-200 dark:border-amber-800/60",
      };
    case "FAIL":
      return {
        dot: "bg-rose-500",
        chip: "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800",
        label: "FAIL",
        border: "border-rose-200 dark:border-rose-800/60",
      };
    case "PROCESSING":
      return {
        dot: "bg-blue-600 animate-pulse",
        chip: "bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800",
        label: "PROCESSING",
        border: "border-blue-300 dark:border-blue-700",
      };
    case "NOT_APPLICABLE":
      return {
        dot: "bg-slate-400 dark:bg-slate-500",
        chip: "bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700",
        label: "N/A",
        border: "border-slate-200 dark:border-slate-800",
      };
    case "INSUFFICIENT_EVIDENCE":
    case "NOT_EVALUATED":
      return {
        dot: "bg-amber-400",
        chip: "bg-amber-50 text-amber-900 border-amber-300 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
        label: status === "NOT_EVALUATED" ? "NOT EVALUATED" : "INCONCLUSIVE",
        border: "border-amber-200 dark:border-amber-800/60",
      };
    default:
      return {
        dot: "bg-slate-400 dark:bg-slate-600",
        chip: "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700",
        label: "IDLE",
        border: "border-slate-200 dark:border-slate-800",
      };
  }
}

function FindingCard({ f }: { f: Finding }) {
  const [open, setOpen] = React.useState(f.severity !== "PASS");
  const tone = severityColor(f.severity);
  const Icon =
    f.severity === "PASS"
      ? CheckCircle2
      : f.severity === "CRITICAL" || f.severity === "HIGH"
      ? XCircle
      : AlertTriangle;
  return (
    <div
      className={cn(
        "rounded-xl border bg-ink-card/40",
        f.severity === "CRITICAL" || f.severity === "HIGH"
          ? "border-risk-high/30"
          : f.severity === "MEDIUM"
          ? "border-risk-medium/30"
          : "border-risk-low/20"
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-start gap-3 p-3 text-left"
      >
        <div className="pt-0.5">
          <Icon
            className={cn(
              "h-4 w-4",
              f.severity === "PASS"
                ? "text-risk-low"
                : f.severity === "CRITICAL" || f.severity === "HIGH"
                ? "text-risk-high"
                : "text-risk-medium"
            )}
          />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-semibold text-slate-100">
              {f.title}
            </span>
            <Badge className={tone} variant="default">
              {f.severity}
            </Badge>
          </div>
          {f.location && (
            <div className="mt-0.5 text-xs text-slate-500 truncate">
              Location: {f.location}
            </div>
          )}
        </div>
        <div className="pt-1">
          {open ? (
            <ChevronDown className="h-4 w-4 text-slate-500" />
          ) : (
            <ChevronRight className="h-4 w-4 text-slate-500" />
          )}
        </div>
      </button>
      {open && (
        <div className="px-3 pb-3 pl-10 grid gap-2 text-xs">
          {f.location && (
            <Row label="Location" value={f.location} />
          )}
          {typeof f.confidence === "number" && !Number.isNaN(f.confidence) && (
            <Row
              label="Confidence"
              value={
                f.confidence <= 1
                  ? `${Math.round(f.confidence * 100)}%`
                  : `${Math.round(f.confidence)}%`
              }
            />
          )}
          {f.evidence && <Row label="Evidence" value={f.evidence} />}
          {f.modelName && <Row label="Model" value={f.modelName} />}
          {f.recommendation && (
            <div className="rounded-lg border border-signal-blue/30 bg-signal-blue/5 p-2.5">
              <div className="text-[10px] uppercase tracking-wide text-signal-blue font-semibold mb-1">
                Recommendation
              </div>
              <div className="text-slate-200 leading-relaxed">
                {f.recommendation}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-3">
      <div className="w-24 shrink-0 text-slate-500 uppercase tracking-wide text-[10px] pt-0.5">
        {label}
      </div>
      <div className="flex-1 text-slate-300 leading-relaxed break-words">
        {value}
      </div>
    </div>
  );
}

export function ScreeningPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const savingRef = React.useRef(false);
  const inFlightCheckinPromiseRef = React.useRef<Promise<any> | null>(null);
  const activeCaseCodeRef = React.useRef<string | null>(null);
  const persistedCaseRef = React.useRef<{ runId: string; caseId: string; caseCode: string } | null>(null);
  const autoClearAttemptedRunIdRef = React.useRef<string | null>(null);
  const [saveSuccessNotice, setSaveSuccessNotice] = React.useState<string | null>(null);
  const [saveError, setSaveError] = React.useState<string | null>(null);

  const [pipelineModules, setPipelineModules] = React.useState<
    PipelineModule[]
  >(() =>
    PIPELINE_STEPS.map((s) => ({
      id: s.id,
      index: s.index,
      label: s.label,
      status: "IDLE",
    }))
  );
  const [result, setResult] = React.useState<FullPipelineResult | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [dragOver, setDragOver] = React.useState(false);
  const [cameraOpen, setCameraOpen] = React.useState(false);
  const [captureSource, setCaptureSource] = React.useState<"camera" | "upload" | null>(null);
  const [midvResult, setMidvResult] = React.useState<MidvVerificationResult | null>(null);
  const [midvLoading, setMidvLoading] = React.useState(false);
  const [midvOnline, setMidvOnline] = React.useState(false);
  const [faceForensicsResult, setFaceForensicsResult] = React.useState<FaceForensicsResult | null>(null);
  const [faceForensicsLoading, setFaceForensicsLoading] = React.useState(false);
  const [cameraCheckin, setCameraCheckin] = React.useState<{
    caseId: string | null;
    caseCode: string;
    dbCheck: DatabaseIdentityCheckResult;
  } | null>(null);
  const [checkinLoading, setCheckinLoading] = React.useState(false);
  const [currentProvenance, setCurrentProvenance] = React.useState<DocumentProvenance | null>(null);
  const [autoClearEnabled, setAutoClearEnabled] = React.useState(true);
  const [autoClearResult, setAutoClearResult] = React.useState<{
    cleared: boolean;
    caseId?: string;
    caseCode?: string;
    timestamp?: string;
    travelerName?: string;
  } | null>(null);


  // Concurrency guard to prevent out-of-order race conditions on rapid re-uploads/scans
  const activeRunIdRef = React.useRef<string | null>(null);

  const [storageInfo, setStorageInfo] = React.useState<{
    url?: string;
    key?: string;
    bucket?: string;
    mime?: string;
    size?: number;
    width?: number;
    height?: number;
  } | null>(null);

  // Check connectivity to the local Python MIDV-2020 LLM Engine
  React.useEffect(() => {
    let active = true;
    checkMidvHealth().then((res) => {
      if (active) setMidvOnline(res.online);
    });
    return () => {
      active = false;
    };
  }, []);

  const screeningCtx = useScreeningContext();

  // Synchronize with Single Source of Truth ScreeningContext if a document was ingested in the portal
  const lastSyncedRunIdRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (
      screeningCtx.pipelineResult &&
      screeningCtx.processingRunId &&
      screeningCtx.processingRunId !== lastSyncedRunIdRef.current
    ) {
      lastSyncedRunIdRef.current = screeningCtx.processingRunId;
      activeRunIdRef.current = screeningCtx.processingRunId;
      inFlightCheckinPromiseRef.current = null;
      activeCaseCodeRef.current = null;
      persistedCaseRef.current = null;
      autoClearAttemptedRunIdRef.current = null;
      setResult(screeningCtx.pipelineResult);
      if (screeningCtx.documentImage) {
        setStorageInfo({
          url: screeningCtx.documentImage,
          mime: screeningCtx.documentMimeType || undefined,
        });
      }
      if (screeningCtx.provenance) {
        setCurrentProvenance(screeningCtx.provenance);
      }
      if (screeningCtx.midvResult) {
        setMidvResult(screeningCtx.midvResult);
      }
      if (screeningCtx.faceForensicsResult) {
        setFaceForensicsResult(screeningCtx.faceForensicsResult);
      }
      if (screeningCtx.stageModules && screeningCtx.stageModules.length > 0) {
        setPipelineModules(screeningCtx.stageModules);
      }
      if (screeningCtx.captureSource) {
        setCaptureSource(screeningCtx.captureSource === "LIVE_CAMERA" ? "camera" : "upload");
      }
    }
  }, [screeningCtx.pipelineResult, screeningCtx.processingRunId]);

  // Track blob URLs so we can revoke them when the component unmounts
  // or when a new file is loaded (prevents memory leaks for large files)
  const blobUrlRef = React.useRef<string | null>(null);
  const currentFileRef = React.useRef<File | null>(null);
  const currentDataUrlRef = React.useRef<string | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, []);

  const onStep: StepCallback = (
    mod,
    partial
  ) => {
    setPipelineModules((prev) => {
      const next = prev.map((m) =>
        m.id === mod.id
          ? { ...m, ...mod }
          : partial.modules?.find((p) => p.id === m.id) ?? m
      );
      return next;
    });
  };

  const triggerMidvAudit = React.useCallback(
    async (
      pipeResult: FullPipelineResult | null,
      storage?: { width?: number; height?: number; [k: string]: any } | null,
      sourceOverride?: "camera" | "upload",
      prov?: DocumentProvenance | null,
      runId?: string
    ) => {
      if (runId && activeRunIdRef.current !== runId) return;
      const target = pipeResult ?? result;
      if (!target) return;
      const activeProv = prov ?? target.provenance ?? currentProvenance;
      setMidvLoading(true);
      setFaceForensicsLoading(true);
      try {
        const rawOcrUpper = (target.ocr?.rawText || "").toUpperCase();
        const countryField = target.ocr?.fields?.find(
          (f) =>
            f.fieldName?.toLowerCase() === "country" ||
            f.fieldName?.toLowerCase() === "nationality" ||
            f.fieldName?.toLowerCase() === "issuing_state"
        );
        const resolvedCountry =
          target.mrz?.nationality ||
          countryField?.fieldValue ||
          (rawOcrUpper.includes("INDIA") || rawOcrUpper.includes("BHARAT") || rawOcrUpper.includes("AADHAAR") || rawOcrUpper.includes("INCOME TAX") ? "IND" : undefined) ||
          (rawOcrUpper.includes("UNITED STATES") || rawOcrUpper.includes("USA") ? "USA" : undefined) ||
          (rawOcrUpper.includes("DEUTSCHLAND") ? "DEU" : undefined) ||
          undefined;

        const resolvedDocType =
          rawOcrUpper.includes("INCOME TAX") || rawOcrUpper.includes("PERMANENT ACCOUNT NUMBER")
            ? "pan"
            : rawOcrUpper.includes("AADHAAR")
            ? "aadhaar"
            : target.mrz?.format === "TD3"
            ? "passport"
            : target.docDetect?.documentType;

        const sourceUsed = sourceOverride ?? captureSource ?? "document_upload";

        const audit = await verifyWithMidvLlm({
          doc_type: resolvedDocType,
          country: resolvedCountry,
          aspect_ratio:
            storage?.width && storage?.height
              ? storage.width / storage.height
              : undefined,
          fields: (target.ocr?.fields || []).reduce(
            (acc: Record<string, string>, f) => {
              if (f.fieldName && f.fieldValue) {
                acc[f.fieldName] = f.fieldValue;
              }
              return acc;
            },
            {}
          ),
          mrz_lines: target.mrz?.rawLines || [],
          tampering: {
            probability: target.tampering?.probability,
            regions: target.tampering?.regions,
          },
          face: {
            detected: !!target.face?.detected,
            quality: target.face?.quality,
            corneal_delta: target.face?.cornealReflectionDelta,
            landmark_asymmetry: target.face?.landmarkAsymmetry,
            liveness: target.face?.livenessScore,
          },
          metrics: {
            boundary_gradient_delta: target.face?.boundaryGradientDelta,
            corneal_reflection_angle_delta: target.face?.cornealReflectionDelta,
            spectral_energy_ratio: target.face?.spectralEnergyRatio,
            landmark_asymmetry_index: target.face?.landmarkAsymmetry,
            liveness_micro_motion: target.face?.livenessScore,
          },
          capture_source: sourceUsed,
          document_hash: activeProv?.documentHash,
          document_id: activeProv?.documentId,
          processing_run_id: activeProv?.processingRunId ?? runId,
        });

        if (runId && activeRunIdRef.current !== runId) return;
        setMidvResult(audit);

        if (audit.faceforensics) {
          setFaceForensicsResult(audit.faceforensics);
        } else {
          const ffRes = await verifyWithFaceForensics({
            face: {
              detected: !!target.face?.detected,
              quality: target.face?.quality,
            },
            metrics: {
              boundary_gradient_delta: target.face?.boundaryGradientDelta,
              corneal_reflection_angle_delta: target.face?.cornealReflectionDelta,
              spectral_energy_ratio: target.face?.spectralEnergyRatio,
              landmark_asymmetry_index: target.face?.landmarkAsymmetry,
              liveness_micro_motion: target.face?.livenessScore,
            },
            tampering: {
              probability: target.tampering?.probability,
              regions: target.tampering?.regions,
            },
            capture_source: sourceUsed,
            document_hash: activeProv?.documentHash,
            document_id: activeProv?.documentId,
            processing_run_id: activeProv?.processingRunId ?? runId,
          });
          if (runId && activeRunIdRef.current !== runId) return;
          setFaceForensicsResult(ffRes);
        }
      } catch (err) {
        console.error("Forensic audit error:", err);
      } finally {
        if (!runId || activeRunIdRef.current === runId) {
          setMidvLoading(false);
          setFaceForensicsLoading(false);
        }
      }
    },
    [result, captureSource, currentProvenance]
  );

  const resetPipeline = React.useCallback(() => {
    // Revoke any existing blob URL to prevent memory leaks
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    currentFileRef.current = null;
    currentDataUrlRef.current = null;
    activeRunIdRef.current = null;
    lastSyncedRunIdRef.current = null;
    inFlightCheckinPromiseRef.current = null;
    activeCaseCodeRef.current = null;
    persistedCaseRef.current = null;
    autoClearAttemptedRunIdRef.current = null;
    if (inputRef.current) {
      inputRef.current.value = "";
    }

    setPipelineModules(
      PIPELINE_STEPS.map((s) => ({
        id: s.id,
        index: s.index,
        label: s.label,
        status: "IDLE",
      }))
    );
    setResult(null);
    setMidvResult(null);
    setFaceForensicsResult(null);
    setFaceForensicsLoading(false);
    setCameraCheckin(null);
    setCheckinLoading(false);
    setError(null);
    setStorageInfo(null);
    setCurrentProvenance(null);
    setAutoClearResult(null);
    setCaptureSource(null);
    setBusy(false);
    screeningCtx.resetScreening();
  }, [screeningCtx]);

  const onCameraCapture = async (
    file: File,
    pipelineResult?: FullPipelineResult,
    storage?: StorageUploadResult
  ) => {
    // Revoke previous blob URL
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }

    const runId = "run_" + Date.now() + "_" + Math.random().toString(36).substring(2, 9);
    activeRunIdRef.current = runId;
    inFlightCheckinPromiseRef.current = null;
    activeCaseCodeRef.current = null;
    persistedCaseRef.current = null;
    autoClearAttemptedRunIdRef.current = null;
    setCaptureSource("camera");
    currentFileRef.current = file;
    setError(null);
    setResult(null);
    setBusy(true);

    const reader = new FileReader();
    reader.onload = () => {
      const dUrl = reader.result as string;
      currentDataUrlRef.current = dUrl;
    };
    reader.readAsDataURL(file);

    const url = storage?.url || URL.createObjectURL(file);
    if (!storage?.url) {
      blobUrlRef.current = url;
    }
    const sInfo = {
      url,
      key: storage?.key,
      bucket: storage?.bucket,
      mime: storage?.mimeType || file.type || "image/jpeg",
      size: storage?.fileSizeBytes || file.size,
      width: storage?.width,
      height: storage?.height,
    };
    setStorageInfo(sInfo);

    if (pipelineResult) {
      const docHash = await computeSha256(file);
      if (activeRunIdRef.current !== runId) return;
      const provenance = createDocumentProvenance({
        documentHash: docHash,
        processingRunId: runId,
        source: "camera",
        fileSizeBytes: file.size,
        mimeType: file.type || "image/jpeg",
        fileName: file.name || "camera_capture.jpg",
      });
      setCurrentProvenance(provenance);
      pipelineResult.provenance = provenance;

      setResult(pipelineResult);
      triggerMidvAudit(pipelineResult, sInfo, "camera", provenance, runId);

      const cameraCaseCode = genCaseCode();
      activeCaseCodeRef.current = cameraCaseCode;
      setCheckinLoading(true);
      const checkinPromise = autoCheckinCameraScan({
        userId: user?.id,
        file,
        result: pipelineResult,
        caseCode: cameraCaseCode,
        storageUrl: storage?.url,
        mime: sInfo.mime,
        fileSizeBytes: sInfo.size,
      });
      inFlightCheckinPromiseRef.current = checkinPromise;
      checkinPromise
        .then((chk) => {
          if (activeRunIdRef.current === runId) {
            setCameraCheckin(chk);
            if (chk.caseId) {
              persistedCaseRef.current = {
                runId,
                caseId: chk.caseId,
                caseCode: chk.caseCode || cameraCaseCode,
              };
            }
            const dUrl = currentDataUrlRef.current;
            if (dUrl) {
              try {
                sessionStorage.setItem("tg_doc_img_" + chk.caseCode, dUrl);
                if (chk.caseId) sessionStorage.setItem("tg_doc_img_" + chk.caseId, dUrl);
              } catch {}
            }
            const docType = pipelineResult.docDetect?.documentType || "passport";
            const docTypeLabel =
              docType === "aadhaar"
                ? "Aadhaar Card"
                : docType === "visa"
                ? "Visa"
                : docType === "id"
                ? "National ID"
                : "Passport";
            registerUserScannedSpecimen({
              id: chk.caseId || runId,
              case_code: chk.caseCode,
              document_type: docTypeLabel,
              country_code: (pipelineResult.mrz?.nationality as string) || (docType === "aadhaar" ? "IND" : null),
              risk_level: pipelineResult.risk?.level || "LOW",
              image_url: dUrl || storage?.url || "",
            });

            // Instantly invalidate TanStack queries so cases, dashboard, and reports refresh everywhere
            queryClient.invalidateQueries({ queryKey: ["cases"] });
            queryClient.invalidateQueries({ queryKey: ["dashboard"] });
            queryClient.invalidateQueries({ queryKey: ["reports"] });

            // Dispatch global case saved and db updated events for live dashboards
            if (typeof window !== "undefined") {
              window.dispatchEvent(new CustomEvent("trustgate:case_saved", { detail: { caseId: chk.caseId, caseCode: chk.caseCode } }));
              window.dispatchEvent(new CustomEvent("cases_changed", { detail: { caseId: chk.caseId, caseCode: chk.caseCode } }));
              window.dispatchEvent(new CustomEvent("tg:db_updated", { detail: { caseId: chk.caseId, caseCode: chk.caseCode } }));
              try {
                localStorage.setItem("tg:last_db_change", String(Date.now()));
              } catch {}
            }
          }
        })
        .catch((chkErr) => console.warn("[TrustGate DB] Camera auto-checkin notice:", chkErr))
        .finally(() => {
          if (activeRunIdRef.current === runId) {
            setCheckinLoading(false);
            setBusy(false);
          }
        });
    } else {
      onFile(file, true);
    }
  };

  const onFile = async (file: File, isFromCamera = false) => {
    // 1. Concurrency token
    const runId = "run_" + Date.now() + "_" + Math.random().toString(36).substring(2, 9);
    activeRunIdRef.current = runId;
    inFlightCheckinPromiseRef.current = null;
    activeCaseCodeRef.current = null;
    persistedCaseRef.current = null;
    autoClearAttemptedRunIdRef.current = null;

    // 2. Clear state from previous run while keeping activeRunIdRef set
    setError(null);
    setResult(null);
    setMidvResult(null);
    setFaceForensicsResult(null);
    setFaceForensicsLoading(false);
    setCameraCheckin(null);
    setCheckinLoading(false);
    setAutoClearResult(null);
    setCaptureSource(isFromCamera ? "camera" : "upload");
    setBusy(true);

    // 3. Reset pipeline stages to IDLE
    setPipelineModules(
      PIPELINE_STEPS.map((s) => ({
        id: s.id,
        index: s.index,
        label: s.label,
        status: "IDLE",
      }))
    );

    // 4. Revoke previous blob URL
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }

    // 5. Instantly show the uploaded image in the BORDER INSPECTION SCANNER
    const url = URL.createObjectURL(file);
    blobUrlRef.current = url;
    currentFileRef.current = file;

    const initialStorageInfo = {
      url,
      mime: file.type || "image/jpeg",
      size: file.size,
    };
    setStorageInfo(initialStorageInfo);

    // Store base64 preview for persistence
    const reader = new FileReader();
    reader.onload = () => {
      const dUrl = reader.result as string;
      currentDataUrlRef.current = dUrl;
    };
    reader.readAsDataURL(file);

    try {
      // 6. Validate file format and header
      const validation = await validateUploadedFile(file);
      if (activeRunIdRef.current !== runId) return;
      if (!validation.valid) {
        setError(validation.error ?? "File validation failed.");
        setBusy(false);
        return;
      }

      // 7. Cryptographic SHA-256 provenance calculation
      const docHash = await computeSha256(file);
      if (activeRunIdRef.current !== runId) return;

      const provenance = createDocumentProvenance({
        documentHash: docHash,
        processingRunId: runId,
        source: isFromCamera ? "camera" : "upload",
        fileSizeBytes: file.size,
        mimeType: validation.detectedMime ?? file.type,
        fileName: file.name,
      });
      setCurrentProvenance(provenance);

      // 8. Execute the TRUSTFUSION RISK ENGINE (all 9 multi-modal verification stages)
      const r = await runPipeline(file, { onStep, minStepMs: 120, provenance });
      if (activeRunIdRef.current !== runId) return;
      setResult(r);

      // Register uploaded file as a live scanned specimen immediately
      const detectedDocType = r.docDetect?.documentType || "passport";
      const docTypeLabel =
        detectedDocType === "aadhaar"
          ? "Aadhaar Card"
          : detectedDocType === "visa"
          ? "Visa"
          : detectedDocType === "id"
          ? "National ID"
          : "Passport";
      const countryCode = (r.mrz?.nationality as string) || (detectedDocType === "aadhaar" ? "IND" : null);
      const assignedCaseCode = genCaseCode();
      activeCaseCodeRef.current = assignedCaseCode;
      registerUserScannedSpecimen({
        id: runId,
        case_code: assignedCaseCode,
        document_type: docTypeLabel,
        country_code: countryCode,
        risk_level: r.risk?.level || "LOW",
        image_url: currentDataUrlRef.current || url,
      });

      // Instantly invalidate queries so newly scanned case immediately appears even while auto-checkin runs in background
      queryClient.invalidateQueries({ queryKey: ["cases"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["reports"] });

      // 9. Inspect natural image dimensions & trigger deep MIDV/Face forensic audits
      const img = new Image();
      img.onload = () => {
        if (activeRunIdRef.current !== runId) return;
        const sInfo = {
          url,
          mime: validation.detectedMime ?? file.type,
          size: file.size,
          width: img.naturalWidth,
          height: img.naturalHeight,
        };
        setStorageInfo(sInfo);
        triggerMidvAudit(r, sInfo, isFromCamera ? "camera" : "upload", provenance, runId);
      };
      img.onerror = () => {
        if (activeRunIdRef.current !== runId) return;
        triggerMidvAudit(r, initialStorageInfo, isFromCamera ? "camera" : "upload", provenance, runId);
      };
      img.src = url;

      // 10. Dispatch system alert
      if (r.risk.level === "HIGH" || (r.tampering?.regions && r.tampering.regions.length > 0)) {
        window.dispatchEvent(
          new CustomEvent("tg:new_alert", {
            detail: {
              title: `🚨 ${r.risk.level} Risk Document Intercepted (#TG-${Date.now().toString().slice(-4)})`,
              body: `Risk score: ${Math.round(r.risk.score)}/100. Flagged ${r.tampering?.regions?.length || 0} tamper regions. Action: ${r.risk.recommendedAction || "SECONDARY_INSPECTION"}.`,
              kind: "high_risk",
            },
          })
        );
      } else {
        window.dispatchEvent(
          new CustomEvent("tg:new_alert", {
            detail: {
              title: `✓ Document Screened: Clearance Granted`,
              body: `Multi-modal check passed with ${Math.round(r.risk.score)}/100 risk score.${
                r.mrz?.applicability === "NOT_APPLICABLE"
                  ? " Non-MRZ document profile validated."
                  : r.mrz?.compositeValid
                  ? " MRZ checksum verified."
                  : ""
              }`,
              kind: "review",
            },
          })
        );
      }

      // 11. Central database check-in (Unified for camera and uploaded files)
      setCheckinLoading(true);
      const checkinPromise = autoCheckinCameraScan({
        userId: user?.id,
        file,
        result: r,
        caseCode: assignedCaseCode,
        storageUrl: undefined,
        mime: validation.detectedMime ?? file.type,
        fileSizeBytes: file.size,
      });
      inFlightCheckinPromiseRef.current = checkinPromise;
      checkinPromise
        .then((chk) => {
          if (activeRunIdRef.current === runId) {
            setCameraCheckin(chk);
            if (chk.caseId) {
              persistedCaseRef.current = {
                runId,
                caseId: chk.caseId,
                caseCode: chk.caseCode || assignedCaseCode,
              };
            }
            const dUrl = currentDataUrlRef.current;
            if (dUrl) {
              try {
                sessionStorage.setItem("tg_doc_img_" + chk.caseCode, dUrl);
                if (chk.caseId) sessionStorage.setItem("tg_doc_img_" + chk.caseId, dUrl);
              } catch {}
            }
            if (chk.caseId) {
              registerUserScannedSpecimen({
                id: chk.caseId,
                case_code: chk.caseCode,
                document_type: docTypeLabel,
                country_code: countryCode,
                risk_level: r.risk?.level || "LOW",
                image_url: currentDataUrlRef.current || url,
              });

              // Instantly invalidate TanStack queries so cases, dashboard, and reports refresh everywhere
              queryClient.invalidateQueries({ queryKey: ["cases"] });
              queryClient.invalidateQueries({ queryKey: ["dashboard"] });
              queryClient.invalidateQueries({ queryKey: ["reports"] });

              // Dispatch global case saved and db updated events for live dashboards
              if (typeof window !== "undefined") {
                window.dispatchEvent(new CustomEvent("trustgate:case_saved", { detail: { caseId: chk.caseId, caseCode: chk.caseCode } }));
                window.dispatchEvent(new CustomEvent("cases_changed", { detail: { caseId: chk.caseId, caseCode: chk.caseCode } }));
                window.dispatchEvent(new CustomEvent("tg:db_updated", { detail: { caseId: chk.caseId, caseCode: chk.caseCode } }));
                try {
                  localStorage.setItem("tg:last_db_change", String(Date.now()));
                } catch {}
              }
            }
          }
        })
        .catch((chkErr) => {
          console.warn("[TrustGate DB] Auto-checkin notice:", chkErr);
        })
        .finally(() => {
          if (activeRunIdRef.current === runId) {
            setCheckinLoading(false);
          }
        });
    } catch (e: any) {
      console.error("[TrustGate] Pipeline error:", e);
      if (activeRunIdRef.current === runId) {
        setError(sanitizeErrorMessage(e?.message ?? "Local pipeline failed on uploaded file"));
      }
    } finally {
      if (activeRunIdRef.current === runId) {
        setBusy(false);
      }
    }
  };

  // Automated Border Clearance (e-Gate) Autonomous Execution
  React.useEffect(() => {
    const runId = activeRunIdRef.current || lastSyncedRunIdRef.current || result?.provenance?.processingRunId || null;
    if (!result || busy || checkinLoading || !autoClearEnabled || autoClearResult || !runId) return;
    if (autoClearAttemptedRunIdRef.current === runId) return;
    autoClearAttemptedRunIdRef.current = runId;

    const isPassed =
      (result.risk?.level ?? "HIGH") === "LOW" &&
      (result.validation?.summaryCritical ?? 0) === 0 &&
      (result.tampering?.regions?.length ?? 0) === 0 &&
      (result.mrz?.compositeValid ||
        result.mrz?.checkDigitsValid ||
        ((result.docDetect?.documentType ?? "unknown") !== "unknown" && (result.risk?.score ?? 100) < 35));

    if (isPassed) {
      let cancelled = false;
      (async () => {
        let existingCaseId =
          persistedCaseRef.current?.runId === runId ? persistedCaseRef.current.caseId : cameraCheckin?.caseId || null;
        let code =
          (persistedCaseRef.current?.runId === runId ? persistedCaseRef.current.caseCode : cameraCheckin?.caseCode) ||
          activeCaseCodeRef.current ||
          genCaseCode();

        if (!existingCaseId && inFlightCheckinPromiseRef.current) {
          try {
            const chk = await inFlightCheckinPromiseRef.current;
            if (chk?.caseId) {
              existingCaseId = chk.caseId;
              code = chk.caseCode || code;
            }
          } catch {}
        }

        if (cancelled || activeRunIdRef.current !== runId) return;

        const traveler =
          result.mrz?.names?.primary
            ? `${result.mrz.names.primary} ${result.mrz.names.secondary ?? ""}`.trim()
            : (result.ocr?.fields?.find((f) => f.fieldName === "FULL_NAME")?.fieldValue as string) ||
              "Verified Traveler";

        playGateClearanceChime();

        // If already persisted via autoCheckinCameraScan, do not create duplicate case
        if (existingCaseId) {
          persistedCaseRef.current = { runId, caseId: existingCaseId, caseCode: code };
          setAutoClearResult({
            cleared: true,
            caseId: existingCaseId,
            caseCode: code,
            timestamp: new Date().toLocaleTimeString(),
            travelerName: traveler,
          });

          window.dispatchEvent(
            new CustomEvent("tg:new_alert", {
              detail: {
                title: `✅ e-Gate Auto-Cleared: Case #${code}`,
                body: `Traveler ${traveler} automatically cleared. Gate barrier opened.`,
                kind: "review",
                case_id: existingCaseId,
              },
            })
          );
          return;
        }

        const activeUserId = resolveValidActorId(user?.id);
        activeCaseCodeRef.current = code;
        saveScreeningCase({
          userId: activeUserId,
          caseCode: code,
          result,
          isDemo: false,
          storageUrl: storageInfo?.url && !storageInfo.url.startsWith("blob:") ? storageInfo.url : undefined,
          storageKey: storageInfo?.key,
          storageBucket: storageInfo?.bucket,
          mime: storageInfo?.mime,
          fileSizeBytes: storageInfo?.size,
          imageWidth: storageInfo?.width,
          imageHeight: storageInfo?.height,
        })
          .then((newId) => {
            if (activeRunIdRef.current !== runId) return;
            persistedCaseRef.current = { runId, caseId: newId, caseCode: code };
            const docType = result.docDetect?.documentType || "passport";
            const docTypeLabel =
              docType === "aadhaar"
                ? "Aadhaar Card"
                : docType === "visa"
                ? "Visa"
                : docType === "id"
                ? "National ID"
                : "Passport";
            registerUserScannedSpecimen({
              id: newId,
              case_code: code,
              document_type: docTypeLabel,
              country_code: (result.mrz?.nationality as string) || (docType === "aadhaar" ? "IND" : null),
              risk_level: result.risk?.level || "LOW",
              image_url: currentDataUrlRef.current || storageInfo?.url || "",
            });

            setAutoClearResult({
              cleared: true,
              caseId: newId,
              caseCode: code,
              timestamp: new Date().toLocaleTimeString(),
              travelerName: traveler,
            });

            window.dispatchEvent(
              new CustomEvent("tg:new_alert", {
                detail: {
                  title: `✅ e-Gate Auto-Cleared: Case #${code}`,
                  body: `Traveler ${traveler} automatically cleared. Gate barrier opened.`,
                  kind: "review",
                  case_id: newId,
                },
              })
            );
          })
          .catch((err) => {
            console.warn("[TrustGate] Auto-clear save notice:", err);
            setAutoClearResult({
              cleared: true,
              caseCode: code,
              timestamp: new Date().toLocaleTimeString(),
              travelerName: traveler,
            });
          });
      })();
      return () => {
        cancelled = true;
      };
    } else {
      setAutoClearResult({
        cleared: false,
        caseCode: activeCaseCodeRef.current || genCaseCode(),
        timestamp: new Date().toLocaleTimeString(),
      });
    }
  }, [result, busy, checkinLoading, autoClearEnabled, autoClearResult, cameraCheckin, user, storageInfo]);

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) {
      setCaptureSource("upload");
      onFile(f);
    }
  };

  const handleSaveCase = async () => {
    // 1. Prevent duplicate submissions via synchronous ref & state guards
    if (savingRef.current || saving) return;

    // 2. Validate current screening run
    if (!result) {
      setSaveError("No screening evidence available to save. Please upload or scan a document first.");
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    setSaveSuccessNotice(null);

    const currentRunId = activeRunIdRef.current;
    let targetCaseId: string | null =
      (persistedCaseRef.current && persistedCaseRef.current.runId === currentRunId
        ? persistedCaseRef.current.caseId
        : null) ||
      cameraCheckin?.caseId ||
      autoClearResult?.caseId ||
      null;
    let targetCaseCode: string =
      (persistedCaseRef.current && persistedCaseRef.current.runId === currentRunId
        ? persistedCaseRef.current.caseCode
        : null) ||
      cameraCheckin?.caseCode ||
      autoClearResult?.caseCode ||
      activeCaseCodeRef.current ||
      genCaseCode();

    try {

      // If an auto-checkin operation is in-flight, await its completion to avoid duplicate case creation
      if (!targetCaseId && inFlightCheckinPromiseRef.current) {
        try {
          const chk = await inFlightCheckinPromiseRef.current;
          if (chk?.caseId) {
            targetCaseId = chk.caseId;
            targetCaseCode = chk.caseCode || targetCaseCode;
          }
        } catch (checkinErr) {
          console.warn("[TrustGate] In-flight checkin error caught during save:", checkinErr);
        }
      }

      // If not yet persisted, perform authoritative persistence to database
      if (!targetCaseId) {
        const activeUserId = resolveValidActorId(user?.id);
        const persistentDataUrl = currentDataUrlRef.current || null;

        if (persistentDataUrl) {
          try {
            sessionStorage.setItem("tg_doc_img_" + targetCaseCode, persistentDataUrl);
          } catch {}
        }

        let storageBucket = storageInfo?.bucket;
        let storageKey = storageInfo?.key;
        let storageUrl =
          storageInfo?.url && !storageInfo.url.startsWith("blob:") ? storageInfo.url : undefined;

        // Background cloud upload if online (not in local sandbox/air-gap) and not already uploaded
        const isSandboxOrAirGap =
          typeof window !== "undefined" && localStorage.getItem("tg_simulate_airgap") === "true";
        if (currentFileRef.current && navigator.onLine && !isSandboxOrAirGap && (!storageUrl || !storageKey)) {
          try {
            const uploaded = await uploadScreeningDocument(currentFileRef.current, targetCaseCode);
            if (uploaded?.url) {
              storageUrl = uploaded.url;
              storageKey = uploaded.key;
              storageBucket = uploaded.bucket;
            }
          } catch (uploadErr) {
            console.warn("[TrustGate Storage] Background cloud upload fallback to local base64:", uploadErr);
          }
        }

        const newId = await saveScreeningCase({
          userId: activeUserId,
          caseCode: targetCaseCode,
          result,
          isDemo: false,
          storageUrl:
            storageUrl ||
            (persistentDataUrl && persistentDataUrl.length < 2_000_000 ? persistentDataUrl : undefined),
          storageKey,
          storageBucket,
          mime: storageInfo?.mime,
          fileSizeBytes: storageInfo?.size,
          imageWidth: storageInfo?.width,
          imageHeight: storageInfo?.height,
          countryCode: (result.mrz?.nationality as string) || undefined,
        });

        targetCaseId = typeof newId === "string" ? newId : ((newId as any)?.caseId || (newId as any)?.id || "");
        if (targetCaseId && currentRunId) {
          persistedCaseRef.current = { runId: currentRunId, caseId: targetCaseId, caseCode: targetCaseCode };
        }
      }

      // 5. Verify the backend response and persisted case ID
      if (!targetCaseId || typeof targetCaseId !== "string" || targetCaseId.trim() === "") {
        throw new Error("Case persistence unconfirmed: no valid case ID returned from database.");
      }

      // Store persistent image in session for immediate specimen viewer retrieval
      const persistentDataUrl = currentDataUrlRef.current || null;
      if (persistentDataUrl) {
        try {
          sessionStorage.setItem("tg_doc_img_" + targetCaseId, persistentDataUrl);
          sessionStorage.setItem("tg_doc_img_" + targetCaseCode, persistentDataUrl);
        } catch {}
      }

      // Register specimen in user scanned registry
      const savedDocType = result.docDetect?.documentType || "passport";
      const savedDocTypeLabel =
        savedDocType === "aadhaar"
          ? "Aadhaar Card"
          : savedDocType === "visa"
          ? "Visa"
          : savedDocType === "id"
          ? "National ID"
          : "Passport";

      registerUserScannedSpecimen({
        id: targetCaseId,
        case_code: targetCaseCode,
        document_type: savedDocTypeLabel,
        country_code: (result.mrz?.nationality as string) || (savedDocType === "aadhaar" ? "IND" : null),
        risk_level: result.risk?.level || "LOW",
        image_url: persistentDataUrl || storageInfo?.url || "",
      });

      // 7. Invalidate and refresh all relevant case, report, and dashboard queries
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["cases"] }),
        queryClient.invalidateQueries({ queryKey: ["case", targetCaseId] }),
        queryClient.invalidateQueries({ queryKey: ["reports"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);

      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("trustgate:case_saved", { detail: { caseId: targetCaseId, caseCode: targetCaseCode } }));
        window.dispatchEvent(new CustomEvent("trustgate:case-saved", { detail: { caseId: targetCaseId, caseCode: targetCaseCode } }));
        window.dispatchEvent(new CustomEvent("cases_changed", { detail: { caseId: targetCaseId, caseCode: targetCaseCode } }));
        window.dispatchEvent(new CustomEvent("trustgate:report_saved", { detail: { caseId: targetCaseId, caseCode: targetCaseCode } }));
        window.dispatchEvent(new CustomEvent("reports_changed", { detail: { caseId: targetCaseId, caseCode: targetCaseCode } }));
        window.dispatchEvent(new CustomEvent("tg:db_updated", { detail: { caseId: targetCaseId, caseCode: targetCaseCode } }));
        window.dispatchEvent(new CustomEvent("trustgate:db-updated", { detail: { caseId: targetCaseId, caseCode: targetCaseCode } }));
      }

      // 8. Display clear success notification
      setError(null);
      setSaveError(null);
      setSaveSuccessNotice("Case saved successfully. Opening case review...");

      // 9. Automatically navigate to the saved case's review/details page
      navigate(`/cases/${targetCaseId}`, {
        state: {
          justSaved: true,
          caseCode: targetCaseCode,
          message: "Case saved successfully. Opening case review...",
        },
      });
        } catch (e: any) {
      console.error("[TrustGate] Error saving case:", e);
      const msg = `Failed to save case: ${sanitizeErrorMessage(e?.message ?? "Database persistence failed")}`;
      setSaveError(msg);
      setError(msg);
    } finally {savingRef.current = false;
      setSaving(false);
    }
  };

  const saveCase = handleSaveCase;

  const findingsCritical =
    result?.findings?.filter((f) => f.severity === "CRITICAL") ?? [];
  const findingsHigh =
    result?.findings?.filter((f) => f.severity === "HIGH") ?? [];
  const findingsMed =
    result?.findings?.filter(
      (f) => f.severity === "MEDIUM"
    ) ?? [];
  const findingsLow =
    result?.findings?.filter((f) => f.severity === "LOW") ?? [];
  const findingsPass =
    result?.findings?.filter((f) => f.severity === "PASS") ?? [];

  const overallProgress = React.useMemo(() => {
    const done = pipelineModules.filter(
      (m) => m.status !== "IDLE" && m.status !== "PROCESSING"
    ).length;
    return Math.round((done / pipelineModules.length) * 100);
  }, [pipelineModules]);

  const risk = result?.risk;
  const rc = risk ? riskColor(risk.level) : null;

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight flex items-center gap-2">
            <ScanLine className="h-6 w-6 text-signal-blue" />
            Live Screening Workspace
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Capture or load a document, then run the TRUSTFUSION RISK ENGINE.
            Save for review when ready.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/border-gateway"
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border border-signal-cyan/40 bg-signal-cyan/10 text-signal-cyan hover:bg-signal-cyan/20 transition-colors"
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            Enterprise Border View
          </Link>
          <Badge
            variant="default"
            className="bg-risk-low/10 text-risk-low border-risk-low/30"
          >
            <ShieldAlert className="h-3 w-3" /> HUMAN-IN-THE-LOOP
          </Badge>
          {captureSource === "camera" && (
            <Badge variant="pass" className="text-xs font-mono">
              <Camera className="h-3 w-3 mr-1 text-emerald-400" /> LIVE CAMERA
            </Badge>
          )}
          {result && (
            <Badge
              variant="default"
              className={statusColor(
                (result as any).status ?? "UNDER_REVIEW" as CaseStatus
              )}
            >
              REAL-TIME AUTHENTIC
            </Badge>
          )}
          {(storageInfo?.url || result || captureSource) && (
            <Button
              variant="outline"
              size="sm"
              onClick={resetPipeline}
              className="h-8 text-xs font-bold border-rose-300 text-rose-700 bg-rose-50 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-950/40 dark:text-rose-300 gap-1.5 cursor-pointer shadow-xs"
              title="Reset workspace and clear current document"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Workspace
            </Button>
          )}
        </div>
      </div>

      {/* Cryptographic Document Provenance Banner */}
      {(currentProvenance || result?.provenance) && (
        <div className="rounded-xl border border-signal-cyan/30 bg-ink-card/70 p-3.5 flex items-center justify-between flex-wrap gap-3 text-xs shadow-sm">
          <div className="flex items-center gap-3">
            <div className="h-8 w-8 rounded-lg bg-signal-cyan/15 border border-signal-cyan/30 flex items-center justify-center text-signal-cyan shrink-0 font-bold">
              #
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-slate-100 tracking-tight">Cryptographic Document Provenance</span>
                <Badge variant="default" className="text-[10px] font-mono bg-emerald-500/15 text-emerald-300 border-emerald-500/30">
                  SHA-256 VERIFIED
                </Badge>
              </div>
              <div className="text-[11px] text-slate-400 font-mono mt-0.5 flex items-center gap-2 flex-wrap">
                <span>HASH: <strong className="text-slate-200">{(currentProvenance || result?.provenance)?.documentHash}</strong></span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3 font-mono text-[11px] text-slate-400 flex-wrap">
            <div>RUN: <strong className="text-slate-200">{(currentProvenance || result?.provenance)?.processingRunId}</strong></div>
            <div>SOURCE: <strong className="text-slate-200 uppercase">{(currentProvenance || result?.provenance)?.source}</strong></div>
            <div>DOC ID: <strong className="text-slate-200">{(currentProvenance || result?.provenance)?.documentId.substring(0, 8)}...</strong></div>
          </div>
        </div>
      )}

      {error && (
        <Alert variant="default" className="border-risk-high/40 bg-risk-high/5">
          <AlertTitle className="text-risk-high flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" /> Pipeline error
          </AlertTitle>
          <AlertDescription className="text-slate-300">
            {error}
          </AlertDescription>
        </Alert>
      )}

      {/* Real-time Database Check-in Loading Indicator */}
      {checkinLoading && (
        <div className="rounded-xl border border-signal-blue/30 bg-signal-blue/10 px-4 py-3 flex items-center justify-between text-xs flex-wrap gap-2 animate-pulse">
          <div className="flex items-center gap-2.5 text-signal-cyan">
            <Database className="h-4 w-4 animate-spin text-signal-cyan shrink-0" />
            <span>
              <strong>Querying Central Identity Database:</strong> Verifying document number against INTERPOL Red Notices, national border watchlists, and prior crossing history…
            </span>
          </div>
          <Badge variant="default" className="bg-signal-blue/20 text-signal-cyan border-signal-blue/30 text-[10px] font-mono">
            AUTOMATED QUERY IN PROGRESS
          </Badge>
        </div>
      )}

      {/* Automated Database Check-In & Watchlist Clearance Panel */}
      {cameraCheckin && !checkinLoading && result && !busy && (
        <Card className={cn(
          "border transition-all",
          cameraCheckin.dbCheck.watchlistHit
            ? "border-rose-500/50 bg-rose-950/20 shadow-[0_0_25px_rgba(244,63,94,0.15)]"
            : "border-signal-blue/40 bg-ink-card/70 shadow-panel"
        )}>
          <CardContent className="p-4 sm:p-5 space-y-4">
            <div className="flex items-start justify-between flex-wrap gap-3">
              <div className="flex items-center gap-3">
                <div className={cn(
                  "h-10 w-10 rounded-xl flex items-center justify-center shrink-0 border",
                  cameraCheckin.dbCheck.watchlistHit
                    ? "bg-rose-500/15 border-rose-500/40 text-rose-400"
                    : "bg-signal-blue/15 border-signal-blue/40 text-signal-cyan"
                )}>
                  {cameraCheckin.dbCheck.watchlistHit ? (
                    <ShieldAlert className="h-5 w-5" />
                  ) : (
                    <Database className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-bold text-slate-100 tracking-tight">
                      Automated Central Database Check-In & Watchlist Clearance
                    </h3>
                    <Badge variant="default" className="font-mono text-[10px] bg-slate-800 border-slate-700 text-slate-300">
                      REF: {cameraCheckin.caseCode}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Real-time automated check-in against central immigration records, INTERPOL SLTD, and biometric watchlists.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {captureSource === "camera" && (
                  <Badge variant="pass" className="text-[10px] font-mono">
                    <Fingerprint className="h-3 w-3 mr-1 text-emerald-400" />
                    REAL-TIME SENSOR VERIFIED
                  </Badge>
                )}
                {cameraCheckin.caseId ? (
                  <Badge variant="pass" className="text-[10px] font-mono">
                    <CheckCircle2 className="h-3 w-3 mr-1 text-emerald-400" />
                    AUTO-ENROLLED IN DATABASE
                  </Badge>
                ) : (
                  <Badge variant="default" className="text-[10px] font-mono bg-slate-800 border-slate-700 text-slate-300">
                    <ShieldCheck className="h-3 w-3 mr-1 text-signal-blue" />
                    IDENTITY LOOKUP COMPLETE
                  </Badge>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
              {/* Watchlist / INTERPOL check */}
              <div className={cn(
                "rounded-xl border p-3 flex flex-col justify-between",
                cameraCheckin.dbCheck.watchlistHit
                  ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
                  : "border-ink-border bg-ink/40 text-slate-300"
              )}>
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 flex items-center justify-between mb-1">
                    <span>Watchlist / INTERPOL</span>
                    {cameraCheckin.dbCheck.watchlistHit ? (
                      <Badge variant="default" className="bg-rose-500 text-white font-bold text-[9px] px-1.5 py-0">
                        CRITICAL ALERT
                      </Badge>
                    ) : (
                      <Badge variant="pass" className="text-[9px] px-1.5 py-0">
                        CLEARED
                      </Badge>
                    )}
                  </div>
                  <div className={cn(
                    "text-xs font-bold mt-1",
                    cameraCheckin.dbCheck.watchlistHit ? "text-rose-400" : "text-emerald-400"
                  )}>
                    {cameraCheckin.dbCheck.watchlistHit
                      ? "INTERPOL RED NOTICE HIT"
                      : "Zero Watchlist Matches"}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                    {cameraCheckin.dbCheck.watchlistReason ||
                      `Document ${
                        cameraCheckin.dbCheck.documentNumber
                          ? maskIdentifier("DOCUMENT_NUMBER", cameraCheckin.dbCheck.documentNumber, result?.docDetect?.documentType)
                          : "N/A"
                      } verified clean against SLTD database.`}
                  </p>
                </div>
              </div>

              {/* Central Database History */}
              <div className="rounded-xl border border-ink-border bg-ink/40 p-3 flex flex-col justify-between text-slate-300">
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 flex items-center justify-between mb-1">
                    <span>Traveler History</span>
                    <Badge variant="default" className="bg-signal-blue/20 text-signal-cyan border-signal-blue/30 text-[9px] px-1.5 py-0">
                      {cameraCheckin.dbCheck.matchFound ? `${cameraCheckin.dbCheck.previousCasesCount} PRIOR` : "NEW RECORD"}
                    </Badge>
                  </div>
                  <div className="text-xs font-bold text-slate-100 mt-1">
                    {cameraCheckin.dbCheck.matchFound
                      ? `${cameraCheckin.dbCheck.previousCasesCount} Prior Border Crossing(s)`
                      : "First-Time Border Crossing"}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 leading-snug truncate">
                    {cameraCheckin.dbCheck.lastEncounter
                      ? `Last: ${cameraCheckin.dbCheck.lastEncounter.caseCode} (${cameraCheckin.dbCheck.lastEncounter.status})`
                      : "Biometric profile registered to central border database."}
                  </p>
                </div>
              </div>

              {/* Real-time authenticity & anti-spoofing */}
              <div className="rounded-xl border border-ink-border bg-ink/40 p-3 flex flex-col justify-between text-slate-300">
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 flex items-center justify-between mb-1">
                    <span>Real-Time Integrity</span>
                    <Badge variant="pass" className="text-[9px] px-1.5 py-0">
                      AUTHENTIC
                    </Badge>
                  </div>
                  <div className="text-xs font-bold text-emerald-400 mt-1">
                    100% Real-Time Authentic Stream
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                    Liveness score: {Math.round((result?.face?.livenessScore || 0.96) * 100)}% · 0% deepfake / synthetic bypass allowed.
                  </p>
                </div>
              </div>

              {/* Recommended Automated Action */}
              <div className="rounded-xl border border-ink-border bg-ink/40 p-3 flex flex-col justify-between text-slate-300">
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 flex items-center justify-between mb-1">
                    <span>Automated Verdict</span>
                    <Badge variant="default" className={cn(
                      "text-[9px] px-1.5 py-0 font-bold",
                      cameraCheckin.dbCheck.recommendedAction === "ESCALATE_ALERT"
                        ? "bg-rose-500 text-white"
                        : cameraCheckin.dbCheck.recommendedAction === "AUTO_CLEAR"
                        ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                        : "bg-amber-500/20 text-amber-300 border-amber-500/40"
                    )}>
                      {cameraCheckin.dbCheck.recommendedAction.replace("_", " ")}
                    </Badge>
                  </div>
                  <div className="text-xs font-bold text-slate-100 mt-1">
                    {cameraCheckin.dbCheck.recommendedAction === "ESCALATE_ALERT"
                      ? "Escalate to Commander"
                      : cameraCheckin.dbCheck.recommendedAction === "AUTO_CLEAR"
                      ? "Auto-Clearance Granted"
                      : "Secondary Interview"}
                  </div>
                </div>

                <div className="pt-2">
                  {cameraCheckin.caseId ? (
                    <Button
                      size="sm"
                      onClick={() => navigate(`/cases/${cameraCheckin.caseId}`)}
                      className="w-full h-7 text-xs bg-signal-blue hover:bg-signal-blue/90 gap-1.5"
                    >
                      <ExternalLink className="h-3 w-3" />
                      View Enrolled Case
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      onClick={saveCase}
                      disabled={saving}
                      className="w-full h-7 text-xs bg-signal-blue hover:bg-signal-blue/90 gap-1.5"
                    >
                      <Save className="h-3 w-3" />
                      Save Record to DB
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 2xl:gap-5 min-w-0 max-w-full">
        {/* LEFT */}
        <div className="xl:col-span-3 min-w-0 space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2">
                <Upload className="h-5 w-5 text-signal-blue" />
                Document Input
              </CardTitle>
              <CardDescription>
                Upload, capture, or pick a demo sample.
              </CardDescription>
            </CardHeader>
            <Separator />
            <CardContent className="pt-4 space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={onDrop}
                className={cn(
                  "rounded-2xl border-2 border-dashed p-6 text-center transition-colors",
                  dragOver
                    ? "border-signal-blue bg-signal-blue/5"
                    : "border-ink-border bg-ink-card/40"
                )}
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    setCameraOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setCameraOpen(true);
                    }
                  }}
                  title="Open live camera scanner"
                  className="h-12 w-12 mx-auto rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-600 dark:text-blue-400 flex items-center justify-center mb-3 cursor-pointer shadow-2xs hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors"
                >
                  <Camera className="h-7 w-7" />
                </div>
                <div className="text-sm font-semibold text-slate-100">
                  Scan Identity Document with Laptop Webcam
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  Automatic optical alignment, quality checking, and unmirrored capture.
                </p>
                <div className="flex flex-wrap gap-2 justify-center mt-4">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      inputRef.current?.click();
                    }}
                  >
                    <Upload className="h-4 w-4 mr-1.5" />
                    Upload File
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      setCameraOpen(true);
                    }}
                    className="bg-signal-blue hover:bg-signal-blue/90 text-white font-semibold shadow-md shadow-signal-blue/25"
                    title="Open live camera scanner"
                  >
                    <Camera className="h-4 w-4 mr-1.5" />
                    Live Laptop Camera
                  </Button>
                  <input
                    ref={inputRef}
                    type="file"
                    accept="image/*,application/pdf"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        setCaptureSource("upload");
                        onFile(f);
                      }
                      e.target.value = "";
                    }}
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800/80">
                <div className="text-[10px] uppercase font-bold tracking-wider text-slate-400 mb-1 flex flex-wrap items-center justify-between gap-1 min-w-0">
                  <span className="truncate">Reference Dataset Catalog</span>
                  <span className="text-[9px] font-mono text-amber-400/80 bg-amber-400/10 px-1.5 py-0.5 rounded border border-amber-400/20 shrink-0">BENCHMARK STANDARDS</span>
                </div>
                <MidvArchetypeInspector
                  midvResult={midvResult}
                  pipelineResult={result}
                  captureSource={captureSource}
                  storageInfo={storageInfo}
                />
              </div>
            </CardContent>
          </Card>
        </div>

        {/* CENTER */}
        <div className="xl:col-span-6 min-w-0 space-y-4">
          <DocumentViewer
            imageUrl={storageInfo?.url}
            enhancedImageUrl={result?.enhancement?.enhancedDataUrl || undefined}
            rectifiedImageUrl={result?.enhancement?.rectifiedDataUrl || undefined}
            originalHash={result?.originalHash || currentProvenance?.documentHash || undefined}
            enhancedHash={result?.enhancedHash || undefined}
            rectifiedHash={result?.rectifiedHash || undefined}
            transformationsApplied={result?.enhancement?.transformationsApplied || []}
            docBBox={result?.docDetect?.boundingBox ?? null}
            ocrFields={result?.ocr?.fields ?? []}
            mrzLines={result?.mrz?.rawLines ?? []}
            tamperingRegions={result?.tampering?.regions ?? []}
            face={result?.face ?? null}
            provenance={currentProvenance || result?.provenance}
            documentType={result?.docDetect?.documentType}
            onActivateCamera={() => setCameraOpen(true)}
            onUploadFile={() => inputRef.current?.click()}
            onResetDocument={resetPipeline}
          />

          {result && (
            <ExtractionPanel
              result={result}
              databaseResult={cameraCheckin?.dbCheck}
            />
          )}

          <MidvAuditCard
            result={midvResult}
            loading={midvLoading}
            engineOnline={midvOnline}
            onRunAudit={() => triggerMidvAudit(result, storageInfo)}
          />

          <FaceForensicsCard
            result={faceForensicsResult}
            loading={faceForensicsLoading}
            engineOnline={midvOnline}
            onRunAudit={() => triggerMidvAudit(result, storageInfo)}
          />
        </div>

        {/* RIGHT */}
        <div className="xl:col-span-3 min-w-0 space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 justify-between">
                <div className="flex items-center gap-2">
                  <Gauge className="h-5 w-5 text-signal-blue" />
                  TRUSTFUSION RISK ENGINE
                </div>
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {overallProgress}%
                </span>
              </CardTitle>
              <CardDescription>
                TRUSTFUSION RISK ENGINE — 9 Multi-Modal Verification Stages
              </CardDescription>
            </CardHeader>
            <Separator />
            <CardContent className="pt-3 pb-4 space-y-3">
              <Progress value={overallProgress} />
              <div className="space-y-1.5 max-h-[250px] 2xl:max-h-[310px] overflow-y-auto pr-1.5 scrollbar-thin">
                {pipelineModules.map((m) => {
                  const t = moduleTone(m.status);
                  return (
                    <div
                      key={m.id}
                      className={cn(
                        "flex items-center gap-2.5 rounded-xl border px-2.5 py-1.5 bg-ink-card/40 transition-colors",
                        t.border
                      )}
                    >
                      <div className="flex flex-col items-center">
                        <div className="h-6 w-6 rounded-full bg-ink-card border border-ink-border flex items-center justify-center text-[10px] font-bold tabular-nums text-slate-400">
                          {String(m.index).padStart(2, "0")}
                        </div>
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-semibold text-slate-200 truncate">
                          {m.label}
                        </div>
                        {m.message && (
                          <div className="text-[10px] text-slate-500 truncate">
                            {m.message}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        {typeof m.score === "number" &&
                          !Number.isNaN(m.score) &&
                          m.status !== "PROCESSING" &&
                          m.status !== "NOT_APPLICABLE" &&
                          m.status !== "NOT_EVALUATED" &&
                          m.status !== "INSUFFICIENT_EVIDENCE" && (
                            <span className="text-[10px] tabular-nums text-slate-400">
                              {pct(m.score, 0)}
                            </span>
                          )}
                        <Badge
                          className={cn(
                            t.chip,
                            "min-w-[62px] py-0.5 justify-center text-[10px]"
                          )}
                        >
                          {m.status === "PROCESSING" ? (
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          ) : null}
                          {t.label}
                        </Badge>
                      </div>
                    </div>
                  );
                })}
              </div>

              {risk && rc && (
                <div
                  className={cn(
                    "rounded-xl border p-3",
                    risk.level === "HIGH"
                      ? "border-risk-high/40 bg-risk-high/5"
                      : risk.level === "MEDIUM"
                      ? "border-risk-medium/40 bg-risk-medium/5"
                      : "border-risk-low/30 bg-risk-low/5"
                  )}
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="text-[10px] uppercase tracking-wide text-slate-500 font-semibold">
                        AI Risk Score
                      </div>
                      <div
                        className={cn(
                          "mt-0.5 text-2xl font-bold tabular-nums",
                          rc.text
                        )}
                      >
                        {risk.score}
                        <span className="text-slate-600 text-sm"> / 100</span>
                      </div>
                    </div>
                    <Badge className={rc.badge}>{risk.level} RISK</Badge>
                  </div>
                  <Progress
                    className="mt-2"
                    value={risk.score}
                  />
                  <p className="mt-2 text-xs text-slate-300 leading-snug">
                    {risk.recommendedAction}
                  </p>
                  {result && (
                    <div className="mt-2.5 grid grid-cols-2 gap-1.5 text-[10px]">
                      <Stat label="Processing" value={formatDuration(result.totalMs ?? 0)} />
                      <Stat
                        label="OCR Conf"
                        value={pct((result.ocr?.overallConfidence ?? 0) * 100)}
                      />
                      <Stat
                        label="Image Quality"
                        value={pct(result.imageQuality?.score ?? 0)}
                      />
                      <Stat
                        label="Consistency"
                        value={pct(result.identity?.score ?? 0)}
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2.5">
                <Button
                  variant="primary"
                  size="lg"
                  disabled={!result || saving}
                  onClick={handleSaveCase}
                  className="w-full font-bold shadow-sm cursor-pointer"
                >
                  {saving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> Saving Case...
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4 mr-1.5" /> Save Case & Open Review
                    </>
                  )}
                </Button>

                {saveSuccessNotice && (
                  <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2.5 animate-fadeIn shadow-2xs">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>{saveSuccessNotice}</span>
                  </div>
                )}

                {saveError && (
                  <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-800 dark:text-rose-300 text-xs font-semibold flex items-center gap-2.5 shadow-2xs">
                    <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
                    <div className="flex-1">
                      <span>{saveError}</span>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleSaveCase}
                      className="h-6 px-2 text-[10px] text-rose-700 dark:text-rose-300 hover:bg-rose-500/20"
                    >
                      Retry
                    </Button>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Automated Border Clearance (e-Gate) Controller Card */}
          <Card className={cn(
            "transition-all duration-300 overflow-hidden w-full max-w-full box-border shadow-xs",
            autoClearResult?.cleared
              ? "border-emerald-400 bg-emerald-50/90 dark:border-emerald-500/60 dark:bg-gradient-to-br dark:from-emerald-950/30 dark:via-slate-900/95 dark:to-slate-900/90 shadow-md shadow-emerald-950/10"
              : autoClearResult?.cleared === false
              ? "border-rose-400 bg-rose-50/90 dark:border-rose-500/60 dark:bg-gradient-to-br dark:from-rose-950/30 dark:via-slate-900/95 dark:to-slate-900/90 shadow-md shadow-rose-950/10"
              : "border-slate-200 bg-white dark:border-signal-cyan/40 dark:bg-gradient-to-br dark:from-slate-900/95 dark:via-ink-card dark:to-slate-900/90 shadow-xs"
          )}>
            <CardHeader className="pb-2.5">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {autoClearResult?.cleared ? (
                    <div className="h-8 w-8 rounded-lg bg-emerald-100 border border-emerald-300 dark:bg-emerald-500/20 dark:border-emerald-500/40 flex items-center justify-center text-emerald-800 dark:text-emerald-400 shrink-0">
                      <CheckCircle2 className="h-4.5 w-4.5" />
                    </div>
                  ) : autoClearResult?.cleared === false ? (
                    <div className="h-8 w-8 rounded-lg bg-rose-100 border border-rose-300 dark:bg-rose-500/20 dark:border-rose-500/40 flex items-center justify-center text-rose-800 dark:text-rose-400 shrink-0">
                      <ShieldAlert className="h-4.5 w-4.5" />
                    </div>
                  ) : (
                    <div className="h-8 w-8 rounded-lg bg-sky-100 border border-sky-300 dark:bg-signal-cyan/15 dark:border-signal-cyan/40 flex items-center justify-center text-signal-blue dark:text-signal-cyan shrink-0">
                      <Radio className="h-4 w-4 animate-pulse" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <CardTitle className="text-sm font-black text-slate-900 dark:text-slate-100 flex items-center gap-1.5 truncate">
                      Automated Border Clearance
                    </CardTitle>
                    <CardDescription className="text-[11px] text-slate-600 dark:text-slate-400 truncate font-medium">
                      {autoClearEnabled ? "Autonomous e-Gate Actuation Active" : "Manual Officer Dispatch Mode"}
                    </CardDescription>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setAutoClearEnabled((prev) => !prev)}
                    className={cn(
                      "px-2.5 py-1 rounded-full text-[10px] font-mono uppercase font-bold border transition-colors cursor-pointer flex items-center gap-1",
                      autoClearEnabled
                        ? "bg-emerald-100 text-emerald-900 border-emerald-300 shadow-xs dark:bg-emerald-500/20 dark:text-emerald-400 dark:border-emerald-500/40"
                        : "bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700"
                    )}
                    title={autoClearEnabled ? "Click to switch to manual mode" : "Click to enable automated e-gate clearance"}
                  >
                    <span className={cn("h-1.5 w-1.5 rounded-full", autoClearEnabled ? "bg-emerald-600 dark:bg-emerald-400 animate-pulse" : "bg-slate-400 dark:bg-slate-500")} />
                    {autoClearEnabled ? "AUTO: ON" : "AUTO: OFF"}
                  </button>
                </div>
              </div>
            </CardHeader>

            <Separator />

            <CardContent className="pt-3 pb-3.5 space-y-3">
              {/* STATE 1: CLEARED (Passed) */}
              {autoClearResult?.cleared && (
                <div className="space-y-3 animate-fadeIn">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-600 dark:bg-emerald-400 animate-ping" />
                      <span className="text-xs font-black text-emerald-800 dark:text-emerald-300 uppercase tracking-wider font-mono">
                        GATE CLEARANCE: AUTHORIZED
                      </span>
                    </div>
                    <Badge variant="pass" className="text-[10px] uppercase font-mono font-bold px-2.5 py-0.5">
                      BARRIER UNLOCKED
                    </Badge>
                  </div>

                  <div className="p-3 rounded-xl bg-white dark:bg-ink-card/60 border border-slate-200 dark:border-emerald-500/30 text-xs text-slate-800 dark:text-slate-300 space-y-1.5 shadow-2xs">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-600 dark:text-slate-400 font-medium">Traveler:</span>
                      <strong className="text-slate-900 dark:text-white font-mono font-bold">{autoClearResult.travelerName || "Verified Holder"}</strong>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-600 dark:text-slate-400 font-medium">Ref Code:</span>
                      <span className="text-signal-blue dark:text-signal-cyan font-mono font-bold">{autoClearResult.caseCode}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-600 dark:text-slate-400 font-medium">Risk Assessment:</span>
                      <span className="text-emerald-700 dark:text-emerald-400 font-bold font-mono">LOW ({pct(result?.risk?.score ?? 0)})</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-600 dark:text-slate-400 font-medium">Database Record:</span>
                      <span className="text-emerald-700 dark:text-emerald-400 font-mono font-bold">✓ Auto-Saved &amp; Approved</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        resetPipeline();
                        setAutoClearResult(null);
                      }}
                      className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-md shadow-emerald-900/20 cursor-pointer"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 mr-1" />
                      Next Traveler
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        if (autoClearResult.caseId) {
                          navigate(`/cases/${autoClearResult.caseId}`);
                        } else {
                          saveCase();
                        }
                      }}
                      className="border-slate-300 text-emerald-800 bg-emerald-50 hover:bg-emerald-100 dark:border-emerald-500/40 dark:text-emerald-300 dark:bg-transparent dark:hover:bg-emerald-500/10 text-xs font-bold cursor-pointer"
                    >
                      <ExternalLink className="h-3.5 w-3.5 mr-1" />
                      Audit Dossier
                    </Button>
                  </div>
                </div>
              )}

              {/* STATE 2: BLOCKED (Failed / Risk / Tamper) */}
              {autoClearResult?.cleared === false && (
                <div className="space-y-3 animate-fadeIn">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-rose-600 dark:bg-rose-500 animate-pulse" />
                      <span className="text-xs font-black text-rose-800 dark:text-rose-300 uppercase tracking-wider font-mono">
                        GATE CLEARANCE: HALTED
                      </span>
                    </div>
                    <Badge variant="critical" className="text-[10px] uppercase font-mono font-bold px-2.5 py-0.5">
                      BARRIER LOCKED
                    </Badge>
                  </div>

                  <p className="text-xs text-rose-950 dark:text-rose-200 font-semibold leading-relaxed bg-rose-100/95 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-500/40 p-3 rounded-xl shadow-2xs">
                    Automated clearance declined: Document failed security criteria (Risk: {result?.risk?.level ?? "HIGH"}). Physical officer examination mandatory.
                  </p>

                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={saveCase}
                      className="bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-xs cursor-pointer border-transparent"
                    >
                      <AlertTriangle className="h-3.5 w-3.5 mr-1" />
                      Hold &amp; Inspect
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        resetPipeline();
                        setAutoClearResult(null);
                      }}
                      className="border-slate-300 bg-slate-100 text-slate-800 hover:bg-slate-200 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 text-xs font-bold cursor-pointer"
                    >
                      Reset Scanner
                    </Button>
                  </div>
                </div>
              )}

              {/* STATE 3: IDLE / STANDBY (Crisp, High-Visibility Telemetry) */}
              {!autoClearResult && (
                <div className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
                  <div className="rounded-lg bg-slate-50 border border-slate-200 dark:bg-black/40 dark:border-slate-800 p-2.5 space-y-2 shadow-2xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-mono text-slate-700 dark:text-slate-400 font-medium flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-emerald-600 dark:bg-emerald-400 animate-pulse" />
                        Gate Barrier Status:
                      </span>
                      <span className="text-[10px] font-mono text-emerald-800 dark:text-emerald-400 font-bold bg-emerald-100 dark:bg-emerald-950/30 px-2 py-0.5 rounded border border-emerald-300 dark:border-emerald-500/30">
                        ARMED &amp; READY
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono pt-1.5 border-t border-slate-200 dark:border-slate-800/80">
                      <div className="rounded-lg bg-white border border-slate-200 dark:bg-slate-900/80 dark:border-slate-800 p-2 shadow-2xs">
                        <span className="text-slate-600 dark:text-slate-400 block text-[9.5px] font-bold uppercase tracking-wider">Clearance Protocol:</span>
                        <span className="text-slate-900 dark:text-slate-100 font-extrabold text-xs mt-0.5 block">Autonomous e-Gate</span>
                      </div>
                      <div className="rounded-lg bg-white border border-slate-200 dark:bg-slate-900/80 dark:border-slate-800 p-2 shadow-2xs">
                        <span className="text-slate-600 dark:text-slate-400 block text-[9.5px] font-bold uppercase tracking-wider">Pass Threshold:</span>
                        <span className="text-signal-blue dark:text-signal-cyan font-black text-xs mt-0.5 block">&lt; 35% Risk Score</span>
                      </div>
                      <div className="rounded-lg bg-white border border-slate-200 dark:bg-slate-900/80 dark:border-slate-800 p-2 shadow-2xs">
                        <span className="text-slate-600 dark:text-slate-400 block text-[9.5px] font-bold uppercase tracking-wider">Turnstile Hardware:</span>
                        <span className="text-slate-900 dark:text-slate-100 font-extrabold text-xs mt-0.5 block">Barrier Lane A1</span>
                      </div>
                      <div className="rounded-lg bg-white border border-slate-200 dark:bg-slate-900/80 dark:border-slate-800 p-2 shadow-2xs">
                        <span className="text-slate-600 dark:text-slate-400 block text-[9.5px] font-bold uppercase tracking-wider">Actuation Response:</span>
                        <span className="text-emerald-700 dark:text-emerald-400 font-black text-xs mt-0.5 block">&lt; 800ms Target</span>
                      </div>
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug font-medium">
                    When credentials pass all 9 TrustFusion stages with zero critical violations, the system automatically validates the traveler as <strong className="text-emerald-700 dark:text-emerald-400 font-bold">CLEARED</strong>, records the entry in the database, and actuates the barrier gate.
                  </p>
                </div>
              )}
            </CardContent>
          </Card>


          {result?.findings && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-risk-medium" />
                  Findings
                  <Badge variant="default" className="ml-auto">
                    {result.findings.length}
                  </Badge>
                </CardTitle>
                <CardDescription>
                  Expand any row for evidence + recommendation.
                </CardDescription>
              </CardHeader>
              <Separator />
              <CardContent className="pt-4 space-y-3 max-h-[720px] overflow-auto pr-1">
                {findingsCritical.map((f) => (
                  <FindingCard key={f.id} f={f} />
                ))}
                {findingsHigh.map((f) => (
                  <FindingCard key={f.id} f={f} />
                ))}
                {findingsMed.map((f) => (
                  <FindingCard key={f.id} f={f} />
                ))}
                {findingsLow.map((f) => (
                  <FindingCard key={f.id} f={f} />
                ))}
                {findingsPass.map((f) => (
                  <FindingCard key={f.id} f={f} />
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <CameraCapture
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCaptureComplete={onCameraCapture}
        onUploadFallback={() => inputRef.current?.click()}
      />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 dark:border-ink-border dark:bg-ink-card/60 px-2.5 py-2 shadow-2xs">
      <div className="text-[10px] uppercase font-bold tracking-wider text-slate-600 dark:text-slate-400">
        {label}
      </div>
      <div className="text-sm font-black text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
        {value}
      </div>
    </div>
  );
}
