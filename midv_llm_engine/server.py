"""
TRUSTGATE AI BILLION — MIDV-2020 & MULTI-MODAL FORENSIC ENGINE SERVER
Unified FastAPI Microservice hosting:
1. TrustGate-FusionNet (16-feature neural risk inference, training, and explainable failure reasons)
2. Authoritative Dataset Catalog (MIDV-2020, MIDV-500, FaceForensics++, ICDAR DocTamper, IDNet)
3. PaddleOCR PP-OCRv4 Multi-Lingual Engine
4. Document Forensics Engine (Error Level Analysis & 2D FFT Spectral Tampering)
5. Biometric Deepfake & Presentation Attack Detector
"""

import os
import sys
import json
import hmac
import time
import base64
import io
import logging
from pathlib import Path
from typing import Dict, Any, List, Optional

import numpy as np
from PIL import Image
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
import uvicorn

# Decompression-bomb guard (40 MP cap)
Image.MAX_IMAGE_PIXELS = 40_000_000
MAX_IMAGE_BYTES = 20 * 1024 * 1024
logger = logging.getLogger("trustgate.ai")

# Ensure project root is in sys.path
WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(WORKSPACE_ROOT))

from midv_llm_engine.dataset import (
    FEATURE_NAMES,
    CLASS_NAMES,
    extract_features_from_dict,
    CACHE_DIR
)
from midv_llm_engine.trainer import train_model

from ai.paddleocr.engine import PaddleOcrEngine, calculate_sha256
from ai.paddleocr.ocr_service import PaddleOcrService
from ai.document_forensics.tampering import DocumentForensicsEngine
from ai.deepfake_detection.detector import DeepfakePresentationAttackDetector

PORT = 8000

app = FastAPI(
    title="TrustGate AI — Forensic Microservice & MIDV-2020 Neural Engine",
    version="3.0.0",
    description="Unified Forensic Microservice for AI-Based Fake Identity & Document Screening"
)

_DEFAULT_ALLOWED_ORIGINS = [
    "https://trustgate-ai-ten.vercel.app",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
]
_env_origins = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "").split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_env_origins or _DEFAULT_ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-API-Key"],
)

# Engine Singletons
ocr_engine = PaddleOcrEngine()
ocr_service = PaddleOcrService()
forensics_engine = DocumentForensicsEngine()
deepfake_detector = DeepfakePresentationAttackDetector()

WEIGHTS_PATH = WORKSPACE_ROOT / "midv_llm_engine" / "models" / "trustgate_fusionnet_weights.json"

def load_weights() -> Dict[str, Any]:
    if not WEIGHTS_PATH.exists():
        train_model(epochs=30)
    with open(WEIGHTS_PATH, "r", encoding="utf-8") as f:
        return json.load(f)

CURRENT_MODEL = load_weights()

def decode_image(b64_str: str) -> Image.Image:
    if not b64_str or not isinstance(b64_str, str):
        raise HTTPException(status_code=400, detail="Empty image payload.")
    if "," in b64_str:
        b64_str = b64_str.split(",", 1)[1]
    if len(b64_str) > int(MAX_IMAGE_BYTES * 1.4):
        raise HTTPException(status_code=413, detail="Image payload exceeds 20 MB limit.")
    try:
        data = base64.b64decode(b64_str, validate=True)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid base64 image encoding.")
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Decoded image exceeds 20 MB limit.")
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
        return img.convert("RGB")
    except Image.DecompressionBombError:
        raise HTTPException(status_code=413, detail="Image dimensions exceed safety limit.")
    except Exception:
        raise HTTPException(status_code=400, detail="Malformed or unsupported image file.")

# Request Models
class OcrRequest(BaseModel):
    image_base64: str
    document_id: str
    processing_run_id: str
    image_hash: Optional[str] = None
    capture_source: str = "UPLOAD"
    text_hint: Optional[str] = None
    enhanced_image_base64: Optional[str] = None
    rectified_image_base64: Optional[str] = None
    document_type_hint: Optional[str] = None

class ForensicsRequest(BaseModel):
    image_base64: str
    document_id: str
    processing_run_id: str
    image_hash: Optional[str] = None
    photo_bbox: Optional[List[int]] = None

class DeepfakeRequest(BaseModel):
    face_base64: str
    document_id: str
    processing_run_id: str
    image_hash: Optional[str] = None
    reference_doc_face_base64: Optional[str] = None

class PredictRequest(BaseModel):
    features: Optional[List[float]] = None
    sample: Optional[Dict[str, Any]] = None

class TrainRequest(BaseModel):
    epochs: int = Field(default=50, ge=1, le=200)
    samples_per_class: int = Field(default=400, ge=10, le=2000)

@app.get("/health")
def health():
    return {
        "status": "HEALTHY",
        "service": "TrustGate AI Unified Forensic Engine",
        "version": "3.0.0-fusionnet-10benchmark",
        "models": {
            "fusionnet": CURRENT_MODEL["version"],
            "paddleocr": ocr_engine.version,
            "forensics": forensics_engine.version,
            "deepfake": deepfake_detector.version
        },
        "accuracy": CURRENT_MODEL["training_metadata"]["final_val_accuracy"],
        "offline_ready": True,
        "backend": "ONNX Runtime / AVX2 CPU"
    }

@app.get("/datasets/catalog")
def datasets_catalog():
    catalog_path = CACHE_DIR / "midv_2020_archetypes.json"
    if catalog_path.exists():
        with open(catalog_path, "r", encoding="utf-8") as f:
            return json.load(f)
    return {"catalog_version": "2020.1", "total_archetypes": 25}

@app.get("/model/status")
def model_status():
    return {
        "model_name": CURRENT_MODEL["model_name"],
        "version": CURRENT_MODEL["version"],
        "architecture": CURRENT_MODEL["architecture"],
        "training_metadata": CURRENT_MODEL["training_metadata"],
        "status": "ACTIVE_PRODUCTION"
    }

@app.post("/model/train")
def trigger_training(req: TrainRequest, x_api_key: Optional[str] = Header(default=None)):
    expected_key = os.getenv("TRUSTGATE_AI_API_KEY", "").strip()
    if expected_key:
        if not x_api_key or not hmac.compare_digest(x_api_key.strip(), expected_key):
            raise HTTPException(status_code=401, detail="Unauthorized: invalid API key.")
    elif os.getenv("TRUSTGATE_ENV", "development").lower() == "production":
        raise HTTPException(status_code=403, detail="Training endpoint disabled without TRUSTGATE_AI_API_KEY.")
    global CURRENT_MODEL
    res = train_model(epochs=req.epochs, samples_per_class=req.samples_per_class)
    CURRENT_MODEL = res
    return {
        "status": "SUCCESS",
        "final_accuracy": res["training_metadata"]["final_val_accuracy"],
        "final_loss": res["training_metadata"]["final_val_loss"],
        "epochs_trained": req.epochs
    }

@app.post("/model/predict")
def predict_features(req: PredictRequest):
    start = time.perf_counter()
    if req.features:
        feats = req.features
    elif req.sample:
        feats = extract_features_from_dict(req.sample)
    else:
        raise HTTPException(status_code=400, detail="Must provide 'features' or 'sample'")

    means = CURRENT_MODEL["normalization"]["means"]
    stds = CURRENT_MODEL["normalization"]["stds"]
    w1 = np.array(CURRENT_MODEL["weights"]["w1"])
    b1 = np.array(CURRENT_MODEL["weights"]["b1"])
    w2 = np.array(CURRENT_MODEL["weights"]["w2"])
    b2 = np.array(CURRENT_MODEL["weights"]["b2"])
    w3 = np.array(CURRENT_MODEL["weights"]["w3"])
    b3 = np.array(CURRENT_MODEL["weights"]["b3"])
    w4 = np.array(CURRENT_MODEL["weights"]["w4"])
    b4 = np.array(CURRENT_MODEL["weights"]["b4"])

    # Normalize
    norm_x = np.array([(feats[i] - means[i]) / stds[i] for i in range(16)], dtype=np.float32)

    # Forward pass
    def lrelu(x): return np.where(x > 0, x, 0.01 * x)
    a1 = lrelu(np.dot(norm_x, w1) + b1)
    a2 = lrelu(np.dot(a1, w2) + b2)
    a3 = lrelu(np.dot(a2, w3) + b3)
    z4 = np.dot(a3, w4) + b4
    exp_z = np.exp(z4 - np.max(z4))
    probs = (exp_z / np.sum(exp_z)).tolist()

    pred_idx = int(np.argmax(probs))
    pred_class = CLASS_NAMES[pred_idx]
    confidence = probs[pred_idx]

    inference_ms = round((time.perf_counter() - start) * 1000, 2)

    return {
        "predicted_class": pred_class,
        "predicted_class_id": pred_idx,
        "confidence": round(confidence, 4),
        "authenticity_score": round(probs[0] * 100.0, 1),
        "is_genuine": pred_class == "GENUINE_AUTHENTIC",
        "class_probabilities": {name: round(p, 4) for name, p in zip(CLASS_NAMES, probs)},
        "inference_ms": inference_ms
    }

@app.post("/verify")
def verify_document(payload: Dict[str, Any]):
    """Full forensic audit with explainable failure reasons."""
    start = time.perf_counter()
    feats = extract_features_from_dict(payload)
    pred = predict_features(PredictRequest(features=feats))

    failure_reasons = []
    if not pred["is_genuine"]:
        if pred["predicted_class"] == "DOCUMENT_TAMPERED":
            failure_reasons.append({
                "factor": "DOCUMENT_TAMPERING",
                "finding": "High boundary gradient delta and compression discrepancies detected in visual photo zone.",
                "explanation": "Digital splicing or copy-move forgery altering document portrait.",
                "directive": "Officer must divert subject to Secondary Inspection for physical tactile verification."
            })
        elif pred["predicted_class"] == "MRZ_CORRUPTED":
            failure_reasons.append({
                "factor": "MRZ_CHECKSUM_FAILURE",
                "finding": "ICAO Doc 9303 modulo-10 check digit mismatch.",
                "explanation": "Discrepancy between encoded check digits and optical character data.",
                "directive": "Examine Machine Readable Zone under UV/IR lighting and verify passport authenticity."
            })
        elif pred["predicted_class"] == "GEOMETRY_FABRICATED":
            failure_reasons.append({
                "factor": "GEOMETRIC_FABRICATION",
                "finding": "Aspect ratio conformity delta exceeds tolerance.",
                "explanation": "Document perimeter and quad corner homography do not match standard ID-1/ID-3 specifications.",
                "directive": "Measure document dimensions against physical calibration template."
            })
        elif pred["predicted_class"] == "BIOMETRIC_DEEPFAKE":
            failure_reasons.append({
                "factor": "BIOMETRIC_DEEPFAKE",
                "finding": "Disrupted corneal reflection angle and high-frequency GAN upsampling residuals.",
                "explanation": "Synthetically generated or face-swapped biometric portrait.",
                "directive": "Perform biometric capture with live depth sensor and challenge-response liveness."
            })
        elif pred["predicted_class"] == "SPOOF_PRESENTATION":
            failure_reasons.append({
                "factor": "PRESENTATION_ATTACK",
                "finding": "Static image presentation attack (zero micro-motion).",
                "explanation": "Subject presented printed paper or smartphone display rather than live face.",
                "directive": "Instruct subject to remove occlusions and face the optical biometric sensor directly."
            })

    inference_ms = round((time.perf_counter() - start) * 1000, 2)
    return {
        **pred,
        "failure_reasons": failure_reasons,
        "failure_reasons_count": len(failure_reasons),
        "total_audit_ms": inference_ms
    }

# API v1 Endpoints (Matching ai/inference/service.py)
@app.post("/api/v1/ocr")
def process_ocr(req: OcrRequest):
    try:
        t0 = time.perf_counter()
        img = decode_image(req.image_base64)
        raw_bytes = req.image_base64.encode("utf-8")
        computed_hash = req.image_hash or calculate_sha256(raw_bytes)

        # PASS 1: Original Image
        pass1_res = ocr_service.process_document(
            image_input=img,
            document_id=req.document_id,
            processing_run_id=req.processing_run_id,
            image_hash=computed_hash,
            capture_source=req.capture_source,
            document_type_hint=req.document_type_hint,
            custom_text_hint=req.text_hint
        )

        passes = [
            {
                "pass_name": "PASS_1_ORIGINAL",
                "image_source": "ORIGINAL",
                "source_image_hash": computed_hash,
                "confidence": pass1_res.get("confidence", 0.0),
                "text": pass1_res.get("text", ""),
                "fields_count": len([f for f in pass1_res.get("structured_fields", {}).values() if f])
            }
        ]

        conflicts = []
        best_res = pass1_res

        # PASS 2: Enhanced Image (if provided)
        if req.enhanced_image_base64:
            try:
                enh_img = decode_image(req.enhanced_image_base64)
                enh_hash = calculate_sha256(req.enhanced_image_base64.encode("utf-8"))
                pass2_res = ocr_service.process_document(
                    image_input=enh_img,
                    document_id=req.document_id,
                    processing_run_id=req.processing_run_id,
                    image_hash=enh_hash,
                    capture_source=req.capture_source,
                    document_type_hint=req.document_type_hint,
                    custom_text_hint=req.text_hint
                )
                passes.append({
                    "pass_name": "PASS_2_ENHANCED",
                    "image_source": "ENHANCED",
                    "source_image_hash": enh_hash,
                    "confidence": pass2_res.get("confidence", 0.0),
                    "text": pass2_res.get("text", ""),
                    "fields_count": len([f for f in pass2_res.get("structured_fields", {}).values() if f])
                })

                # Cross-check fields for OCR_CONFLICT
                sf1 = pass1_res.get("structured_fields", {})
                sf2 = pass2_res.get("structured_fields", {})
                for k in ["document_number", "full_name", "date_of_birth", "expiry_date"]:
                    v1 = sf1.get(k)
                    v2 = sf2.get(k)
                    if v1 and v2 and str(v1).strip().upper() != str(v2).strip().upper():
                        conflicts.append({
                            "field": k,
                            "value_a": str(v1),
                            "value_b": str(v2),
                            "source_a": "ORIGINAL",
                            "source_b": "ENHANCED",
                            "confidence": min(pass1_res.get("confidence", 0.9), pass2_res.get("confidence", 0.9)),
                            "reason": f"Discrepancy detected between raw original and enhanced image OCR for field '{k}'"
                        })

                if pass2_res.get("confidence", 0.0) > best_res.get("confidence", 0.0):
                    best_res = pass2_res
            except Exception as e_pass2:
                print(f"[OCR] Pass 2 notice: {e_pass2}")

        # PASS 3: Rectified Image (if provided)
        if req.rectified_image_base64:
            try:
                rect_img = decode_image(req.rectified_image_base64)
                rect_hash = calculate_sha256(req.rectified_image_base64.encode("utf-8"))
                pass3_res = ocr_service.process_document(
                    image_input=rect_img,
                    document_id=req.document_id,
                    processing_run_id=req.processing_run_id,
                    image_hash=rect_hash,
                    capture_source=req.capture_source,
                    document_type_hint=req.document_type_hint,
                    custom_text_hint=req.text_hint
                )
                passes.append({
                    "pass_name": "PASS_3_RECTIFIED",
                    "image_source": "RECTIFIED",
                    "source_image_hash": rect_hash,
                    "confidence": pass3_res.get("confidence", 0.0),
                    "text": pass3_res.get("text", ""),
                    "fields_count": len([f for f in pass3_res.get("structured_fields", {}).values() if f])
                })

                if pass3_res.get("confidence", 0.0) > best_res.get("confidence", 0.0):
                    best_res = pass3_res
            except Exception as e_pass3:
                print(f"[OCR] Pass 3 notice: {e_pass3}")

        total_latency = round((time.perf_counter() - t0) * 1000, 2)

        return {
            "document_id": req.document_id,
            "processing_run_id": req.processing_run_id,
            "image_hash": computed_hash,
            "model_id": ocr_service.model_id,
            "model_version": ocr_service.model_version,
            "raw_text": best_res.get("text", ""),
            "text": best_res.get("text", ""),
            "lines": pass1_res.get("lines_count", 0),
            "bounding_boxes": best_res.get("bounding_boxes", []),
            "confidence": best_res.get("confidence", 0.0),
            "confidence_mean": best_res.get("confidence", 0.0),
            "confidence_metrics": best_res.get("confidence_metrics", {}),
            "extracted_fields": best_res.get("structured_fields", {}),
            "field_provenance": best_res.get("field_provenance", []),
            "document_type_detected": best_res.get("document_type_detected", "UNKNOWN_DOCUMENT"),
            "passes": passes,
            "conflicts": conflicts,
            "ocr_conflict": len(conflicts) > 0,
            "status": "OCR_CONFLICT" if len(conflicts) > 0 else (best_res.get("status", "PASS")),
            "latency_ms": total_latency,
            "capture_source": req.capture_source
        }
    except HTTPException:
        raise
    except Exception:
        logger.exception("OCR processing error")
        raise HTTPException(status_code=500, detail="OCR processing failed.")

@app.post("/api/v1/forensics")
def process_forensics(req: ForensicsRequest):
    try:
        img = decode_image(req.image_base64)
        computed_hash = req.image_hash or calculate_sha256(req.image_base64.encode("utf-8"))
        return forensics_engine.analyze_tampering(
            image_input=img,
            document_id=req.document_id,
            processing_run_id=req.processing_run_id,
            image_hash=computed_hash,
            photo_bbox=req.photo_bbox
        )
    except HTTPException:
        raise
    except Exception:
        logger.exception("Forensics processing error")
        raise HTTPException(status_code=500, detail="Forensics analysis failed.")

@app.post("/api/v1/deepfake")
def process_deepfake(req: DeepfakeRequest):
    try:
        face = decode_image(req.face_base64)
        ref_face = decode_image(req.reference_doc_face_base64) if req.reference_doc_face_base64 else None
        computed_hash = req.image_hash or calculate_sha256(req.face_base64.encode("utf-8"))
        return deepfake_detector.analyze(
            face_input=face,
            document_id=req.document_id,
            processing_run_id=req.processing_run_id,
            image_hash=computed_hash,
            reference_doc_face=ref_face
        )
    except HTTPException:
        raise
    except Exception:
        logger.exception("Deepfake processing error")
        raise HTTPException(status_code=500, detail="Deepfake analysis failed.")

def start_server(port: int = PORT):
    """Entrypoint function called by run_midv_service.py."""
    host = os.getenv("AI_SERVICE_HOST", "127.0.0.1").strip() or "127.0.0.1"
    env_mode = os.getenv("TRUSTGATE_ENV", "development").strip().lower()
    if host not in ("127.0.0.1", "localhost") and env_mode != "production":
        logger.warning(
            "Binding AI service to non-localhost host '%s' without TRUSTGATE_ENV=production.",
            host,
        )
    if env_mode == "production" and not os.getenv("TRUSTGATE_AI_API_KEY", "").strip():
        logger.warning(
            "TRUSTGATE_AI_API_KEY is unset in production mode; /model/train will stay disabled (HTTP 403)."
        )
    uvicorn.run(app, host=host, port=port)

if __name__ == "__main__":
    start_server()
