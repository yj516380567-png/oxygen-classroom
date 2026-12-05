from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import settings
from .db import SessionLocal, init_database
from .routes import router
from .daily_routes import router as daily_router
from .batches import router as batch_router
from .overview import router as overview_router
from .office import router as office_router
from .office_studio import router as studio_router
from .office_discussions import router as discussion_router
from .record_management import router as management_router
from .identity import router as identity_router
from .child_album import router as child_album_router
from .table_sync import router as sync_router
from .care import router as care_router
from .care_agent import router as care_agent_router
from .care_media import router as care_media_router
from .growth import router as growth_router
from .growth_books import router as growth_books_router
from .family_books import router as family_books_router
from .skills_center import router as skills_router
from .skill_evolution import router as evolution_router
from .parent_tour import router as parent_tour_router
from .tour_conversation import router as tour_conversation_router
from . import parent_tour_voice


@asynccontextmanager
async def lifespan(app):
    settings().validate_production()
    init_database()
    from .research import ensure_knowledge
    with SessionLocal() as db:
        ensure_knowledge(db)
    if settings().app_mode == "demo":
        if settings().office_sample:
            from .office_seed import seed
        else:
            from .seed import seed

        with SessionLocal() as db:
            seed(db)
        if settings().demo_sync_rehearsal:
            from .demo_sync_rehearsal import ensure_seeded

            with SessionLocal() as db:
                ensure_seeded(db)
    try:
        yield
    finally:
        parent_tour_voice.close()


app = FastAPI(
    title="氧气教室",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/api/docs" if settings().app_mode == "demo" else None,
    redoc_url=None,
    openapi_url="/api/openapi.json" if settings().app_mode == "demo" else None,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[value.strip() for value in settings().allowed_origins.split(",")],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "X-CSRF-Token"],
)


@app.exception_handler(RequestValidationError)
async def sanitized_validation_handler(_request: Request, exc: RequestValidationError):
    # Strip raw `input` values so secrets (such as API keys) are never reflected in 422 responses.
    safe_errors = [
        {k: v for k, v in err.items() if k != "input"}
        for err in exc.errors()
    ]
    return JSONResponse(status_code=422, content={"detail": safe_errors})


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "same-origin"
    response.headers["Permissions-Policy"] = (
        "camera=(self), microphone=(self), geolocation=()"
    )
    if request.url.path.startswith("/api"):
        response.headers["Cache-Control"] = "no-store"
    if settings().app_mode == "production":
        socket_origin = settings().public_base_url.rstrip("/").replace("https://", "wss://", 1)
        response.headers["Strict-Transport-Security"] = "max-age=31536000"
        response.headers["Content-Security-Policy"] = (
            f"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'self' blob:; connect-src 'self' {socket_origin} https://*.dingtalk.com; frame-ancestors 'self' https://*.dingtalk.com"
        )
    return response


app.include_router(router)
app.include_router(daily_router)
app.include_router(batch_router)
app.include_router(overview_router)
app.include_router(office_router)
app.include_router(studio_router)
app.include_router(discussion_router)
app.include_router(management_router)
app.include_router(identity_router)
app.include_router(child_album_router)
app.include_router(sync_router)
app.include_router(care_router)
app.include_router(care_agent_router)
app.include_router(care_media_router)
app.include_router(growth_router)
app.include_router(growth_books_router)
app.include_router(family_books_router)
app.include_router(skills_router)
app.include_router(evolution_router)
app.include_router(parent_tour_router)
app.include_router(tour_conversation_router)

frontend = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if frontend.exists():
    if (frontend / 'office').exists():
        app.mount('/office', StaticFiles(directory=frontend / 'office'), name='office-assets')
    if (frontend / 'models').exists():
        app.mount('/models', StaticFiles(directory=frontend / 'models'), name='classroom-models')
    app.mount(
        "/assets", StaticFiles(directory=frontend / "assets"), name="frontend-assets"
    )

    @app.get("/{path:path}")
    def frontend_page(path: str):
        if path.startswith("api/"):
            raise HTTPException(404)
        if path == "oxygen-logo.svg" and (frontend / "oxygen-logo.svg").is_file():
            return FileResponse(frontend / "oxygen-logo.svg", media_type="image/svg+xml")
        return FileResponse(
            frontend / "index.html",
            headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
        )
