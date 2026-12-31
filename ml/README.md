# TrustGate AI — Local-First Open-Source ML Pipeline

Reproducible, local-first document classification, synthetic manipulation detection, and OCR evaluation tooling built exclusively on free open-source libraries.

## Stack

- **PaddleOCR** (Apache-2.0): Multilingual OCR benchmarking and fine-tuning (English, Hindi/Devanagari, Chinese Simplified) via Colab/Kaggle notebook.
- **OpenCV**: Image preprocessing, HSV/Sobel/Laplacian edge features, and Error Level Analysis (ELA) forensic features.
- **PyTorch**: Compact 3-block ConvNet (`CompactDocCNN`) trained on local CPU/GPU from scratch on real synthetic KYC images.
- **Scikit-learn**: Histogram/edge Logistic Regression baseline and ELA+Laplacian synthetic manipulation detector (`StandardScaler` + `LogisticRegression`).
- **ONNX Runtime**: Target runtime for exporting GPU-trained models (e.g., EfficientNet-B0 forgery head) to local CPU inference.

Central `DATA_ROOT` and model registry defaults live in [`ml/config.py`](config.py) (default `C:\TRUSTGATE_DATA`, override with `DATA_ROOT`). Model provenance and SHA-256 checksums are tracked via [`ml/registry/model_registry.py`](registry/model_registry.py).

## Directory Layout

- `ml/pipeline/dataset_manager.py` — Legally compliant dataset catalog, 10-country coverage report, SHA-256 duplicate auditor, and Zip-Slip/Tar-traversal-safe archive extractor (`safe_extract_archive`).
- `ml/pipeline/prepare_splits.py` — Leakage-free train/validation/test splitter (70/15/15, seed 42) with strict SHA-256 zero-overlap assertions.
- `ml/pipeline/train_classifier.py` — Trains the baseline Logistic Regression classifier, `CompactDocCNN`, and synthetic manipulation ELA+LR detector; writes `ml/reports/local_training_eval_report.json` and checkpoints under `ai/checkpoints/`.
- `ml/pipeline/train_idnet_forgery.py` — Runs the JPEG-normalized, identity-disjoint `IDNet-2025` (`EST` shard, `CC-BY-4.0`) forgery benchmark (`ELA+Edge+Laplacian LogisticRegression` and `ResNet18`); writes `ml/reports/idnet_est_forgery_eval_report.json` and `ai/checkpoints/idnet_est_forgery_resnet18_v1.pt`.
- `ml/pipeline/eval_metrics.py` — Reusable OCR (`character_error_rate`, `word_error_rate`, `field_exact_match`) and classification/forgery metrics (`compute_multiclass_metrics`, `compute_binary_forgery_metrics`).
- `ml/notebooks/` — Free GPU cloud starter notebooks:
  - [`trustgate_paddleocr_colab.ipynb`](notebooks/trustgate_paddleocr_colab.ipynb) — Multilingual PaddleOCR (EN/HI/CH) benchmark & fine-tuning on Google Colab / Kaggle GPU.
  - [`trustgate_forgery_resnet_kaggle.ipynb`](notebooks/trustgate_forgery_resnet_kaggle.ipynb) — EfficientNet-B0 binary forgery detector (clean vs manipulated) on approved selective shards (`IDNet-2025` / `SIDTD`) with ONNX export.
- `ml/tests/test_ml_pipeline.py` — Standard-library `unittest` suite covering evaluation metrics and Zip-Slip/Tar path-traversal rejection.

## Quickstart Commands

Run from the repository root:

```bash
# 1. Audit local synthetic KYC images, compute SHA-256 checksums, write dataset manifest
python ml/pipeline/dataset_manager.py --audit

# 2. Build deterministic, zero-overlap train/validation/test splits (70/15/15)
python ml/pipeline/prepare_splits.py

# 3. Train baseline LR, CompactDocCNN, and synthetic manipulation ELA+LR detector
python ml/pipeline/train_classifier.py

# 4. Run IDNet-2025 (EST) forgery detection benchmark (ELA+LR + ResNet18)
python ml/pipeline/train_idnet_forgery.py

# 5. Run unit tests (standard library unittest)
python -m unittest discover -s ml/tests -v
```

Generated outputs:
- Dataset manifest: `datasets/manifests/trustgate_dataset_manifest.json` (git-ignored)
- File checksums: `datasets/checksums/local_dataset_sha256.json` (git-ignored)
- Split manifest: `datasets/manifests/split_manifest.json` (git-ignored)
- Model checkpoints: `ai/checkpoints/doc_classifier_cnn_v1.pt`, `ai/checkpoints/idnet_est_forgery_resnet18_v1.pt` (git-ignored)
- Evaluation reports (no images/PII): `ml/reports/local_training_eval_report.json`, `ml/reports/idnet_est_forgery_eval_report.json`

## Dataset License Table

Mirror of `DATASET_CATALOG` in `ml/pipeline/dataset_manager.py`. The pipeline never auto-downloads unapproved, non-commercial, or unclear-provenance datasets.

| Dataset ID | Country / Scope | Document Types | License | Commercial Use | Fraud Labels | Approval Status |
| --- | --- | --- | --- | --- | --- | --- |
| `local_synthetic_indian_kyc` | India | aadhaar, pan, passport, visa, voter_id | Synthetic (Faker `en_IN`) | Yes | No | `APPROVED_LOCAL_SYNTHETIC` |
| `idnet_2025` | USA & EU | id_card, passport, driving_licence | CC-BY-4.0 | Yes | Yes | `APPROVED_SELECTIVE_SHARD_ONLY` (~490 GB full; selective shards only) |
| `midv_2020` | EU & global mock | mock_passport, mock_id_card, mock_driving_licence | CC-BY-SA-2.5 | Yes | No | `APPROVED_REQUIRES_LICENSE_CLICK` |
| `midv_dm` | Russia & CIS | mock_id_card, mock_passport | Smart Engines portal terms | No (unverified) | Yes | `PENDING_TERMS_REVIEW` |
| `sidtd` | EU & Russia | mock_id_card, mock_passport | CC-BY-SA (verify 3.0/4.0 on TC-11) | Yes | Yes | `APPROVED_RESEARCH_BENCHMARK` |
| `indicdlp` | India | general_multilingual_documents | CC-BY-4.0 | Yes | No | `APPROVED_LAYOUT_ONLY` |
| `docxpand_25k` | EU | synthetic_id_card, synthetic_passport | Dataset: **CC-BY-NC-SA-4.0 (NC)**; Code: MIT | **No** | No | `BLOCKED_NON_COMMERCIAL` |
| `dhruvsh02_identity_dataset` | India | aadhaar, pan, passport, driving_licence | UNVERIFIED (repo unavailable) | **No** | No | `REJECTED_PROVENANCE_UNCLEAR` |
| `chinaidcardocr` | China | chinese_id_card | Apache-2.0 (code only) | Yes (code only) | No | `CODE_REFERENCE_ONLY` |
| `identitycardocr` | China | chinese_id_card | MIT (code only) | Yes (code only) | No | `CODE_REFERENCE_ONLY` |

## 10-Country Coverage

Mirror of `COUNTRY_COVERAGE_REPORT` in `ml/pipeline/dataset_manager.py`:

| Country | Status | Available / Notes |
| --- | --- | --- |
| India | Synthetic + Layout | Local synthetic KYC (`3,000` images, 5 classes) + IndicDLP layout (`CC-BY-4.0`). Missing consented real IDs with forgery labels. |
| USA | Selective Shards | `IDNet-2025` (`CC-BY-4.0`, synthetic, selective shards). |
| UK | **UNVERIFIED** | Verify UK subset and license terms before use. |
| EU | Approved (Partial) | `SIDTD` (`CC-BY-SA`, forgery), `IDNet-2025` (`CC-BY-4.0`), `MIDV-2020` (`CC-BY-SA-2.5`). **DocXPand-25k blocked (NC).** |
| Japan | **UNSUPPORTED** | No verified licensed public dataset identified. |
| China | Code Refs Only | `chinaidcardOCR` (Apache-2.0), `IdentityCardOCR` (MIT), PaddleOCR (Apache-2.0). Missing licensed Chinese ID image dataset. |
| Australia | **RESTRICTED (NC/ND)** | Public HF synthetic passport set has NC/ND restrictions. |
| New Zealand | **RESTRICTED (NC/ND)** | Public HF synthetic passport set has NC/ND restrictions. |
| Brazil | **UNVERIFIED** | Verify terms on `ud-synthetic/brazilian-passports` before download. |
| Russia | Partial / Pending | `SIDTD` (`CC-BY-SA`) + `MIDV-DM` (verify Smart Engines portal terms). |

## Git-Ignore & Data Hygiene

Raw images, manifests containing local dataset paths/checksums, biometric exports, and trained weights are excluded from Git via `.gitignore`:

- Datasets & exports: `datasets/`, `data/`, `research/`, `biometric_exports/`, `midv_llm_engine/raw_datasets/`, `ai/datasets/kyc_uploaded/`, `ai/datasets/kyc_huggingface/`, `ai/datasets/merged/`
- Model weights & checkpoints: `ai/checkpoints/`, `ai/downloads/`, `*.pt`, `*.pth`, `*.onnx`, `*.bin`, `*.safetensors`

Do **not** force-add raw images, weights, or personal identity documents to Git, and never upload real personal IDs to Colab or Kaggle.

## Honest Caveats & Limitations

1. **Synthetic Faker `en_IN` data is NOT real government-ID evidence.** The local Indian KYC dataset is synthetically generated (random digits, not Verhoeff-checked Aadhaar numbers). High accuracy on these templates does **not** establish accuracy on real Aadhaar, PAN, passport, visa, or voter ID documents captured in the wild.
2. **Synthetic manipulation metrics are NOT real forgery detection accuracy.** The ELA+Laplacian Logistic Regression detector in `train_classifier.py` is explicitly tagged `SYNTHETIC_MANIPULATION_BENCHMARK` and only tests deterministic `splice_rect`, `text_overwrite`, and `blur_patch` edits applied to synthetic images. It is **not** calibrated or validated against real forged or tampered government IDs.
3. **Production readiness requires consented, licensed data.** Before claiming real-world KYC recognition or fraud detection performance, validate on legally licensed benchmarks (e.g., selective `IDNet-2025` / `SIDTD` shards) or consented, audited domain data under appropriate commercial licenses.
4. **Cloud GPU quotas vary.** Free Google Colab and Kaggle GPU availability, runtime caps, and session limits fluctuate; export and verify checkpoint SHA-256 checksums locally before registering models.
