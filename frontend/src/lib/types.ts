export interface InvestmentAccount {
  id: number;
  name: string;
  description?: string | null;
  color: string;
  is_default: boolean;
  asset_count: number;
  total_market_value: number;
  created_at?: string | null;
}

export type AssetType = "otc_fund" | "etf" | "gold" | "crypto" | "stock" | "cash";

export interface RedeemFeeTier {
  period: string;
  rate: string;
}

export interface DcaScheduleItem {
  frequency: "daily" | "weekly" | "biweekly" | "monthly";
  day?: number | null;
  amount: number;
}

export interface DcaNextRun {
  date: string;
  short_date: string;
  weekday: string;
  amount: number;
}

export interface Asset {
  id: number;
  code: string;
  name: string;
  asset_type: AssetType;
  market: string;
  currency: string;
  is_holding: boolean;
  is_watchlist: boolean;
  target_weight: number;
  dca_amount: number;
  dca_frequency: string;
  auto_dca_enabled?: boolean;
  dca_day_of_week?: number | null;
  dca_day_of_month?: number | null;
  last_auto_dca_date?: string | null;
  dca_schedules?: DcaScheduleItem[] | null;
  dca_start_date?: string | null;
  dca_initial_periods?: number;
  dca_initial_invested?: number;
  dca_strategy?: "normal" | "smart_ma" | "target_profit";
  dca_stop_mode?: "none" | "amount" | "periods";
  dca_stop_value?: number | null;

  current_price: number;
  price_cny: number;
  prev_close: number;
  change_pct: number;
  estimated_nav?: number | null;
  estimated_change_pct?: number | null;
  nav_date?: string | null;
  fx_rate_cny: number;
  volume?: number | null;
  amount?: number | null;
  turnover_rate?: number | null;

  purchase_status?: string | null;
  redeem_status?: string | null;
  daily_limit_amount?: number | null;
  daily_limit_note?: string | null;
  min_purchase_amount?: number | null;
  min_dca_amount?: number | null;
  purchase_fee_origin?: number | null;
  purchase_fee_discount?: number | null;
  lock_purchase_fee?: boolean;
  redeem_fee_schedule?: RedeemFeeTier[] | null;

  management_fee?: number | null;
  custodian_fee?: number | null;
  service_fee?: number | null;
  holding_fee_total?: number | null;

  fund_company?: string | null;
  fund_manager?: string | null;
  fund_type?: string | null;
  fund_scale_yi?: number | null;
  risk_level?: string | null;

  iopv?: number | null;
  premium_rate?: number | null;
  trade_commission_rate?: number | null;

  pe_ttm?: number | null;
  pb?: number | null;
  stamp_duty_rate?: number | null;
  spread_rate?: number | null;

  extra_meta?: Record<string, number | string | null> | null;
  notes?: string | null;
  last_synced_at?: string | null;
  detail_synced_at?: string | null;

  holding_shares: number;
  avg_cost: number;
  cost_basis: number;
  market_value: number;
  confirmed_market_value?: number;
  pending_amount?: number;
  pending_count?: number;
  unrealized_pnl: number;
  unrealized_pnl_pct: number;
  daily_pnl: number;
  actual_weight: number;
  weight_deviation: number;
  dca_total_periods?: number;
  dca_total_invested?: number;
  dca_remaining_amount?: number | null;
  dca_remaining_periods?: number | null;
  dca_is_completed?: boolean;
  dca_next_run?: DcaNextRun | null;
  reserved_budget?: number;
  funding_asset_id?: number | null;
  funding_asset_name?: string | null;
  drip_remaining_amount?: number;
  pending_drip_total?: number;
  drip_reserved_out?: number;
  effective_market_value?: number;
  effective_weight?: number;
  effective_deviation?: number;
}

export interface AllocationBucket {
  asset_type: AssetType;
  label: string;
  market_value: number;
  cost_basis: number;
  actual_weight: number;
  target_weight: number;
  deviation: number;
  count: number;
}

export interface AlertLog {
  id: number;
  rule_id?: number | null;
  asset_id?: number | null;
  severity: "info" | "warning" | "critical";
  title: string;
  message: string;
  suggestion?: string | null;
  webhook_status: string;
  webhook_detail?: string | null;
  is_read: boolean;
  created_at: string;
}

export interface AssetGroupMemberSummary {
  id: number;
  code: string;
  name: string;
  asset_type: AssetType;
  market_value: number;
  pending_drip_total?: number;
  effective_market_value?: number;
  unrealized_pnl: number;
  change_pct: number;
  daily_limit_amount?: number | null;
  purchase_status?: string | null;
  premium_rate?: number | null;
}

export interface AssetGroup {
  id: number;
  name: string;
  description?: string | null;
  color: string;
  target_weight: number;
  market_value: number;
  pending_drip_total?: number;
  effective_market_value?: number;
  cost_basis: number;
  unrealized_pnl: number;
  unrealized_pnl_pct: number;
  daily_pnl: number;
  daily_pnl_pct: number;
  actual_weight: number;
  weight_deviation: number;
  effective_weight?: number;
  effective_deviation?: number;
  member_count: number;
  asset_ids: number[];
  members: AssetGroupMemberSummary[];
  created_at?: string | null;
}

export interface CustomAllocationItem {
  id: number;
  item_type: "group" | "asset";
  group_id?: number | null;
  asset_id?: number | null;
  name: string;
  code: string;
  asset_type?: AssetType;
  color: string;
  market_value: number;
  pending_drip_total?: number;
  effective_market_value?: number;
  cost_basis: number;
  unrealized_pnl: number;
  daily_pnl: number;
  target_weight: number;
  actual_weight: number;
  deviation: number;
  effective_weight?: number;
  effective_deviation?: number;
  member_count: number;
  member_names: string[];
  sort_order: number;
}

export interface CustomAllocationResponse {
  items: CustomAllocationItem[];
  total_value: number;
  target_weight_sum: number;
  overlap_warning?: string | null;
}

export interface DashboardData {
  total_market_value: number;
  total_pending_drip?: number;
  total_effective_value?: number;
  total_cost_basis: number;
  total_unrealized_pnl: number;
  total_return_pct: number;
  daily_pnl: number;
  daily_pnl_pct: number;
  xirr: number | null;
  monthly_dca_budget: number;
  holding_count: number;
  watchlist_count: number;
  target_weight_sum: number;
  allocations: AllocationBucket[];
  groups: AssetGroup[];
  custom_allocations: CustomAllocationItem[];
  custom_allocation_total: number;
  custom_allocation_effective_total?: number;
  custom_allocation_pending_drip?: number;
  custom_allocation_target_sum: number;
  custom_allocation_overlap_warning?: string | null;
  timeline: { date: string; invested: number; value: number }[];
  assets: Asset[];
  unread_alert_count: number;
  recent_alerts: AlertLog[];
  last_sync: {
    sync_type: string;
    status: string;
    summary: string;
    created_at: string;
  } | null;
}

export interface TransactionItem {
  id: number;
  asset_id: number;
  asset_code: string;
  asset_name: string;
  asset_type: string;
  tx_type: string;
  tx_date: string;
  shares: number;
  price: number;
  amount: number;
  fee: number;
  status?: "confirmed" | "pending";
  confirm_nav_date?: string | null;
  note?: string | null;
}

export interface RebalanceActionMember {
  asset_id: number;
  code: string;
  name: string;
  market_value: number;
  actual_weight: number;
  daily_limit_amount?: number | null;
  purchase_status?: string | null;
}

export interface RebalanceAction {
  item_type?: "asset" | "group";
  group_id?: number | null;
  color?: string | null;
  asset_id: number;
  code: string;
  name: string;
  asset_type: AssetType | "group";
  recommended_member_name?: string | null;
  members?: RebalanceActionMember[];
  actual_market_value?: number;
  pending_drip_amount?: number;
  current_value: number;
  current_weight: number;
  target_weight: number;
  deviation: number;
  action: "buy" | "sell" | "hold";
  trade_amount: number;
  estimated_shares: number;
  estimated_fee: number;
  fee_rate_pct: number;
  estimated_drip_days?: number | null;
  daily_limit_combined?: number | null;
  post_weight: number;
  price_cny: number;
  risk_note?: string | null;
}

export interface RebalancePlan {
  mode: "cashflow" | "full";
  use_groups?: boolean;
  include_drip_budget?: boolean;
  total_pending_drip?: number;
  group_count?: number;
  current_total_value: number;
  post_total_value: number;
  target_weight_sum: number;
  estimated_total_fee: number;
  actions: RebalanceAction[];
  warnings: string[];
}

export type MonitorRuleType =
  | "price_target"
  | "etf_premium"
  | "daily_change"
  | "price_drop"
  | "pnl_pct"
  | "weight_deviation"
  | "fund_limit"
  | "fee_change"
  | "valuation_pe"
  | "periodic";

export interface RuleTargetLabel {
  type: "group" | "asset";
  id: number;
  name: string;
  code?: string | null;
  color?: string | null;
}

export interface RebalanceRule {
  id: number;
  name: string;
  rule_type: MonitorRuleType;
  asset_id?: number | null;
  asset_name?: string | null;
  asset_code?: string | null;
  target_asset_ids?: number[];
  target_group_ids?: number[];
  target_labels?: RuleTargetLabel[];
  threshold_value: number;
  threshold_min?: number | null;
  threshold_max?: number | null;
  compare_mode: string;
  include_drip_budget?: boolean;
  price_unit?: string | null;
  custom_note?: string | null;
  schedule_desc?: string | null;
  cooldown_hours: number;
  enabled: boolean;
  last_triggered_at?: string | null;
  created_at: string;
}

export interface WebhookChannel {
  id: number;
  name: string;
  channel_type: "feishu" | "dingtalk" | "wecom" | "custom";
  webhook_url: string;
  secret?: string | null;
  enabled: boolean;
  created_at: string;
}

export interface BacktestStrategyResult {
  label: string;
  strategy: string;
  rebalance_mode: string;
  metrics: {
    total_invested: number;
    final_value: number;
    total_profit: number;
    total_return_pct: number;
    cagr_pct: number;
    xirr_pct: number | null;
    max_drawdown_pct: number;
    max_drawdown_period: string;
    annual_volatility_pct: number;
    sharpe_ratio: number;
    calmar_ratio: number;
    win_rate_pct: number;
    total_fees: number;
    rebalance_count: number;
  };
  curve: {
    date: string;
    value: number;
    invested: number;
    return_pct: number;
    drawdown_pct: number;
  }[];
  yearly: {
    year: string;
    end_value: number;
    invested: number;
    cumulative_return_pct: number;
    period_return_delta_pct: number;
  }[];
  breakdown: {
    code: string;
    name: string;
    asset_type: string;
    target_weight: number;
    end_weight: number;
    end_value: number;
    asset_period_return_pct: number;
  }[];
}

export interface BacktestResponse {
  actual_start_date: string;
  actual_end_date: string;
  trading_days: number;
  primary: BacktestStrategyResult;
  comparisons: BacktestStrategyResult[];
  cache_stats?: {
    code: string;
    name: string;
    source: string;
    cached_total: number;
    newly_fetched: number;
    min_date?: string | null;
    max_date?: string | null;
  }[];
}

export interface HistoryCacheStats {
  total_rows: number;
  symbol_count: number;
  items: {
    code: string;
    name: string;
    asset_type: string;
    count: number;
    min_date: string | null;
    max_date: string | null;
  }[];
}
