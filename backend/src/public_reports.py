"""Anonymous report intake. All report listing/review stays Admin-only."""
from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.shared.supabase_store import get_store
from backend.shared.dataset_urls import dataset_url
from backend.shared.report_images import MAX_DATA_URL_CHARS, MAX_IMAGES, discard, store_images
from backend.shared.turnstile import verify_turnstile

router = APIRouter(tags=["Client reports"])


class ReportInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    url: str = Field(min_length=1, max_length=2048)
    reason: str = Field(min_length=5, max_length=2000)
    # Token Cloudflare Turnstile chống spam; bắt buộc khi backend đã đặt
    # TURNSTILE_SECRET_KEY.
    captcha_token: str | None = Field(default=None, max_length=4096)
    # Ảnh minh chứng (tùy chọn): data URL JPEG/PNG/WebP, kiểm tra kỹ trong report_images.
    images: list[str] = Field(default_factory=list, max_length=MAX_IMAGES)

    @field_validator("images")
    @classmethod
    def image_size(cls, value):
        if any(len(item) > MAX_DATA_URL_CHARS for item in value):
            raise ValueError("image too large")
        return value

    @field_validator("url")
    @classmethod
    def normalize(cls, value):
        return dataset_url(value)


@router.post("/api/reports", status_code=201)
def submit_report(body: ReportInput, request: Request, response: Response,
                  store=Depends(get_store)):
    response.headers["Cache-Control"] = "no-store"
    verify_turnstile(body.captcha_token, request)
    record = {"user_id": None, "url": body.url, "reason": body.reason}
    paths = store_images(store, body.images) if body.images else []
    if paths:
        # Chỉ gửi cột image_paths khi có ảnh: báo cáo không ảnh vẫn chạy được
        # trên database chưa áp migration 20261220_report_images.sql.
        record["image_paths"] = paths
    try:
        row = store.insert("scamshield_reports", record)
    except Exception:
        discard(store, paths)
        raise
    # Never expose review notes, identity or other reports in a public response.
    return {"id": row["id"], "status": row["status"], "created_at": row["created_at"]}
