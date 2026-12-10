"""Canonical exact-URL rules, separate from the legacy training tables."""
from urllib.parse import urlsplit, urlunsplit
import ipaddress
import re

from backend.src.api_protection import ApiError


def canonical_url(value):
    value = value.strip()
    if not value or len(value) > 2048 or any(c.isspace() or ord(c) < 32 for c in value):
        raise ApiError(400, "Invalid URL", "INVALID_URL")
    if "://" not in value:
        value = "http://" + value
    try:
        parsed = urlsplit(value)
        if parsed.scheme.lower() not in {"http", "https"} or not parsed.hostname:
            raise ValueError
        if parsed.username is not None or parsed.password is not None:
            raise ValueError
        host = parsed.hostname.encode("idna").decode("ascii").lower().rstrip(".")
        if "\\" in value or not host or ("." not in host and ":" not in host):
            raise ValueError
        if ":" in host:
            ipaddress.IPv6Address(host)
        elif len(host) > 253 or not all(re.fullmatch(
                r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) for label in host.split(".")):
            raise ValueError
        port = parsed.port
        if port is not None and not 1 <= port <= 65535:
            raise ValueError
        if ":" in host:
            host = f"[{host}]"
        if port is not None and port != (443 if parsed.scheme.lower() == "https" else 80):
            host += f":{port}"
        # The existing prediction pipeline lowercases the entire URL.
        result = urlunsplit((parsed.scheme.lower(), host, parsed.path or "/", parsed.query, "")).lower()
        if len(result) > 2048:
            raise ValueError
        return result
    except (ValueError, UnicodeError):
        raise ApiError(400, "URL must be a valid HTTP or HTTPS address", "INVALID_URL") from None


def lookup_admin_rule(raw_url, store):
    rules, _ = store.rows("scamshield_url_rules", filters={
        "url": "eq." + canonical_url(raw_url), "is_active": "eq.true"}, limit=1)
    if not rules:
        return None
    blocked = rules[0]["verdict"] == "blacklist"
    return {
        "url": raw_url, "status": "Phishing" if blocked else "Safe",
        "probability": 1.0 if blocked else 0.0,
        "risk_level": "High" if blocked else "Low",
        "technical_report": {"rule_reason": rules[0]["reason"]},
        "source": "admin_blacklist" if blocked else "admin_whitelist",
        "domain_info": None, "domain_status": "unknown", "warning": None,
    }
