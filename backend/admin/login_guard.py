"""Chống brute-force đăng nhập admin (S-3), đếm trong bộ nhớ process.

Khóa theo cặp (IP client, hash của email): sai 5 lần trong 15 phút thì khóa
tạm 15 phút, mọi lần thử tiếp theo (kể cả đúng mật khẩu) nhận 429
LOGIN_LOCKED kèm Retry-After. Đăng nhập thành công xóa bộ đếm. Email chỉ
lưu dạng SHA-256, không lưu email gốc; khóa được tạo cho mọi email được
thử kể cả email không tồn tại nên không lộ tài khoản có tồn tại hay không.

Giới hạn: bộ nhớ theo process (restart là mất, nhiều instance không chia
sẻ) và tối đa MAX_ENTRIES khóa — entry hết hạn bị dọn, quá giới hạn thì
đẩy entry cũ nhất ra. Lớp này bổ sung cho rate limit riêng route login và
Turnstile, không thay thế chúng.
"""

import hashlib
import math
from collections import OrderedDict
from threading import Lock
from time import monotonic

from backend.src.api_protection import ApiError, client_ip

MAX_FAILURES = 5
WINDOW_SECONDS = 15 * 60
LOCK_SECONDS = 15 * 60
MAX_ENTRIES = 4096


class LoginGuard:
    def __init__(self, max_entries=MAX_ENTRIES):
        # key -> [số lần sai, mốc bắt đầu cửa sổ, mốc hết khóa (0 nếu chưa khóa)]
        self._entries = OrderedDict()
        self._max_entries = max_entries
        self._lock = Lock()

    @staticmethod
    def _key(ip, email):
        email_hash = hashlib.sha256(
            str(email or "").strip().lower().encode("utf-8")).hexdigest()
        return (ip or "unknown", email_hash)

    def _prune(self, now):
        expired = [key for key, entry in self._entries.items()
                   if entry[2] <= now and now - entry[1] > WINDOW_SECONDS]
        for key in expired:
            del self._entries[key]
        while len(self._entries) > self._max_entries:
            self._entries.popitem(last=False)

    def check(self, ip, email):
        """Ném ApiError 429 LOGIN_LOCKED nếu cặp (IP, email) đang bị khóa."""
        key = self._key(ip, email)
        now = monotonic()
        with self._lock:
            entry = self._entries.get(key)
            if entry is not None and entry[2] > now:
                retry_after = max(1, math.ceil(entry[2] - now))
                raise ApiError(429, "Too many failed login attempts; try again later",
                               "LOGIN_LOCKED", {"Retry-After": str(retry_after)})

    def record_failure(self, ip, email):
        key = self._key(ip, email)
        now = monotonic()
        with self._lock:
            entry = self._entries.pop(key, None)
            if entry is None or (entry[2] <= now and now - entry[1] > WINDOW_SECONDS):
                entry = [0, now, 0.0]
            entry[0] += 1
            if entry[0] >= MAX_FAILURES:
                entry[2] = now + LOCK_SECONDS
            self._entries[key] = entry
            self._prune(now)

    def record_success(self, ip, email):
        with self._lock:
            self._entries.pop(self._key(ip, email), None)


_guard = LoginGuard()


def _request_ip(request):
    scope = getattr(request, "scope", None)
    return client_ip(scope) if isinstance(scope, dict) else None


def check_login_allowed(request, email):
    _guard.check(_request_ip(request), email)


def record_login_failure(request, email):
    _guard.record_failure(_request_ip(request), email)


def record_login_success(request, email):
    _guard.record_success(_request_ip(request), email)
