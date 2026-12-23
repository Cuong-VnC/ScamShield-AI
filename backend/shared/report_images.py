"""Ảnh minh chứng của báo cáo: kiểm tra, lưu vào bucket riêng tư và đọc lại cho Admin.

Client gửi ảnh dạng data URL base64 trong body JSON (API cố ý không nhận
multipart, xem requirements.txt). Chỉ tin chữ ký nhị phân (magic bytes),
không tin MIME khai báo; ảnh chỉ được trả lại cho Admin đã xác thực.
"""
import base64
import binascii
import re
from uuid import uuid4

from backend.src.api_protection import ApiError, log_failure

BUCKET = "scamshield-report-images"
MAX_IMAGES = 3
MAX_IMAGE_BYTES = 1536 * 1024  # 1.5 MB sau khi giải mã (client đã nén trước khi gửi)
# Độ dài chuỗi data URL tối đa: base64 tăng 4/3 + phần đầu "data:image/webp;base64,".
MAX_DATA_URL_CHARS = (MAX_IMAGE_BYTES + 2) // 3 * 4 + 64

_DATA_URL = re.compile(r"^data:(image/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$")
_EXT = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}


def sniff(data):
    """Trả MIME theo chữ ký file, None nếu không phải JPEG/PNG/WebP."""
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def decode(value):
    """Data URL -> (bytes, mime). Lỗi trả 422 INVALID_IMAGE."""
    match = _DATA_URL.match(value)
    if not match:
        raise ApiError(422, "Image must be a JPEG, PNG or WebP data URL", "INVALID_IMAGE")
    try:
        data = base64.b64decode(match.group(2), validate=True)
    except (binascii.Error, ValueError):
        raise ApiError(422, "Image is not valid base64", "INVALID_IMAGE") from None
    if not data or len(data) > MAX_IMAGE_BYTES:
        raise ApiError(422, "Image is empty or too large", "INVALID_IMAGE")
    mime = sniff(data)
    if mime is None or mime != match.group(1):
        raise ApiError(422, "Image content does not match its type", "INVALID_IMAGE")
    return data, mime


def store_images(store, values):
    """Kiểm tra toàn bộ ảnh trước, rồi mới tải lên. Trả danh sách đường dẫn."""
    decoded = [decode(value) for value in values]
    folder, paths = uuid4().hex, []
    try:
        for index, (data, mime) in enumerate(decoded):
            path = f"{folder}/{index}.{_EXT[mime]}"
            store.upload_object(BUCKET, path, data, mime)
            paths.append(path)
    except Exception:
        discard(store, paths)
        raise
    return paths


def discard(store, paths):
    """Xóa ảnh mồ côi (best-effort) khi lưu báo cáo thất bại."""
    try:
        store.remove_objects(BUCKET, paths)
    except Exception as exc:  # noqa: BLE001 - không che lỗi gốc
        log_failure("report_image_cleanup_failed", exc)


def load_data_urls(store, paths):
    """Đọc ảnh từ bucket, trả data URL cho trang Admin (CSP chỉ cho img-src data:)."""
    images = []
    for path in paths:
        if not isinstance(path, str) or not re.fullmatch(r"[0-9a-f]{32}/[0-2]\.(?:jpg|png|webp)", path):
            continue
        data, _ = store.download_object(BUCKET, path)
        mime = sniff(data)
        if mime is None:
            continue
        images.append("data:" + mime + ";base64," + base64.b64encode(data).decode("ascii"))
    return images
