"""Sinh lại SHA256SUMS.json cho các file model trong thư mục này.

Chạy mỗi khi thay model, trước khi commit/deploy:

    python backend/models/make_hashes.py

Backend kiểm tra SHA-256 của từng file với manifest này trước khi nạp
(pickle.load/load_model) và từ chối chạy nếu lệch — xem
backend/src/inference.py. Commit SHA256SUMS.json cùng lúc với file model.
"""

import hashlib
import json
from pathlib import Path

MODEL_FILES = (
    "scaler.pkl",
    "tfidf_f2.pkl",
    "svd_f2.pkl",
    "phishing_nn.keras",
    "xgb_model.json",
    "tokenizer.json",
    "meta.json",
)


def sha256_of(path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main():
    model_dir = Path(__file__).resolve().parent
    hashes = {}
    for name in MODEL_FILES:
        path = model_dir / name
        if not path.is_file():
            raise SystemExit(f"Thiếu file model: {path}")
        hashes[name] = sha256_of(path)
        print(f"{hashes[name]}  {name}")
    manifest = model_dir / "SHA256SUMS.json"
    manifest.write_text(json.dumps(hashes, indent=2, sort_keys=True) + "\n",
                        encoding="utf-8")
    print(f"Đã ghi {manifest}")


if __name__ == "__main__":
    main()
