"""Load and run the notebook 08 model stack shipped with SSA."""

import hashlib
import hmac
import json
import math
import os
import pickle
import re
from dataclasses import dataclass, field
from pathlib import Path
from threading import Lock
from typing import Any

import numpy as np

from backend.src.features import (
    FEATURE_NAMES, extract_features, f2_doc, load_tokenizer_json, pad_post,
    skeletonize, texts_to_char_sequences,
)
from backend.src.tfidf_compat import repair_tfidf_idf


MODEL_DIR = Path(__file__).resolve().parents[1] / "models"

# Toàn vẹn model (S-4): pickle.load thực thi mã trong file, nên SHA-256 của
# mọi artifact phải khớp manifest backend/models/SHA256SUMS.json (sinh bằng
# backend/models/make_hashes.py) TRƯỚC khi nạp bất kỳ file nào. Lệch hash,
# thiếu file hoặc thiếu manifest đều từ chối nạp (fail-closed). Khi xoay
# model mà chưa kịp cập nhật manifest, có thể ghi đè hash kỳ vọng từng file
# bằng biến môi trường MODEL_SHA256_JSON dạng {"scaler.pkl": "<sha256>", ...}.
MODEL_FILES = (
    "scaler.pkl",
    "tfidf_f2.pkl",
    "svd_f2.pkl",
    "phishing_nn.keras",
    "xgb_model.json",
    "tokenizer.json",
    "meta.json",
)
_HASH_RE = re.compile(r"^[0-9a-f]{64}$")


def _expected_model_hashes(model_dir: Path) -> dict[str, str]:
    expected: dict[str, str] = {}
    manifest = model_dir / "SHA256SUMS.json"
    if manifest.is_file():
        try:
            data = json.loads(manifest.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raise ValueError("unreadable model hash manifest") from None
        if not isinstance(data, dict):
            raise ValueError("invalid model hash manifest")
        expected.update(data)
    override = (os.getenv("MODEL_SHA256_JSON") or "").strip()
    if override:
        try:
            data = json.loads(override)
        except ValueError:
            raise ValueError("invalid MODEL_SHA256_JSON") from None
        if not isinstance(data, dict):
            raise ValueError("invalid MODEL_SHA256_JSON")
        expected.update(data)
    normalized = {}
    for name in MODEL_FILES:
        value = expected.get(name)
        if not isinstance(value, str) or not _HASH_RE.fullmatch(value.strip().lower()):
            raise ValueError(f"missing expected SHA-256 for model file {name}")
        normalized[name] = value.strip().lower()
    return normalized


def _verify_model_hashes(model_dir: Path) -> None:
    for name, expected in _expected_model_hashes(model_dir).items():
        path = model_dir / name
        digest = hashlib.sha256()
        try:
            with path.open("rb") as handle:
                for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                    digest.update(chunk)
        except OSError:
            raise ValueError(f"missing model file {name}") from None
        if not hmac.compare_digest(digest.hexdigest(), expected):
            raise ValueError(f"model file hash mismatch: {name}")


@dataclass
class Pipeline:
    nn: Any
    xgb: Any
    scaler: Any
    tfidf: Any
    svd: Any
    tokenizer_index: dict[str, int]
    tokenizer_oov: int | None
    max_len: int
    trusted_domains: frozenset[str]
    threshold: float
    version: str
    _lock: Any = field(default_factory=Lock, init=False, repr=False)

    def predict(self, url: str) -> tuple[str, float, float, str]:
        # Notebook 08 lowercases model input. Dataset lookup uses a separate URL.
        u = str(url).strip().lower()
        # The dataset layer handles known safe URLs; all remaining URLs use AI.
        with self._lock:
            skel = skeletonize(u)
            feats = np.array([extract_features(u)], dtype=np.float32)
            scaled = self.scaler.transform(feats)
            seq = pad_post(texts_to_char_sequences([skel], self.tokenizer_index, self.tokenizer_oov), self.max_len)
            nn_prob = float(self.nn.predict([np.array(seq), scaled], verbose=0).ravel()[0])
            f2 = self.svd.transform(self.tfidf.transform([f2_doc(skel)])).astype(np.float32)
            stack = np.column_stack([[nn_prob], scaled, f2])
            prob = float(self.xgb.predict_proba(stack)[0][1])
        if not (0 <= nn_prob <= 1 and 0 <= prob <= 1):
            raise ValueError("invalid model probabilities")
        status = "Phishing" if prob >= self.threshold else "Safe"
        return status, prob, nn_prob, "ai_analysis"


def load_pipeline(model_dir: Path = MODEL_DIR) -> Pipeline:
    # Kiểm tra toàn vẹn trước mọi thao tác nạp, kể cả đọc meta.json.
    _verify_model_hashes(model_dir)
    os.environ["KERAS_BACKEND"] = "tensorflow"
    import xgboost as xgb
    from keras.models import load_model

    meta = json.loads((model_dir / "meta.json").read_text(encoding="utf-8"))
    threshold = float(meta["threshold"])
    version = meta["model_version"]
    max_len = int(meta["max_len"])
    if (list(meta["feature_names"]) != list(FEATURE_NAMES) or len(FEATURE_NAMES) != 41
            or not math.isfinite(threshold) or not 0 <= threshold <= 1
            or not re.fullmatch(r"[vV]?[0-9][0-9A-Za-z]*(?:[._+-][0-9A-Za-z]+)*", version)):
        raise ValueError("incompatible model metadata")

    tokenizer_index, tokenizer_oov = load_tokenizer_json(model_dir / "tokenizer.json")
    with (model_dir / "scaler.pkl").open("rb") as handle:
        scaler = pickle.load(handle)
    with (model_dir / "tfidf_f2.pkl").open("rb") as handle:
        tfidf = pickle.load(handle)
    if not repair_tfidf_idf(tfidf):
        raise ValueError("incompatible TF-IDF artifact")
    with (model_dir / "svd_f2.pkl").open("rb") as handle:
        svd = pickle.load(handle)

    classifier = xgb.XGBClassifier()
    classifier.load_model(model_dir / "xgb_model.json")
    nn = load_model(model_dir / "phishing_nn.keras")
    if (not tokenizer_index or scaler.n_features_in_ != 41 or svd.components_.shape[0] != 128
            or classifier.n_features_in_ != 170 or [shape[-1] for shape in nn.input_shape] != [max_len, 41]):
        raise ValueError("incompatible model dimensions")

    return Pipeline(
        nn=nn, xgb=classifier, scaler=scaler, tfidf=tfidf, svd=svd,
        tokenizer_index=tokenizer_index, tokenizer_oov=tokenizer_oov, max_len=max_len,
        trusted_domains=frozenset(meta["trusted_domains"]), threshold=threshold, version=version,
    )
