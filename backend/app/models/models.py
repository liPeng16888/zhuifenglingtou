from datetime import datetime, date
from typing import Any

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class Account(Base):
    """投资账户（同一登录账号下可创建多个彼此完全隔离的投资账户，如实盘主账户、养老定投、模拟盘等）."""
    __tablename__ = "accounts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    description: Mapped[str | None] = mapped_column(String(255), nullable=True)
    color: Mapped[str] = mapped_column(String(24), default="#4F46E5")
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)


class Asset(Base):
    __tablename__ = "assets"
    __table_args__ = (UniqueConstraint("account_id", "code", name="uq_asset_account_code"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    account_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("accounts.id", ondelete="CASCADE"), default=1, index=True, nullable=False
    )
    code: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    # otc_fund | etf | gold | crypto | stock
    asset_type: Mapped[str] = mapped_column(String(24), index=True, nullable=False)
    # CN_FUND | SH | SZ | SGE | CRYPTO
    market: Mapped[str] = mapped_column(String(24), default="CN_FUND")
    currency: Mapped[str] = mapped_column(String(12), default="CNY")

    is_holding: Mapped[bool] = mapped_column(Boolean, default=True)
    is_watchlist: Mapped[bool] = mapped_column(Boolean, default=True)

    # 投资规划字段
    target_weight: Mapped[float] = mapped_column(Float, default=0.0)  # 0 ~ 100 (%)
    dca_amount: Mapped[float] = mapped_column(Float, default=0.0)     # 每期定投金额 (CNY)
    dca_frequency: Mapped[str] = mapped_column(String(20), default="monthly")  # daily|weekly|biweekly|monthly|custom|none
    auto_dca_enabled: Mapped[bool] = mapped_column(Boolean, default=False)     # 是否开启到期自动记账
    dca_day_of_week: Mapped[int | None] = mapped_column(Integer, nullable=True)  # 0=周一 .. 6=周日
    dca_day_of_month: Mapped[int | None] = mapped_column(Integer, nullable=True) # 1..28
    last_auto_dca_date: Mapped[date | None] = mapped_column(Date, nullable=True) # 上次自动记账日期(幂等防重)
    # 天天基金风格定投计划扩展：金额+日期多条组合、已有期数/已投金额、策略与满额/满期暂停
    dca_schedules: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON, nullable=True)
    dca_start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    dca_initial_periods: Mapped[int] = mapped_column(Integer, default=0)
    dca_initial_invested: Mapped[float] = mapped_column(Float, default=0.0)
    dca_strategy: Mapped[str] = mapped_column(String(24), default="normal")    # normal|smart_ma|target_profit
    dca_stop_mode: Mapped[str] = mapped_column(String(20), default="none")     # none|amount|periods
    dca_stop_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    # 手动预留的待执行加仓预算 (CNY)，用于未设满额暂停但已划拨资金慢慢加仓的场景，每次买入自动扣减
    reserved_budget: Mapped[float] = mapped_column(Float, default=0.0)
    # 关联扣款/回款资金源（如天天基金活期宝 CASH_HQB），定投/买入时自动从该现金仓扣款，并在有效仓位视角冻结已占用待滴灌资金
    funding_asset_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("assets.id", ondelete="SET NULL"), nullable=True
    )

    # 实时行情字段
    current_price: Mapped[float] = mapped_column(Float, default=0.0)  # 原币种现价/最新净值
    price_cny: Mapped[float] = mapped_column(Float, default=0.0)      # 折算人民币价格
    prev_close: Mapped[float] = mapped_column(Float, default=0.0)
    change_pct: Mapped[float] = mapped_column(Float, default=0.0)     # 日涨跌幅 (%)
    estimated_nav: Mapped[float | None] = mapped_column(Float, nullable=True)         # 场外盘中估值
    estimated_change_pct: Mapped[float | None] = mapped_column(Float, nullable=True)  # 场外盘中估算涨跌幅(%)
    nav_date: Mapped[str | None] = mapped_column(String(32), nullable=True)
    fx_rate_cny: Mapped[float] = mapped_column(Float, default=1.0)
    volume: Mapped[float | None] = mapped_column(Float, nullable=True)
    amount: Mapped[float | None] = mapped_column(Float, nullable=True)
    turnover_rate: Mapped[float | None] = mapped_column(Float, nullable=True)

    # 场外基金专属信息
    purchase_status: Mapped[str | None] = mapped_column(String(64), nullable=True)    # 开放申购/限大额/暂停申购
    redeem_status: Mapped[str | None] = mapped_column(String(64), nullable=True)      # 开放赎回/暂停赎回
    daily_limit_amount: Mapped[float | None] = mapped_column(Float, nullable=True)    # 单日限购额度(元), None=不限购
    daily_limit_note: Mapped[str | None] = mapped_column(String(255), nullable=True)  # 限购详情说明
    min_purchase_amount: Mapped[float | None] = mapped_column(Float, nullable=True)
    min_dca_amount: Mapped[float | None] = mapped_column(Float, nullable=True)
    purchase_fee_origin: Mapped[float | None] = mapped_column(Float, nullable=True)   # 原申购费率 (%)
    purchase_fee_discount: Mapped[float | None] = mapped_column(Float, nullable=True) # 折后申购费率 (%)
    lock_purchase_fee: Mapped[bool] = mapped_column(Boolean, default=False)           # 锁定自定义申购费，不被每日同步覆盖
    redeem_fee_schedule: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON, nullable=True)

    # 共同持仓费率（场外 & 场内基金）
    management_fee: Mapped[float | None] = mapped_column(Float, nullable=True)        # 管理费率 (%/年)
    custodian_fee: Mapped[float | None] = mapped_column(Float, nullable=True)         # 托管费率 (%/年)
    service_fee: Mapped[float | None] = mapped_column(Float, nullable=True)           # 销售服务费率 (%/年)
    holding_fee_total: Mapped[float | None] = mapped_column(Float, nullable=True)     # 年化综合持仓费率 (%)

    # 基金档案信息
    fund_company: Mapped[str | None] = mapped_column(String(128), nullable=True)
    fund_manager: Mapped[str | None] = mapped_column(String(128), nullable=True)
    fund_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    fund_scale_yi: Mapped[float | None] = mapped_column(Float, nullable=True)         # 规模(亿元)
    risk_level: Mapped[str | None] = mapped_column(String(32), nullable=True)

    # 场内基金专属信息（ETF/LOF）
    iopv: Mapped[float | None] = mapped_column(Float, nullable=True)                  # 盘中参考净值
    premium_rate: Mapped[float | None] = mapped_column(Float, nullable=True)          # 实时溢价率 (%)
    trade_commission_rate: Mapped[float | None] = mapped_column(Float, nullable=True) # 交易佣金率 (%)

    # A股 / 黄金 / 加密货币专属扩展
    pe_ttm: Mapped[float | None] = mapped_column(Float, nullable=True)
    pb: Mapped[float | None] = mapped_column(Float, nullable=True)
    stamp_duty_rate: Mapped[float | None] = mapped_column(Float, nullable=True)       # 印花税率 (%)
    spread_rate: Mapped[float | None] = mapped_column(Float, nullable=True)           # 点差/交易费率 (%)

    extra_meta: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)

    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    detail_synced_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, onupdate=datetime.now)

    transactions: Mapped[list["Transaction"]] = relationship(
        "Transaction", back_populates="asset", cascade="all, delete-orphan"
    )
    price_history: Mapped[list["PriceHistory"]] = relationship(
        "PriceHistory", back_populates="asset", cascade="all, delete-orphan"
    )


class Transaction(Base):
    __tablename__ = "transactions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    asset_id: Mapped[int] = mapped_column(Integer, ForeignKey("assets.id", ondelete="CASCADE"), index=True)
    # dca | buy | sell | rebalance_buy | rebalance_sell | dividend
    tx_type: Mapped[str] = mapped_column(String(24), nullable=False)
    tx_date: Mapped[datetime] = mapped_column(DateTime, nullable=False, index=True)
    shares: Mapped[float] = mapped_column(Float, nullable=False)
    price: Mapped[float] = mapped_column(Float, nullable=False)   # CNY 单价
    amount: Mapped[float] = mapped_column(Float, nullable=False)  # CNY 成交金额
    fee: Mapped[float] = mapped_column(Float, default=0.0)        # CNY 手续费
    # confirmed | pending（在途/待确认份额，典型如 QDII T+2 净值滞后）
    status: Mapped[str] = mapped_column(String(16), default="confirmed")
    confirm_nav_date: Mapped[date | None] = mapped_column(Date, nullable=True)  # 应按哪天正式净值确认份额
    note: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)

    asset: Mapped["Asset"] = relationship("Asset", back_populates="transactions")


class PriceHistory(Base):
    __tablename__ = "price_history"
    __table_args__ = (UniqueConstraint("asset_id", "trade_date", name="uq_asset_trade_date"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    asset_id: Mapped[int] = mapped_column(Integer, ForeignKey("assets.id", ondelete="CASCADE"), index=True)
    trade_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    close_price: Mapped[float] = mapped_column(Float, nullable=False)  # CNY
    raw_price: Mapped[float | None] = mapped_column(Float, nullable=True)
    iopv: Mapped[float | None] = mapped_column(Float, nullable=True)
    premium_rate: Mapped[float | None] = mapped_column(Float, nullable=True)
    change_pct: Mapped[float | None] = mapped_column(Float, nullable=True)

    asset: Mapped["Asset"] = relationship("Asset", back_populates="price_history")


class RebalanceRule(Base):
    __tablename__ = "rebalance_rules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    account_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("accounts.id", ondelete="CASCADE"), default=1, index=True, nullable=False
    )
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    # price_target | etf_premium | daily_change | price_drop | pnl_pct | weight_deviation | fund_limit | valuation_pe | periodic
    rule_type: Mapped[str] = mapped_column(String(32), nullable=False)
    asset_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("assets.id", ondelete="SET NULL"), nullable=True
    )
    # 支持多产品与合并品种(投资组合)精准绑定（均为空且 asset_id 为空时代表全局监控）
    target_asset_ids: Mapped[list | None] = mapped_column(JSON, nullable=True)
    target_group_ids: Mapped[list | None] = mapped_column(JSON, nullable=True)
    threshold_value: Mapped[float] = mapped_column(Float, default=5.0)
    threshold_min: Mapped[float | None] = mapped_column(Float, nullable=True)  # 区间下限
    threshold_max: Mapped[float | None] = mapped_column(Float, nullable=True)  # 区间上限
    # abs_deviation | rel_deviation | gt | gte | lt | lte | abs_gt | outside | changed
    compare_mode: Mapped[str] = mapped_column(String(24), default="abs_deviation")
    # 仓位偏离规则是否计入待滴灌预算（有效仓位），默认 True 防止 QDII 限购滴灌期间误报
    include_drip_budget: Mapped[bool] = mapped_column(Boolean, default=True)
    price_unit: Mapped[str | None] = mapped_column(String(16), nullable=True)  # cny | raw (如 BTC 用 USDT)
    custom_note: Mapped[str | None] = mapped_column(String(255), nullable=True)  # 触发时附加到 Webhook 的自定义提醒语
    schedule_desc: Mapped[str | None] = mapped_column(String(64), nullable=True)
    cooldown_hours: Mapped[int] = mapped_column(Integer, default=24)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    last_triggered_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)


class WebhookChannel(Base):
    __tablename__ = "webhook_channels"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    # feishu | dingtalk | wecom | custom
    channel_type: Mapped[str] = mapped_column(String(24), nullable=False)
    webhook_url: Mapped[str] = mapped_column(String(512), nullable=False)
    secret: Mapped[str | None] = mapped_column(String(255), nullable=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)


class AlertLog(Base):
    __tablename__ = "alert_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    account_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("accounts.id", ondelete="CASCADE"), default=1, index=True, nullable=True
    )
    rule_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("rebalance_rules.id", ondelete="SET NULL"), nullable=True
    )
    asset_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("assets.id", ondelete="SET NULL"), nullable=True
    )
    severity: Mapped[str] = mapped_column(String(16), default="warning")  # info|warning|critical
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    suggestion: Mapped[str | None] = mapped_column(Text, nullable=True)
    webhook_status: Mapped[str] = mapped_column(String(24), default="none")  # sent|failed|skipped|none
    webhook_detail: Mapped[str | None] = mapped_column(String(512), nullable=True)
    is_read: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, index=True)


class SyncLog(Base):
    __tablename__ = "sync_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    sync_type: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="success")
    updated_count: Mapped[int] = mapped_column(Integer, default=0)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    summary: Mapped[str] = mapped_column(String(512), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, index=True)


class HistoricalPriceCache(Base):
    """本地全量+增量历史日线缓存表（按 code + asset_type + trade_date 去重），彻底避免重复拉取与外部限流."""
    __tablename__ = "historical_price_cache"
    __table_args__ = (
        UniqueConstraint("code", "asset_type", "trade_date", name="uq_hist_cache_code_type_date"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    code: Mapped[str] = mapped_column(String(32), index=True, nullable=False)
    asset_type: Mapped[str] = mapped_column(String(24), index=True, nullable=False)
    trade_date: Mapped[date] = mapped_column(Date, index=True, nullable=False)
    close_price: Mapped[float] = mapped_column(Float, nullable=False)  # 统一人民币价格/复权净值
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, onupdate=datetime.now)


class AssetGroup(Base):
    """用户手动创建的投资组合（例如把多只同标的限购 QDII 基金合并统一核算）."""
    __tablename__ = "asset_groups"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    account_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("accounts.id", ondelete="CASCADE"), default=1, index=True, nullable=False
    )
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    description: Mapped[str | None] = mapped_column(String(255), nullable=True)
    color: Mapped[str] = mapped_column(String(24), default="#4F46E5")
    target_weight: Mapped[float] = mapped_column(Float, default=0.0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now, onupdate=datetime.now)

    members: Mapped[list["AssetGroupMember"]] = relationship(
        "AssetGroupMember", back_populates="group", cascade="all, delete-orphan"
    )


class AssetGroupMember(Base):
    __tablename__ = "asset_group_members"
    __table_args__ = (UniqueConstraint("group_id", "asset_id", name="uq_group_asset_member"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    group_id: Mapped[int] = mapped_column(Integer, ForeignKey("asset_groups.id", ondelete="CASCADE"), index=True)
    asset_id: Mapped[int] = mapped_column(Integer, ForeignKey("assets.id", ondelete="CASCADE"), index=True)

    group: Mapped["AssetGroup"] = relationship("AssetGroup", back_populates="members")


class AllocationItem(Base):
    """首页「资产配置与偏离」面板的自定义配置项（支持单个产品或手动组合）."""
    __tablename__ = "allocation_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, index=True)
    account_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("accounts.id", ondelete="CASCADE"), default=1, index=True, nullable=False
    )
    # group | asset
    item_type: Mapped[str] = mapped_column(String(16), nullable=False)
    group_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("asset_groups.id", ondelete="CASCADE"), nullable=True
    )
    asset_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("assets.id", ondelete="CASCADE"), nullable=True
    )
    target_weight: Mapped[float | None] = mapped_column(Float, nullable=True)
    color: Mapped[str | None] = mapped_column(String(24), nullable=True)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.now)
