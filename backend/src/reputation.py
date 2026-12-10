"""Optional URLhaus and Google Safe Browsing checks."""

import os

import requests

from backend.src.api_protection import log_failure


def check_urlhaus(url: str) -> dict | None:
    api_key = os.getenv("URLHAUS_API_KEY")
    if not api_key:
        return None

    try:
        response = requests.post(
            "https://urlhaus-api.abuse.ch/v1/url/", data={"url": url},
            headers={"Auth-Key": api_key}, timeout=5, allow_redirects=False,
        )
        response.raise_for_status()
        data = response.json() if 200 <= response.status_code < 300 else {}
        if isinstance(data, dict) and data.get("query_status") == "ok":
            return {
                "status": "Phishing/Malicious", "probability": 1.0, "risk_level": "High",
                "technical_report": {"threat": data.get("threat", "unknown"),
                                     "urlhaus_reference": data.get("urlhaus_reference"),
                                     "status": data.get("url_status")},
                "source": "urlhaus_database",
            }
    except (requests.RequestException, ValueError) as exc:
        log_failure("urlhaus_lookup_failed", exc)
    return None


def check_google_safe_browsing(url: str) -> dict | None:
    api_key = os.getenv("GOOGLE_SAFE_BROWSING_API_KEY")
    if not api_key:
        return None

    payload = {
        "client": {"clientId": "phishing-detector", "clientVersion": "1.0.0"},
        "threatInfo": {
            "threatTypes": ["MALWARE", "SOCIAL_ENGINEERING", "UNWANTED_SOFTWARE"],
            "platformTypes": ["ANY_PLATFORM"], "threatEntryTypes": ["URL"],
            "threatEntries": [{"url": url}],
        },
    }
    try:
        response = requests.post(
            "https://safebrowsing.googleapis.com/v4/threatMatches:find",
            params={"key": api_key}, json=payload, timeout=5, allow_redirects=False,
        )
        response.raise_for_status()
        data = response.json() if 200 <= response.status_code < 300 else {}
        matches = data.get("matches") if isinstance(data, dict) else None
        if isinstance(matches, list) and matches and isinstance(matches[0], dict):
            threat = matches[0].get("threatType")
            if isinstance(threat, str) and threat:
                return {
                    "status": "Phishing", "probability": 1.0, "risk_level": "High",
                    "technical_report": {"threat_type": threat}, "source": "google_safe_browsing",
                }
    except (requests.RequestException, ValueError) as exc:
        log_failure("safe_browsing_lookup_failed", exc)
    return None
