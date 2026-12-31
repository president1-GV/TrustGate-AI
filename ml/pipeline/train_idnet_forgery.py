"""IDNet-2025 (EST) Forgery Detection & Calibration Benchmark.

Key engineering safeguards:
1. Format shortcut elimination: positive images in IDNet-2025 EST carry a `.png`
   extension (actually JPEG Q=80) while fraud5/fraud6 images are `.jpg` (JPEG Q=75).
   Every image is pre-passed identically in memory through JPEG (default quality=75)
   BEFORE ELA feature extraction or CNN inference. The untouched-corner audit tests
   whether any prior-codec leakage remains.
2. Identity-disjoint splitting: splits are grouped by base identity stem
   (e.g. `generated.photos_v3_0000170`), so forged variants of an identity in
   validation/test NEVER share an authentic twin in train.
3. Honest labeling: IDNet-2025 is a CC-BY-4.0 synthetic identity-document fraud
   dataset (mock Estonia ID template + inpaint_and_rewrite & crop_and_replace
   manipulations). It does NOT calibrate real-world citizen government IDs.
4. Optional MLflow experiment tracking when `mlflow` is installed.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
import random
import sys
import time
from pathlib import Path
from typing import Dict, List, Tuple

import cv2
import numpy as np
from PIL import Image
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from ml.pipeline.eval_metrics import compute_binary_forgery_metrics

DEFAULT_DATA_ROOT = REPO_ROOT / "datasets" / "raw" / "eu" / "idnet_2025" / "extracted" / "EST"
DEFAULT_REPORT_PATH = REPO_ROOT / "ml" / "reports" / "idnet_est_forgery_eval_report.json"
DEFAULT_CHECKPOINT_PATH = REPO_ROOT / "ai" / "checkpoints" / "idnet_est_forgery_resnet18_v1.pt"


def normalize_jpeg_rgb(
    path: Path,
    jpeg_quality: int = 75,
    size: Tuple[int, int] = (320, 200),
    match_source_q75: bool = True,
) -> np.ndarray:
    """Load RGB image, optionally apply Q=75 JPEG first to match fraud5/fraud6 codec, then resize & save identically."""
    with Image.open(path) as im:
        rgb = im.convert("RGB")
        if match_source_q75:
            b0 = io.BytesIO()
            rgb.save(b0, format="JPEG", quality=75)
            b0.seek(0)
            with Image.open(b0) as q75_im:
                rgb = q75_im.convert("RGB")
        if size is not None:
            rgb = rgb.resize(size, Image.Resampling.BILINEAR)
        if jpeg_quality is not None and not match_source_q75:
            buf = io.BytesIO()
            rgb.save(buf, format="JPEG", quality=jpeg_quality)
            buf.seek(0)
            with Image.open(buf) as reenc:
                return np.asarray(reenc.convert("RGB"), dtype=np.uint8)
        return np.asarray(rgb, dtype=np.uint8)


def extract_forensic_features(rgb: np.ndarray, ela_quality: int = 85) -> np.ndarray:
    """Compute compact ELA + high-frequency residual + Laplacian noise descriptors."""
    pil = Image.fromarray(rgb)
    buf = io.BytesIO()
    pil.save(buf, format="JPEG", quality=ela_quality)
    buf.seek(0)
    with Image.open(buf) as recomp:
        ela = np.abs(rgb.astype(np.float32) - np.asarray(recomp.convert("RGB"), dtype=np.float32))

    ela_mag = ela.mean(axis=2)
    # Global + 4x4 grid ELA statistics (mean, std, max, p95)
    feats: List[float] = [
        float(ela_mag.mean()),
        float(ela_mag.std()),
        float(np.percentile(ela_mag, 90)),
        float(np.percentile(ela_mag, 98)),
        float(ela_mag.max()),
    ]
    h, w = ela_mag.shape
    gh, gw = h // 4, w // 4
    grid_means = []
    grid_stds = []
    for r in range(4):
        for c in range(4):
            patch = ela_mag[r * gh : (r + 1) * gh, c * gw : (c + 1) * gw]
            grid_means.append(float(patch.mean()))
            grid_stds.append(float(patch.std()))
    feats.extend([float(np.max(grid_means) - np.min(grid_means)), float(np.std(grid_means)), float(np.max(grid_stds))])
    feats.extend(grid_means)

    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32)
    lap = cv2.Laplacian(gray, cv2.CV_32F)
    blur = cv2.GaussianBlur(gray, (5, 5), 0)
    hf = np.abs(gray - blur)
    feats.extend([
        float(lap.var()),
        float(np.abs(lap).mean()),
        float(np.percentile(np.abs(lap), 95)),
        float(hf.mean()),
        float(hf.std()),
        float(np.percentile(hf, 95)),
    ])
    return np.asarray(feats, dtype=np.float32)


def base_identity_stem(path: Path, attack: str) -> str:
    if attack == "positive":
        return path.stem
    return path.stem.split("_fake_")[0]


def build_identity_disjoint_samples(
    data_root: Path,
    max_per_class: int = 1200,
    seed: int = 42,
) -> Dict[str, List[Dict[str, str]]]:
    """Create identity-disjoint train/val/test splits across positive, fraud5, and fraud6."""
    rng = random.Random(seed)
    pos_files = sorted((data_root / "positive").glob("*.png"))
    f5_files = sorted((data_root / "fraud5_inpaint_and_rewrite").glob("*.jpg"))
    f6_files = sorted((data_root / "fraud6_crop_and_replace").glob("*.jpg"))

    pos_by_stem: Dict[str, Path] = {base_identity_stem(p, "positive"): p for p in pos_files}
    f5_by_stem: Dict[str, List[Path]] = {}
    for p in f5_files:
        f5_by_stem.setdefault(base_identity_stem(p, "fraud5"), []).append(p)
    f6_by_stem: Dict[str, List[Path]] = {}
    for p in f6_files:
        f6_by_stem.setdefault(base_identity_stem(p, "fraud6"), []).append(p)

    all_stems = sorted(pos_by_stem.keys())
    rng.shuffle(all_stems)
    n_total = len(all_stems)
    n_train = int(n_total * 0.70)
    n_val = int(n_total * 0.15)
    stem_splits = {
        "train": set(all_stems[:n_train]),
        "validation": set(all_stems[n_train : n_train + n_val]),
        "test": set(all_stems[n_train + n_val :]),
    }

    assert stem_splits["train"].isdisjoint(stem_splits["validation"])
    assert stem_splits["train"].isdisjoint(stem_splits["test"])
    assert stem_splits["validation"].isdisjoint(stem_splits["test"])

    cap_ratio = {"train": 0.70, "validation": 0.15, "test": 0.15}
    splits: Dict[str, List[Dict[str, str]]] = {}

    for split_name, stems in stem_splits.items():
        cap_pos = max(30, int(max_per_class * cap_ratio[split_name]))
        cap_atk = max(15, cap_pos // 2)

        pos_pool = [pos_by_stem[s] for s in sorted(stems) if s in pos_by_stem]
        f5_pool = [rng.choice(f5_by_stem[s]) for s in sorted(stems) if s in f5_by_stem]
        f6_pool = [rng.choice(f6_by_stem[s]) for s in sorted(stems) if s in f6_by_stem]
        rng.shuffle(pos_pool)
        rng.shuffle(f5_pool)
        rng.shuffle(f6_pool)

        rows: List[Dict[str, str]] = []
        for p in pos_pool[:cap_pos]:
            rows.append({"path": str(p), "stem": base_identity_stem(p, "positive"), "attack": "positive", "label": "0"})
        for p in f5_pool[:cap_atk]:
            rows.append({"path": str(p), "stem": base_identity_stem(p, "fraud5"), "attack": "fraud5_inpaint_and_rewrite", "label": "1"})
        for p in f6_pool[:cap_atk]:
            rows.append({"path": str(p), "stem": base_identity_stem(p, "fraud6"), "attack": "fraud6_crop_and_replace", "label": "1"})
        rng.shuffle(rows)
        splits[split_name] = rows

    # Confirm zero identity stem overlap across materialized splits
    tr_s = {r["stem"] for r in splits["train"]}
    va_s = {r["stem"] for r in splits["validation"]}
    te_s = {r["stem"] for r in splits["test"]}
    assert tr_s.isdisjoint(va_s) and tr_s.isdisjoint(te_s) and va_s.isdisjoint(te_s)
    return splits


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def run_ela_lr_baseline(
    splits: Dict[str, List[Dict[str, str]]],
    jpeg_quality: int,
) -> Dict[str, object]:
    t0 = time.perf_counter()

    def build_xy(rows: List[Dict[str, str]]) -> Tuple[np.ndarray, np.ndarray, List[str]]:
        X = []
        y = []
        attacks = []
        for r in rows:
            rgb = normalize_jpeg_rgb(Path(r["path"]), jpeg_quality=jpeg_quality, size=(320, 200))
            X.append(extract_forensic_features(rgb))
            y.append(int(r["label"]))
            attacks.append(r["attack"])
        return np.vstack(X), np.asarray(y, dtype=np.int64), attacks

    X_tr, y_tr, _ = build_xy(splits["train"])
    X_te, y_te, atk_te = build_xy(splits["test"])
    scaler = StandardScaler()
    X_tr_s = scaler.fit_transform(X_tr)
    X_te_s = scaler.transform(X_te)

    clf = LogisticRegression(max_iter=1000, random_state=42)
    clf.fit(X_tr_s, y_tr)
    y_prob = clf.predict_proba(X_te_s)[:, 1]
    y_pred = (y_prob >= 0.5).astype(np.int64)
    elapsed = time.perf_counter() - t0

    metrics = compute_binary_forgery_metrics(y_te.tolist(), y_prob.tolist(), threshold=0.5)
    attack_recall: Dict[str, float] = {}
    for atk in ("fraud5_inpaint_and_rewrite", "fraud6_crop_and_replace"):
        idx = [i for i, a in enumerate(atk_te) if a == atk]
        if idx:
            attack_recall[atk] = round(float(np.mean(y_pred[idx] == 1)), 4)

    return {
        "model": "ELA+Edge+Laplacian LogisticRegression (JPEG-normalized)",
        "runtime_seconds": round(elapsed, 2),
        "feature_dim": int(X_tr.shape[1]),
        "train_samples": int(len(y_tr)),
        "test_samples": int(len(y_te)),
        "metrics": metrics,
        "attack_recall": attack_recall,
    }


def run_pytorch_resnet18(
    splits: Dict[str, List[Dict[str, str]]],
    jpeg_quality: int,
    epochs: int,
    batch_size: int,
    checkpoint_path: Path,
) -> Dict[str, object]:
    import torch
    import torch.nn as nn
    from torch.utils.data import DataLoader, Dataset
    from torchvision import models

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    torch.manual_seed(42)
    np.random.seed(42)

    class IDNetNormalizedDataset(Dataset):
        def __init__(self, rows: List[Dict[str, str]]):
            self.rows = rows

        def __len__(self) -> int:
            return len(self.rows)

        def __getitem__(self, idx: int):
            r = self.rows[idx]
            rgb = normalize_jpeg_rgb(Path(r["path"]), jpeg_quality=jpeg_quality, size=(320, 200))
            arr = rgb.astype(np.float32) / 255.0
            # ImageNet normalization
            mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
            std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
            arr = (arr - mean) / std
            tensor = torch.from_numpy(arr.transpose(2, 0, 1))
            return tensor, torch.tensor(float(r["label"]), dtype=torch.float32), r["attack"]

    tr_loader = DataLoader(IDNetNormalizedDataset(splits["train"]), batch_size=batch_size, shuffle=True, num_workers=0)
    va_loader = DataLoader(IDNetNormalizedDataset(splits["validation"]), batch_size=batch_size, shuffle=False, num_workers=0)
    te_loader = DataLoader(IDNetNormalizedDataset(splits["test"]), batch_size=batch_size, shuffle=False, num_workers=0)

    # Try pretrained ImageNet weights; fall back gracefully to random init if offline
    pretrained_used = True
    try:
        model = models.resnet18(weights=models.ResNet18_Weights.DEFAULT)
    except Exception:
        pretrained_used = False
        model = models.resnet18(weights=None)
    model.fc = nn.Linear(model.fc.in_features, 1)
    model.to(device)

    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-4, weight_decay=1e-4)
    criterion = nn.BCEWithLogitsLoss()

    t0 = time.perf_counter()
    history: List[Dict[str, float]] = []
    best_val_auc = -1.0
    checkpoint_path.parent.mkdir(parents=True, exist_ok=True)

    for epoch in range(1, epochs + 1):
        model.train()
        tr_loss = 0.0
        for x, y, _ in tr_loader:
            x, y = x.to(device), y.to(device).unsqueeze(1)
            optimizer.zero_grad()
            logits = model(x)
            loss = criterion(logits, y)
            loss.backward()
            optimizer.step()
            tr_loss += float(loss.item()) * len(y)
        tr_loss /= max(1, len(splits["train"]))

        model.eval()
        vy_true, vy_prob = [], []
        with torch.no_grad():
            for x, y, _ in va_loader:
                probs = torch.sigmoid(model(x.to(device))).squeeze(1).cpu().numpy().tolist()
                vy_prob.extend(probs)
                vy_true.extend(y.numpy().astype(int).tolist())
        va_m = compute_binary_forgery_metrics(vy_true, vy_prob, threshold=0.5)
        history.append({"epoch": epoch, "train_loss": round(tr_loss, 4), "val_acc": va_m["accuracy"], "val_roc_auc": va_m["roc_auc"]})
        val_score = va_m["roc_auc"] if va_m["roc_auc"] is not None else va_m["accuracy"]
        if val_score >= best_val_auc:
            best_val_auc = val_score
            torch.save(
                {
                    "model_state_dict": model.state_dict(),
                    "pretrained_used": pretrained_used,
                    "jpeg_quality": jpeg_quality,
                    "input_size": [320, 200],
                    "dataset": "cactuslab/IDNet-2025/EST",
                    "license": "CC-BY-4.0",
                },
                checkpoint_path,
            )

    train_seconds = time.perf_counter() - t0

    # Reload best checkpoint for held-out test evaluation
    ckpt = torch.load(checkpoint_path, map_location=device, weights_only=True)
    model.load_state_dict(ckpt["model_state_dict"])
    model.eval()
    ty_true, ty_prob, t_attacks = [], [], []
    t_inf0 = time.perf_counter()
    with torch.no_grad():
        for x, y, atk in te_loader:
            probs = torch.sigmoid(model(x.to(device))).squeeze(1).cpu().numpy().tolist()
            ty_prob.extend(probs)
            ty_true.extend(y.numpy().astype(int).tolist())
            t_attacks.extend(list(atk))
    inf_seconds = time.perf_counter() - t_inf0
    ty_pred = [1 if p >= 0.5 else 0 for p in ty_prob]
    te_m = compute_binary_forgery_metrics(ty_true, ty_prob, threshold=0.5)

    attack_recall: Dict[str, float] = {}
    for atk in ("fraud5_inpaint_and_rewrite", "fraud6_crop_and_replace"):
        idx = [i for i, a in enumerate(t_attacks) if a == atk]
        if idx:
            attack_recall[atk] = round(float(np.mean([ty_pred[i] == 1 for i in idx])), 4)

    return {
        "model": "ResNet18 (JPEG-normalized, identity-disjoint)",
        "device": str(device),
        "gpu_name": torch.cuda.get_device_name(0) if torch.cuda.is_available() else None,
        "torch_version": torch.__version__,
        "pretrained_imagenet": pretrained_used,
        "epochs": epochs,
        "runtime_seconds": round(train_seconds, 2),
        "inference_ms_per_image": round((inf_seconds / max(1, len(ty_true))) * 1000.0, 3),
        "history": history,
        "metrics": te_m,
        "attack_recall": attack_recall,
        "checkpoint_path": str(checkpoint_path.relative_to(REPO_ROOT)) if checkpoint_path.is_relative_to(REPO_ROOT) else str(checkpoint_path),
        "checkpoint_size_bytes": checkpoint_path.stat().st_size,
        "checkpoint_sha256": sha256_file(checkpoint_path),
    }


def compute_split_sha256(splits: Dict[str, List[Dict[str, str]]]) -> str:
    payload = [
        f"{split_name}|{r['stem']}|{r['attack']}|{r['label']}"
        for split_name in sorted(splits.keys())
        for r in splits[split_name]
    ]
    return hashlib.sha256("\n".join(payload).encode("utf-8")).hexdigest()


def log_to_mlflow(report: Dict[str, object]) -> str | None:
    os.environ.setdefault("MLFLOW_ALLOW_FILE_STORE", "true")
    try:
        import mlflow
    except Exception:
        return None
    tracking_dir = REPO_ROOT / "mlruns"
    mlflow.set_tracking_uri(tracking_dir.as_uri())
    mlflow.set_experiment("trustgate_idnet2025_est_forgery")
    with mlflow.start_run(run_name="est_jpeg_normalized_v1") as run:
        mlflow.log_params({
            "dataset": "cactuslab/IDNet-2025/EST",
            "license": "CC-BY-4.0",
            "jpeg_normalization_quality": report["jpeg_normalization_quality"],
            "identity_disjoint": True,
            "train_samples": report["split_counts"]["train"],
            "val_samples": report["split_counts"]["validation"],
            "test_samples": report["split_counts"]["test"],
        })
        ela_m = report["ela_lr_baseline"]["metrics"]
        for k in ("accuracy", "precision", "recall", "f1", "roc_auc", "false_positive_rate", "false_negative_rate"):
            mlflow.log_metric(f"ela_lr_{k}", ela_m[k])
        if report.get("resnet18"):
            rn_m = report["resnet18"]["metrics"]
            for k in ("accuracy", "precision", "recall", "f1", "roc_auc", "false_positive_rate", "false_negative_rate"):
                mlflow.log_metric(f"resnet18_{k}", rn_m[k])
            mlflow.log_param("resnet18_device", report["resnet18"]["device"])
        mlflow.log_artifact(str(DEFAULT_REPORT_PATH))
        return run.info.run_id


def run_codec_shortcut_audit(
    splits: Dict[str, List[Dict[str, str]]],
    jpeg_quality: int,
) -> Dict[str, object]:
    """Audit whether the untouched top-right corner alone separates positive vs fraud (proves codec leakage)."""
    def corner_feats(rows: List[Dict[str, str]]) -> Tuple[np.ndarray, np.ndarray]:
        X, y = [], []
        for r in rows[:400]:
            rgb = normalize_jpeg_rgb(Path(r["path"]), jpeg_quality=jpeg_quality, size=None, match_source_q75=True)
            h, w, _ = rgb.shape
            corner = rgb[0:100, w - 100 : w]
            X.append(extract_forensic_features(corner))
            y.append(int(r["label"]))
        return np.vstack(X), np.asarray(y, dtype=np.int64)

    X_tr, y_tr = corner_feats(splits["train"])
    X_te, y_te = corner_feats(splits["test"])
    scaler = StandardScaler()
    clf = LogisticRegression(max_iter=1000, random_state=42)
    clf.fit(scaler.fit_transform(X_tr), y_tr)
    y_prob = clf.predict_proba(scaler.transform(X_te))[:, 1]
    m = compute_binary_forgery_metrics(y_te.tolist(), y_prob.tolist(), threshold=0.5)
    return {
        "untouched_corner_region": "y=0:100, x=w-100:w",
        "source_format_finding": {
            "positive_ext": ".png",
            "positive_actual_magic": "ffd8ffe000104a46 (JPEG Q=80)",
            "positive_q0_first8": [6, 4, 4, 6, 10, 16, 20, 24],
            "fraud5_fraud6_ext": ".jpg",
            "fraud5_fraud6_actual_magic": "ffd8ffe000104a46 (JPEG Q=75)",
            "fraud5_fraud6_q0_first8": [8, 6, 5, 8, 12, 20, 26, 31],
        },
        "corner_only_metrics": m,
        "codec_shortcut_detected": bool((m["roc_auc"] or 0.0) >= 0.70),
    }


def run_attack_type_benchmark(
    splits: Dict[str, List[Dict[str, str]]],
    jpeg_quality: int,
) -> Dict[str, object]:
    """Codec-fair fraud5 (inpaint) vs fraud6 (crop-replace) check: both share identical JPEG Q=75 origin."""
    def atk_xy(rows: List[Dict[str, str]]) -> Tuple[np.ndarray, np.ndarray]:
        X, y = [], []
        for r in rows:
            if r["attack"] == "positive":
                continue
            rgb = normalize_jpeg_rgb(Path(r["path"]), jpeg_quality=jpeg_quality, size=(320, 200), match_source_q75=False)
            X.append(extract_forensic_features(rgb))
            y.append(0 if r["attack"] == "fraud5_inpaint_and_rewrite" else 1)
        return np.vstack(X), np.asarray(y, dtype=np.int64)

    X_tr, y_tr = atk_xy(splits["train"])
    X_te, y_te = atk_xy(splits["test"])
    scaler = StandardScaler()
    clf = LogisticRegression(max_iter=1000, random_state=42)
    clf.fit(scaler.fit_transform(X_tr), y_tr)
    y_prob = clf.predict_proba(scaler.transform(X_te))[:, 1]
    return {
        "task": "fraud5_inpaint_and_rewrite (0) vs fraud6_crop_and_replace (1)",
        "codec_fair": True,
        "train_samples": int(len(y_tr)),
        "test_samples": int(len(y_te)),
        "metrics": compute_binary_forgery_metrics(y_te.tolist(), y_prob.tolist(), threshold=0.5),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-root", type=Path, default=DEFAULT_DATA_ROOT)
    ap.add_argument("--max-per-class", type=int, default=1200)
    ap.add_argument("--jpeg-quality", type=int, default=75)
    ap.add_argument("--epochs", type=int, default=4)
    ap.add_argument("--batch-size", type=int, default=32)
    ap.add_argument("--skip-resnet", action="store_true")
    args = ap.parse_args()

    splits = build_identity_disjoint_samples(args.data_root, max_per_class=args.max_per_class)
    split_counts = {k: len(v) for k, v in splits.items()}
    split_sha256 = compute_split_sha256(splits)
    print("Identity-disjoint splits:", split_counts, "sha256:", split_sha256, flush=True)

    ela_res = run_ela_lr_baseline(splits, jpeg_quality=args.jpeg_quality)
    print("ELA+LR test metrics:", ela_res["metrics"], "attack_recall:", ela_res["attack_recall"], flush=True)

    shortcut_audit = run_codec_shortcut_audit(splits, jpeg_quality=args.jpeg_quality)
    print("Untouched-corner shortcut audit ROC-AUC:", shortcut_audit["corner_only_metrics"]["roc_auc"], "detected:", shortcut_audit["codec_shortcut_detected"], flush=True)

    attack_fair = run_attack_type_benchmark(splits, jpeg_quality=args.jpeg_quality)
    print("Codec-fair fraud5 vs fraud6 metrics:", attack_fair["metrics"], flush=True)

    rn_res = None
    if not args.skip_resnet:
        rn_res = run_pytorch_resnet18(
            splits,
            jpeg_quality=args.jpeg_quality,
            epochs=args.epochs,
            batch_size=args.batch_size,
            checkpoint_path=DEFAULT_CHECKPOINT_PATH,
        )
        print("ResNet18 test metrics:", rn_res["metrics"], "device:", rn_res["device"], "attack_recall:", rn_res["attack_recall"], flush=True)

    report = {
        "benchmark": "IDNet-2025 EST Synthetic Forgery Benchmark",
        "dataset": "cactuslab/IDNet-2025",
        "shard": "EST.tar.gz",
        "license": "CC-BY-4.0",
        "source": "https://huggingface.co/datasets/cactuslab/IDNet-2025",
        "identity_disjoint_verified": True,
        "format_shortcut_mitigated": not bool(shortcut_audit["codec_shortcut_detected"]),
        "codec_normalization": "All positive (PNG) and fraud5/fraud6 (JPEG Q=75) images pre-passed through identical Pillow JPEG Q=75 quantization before resize & feature extraction.",
        "jpeg_normalization_quality": args.jpeg_quality,
        "caveat": (
            "IDNet-2025 consists of synthetic Estonia ID templates with automated "
            "inpaint_and_rewrite and crop_and_replace manipulations. It is NOT a "
            "dataset of real citizens' government-issued IDs, and scores must not "
            "be interpreted as calibrated real-world passport/Aadhaar fraud probabilities."
        ),
        "split_counts": split_counts,
        "split_sha256": split_sha256,
        "ela_lr_baseline": ela_res,
        "codec_shortcut_audit": shortcut_audit,
        "codec_fair_attack_type_benchmark": attack_fair,
        "resnet18": rn_res,
    }
    DEFAULT_REPORT_PATH.parent.mkdir(parents=True, exist_ok=True)
    DEFAULT_REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")

    run_id = log_to_mlflow(report)
    if run_id:
        report["mlflow_run_id"] = run_id
        DEFAULT_REPORT_PATH.write_text(json.dumps(report, indent=2), encoding="utf-8")
        print("Logged to MLflow run_id:", run_id, flush=True)
    print("Report written to:", DEFAULT_REPORT_PATH, flush=True)


if __name__ == "__main__":
    main()
