from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import public_router, router
from app.core.config import settings
from app.core.database import Base, SessionLocal, engine, ensure_schema_migrations
from app.core.scheduler import start_scheduler, stop_scheduler
from app.services.portfolio import bootstrap_default_allocations
from app.services.seed import seed_demo_data

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(bind=engine)
    ensure_schema_migrations()
    db = SessionLocal()
    try:
        if settings.auto_seed_demo:
            seed_demo_data(db, fetch_live=True)
        bootstrap_default_allocations(db)
    finally:
        db.close()
    start_scheduler()
    yield
    stop_scheduler()


show_docs = (not settings.auth_enabled) or settings.enable_api_docs

app = FastAPI(
    title="追风灵投 API",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/docs" if show_docs else None,
    redoc_url="/redoc" if show_docs else None,
    openapi_url="/openapi.json" if show_docs else None,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(public_router)
app.include_router(router)
