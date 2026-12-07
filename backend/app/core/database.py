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
            ("include_drip_budget", "BOOLEAN DEFAULT TRUE"),
        ]
        with engine.begin() as conn:
            for col_name, col_type in additions:
                if col_name not in existing:
                    conn.execute(text(f"ALTER TABLE rebalance_rules ADD COLUMN {col_name} {col_type}"))
            conn.execute(text("UPDATE rebalance_rules SET include_drip_budget = TRUE WHERE include_drip_budget IS NULL"))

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
            ("reserved_budget", "FLOAT DEFAULT 0"),
            ("funding_asset_id", "INTEGER"),
        ]
        with engine.begin() as conn:
            for col_name, col_type in asset_additions:
                if col_name not in existing_asset_cols:
                    conn.execute(text(f"ALTER TABLE assets ADD COLUMN {col_name} {col_type}"))
            conn.execute(text("UPDATE assets SET reserved_budget = 0 WHERE reserved_budget IS NULL"))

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

    # 多投资账户隔离迁移（确保默认主账户 id=1 存在，且各业务表补齐 account_id + 解除旧全局唯一 code 索引）
    is_pg = settings.database_url.startswith("postgres")
    if "accounts" in table_names:
        with engine.begin() as conn:
            cnt = conn.execute(text("SELECT COUNT(*) FROM accounts")).scalar() or 0
            if cnt == 0:
                conn.execute(
                    text(
                        "INSERT INTO accounts (id, name, description, color, is_default, created_at) "
                        "VALUES (1, '默认主账户', '默认投资账户', '#4F46E5', TRUE, CURRENT_TIMESTAMP)"
                    )
                )
                if is_pg:
                    conn.execute(
                        text("SELECT setval(pg_get_serial_sequence('accounts', 'id'), (SELECT COALESCE(MAX(id), 1) FROM accounts))")
                    )

    for tbl in ("assets", "asset_groups", "allocation_items", "rebalance_rules", "alert_logs"):
        if tbl in table_names:
            cols = {c["name"] for c in insp.get_columns(tbl)}
            with engine.begin() as conn:
                if "account_id" not in cols:
                    conn.execute(text(f"ALTER TABLE {tbl} ADD COLUMN account_id INTEGER DEFAULT 1"))
                conn.execute(text(f"UPDATE {tbl} SET account_id = 1 WHERE account_id IS NULL"))

    if "assets" in table_names:
        # 将旧的全局唯一索引 (code) 升级为按账户复合唯一索引 (account_id, code)，允许不同账户持有同一只产品
        indexes = insp.get_indexes("assets")
        has_old_unique_code = any(
            idx.get("unique") and idx.get("column_names") == ["code"] for idx in indexes
        )
        with engine.begin() as conn:
            if has_old_unique_code:
                for idx in indexes:
                    if idx.get("unique") and idx.get("column_names") == ["code"] and idx.get("name"):
                        conn.execute(text(f'DROP INDEX IF EXISTS "{idx["name"]}"'))
            if is_pg:
                conn.execute(text("ALTER TABLE assets DROP CONSTRAINT IF EXISTS assets_code_key"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_assets_code ON assets (code)"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_assets_account_id ON assets (account_id)"))
            conn.execute(
                text("CREATE UNIQUE INDEX IF NOT EXISTS uq_asset_account_code ON assets (account_id, code)")
            )


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
