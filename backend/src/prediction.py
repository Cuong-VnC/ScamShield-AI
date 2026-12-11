"""Public URL analysis and its exact dataset lookup."""

import logging
import re
from dataclasses import dataclass
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel

from backend.shared.supabase_store import SupabaseStore, get_store
from backend.shared.url_rules import canonical_url, lookup_admin_rule
from backend.src.api_protection import ApiError, analysis_slot, log_failure
from backend.src.dataset_store import Dataset, lookup_url
from backend.src.domain_info import get_domain_info, resolve_dns
from backend.src.features import get_advanced_insights
from backend.src.network_safety import UnsafeTarget, ip_literal, public_addresses
from backend.src.reputation import check_google_safe_browsing, check_urlhaus


router = APIRouter()
_SCHEME = re.compile(r"^[a-z][a-z0-9+.-]*:", re.I | re.ASCII)
_HTTP = re.compile(r"^https?://", re.I | re.ASCII)
_BARE_PORT = re.compile(r"^[^:/?#@]+\.[^:/?#@]+:[0-9]+(?:[/?#]|$)")
_AUTHORITY = re.compile(r"(\[[^\]]+\]|[^:]+)(?::([0-9]+))?")
_CONTROLS = re.compile(r"[\x00-\x1f\x7f-\x9f\ud800-\udfff]")
_FORBIDDEN = re.compile(r"[\s\\<>\"']")


class URLRequest(BaseModel):
    url: str


@dataclass(frozen=True)
class Target:
    input_url: str
    url: str
    host: str
    lookup_urls: tuple[str, ...]


def _require_public_target(host: str, dns_result: tuple[str, dict]) -> None:
    status, records = dns_result
    try:
        if status == "blocked":
            raise UnsafeTarget("non-public address")
        public_addresses(host, records)
    except UnsafeTarget:
        raise ApiError(400, "URL blocked for security reasons", "URL_BLOCKED") from None


def parse_target(value: str) -> Target:
    raw = value.strip()
    if not raw or len(raw) > 2048 or _CONTROLS.search(value) or _FORBIDDEN.search(raw):
        raise ApiError(400, "URL invalid or too long", "INVALID_REQUEST")

    explicit_scheme = bool(_HTTP.match(raw))
    try:
        if not explicit_scheme and _SCHEME.match(raw) and not _BARE_PORT.match(raw):
            raise ValueError("unsupported scheme")
        candidate = raw if explicit_scheme else "http://" + raw
        parsed = urlsplit(candidate)
        host = parsed.hostname
        authority = _AUTHORITY.fullmatch(parsed.netloc)
        if not host or not host.isascii() or not authority or "@" in parsed.netloc or parsed.port == 0:
            raise ValueError("invalid authority")
        ip = ip_literal(host)
        if parsed.netloc.startswith("[") and (ip is None or ip.version != 6):
            raise ValueError("invalid IP literal")
        if ip is None and re.fullmatch(r"(?:[0-9]+|0x[0-9a-f]+)", host.rstrip(".").rsplit(".", 1)[-1]):
            raise ValueError("ambiguous numeric host")
    except ValueError:
        raise ApiError(400, "URL must be a valid HTTP or HTTPS address", "INVALID_URL") from None

    _require_public_target(host, ("unchecked", {}))

    # Normalize only scheme and host case. Keep the port and complete suffix,
    # including empty delimiters and the original percent escapes.
    host_text, port_text = authority.groups()
    suffix = candidate[len(parsed.scheme) + 3 + len(parsed.netloc):]
    normalized = host_text.lower() + (":" + port_text if port_text is not None else "") + suffix
    url = f"{parsed.scheme}://{normalized}"
    lookup_urls = tuple(dict.fromkeys((raw, url if explicit_scheme else normalized, url)))
    return Target(raw, url, host, lookup_urls)


def _technical_report(*, age="N/A", dns="Unknown", impersonation="Low", shortened=False) -> dict:
    return {"domain_age": age, "dns_status": dns, "impersonation_risk": impersonation, "is_shortened": shortened}


def _dataset_verdict(url: str, dataset: Dataset) -> dict:
    blocked = dataset is Dataset.MALICIOUS
    return {
        "url": url, "status": "Phishing" if blocked else "Safe",
        "probability": 1.0 if blocked else 0.0, "risk_level": "High" if blocked else "Low",
        "technical_report": _technical_report(),
        "source": "database_blacklist" if blocked else "database_whitelist",
        "domain_info": None, "domain_status": "unknown", "warning": None,
    }


def _with_domain_info(result: dict, info: dict) -> dict:
    status = info.get("status", "unknown")
    warning = None
    if status == "inactive":
        if (info.get("dns") or {}).get("status") == "no_answer":
            warning = ("Tên miền tồn tại nhưng không có bản ghi DNS trỏ tới máy chủ web "
                       "(không có A/AAAA) — tên miền có thể đã ngừng hoạt động.")
        else:
            warning = ("Tên miền phân giải được DNS nhưng không phản hồi HTTP(S) — "
                       "tên miền có thể đã ngừng hoạt động hoặc đang chặn truy cập.")
    elif status == "unknown":
        warning = ("Không kiểm tra được trạng thái hoạt động của tên miền "
                   "(DNS/HTTP không phản hồi) — kết quả AI vẫn được hiển thị.")
    return {**result, "domain_info": info, "domain_status": status, "warning": warning}


@router.get("/domain-info")
def domain_info(url: str = ""):
    with analysis_slot():
        target = parse_target(url)
        dns_result = resolve_dns(target.host)
        _require_public_target(target.host, dns_result)
        return {"url": target.input_url, "domain_info": get_domain_info(target.url, dns_result=dns_result)}


def _analyze_client_target(target: Target, request: Request, store: SupabaseStore) -> dict:
    dataset = lookup_url(store, target.lookup_urls)
    if dataset is not None:
        return _dataset_verdict(target.input_url, dataset)

    dns_result = resolve_dns(target.host)
    _require_public_target(target.host, dns_result)
    info = get_domain_info(target.url, dns_result=dns_result)
    if dns_result[0] == "nxdomain":
        age = info.get("whois", {}).get("age_days")
        return {
            "url": target.input_url, "status": "DomainNotFound", "probability": None, "risk_level": "Unknown",
            "technical_report": _technical_report(age=age if age is not None else "N/A", dns="No DNS record",
                                                  impersonation="Unknown"),
            "domain_info": info, "domain_status": "nonexistent", "warning": None,
            "message": (f"Tên miền {info.get('domain') or target.host} không tồn tại "
                        "(DNS không phân giải được) — không thể truy cập."),
            "source": "domain_check",
        }

    reputation = check_urlhaus(target.url) or check_google_safe_browsing(target.url)
    if reputation is not None:
        return _with_domain_info({"url": target.input_url, **reputation}, info)

    pipeline = request.app.state.pipeline
    if pipeline is None:
        raise ApiError(503, "Models not loaded", "MODEL_NOT_READY")
    try:
        status, prob, nn_prob, source = pipeline.predict(target.url)
        technical_report = _technical_report()
        if source == "ai_analysis":
            insights = get_advanced_insights(target.url, info)
            technical_report = _technical_report(
                age=insights.get("domain_age_days", "N/A"), dns=insights.get("dns_status", "Unknown"),
                impersonation=insights.get("impersonation_risk", "Low"), shortened=insights.get("is_shortened", False),
            )
            technical_report["nn_probability"] = round(nn_prob, 4)
        risk = "High" if prob >= 0.7 else "Medium" if prob >= 0.4 else "Low"
        return _with_domain_info({
            "url": target.input_url, "status": status, "probability": round(prob, 4),
            "risk_level": risk, "technical_report": technical_report, "source": source,
        }, info)
    except Exception as exc:
        log_failure("prediction_failed", exc, level=logging.ERROR)
        raise ApiError(500, "Internal server error", "INTERNAL_ERROR") from None


@router.post("/predict")
def predict(body: URLRequest, request: Request, store: SupabaseStore = Depends(get_store)):
    with analysis_slot():
        target = parse_target(body.url)
        # Keep input validation/network safeguards; Admin decisions override datasets and AI.
        # A database failure propagates instead of being mistaken for a missing rule.
        rule = lookup_admin_rule(target.url, store)
        if rule is not None:
            result = {
                **rule, "url": target.input_url,
                "technical_report": {**_technical_report(), **rule.get("technical_report", {})},
            }
        else:
            # Preserve the Client pipeline's URL spelling/case for inference and dataset matching.
            result = _analyze_client_target(target, request, store)
        store.insert("scamshield_scans", {
            "user_id": None, "url": canonical_url(target.url), "result": result,
        })
        return result
