"""Backend Admin contract. Client routes and public /stats are owned separately."""
from datetime import date, timedelta
import os
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from backend.admin.auth import admin_session, require_admin
from backend.src.api_protection import ApiError
from backend.shared.supabase_store import get_store
from backend.shared.url_rules import canonical_url

router = APIRouter(prefix="/api/admin", tags=["Admin"])
SCANS = "scamshield_scans"
REPORTS = "scamshield_reports"
RULES = "scamshield_url_rules"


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


class RuleCreate(Input):
    url: str = Field(min_length=1, max_length=2048)
    verdict: Literal["blacklist", "whitelist"]
    reason: str = Field(min_length=3, max_length=1000)

    @field_validator("url")
    @classmethod
    def normalize(cls, value):
        return canonical_url(value)


class RuleUpdate(Input):
    url: str | None = Field(default=None, min_length=1, max_length=2048)
    verdict: Literal["blacklist", "whitelist"] | None = None
    reason: str | None = Field(default=None, min_length=3, max_length=1000)
    is_active: bool | None = Field(default=None, strict=True)

    @field_validator("url")
    @classmethod
    def normalize(cls, value):
        return canonical_url(value) if value is not None else value

    @model_validator(mode="after")
    def not_empty(self):
        if not self.model_fields_set or any(getattr(self, key) is None for key in self.model_fields_set):
            raise ValueError("Provide at least one non-null rule field")
        return self


class ReportReview(Input):
    decision: Literal["blacklist", "reject"]
    admin_note: str = Field(default="", max_length=2000)


def rules_enabled():
    if os.getenv("SCAMSHIELD_ADMIN_RULES_ENABLED", "false").lower() != "true":
        raise ApiError(503, "Apply migration and enable SCAMSHIELD_ADMIN_RULES_ENABLED", "RULES_NOT_ENABLED")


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


@router.get("/url-lists")
def rules(verdict: Literal["blacklist", "whitelist"] | None = None, is_active: bool | None = True,
          page: int = Query(1, ge=1, le=100000), page_size: int = Query(20, ge=1, le=100),
          admin=Depends(require_admin), store=Depends(get_store)):
    filters = {}
    if verdict:
        filters["verdict"] = "eq." + verdict
    if is_active is not None:
        filters["is_active"] = "eq." + str(is_active).lower()
    return page_result(store, RULES, page, page_size, filters)


@router.post("/url-lists", status_code=201)
def create_rule(body: RuleCreate, admin=Depends(require_admin), store=Depends(get_store)):
    rules_enabled()
    return store.insert(RULES, {**body.model_dump(), "created_by": admin.id, "updated_by": admin.id})


@router.patch("/url-lists/{rule_id}")
def edit_rule(rule_id: UUID, body: RuleUpdate, admin=Depends(require_admin), store=Depends(get_store)):
    rules_enabled()
    return store.update(RULES, {"id": "eq." + str(rule_id)},
                        {**body.model_dump(exclude_unset=True), "updated_by": admin.id})


@router.delete("/url-lists/{rule_id}", status_code=204)
def deactivate_rule(rule_id: UUID, admin=Depends(require_admin), store=Depends(get_store)):
    rules_enabled()
    store.update(RULES, {"id": "eq." + str(rule_id)}, {"is_active": False, "updated_by": admin.id})
    return Response(status_code=204)


@router.get("/reports")
def reports(status: Literal["pending", "reviewed", "rejected"] | None = None,
            page: int = Query(1, ge=1, le=100000), page_size: int = Query(20, ge=1, le=100),
            admin=Depends(require_admin), store=Depends(get_store)):
    return page_result(store, REPORTS, page, page_size, {"status": "eq." + status} if status else None)


@router.patch("/reports/{report_id}")
def review_report(report_id: UUID, body: ReportReview, admin=Depends(require_admin), store=Depends(get_store)):
    if body.decision == "blacklist":
        rules_enabled()
    return store.rpc("scamshield_review_report", {
        "p_report_id": str(report_id), "p_admin_id": admin.id,
        "p_decision": body.decision, "p_note": body.admin_note})


@router.get("/scans")
def scans(status: str | None = Query(None, max_length=40), user_id: UUID | None = None,
          since: date | None = None, until: date | None = None,
          page: int = Query(1, ge=1, le=100000), page_size: int = Query(20, ge=1, le=100),
          admin=Depends(require_admin), store=Depends(get_store)):
    if (since and until and since > until) or until == date.max:
        raise ApiError(422, "Invalid date range", "INVALID_REQUEST")
    filters = {}
    if status:
        filters["result->>status"] = "eq." + status
    if user_id:
        filters["user_id"] = "eq." + str(user_id)
    dates = []
    if since:
        dates.append("created_at.gte." + since.isoformat() + "T00:00:00Z")
    if until:
        dates.append("created_at.lt." + (until + timedelta(days=1)).isoformat() + "T00:00:00Z")
    if dates:
        filters["and"] = "(" + ",".join(dates) + ")"
    return page_result(store, SCANS, page, page_size, filters)


@router.get("/scans/{scan_id}")
def scan(scan_id: UUID, admin=Depends(require_admin), store=Depends(get_store)):
    rows, _ = store.rows(SCANS, filters={"id": "eq." + str(scan_id)}, limit=1)
    if not rows:
        raise ApiError(404, "Scan not found", "NOT_FOUND")
    return rows[0]


@router.get("/stats")
def stats(admin=Depends(require_admin), store=Depends(get_store)):
    return {**store.rpc("scamshield_admin_stats"),
            "prediction_rules_enabled": os.getenv("SCAMSHIELD_ADMIN_RULES_ENABLED", "false").lower() == "true"}
