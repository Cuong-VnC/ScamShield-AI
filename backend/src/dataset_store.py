"""Read-only counts and exact URL matching for the public datasets."""

from enum import Enum

import httpx

from backend.shared.supabase_store import SupabaseStore
from backend.src.api_protection import ApiError
from backend.src.env_config import supabase_key_kind


MAX_SAFE_COUNT = (1 << 53) - 1


class Dataset(Enum):
    MALICIOUS = "phisurl_cleaned"
    SAFE = "safeurl_cleaned"


def count_rows(store: SupabaseStore, dataset: Dataset) -> int:
    if supabase_key_kind(store.public_key) not in {"anon", "publishable"}:
        raise ApiError(503, "Public dataset access is not configured", "STORAGE_NOT_READY")

    # SupabaseStore.rows uses GET with service-role credentials. The shared
    # request method also supports a public, bodyless exact count.
    body, count = store._request(
        "HEAD", f"/rest/v1/{dataset.value}", service=False,
        params={"select": "id", "limit": "1"}, count=True,
    )
    if body is not None or type(count) is not int or not 0 <= count <= MAX_SAFE_COUNT:
        raise ApiError(503, "Invalid dataset count", "STORAGE_UNAVAILABLE")
    return count


def lookup_url(store: SupabaseStore, urls: tuple[str, ...]) -> Dataset | None:
    """Check all exact spellings in the blocklist before reading the allowlist."""
    try:
        if supabase_key_kind(store.public_key) not in {"anon", "publishable"}:
            raise ValueError("public key required")

        for dataset, label in ((Dataset.MALICIOUS, 0), (Dataset.SAFE, 1)):
            for url in urls:
                rows, _ = store._request(
                    "GET", f"/rest/v1/{dataset.value}", service=False,
                    params={"select": "url,label", "url": "eq." + url, "limit": "1"},
                )
                if rows == []:
                    continue
                if not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], dict):
                    raise ValueError("unexpected dataset response")
                row = rows[0]
                if row.get("url") != url or type(row.get("label")) is not int or row["label"] != label:
                    raise ValueError("unexpected dataset row")
                return dataset
    except (ApiError, ValueError, httpx.InvalidURL):
        raise ApiError(503, "URL dataset lookup is temporarily unavailable", "DATASET_UNAVAILABLE") from None
    return None
