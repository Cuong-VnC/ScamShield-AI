"""Legacy URL normalization used only for validation by dataset_urls."""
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
