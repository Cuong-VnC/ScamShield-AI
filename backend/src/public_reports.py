"""Anonymous report intake. All report listing/review stays Admin-only."""
from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.shared.supabase_store import get_store
from backend.shared.url_rules import canonical_url

router = APIRouter(tags=["Client reports"])


class ReportInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    url: str = Field(min_length=1, max_length=2048)
    reason: str = Field(min_length=5, max_length=2000)

    @field_validator("url")
    @classmethod
    def normalize(cls, value):
        return canonical_url(value)


@router.post("/api/reports", status_code=201)
def submit_report(body: ReportInput, response: Response, store=Depends(get_store)):
    response.headers["Cache-Control"] = "no-store"
    row = store.insert("scamshield_reports", {
        "user_id": None, "url": body.url, "reason": body.reason,
    })
    # Never expose review notes, identity or other reports in a public response.
    return {"id": row["id"], "status": row["status"], "created_at": row["created_at"]}
