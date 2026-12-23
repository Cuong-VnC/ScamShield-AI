"""Backend Admin contract. Client routes and public /stats are owned separately."""
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.admin.auth import admin_session, require_admin
from backend.admin.login_guard import (
    check_login_allowed, record_login_failure, record_login_success,
)
from backend.shared.report_images import load_data_urls
from backend.shared.supabase_store import get_store
from backend.shared.turnstile import verify_turnstile
from backend.src.api_protection import ApiError

router = APIRouter(prefix="/api/admin", tags=["Admin"])
REPORTS = "scamshield_reports"


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")

    @field_validator("*", mode="before")
    @classmethod
    def trim(cls, value, info):
        return value.strip() if isinstance(value, str) and info.field_name not in {"password", "refresh_token"} else value


class Login(Input):
    email: str = Field(min_length=3, max_length=254, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
    password: str = Field(min_length=1, max_length=128)
    # Token Cloudflare Turnstile; bắt buộc khi backend đã đặt TURNSTILE_SECRET_KEY.
    captcha_token: str | None = Field(default=None, max_length=4096)


class Refresh(Input):
    refresh_token: str = Field(min_length=1, max_length=8192)


class ReportReview(Input):
    decision: Literal["blacklist", "whitelist", "reject"]
    admin_note: str = Field(default="", max_length=2000)


def page_result(store, table, page, size, filters=None):
    rows, total = store.rows(table, filters=filters, limit=size, offset=(page - 1) * size, count=True)
    return {"items": rows, "page": page, "page_size": size, "total": total}


@router.post("/auth/login")
def login(body: Login, request: Request, response: Response, store=Depends(get_store)):
    response.headers["Cache-Control"] = "no-store"
    # Ba lớp chống brute-force (S-3): khóa tạm theo (IP, email) -> Turnstile
    # -> Supabase Auth. Kiểm tra khóa trước để không tiêu token captcha khi
    # đang bị khóa; chỉ đếm lần sai khi Supabase từ chối thông tin đăng nhập
    # (AUTH_FAILED), lỗi hạ tầng 503 không tính là sai mật khẩu.
    check_login_allowed(request, body.email)
    verify_turnstile(body.captcha_token, request)
    try:
        session = admin_session(store.auth("POST", "token", params={"grant_type": "password"},
                                           payload={"email": body.email,
                                                    "password": body.password}), store)
    except ApiError as exc:
        if exc.code == "AUTH_FAILED":
            record_login_failure(request, body.email)
        raise
    record_login_success(request, body.email)
    return session


@router.post("/auth/refresh")
def refresh(body: Refresh, response: Response, store=Depends(get_store)):
    response.headers["Cache-Control"] = "no-store"
    return admin_session(store.auth("POST", "token", params={"grant_type": "refresh_token"},
                                    payload={"refresh_token": body.refresh_token}), store)


@router.post("/auth/logout", status_code=204)
def logout(admin=Depends(require_admin), store=Depends(get_store)):
    store.auth("POST", "logout", token=admin.token, params={"scope": "local"})
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


@router.get("/me")
def me(admin=Depends(require_admin)):
    return {**admin.profile, "email": admin.email}


@router.get("/reports")
def reports(status: Literal["pending", "reviewed", "rejected"] | None = None,
            page: int = Query(1, ge=1, le=100000), page_size: int = Query(20, ge=1, le=100),
            admin=Depends(require_admin), store=Depends(get_store)):
    return page_result(store, REPORTS, page, page_size, {"status": "eq." + status} if status else None)


@router.get("/reports/{report_id}/images")
def report_images(report_id: UUID, response: Response, admin=Depends(require_admin),
                  store=Depends(get_store)):
    response.headers["Cache-Control"] = "no-store"
    rows, _ = store.rows(REPORTS, filters={"id": "eq." + str(report_id)},
                         select="image_paths", limit=1, order=None)
    if not rows:
        raise ApiError(404, "Report not found", "NOT_FOUND")
    return {"images": load_data_urls(store, rows[0].get("image_paths") or [])}


@router.patch("/reports/{report_id}")
def review_report(report_id: UUID, body: ReportReview, admin=Depends(require_admin), store=Depends(get_store)):
    return store.rpc("scamshield_review_report_datasets", {
        "p_report_id": str(report_id), "p_admin_id": admin.id,
        "p_decision": body.decision, "p_note": body.admin_note})


@router.get("/stats")
def stats(admin=Depends(require_admin), store=Depends(get_store)):
    return {**store.rpc("scamshield_admin_dataset_stats", {"p_admin_id": admin.id}),
            "dataset_management_enabled": True}
