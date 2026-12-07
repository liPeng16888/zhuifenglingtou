from datetime import datetime, date
from typing import Any

from pydantic import BaseModel, Field


class AccountCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=64)
    description: str | None = None
    color: str = "#4F46E5"


class AccountUpdate(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=64)
    description: str | None = None
    color: str | None = None


class AccountOut(BaseModel):
    id: int
    name: str
    description: str | None = None
    color: str = "#4F46E5"
    is_default: bool = False
    asset_count: int = 0
    total_market_value: float = 0.0
    created_at: datetime | None = None

    model_config = {"from_attributes": True}


class DcaScheduleItem(BaseModel):
    frequency: str = Field(..., pattern="^(daily|weekly|biweekly|monthly)$")
    day: int | None = None  # weekly/biweekly: 0..6 (周一..周日), monthly: 1..28, daily: None
    amount: float = Field(..., gt=0)


class AssetCreate(BaseModel):
    code: str = Field(..., min_length=1, max_length=32)
    name: str | None = None
    asset_type: str = Field(..., pattern="^(otc_fund|etf|gold|crypto|stock|cash)$")
    market: str | None = None
    is_holding: bool = True
    is_watchlist: bool = True
    target_weight: float = 0.0
    dca_amount: float = 0.0
    dca_frequency: str = "monthly"
    auto_dca_enabled: bool = False
    dca_day_of_week: int | None = Field(None, ge=0, le=6)
    dca_day_of_month: int | None = Field(None, ge=1, le=28)
    dca_schedules: list[DcaScheduleItem] | None = None
    dca_start_date: date | None = None
    dca_initial_periods: int = Field(0, ge=0)
    dca_initial_invested: float = Field(0.0, ge=0.0)
    dca_strategy: str = Field("normal", pattern="^(normal|smart_ma|target_profit)$")
    dca_stop_mode: str = Field("none", pattern="^(none|amount|periods)$")
    dca_stop_value: float | None = Field(None, ge=0.0)
    reserved_budget: float = Field(0.0, ge=0.0)
    funding_asset_id: int | None = None
    trade_commission_rate: float | None = None
    spread_rate: float | None = None
    notes: str | None = None


class AssetUpdate(BaseModel):
    name: str | None = None
    is_holding: bool | None = None
    is_watchlist: bool | None = None
    target_weight: float | None = None
    dca_amount: float | None = None
    dca_frequency: str | None = None
    auto_dca_enabled: bool | None = None
    dca_day_of_week: int | None = Field(None, ge=0, le=6)
    dca_day_of_month: int | None = Field(None, ge=1, le=28)
    dca_schedules: list[DcaScheduleItem] | None = None
    dca_start_date: date | None = None
    dca_initial_periods: int | None = Field(None, ge=0)
    dca_initial_invested: float | None = Field(None, ge=0.0)
    dca_strategy: str | None = Field(None, pattern="^(normal|smart_ma|target_profit)$")
    dca_stop_mode: str | None = Field(None, pattern="^(none|amount|periods)$")
    dca_stop_value: float | None = Field(None, ge=0.0)
    reserved_budget: float | None = Field(None, ge=0.0)
    funding_asset_id: int | None = None
    trade_commission_rate: float | None = None
    spread_rate: float | None = None
    purchase_fee_discount: float | None = None
    lock_purchase_fee: bool | None = None
    notes: str | None = None


class AssetOut(BaseModel):
    id: int
    code: str
    name: str
    asset_type: str
    market: str
    currency: str
    is_holding: bool
    is_watchlist: bool
    target_weight: float
    dca_amount: float
    dca_frequency: str
    auto_dca_enabled: bool = False
    dca_day_of_week: int | None = None
    dca_day_of_month: int | None = None
    last_auto_dca_date: date | None = None
    dca_schedules: list[dict[str, Any]] | None = None
    dca_start_date: date | None = None
    dca_initial_periods: int = 0
    dca_initial_invested: float = 0.0
    dca_strategy: str = "normal"
    dca_stop_mode: str = "none"
    dca_stop_value: float | None = None
    reserved_budget: float = 0.0
    funding_asset_id: int | None = None
    funding_asset_name: str | None = None

    current_price: float
    price_cny: float
    prev_close: float
    change_pct: float
    estimated_nav: float | None = None
    estimated_change_pct: float | None = None
    nav_date: str | None = None
    fx_rate_cny: float
    volume: float | None = None
    amount: float | None = None
    turnover_rate: float | None = None

    purchase_status: str | None = None
    redeem_status: str | None = None
    daily_limit_amount: float | None = None
    daily_limit_note: str | None = None
    min_purchase_amount: float | None = None
    min_dca_amount: float | None = None
    purchase_fee_origin: float | None = None
    purchase_fee_discount: float | None = None
    lock_purchase_fee: bool = False
    redeem_fee_schedule: list[dict[str, Any]] | None = None

    management_fee: float | None = None
    custodian_fee: float | None = None
    service_fee: float | None = None
    holding_fee_total: float | None = None

    fund_company: str | None = None
    fund_manager: str | None = None
    fund_type: str | None = None
    fund_scale_yi: float | None = None
    risk_level: str | None = None

    iopv: float | None = None
    premium_rate: float | None = None
    trade_commission_rate: float | None = None

    pe_ttm: float | None = None
    pb: float | None = None
    stamp_duty_rate: float | None = None
    spread_rate: float | None = None

    extra_meta: dict[str, Any] | None = None
    notes: str | None = None
    last_synced_at: datetime | None = None
    detail_synced_at: datetime | None = None

    # 动态聚合持仓指标
    holding_shares: float = 0.0
    avg_cost: float = 0.0
    cost_basis: float = 0.0
    market_value: float = 0.0
    confirmed_market_value: float = 0.0
    pending_amount: float = 0.0
    pending_count: int = 0
    unrealized_pnl: float = 0.0
    unrealized_pnl_pct: float = 0.0
    daily_pnl: float = 0.0
    actual_weight: float = 0.0
    weight_deviation: float = 0.0

    # 动态聚合定投计划进度（衔接天天基金已有期数与累计投入）
    dca_total_periods: int = 0
    dca_total_invested: float = 0.0
    dca_remaining_amount: float | None = None
    dca_remaining_periods: int | None = None
    dca_is_completed: bool = False
    dca_next_run: dict[str, Any] | None = None

    # 待滴灌资金 & 有效仓位视角（防 QDII 限购滴灌期仓位失真）
    drip_remaining_amount: float = 0.0
    pending_drip_total: float = 0.0
    drip_reserved_out: float = 0.0  # 作为扣款资金源（如活期宝）时，已被绑定标的占用的待滴灌冻结金额
    effective_market_value: float = 0.0
    effective_weight: float = 0.0
    effective_deviation: float = 0.0

    model_config = {"from_attributes": True}


class TransactionCreate(BaseModel):
    asset_id: int
    tx_type: str = Field(..., pattern="^(dca|buy|sell|rebalance_buy|rebalance_sell|dividend)$")
    tx_date: datetime
    shares: float | None = None
    price: float | None = None
    amount: float = Field(..., gt=0)
    fee: float = 0.0
    status: str = Field("confirmed", pattern="^(confirmed|pending)$")
    confirm_nav_date: date | None = None
    note: str | None = None
    sync_funding: bool = True  # 若该标的绑定了扣款资金源（如活期宝），自动联动扣款/回款


class TransactionOut(BaseModel):
    id: int
    asset_id: int
    asset_code: str = ""
    asset_name: str = ""
    asset_type: str = ""
    tx_type: str
    tx_date: datetime
    shares: float
    price: float
    amount: float
    fee: float
    status: str = "confirmed"
    confirm_nav_date: date | None = None
    note: str | None = None

    model_config = {"from_attributes": True}


class RuleTargetLabel(BaseModel):
    type: str  # "group" | "asset"
    id: int
    name: str
    code: str | None = None
    color: str | None = None


class RebalanceRuleCreate(BaseModel):
    name: str
    rule_type: str = Field(
        ...,
        pattern="^(price_target|etf_premium|daily_change|price_drop|pnl_pct|weight_deviation|fund_limit|fee_change|valuation_pe|periodic)$",
    )
    asset_id: int | None = None
    target_asset_ids: list[int] | None = None
    target_group_ids: list[int] | None = None
    threshold_value: float = 0.0
    threshold_min: float | None = None
    threshold_max: float | None = None
    compare_mode: str = "gte"
    include_drip_budget: bool = True
    price_unit: str | None = "cny"
    custom_note: str | None = None
    schedule_desc: str | None = None
    cooldown_hours: int = 24
    enabled: bool = True


class RebalanceRuleUpdate(BaseModel):
    name: str | None = None
    rule_type: str | None = Field(
        None,
        pattern="^(price_target|etf_premium|daily_change|price_drop|pnl_pct|weight_deviation|fund_limit|fee_change|valuation_pe|periodic)$",
    )
    asset_id: int | None = None
    target_asset_ids: list[int] | None = None
    target_group_ids: list[int] | None = None
    threshold_value: float | None = None
    threshold_min: float | None = None
    threshold_max: float | None = None
    compare_mode: str | None = None
    include_drip_budget: bool | None = None
    price_unit: str | None = None
    custom_note: str | None = None
    schedule_desc: str | None = None
    cooldown_hours: int | None = None
    enabled: bool | None = None


class RebalanceRuleOut(BaseModel):
    id: int
    name: str
    rule_type: str
    asset_id: int | None = None
    asset_name: str | None = None
    asset_code: str | None = None
    target_asset_ids: list[int] = Field(default_factory=list)
    target_group_ids: list[int] = Field(default_factory=list)
    target_labels: list[RuleTargetLabel] = Field(default_factory=list)
    threshold_value: float
    threshold_min: float | None = None
    threshold_max: float | None = None
    compare_mode: str
    include_drip_budget: bool = True
    price_unit: str | None = None
    custom_note: str | None = None
    schedule_desc: str | None = None
    cooldown_hours: int
    enabled: bool
    last_triggered_at: datetime | None = None
    created_at: datetime

    model_config = {"from_attributes": True}


class WebhookChannelCreate(BaseModel):
    name: str
    channel_type: str = Field(..., pattern="^(feishu|dingtalk|wecom|custom)$")
    webhook_url: str
    secret: str | None = None
    enabled: bool = True


class WebhookChannelUpdate(BaseModel):
    name: str | None = None
    webhook_url: str | None = None
    secret: str | None = None
    enabled: bool | None = None


class WebhookChannelOut(BaseModel):
    id: int
    name: str
    channel_type: str
    webhook_url: str
    secret: str | None = None
    enabled: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class AlertLogOut(BaseModel):
    id: int
    rule_id: int | None = None
    asset_id: int | None = None
    severity: str
    title: str
    message: str
    suggestion: str | None = None
    webhook_status: str
    webhook_detail: str | None = None
    is_read: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class RebalanceCalcRequest(BaseModel):
    mode: str = Field("cashflow", pattern="^(cashflow|full)$")  # cashflow=增量定投补低配 | full=存量卖高买低
    cash_amount: float = 5000.0
    min_trade_amount: float = 100.0
    use_groups: bool = True  # 是否自动将已建投资组合内的同品种产品仓位合并计算
    include_drip_budget: bool = True  # 是否计入待滴灌预算（满额暂停剩余 + 手动预留预算），防 QDII 限购失真


class AddDripBudgetRequest(BaseModel):
    amount: float = Field(..., gt=0)
    mode: str = Field("auto", pattern="^(auto|stop_amount|reserved)$")


class BacktestAssetItem(BaseModel):
    code: str
    name: str | None = None
    asset_type: str = Field(..., pattern="^(otc_fund|etf|gold|crypto|stock|cash)$")
    weight: float = Field(..., gt=0, le=100)
    fee_rate: float | None = None  # % 申购/交易费率，不填则用资产默认费率


class BacktestRequest(BaseModel):
    assets: list[BacktestAssetItem] = Field(..., min_length=1)
    start_date: date
    end_date: date
    strategy: str = Field("dca", pattern="^(dca|lump_sum|smart_dca)$")
    initial_capital: float = Field(10000.0, ge=0)
    periodic_amount: float = Field(2000.0, ge=0)
    frequency: str = Field("monthly", pattern="^(weekly|biweekly|monthly)$")
    rebalance_mode: str = Field("quarterly", pattern="^(none|monthly|quarterly|yearly|threshold)$")
    rebalance_threshold: float = Field(5.0, ge=1.0, le=50.0)
    smart_ma_days: int = Field(120, ge=20, le=360)
    compare_strategies: bool = True


class AssetGroupCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=128)
    description: str | None = None
    color: str = "#4F46E5"
    target_weight: float = Field(0.0, ge=0.0, le=100.0)
    asset_ids: list[int] = Field(default_factory=list)
    sync_to_allocation: bool = True


class AssetGroupUpdate(BaseModel):
    name: str | None = None
    description: str | None = None
    color: str | None = None
    target_weight: float | None = Field(None, ge=0.0, le=100.0)
    asset_ids: list[int] | None = None


class AllocationItemCreate(BaseModel):
    item_type: str = Field(..., pattern="^(group|asset)$")
    group_id: int | None = None
    asset_id: int | None = None
    target_weight: float | None = Field(None, ge=0.0, le=100.0)
    color: str | None = None


class AllocationItemUpdate(BaseModel):
    target_weight: float | None = Field(None, ge=0.0, le=100.0)
    color: str | None = None
    sort_order: int | None = None


class PendingOrderItem(BaseModel):
    amount: float = Field(..., gt=0)
    nav_date: date | None = None
    note: str | None = None


class InitialHoldingItem(BaseModel):
    asset_id: int
    # mv_profit: 当前市值 + 持有收益(元) | mv_return_pct: 当前市值 + 持有收益率(%) | shares_cost: 持有份额 + 成本价 | pending_only: 仅在途待确认
    input_mode: str = Field("mv_profit", pattern="^(mv_profit|mv_return_pct|shares_cost|pending_only)$")
    current_value: float | None = None     # 当前持仓市值 (CNY，含在途金额时会自动扣除 pending_amount)
    profit_amount: float | None = None     # 当前持有收益 (CNY，可正可负)
    return_pct: float | None = None        # 当前持有收益率 (%)
    shares: float | None = None            # 已确认持有份额/股数/币数
    avg_cost: float | None = None          # 已确认持仓成本价 (CNY)
    pending_amount: float | None = Field(None, ge=0)  # 在途/待确认申购总额 (CNY，如 QDII 尚未确认份额的在途资金)
    pending_nav_date: date | None = None              # 在途资金对应的申购净值日
    pending_orders: list[PendingOrderItem] | None = None  # 可选：逐笔在途待确认明细
    init_date: datetime | None = None      # 建仓参考日期
    replace_existing: bool = True          # 是否覆盖该标的已有持仓流水（校准模式）
    note: str | None = None


class InitialHoldingBatchRequest(BaseModel):
    items: list[InitialHoldingItem] = Field(..., min_length=1)


class TransactionUpdate(BaseModel):
    tx_date: datetime | None = None
    shares: float | None = None
    price: float | None = None
    amount: float | None = None
    fee: float | None = None
    status: str | None = Field(None, pattern="^(confirmed|pending)$")
    confirm_nav_date: date | None = None
    note: str | None = None


class TransactionConfirmRequest(BaseModel):
    price: float | None = Field(None, gt=0)   # 确认净值/单价 (CNY)
    shares: float | None = Field(None, gt=0)  # 确认份额（若不填则按 (amount - fee) / price 自动换算）
    fee: float | None = Field(None, ge=0)     # 手续费（若不填则按产品费率或原值计算）
    note: str | None = None
