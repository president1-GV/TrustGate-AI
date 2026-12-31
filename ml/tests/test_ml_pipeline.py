"""
Unit tests for TrustGate AI local ML pipeline utilities.

Uses Python standard library `unittest` only (no extra test dependencies).
Covers:
- ml/pipeline/eval_metrics.py:
  character_error_rate, word_error_rate, field_exact_match,
  compute_multiclass_metrics, compute_binary_forgery_metrics
- ml/pipeline/dataset_manager.py:
  safe_extract_archive (including Zip-Slip and Tar path-traversal rejection)
"""

from __future__ import annotations

import io
import sys
import tarfile
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ml.pipeline.dataset_manager import audit_idnet_2025, safe_extract_archive
from ml.pipeline.eval_metrics import (
    character_error_rate,
    compute_binary_forgery_metrics,
    compute_multiclass_metrics,
    field_exact_match,
    word_error_rate,
)
from ml.pipeline.train_idnet_forgery import (
    base_identity_stem,
    build_identity_disjoint_samples,
    extract_forensic_features,
    normalize_jpeg_rgb,
)


class TestOCRMetrics(unittest.TestCase):
    def test_character_error_rate_exact_and_whitespace(self) -> None:
        self.assertEqual(character_error_rate("ABC123", "ABC123"), 0.0)
        self.assertEqual(character_error_rate("  ABC123  ", "ABC123"), 0.0)

    def test_character_error_rate_empty_cases(self) -> None:
        self.assertEqual(character_error_rate("", ""), 0.0)
        self.assertEqual(character_error_rate("   ", ""), 0.0)
        self.assertEqual(character_error_rate("", "A"), 1.0)

    def test_character_error_rate_edit_distance(self) -> None:
        # "kitten" -> "sitting": 3 edits / 6 chars = 0.5
        self.assertAlmostEqual(character_error_rate("kitten", "sitting"), 0.5, places=6)
        # "ABC" -> "AXC": 1 edit / 3 chars
        self.assertAlmostEqual(character_error_rate("ABC", "AXC"), 1.0 / 3.0, places=6)
        # Deletion from reference: "ABCD" -> "AB" = 2 / 4 = 0.5
        self.assertAlmostEqual(character_error_rate("ABCD", "AB"), 0.5, places=6)
        # Insertion beyond reference length can exceed 1.0
        self.assertAlmostEqual(character_error_rate("AB", "ABCDEF"), 2.0, places=6)

    def test_word_error_rate_exact_and_empty(self) -> None:
        self.assertEqual(word_error_rate("RAVI KUMAR", "RAVI KUMAR"), 0.0)
        self.assertEqual(word_error_rate("  RAVI   KUMAR ", "RAVI KUMAR"), 0.0)
        self.assertEqual(word_error_rate("", ""), 0.0)
        self.assertEqual(word_error_rate("", "EXTRA"), 1.0)

    def test_word_error_rate_edits(self) -> None:
        # 1 substitution in 4 words = 0.25
        self.assertAlmostEqual(word_error_rate("a b c d", "a b x d"), 0.25, places=6)
        # 1 deletion in 2 words = 0.5
        self.assertAlmostEqual(word_error_rate("one two", "one"), 0.5, places=6)
        # 1 insertion in 2 words = 0.5
        self.assertAlmostEqual(word_error_rate("one two", "one middle two"), 0.5, places=6)

    def test_field_exact_match(self) -> None:
        self.assertTrue(field_exact_match("ABCDE1234F", "ABCDE1234F"))
        self.assertTrue(field_exact_match("  abcde1234f ", "ABCDE1234F"))
        self.assertFalse(field_exact_match("ABCDE1234F", "ABCDE1234G"))
        self.assertFalse(field_exact_match("1990-01-01", "1990/01/01"))


class TestClassificationMetrics(unittest.TestCase):
    def test_multiclass_perfect_predictions(self) -> None:
        classes = ["aadhaar", "pan", "passport"]
        y_true = [0, 0, 1, 1, 2, 2]
        y_pred = [0, 0, 1, 1, 2, 2]
        result = compute_multiclass_metrics(y_true, y_pred, classes)

        self.assertEqual(result["accuracy"], 1.0)
        self.assertEqual(result["macro_precision"], 1.0)
        self.assertEqual(result["macro_recall"], 1.0)
        self.assertEqual(result["macro_f1"], 1.0)
        self.assertEqual(result["class_names"], classes)
        self.assertEqual(result["confusion_matrix"], [[2, 0, 0], [0, 2, 0], [0, 0, 2]])
        for name in classes:
            self.assertIn(name, result["per_class"])
            self.assertEqual(result["per_class"][name]["f1-score"], 1.0)

    def test_multiclass_imperfect_predictions(self) -> None:
        classes = ["a", "b", "c"]
        # Class 0: TP=2, FP=0, FN=0 -> P=1, R=1, F1=1
        # Class 1: TP=1, FP=1, FN=1 -> P=0.5, R=0.5, F1=0.5
        # Class 2: TP=1, FP=1, FN=1 -> P=0.5, R=0.5, F1=0.5
        y_true = [0, 0, 1, 1, 2, 2]
        y_pred = [0, 0, 1, 2, 1, 2]
        result = compute_multiclass_metrics(y_true, y_pred, classes)

        self.assertEqual(result["accuracy"], round(4 / 6, 4))
        self.assertEqual(result["macro_precision"], round((1.0 + 0.5 + 0.5) / 3.0, 4))
        self.assertEqual(result["macro_recall"], round((1.0 + 0.5 + 0.5) / 3.0, 4))
        self.assertEqual(result["macro_f1"], round((1.0 + 0.5 + 0.5) / 3.0, 4))
        self.assertEqual(result["confusion_matrix"], [[2, 0, 0], [0, 1, 1], [0, 1, 1]])

    def test_multiclass_handles_unseen_class_zero_division(self) -> None:
        classes = ["a", "b", "c"]
        y_true = [0, 1]
        y_pred = [0, 1]
        result = compute_multiclass_metrics(y_true, y_pred, classes)

        self.assertEqual(result["accuracy"], 1.0)
        self.assertEqual(result["macro_precision"], round(2.0 / 3.0, 4))
        self.assertEqual(result["macro_recall"], round(2.0 / 3.0, 4))
        self.assertEqual(result["macro_f1"], round(2.0 / 3.0, 4))
        self.assertEqual(result["confusion_matrix"], [[1, 0, 0], [0, 1, 0], [0, 0, 0]])

    def test_binary_forgery_perfect_separation(self) -> None:
        y_true = [0, 0, 1, 1]
        y_prob = [0.05, 0.2, 0.85, 0.99]
        result = compute_binary_forgery_metrics(y_true, y_prob, threshold=0.5)

        self.assertEqual(result["threshold"], 0.5)
        self.assertEqual(result["accuracy"], 1.0)
        self.assertEqual(result["precision"], 1.0)
        self.assertEqual(result["recall"], 1.0)
        self.assertEqual(result["f1"], 1.0)
        self.assertEqual(result["roc_auc"], 1.0)
        self.assertEqual(result["false_positive_rate"], 0.0)
        self.assertEqual(result["false_negative_rate"], 0.0)
        self.assertEqual(result["confusion_matrix"], {"tn": 2, "fp": 0, "fn": 0, "tp": 2})

    def test_binary_forgery_threshold_and_rates(self) -> None:
        y_true = [0, 0, 0, 1, 1]
        y_prob = [0.1, 0.4, 0.7, 0.6, 0.9]
        # At threshold 0.65: pred = [0, 0, 1, 0, 1] -> TN=2, FP=1, FN=1, TP=1
        result = compute_binary_forgery_metrics(y_true, y_prob, threshold=0.65)

        self.assertEqual(result["confusion_matrix"], {"tn": 2, "fp": 1, "fn": 1, "tp": 1})
        self.assertEqual(result["accuracy"], 0.6)
        self.assertEqual(result["precision"], 0.5)
        self.assertEqual(result["recall"], 0.5)
        self.assertEqual(result["f1"], 0.5)
        self.assertEqual(result["false_positive_rate"], round(1 / 3, 4))
        self.assertEqual(result["false_negative_rate"], 0.5)
        self.assertIsNotNone(result["roc_auc"])
        self.assertGreater(result["roc_auc"], 0.5)

    def test_binary_forgery_single_class_auc_is_none(self) -> None:
        result = compute_binary_forgery_metrics([0, 0, 0], [0.1, 0.2, 0.3], threshold=0.5)
        self.assertIsNone(result["roc_auc"])
        self.assertEqual(result["precision"], 0.0)
        self.assertEqual(result["recall"], 0.0)
        self.assertEqual(result["f1"], 0.0)
        self.assertEqual(result["false_positive_rate"], 0.0)
        self.assertEqual(result["false_negative_rate"], 0.0)


class TestSafeExtractArchive(unittest.TestCase):
    def test_valid_zip_extracts_safely(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            archive = tmp_path / "safe.zip"
            dest = tmp_path / "out"
            with zipfile.ZipFile(archive, "w") as zf:
                zf.writestr("subdir/sample.txt", "hello")

            safe_extract_archive(archive, dest)
            self.assertTrue((dest / "subdir" / "sample.txt").exists())
            self.assertEqual((dest / "subdir" / "sample.txt").read_text(encoding="utf-8"), "hello")

    def test_zip_slip_parent_traversal_blocked(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            archive = tmp_path / "evil_parent.zip"
            dest = tmp_path / "out"
            escaped = tmp_path / "escaped.txt"
            with zipfile.ZipFile(archive, "w") as zf:
                zf.writestr("../escaped.txt", "pwned")

            with self.assertRaises(ValueError):
                safe_extract_archive(archive, dest)
            self.assertFalse(escaped.exists())

    def test_zip_slip_nested_traversal_blocked(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            archive = tmp_path / "evil_nested.zip"
            dest = tmp_path / "out"
            escaped = tmp_path / "evil.txt"
            with zipfile.ZipFile(archive, "w") as zf:
                zf.writestr("ok/../../evil.txt", "pwned")

            with self.assertRaises(ValueError):
                safe_extract_archive(archive, dest)
            self.assertFalse(escaped.exists())

    def test_zip_slip_sibling_prefix_collision_blocked(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            archive = tmp_path / "evil_prefix.zip"
            dest = tmp_path / "out"
            sibling = tmp_path / "out_evil" / "escape.txt"
            with zipfile.ZipFile(archive, "w") as zf:
                zf.writestr("../out_evil/escape.txt", "pwned")

            with self.assertRaises(ValueError):
                safe_extract_archive(archive, dest)
            self.assertFalse(sibling.exists())

    def test_zip_slip_absolute_path_blocked(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            archive = tmp_path / "evil_abs.zip"
            dest = tmp_path / "out"
            target_abs = (tmp_path / "abs_escape.txt").resolve()
            with zipfile.ZipFile(archive, "w") as zf:
                zf.writestr(str(target_abs), "pwned")

            with self.assertRaises(ValueError):
                safe_extract_archive(archive, dest)
            self.assertFalse(target_abs.exists())

    def test_valid_tar_extracts_safely(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            archive = tmp_path / "safe.tar.gz"
            dest = tmp_path / "out"
            payload = b"tar-ok"
            with tarfile.open(archive, "w:gz") as tf:
                info = tarfile.TarInfo(name="nested/file.txt")
                info.size = len(payload)
                tf.addfile(info, io.BytesIO(payload))

            safe_extract_archive(archive, dest)
            self.assertEqual((dest / "nested" / "file.txt").read_bytes(), payload)

    def test_tar_path_traversal_blocked(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            archive = tmp_path / "evil.tar"
            dest = tmp_path / "out"
            escaped = tmp_path / "tar_escaped.txt"
            payload = b"pwned"
            with tarfile.open(archive, "w") as tf:
                info = tarfile.TarInfo(name="../tar_escaped.txt")
                info.size = len(payload)
                tf.addfile(info, io.BytesIO(payload))

            with self.assertRaises(ValueError):
                safe_extract_archive(archive, dest)
            self.assertFalse(escaped.exists())

    def test_unsupported_archive_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            fake_archive = tmp_path / "not_an_archive.bin"
            fake_archive.write_bytes(b"plain text data")
            with self.assertRaises(ValueError):
                safe_extract_archive(fake_archive, tmp_path / "out")


class TestIDNetForgeryPipeline(unittest.TestCase):
    def test_base_identity_stem(self) -> None:
        self.assertEqual(
            base_identity_stem(Path("generated.photos_v3_0000170.png"), "positive"),
            "generated.photos_v3_0000170",
        )
        self.assertEqual(
            base_identity_stem(Path("generated.photos_v3_0000170_fake_fraud5_01.jpg"), "fraud5"),
            "generated.photos_v3_0000170",
        )

    def test_build_identity_disjoint_samples_zero_stem_overlap(self) -> None:
        from PIL import Image

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            pos_dir = root / "positive"
            f5_dir = root / "fraud5_inpaint_and_rewrite"
            f6_dir = root / "fraud6_crop_and_replace"
            for d in (pos_dir, f5_dir, f6_dir):
                d.mkdir(parents=True)

            img = Image.new("RGB", (64, 40), color=(120, 140, 160))
            for i in range(20):
                stem = f"id_{i:04d}"
                img.save(pos_dir / f"{stem}.png", format="PNG")
                img.save(f5_dir / f"{stem}_fake_0.jpg", format="JPEG", quality=75)
                img.save(f6_dir / f"{stem}_fake_1.jpg", format="JPEG", quality=75)

            splits = build_identity_disjoint_samples(root, max_per_class=20, seed=42)
            tr_stems = {r["stem"] for r in splits["train"]}
            va_stems = {r["stem"] for r in splits["validation"]}
            te_stems = {r["stem"] for r in splits["test"]}

            self.assertTrue(tr_stems)
            self.assertTrue(va_stems)
            self.assertTrue(te_stems)
            self.assertTrue(tr_stems.isdisjoint(va_stems))
            self.assertTrue(tr_stems.isdisjoint(te_stems))
            self.assertTrue(va_stems.isdisjoint(te_stems))

    def test_normalize_jpeg_rgb_and_extract_forensic_features(self) -> None:
        from PIL import Image

        with tempfile.TemporaryDirectory() as tmp:
            img_path = Path(tmp) / "sample.png"
            Image.new("RGB", (120, 80), color=(200, 180, 160)).save(img_path, format="PNG")

            rgb = normalize_jpeg_rgb(img_path, jpeg_quality=75, size=(320, 200), match_source_q75=True)
            self.assertEqual(rgb.shape, (200, 320, 3))

            feats = extract_forensic_features(rgb)
            self.assertEqual(feats.shape, (30,))
            self.assertFalse(bool(any(x != x for x in feats)))

    def test_audit_idnet_2025_returns_dict(self) -> None:
        summary = audit_idnet_2025()
        self.assertIn("present", summary)
        self.assertIn("total_files", summary)
        self.assertIn("shards", summary)


if __name__ == "__main__":
    unittest.main()
