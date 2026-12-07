from datetime import datetime, timedelta
import math
from typing import Any

from sqlalchemy.orm import Session

from app.models.models import AlertLog, Asset, RebalanceRule, WebhookChannel
from app.services.portfolio import enrich_assets, enrich_groups
from app.services.webhook import send_webhook_message


def _estimate_fee_rate(item: dict[str, Any], side: str) -> float:
    """估算单笔交易费率（百分比，如 0.15 表示 0.15%）."""
    atype = item["asset_type"]
    if atype == "otc_fund":
        if side == "buy":
            return item.get("purchase_fee_discount") if item.get("purchase_fee_discount") is not None else 0.15
        return 0.5  # 场外赎回默认参考 0.5%（长期持有可低至 0%）
    if atype == "etf":
        return item.get("trade_commission_rate") if item.get("trade_commission_rate") is not None else 0.01
    if atype == "stock":
        comm = item.get("trade_commission_rate") if item.get("trade_commission_rate") is not None else 0.015
        stamp = (item.get("stamp_duty_rate") or 0.05) if side == "sell" else 0.0
        return comm + stamp
    if atype == "cash":
        return 0.0
    if atype in ("gold", "crypto"):
        return item.get("spread_rate") if item.get("spread_rate") is not None else 0.10
    return 0.05


def _pick_group_exec_member(members: list[dict[str, Any]], side: str) -> dict[str, Any]:
    """为合并品种选出最优执行成员（买入优先不暂停且限额高、费率低；卖出优先市值最大）."""
    if side == "sell":
        return max(members, key=lambda m: (m.get("market_value") or 0.0, m.get("price_cny") or 0.0))

    def buy_rank(m: dict[str, Any]) -> tuple[int, int, float, float]:
        is_open = 1 if m.get("purchase_status") != "暂停申购" else 0
        is_unlimited = 1 if m.get("daily_limit_amount") is None else 0
        limit_val = float(m.get("daily_limit_amount") or 0.0)
        fee = _estimate_fee_rate(m, "buy")
        return (is_open, is_unlimited, limit_val, -fee)

    return max(members, key=buy_rank)


def calculate_rebalance_plan(
    db: Session,
    mode: str = "cashflow",
    cash_amount: float = 5000.0,
    min_trade_amount: float = 100.0,
    use_groups: bool = True,
    account_id: int | None = None,
    include_drip_budget: bool = True,
) -> dict[str, Any]:
    """
    测算调仓方案：
    - mode == 'full': 存量再平衡（卖出超配 + 买入低配）
    - mode == 'cashflow': 现金流增量再平衡（仅用新增定投资金买低配，免卖出手续费）
    - use_groups == True: 自动将已建投资组合（AssetGroup）内的同品种产品仓位相加合并计算偏离与调仓金额
    - include_drip_budget == True: 计入「待滴灌资金」（满额/满期暂停计划剩余 + 手动预留预算），防 QDII 限购滴灌期仓位失真与重复分配
    """
    items = enrich_assets(db, account_id=account_id)
    groups = enrich_groups(db, items, account_id=account_id) if use_groups else []
    item_by_id = {i["id"]: i for i in items}

    warnings: list[str] = []
    planned: list[dict[str, Any]] = []
    grouped_asset_ids: set[int] = set()
    overlap_assets: list[str] = []

    if use_groups and groups:
        for g in groups:
            member_items: list[dict[str, Any]] = []
            for aid in g.get("asset_ids") or []:
                m = item_by_id.get(aid)
                if not m:
                    continue
                if aid in grouped_asset_ids:
                    overlap_assets.append(m["name"])
                    continue
                grouped_asset_ids.add(aid)
                member_items.append(m)
            if not member_items:
                continue
            mv = round(sum(m["market_value"] for m in member_items), 2)
            drip = round(sum(m.get("pending_drip_total", 0.0) for m in member_items), 2)
            calc_val = round(mv + (drip if include_drip_budget else 0.0), 2)
            tw = float(g.get("target_weight") or 0.0)
            if tw <= 0 and calc_val <= 0:
                continue
            best_buy = _pick_group_exec_member(member_items, "buy")
            best_sell = _pick_group_exec_member(member_items, "sell")
            planned.append({
                "item_type": "group",
                "group_id": g["id"],
                "id": best_buy["id"],
                "code": f"{len(member_items)}只合并",
                "name": g["name"],
                "color": g.get("color") or "#4F46E5",
                "asset_type": "group",
                "actual_market_value": mv,
                "pending_drip_amount": drip,
                "market_value": calc_val,
                "target_weight": tw,
                "price_cny": best_buy["price_cny"],
                "members": member_items,
                "best_buy_member": best_buy,
                "best_sell_member": best_sell,
            })

        if overlap_assets:
            warnings.append(
                f"检测到以下产品同时属于多个组合，调仓测算已自动去重防重复计入：{', '.join(dict.fromkeys(overlap_assets))}"
            )

    for i in items:
        if i["id"] in grouped_asset_ids:
            continue
        drip = round(float(i.get("pending_drip_total", 0.0) or 0.0), 2)
        calc_val = round(
            float(i.get("effective_market_value", i["market_value"])) if include_drip_budget else i["market_value"],
            2,
        )
        if (i.get("target_weight") or 0) > 0 or calc_val > 0 or i["market_value"] > 0:
            planned.append({
                **i,
                "item_type": "asset",
                "group_id": None,
                "color": None,
                "actual_market_value": i["market_value"],
                "pending_drip_amount": drip,
                "market_value": calc_val,
                "members": [],
            })

    total_mv = sum(i["market_value"] for i in planned)
    total_pending_drip = round(sum(i.get("pending_drip_amount", 0.0) for i in planned), 2)
    for p in planned:
        p["actual_weight"] = round(p["market_value"] / total_mv * 100.0, 2) if total_mv > 0 else 0.0

    raw_target_sum = sum(i["target_weight"] or 0.0 for i in planned)
    actions: list[dict[str, Any]] = []

    if raw_target_sum <= 0:
        return {
            "mode": mode,
            "use_groups": bool(use_groups and groups),
            "include_drip_budget": include_drip_budget,
            "total_pending_drip": total_pending_drip,
            "group_count": len(groups),
            "current_total_value": round(total_mv, 2),
            "post_total_value": round(total_mv + (cash_amount if mode == "cashflow" else 0.0), 2),
            "target_weight_sum": 0.0,
            "estimated_total_fee": 0.0,
            "actions": [],
            "warnings": warnings + ["尚未设置目标仓位权重，请先在资产列表或调仓规划中设置目标占比。"],
        }

    if abs(raw_target_sum - 100.0) > 0.5:
        warnings.append(f"当前目标权重合计为 {raw_target_sum:.1f}%（非 100%），测算时已自动按比例归一化。")

    post_total = total_mv + (cash_amount if mode == "cashflow" else 0.0)
    total_est_fee = 0.0

    # 先计算理想目标差额
    deficits: list[tuple[dict[str, Any], float, float]] = []
    for item in planned:
        norm_target = (item["target_weight"] or 0.0) / raw_target_sum * 100.0
        target_val = post_total * (norm_target / 100.0)
        diff = target_val - item["market_value"]
        deficits.append((item, norm_target, diff))

    def _build_action(item: dict[str, Any], norm_target: float, action_type: str, trade_amt: float) -> dict[str, Any]:
        nonlocal total_est_fee
        is_group = item["item_type"] == "group"
        exec_item = (
            (item["best_buy_member"] if action_type != "sell" else item["best_sell_member"])
            if is_group
            else item
        )

        fee_rate = _estimate_fee_rate(exec_item, action_type) if action_type != "hold" else 0.0
        est_fee = round(trade_amt * fee_rate / 100.0, 2)
        total_est_fee += est_fee

        note_list: list[str] = []
        est_drip_days: int | None = None
        combined_limit_val: float | None = None
        if action_type == "buy":
            if is_group:
                open_members = [m for m in item["members"] if m.get("purchase_status") != "暂停申购"]
                if not open_members:
                    note_list.append("组内产品当前均暂停申购，无法执行")
                    warnings.append(f"合并品种「{item['name']}」内所有基金均暂停申购")
                else:
                    has_unlimited = any(m.get("daily_limit_amount") is None for m in open_members)
                    if not has_unlimited:
                        combined_limit = sum(float(m.get("daily_limit_amount") or 0.0) for m in open_members)
                        combined_limit_val = round(combined_limit, 2)
                        if combined_limit > 0 and trade_amt > combined_limit:
                            est_drip_days = math.ceil(trade_amt / combined_limit)
                            note_list.append(
                                f"组内合计单日限购 ¥{combined_limit:,.0f}，预计需分 {est_drip_days} 个交易日滴灌"
                            )
                            warnings.append(
                                f"合并品种「{item['name']}」建议买入 ¥{trade_amt:,.0f} 超出组内合计单日限购 ¥{combined_limit:,.0f}（需约 {est_drip_days} 个交易日）"
                            )
            else:
                if item.get("purchase_status") == "暂停申购":
                    note_list.append("当前暂停申购，无法执行")
                    warnings.append(f"{item['name']}({item['code']}) 当前暂停申购")
                elif item.get("daily_limit_amount") and trade_amt > item["daily_limit_amount"]:
                    lim = float(item["daily_limit_amount"])
                    combined_limit_val = round(lim, 2)
                    if lim > 0:
                        est_drip_days = math.ceil(trade_amt / lim)
                    note_list.append(
                        f"超出单日限购 ¥{lim:,.0f}，预计需分 {est_drip_days} 个交易日滴灌"
                        if est_drip_days
                        else f"超出单日限购 ¥{lim:,.0f}，建议分多日定投"
                    )
                    warnings.append(
                        f"{item['name']} 建议买入 ¥{trade_amt:,.0f} 超出单日限购 ¥{lim:,.0f}"
                        + (f"（约 {est_drip_days} 个交易日）" if est_drip_days else "")
                    )
                if item.get("premium_rate") is not None and item["premium_rate"] >= 2.0:
                    note_list.append(f"场内高溢价 {item['premium_rate']:.2f}%，注意溢价回落风险")
                    warnings.append(f"{item['name']}({item['code']}) 当前场内溢价率高达 {item['premium_rate']:.2f}%")

        signed_delta = trade_amt if action_type == "buy" else (-trade_amt if action_type == "sell" else 0.0)
        post_val = max(0.0, item["market_value"] + signed_delta)
        post_weight = round(post_val / post_total * 100.0, 2) if post_total > 0 else 0.0
        exec_price = exec_item["price_cny"]
        share_digits = 8 if exec_item.get("asset_type") == "crypto" else 4
        est_shares = round(trade_amt / exec_price, share_digits) if (exec_price > 0 and trade_amt > 0) else 0.0

        member_summaries = [
            {
                "asset_id": m["id"],
                "code": m["code"],
                "name": m["name"],
                "market_value": m["market_value"],
                "pending_drip_amount": m.get("pending_drip_total", 0.0),
                "actual_weight": round(
                    (m["market_value"] + (m.get("pending_drip_total", 0.0) if include_drip_budget else 0.0))
                    / total_mv
                    * 100.0,
                    2,
                )
                if total_mv > 0
                else 0.0,
                "daily_limit_amount": m.get("daily_limit_amount"),
                "purchase_status": m.get("purchase_status"),
            }
            for m in (item.get("members") or [])
        ]

        return {
            "item_type": item["item_type"],
            "group_id": item.get("group_id"),
            "color": item.get("color"),
            "asset_id": exec_item["id"],
            "code": item["code"],
            "name": item["name"],
            "asset_type": item["asset_type"],
            "recommended_member_name": f"{exec_item['name']} ({exec_item['code']})" if is_group else None,
            "members": member_summaries,
            "actual_market_value": item.get("actual_market_value", item["market_value"]),
            "pending_drip_amount": item.get("pending_drip_amount", 0.0),
            "current_value": item["market_value"],
            "current_weight": item["actual_weight"],
            "target_weight": round(norm_target, 2),
            "deviation": round(item["actual_weight"] - norm_target, 2),
            "action": action_type,
            "trade_amount": trade_amt,
            "estimated_shares": est_shares,
            "estimated_fee": est_fee,
            "fee_rate_pct": fee_rate,
            "estimated_drip_days": est_drip_days,
            "daily_limit_combined": combined_limit_val,
            "post_weight": post_weight,
            "price_cny": exec_price,
            "risk_note": "；".join(note_list) if note_list else None,
        }

    if mode == "cashflow":
        pos_deficits = [(it, nt, df) for it, nt, df in deficits if df > 0]
        sum_pos = sum(df for _, _, df in pos_deficits)
        for item, norm_target, diff in deficits:
            buy_amt = 0.0
            if diff > 0 and sum_pos > 0:
                buy_amt = cash_amount * (diff / sum_pos)
            elif sum_pos <= 0:
                buy_amt = cash_amount * (norm_target / 100.0)

            if buy_amt < min_trade_amount:
                action_type = "hold"
                trade_amt = 0.0
            else:
                action_type = "buy"
                trade_amt = round(buy_amt, 2)

            actions.append(_build_action(item, norm_target, action_type, trade_amt))
    else:
        for item, norm_target, diff in deficits:
            if abs(diff) < min_trade_amount:
                action_type = "hold"
                trade_amt = 0.0
            elif diff > 0:
                action_type = "buy"
                trade_amt = round(diff, 2)
            else:
                action_type = "sell"
                trade_amt = round(abs(diff), 2)

            actions.append(_build_action(item, norm_target, action_type, trade_amt))

    actions.sort(key=lambda x: abs(x["deviation"]), reverse=True)
    return {
        "mode": mode,
        "use_groups": bool(use_groups and groups),
        "include_drip_budget": include_drip_budget,
        "total_pending_drip": total_pending_drip,
        "group_count": len(groups),
        "current_total_value": round(total_mv, 2),
        "post_total_value": round(post_total, 2),
        "target_weight_sum": round(raw_target_sum, 2),
        "estimated_total_fee": round(total_est_fee, 2),
        "actions": actions,
        "warnings": warnings,
    }


def _dispatch_to_webhooks(db: Session, title: str, message: str, suggestion: str | None) -> tuple[str, str]:
    channels = db.query(WebhookChannel).filter(WebhookChannel.enabled.is_(True)).all()
    if not channels:
        return "none", "未配置启用的 Webhook 通道"

    md = f"{message}\n\n"
    if suggestion:
        md += f"**操作建议**：{suggestion}\n\n"
    md += f"*触发时间：{datetime.now().strftime('%Y-%m-%d %H:%M:%S')} · 追风灵投*"

    ok_count = 0
    details = []
    for ch in channels:
        ok, info = send_webhook_message(ch, title, md)
        if ok:
            ok_count += 1
        details.append(f"[{ch.name}] {'成功' if ok else '失败: ' + info}")

    status = "sent" if ok_count == len(channels) else ("failed" if ok_count == 0 else "sent")
    return status, " | ".join(details)[:500]


def _evaluate_single_rule_against_items(
    rule: RebalanceRule,
    candidates: list[dict[str, Any]],
    all_items: list[dict[str, Any]],
    force_check: bool = False,
    limit_changes: list[dict[str, Any]] | None = None,
    fee_changes: list[dict[str, Any]] | None = None,
) -> tuple[str | None, str | None, str | None, str, int | None]:
    """评估单条监控规则，返回 (title, message, suggestion, severity, hit_asset_id)."""
    hit_title = None
    hit_msg = None
    hit_suggestion = None
    hit_severity = "warning"
    hit_asset_id = rule.asset_id

    if rule.rule_type == "price_target":
        hits = []
        use_raw = (rule.price_unit or "cny") == "raw"
        for it in candidates:
            price = it["current_price"] if (use_raw and it["asset_type"] == "crypto") else it["price_cny"]
            if not price or price <= 0:
                continue
            unit_sym = "$" if (use_raw and it["asset_type"] == "crypto") else "¥"
            mode = rule.compare_mode or "gte"
            matched = False
            reason = ""
            if mode in ("gte", "gt") and price >= rule.threshold_value:
                matched = True
                reason = f"已达到/涨破目标价 {unit_sym}{rule.threshold_value:,.4g}"
            elif mode in ("lte", "lt") and price <= rule.threshold_value:
                matched = True
                reason = f"已达到/跌破监控价 {unit_sym}{rule.threshold_value:,.4g}"
            elif mode == "outside":
                lo, hi = rule.threshold_min, rule.threshold_max
                if lo is not None and price < lo:
                    matched = True
                    reason = f"已跌破区间下限 {unit_sym}{lo:,.4g}"
                elif hi is not None and price > hi:
                    matched = True
                    reason = f"已突破区间上限 {unit_sym}{hi:,.4g}"
            if matched:
                hits.append((it, price, unit_sym, reason))
        if hits:
            hit_asset_id = hits[0][0]["id"]
            hit_severity = "critical"
            lines = [
                f"- **{it['name']} ({it['code']})**：当前价 **{sym}{p:,.4f}**（{reason}，今日 {it['change_pct']:+.2f}%）"
                for it, p, sym, reason in hits[:5]
            ]
            hit_title = f"价格触发监控预警：{rule.name}"
            hit_msg = "以下产品当前价格已触达预设监控条件：\n" + "\n".join(lines)
            hit_suggestion = rule.custom_note or "请核对最新盘口价格与仓位规划，决定是否执行买入、定投加仓或止盈操作。"

    elif rule.rule_type == "daily_change":
        hits = []
        mode = rule.compare_mode or "lte"
        for it in candidates:
            chg = it.get("estimated_change_pct") if (
                it["asset_type"] == "otc_fund" and it.get("estimated_change_pct") is not None
            ) else (it.get("change_pct") or 0.0)
            matched = False
            reason = ""
            if mode in ("gte", "gt") and chg >= abs(rule.threshold_value):
                matched = True
                reason = f"单日上涨 {chg:+.2f}% ≥ +{abs(rule.threshold_value):.2f}%"
            elif mode in ("lte", "lt") and chg <= -abs(rule.threshold_value):
                matched = True
                reason = f"单日下跌 {chg:+.2f}% ≤ -{abs(rule.threshold_value):.2f}%"
            elif mode == "abs_gt" and abs(chg) >= abs(rule.threshold_value):
                matched = True
                reason = f"单日剧烈波动 {chg:+.2f}%（幅度 ≥ {abs(rule.threshold_value):.2f}%）"
            elif mode == "outside":
                lo, hi = rule.threshold_min, rule.threshold_max
                if lo is not None and chg < lo:
                    matched = True
                    reason = f"单日跌幅 {chg:+.2f}% 低于下限 {lo:+.2f}%"
                elif hi is not None and chg > hi:
                    matched = True
                    reason = f"单日涨幅 {chg:+.2f}% 高于上限 {hi:+.2f}%"
            if matched:
                hits.append((it, chg, reason))
        if hits:
            hits.sort(key=lambda x: abs(x[1]), reverse=True)
            hit_asset_id = hits[0][0]["id"]
            hit_severity = "critical" if abs(hits[0][1]) >= 5.0 else "warning"
            lines = [
                f"- **{it['name']} ({it['code']})**：{'组合市值 ¥' + format(it['market_value'], ',.2f') if it.get('is_group') else '现价 ¥' + format(it['price_cny'], '.4f')}，**{reason}**"
                for it, _, reason in hits[:5]
            ]
            hit_title = f"单日涨跌幅异动提醒：{rule.name}"
            hit_msg = "检测到以下产品触发单日涨跌幅监控条件：\n" + "\n".join(lines)
            hit_suggestion = rule.custom_note or "下跌可结合仓位偏离考虑加仓定投，大涨可结合目标权重评估部分止盈。"

    elif rule.rule_type == "pnl_pct":
        hits = []
        mode = rule.compare_mode or "gte"
        for it in candidates:
            if it.get("cost_basis", 0) <= 0:
                continue
            pnl_pct = it.get("unrealized_pnl_pct", 0.0)
            matched = False
            reason = ""
            if mode in ("gte", "gt") and pnl_pct >= rule.threshold_value:
                matched = True
                reason = f"持仓收益率 {pnl_pct:+.2f}% ≥ 目标 {rule.threshold_value:+.2f}%"
            elif mode in ("lte", "lt") and pnl_pct <= rule.threshold_value:
                matched = True
                reason = f"持仓收益率 {pnl_pct:+.2f}% ≤ 阈值 {rule.threshold_value:+.2f}%"
            elif mode == "outside":
                lo, hi = rule.threshold_min, rule.threshold_max
                if lo is not None and pnl_pct < lo:
                    matched = True
                    reason = f"持仓浮亏 {pnl_pct:+.2f}% 低于下限 {lo:+.2f}%"
                elif hi is not None and pnl_pct > hi:
                    matched = True
                    reason = f"持仓浮盈 {pnl_pct:+.2f}% 超出上限 {hi:+.2f}%"
            if matched:
                hits.append((it, pnl_pct, reason))
        if hits:
            hits.sort(key=lambda x: abs(x[1]), reverse=True)
            hit_asset_id = hits[0][0]["id"]
            hit_severity = "warning"
            lines = [
                f"- **{it['name']} ({it['code']})**：**{reason}**（浮盈亏 ¥{it['unrealized_pnl']:+,.2f}）"
                for it, _, reason in hits[:5]
            ]
            hit_title = f"持仓收益率目标提醒：{rule.name}"
            hit_msg = "以下持仓产品已达到预设收益率监控条件：\n" + "\n".join(lines)
            hit_suggestion = rule.custom_note or "达到止盈目标可分批落袋或调仓至低配资产；达到补仓线可按计划加码摊薄成本。"

    elif rule.rule_type == "valuation_pe":
        hits = []
        mode = rule.compare_mode or "lte"
        for it in candidates:
            pe = it.get("pe_ttm")
            if pe is None or pe <= 0:
                continue
            matched = False
            reason = ""
            if mode in ("lte", "lt") and pe <= rule.threshold_value:
                matched = True
                reason = f"PE(TTM) {pe:.2f} ≤ 低估阈值 {rule.threshold_value:.2f}"
            elif mode in ("gte", "gt") and pe >= rule.threshold_value:
                matched = True
                reason = f"PE(TTM) {pe:.2f} ≥ 高估阈值 {rule.threshold_value:.2f}"
            elif mode == "outside":
                lo, hi = rule.threshold_min, rule.threshold_max
                if lo is not None and pe < lo:
                    matched = True
                    reason = f"PE(TTM) {pe:.2f} 低于区间下限 {lo:.2f}"
                elif hi is not None and pe > hi:
                    matched = True
                    reason = f"PE(TTM) {pe:.2f} 高于区间上限 {hi:.2f}"
            if matched:
                hits.append((it, reason))
        if hits:
            hit_asset_id = hits[0][0]["id"]
            lines = [f"- **{it['name']} ({it['code']})**：**{reason}**（PB {it.get('pb') or '--'}）" for it, reason in hits[:5]]
            hit_title = f"估值区间监控提醒：{rule.name}"
            hit_msg = "以下标的市盈率触发估值监控条件：\n" + "\n".join(lines)
            hit_suggestion = rule.custom_note or "低估区间适合分批定投积累筹码，高估区间注意控制仓位。"

    elif rule.rule_type == "weight_deviation":
        breached = []
        use_drip = getattr(rule, "include_drip_budget", True)
        if use_drip is None:
            use_drip = True
        mode = rule.compare_mode or "abs_deviation"
        drip_tag = " · 已计入待滴灌预算" if use_drip else ""

        if mode in ("sum_gte", "sum_lte"):
            valid_cands = [
                it for it in candidates
                if (it.get("target_weight") or 0.0) > 0
                or (
                    (it.get("effective_weight", it.get("actual_weight") or 0.0) if use_drip else (it.get("actual_weight") or 0.0))
                    > 0
                )
            ]
            if valid_cands:
                total_tw = round(sum(float(it.get("target_weight") or 0.0) for it in valid_cands), 2)
                total_aw = round(
                    sum(
                        float(
                            it.get("effective_weight", it.get("actual_weight") or 0.0)
                            if use_drip
                            else (it.get("actual_weight") or 0.0)
                        )
                        for it in valid_cands
                    ),
                    2,
                )
                total_drip = round(sum(float(it.get("pending_drip_total") or 0.0) for it in valid_cands), 2)
                matched = (
                    total_aw >= rule.threshold_value
                    if mode == "sum_gte"
                    else total_aw <= rule.threshold_value
                )
                if matched:
                    hit_asset_id = valid_cands[0].get("id")
                    excess = total_aw - rule.threshold_value
                    hit_severity = "critical" if abs(excess) >= 5.0 else "warning"
                    detail_lines = [
                        f"- **{it['name']} ({it['code']})**：{'有效' if use_drip and it.get('pending_drip_total', 0) > 0 else '当前'}占比 "
                        f"**{(it.get('effective_weight', it.get('actual_weight') or 0.0) if use_drip else (it.get('actual_weight') or 0.0)):.2f}%**"
                        f"（目标 {it.get('target_weight', 0.0):.2f}%"
                        + (f"，含待滴灌 ¥{it['pending_drip_total']:,.0f}）" if use_drip and it.get("pending_drip_total", 0) > 0 else "）")
                        for it in valid_cands
                    ]
                    if mode == "sum_gte":
                        hit_title = f"合并仓位触及上限预警：{rule.name}"
                        hit_msg = (
                            f"所选 {len(valid_cands)} 个标的合计{'有效' if use_drip and total_drip > 0 else ''}占比 **{total_aw:.2f}%** "
                            f"≥ 上限 **{rule.threshold_value:.2f}%**（目标合计 {total_tw:.2f}%{drip_tag}）：\n"
                            + "\n".join(detail_lines)
                        )
                        default_sug = "合计仓位已超上限，建议优先减持弹性较大或超配更明显的标的，将利润切入低配防守仓或机动仓。"
                    else:
                        hit_title = f"合并仓位触及下限加仓提醒：{rule.name}"
                        hit_msg = (
                            f"所选 {len(valid_cands)} 个标的合计{'有效' if use_drip and total_drip > 0 else ''}占比 **{total_aw:.2f}%** "
                            f"≤ 下限 **{rule.threshold_value:.2f}%**（目标合计 {total_tw:.2f}%{drip_tag}）：\n"
                            + "\n".join(detail_lines)
                        )
                        default_sug = "合计仓位已低于下限，建议优先用增量定投资金回补低配标的。"
                    hit_suggestion = rule.custom_note or default_sug
        else:
            for it in candidates:
                tw = it.get("target_weight") or 0.0
                aw = (
                    it.get("effective_weight", it.get("actual_weight") or 0.0)
                    if use_drip
                    else (it.get("actual_weight") or 0.0)
                )
                if tw <= 0 and aw <= 0:
                    continue
                abs_dev = aw - tw
                if mode == "outside":
                    lo, hi = rule.threshold_min, rule.threshold_max
                    if lo is not None and aw <= lo:
                        breached.append((it, aw, aw - lo, f"触及/跌破下限 ≤ {lo:.2f}%（建议加仓）"))
                    elif hi is not None and aw >= hi:
                        breached.append((it, aw, aw - hi, f"触及/突破上限 ≥ {hi:.2f}%（建议减仓）"))
                elif mode in ("gte", "gt"):
                    hit = aw > rule.threshold_value if mode == "gt" else aw >= rule.threshold_value
                    if hit:
                        breached.append((it, aw, max(0.01, aw - rule.threshold_value), f"触及/突破上限 ≥ {rule.threshold_value:.2f}%（仅控上限止盈）"))
                elif mode in ("lte", "lt"):
                    hit = aw < rule.threshold_value if mode == "lt" else aw <= rule.threshold_value
                    if hit:
                        breached.append((it, aw, min(-0.01, aw - rule.threshold_value), f"触及/跌破下限 ≤ {rule.threshold_value:.2f}%（仅控下限补仓）"))
                elif mode == "rel_deviation" and tw > 0:
                    rel_dev = abs(abs_dev) / tw * 100.0
                    if rel_dev >= rule.threshold_value:
                        breached.append((it, aw, abs_dev, f"相对偏离 {rel_dev:.1f}%"))
                else:
                    if abs(abs_dev) >= rule.threshold_value:
                        breached.append((it, aw, abs_dev, f"绝对偏离 {abs_dev:+.2f}%"))

            if breached:
                breached.sort(key=lambda x: abs(x[2]), reverse=True)
                top_it = breached[0][0]
                hit_asset_id = top_it["id"]
                if mode in ("outside", "gte", "gt", "lte", "lt"):
                    hit_severity = "critical" if abs(breached[0][2]) >= 3.0 else "warning"
                else:
                    hit_severity = "critical" if abs(breached[0][2]) >= rule.threshold_value * 1.5 else "warning"
                lines = [
                    f"- **{it['name']} ({it['code']})**：{'有效占比' if use_drip and it.get('pending_drip_total', 0) > 0 else '当前'} {used_aw:.2f}% vs 目标 {it['target_weight']:.2f}%（{desc}"
                    + (f"，含待滴灌 ¥{it['pending_drip_total']:,.0f}）" if use_drip and it.get("pending_drip_total", 0) > 0 else "）")
                    for it, used_aw, _, desc in breached[:5]
                ]
                if mode == "outside":
                    lo_txt = f"{rule.threshold_min:g}%" if rule.threshold_min is not None else "-∞"
                    hi_txt = f"{rule.threshold_max:g}%" if rule.threshold_max is not None else "+∞"
                    hit_title = f"仓位超出区间触发调仓提醒：{rule.name}"
                    hit_msg = f"共有 {len(breached)} 个资产触发仓位区间阈值（[{lo_txt}, {hi_txt}]{drip_tag}）：\n" + "\n".join(lines)
                elif mode in ("gte", "gt"):
                    hit_title = f"仓位触及上限止盈提醒：{rule.name}"
                    hit_msg = f"共有 {len(breached)} 个资产达到仓位上限（≥ {rule.threshold_value:g}%{drip_tag}）：\n" + "\n".join(lines)
                elif mode in ("lte", "lt"):
                    hit_title = f"仓位触及下限加仓提醒：{rule.name}"
                    hit_msg = f"共有 {len(breached)} 个资产跌破仓位下限（≤ {rule.threshold_value:g}%{drip_tag}）：\n" + "\n".join(lines)
                else:
                    hit_title = f"仓位偏离触发调仓提醒：{rule.name}"
                    hit_msg = f"共有 {len(breached)} 个资产触发仓位偏离阈值（±{rule.threshold_value}%{drip_tag}）：\n" + "\n".join(lines)
                over = [it["name"] for it, _, dev, _ in breached if dev > 0]
                under = [it["name"] for it, _, dev, _ in breached if dev < 0]
                parts = []
                if under:
                    parts.append(f"优先增量定投低配标的：{', '.join(under[:3])}")
                if over:
                    parts.append(f"或适当减持超配标的：{', '.join(over[:3])}")
                hit_suggestion = rule.custom_note or "；".join(parts) or "前往「智能调仓」页面查看详细测算方案。"

    elif rule.rule_type == "etf_premium":
        prem_hits = []
        mode = rule.compare_mode or "gt"
        for it in candidates:
            if it["asset_type"] in ("etf", "gold") and it.get("premium_rate") is not None:
                pr = it["premium_rate"]
                matched = False
                reason = ""
                if mode in ("lt", "lte") and pr <= rule.threshold_value:
                    matched = True
                    reason = f"折价/溢价率 {pr:+.2f}% ≤ 下限 {rule.threshold_value:+.2f}%"
                elif mode == "outside":
                    lo, hi = rule.threshold_min, rule.threshold_max
                    if lo is not None and pr < lo:
                        matched = True
                        reason = f"折价深度 {pr:+.2f}% 超出下限 {lo:+.2f}%"
                    elif hi is not None and pr > hi:
                        matched = True
                        reason = f"高溢价 {pr:+.2f}% 超出上限 {hi:+.2f}%"
                elif mode not in ("lt", "lte", "outside") and pr >= rule.threshold_value:
                    matched = True
                    reason = f"溢价率 {pr:+.2f}% ≥ 上限 +{rule.threshold_value:.2f}%"
                if matched:
                    prem_hits.append((it, pr, reason))
        if prem_hits:
            prem_hits.sort(key=lambda x: abs(x[1]), reverse=True)
            hit_asset_id = prem_hits[0][0]["id"]
            hit_severity = "critical" if abs(prem_hits[0][1]) >= 4.0 else "warning"
            lines = [
                f"- **{it['name']} ({it['code']})**：现价 ¥{it['price_cny']:.3f}，IOPV ¥{it.get('iopv') or 0:.3f}，**{reason}**"
                for it, _, reason in prem_hits[:5]
            ]
            hit_title = f"场内基金溢价率监控预警：{rule.name}"
            hit_msg = "检测到以下场内 ETF/LOF 溢价率超出预设范围：\n" + "\n".join(lines)
            hit_suggestion = rule.custom_note or "高溢价时建议暂停场内追高、改用场外联接或部分止盈；深度折价时可关注套利或低吸机会。"

    elif rule.rule_type == "fund_limit":
        limit_hits = []
        if limit_changes:
            for chg in limit_changes:
                limit_hits.append(
                    f"- **{chg['name']} ({chg['code']})**：申购状态由 `{chg['old_status']}` 变为 `{chg['new_status']}`（限额：{chg['new_limit'] or '不限/暂停'}）"
                )
        else:
            for it in candidates:
                if it["asset_type"] == "otc_fund":
                    if it.get("purchase_status") == "暂停申购":
                        limit_hits.append(f"- **{it['name']} ({it['code']})**：当前处于**暂停申购**状态")
                    elif it.get("daily_limit_amount") is not None and it["daily_limit_amount"] <= rule.threshold_value:
                        limit_hits.append(
                            f"- **{it['name']} ({it['code']})**：单日限购 **¥{it['daily_limit_amount']:,.0f}**（{it.get('daily_limit_note') or '限大额'}）"
                        )
        if limit_hits:
            hit_title = f"场外基金限购预警：{rule.name}"
            hit_msg = "以下关注的场外基金触发限购/暂停申购条件：\n" + "\n".join(limit_hits[:5])
            hit_suggestion = rule.custom_note or "如计划大额加仓，请提前拆分多日定投或切换至同指数替代标的。"

    elif rule.rule_type == "fee_change":
        cand_ids = {c["id"] for c in candidates}
        matched_diffs = [fc for fc in (fee_changes or []) if fc.get("asset_id") in cand_ids]
        if matched_diffs:
            hit_asset_id = matched_diffs[0]["asset_id"]
            hit_severity = "warning"
            lines = [
                f"- **{fc['name']} ({fc['code']})**：{fc['label']}由 **{fc['old_value']:.2f}%** 调整为 **{fc['new_value']:.2f}%**"
                for fc in matched_diffs[:6]
            ]
            hit_title = f"基金费率变动提醒：{rule.name}"
            hit_msg = "检测到以下基金的天天基金优惠申购费或持仓管理/托管费发生变化：\n" + "\n".join(lines)
            hit_suggestion = rule.custom_note or "如申购折扣取消或费率上调，可评估替代标的或调整定投渠道；如管理费下调则为长期利好。"
        elif rule.compare_mode in ("gt", "gte") and rule.threshold_value > 0:
            high_fee = []
            for it in candidates:
                hf = it.get("holding_fee_total")
                pf = it.get("purchase_fee_discount")
                if (hf is not None and hf >= rule.threshold_value) or (pf is not None and pf >= rule.threshold_value):
                    high_fee.append((it, hf, pf))
            if high_fee:
                hit_asset_id = high_fee[0][0]["id"]
                lines = [
                    f"- **{it['name']} ({it['code']})**：年化持仓费 {hf if hf is not None else '--'}% · 折后申购费 {pf if pf is not None else '--'}%"
                    for it, hf, pf in high_fee[:5]
                ]
                hit_title = f"高费率产品预警（≥{rule.threshold_value}%）：{rule.name}"
                hit_msg = "以下产品综合持仓费率或折后申购费率高于预设阈值：\n" + "\n".join(lines)
                hit_suggestion = rule.custom_note or "长期定投建议优先选择低费率 ETF 或 C/联接替代份额。"

    elif rule.rule_type == "price_drop":
        drops = []
        thresh = -abs(rule.threshold_value)
        for it in candidates:
            chg = it.get("estimated_change_pct") if (
                it["asset_type"] == "otc_fund" and it.get("estimated_change_pct") is not None
            ) else (it.get("change_pct") or 0.0)
            if chg <= thresh:
                drops.append((it, chg))
        if drops:
            drops.sort(key=lambda x: x[1])
            hit_asset_id = drops[0][0]["id"]
            lines = [
                f"- **{it['name']} ({it['code']})**：当前跌 **{chg:.2f}%**（{'组合市值 ¥' + format(it['market_value'], ',.2f') if it.get('is_group') else '现价 ¥' + format(it['price_cny'], '.4f')}）"
                for it, chg in drops[:5]
            ]
            hit_title = f"急跌定投加仓机会（跌幅≥{abs(rule.threshold_value)}%）"
            hit_msg = "以下资产单日跌幅触发加仓提醒：\n" + "\n".join(lines)
            hit_suggestion = rule.custom_note or "可结合当前仓位偏离与限购额度，在 14:50 前决定是否手动追加一笔定投。"

    elif rule.rule_type == "periodic" and force_check:
        hit_severity = "info"
        hit_title = f"定期再平衡例行提醒：{rule.name}"
        hit_msg = f"已到达定期再平衡巡检节点（{rule.schedule_desc or '定期巡检'}），当前组合总市值 ¥{sum(i['market_value'] for i in all_items):,.2f}。"
        hit_suggestion = rule.custom_note or "建议核对当前大类占比与目标权重偏离，按增量定投法或存量调仓法微调仓位。"

    return hit_title, hit_msg, hit_suggestion, hit_severity, hit_asset_id


def _group_to_rule_candidate(g: dict[str, Any]) -> dict[str, Any]:
    """将投资组合（合并品种）转为规则引擎可直接评估的候选对象."""
    return {
        "id": None,
        "group_id": g["id"],
        "is_group": True,
        "code": f"{g['member_count']}只合并",
        "name": f"[组合] {g['name']}",
        "asset_type": "group",
        "current_price": 0.0,
        "price_cny": 0.0,
        "change_pct": g.get("daily_pnl_pct", 0.0),
        "estimated_change_pct": None,
        "market_value": g.get("market_value", 0.0),
        "cost_basis": g.get("cost_basis", 0.0),
        "unrealized_pnl": g.get("unrealized_pnl", 0.0),
        "unrealized_pnl_pct": g.get("unrealized_pnl_pct", 0.0),
        "actual_weight": g.get("actual_weight", 0.0),
        "effective_weight": g.get("effective_weight", g.get("actual_weight", 0.0)),
        "pending_drip_total": g.get("pending_drip_total", 0.0),
        "target_weight": g.get("target_weight", 0.0),
        "premium_rate": None,
        "pe_ttm": None,
        "pb": None,
        "purchase_status": None,
        "daily_limit_amount": None,
        "holding_fee_total": None,
        "purchase_fee_discount": None,
    }


def evaluate_rebalance_rules(
    db: Session,
    force_check: bool = False,
    limit_changes: list[dict[str, Any]] | None = None,
    fee_changes: list[dict[str, Any]] | None = None,
    rule_id: int | None = None,
    account_id: int | None = None,
) -> list[dict[str, Any]]:
    """
    巡检所有启用（或指定单条）的监控与调仓规则，支持单产品、多产品、合并品种（投资组合）及多账户隔离，
    触发时写入 AlertLog 并通过 Webhook 推送。
    """
    from app.models.models import Account

    q = db.query(RebalanceRule)
    if rule_id is not None:
        q = q.filter(RebalanceRule.id == rule_id)
    else:
        q = q.filter(RebalanceRule.enabled.is_(True))
    if account_id is not None:
        q = q.filter(RebalanceRule.account_id == account_id)
    rules = q.all()
    if not rules:
        return []

    acc_map = {a.id: a.name for a in db.query(Account).all()}
    multi_acc = len(acc_map) > 1
    now = datetime.now()
    triggered_alerts: list[dict[str, Any]] = []

    # 按账户分组缓存资产与投资组合，确保不同账户规则只评估自身账户的持仓
    cache_by_acc: dict[int, tuple[list[dict[str, Any]], list[dict[str, Any]]]] = {}

    def _get_acc_data(acc_id: int) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        if acc_id not in cache_by_acc:
            acc_items = enrich_assets(db, account_id=acc_id)
            acc_groups = enrich_groups(db, acc_items, account_id=acc_id)
            cache_by_acc[acc_id] = (acc_items, acc_groups)
        return cache_by_acc[acc_id]

    member_level_rule_types = {"price_target", "etf_premium", "fund_limit", "fee_change", "valuation_pe"}

    for rule in rules:
        if not force_check and rule.last_triggered_at:
            if now - rule.last_triggered_at < timedelta(hours=rule.cooldown_hours or 24):
                continue

        rule_acc_id = rule.account_id or 1
        items, groups = _get_acc_data(rule_acc_id)
        item_by_id = {i["id"]: i for i in items}
        group_by_id = {g["id"]: g for g in groups}
        group_cand_by_id = {g["id"]: _group_to_rule_candidate(g) for g in groups}

        grouped_asset_ids: set[int] = set()
        for g in groups:
            grouped_asset_ids.update(g.get("asset_ids") or [])

        t_asset_ids: list[int] = list(rule.target_asset_ids or [])
        if not t_asset_ids and rule.asset_id:
            t_asset_ids = [rule.asset_id]
        t_group_ids: list[int] = list(rule.target_group_ids or [])

        if t_asset_ids or t_group_ids:
            candidates: list[dict[str, Any]] = []
            seen_asset_ids: set[int] = set()
            for gid in t_group_ids:
                g = group_by_id.get(gid)
                if not g:
                    continue
                if rule.rule_type in member_level_rule_types:
                    for mid in g.get("asset_ids") or []:
                        if mid in item_by_id and mid not in seen_asset_ids:
                            candidates.append(item_by_id[mid])
                            seen_asset_ids.add(mid)
                else:
                    candidates.append(group_cand_by_id[gid])
            for aid in t_asset_ids:
                if aid in item_by_id and aid not in seen_asset_ids:
                    candidates.append(item_by_id[aid])
                    seen_asset_ids.add(aid)
        else:
            if rule.rule_type == "weight_deviation" and groups:
                candidates = [group_cand_by_id[g["id"]] for g in groups] + [
                    it for it in items if it["id"] not in grouped_asset_ids
                ]
            else:
                candidates = items

        hit_title, hit_msg, hit_suggestion, hit_severity, hit_asset_id = _evaluate_single_rule_against_items(
            rule, candidates, items, force_check=force_check, limit_changes=limit_changes, fee_changes=fee_changes
        )

        if hit_title and hit_msg:
            if multi_acc and rule_acc_id in acc_map:
                hit_title = f"[{acc_map[rule_acc_id]}] {hit_title}"
            wh_status, wh_detail = _dispatch_to_webhooks(db, hit_title, hit_msg, hit_suggestion)
            alert = AlertLog(
                account_id=rule_acc_id,
                rule_id=rule.id,
                asset_id=hit_asset_id,
                severity=hit_severity,
                title=hit_title,
                message=hit_msg,
                suggestion=hit_suggestion,
                webhook_status=wh_status,
                webhook_detail=wh_detail,
                is_read=False,
            )
            rule.last_triggered_at = now
            db.add(alert)
            db.add(rule)
            db.flush()
            triggered_alerts.append({
                "id": alert.id,
                "title": alert.title,
                "severity": alert.severity,
                "webhook_status": alert.webhook_status,
                "message": alert.message,
                "suggestion": alert.suggestion,
            })

    db.commit()
    return triggered_alerts
