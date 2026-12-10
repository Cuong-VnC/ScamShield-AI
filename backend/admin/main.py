"""Admin service and public report intake; install_admin mounts them in the Client app."""
from pathlib import Path
import os

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from backend.admin.api import router
from backend.src.public_reports import router as reports_router
from backend.src.api_protection import ApiError, RequestProtection, error_response


def install_admin(app, *, protect_requests=True):
    app.include_router(router)
    app.include_router(reports_router)
    if protect_requests:
        app.add_middleware(RequestProtection, protected_prefixes=("/api/",))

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
    app = FastAPI(title="ScamShield Admin API", version="1.0.0")
    install_admin(app)
    origins = [origin.strip() for origin in os.getenv("SCAMSHIELD_CORS_ORIGINS", "").split(",") if origin.strip()]
    if origins:
        app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
                           allow_headers=["Authorization", "Content-Type", "Accept"])

    @app.get("/health", tags=["System"])
    def health():
        return {"status": "ok", "component": "admin"}

    demo = Path(__file__).resolve().parents[2] / "demo-admin"
    if demo.is_dir():
        app.mount("/demo", StaticFiles(directory=demo, html=True), name="admin-demo")

    return app


app = create_app()
