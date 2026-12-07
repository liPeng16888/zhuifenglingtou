from datetime import date, datetime
import time
from typing import Any

import numpy as np
import pandas as pd
from sqlalchemy.orm import Session

from app.schemas.schemas import BacktestAssetItem, BacktestRequest
from app.services.market_data import get_cached_historical_series
from app.services.portfolio import compute_xirr


def _default_fee_rate(asset_type: str) -> float:
    return {
        "otc_fund": 0.15,
        "etf": 0.01,
        "gold": 0.10,
        "crypto": 0.10,
        "stock": 0.02,
        "cash": 0.0,
    }.get(asset_type, 0.10)


def _is_contribution_day(
    d: pd.Timestamp,
    prev_contrib: pd.Timestamp | None,
    frequency: str,
) -> bool:
    if prev_contrib is None:
        return True
    if frequency == "weekly":
        return (d - prev_contrib).days >= 7
    if frequency == "biweekly":
        return (d - prev_contrib).days >= 14
    # monthly: 当新月份到来时投入
    return (d.year, d.month) != (prev_contrib.year, prev_contrib.month)


def _is_periodic_rebalance_day(
    d: pd.Timestamp,
    prev_reb: pd.Timestamp | None,
    mode: str,
) -> bool:
    if prev_reb is None:
        return False
    if mode == "monthly":
        return (d.year, d.month) != (prev_reb.year, prev_reb.month)
    if mode == "quarterly":
        return (d.year, (d.month - 1) // 3) != (prev_reb.year, (prev_reb.month - 1) // 3)
    if mode == "yearly":
        return d.year != prev_reb.year
    return False


def simulate_portfolio(
    df: pd.DataFrame,
    assets: list[BacktestAssetItem],
    strategy: str,
    initial_capital: float,
    periodic_amount: float,
    frequency: str,
    rebalance_mode: str,
    rebalance_threshold: float,
    smart_ma_days: int = 120,
    label: str = "当前策略",
) -> dict[str, Any]:
    """
    向量化/日频精确模拟多产品组合回测（支持定期定投 DCA、一次性投入、均线智能定投、以及定期/阈值再平衡）。
    """
    codes = [a.code for a in assets]
    raw_weights = np.array([a.weight for a in assets], dtype=float)
    weights = raw_weights / raw_weights.sum()
    fee_rates = np.array(
        [(a.fee_rate if a.fee_rate is not None else _default_fee_rate(a.asset_type)) / 100.0 for a in assets],
        dtype=float,
    )

    dates = df.index
    prices_mat = df[codes].to_numpy(dtype=float)
    n_days, n_assets = prices_mat.shape

    # 智能定投所需的均线矩阵
    ma_df = df[codes].rolling(window=min(smart_ma_days, max(5, n_days // 3)), min_periods=10).mean()
    ma_mat = ma_df.to_numpy(dtype=float)

    shares = np.zeros(n_assets, dtype=float)
    total_invested = 0.0
    total_fees = 0.0
    rebalance_count = 0
    cashflows: list[tuple[datetime, float]] = []

    equity_curve: list[dict[str, Any]] = []
    daily_returns: list[float] = []
    prev_contrib: pd.Timestamp | None = None
    prev_reb: pd.Timestamp | None = dates[0]
    peak_val = 0.0
    max_dd = 0.0
    peak_date = dates[0]
    dd_start_date = dates[0]
    dd_end_date = dates[0]
    prev_val = 0.0

    # 期初资金建仓
    if initial_capital > 0:
        p0 = prices_mat[0]
        alloc_amt = initial_capital * weights
        fees = alloc_amt * fee_rates
        net_amt = alloc_amt - fees
        shares += net_amt / p0
        total_invested += initial_capital
        total_fees += float(fees.sum())
        cashflows.append((dates[0].to_pydatetime(), -initial_capital))
        if strategy != "lump_sum":
            prev_contrib = dates[0]

    for idx in range(n_days):
        d = dates[idx]
        p = prices_mat[idx]

        # 1. 资金定投（非一次性投入模式）
        if strategy in ("dca", "smart_dca") and periodic_amount > 0:
            if idx > 0 or initial_capital == 0:
                if _is_contribution_day(d, prev_contrib, frequency):
                    if strategy == "smart_dca":
                        # 按各资产相对均线的偏离动态缩放定投额（低估多投最高 1.8x，高估少投最低 0.4x）
                        ma_p = ma_mat[idx]
                        ratios = np.where((ma_p > 0) & (~np.isnan(ma_p)), (p - ma_p) / ma_p, 0.0)
                        multipliers = np.clip(1.0 - ratios * 2.5, 0.4, 1.8)
                        alloc_amt = periodic_amount * weights * multipliers
                    else:
                        alloc_amt = periodic_amount * weights

                    contrib_total = float(alloc_amt.sum())
                    fees = alloc_amt * fee_rates
                    shares += (alloc_amt - fees) / p
                    total_invested += contrib_total
                    total_fees += float(fees.sum())
                    cashflows.append((d.to_pydatetime(), -contrib_total))
                    prev_contrib = d

        # 2. 计算当前市值与权重
        asset_vals = shares * p
        port_val = float(asset_vals.sum())

        # 3. 再平衡检查
        should_rebalance = False
        if port_val > 0 and n_assets > 1 and rebalance_mode != "none":
            if rebalance_mode == "threshold":
                cur_w = asset_vals / port_val
                max_dev_pct = float(np.max(np.abs(cur_w - weights)) * 100.0)
                if max_dev_pct >= rebalance_threshold:
                    should_rebalance = True
            else:
                if _is_periodic_rebalance_day(d, prev_reb, rebalance_mode):
                    should_rebalance = True

        if should_rebalance:
            target_vals = port_val * weights
            trade_deltas = target_vals - asset_vals
            reb_fees = float(np.sum(np.abs(trade_deltas) * fee_rates))
            adj_port_val = max(0.0, port_val - reb_fees)
            shares = (adj_port_val * weights) / p
            total_fees += reb_fees
            rebalance_count += 1
            prev_reb = d
            asset_vals = shares * p
            port_val = float(asset_vals.sum())

        # 4. 收益率与回撤统计（基于单位净值/时间加权归一化以便公平计算最大回撤和夏普）
        ret_pct = ((port_val - total_invested) / total_invested * 100.0) if total_invested > 0 else 0.0
        # 使用简单每日净值变动（剔除当日净流入影响）
        if idx > 0 and prev_val > 0:
            today_inflow = -cashflows[-1][1] if (cashflows and cashflows[-1][0].date() == d.date()) else 0.0
            day_r = (port_val - today_inflow - prev_val) / prev_val
            if -0.5 < day_r < 0.5:
                daily_returns.append(day_r)
        prev_val = port_val

        # 回撤按 (1 + 累计收益率) 或组合净值曲线追踪
        nav_factor = 1.0 + ret_pct / 100.0
        if nav_factor > peak_val:
            peak_val = nav_factor
            peak_date = d
        dd = ((nav_factor - peak_val) / peak_val * 100.0) if peak_val > 0 else 0.0
        if dd < max_dd:
            max_dd = dd
            dd_start_date = peak_date
            dd_end_date = d

        # 抽样控制曲线点数（<= 300 点，保证前端丝滑）
        step = max(1, n_days // 260)
        if idx % step == 0 or idx == n_days - 1:
            equity_curve.append({
                "date": d.strftime("%Y-%m-%d"),
                "value": round(port_val, 2),
                "invested": round(total_invested, 2),
                "return_pct": round(ret_pct, 2),
                "drawdown_pct": round(dd, 2),
            })

    final_val = float((shares * prices_mat[-1]).sum())
    total_profit = final_val - total_invested
    total_return_pct = (total_profit / total_invested * 100.0) if total_invested > 0 else 0.0

    # 年化指标
    years = max((dates[-1] - dates[0]).days / 365.0, 1 / 365.0)
    cagr_pct = (((1.0 + total_return_pct / 100.0) ** (1.0 / years) - 1.0) * 100.0) if (1.0 + total_return_pct / 100.0) > 0 else -99.0

    if final_val > 0:
        cashflows.append((dates[-1].to_pydatetime(), final_val))
    xirr_pct = compute_xirr(cashflows)

    dr = np.array(daily_returns, dtype=float)
    if len(dr) > 5:
        ann_vol = float(np.std(dr, ddof=1) * np.sqrt(252) * 100.0)
        rf_daily = 0.02 / 252.0
        sharpe = float((np.mean(dr) - rf_daily) / (np.std(dr, ddof=1) + 1e-12) * np.sqrt(252))
        win_rate = float(np.mean(dr > 0) * 100.0)
    else:
        ann_vol = 0.0
        sharpe = 0.0
        win_rate = 0.0

    calmar = round((xirr_pct if xirr_pct is not None else cagr_pct) / abs(max_dd), 2) if abs(max_dd) > 0.01 else 0.0

    # 年度收益拆解
    yearly_stats = []
    if equity_curve:
        ec_df = pd.DataFrame(equity_curve)
        ec_df["year"] = ec_df["date"].str[:4]
        prev_yr_ret = 0.0
        for yr, grp in ec_df.groupby("year"):
            end_row = grp.iloc[-1]
            yr_ret = round(end_row["return_pct"] - prev_yr_ret, 2)
            prev_yr_ret = end_row["return_pct"]
            yearly_stats.append({
                "year": str(yr),
                "end_value": float(end_row["value"]),
                "invested": float(end_row["invested"]),
                "cumulative_return_pct": float(end_row["return_pct"]),
                "period_return_delta_pct": yr_ret,
            })

    # 单标的最终贡献
    final_asset_vals = shares * prices_mat[-1]
    breakdown = []
    for i, a in enumerate(assets):
        start_p = float(prices_mat[0, i])
        end_p = float(prices_mat[-1, i])
        asset_ret = (end_p - start_p) / start_p * 100.0 if start_p > 0 else 0.0
        breakdown.append({
            "code": a.code,
            "name": a.name or a.code,
            "asset_type": a.asset_type,
            "target_weight": round(float(weights[i] * 100.0), 2),
            "end_weight": round(float(final_asset_vals[i] / final_val * 100.0), 2) if final_val > 0 else 0.0,
            "end_value": round(float(final_asset_vals[i]), 2),
            "asset_period_return_pct": round(asset_ret, 2),
        })

    return {
        "label": label,
        "strategy": strategy,
        "rebalance_mode": rebalance_mode,
        "metrics": {
            "total_invested": round(total_invested, 2),
            "final_value": round(final_val, 2),
            "total_profit": round(total_profit, 2),
            "total_return_pct": round(total_return_pct, 2),
            "cagr_pct": round(cagr_pct, 2),
            "xirr_pct": xirr_pct,
            "max_drawdown_pct": round(max_dd, 2),
            "max_drawdown_period": f"{dd_start_date.strftime('%Y-%m-%d')} ~ {dd_end_date.strftime('%Y-%m-%d')}",
            "annual_volatility_pct": round(ann_vol, 2),
            "sharpe_ratio": round(sharpe, 2),
            "calmar_ratio": calmar,
            "win_rate_pct": round(win_rate, 2),
            "total_fees": round(total_fees, 2),
            "rebalance_count": rebalance_count,
        },
        "curve": equity_curve,
        "yearly": yearly_stats,
        "breakdown": breakdown,
    }


def run_backtest(req: BacktestRequest, db: Session | None = None) -> dict[str, Any]:
    """拉取多标的真实历史净值/K线（优先命中本地增量缓存），对齐日期后执行主策略及可选多策略对比回测."""
    if req.end_date <= req.start_date:
        raise ValueError("回测结束日期必须晚于开始日期")

    series_map: dict[str, pd.Series] = {}
    missing: list[str] = []
    cache_stats: list[dict[str, Any]] = []

    for idx, item in enumerate(req.assets):
        pts, meta = get_cached_historical_series(
            db, item.code, item.asset_type, req.start_date, req.end_date
        )
        cache_stats.append({"code": item.code, "name": item.name or item.code, **meta})
        if meta.get("source") != "local_cache" and idx < len(req.assets) - 1:
            time.sleep(0.2)
        if len(pts) < 10:
            missing.append(f"{item.name or item.code}({item.code})")
            continue
        s = pd.Series(
            [p[1] for p in pts],
            index=pd.to_datetime([p[0] for p in pts]),
            name=item.code,
        )
        s = s[~s.index.duplicated(keep="last")].sort_index()
        series_map[item.code] = s

    if missing:
        raise ValueError(f"以下标的在所选时间区间内历史数据不足：{', '.join(missing)}，请尝试缩短时间范围或更换标的。")

    # 合并为共同日期区间并前向填充跨市场休市日（如加密 7x24 与 A股交易日对齐）
    df = pd.DataFrame(series_map).sort_index()
    common_start = max(s.index.min() for s in series_map.values())
    common_end = min(s.index.max() for s in series_map.values())
    df = df.loc[common_start:common_end].ffill().bfill().dropna()

    if len(df) < 10:
        raise ValueError("所选多产品在指定时间段内有效重叠交易日不足 10 天，请调整起止日期。")

    strategy_names = {
        "dca": "定期定投 (DCA)",
        "lump_sum": "一次性投入",
        "smart_dca": f"均线智能定投 (MA{req.smart_ma_days})",
    }
    reb_names = {
        "none": "不调仓",
        "monthly": "月度再平衡",
        "quarterly": "季度再平衡",
        "yearly": "年度再平衡",
        "threshold": f"阈值再平衡(±{req.rebalance_threshold}%)",
    }

    primary_label = f"{strategy_names.get(req.strategy, req.strategy)} · {reb_names.get(req.rebalance_mode, req.rebalance_mode)}"
    primary = simulate_portfolio(
        df=df,
        assets=req.assets,
        strategy=req.strategy,
        initial_capital=req.initial_capital,
        periodic_amount=req.periodic_amount,
        frequency=req.frequency,
        rebalance_mode=req.rebalance_mode,
        rebalance_threshold=req.rebalance_threshold,
        smart_ma_days=req.smart_ma_days,
        label=primary_label,
    )

    comparisons: list[dict[str, Any]] = []
    if req.compare_strategies:
        # 对比 1: 定期定投 + 不调仓（若主策略不是此项）
        if not (req.strategy == "dca" and req.rebalance_mode == "none"):
            comparisons.append(
                simulate_portfolio(
                    df=df,
                    assets=req.assets,
                    strategy="dca",
                    initial_capital=req.initial_capital,
                    periodic_amount=req.periodic_amount,
                    frequency=req.frequency,
                    rebalance_mode="none",
                    rebalance_threshold=req.rebalance_threshold,
                    label="对比：普通定期定投 (不调仓)",
                )
            )
        # 对比 2: 均线智能定投 + 季度再平衡（若主策略不是 smart_dca）
        if req.strategy != "smart_dca":
            comparisons.append(
                simulate_portfolio(
                    df=df,
                    assets=req.assets,
                    strategy="smart_dca",
                    initial_capital=req.initial_capital,
                    periodic_amount=req.periodic_amount,
                    frequency=req.frequency,
                    rebalance_mode="quarterly",
                    rebalance_threshold=req.rebalance_threshold,
                    smart_ma_days=req.smart_ma_days,
                    label=f"对比：均线智能定投 (MA{req.smart_ma_days}+季调)",
                )
            )
        # 对比 3: 一次性投入等额总本金
        eq_lump_capital = primary["metrics"]["total_invested"]
        if req.strategy != "lump_sum" and eq_lump_capital > 0:
            comparisons.append(
                simulate_portfolio(
                    df=df,
                    assets=req.assets,
                    strategy="lump_sum",
                    initial_capital=eq_lump_capital,
                    periodic_amount=0.0,
                    frequency=req.frequency,
                    rebalance_mode="none",
                    rebalance_threshold=req.rebalance_threshold,
                    label="对比：期初等额一次性投入",
                )
            )

    return {
        "actual_start_date": df.index[0].strftime("%Y-%m-%d"),
        "actual_end_date": df.index[-1].strftime("%Y-%m-%d"),
        "trading_days": len(df),
        "primary": primary,
        "comparisons": comparisons,
        "cache_stats": cache_stats,
    }
