"""Load and run the notebook 08 model stack shipped with SSA."""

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
    registrable_domain, skeletonize, texts_to_char_sequences,
)
from backend.src.tfidf_compat import repair_tfidf_idf


MODEL_DIR = Path(__file__).resolve().parents[1] / "models"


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
        if registrable_domain(u) in self.trusted_domains:
            return "Safe", 0.0, 0.0, "whitelist"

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
