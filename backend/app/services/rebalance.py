from datetime import datetime, timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.models.models import AlertLog, Asset, RebalanceRule, WebhookChannel
from app.services.portfolio import enrich_assets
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
    if atype in ("gold", "crypto"):
        return item.get("spread_rate") if item.get("spread_rate") is not None else 0.10
    return 0.05


def calculate_rebalance_plan(
    db: Session,
    mode: str = "cashflow",
    cash_amount: float = 5000.0,
    min_trade_amount: float = 100.0,
) -> dict[str, Any]:
    """
    测算调仓方案：
    - mode == 'full': 存量再平衡（卖出超配 + 买入低配）
    - mode == 'cashflow': 现金流增量再平衡（仅用新增定投资金买低配，免卖出手续费）
    """
    items = enrich_assets(db)
    planned = [i for i in items if (i.get("target_weight") or 0) > 0 or i["market_value"] > 0]
    total_mv = sum(i["market_value"] for i in planned)
    raw_target_sum = sum(i["target_weight"] or 0.0 for i in planned)

    actions: list[dict[str, Any]] = []
    warnings: list[str] = []

    if raw_target_sum <= 0:
        return {
            "mode": mode,
            "current_total_value": round(total_mv, 2),
            "post_total_value": round(total_mv + (cash_amount if mode == "cashflow" else 0.0), 2),
            "target_weight_sum": 0.0,
            "estimated_total_fee": 0.0,
            "actions": [],
            "warnings": ["尚未设置目标仓位权重，请先在资产列表或调仓规划中设置目标占比。"],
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

            fee_rate = _estimate_fee_rate(item, "buy") if action_type == "buy" else 0.0
            est_fee = round(trade_amt * fee_rate / 100.0, 2)
            total_est_fee += est_fee

            # 检查限购与溢价风险提示
            note_list = []
            if action_type == "buy":
                if item.get("purchase_status") == "暂停申购":
                    note_list.append("当前暂停申购，无法执行")
                    warnings.append(f"{item['name']}({item['code']}) 当前暂停申购")
                elif item.get("daily_limit_amount") and trade_amt > item["daily_limit_amount"]:
                    note_list.append(f"超出单日限购 ¥{item['daily_limit_amount']:,.0f}，建议分多日定投")
                    warnings.append(f"{item['name']} 建议买入 ¥{trade_amt:,.0f} 超出单日限购 ¥{item['daily_limit_amount']:,.0f}")
                if item.get("premium_rate") is not None and item["premium_rate"] >= 2.0:
                    note_list.append(f"场内高溢价 {item['premium_rate']:.2f}%，注意溢价回落风险")
                    warnings.append(f"{item['name']}({item['code']}) 当前场内溢价率高达 {item['premium_rate']:.2f}%")

            post_val = item["market_value"] + trade_amt
            post_weight = round(post_val / post_total * 100.0, 2) if post_total > 0 else 0.0
            est_shares = round(trade_amt / item["price_cny"], 4) if (item["price_cny"] > 0 and trade_amt > 0) else 0.0

            actions.append({
                "asset_id": item["id"],
                "code": item["code"],
                "name": item["name"],
                "asset_type": item["asset_type"],
                "current_value": item["market_value"],
                "current_weight": item["actual_weight"],
                "target_weight": round(norm_target, 2),
                "deviation": round(item["actual_weight"] - norm_target, 2),
                "action": action_type,
                "trade_amount": trade_amt,
                "estimated_shares": est_shares,
                "estimated_fee": est_fee,
                "fee_rate_pct": fee_rate,
                "post_weight": post_weight,
                "price_cny": item["price_cny"],
                "risk_note": "；".join(note_list) if note_list else None,
            })
    else:
        # 存量卖高买低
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

            fee_rate = _estimate_fee_rate(item, action_type) if action_type != "hold" else 0.0
            est_fee = round(trade_amt * fee_rate / 100.0, 2)
            total_est_fee += est_fee

            note_list = []
            if action_type == "buy":
                if item.get("purchase_status") == "暂停申购":
                    note_list.append("当前暂停申购")
                    warnings.append(f"{item['name']} 当前暂停申购")
                elif item.get("daily_limit_amount") and trade_amt > item["daily_limit_amount"]:
                    note_list.append(f"超出单日限购 ¥{item['daily_limit_amount']:,.0f}")
                    warnings.append(f"{item['name']} 建议买入超出单日限购")
                if item.get("premium_rate") is not None and item["premium_rate"] >= 2.0:
                    note_list.append(f"高溢价 {item['premium_rate']:.2f}%")

            signed_delta = trade_amt if action_type == "buy" else (-trade_amt if action_type == "sell" else 0.0)
            post_val = max(0.0, item["market_value"] + signed_delta)
            post_weight = round(post_val / post_total * 100.0, 2) if post_total > 0 else 0.0
            est_shares = round(trade_amt / item["price_cny"], 4) if (item["price_cny"] > 0 and trade_amt > 0) else 0.0

            actions.append({
                "asset_id": item["id"],
                "code": item["code"],
                "name": item["name"],
                "asset_type": item["asset_type"],
                "current_value": item["market_value"],
                "current_weight": item["actual_weight"],
                "target_weight": round(norm_target, 2),
                "deviation": round(item["actual_weight"] - norm_target, 2),
                "action": action_type,
                "trade_amount": trade_amt,
                "estimated_shares": est_shares,
                "estimated_fee": est_fee,
                "fee_rate_pct": fee_rate,
                "post_weight": post_weight,
                "price_cny": item["price_cny"],
                "risk_note": "；".join(note_list) if note_list else None,
            })

    actions.sort(key=lambda x: abs(x["deviation"]), reverse=True)
    return {
        "mode": mode,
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
                f"- **{it['name']} ({it['code']})**：现价 ¥{it['price_cny']:.4f}，**{reason}**"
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
        for it in candidates:
            tw = it.get("target_weight") or 0.0
            aw = it.get("actual_weight") or 0.0
            if tw <= 0 and aw <= 0:
                continue
            abs_dev = aw - tw
            if rule.compare_mode == "rel_deviation" and tw > 0:
                rel_dev = abs(abs_dev) / tw * 100.0
                if rel_dev >= rule.threshold_value:
                    breached.append((it, abs_dev, f"相对偏离 {rel_dev:.1f}%"))
            else:
                if abs(abs_dev) >= rule.threshold_value:
                    breached.append((it, abs_dev, f"绝对偏离 {abs_dev:+.2f}%"))
        if breached:
            breached.sort(key=lambda x: abs(x[1]), reverse=True)
            top_it = breached[0][0]
            hit_asset_id = top_it["id"]
            hit_severity = "critical" if abs(breached[0][1]) >= rule.threshold_value * 1.5 else "warning"
            lines = [
                f"- **{it['name']} ({it['code']})**：当前 {it['actual_weight']:.2f}% vs 目标 {it['target_weight']:.2f}%（{desc}）"
                for it, _, desc in breached[:5]
            ]
            hit_title = f"仓位偏离触发调仓提醒：{rule.name}"
            hit_msg = f"共有 {len(breached)} 个资产触发仓位偏离阈值（±{rule.threshold_value}%）：\n" + "\n".join(lines)
            over = [it["name"] for it, dev, _ in breached if dev > 0]
            under = [it["name"] for it, dev, _ in breached if dev < 0]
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
                f"- **{it['name']} ({it['code']})**：当前跌 **{chg:.2f}%**（现价 ¥{it['price_cny']:.4f}）"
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


def evaluate_rebalance_rules(
    db: Session,
    force_check: bool = False,
    limit_changes: list[dict[str, Any]] | None = None,
    fee_changes: list[dict[str, Any]] | None = None,
    rule_id: int | None = None,
) -> list[dict[str, Any]]:
    """
    巡检所有启用（或指定单条）的监控与调仓规则，触发时写入 AlertLog 并通过 Webhook 推送。
    """
    q = db.query(RebalanceRule)
    if rule_id is not None:
        q = q.filter(RebalanceRule.id == rule_id)
    else:
        q = q.filter(RebalanceRule.enabled.is_(True))
    rules = q.all()
    if not rules:
        return []

    items = enrich_assets(db)
    item_by_id = {i["id"]: i for i in items}
    now = datetime.now()
    triggered_alerts: list[dict[str, Any]] = []

    for rule in rules:
        if not force_check and rule.last_triggered_at:
            if now - rule.last_triggered_at < timedelta(hours=rule.cooldown_hours or 24):
                continue

        candidates = [item_by_id[rule.asset_id]] if (rule.asset_id and rule.asset_id in item_by_id) else items
        hit_title, hit_msg, hit_suggestion, hit_severity, hit_asset_id = _evaluate_single_rule_against_items(
            rule, candidates, items, force_check=force_check, limit_changes=limit_changes, fee_changes=fee_changes
        )

        if hit_title and hit_msg:
            wh_status, wh_detail = _dispatch_to_webhooks(db, hit_title, hit_msg, hit_suggestion)
            alert = AlertLog(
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
