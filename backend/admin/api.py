"""Backend Admin contract. Client routes and public /stats are owned separately."""
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.admin.auth import admin_session, require_admin
from backend.shared.supabase_store import get_store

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


class Refresh(Input):
    refresh_token: str = Field(min_length=1, max_length=8192)


class ReportReview(Input):
    decision: Literal["blacklist", "whitelist", "reject"]
    admin_note: str = Field(default="", max_length=2000)


def page_result(store, table, page, size, filters=None):
    rows, total = store.rows(table, filters=filters, limit=size, offset=(page - 1) * size, count=True)
    return {"items": rows, "page": page, "page_size": size, "total": total}


@router.post("/auth/login")
def login(body: Login, response: Response, store=Depends(get_store)):
    response.headers["Cache-Control"] = "no-store"
    return admin_session(store.auth("POST", "token", params={"grant_type": "password"},
                                    payload={"email": body.email, "password": body.password}), store)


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


@router.patch("/reports/{report_id}")
def review_report(report_id: UUID, body: ReportReview, admin=Depends(require_admin), store=Depends(get_store)):
    return store.rpc("scamshield_review_report_datasets", {
        "p_report_id": str(report_id), "p_admin_id": admin.id,
        "p_decision": body.decision, "p_note": body.admin_note})


@router.get("/stats")
def stats(admin=Depends(require_admin), store=Depends(get_store)):
    return {**store.rpc("scamshield_admin_dataset_stats", {"p_admin_id": admin.id}),
            "dataset_management_enabled": True}
