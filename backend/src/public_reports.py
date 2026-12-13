"""Anonymous report intake. All report listing/review stays Admin-only."""
from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.shared.supabase_store import get_store
from backend.shared.dataset_urls import dataset_url
from backend.shared.turnstile import verify_turnstile

router = APIRouter(tags=["Client reports"])


class ReportInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    url: str = Field(min_length=1, max_length=2048)
    reason: str = Field(min_length=5, max_length=2000)
    # Token Cloudflare Turnstile chống spam; bắt buộc khi backend đã đặt
    # TURNSTILE_SECRET_KEY.
    captcha_token: str | None = Field(default=None, max_length=4096)

    @field_validator("url")
    @classmethod
    def normalize(cls, value):
        return dataset_url(value)


@router.post("/api/reports", status_code=201)
def submit_report(body: ReportInput, request: Request, response: Response,
                  store=Depends(get_store)):
    response.headers["Cache-Control"] = "no-store"
    verify_turnstile(body.captcha_token, request)
    row = store.insert("scamshield_reports", {
        "user_id": None, "url": body.url, "reason": body.reason,
    })
    # Never expose review notes, identity or other reports in a public response.
    return {"id": row["id"], "status": row["status"], "created_at": row["created_at"]}
