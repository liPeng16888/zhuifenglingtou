from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.models.models import AlertLog, Asset, Transaction
from app.services.rebalance import _dispatch_to_webhooks

WEEKDAY_CN = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]


def _estimate_dca_fee_rate(asset: Asset) -> float:
    """获取定投买入适用的费率（%，尊重场外基金锁定费率与天天基金最新折后费率）."""
    if asset.asset_type == "otc_fund":
        return asset.purchase_fee_discount if asset.purchase_fee_discount is not None else 0.15
    if asset.asset_type in ("etf", "stock"):
        return asset.trade_commission_rate if asset.trade_commission_rate is not None else 0.01
    return asset.spread_rate if asset.spread_rate is not None else 0.10


def get_effective_schedules(asset: Asset) -> list[dict[str, Any]]:
    """
    返回当前资产有效的「金额 + 日期」定投计划列表。
    优先使用 dca_schedules；若为空则自动兼容旧字段 (dca_frequency + dca_amount)。
    """
    raw = asset.dca_schedules
    if isinstance(raw, list) and len(raw) > 0:
        valid = []
        for item in raw:
            amt = float(item.get("amount") or 0)
            freq = str(item.get("frequency") or "")
            if amt > 0 and freq in ("daily", "weekly", "biweekly", "monthly"):
                valid.append({
                    "frequency": freq,
                    "day": item.get("day"),
                    "amount": round(amt, 2),
                })
        if valid:
            return valid

    if asset.dca_amount and asset.dca_amount > 0 and (asset.dca_frequency or "none") not in ("none", "custom"):
        freq = asset.dca_frequency
        day = None
        if freq in ("weekly", "biweekly"):
            day = asset.dca_day_of_week if asset.dca_day_of_week is not None else 3
        elif freq == "monthly":
            day = asset.dca_day_of_month if asset.dca_day_of_month is not None else 15
        return [{"frequency": freq, "day": day, "amount": round(float(asset.dca_amount), 2)}]
    return []


def _is_schedule_item_due(
    item: dict[str, Any],
    is_crypto: bool,
    target_date: date,
    last_run: date | None,
) -> bool:
    if not is_crypto and target_date.weekday() >= 5:
        return False
    freq = item["frequency"]
    day = item.get("day")

    if freq == "daily":
        return True
    if freq == "weekly":
        wd = int(day) if day is not None else 3
        if not is_crypto and wd >= 5:
            wd = 0
        return target_date.weekday() == wd
    if freq == "biweekly":
        wd = int(day) if day is not None else 3
        if not is_crypto and wd >= 5:
            wd = 0
        if target_date.weekday() != wd:
            return False
        if last_run is None:
            return True
        return (target_date - last_run).days >= 13
    if freq == "monthly":
        dom = int(day) if day is not None else 15
        dom = max(1, min(28, dom))
        # 精确命中当日，或如果计划日恰逢周六/周日则顺延至周一执行
        planned_dt = date(target_date.year, target_date.month, dom)
        if not is_crypto:
            while planned_dt.weekday() >= 5:
                planned_dt += timedelta(days=1)
        return target_date == planned_dt
    return False


def get_due_amount_on_date(asset: Asset, target_date: date) -> float:
    """返回资产在 target_date 到期应定投的总金额（支持多条金额+日期组合叠加）."""
    if not asset.auto_dca_enabled:
        return 0.0
    if asset.last_auto_dca_date == target_date:
        return 0.0
    schedules = get_effective_schedules(asset)
    if not schedules:
        return 0.0
    is_crypto = asset.asset_type == "crypto"
    total = 0.0
    for item in schedules:
        if _is_schedule_item_due(item, is_crypto, target_date, asset.last_auto_dca_date):
            total += float(item["amount"])
    return round(total, 2)


def is_dca_due_on_date(asset: Asset, target_date: date) -> bool:
    """判断某个开启了自动定投的资产在 target_date 是否应执行定投记账."""
    return get_due_amount_on_date(asset, target_date) > 0


def compute_dca_progress(
    asset: Asset,
    asset_txs: list[Transaction],
    today: date | None = None,
) -> dict[str, Any]:
    """
    计算天天基金风格的完整定投计划进度：
    - 衔接外部平台已有期数 (dca_initial_periods) 与已累计投入 (dca_initial_invested)
    - 叠加站内 dca 流水笔数与金额
    - 计算满额/满期暂停剩余进度
    - 推算下一次扣款日期、星期与金额
    """
    ref_today = today or date.today()
    dca_txs = [t for t in asset_txs if t.tx_type == "dca"]
    total_periods = int(asset.dca_initial_periods or 0) + len(dca_txs)
    total_invested = round(float(asset.dca_initial_invested or 0.0) + sum(t.amount for t in dca_txs), 2)

    stop_mode = asset.dca_stop_mode or "none"
    stop_val = asset.dca_stop_value
    remaining_amount: float | None = None
    remaining_periods: int | None = None
    is_completed = False

    if stop_mode == "amount" and stop_val is not None and stop_val > 0:
        remaining_amount = round(max(0.0, float(stop_val) - total_invested), 2)
        is_completed = remaining_amount <= 0.01
    elif stop_mode == "periods" and stop_val is not None and stop_val > 0:
        remaining_periods = max(0, int(stop_val) - total_periods)
        is_completed = remaining_periods <= 0

    schedules = get_effective_schedules(asset)
    next_run: dict[str, Any] | None = None
    if schedules and not is_completed:
        is_crypto = asset.asset_type == "crypto"
        # 若今日已自动记账或已经过了收盘时间（非加密15:00后），从明天开始推算下次扣款
        now_hour = datetime.now().hour
        start_offset = 1 if (asset.last_auto_dca_date == ref_today or (not is_crypto and now_hour >= 15)) else 0
        for offset in range(start_offset, 38):
            cand = ref_today + timedelta(days=offset)
            amt_sum = 0.0
            for item in schedules:
                if _is_schedule_item_due(item, is_crypto, cand, asset.last_auto_dca_date):
                    amt_sum += float(item["amount"])
            if amt_sum > 0:
                if remaining_amount is not None:
                    amt_sum = min(amt_sum, remaining_amount)
                next_run = {
                    "date": cand.isoformat(),
                    "short_date": cand.strftime("%m-%d"),
                    "weekday": WEEKDAY_CN[cand.weekday()],
                    "amount": round(amt_sum, 2),
                }
                break

    return {
        "dca_total_periods": total_periods,
        "dca_total_invested": total_invested,
        "dca_remaining_amount": remaining_amount,
        "dca_remaining_periods": remaining_periods,
        "dca_is_completed": is_completed,
        "dca_next_run": next_run,
    }


def estimate_monthly_dca_budget(asset: Asset) -> float:
    """估算单只资产按组合计划的月度定投预算."""
    schedules = get_effective_schedules(asset)
    if not schedules:
        return 0.0
    daily_mult = 30.0 if asset.asset_type == "crypto" else 21.7
    mult_map = {"daily": daily_mult, "weekly": 4.33, "biweekly": 2.16, "monthly": 1.0}
    return round(sum(float(s["amount"]) * mult_map.get(s["frequency"], 0.0) for s in schedules), 2)


def execute_auto_dca(
    db: Session,
    asset_types: list[str] | None = None,
    target_date: date | None = None,
    notify_webhook: bool = True,
    force_asset_id: int | None = None,
) -> dict[str, Any]:
    """
    执行到期自动定投记账：
    - 支持多条「金额 + 日期」组合计划；
    - 校验交易日/周末、幂等防重、场外暂停申购与单日限购；
    - 校验满额/满期自动暂停上限，满额最后一期自动按剩余额度封顶并推送完成通知；
    - 自动套用优惠申购费率/佣金写入流水并发送 Webhook 确认回执。
    """
    today = target_date or date.today()
    now = datetime.now()

    q = db.query(Asset)
    if force_asset_id is not None:
        q = q.filter(Asset.id == force_asset_id)
    else:
        q = q.filter(Asset.auto_dca_enabled.is_(True))
        if asset_types:
            q = q.filter(Asset.asset_type.in_(asset_types))
    candidates = q.all()

    recorded: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []

    for asset in candidates:
        asset_txs = db.query(Transaction).filter(Transaction.asset_id == asset.id).all()
        progress = compute_dca_progress(asset, asset_txs, today=today)

        # 检查是否已达满额/满期暂停上限
        if progress["dca_is_completed"]:
            asset.auto_dca_enabled = False
            db.add(asset)
            skipped.append({
                "code": asset.code,
                "name": asset.name,
                "reason": (
                    f"定投已满 ¥{asset.dca_stop_value:,.2f}（累计 ¥{progress['dca_total_invested']:,.2f}），已自动暂停"
                    if asset.dca_stop_mode == "amount"
                    else f"定投已满 {int(asset.dca_stop_value or 0)} 期（累计 {progress['dca_total_periods']} 期），已自动暂停"
                ),
            })
            continue

        if force_asset_id is None:
            due_amount = get_due_amount_on_date(asset, today)
            if due_amount <= 0:
                continue
        else:
            schedules = get_effective_schedules(asset)
            due_amount = float(schedules[0]["amount"]) if schedules else float(asset.dca_amount or 0)
            if due_amount <= 0:
                skipped.append({"code": asset.code, "name": asset.name, "reason": "未设置每期定投金额"})
                continue

        # 若设置了满额暂停且剩余不足整期，最后一期按剩余额度封顶（与天天基金一致）
        if progress["dca_remaining_amount"] is not None and due_amount > progress["dca_remaining_amount"]:
            due_amount = round(progress["dca_remaining_amount"], 2)

        price = asset.price_cny or asset.current_price
        if not price or price <= 0:
            skipped.append({"code": asset.code, "name": asset.name, "reason": "缺少有效实时价格/净值"})
            continue

        # 场外基金限购 / 暂停申购保护检查
        if asset.asset_type == "otc_fund":
            if asset.purchase_status == "暂停申购" or asset.daily_limit_amount == 0:
                skipped.append({
                    "code": asset.code,
                    "name": asset.name,
                    "reason": "今日暂停申购，已跳过自动定投",
                })
                continue
            if asset.daily_limit_amount is not None and due_amount > asset.daily_limit_amount:
                skipped.append({
                    "code": asset.code,
                    "name": asset.name,
                    "reason": f"计划定投 ¥{due_amount:,.0f} 超出单日限购 ¥{asset.daily_limit_amount:,.0f}，已跳过避免偏差",
                })
                continue

        fee_rate = _estimate_dca_fee_rate(asset)
        fee = round(due_amount * fee_rate / 100.0, 2)
        net_amount = max(0.0, due_amount - fee)
        shares = round((net_amount if asset.asset_type == "otc_fund" else due_amount) / price, 6)
        next_period_num = progress["dca_total_periods"] + 1

        tx = Transaction(
            asset_id=asset.id,
            tx_type="dca",
            tx_date=now,
            shares=shares,
            price=round(price, 4),
            amount=round(due_amount, 2),
            fee=fee,
            note=f"自动定投 第{next_period_num}期 (费率 {fee_rate}%)",
        )
        asset.last_auto_dca_date = today
        asset.is_holding = True

        # 检查本次记账后是否正好圆满达成暂停条件
        new_invested = round(progress["dca_total_invested"] + due_amount, 2)
        just_completed = False
        if asset.dca_stop_mode == "amount" and asset.dca_stop_value and new_invested >= asset.dca_stop_value - 0.01:
            asset.auto_dca_enabled = False
            just_completed = True
        elif asset.dca_stop_mode == "periods" and asset.dca_stop_value and next_period_num >= int(asset.dca_stop_value):
            asset.auto_dca_enabled = False
            just_completed = True

        db.add(tx)
        db.add(asset)
        recorded.append({
            "asset_id": asset.id,
            "code": asset.code,
            "name": asset.name,
            "amount": round(due_amount, 2),
            "price": round(price, 4),
            "shares": shares,
            "fee": fee,
            "fee_rate": fee_rate,
            "period_num": next_period_num,
            "just_completed": just_completed,
        })

    if recorded or skipped:
        lines = []
        if recorded:
            total_amt = sum(r["amount"] for r in recorded)
            total_fee = sum(r["fee"] for r in recorded)
            lines.append(f"已完成 **{len(recorded)}** 笔自动定投记账（合计 **¥{total_amt:,.2f}**，预估费 ¥{total_fee:.2f}）：")
            for r in recorded:
                extra = " · 🎉 已达成目标自动暂停" if r["just_completed"] else ""
                lines.append(
                    f"- **{r['name']} ({r['code']})** 第 {r['period_num']} 期：定投 **¥{r['amount']:,.2f}** @ ¥{r['price']:.4f}（约 {r['shares']:.4f} 份，费 ¥{r['fee']:.2f}）{extra}"
                )
        if skipped:
            lines.append("\n以下标的本次自动定投已跳过/暂停：")
            for s in skipped:
                lines.append(f"- **{s['name']} ({s['code']})**：{s['reason']}")

        title = (
            f"自动定投记账回执：{len(recorded)} 笔已入账"
            if recorded
            else f"自动定投暂停/跳过提醒：{len(skipped)} 只标的"
        )
        msg = "\n".join(lines)
        suggestion = "如实际扣款状态或成交净值与系统自动记录略有差异，可在「定投流水」中一键微调或撤销。"

        wh_status, wh_detail = ("none", "未开启通知")
        if notify_webhook:
            wh_status, wh_detail = _dispatch_to_webhooks(db, title, msg, suggestion)

        db.add(
            AlertLog(
                severity="warning" if (skipped and not recorded) else "info",
                title=title,
                message=msg,
                suggestion=suggestion,
                webhook_status=wh_status,
                webhook_detail=wh_detail,
                is_read=False,
            )
        )

    db.commit()
    return {
        "date": today.isoformat(),
        "recorded_count": len(recorded),
        "skipped_count": len(skipped),
        "recorded": recorded,
        "skipped": skipped,
    }


def apply_initial_holdings(db: Session, items: list[dict[str, Any]]) -> dict[str, Any]:
    """
    期初持仓快捷录入 / 校准：
    支持按「当前市值 + 持有收益(元)」、「当前市值 + 收益率(%)」、「份额 + 成本价」三种方式直接写入，
    自动反算准确份额与成本价，使系统显示的市值与收益率与外部平台 100% 一致。
    """
    applied: list[dict[str, Any]] = []
    default_init_dt = datetime.now() - timedelta(days=30)

    for raw in items:
        asset = db.query(Asset).filter(Asset.id == raw["asset_id"]).first()
        if not asset:
            raise ValueError(f"未找到 ID={raw['asset_id']} 对应的产品")

        mode = raw.get("input_mode", "mv_profit")
        cur_price = asset.price_cny or asset.current_price
        if mode in ("mv_profit", "mv_return_pct") and (not cur_price or cur_price <= 0):
            raise ValueError(f"产品 {asset.name}({asset.code}) 暂无有效最新价，请先同步行情后再按市值录入")

        if mode == "mv_profit":
            mv = float(raw.get("current_value") or 0)
            profit = float(raw.get("profit_amount") or 0)
            if mv <= 0:
                raise ValueError(f"{asset.name} 的当前持仓市值必须大于 0")
            cost_basis = mv - profit
            if cost_basis <= 0:
                raise ValueError(f"{asset.name} 的反算本金（市值 - 收益）必须大于 0，请核对输入")
            shares = mv / cur_price
            avg_cost = cost_basis / shares
        elif mode == "mv_return_pct":
            mv = float(raw.get("current_value") or 0)
            ret_pct = float(raw.get("return_pct") or 0)
            if mv <= 0:
                raise ValueError(f"{asset.name} 的当前持仓市值必须大于 0")
            if ret_pct <= -99.9:
                raise ValueError(f"{asset.name} 的收益率不能低于 -99.9%")
            cost_basis = mv / (1.0 + ret_pct / 100.0)
            shares = mv / cur_price
            avg_cost = cost_basis / shares
        else:  # shares_cost
            shares = float(raw.get("shares") or 0)
            avg_cost = float(raw.get("avg_cost") or 0)
            if shares <= 0 or avg_cost <= 0:
                raise ValueError(f"{asset.name} 的持有份额与成本价均必须大于 0")
            cost_basis = shares * avg_cost

        if raw.get("replace_existing", True):
            db.query(Transaction).filter(Transaction.asset_id == asset.id).delete()

        tx_date = raw.get("init_date") or default_init_dt
        note = raw.get("note") or "期初持仓快捷导入"
        db.add(
            Transaction(
                asset_id=asset.id,
                tx_type="buy",
                tx_date=tx_date,
                shares=round(shares, 6),
                price=round(avg_cost, 6),
                amount=round(cost_basis, 2),
                fee=0.0,
                note=note,
            )
        )
        asset.is_holding = True
        db.add(asset)
        applied.append({
            "asset_id": asset.id,
            "code": asset.code,
            "name": asset.name,
            "shares": round(shares, 6),
            "avg_cost": round(avg_cost, 4),
            "cost_basis": round(cost_basis, 2),
            "market_value": round(shares * (cur_price or avg_cost), 2),
        })

    db.commit()
    return {"count": len(applied), "items": applied}
