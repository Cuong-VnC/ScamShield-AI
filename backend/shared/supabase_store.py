"""Stateless Supabase HTTP access. Service credentials never leave the server."""
import os

import httpx

from backend.src import env_config  # noqa: F401
from backend.src.api_protection import ApiError, log_failure
from backend.src.env_config import get_supabase_config, supabase_key_kind


class SupabaseStore:
    def __init__(self):
        self.url, self.public_key = get_supabase_config()
        self.service_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()

    def _request(self, method, path, *, token=None, service=False, params=None,
                 payload=None, count=False, auth_error=False):
        key = self.service_key if service else self.public_key
        if not self.url or not key:
            raise ApiError(503, "Supabase configuration is incomplete", "STORAGE_NOT_READY")
        if service and supabase_key_kind(key) not in {"secret", "service_role"}:
            raise ApiError(503, "Server database key is not configured", "STORAGE_NOT_READY")
        headers = {"apikey": key, "Authorization": f"Bearer {token or key}"}
        if path.startswith("/rest/"):
            headers["Prefer"] = "return=representation" + (",count=exact" if count else "")
        try:
            with httpx.Client(timeout=10, follow_redirects=False) as client:
                response = client.request(method, self.url.rstrip("/") + path,
                                          headers=headers, params=params, json=payload)
        except httpx.RequestError as exc:
            log_failure("client_storage_unreachable", exc)
            raise ApiError(503, "Supabase is temporarily unavailable", "STORAGE_UNAVAILABLE") from None
        if response.status_code >= 400:
            if path in {"/rest/v1/rpc/scamshield_review_report", "/rest/v1/rpc/scamshield_review_report_datasets",
                        "/rest/v1/rpc/scamshield_admin_dataset_stats"}:
                try:
                    message = response.json().get("message", "")
                except (ValueError, AttributeError):
                    message = ""
                errors = {"REPORT_NOT_FOUND": (404, "NOT_FOUND"),
                          "REPORT_ALREADY_REVIEWED": (409, "REPORT_ALREADY_REVIEWED"),
                          "ADMIN_REQUIRED": (403, "ADMIN_REQUIRED"),
                          "INVALID_REVIEW": (422, "INVALID_REQUEST"),
                          "DATASET_ENTRY_NOT_FOUND": (404, "NOT_FOUND"),
                          "INVALID_DATASET_INPUT": (422, "INVALID_REQUEST")}
                if message in errors:
                    status, code = errors[message]
                    raise ApiError(status, code.replace("_", " ").capitalize(), code)
            # Classify only known Auth codes; never relay upstream bodies or credentials.
            upstream_code = None
            if path.startswith("/auth/v1/"):
                try:
                    body = response.json()
                    if isinstance(body, dict):
                        upstream_code = body.get("error_code") or body.get("code")
                except ValueError:
                    pass
            if response.status_code == 429 and upstream_code == "over_email_send_rate_limit":
                raise ApiError(429, "Confirmation email sending limit reached; configure custom SMTP",
                               "EMAIL_SEND_RATE_LIMITED")
            if response.status_code in {400, 403, 422} and upstream_code == "email_address_not_authorized":
                raise ApiError(503, "Email delivery requires custom SMTP", "EMAIL_DELIVERY_NOT_CONFIGURED")
            if response.status_code == 429:
                raise ApiError(429, "Too many requests", "RATE_LIMITED", {"Retry-After": "60"})
            if auth_error and response.status_code in {400, 401, 403, 422}:
                raise ApiError(401, "Authentication failed or email needs confirmation", "AUTH_FAILED")
            if response.status_code == 409:
                raise ApiError(409, "A record with this value already exists", "CONFLICT")
            raise ApiError(503, "Database request failed; check migrations and configuration",
                           "STORAGE_UNAVAILABLE")
        try:
            data = response.json() if response.content else None
        except ValueError:
            raise ApiError(503, "Invalid response from Supabase", "STORAGE_UNAVAILABLE") from None
        total = None
        if count:
            last = response.headers.get("content-range", "").rsplit("/", 1)[-1]
            total = int(last) if last.isdigit() else None
        return data, total

    def auth(self, method, path, *, payload=None, token=None, params=None):
        return self._request(method, "/auth/v1/" + path, payload=payload,
                             token=token, params=params, auth_error=True)[0]

    def rows(self, table, *, filters=None, select="*", limit=None, offset=None,
             order="created_at.desc,id.desc", count=False):
        params = {"select": select, **(filters or {})}
        if order:
            params["order"] = order
        if limit is not None:
            params["limit"] = str(limit)
        if offset is not None:
            params["offset"] = str(offset)
        return self._request("GET", "/rest/v1/" + table, service=True,
                             params=params, count=count)

    def insert(self, table, payload):
        data, _ = self._request("POST", "/rest/v1/" + table, service=True, payload=payload)
        if not data:
            raise ApiError(503, "Record could not be saved", "STORAGE_UNAVAILABLE")
        return data[0]

    def update(self, table, filters, payload):
        data, _ = self._request("PATCH", "/rest/v1/" + table, service=True,
                                params=filters, payload=payload)
        if not data:
            raise ApiError(404, "Record not found", "NOT_FOUND")
        return data[0]

    def rpc(self, name, payload=None):
        return self._request("POST", "/rest/v1/rpc/" + name, service=True,
                             payload=payload or {})[0]

    # ---------- Storage (bucket riêng tư, chỉ dùng service key) ----------
    def _storage(self, method, path, *, content=None, content_type=None, payload=None):
        key = self.service_key
        if not self.url or not key or supabase_key_kind(key) not in {"secret", "service_role"}:
            raise ApiError(503, "Server storage key is not configured", "STORAGE_NOT_READY")
        headers = {"apikey": key, "Authorization": f"Bearer {key}"}
        if content_type:
            headers["Content-Type"] = content_type
            headers["x-upsert"] = "false"
        try:
            with httpx.Client(timeout=20, follow_redirects=False) as client:
                response = client.request(method, self.url.rstrip("/") + "/storage/v1/" + path,
                                          headers=headers, content=content, json=payload)
        except httpx.RequestError as exc:
            log_failure("client_storage_unreachable", exc)
            raise ApiError(503, "Supabase is temporarily unavailable", "STORAGE_UNAVAILABLE") from None
        if response.status_code >= 400:
            raise ApiError(503, "File storage request failed; check bucket migration",
                           "STORAGE_UNAVAILABLE")
        return response

    def upload_object(self, bucket, path, data, content_type):
        self._storage("POST", f"object/{bucket}/{path}", content=data, content_type=content_type)

    def download_object(self, bucket, path):
        response = self._storage("GET", f"object/authenticated/{bucket}/{path}")
        return response.content, response.headers.get("content-type", "")

    def remove_objects(self, bucket, paths):
        if paths:
            self._storage("DELETE", f"object/{bucket}", payload={"prefixes": list(paths)})


def get_store():
    return SupabaseStore()
