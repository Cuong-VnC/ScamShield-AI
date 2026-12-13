"""Admin service and public report intake; install_admin mounts them in the Client app."""
from pathlib import Path
import os

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from backend.admin.api import router
from backend.src.public_reports import router as reports_router
from backend.src.api_protection import (
    ApiError, RequestProtection, SecurityHeadersMiddleware, docs_enabled,
    error_response,
)


def install_admin(app, *, protect_requests=True):
    app.include_router(router)
    app.include_router(reports_router)
    if protect_requests:
        # Rate limit riêng chặt cho POST /api/admin/auth/login nằm trong
        # DEFAULT_ROUTE_LIMITS của RequestProtection (S-2/S-3).
        app.add_middleware(RequestProtection, protected_prefixes=("/api/",))
    app.add_middleware(SecurityHeadersMiddleware)

    @app.exception_handler(ApiError)
    async def handle_error(_, exc):
        return error_response(exc.status_code, exc.detail, exc.code, exc.headers)

    @app.exception_handler(RequestValidationError)
    async def handle_validation(_, exc):
        errors = [{"loc": e["loc"], "type": e["type"], "msg": "Invalid value"} for e in exc.errors()]
        return error_response(422, errors, "INVALID_REQUEST")

    @app.middleware("http")
    async def no_cache(request, call_next):
        response = await call_next(request)
        if request.url.path.startswith("/api/admin/") or request.url.path == "/api/reports":
            response.headers["Cache-Control"] = "no-store"
        return response


def create_app():
    # S-7: đóng tài liệu API ở production; chỉ mở khi SCAMSHIELD_ENABLE_DOCS=true.
    docs = docs_enabled()
    app = FastAPI(
        title="ScamShield Admin API", version="1.0.0",
        docs_url="/docs" if docs else None,
        redoc_url="/redoc" if docs else None,
        openapi_url="/openapi.json" if docs else None,
    )
    install_admin(app)
    origins = [origin.strip() for origin in os.getenv("SCAMSHIELD_CORS_ORIGINS", "").split(",") if origin.strip()]
    if origins:
        app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
                           allow_headers=["Authorization", "Content-Type", "Accept"],
                           expose_headers=["X-Request-ID", "Retry-After"])
    # Lớp ngoài cùng để header bảo mật có mặt cả trên response CORS preflight;
    # middleware tự bỏ qua header đã có nên không trùng với lớp trong install_admin.
    app.add_middleware(SecurityHeadersMiddleware)

    @app.get("/health", tags=["System"])
    def health():
        return {"status": "ok", "component": "admin"}

    demo = Path(__file__).resolve().parents[2] / "demo-admin"
    if demo.is_dir():
        app.mount("/demo", StaticFiles(directory=demo, html=True), name="admin-demo")

    return app


app = create_app()
