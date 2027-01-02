"""Request identification, safe errors and per-process API limits.

Mọi giới hạn trong module này (rate limit, hàng đợi phân tích) đều nằm trong
bộ nhớ của từng process: chạy nhiều instance thì mỗi instance có bucket riêng.
Muốn giới hạn toàn cục khi scale ngang cần chuyển sang Redis/gateway.
"""

import ipaddress
import logging
import math
import os
from collections import OrderedDict
from contextlib import contextmanager
from contextvars import ContextVar
from threading import BoundedSemaphore, Lock
from time import monotonic
from uuid import uuid4

import anyio
from fastapi import HTTPException
from starlette.responses import JSONResponse


logger = logging.getLogger("uvicorn.error.scamshield")
request_id = ContextVar("request_id", default="-")
MAX_BODY_BYTES = 16 * 1024
BODY_TIMEOUT = 5


def _env_bool(name, default=False):
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name, default, minimum, maximum):
    try:
        value = int(os.getenv(name, ""))
    except ValueError:
        return default
    return max(minimum, min(maximum, value))


def _env_float(name, default, minimum, maximum):
    try:
        value = float(os.getenv(name, ""))
    except ValueError:
        return default
    if not math.isfinite(value):
        return default
    return max(minimum, min(maximum, value))


def docs_enabled():
    """Chỉ mở /docs, /redoc, /openapi.json khi SCAMSHIELD_ENABLE_DOCS=true (dev)."""
    return _env_bool("SCAMSHIELD_ENABLE_DOCS")


# ---------------------------------------------------------------------------
# Hàng đợi phân tích (S-2): tối đa ANALYSIS_CONCURRENCY lượt chạy đồng thời,
# lượt thừa xếp hàng chờ tối đa ANALYSIS_QUEUE_WAIT_SECONDS thay vì bị 503
# ngay; hàng đợi đầy (ANALYSIS_QUEUE_MAX người chờ) thì 503 SERVER_BUSY.
# Số slot cố định lúc import (đổi env cần restart process); thời gian chờ và
# độ dài hàng đợi đọc lại mỗi lượt. Route sync chạy trong threadpool nên
# threading semaphore acquire(timeout=...) là đúng; lưu ý mỗi người chờ giữ
# một thread của threadpool trong lúc chờ.
# ---------------------------------------------------------------------------
_ANALYSIS_CONCURRENCY = _env_int("ANALYSIS_CONCURRENCY", 4, 1, 64)
_slots = BoundedSemaphore(_ANALYSIS_CONCURRENCY)
_waiting = 0
_waiting_lock = Lock()


def _server_busy():
    return ApiError(503, "Server is busy", "SERVER_BUSY", {"Retry-After": "2"})


@contextmanager
def analysis_slot():
    if _slots.acquire(blocking=False):
        try:
            yield
        finally:
            _slots.release()
        return
    wait_seconds = _env_float("ANALYSIS_QUEUE_WAIT_SECONDS", 8.0, 0.0, 60.0)
    queue_max = _env_int("ANALYSIS_QUEUE_MAX", 16, 0, 1024)
    global _waiting
    with _waiting_lock:
        if _waiting >= queue_max:
            raise _server_busy()
        _waiting += 1
    try:
        acquired = wait_seconds > 0 and _slots.acquire(timeout=wait_seconds)
    finally:
        with _waiting_lock:
            _waiting -= 1
    if not acquired:
        raise _server_busy()
    try:
        yield
    finally:
        _slots.release()


class ApiError(HTTPException):
    def __init__(self, status_code, detail, code, headers=None):
        super().__init__(status_code, detail, headers)
        self.code = code


def error_response(status, detail, code, headers=None):
    return JSONResponse(
        {"detail": detail, "error_code": code, "request_id": request_id.get()},
        status_code=status, headers=headers,
    )


def log_failure(event, exc, *, level=logging.WARNING):
    logger.log(level, "%s request_id=%s exception_type=%s",
               event, request_id.get(), type(exc).__name__)


# ---------------------------------------------------------------------------
# IP client thật sau proxy (S-2).
#
# Chỉ tin header X-Forwarded-For khi TRUST_PROXY_HEADERS=true (đặt trên
# Render, nơi request luôn đi qua proxy của Render/Cloudflare) hoặc khi
# FORWARDED_ALLOW_IPS được cấu hình rõ thành danh sách IP proxy cụ thể.
# Giá trị "*" đơn độc KHÔNG tính là cấu hình rõ: đó là mặc định của
# Render/uvicorn, không phân biệt được với cấu hình có chủ đích, nên trên
# Render vẫn phải đặt TRUST_PROXY_HEADERS=true mới bật đọc X-Forwarded-For.
# TUYỆT ĐỐI không bật tin proxy khi app nhận kết nối trực tiếp từ Internet:
# client tự gửi X-Forwarded-For giả sẽ qua mặt được rate limit theo IP.
# ---------------------------------------------------------------------------
def _trust_proxy_headers():
    if _env_bool("TRUST_PROXY_HEADERS"):
        return True
    forwarded = (os.getenv("FORWARDED_ALLOW_IPS") or "").strip()
    return bool(forwarded) and forwarded != "*"


def _parse_ip(value):
    try:
        addr = ipaddress.ip_address(str(value).strip())
    except ValueError:
        return None
    if addr.version == 6 and addr.ipv4_mapped:
        return addr.ipv4_mapped
    return addr


def client_ip(scope):
    """IP client thật dạng chuỗi, hoặc None nếu không xác định được.

    Khi tin proxy: lấy IP đầu tiên trong X-Forwarded-For (IP client gốc do
    proxy tin cậy ghi) và validate bằng ipaddress; header thiếu/hỏng thì
    rơi xuống địa chỉ peer. Trên Render mà chưa bật tin proxy, peer là proxy
    nội bộ (IP không public) nên trả None để dùng bucket chung thay vì gộp
    nhầm mọi người dùng vào một IP proxy.
    """
    if _trust_proxy_headers():
        for name, value in scope.get("headers") or ():
            if name.lower() == b"x-forwarded-for":
                addr = _parse_ip(value.decode("latin-1").split(",", 1)[0])
                if addr is not None:
                    return str(addr)
                break
    peer = scope.get("client")
    addr = _parse_ip(peer[0]) if peer else None
    if addr is None:
        return None
    if os.getenv("RENDER") == "true" and not addr.is_global:
        return None
    return str(addr)


def _client_key(scope):
    """Khóa bucket rate limit theo IP; IPv6 gộp theo /64, None = bucket chung."""
    ip = client_ip(scope)
    if ip is None:
        return None
    addr = _parse_ip(ip)
    if addr is not None and addr.version == 6:
        return str(ipaddress.ip_network((addr, 64), strict=False).network_address)
    return ip


class RateLimiter:
    """Token bucket theo IP; key None (không rõ IP) dùng một bucket chung."""

    def __init__(self, capacity=15, refill=0.5, shared_capacity=30, shared_refill=3.0,
                 max_peers=4096):
        self.capacity = capacity
        self.refill = refill
        self.shared_capacity = shared_capacity
        self.shared_refill = shared_refill
        self._peers = OrderedDict()
        self._shared = None
        self._max_peers = max_peers
        self._lock = Lock()

    def allow(self, key):
        """Trả (được phép, Retry-After giây nếu bị chặn)."""
        capacity, refill = ((self.shared_capacity, self.shared_refill) if key is None
                            else (self.capacity, self.refill))
        with self._lock:
            now = monotonic()
            last = self._shared if key is None else self._peers.pop(key, None)
            tokens = capacity if last is None else min(capacity, last[0] + (now - last[1]) * refill)
            allowed = tokens >= 1
            entry = (tokens - int(allowed), now)
            if key is None:
                self._shared = entry
            else:
                self._peers[key] = entry
                if len(self._peers) > self._max_peers:
                    self._peers.popitem(last=False)
        retry_after = 0 if allowed else max(1, math.ceil((1 - tokens) / refill))
        return allowed, retry_after


# Giới hạn riêng chặt cho đăng nhập admin (S-2/S-3): burst 5, nạp 5/phút/IP.
# Bucket chung khi không rõ IP: burst 10, nạp 10/phút cho toàn hệ thống —
# đủ cho admin thật đăng nhập, nhưng phải bật TRUST_PROXY_HEADERS trên
# Render để mỗi IP có bucket riêng, tránh kẻ tấn công chiếm bucket chung.
DEFAULT_ROUTE_LIMITS = {
    ("POST", "/api/admin/auth/login"): (5, 5 / 60, 10, 10 / 60),
    # Báo cáo có thể kèm ảnh (body tới ~6 MB): burst 5, nạp 5/phút/IP.
    ("POST", "/api/reports"): (5, 5 / 60, 20, 20 / 60),
    # Opt-in public extension scan: burst 5, replenish 10/minute per IP.
    ("POST", "/api/extension/predict"): (5, 10 / 60, 5, 10 / 60),
}

# Route được nhận body lớn hơn MAX_BODY_BYTES: (số byte tối đa, giây chờ body).
# /api/reports: 3 ảnh x 1.5 MB, base64 tăng 4/3, cộng phần JSON còn lại.
ROUTE_BODY_LIMITS = {
    ("POST", "/api/reports"): (6_400_000, 30),
}


class RequestProtection:
    """Rate limit + giới hạn body cho các route được bảo vệ.

    route_limits: dict {(method, path): (burst, refill_mỗi_giây)} hoặc
    (burst, refill, shared_burst, shared_refill); ghi đè DEFAULT_ROUTE_LIMITS,
    đặt giá trị None để tắt giới hạn riêng của một route. Route có giới hạn
    riêng dùng bucket riêng thay cho bucket chung.
    """

    def __init__(self, app, *, protected_prefixes=(), route_limits=None):
        self.app = app
        # Bucket chung: theo IP burst 15, nạp 30/phút; không rõ IP burst 30, nạp 180/phút.
        self.limiter = RateLimiter()
        self.protected_prefixes = tuple(protected_prefixes)
        limits = dict(DEFAULT_ROUTE_LIMITS)
        if route_limits:
            limits.update(route_limits)
        self.route_limiters = {
            route: RateLimiter(*config) for route, config in limits.items() if config
        }
        # Hard shared budget in addition to the per-IP limit. Each worker has
        # its own budget; use one worker or an external shared gateway limiter.
        self.extension_global_limiter = RateLimiter(shared_capacity=20, shared_refill=20 / 60)

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        method, path = scope["method"], scope["path"]
        route_limiter = self.route_limiters.get((method, path))
        guarded = (route_limiter is not None
                   or path.startswith(self.protected_prefixes)
                   or (method, path) in {("POST", "/predict"), ("GET", "/domain-info")})
        rid = uuid4().hex
        token = request_id.set(rid)
        status = None

        async def send_with_id(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                message = {**message, "headers": [*message["headers"], (b"x-request-id", rid.encode("ascii"))]}
            await send(message)

        try:
            if guarded:
                allowed, retry_after = (route_limiter or self.limiter).allow(_client_key(scope))
                if allowed and (method, path) == ("POST", "/api/extension/predict"):
                    allowed, retry_after = self.extension_global_limiter.allow(None)
                if not allowed:
                    response = error_response(429, "Too many requests", "RATE_LIMITED",
                                              {"Retry-After": str(retry_after)})
                    await response(scope, receive, send_with_id)
                    return
            if guarded and method == "POST":
                body = bytearray()
                max_body, body_timeout = ROUTE_BODY_LIMITS.get((method, path), (MAX_BODY_BYTES, BODY_TIMEOUT))
                try:
                    with anyio.fail_after(body_timeout):
                        while True:
                            message = await receive()
                            if message["type"] == "http.disconnect":
                                return
                            chunk = message.get("body", b"")
                            if len(body) + len(chunk) > max_body:
                                response = error_response(413, "Request body too large", "INVALID_REQUEST")
                                await response(scope, receive, send_with_id)
                                return
                            body.extend(chunk)
                            if not message.get("more_body"):
                                break
                except TimeoutError:
                    response = error_response(408, "Request body timed out", "REQUEST_TIMEOUT")
                    await response(scope, receive, send_with_id)
                    return

                async def replay():
                    nonlocal body
                    if body is None:
                        return await receive()
                    data, body = bytes(body), None
                    return {"type": "http.request", "body": data, "more_body": False}

                await self.app(scope, replay, send_with_id)
            else:
                await self.app(scope, receive, send_with_id)
        except Exception as exc:
            log_failure("request_failed", exc, level=logging.ERROR)
            if status is not None:
                raise
            response = error_response(500, "Internal server error", "INTERNAL_ERROR")
            await response(scope, receive, send_with_id)
        finally:
            # Log only fixed route names; query strings can contain user tokens.
            if guarded and status is not None and status not in {429, 413, 408}:
                logger.info("request request_id=%s route=%s status=%d", rid, path, status)
            request_id.reset(token)


# ---------------------------------------------------------------------------
# Security headers (S-8) cho cả hai API. API chỉ trả JSON nên CSP khóa chặt
# default-src 'none'; riêng trang docs (chỉ bật ở dev) được miễn CSP để
# Swagger UI/ReDoc tải được script. HSTS chỉ bật khi SCAMSHIELD_HSTS=true
# để không ép HTTPS ở local.
# ---------------------------------------------------------------------------
_DOCS_PATHS = {"/docs", "/redoc", "/openapi.json"}


class SecurityHeadersMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                headers = list(message["headers"])
                existing = {name.lower() for name, _ in headers}
                additions = [
                    (b"x-content-type-options", b"nosniff"),
                    (b"x-frame-options", b"DENY"),
                    (b"referrer-policy", b"strict-origin-when-cross-origin"),
                    (b"permissions-policy", b"camera=(), microphone=(), geolocation=()"),
                ]
                if scope["path"] not in _DOCS_PATHS:
                    additions.append(
                        (b"content-security-policy",
                         b"default-src 'none'; frame-ancestors 'none'"))
                if _env_bool("SCAMSHIELD_HSTS"):
                    additions.append(
                        (b"strict-transport-security",
                         b"max-age=31536000; includeSubDomains"))
                headers.extend(item for item in additions if item[0] not in existing)
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_headers)
