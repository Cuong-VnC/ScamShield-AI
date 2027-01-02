"""Opt-in public extension scanning, separate from Turnstile-protected routes.

IDs/Origin are untrusted public client metadata, NOT authentication. This
endpoint is intentionally public when enabled; request limits, body bounds and
the existing network/analysis controls apply even to a forged client header.
"""

import os
import re

from starlette.middleware.cors import CORSMiddleware

from backend.src.api_protection import ApiError


EXTENSION_HEADER = "X-ScamShield-Extension-ID"
EXTENSION_PATH = "/api/extension/predict"
EXTENSION_ORIGIN_PATTERN = r"^chrome-extension://[a-p]{32}$"
_EXTENSION_ID = re.compile(r"[a-p]{32}", re.ASCII)


def require_extension_client(request) -> None:
    if os.getenv("SCAMSHIELD_EXTENSION_API_ENABLED", "").strip().lower() != "true":
        raise ApiError(503, "Extension scanning is not enabled", "EXTENSION_API_DISABLED")
    headers = request.headers.getlist(EXTENSION_HEADER)
    origins = request.headers.getlist("Origin")
    if len(headers) != 1 or _EXTENSION_ID.fullmatch(headers[0]) is None:
        raise ApiError(403, "Invalid extension client metadata", "INVALID_EXTENSION_CLIENT")
    # Some non-browser clients omit Origin. This is a public API, so absence of
    # Origin is not an authentication failure. A present Origin must match.
    if origins and (len(origins) != 1 or origins[0] != "chrome-extension://" + headers[0]):
        raise ApiError(403, "Invalid extension origin", "INVALID_EXTENSION_CLIENT")


class ExtensionCORSMiddleware:
    """Expose only the public scan endpoint to Chrome extension origins."""

    def __init__(self, app):
        self.app = app
        self.extension_cors = CORSMiddleware(
            app, allow_origin_regex=EXTENSION_ORIGIN_PATTERN,
            allow_methods=["POST"], allow_headers=["Content-Type", "Accept", EXTENSION_HEADER],
            allow_credentials=False, expose_headers=["X-Request-ID", "Retry-After"],
        )

    async def __call__(self, scope, receive, send):
        target = self.extension_cors if scope["type"] == "http" and scope["path"] == EXTENSION_PATH else self.app
        await target(scope, receive, send)
