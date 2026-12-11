"""Backend Admin contract. Client routes and public /stats are owned separately."""
import re
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from backend.admin.auth import admin_session, require_admin
from backend.src.api_protection import ApiError
from backend.shared.supabase_store import get_store
from backend.shared.dataset_urls import dataset_url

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


class RuleCreate(Input):
    url: str = Field(min_length=1, max_length=2048)
    verdict: Literal["blacklist", "whitelist"]

    @field_validator("url")
    @classmethod
    def normalize(cls, value):
        return dataset_url(value)


class RuleUpdate(Input):
    url: str | None = Field(default=None, min_length=1, max_length=2048)
    verdict: Literal["blacklist", "whitelist"] | None = None

    @field_validator("url")
    @classmethod
    def normalize(cls, value):
        return dataset_url(value) if value is not None else value

    @model_validator(mode="after")
    def not_empty(self):
        if not self.model_fields_set or any(getattr(self, key) is None for key in self.model_fields_set):
            raise ValueError("Provide at least one non-null rule field")
        return self


class ReportReview(Input):
    decision: Literal["blacklist", "whitelist", "reject"]
    admin_note: str = Field(default="", max_length=2000)


def dataset_entry_id(value):
    match = re.fullmatch(r"(blacklist|whitelist):(-?[0-9]{1,19})", value)
    if not match or not -(1 << 63) <= int(match[2]) < (1 << 63):
        raise ApiError(422, "Invalid dataset entry ID", "INVALID_REQUEST")
    return match[1], int(match[2])


def mutate_dataset(store, admin, action, entry_id=None, url=None, verdict=None):
    old_verdict, row_id = dataset_entry_id(entry_id) if entry_id is not None else (None, None)
    return store.rpc("scamshield_dataset_mutate", {
        "p_admin_id": admin.id, "p_action": action,
        "p_from_verdict": old_verdict, "p_row_id": row_id,
        "p_url": url, "p_verdict": verdict,
    })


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
def rules(verdict: Literal["blacklist", "whitelist"] | None = None,
          page: int = Query(1, ge=1, le=100000), page_size: int = Query(20, ge=1, le=100),
          admin=Depends(require_admin), store=Depends(get_store)):
    return store.rpc("scamshield_dataset_list", {
        "p_admin_id": admin.id, "p_verdict": verdict, "p_page": page, "p_size": page_size})


@router.post("/url-lists", status_code=201)
def create_rule(body: RuleCreate, admin=Depends(require_admin), store=Depends(get_store)):
    return mutate_dataset(store, admin, "upsert", url=body.url, verdict=body.verdict)


@router.patch("/url-lists/{rule_id}")
def edit_rule(rule_id: str, body: RuleUpdate, admin=Depends(require_admin), store=Depends(get_store)):
    return mutate_dataset(store, admin, "edit", entry_id=rule_id, url=body.url, verdict=body.verdict)


@router.delete("/url-lists/{rule_id}", status_code=204)
def deactivate_rule(rule_id: str, admin=Depends(require_admin), store=Depends(get_store)):
    mutate_dataset(store, admin, "delete", entry_id=rule_id)
    return Response(status_code=204)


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
