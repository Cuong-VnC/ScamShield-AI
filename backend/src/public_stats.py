"""Public statistics derived from both URL datasets."""

import asyncio
from collections.abc import Callable
from time import monotonic
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict
from starlette.concurrency import run_in_threadpool

from backend.shared.supabase_store import SupabaseStore, get_store
from backend.src.api_protection import ApiError
from backend.src.dataset_store import MAX_SAFE_COUNT, Dataset, count_rows


router = APIRouter()
STATS_TTL = 5
UNAVAILABLE_TTL = 2


class PublicStats(BaseModel):
    model_config = ConfigDict(frozen=True)

    phishing_urls: int | None = None
    legitimate_urls: int | None = None
    total_urls: int | None = None
    malicious_ratio_percent: float | None = None
    status: Literal["available", "partial", "unavailable"] = "unavailable"


async def _read_count(store: SupabaseStore, dataset: Dataset) -> int | None:
    try:
        return await run_in_threadpool(count_rows, store, dataset)
    except (ApiError, ValueError, httpx.InvalidURL):
        # The shared store classifies upstream HTTP and transport failures.
        return None


async def _read_stats(store: SupabaseStore) -> PublicStats:
    phishing, legitimate = await asyncio.gather(
        _read_count(store, Dataset.MALICIOUS), _read_count(store, Dataset.SAFE),
    )
    if phishing is None or legitimate is None or phishing + legitimate > MAX_SAFE_COUNT:
        return PublicStats()

    total = phishing + legitimate
    # Compute hundredths of a percent with integer arithmetic, rounding half up.
    ratio = (phishing * 10_000 * 2 + total) // (2 * total) / 100 if total else None
    return PublicStats(
        phishing_urls=phishing,
        legitimate_urls=legitimate,
        total_urls=total,
        malicious_ratio_percent=ratio,
        status="available" if total else "partial",
    )


class StatsCache:
    def __init__(self, *, ttl: float = STATS_TTL, unavailable_ttl: float = UNAVAILABLE_TTL,
                 clock: Callable[[], float] = monotonic):
        self._ttl = ttl
        self._unavailable_ttl = unavailable_ttl
        self._clock = clock
        self._lock = asyncio.Lock()
        self._value = PublicStats()
        self._expires = float("-inf")

    async def get(self, store: SupabaseStore) -> PublicStats:
        if self._clock() < self._expires:
            return self._value
        async with self._lock:
            if self._clock() >= self._expires:
                self._value = await _read_stats(store)
                ttl = self._unavailable_ttl if self._value.status == "unavailable" else self._ttl
                self._expires = self._clock() + ttl
            return self._value


@router.get("/stats", response_model=PublicStats)
async def stats(request: Request, store: SupabaseStore = Depends(get_store)) -> PublicStats:
    return await request.app.state.stats_cache.get(store)
