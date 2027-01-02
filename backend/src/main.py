"""Public FastAPI application."""

import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from starlette.concurrency import run_in_threadpool

from backend.src.api_protection import (
    ApiError, RequestProtection, SecurityHeadersMiddleware, docs_enabled,
    error_response, log_failure, logger,
)
from backend.src.inference import load_pipeline
from backend.src.extension_access import EXTENSION_PATH, ExtensionCORSMiddleware
from backend.src.prediction import router as prediction_router
from backend.src.public_reports import router as reports_router
from backend.src.public_stats import StatsCache, router as stats_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.pipeline = None
    try:
        pipeline = await run_in_threadpool(load_pipeline)
    except Exception as exc:
        log_failure("model_load_failed", exc, level=logging.ERROR)
    else:
        app.state.pipeline = pipeline
        if pipeline is not None:
            logger.info("model_loaded model_version=%s threshold=%s", pipeline.version, pipeline.threshold)
    try:
        yield
    finally:
        app.state.pipeline = None


def create_app() -> FastAPI:
    # S-7: đóng tài liệu API ở production; chỉ mở khi SCAMSHIELD_ENABLE_DOCS=true.
    docs = docs_enabled()
    app = FastAPI(
        title="ScamShield Public API", lifespan=lifespan,
        docs_url="/docs" if docs else None,
        redoc_url="/redoc" if docs else None,
        openapi_url="/openapi.json" if docs else None,
    )
    app.state.pipeline = None
    app.state.stats_cache = StatsCache()
    app.include_router(stats_router)
    app.include_router(reports_router)
    app.include_router(prediction_router)
    app.add_middleware(RequestProtection, protected_prefixes=("/stats", "/api/reports"))

    @app.exception_handler(ApiError)
    async def handle_error(_, exc):
        return error_response(exc.status_code, exc.detail, exc.code, exc.headers)

    @app.exception_handler(RequestValidationError)
    async def handle_validation(_, exc):
        errors = [{"loc": item["loc"], "type": item["type"], "msg": "Invalid value"} for item in exc.errors()]
        return error_response(422, errors, "INVALID_REQUEST")

    @app.middleware("http")
    async def no_cache(request, call_next):
        response = await call_next(request)
        if request.url.path in {"/stats", "/api/reports", "/predict", EXTENSION_PATH, "/domain-info", "/health"}:
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/health", tags=["System"])
    def health():
        pipeline = app.state.pipeline
        return {
            "status": "ok" if pipeline is not None else "degraded",
            "models_loaded": pipeline is not None,
            "threshold": pipeline.threshold if pipeline is not None else None,
            "model_version": pipeline.version if pipeline is not None else None,
        }

    origins = [origin.strip() for origin in os.getenv("SCAMSHIELD_CORS_ORIGINS", "").split(",") if origin.strip()]
    app.add_middleware(
        CORSMiddleware, allow_origins=origins, allow_methods=["GET", "POST"],
        allow_headers=["Content-Type", "Accept"], expose_headers=["X-Request-ID", "Retry-After"],
    )
    app.add_middleware(ExtensionCORSMiddleware)
    # Thêm sau cùng = lớp ngoài cùng: header bảo mật có mặt cả trên response
    # lỗi/preflight của các middleware bên trong (S-8).
    app.add_middleware(SecurityHeadersMiddleware)
    return app


logging.getLogger("uvicorn.access").disabled = True
logging.getLogger("httpx").setLevel(logging.WARNING)
app = create_app()
