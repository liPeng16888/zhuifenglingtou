from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker

from app.core.config import settings

connect_args = {}
if settings.database_url.startswith("sqlite"):
    connect_args = {"check_same_thread": False}

engine = create_engine(
    settings.database_url,
    connect_args=connect_args,
    pool_pre_ping=True,
    future=True,
)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine, future=True)
Base = declarative_base()


def ensure_schema_migrations():
    """轻量级向后兼容列迁移，确保已有 SQLite / PostgreSQL 库自动补齐新增字段."""
    insp = inspect(engine)
    table_names = set(insp.get_table_names())
    if "rebalance_rules" in table_names:
        existing = {c["name"] for c in insp.get_columns("rebalance_rules")}
        is_pg = settings.database_url.startswith("postgres")
        json_col_type = "JSON" if is_pg else "TEXT"
        additions = [
            ("threshold_min", "FLOAT"),
            ("threshold_max", "FLOAT"),
            ("price_unit", "VARCHAR(16)"),
            ("custom_note", "VARCHAR(255)"),
            ("target_asset_ids", json_col_type),
            ("target_group_ids", json_col_type),
        ]
        with engine.begin() as conn:
            for col_name, col_type in additions:
                if col_name not in existing:
                    conn.execute(text(f"ALTER TABLE rebalance_rules ADD COLUMN {col_name} {col_type}"))

    if "assets" in table_names:
        existing_asset_cols = {c["name"] for c in insp.get_columns("assets")}
        is_pg = settings.database_url.startswith("postgres")
        json_col_type = "JSON" if is_pg else "TEXT"
        asset_additions = [
            ("lock_purchase_fee", "BOOLEAN DEFAULT FALSE"),
            ("auto_dca_enabled", "BOOLEAN DEFAULT FALSE"),
            ("dca_day_of_week", "INTEGER"),
            ("dca_day_of_month", "INTEGER"),
            ("last_auto_dca_date", "DATE"),
            ("dca_schedules", json_col_type),
            ("dca_start_date", "DATE"),
            ("dca_initial_periods", "INTEGER DEFAULT 0"),
            ("dca_initial_invested", "FLOAT DEFAULT 0"),
            ("dca_strategy", "VARCHAR(24) DEFAULT 'normal'"),
            ("dca_stop_mode", "VARCHAR(20) DEFAULT 'none'"),
            ("dca_stop_value", "FLOAT"),
        ]
        with engine.begin() as conn:
            for col_name, col_type in asset_additions:
                if col_name not in existing_asset_cols:
                    conn.execute(text(f"ALTER TABLE assets ADD COLUMN {col_name} {col_type}"))

    if "transactions" in table_names:
        existing_tx_cols = {c["name"] for c in insp.get_columns("transactions")}
        tx_additions = [
            ("status", "VARCHAR(16) DEFAULT 'confirmed'"),
            ("confirm_nav_date", "DATE"),
        ]
        with engine.begin() as conn:
            for col_name, col_type in tx_additions:
                if col_name not in existing_tx_cols:
                    conn.execute(text(f"ALTER TABLE transactions ADD COLUMN {col_name} {col_type}"))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
