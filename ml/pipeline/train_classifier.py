"""
TRUSTGATE AI BILLION — Real Local CPU Training & Evaluation Pipeline.

1. Document Classifier (5-class Indian synthetic KYC: aadhaar, pan, passport, visa, voter_id)
   - Lightweight PyTorch ConvNet (trained on real synthetic document images, NOT random tensors)
   - Also compares against a fast scikit-learn histogram/edge LogisticRegression baseline!
   - Evaluates strictly on the untouched held-out test split (zero leakage).
2. Synthetic Tampering Artifact Detector (binary: clean vs controlled splice/overwrite/JPEG-recompress)
   - Generates labeled synthetic manipulations strictly INSIDE each split (no cross-split leakage)
   - Computes real ELA/gradient/noise OpenCV forensic features
   - Trains a calibrated scikit-learn LogisticRegression detector
   - Clearly labeled: SYNTHETIC_MANIPULATION_BENCHMARK (not real government-ID forgery!).

Saves checkpoints under ai/checkpoints/ (git-ignored) and JSON evaluation report
under ml/reports/local_training_eval_report.json (safe to commit — zero PII/images).
"""

from __future__ import annotations

import hashlib
import json
import os
import platform
import random
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Tuple

import cv2
import numpy as np
import torch
import torch.nn as nn
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import Pipeline as SkPipeline
from torch.utils.data import DataLoader, Dataset

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from ml.pipeline.eval_metrics import (
    compute_binary_forgery_metrics,
    compute_multiclass_metrics,
)

SPLITS_DIR = ROOT / "datasets" / "splits"
SPLIT_MANIFEST = ROOT / "datasets" / "manifests" / "split_manifest.json"
CHECKPOINTS_DIR = ROOT / "ai" / "checkpoints"
REPORT_PATH = ROOT / "ml" / "reports" / "local_training_eval_report.json"

CLASS_NAMES = ["aadhaar", "pan", "passport", "visa", "voter_id"]
CLASS_TO_IDX = {c: i for i, c in enumerate(CLASS_NAMES)}


def load_split(split_name: str) -> List[Dict[str, Any]]:
    path = SPLITS_DIR / split_name / "indian_kyc_synthetic.jsonl"
    rows: List[Dict[str, Any]] = []
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            if line.strip():
                rows.append(json.loads(line))
    return rows


def extract_color_edge_features(img_bgr: np.ndarray) -> np.ndarray:
    small = cv2.resize(img_bgr, (64, 40), interpolation=cv2.INTER_AREA)
    hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)
    hist_features = []
    for ch, bins, rng in ((0, 12, (0, 180)), (1, 8, (0, 256)), (2, 8, (0, 256))):
        hist = cv2.calcHist([hsv], [ch], None, [bins], rng).flatten()
        hist = hist / max(1.0, float(hist.sum()))
        hist_features.append(hist)
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    sobelx = np.abs(cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3))
    sobely = np.abs(cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3))
    spatial = np.array([
        small.shape[1] / max(1.0, small.shape[0]),
        float(gray.mean()) / 255.0,
        float(gray.std()) / 255.0,
        float(sobelx.mean()) / 255.0,
        float(sobely.mean()) / 255.0,
        float(cv2.Laplacian(gray, cv2.CV_32F).var()) / 10000.0,
    ], dtype=np.float32)
    return np.concatenate([*hist_features, spatial]).astype(np.float32)


def extract_forensic_ela_features(img_bgr: np.ndarray) -> np.ndarray:
    resized = cv2.resize(img_bgr, (256, 160), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", resized, [int(cv2.IMWRITE_JPEG_QUALITY), 85])
    if not ok:
        return np.zeros(12, dtype=np.float32)
    recomp = cv2.imdecode(buf, cv2.IMREAD_COLOR)
    diff = cv2.absdiff(resized, recomp).astype(np.float32)
    gray_diff = diff.mean(axis=2)

    # 4x4 block variance to catch localized splice / overwrite anomalies
    bh, bw = gray_diff.shape[0] // 4, gray_diff.shape[1] // 4
    block_means = [
        float(gray_diff[r * bh : (r + 1) * bh, c * bw : (c + 1) * bw].mean())
        for r in range(4)
        for c in range(4)
    ]
    bm = np.array(block_means, dtype=np.float32)

    gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY).astype(np.float32)
    lap = np.abs(cv2.Laplacian(gray, cv2.CV_32F))
    lb = [
        float(lap[r * bh : (r + 1) * bh, c * bw : (c + 1) * bw].std())
        for r in range(4)
        for c in range(4)
    ]
    lbm = np.array(lb, dtype=np.float32)

    return np.array([
        float(gray_diff.mean()),
        float(gray_diff.std()),
        float(gray_diff.max()),
        float(np.percentile(gray_diff, 95)),
        float(np.percentile(gray_diff, 99)),
        float(bm.max() - bm.mean()),
        float(bm.std()),
        float(bm.max() / max(0.05, float(np.median(bm)))),
        float(lap.mean()),
        float(lap.std()),
        float(lbm.max() - lbm.mean()),
        float(lbm.std()),
    ], dtype=np.float32)


def make_synthetic_tamper(img_bgr: np.ndarray, rng: random.Random) -> np.ndarray:
    """Applies a deterministic synthetic manipulation (copy-move splice, text overwrite, or blur patch)."""
    out = img_bgr.copy()
    h, w = out.shape[:2]
    mode = rng.choice(["splice_rect", "text_overwrite", "blur_patch"])
    pw = max(24, int(w * rng.uniform(0.14, 0.28)))
    ph = max(18, int(h * rng.uniform(0.14, 0.28)))
    x = rng.randint(8, max(8, w - pw - 8))
    y = rng.randint(8, max(8, h - ph - 8))

    if mode == "splice_rect":
        sx = rng.randint(8, max(8, w - pw - 8))
        sy = rng.randint(8, max(8, h - ph - 8))
        patch = out[sy : sy + ph, sx : sx + pw].copy()
        patch = cv2.convertScaleAbs(patch, alpha=1.22, beta=18)
        out[y : y + ph, x : x + pw] = patch
    elif mode == "text_overwrite":
        cv2.rectangle(out, (x, y), (x + pw, y + ph), (248, 248, 248), -1)
        cv2.putText(out, "EDITED", (x + 4, y + ph // 2 + 5), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (20, 20, 20), 2)
    else:
        patch = cv2.GaussianBlur(out[y : y + ph, x : x + pw], (9, 9), 0)
        out[y : y + ph, x : x + pw] = patch
    return out


class DocImageDataset(Dataset):
    def __init__(self, rows: List[Dict[str, Any]], img_size: Tuple[int, int] = (96, 64)):
        self.samples: List[Tuple[torch.Tensor, int]] = []
        for r in rows:
            fp = ROOT / r["path"]
            img = cv2.imread(str(fp))
            if img is None:
                continue
            img = cv2.resize(img, img_size, interpolation=cv2.INTER_AREA)
            img = cv2.cvtColor(img, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
            tensor = torch.from_numpy(img).permute(2, 0, 1)
            self.samples.append((tensor, CLASS_TO_IDX[r["label"]]))

    def __len__(self) -> int:
        return len(self.samples)

    def __getitem__(self, idx: int) -> Tuple[torch.Tensor, int]:
        return self.samples[idx]


class CompactDocCNN(nn.Module):
    def __init__(self, num_classes: int = 5):
        super().__init__()
        self.net = nn.Sequential(
            nn.Conv2d(3, 16, 3, padding=1),
            nn.BatchNorm2d(16),
            nn.ReLU(inplace=True),
            nn.MaxPool2d(2),
            nn.Conv2d(16, 32, 3, padding=1),
            nn.BatchNorm2d(32),
            nn.ReLU(inplace=True),
            nn.MaxPool2d(2),
            nn.Conv2d(32, 48, 3, padding=1),
            nn.BatchNorm2d(48),
            nn.ReLU(inplace=True),
            nn.AdaptiveAvgPool2d((2, 2)),
            nn.Flatten(),
            nn.Dropout(0.2),
            nn.Linear(48 * 4, num_classes),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x)


def run_training() -> Dict[str, Any]:
    seed = 42
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    CHECKPOINTS_DIR.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)

    train_rows = load_split("train")
    val_rows = load_split("validation")
    test_rows = load_split("test")
    with open(SPLIT_MANIFEST, "r", encoding="utf-8") as f:
        split_meta = json.load(f)

    # ------------------------------------------------------------------
    # 1. Baseline scikit-learn Document Classifier (HSV + Edge Histogram)
    # ------------------------------------------------------------------
    t0 = time.perf_counter()
    X_tr, y_tr, X_te, y_te = [], [], [], []
    for r in train_rows:
        img = cv2.imread(str(ROOT / r["path"]))
        if img is not None:
            X_tr.append(extract_color_edge_features(img))
            y_tr.append(CLASS_TO_IDX[r["label"]])
    for r in test_rows:
        img = cv2.imread(str(ROOT / r["path"]))
        if img is not None:
            X_te.append(extract_color_edge_features(img))
            y_te.append(CLASS_TO_IDX[r["label"]])

    baseline_clf = SkPipeline([
        ("scaler", StandardScaler()),
        ("clf", LogisticRegression(max_iter=500, random_state=seed)),
    ])
    baseline_clf.fit(np.stack(X_tr), np.array(y_tr))
    base_pred = baseline_clf.predict(np.stack(X_te)).tolist()
    baseline_metrics = compute_multiclass_metrics(y_te, base_pred, CLASS_NAMES)
    baseline_sec = round(time.perf_counter() - t0, 2)

    # ------------------------------------------------------------------
    # 2. Compact PyTorch CNN Document Classifier (5 classes, real images)
    # ------------------------------------------------------------------
    t1 = time.perf_counter()
    train_ds = DocImageDataset(train_rows)
    val_ds = DocImageDataset(val_rows)
    test_ds = DocImageDataset(test_rows)
    train_loader = DataLoader(train_ds, batch_size=64, shuffle=True)
    val_loader = DataLoader(val_ds, batch_size=64, shuffle=False)
    test_loader = DataLoader(test_ds, batch_size=64, shuffle=False)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = CompactDocCNN(num_classes=len(CLASS_NAMES)).to(device)
    optimizer = torch.optim.Adam(model.parameters(), lr=1e-3, weight_decay=1e-4)
    criterion = nn.CrossEntropyLoss()

    epochs = 6
    best_val_acc = -1.0
    history: List[Dict[str, float]] = []
    cnn_ckpt = CHECKPOINTS_DIR / "doc_classifier_cnn_v1.pt"

    for epoch in range(1, epochs + 1):
        model.train()
        total_loss = 0.0
        for xb, yb in train_loader:
            xb, yb = xb.to(device), yb.to(device)
            optimizer.zero_grad()
            logits = model(xb)
            loss = criterion(logits, yb)
            loss.backward()
            optimizer.step()
            total_loss += float(loss.item()) * len(yb)
        avg_loss = total_loss / max(1, len(train_ds))

        model.eval()
        val_correct = 0
        with torch.no_grad():
            for xb, yb in val_loader:
                xb, yb = xb.to(device), yb.to(device)
                preds = model(xb).argmax(dim=1)
                val_correct += int((preds == yb).sum().item())
        val_acc = val_correct / max(1, len(val_ds))
        history.append({"epoch": epoch, "train_loss": round(avg_loss, 4), "val_accuracy": round(val_acc, 4)})
        if val_acc >= best_val_acc:
            best_val_acc = val_acc
            torch.save(model.state_dict(), cnn_ckpt)

    # Final untouched test-set evaluation + latency measurement
    model.load_state_dict(torch.load(cnn_ckpt, map_location=device))
    model.eval()
    cnn_true: List[int] = []
    cnn_pred: List[int] = []
    t_inf = time.perf_counter()
    with torch.no_grad():
        for xb, yb in test_loader:
            xb = xb.to(device)
            preds = model(xb).argmax(dim=1).cpu().tolist()
            cnn_pred.extend(preds)
            cnn_true.extend(yb.tolist())
    inf_ms_per_img = ((time.perf_counter() - t_inf) * 1000.0) / max(1, len(test_ds))
    cnn_metrics = compute_multiclass_metrics(cnn_true, cnn_pred, CLASS_NAMES)
    cnn_sec = round(time.perf_counter() - t1, 2)
    cnn_params = sum(p.numel() for p in model.parameters())
    cnn_sha = hashlib.sha256(cnn_ckpt.read_bytes()).hexdigest()

    # ------------------------------------------------------------------
    # 3. Synthetic Manipulation Artifact Detector (ELA + Laplacian, LR)
    # ------------------------------------------------------------------
    t2 = time.perf_counter()
    tamper_rng = random.Random(seed)
    Xf_tr, yf_tr, Xf_te, yf_te = [], [], [], []
    # Cap at 400 clean + 400 synthetic-tampered for fast reproducible local run (zero cross-split overlap)
    for r in train_rows[:400]:
        img = cv2.imread(str(ROOT / r["path"]))
        if img is None:
            continue
        Xf_tr.append(extract_forensic_ela_features(img))
        yf_tr.append(0)
        Xf_tr.append(extract_forensic_ela_features(make_synthetic_tamper(img, tamper_rng)))
        yf_tr.append(1)
    for r in test_rows:
        img = cv2.imread(str(ROOT / r["path"]))
        if img is None:
            continue
        Xf_te.append(extract_forensic_ela_features(img))
        yf_te.append(0)
        Xf_te.append(extract_forensic_ela_features(make_synthetic_tamper(img, tamper_rng)))
        yf_te.append(1)

    forgery_clf = SkPipeline([
        ("scaler", StandardScaler()),
        ("clf", LogisticRegression(max_iter=500, random_state=seed)),
    ])
    forgery_clf.fit(np.stack(Xf_tr), np.array(yf_tr))
    f_probs = forgery_clf.predict_proba(np.stack(Xf_te))[:, 1].tolist()
    forgery_metrics = compute_binary_forgery_metrics(yf_te, f_probs, threshold=0.5)
    forgery_sec = round(time.perf_counter() - t2, 2)

    report = {
        "schema_version": "1.0.0",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "hardware": {
            "platform": platform.platform(),
            "python": sys.version.split()[0],
            "torch": torch.__version__,
            "device": str(device),
            "cpu_count": os.cpu_count(),
        },
        "dataset": {
            "name": "local_synthetic_indian_kyc",
            "split_sha256": split_meta["split_sha256"],
            "counts": split_meta["counts"],
            "warning": "Synthetic Faker en_IN images only. Does NOT measure real government-ID accuracy or real-world forgery detection.",
        },
        "document_classifier_baseline_lr": {
            "features": "HSV histogram + Sobel/Laplacian edge stats (34-dim)",
            "training_seconds": baseline_sec,
            "test_metrics": baseline_metrics,
        },
        "document_classifier_pytorch_cnn": {
            "architecture": "CompactDocCNN (3 conv blocks + AdaptiveAvgPool + Linear)",
            "parameters": cnn_params,
            "epochs": epochs,
            "training_seconds": cnn_sec,
            "inference_ms_per_image": round(inf_ms_per_img, 3),
            "checkpoint_path": str(cnn_ckpt.relative_to(ROOT)),
            "checkpoint_sha256": cnn_sha,
            "checkpoint_bytes": cnn_ckpt.stat().st_size,
            "history": history,
            "test_metrics": cnn_metrics,
        },
        "synthetic_manipulation_detector_ela_lr": {
            "label_type": "SYNTHETIC_MANIPULATION_BENCHMARK",
            "manipulations": ["splice_rect", "text_overwrite", "blur_patch"],
            "train_pairs": len(yf_tr) // 2,
            "test_pairs": len(yf_te) // 2,
            "training_seconds": forgery_sec,
            "test_metrics": forgery_metrics,
            "caveat": "Evaluates controlled synthetic edits on synthetic images only; NOT validated against real forged government IDs.",
        },
    }

    with open(REPORT_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    return report


if __name__ == "__main__":
    rep = run_training()
    print("=== BASELINE LR DOC CLASSIFIER TEST ===")
    print(json.dumps({k: rep["document_classifier_baseline_lr"]["test_metrics"][k] for k in ("accuracy", "macro_f1")}, indent=2))
    print("=== PYTORCH CNN DOC CLASSIFIER TEST ===")
    print(json.dumps({
        "accuracy": rep["document_classifier_pytorch_cnn"]["test_metrics"]["accuracy"],
        "macro_f1": rep["document_classifier_pytorch_cnn"]["test_metrics"]["macro_f1"],
        "inference_ms_per_image": rep["document_classifier_pytorch_cnn"]["inference_ms_per_image"],
        "checkpoint_sha256": rep["document_classifier_pytorch_cnn"]["checkpoint_sha256"],
    }, indent=2))
    print("=== SYNTHETIC MANIPULATION ELA+LR TEST ===")
    print(json.dumps(rep["synthetic_manipulation_detector_ela_lr"]["test_metrics"], indent=2))
