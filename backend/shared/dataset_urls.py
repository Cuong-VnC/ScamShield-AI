"""Normalize dataset URLs without changing case-sensitive paths or queries."""
from urllib.parse import urlsplit, urlunsplit

from backend.shared.url_rules import canonical_url


def dataset_url(value: str) -> str:
    validated = urlsplit(canonical_url(value))
    original = urlsplit(value.strip() if "://" in value else "http://" + value.strip())
    return urlunsplit((validated.scheme, validated.netloc, original.path or "/", original.query, ""))
