"""Xác thực Cloudflare Turnstile phía server (chống bot/brute-force, S-3).

Fail-closed khi đã đặt TURNSTILE_SECRET_KEY: thiếu token -> 403
CAPTCHA_REQUIRED; token sai hoặc không gọi được siteverify -> 403
CAPTCHA_FAILED. Chưa đặt secret thì bỏ qua kiểm tra (chế độ triển khai mềm:
deploy backend trước, gắn widget frontend sau, cuối cùng mới đặt secret lên
Render) nhưng ghi log cảnh báo một lần mỗi process.

Secret chỉ nằm trong biến môi trường của server, không commit vào repo.
Token Turnstile dùng một lần, hết hạn sau ~5 phút.
"""

import os
from threading import Lock

import httpx

from backend.src.api_protection import ApiError, client_ip, log_failure, logger

SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
_TIMEOUT = 5.0

_warned_lock = Lock()
_warned_unconfigured = False


def _warn_unconfigured_once():
    global _warned_unconfigured
    with _warned_lock:
        if _warned_unconfigured:
            return
        _warned_unconfigured = True
    logger.warning(
        "turnstile_not_configured TURNSTILE_SECRET_KEY is not set; "
        "captcha verification is DISABLED (soft rollout mode)")


def verify_turnstile(token, request):
    """Ném ApiError(403) nếu token thiếu/sai/không xác thực được.

    request: Starlette/FastAPI Request của route gọi (dùng để lấy IP client
    thật gửi kèm siteverify; IP không xác định được thì bỏ trường remoteip).
    """
    secret = (os.getenv("TURNSTILE_SECRET_KEY") or "").strip()
    if not secret:
        _warn_unconfigured_once()
        return
    if not token or not str(token).strip():
        raise ApiError(403, "Thiếu xác thực chống bot", "CAPTCHA_REQUIRED")
    data = {"secret": secret, "response": str(token).strip()}
    scope = getattr(request, "scope", None)
    remote_ip = client_ip(scope) if isinstance(scope, dict) else None
    if remote_ip:
        data["remoteip"] = remote_ip
    try:
        response = httpx.post(SITEVERIFY_URL, data=data, timeout=_TIMEOUT)
        result = response.json()
    except Exception as exc:
        # Không log token/secret; chỉ loại exception qua log_failure.
        log_failure("turnstile_siteverify_failed", exc)
        raise ApiError(403, "Không xác thực được chống bot, thử lại sau",
                       "CAPTCHA_FAILED") from None
    if response.status_code != 200 or not isinstance(result, dict) or not result.get("success"):
        # error-codes của Cloudflare không chứa secret/token, log để chẩn đoán.
        codes = result.get("error-codes") if isinstance(result, dict) else None
        logger.warning("turnstile_rejected status=%s error_codes=%s",
                       response.status_code, codes)
        raise ApiError(403, "Xác thực chống bot không thành công", "CAPTCHA_FAILED")
