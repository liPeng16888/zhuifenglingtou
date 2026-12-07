from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.models.models import AlertLog, Asset, Transaction
from app.services.rebalance import _dispatch_to_webhooks

WEEKDAY_CN = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]


def _estimate_dca_fee_rate(asset: Asset) -> float:
    """获取定投买入适用的费率（%，尊重场外基金锁定费率与天天基金最新折后费率）."""
    if asset.asset_type == "cash":
        return 0.0
    if asset.asset_type == "otc_fund":
        return asset.purchase_fee_discount if asset.purchase_fee_discount is not None else 0.15
    if asset.asset_type in ("etf", "stock"):
        return asset.trade_commission_rate if asset.trade_commission_rate is not None else 0.01
    return asset.spread_rate if asset.spread_rate is not None else 0.10


def _compute_funding_balance(db: Session, funding_asset: Asset) -> float:
    """实时计算扣款资金源（如活期宝）的当前可用人民币余额."""
    txs = db.query(Transaction).filter(Transaction.asset_id == funding_asset.id).all()
    net_shares = 0.0
    for tx in txs:
        if (tx.status or "confirmed") == "pending":
            continue
        if tx.tx_type in ("buy", "dca", "rebalance_buy"):
            net_shares += float(tx.shares or 0.0)
        elif tx.tx_type in ("sell", "rebalance_sell"):
            net_shares = max(0.0, net_shares - float(tx.shares or 0.0))
    unit_price = funding_asset.price_cny if (funding_asset.price_cny and funding_asset.price_cny > 0) else 1.0
    return round(max(0.0, net_shares * unit_price), 2)


def apply_funding_cashflow(
    db: Session,
    funding_asset_id: int | None,
    target_asset: Asset,
    amount: float,
    direction: str = "debit",
    tx_date: datetime | None = None,
    note_prefix: str = "自动定投扣款",
) -> dict[str, Any] | None:
    """
    资金源联动记账（如从「天天基金活期宝」自动扣款，或卖出净回款转入活期宝）：
    - direction == "debit": 从资金源扣款（记一笔 sell 流水，最多扣至 ¥0，不产生负余额）
    - direction == "credit": 资金回款入资金源（记一笔 buy 流水）
    """
    if not funding_asset_id or funding_asset_id == target_asset.id or amount <= 0:
        return None
    funding_asset = (
        db.query(Asset)
        .filter(Asset.id == funding_asset_id, Asset.account_id == target_asset.account_id)
        .first()
    )
    if not funding_asset:
        return None

    when = tx_date or datetime.now()
    unit_price = funding_asset.price_cny if (funding_asset.price_cny and funding_asset.price_cny > 0) else 1.0
    amt = round(float(amount), 2)

    if direction == "debit":
        balance = _compute_funding_balance(db, funding_asset)
        deduct = round(min(balance, amt), 2)
        shortfall = round(max(0.0, amt - deduct), 2)
        remaining = round(max(0.0, balance - deduct), 2)
        if deduct > 0:
            note_txt = f"{note_prefix}：{target_asset.name} ({target_asset.code})"
            if shortfall > 0:
                note_txt += f"（余额不足，实扣 ¥{deduct:,.2f}，缺口 ¥{shortfall:,.2f}）"
            db.add(
                Transaction(
                    asset_id=funding_asset.id,
                    tx_type="sell",
                    tx_date=when,
                    shares=round(deduct / unit_price, 6),
                    price=unit_price,
                    amount=deduct,
                    fee=0.0,
                    status="confirmed",
                    note=note_txt,
                )
            )
            db.flush()
        return {
            "funding_asset_id": funding_asset.id,
            "funding_name": funding_asset.name,
            "direction": "debit",
            "requested": amt,
            "deducted": deduct,
            "shortfall": shortfall,
            "remaining": remaining,
            "insufficient": shortfall > 0,
        }

    # credit: 卖出回款自动转入活期宝
    db.add(
        Transaction(
            asset_id=funding_asset.id,
            tx_type="buy",
            tx_date=when,
            shares=round(amt / unit_price, 6),
            price=unit_price,
            amount=amt,
            fee=0.0,
            status="confirmed",
            note=f"{note_prefix}：{target_asset.name} ({target_asset.code})",
        )
    )
    funding_asset.is_holding = True
    db.add(funding_asset)
    db.flush()
    remaining = _compute_funding_balance(db, funding_asset)
    return {
        "funding_asset_id": funding_asset.id,
        "funding_name": funding_asset.name,
        "direction": "credit",
        "credited": amt,
        "remaining": remaining,
        "insufficient": False,
    }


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
    account_id: int | None = None,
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
    if account_id is not None:
        q = q.filter(Asset.account_id == account_id)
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
        next_period_num = progress["dca_total_periods"] + 1

        # QDII / 场外基金若当日正式净值尚未公布（nav_date 早于 today），先记为「在途待确认」
        # 待 T+1/T+2 正式净值公布后由 settle_pending_transactions 自动精准折算份额
        is_pending_otc = (
            asset.asset_type == "otc_fund"
            and bool(asset.nav_date)
            and str(asset.nav_date)[:10] < today.isoformat()
        )
        if is_pending_otc:
            fee = 0.0
            shares = 0.0
            tx_price = 0.0
            tx_status = "pending"
            tx_confirm_date = today
            tx_note = f"自动定投 第{next_period_num}期 (在途待确认，待 {today.isoformat()} 净值公布后自动折算)"
        else:
            fee = round(due_amount * fee_rate / 100.0, 2)
            net_amount = max(0.0, due_amount - fee)
            shares = round((net_amount if asset.asset_type == "otc_fund" else due_amount) / price, 8)
            tx_price = round(price, 4)
            tx_status = "confirmed"
            tx_confirm_date = None
            tx_note = f"自动定投 第{next_period_num}期 (费率 {fee_rate}%)"

        tx = Transaction(
            asset_id=asset.id,
            tx_type="dca",
            tx_date=now,
            shares=shares,
            price=tx_price,
            amount=round(due_amount, 2),
            fee=fee,
            status=tx_status,
            confirm_nav_date=tx_confirm_date,
            note=tx_note,
        )
        asset.last_auto_dca_date = today
        asset.is_holding = True
        # 若该产品设置了手动预留待买预算，每次自动定投扣款后自动抵扣
        if (asset.reserved_budget or 0.0) > 0:
            asset.reserved_budget = round(max(0.0, float(asset.reserved_budget) - float(due_amount)), 2)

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
        db.flush()

        funding_info = None
        if getattr(asset, "funding_asset_id", None):
            funding_info = apply_funding_cashflow(
                db,
                funding_asset_id=asset.funding_asset_id,
                target_asset=asset,
                amount=round(due_amount, 2),
                direction="debit",
                tx_date=now,
                note_prefix=f"自动定投扣款(第{next_period_num}期)",
            )

        recorded.append({
            "asset_id": asset.id,
            "code": asset.code,
            "name": asset.name,
            "amount": round(due_amount, 2),
            "price": tx_price,
            "shares": shares,
            "fee": fee,
            "fee_rate": fee_rate,
            "status": tx_status,
            "period_num": next_period_num,
            "just_completed": just_completed,
            "funding": funding_info,
        })

    if recorded or skipped:
        lines = []
        if recorded:
            total_amt = sum(r["amount"] for r in recorded)
            total_fee = sum(r["fee"] for r in recorded)
            lines.append(f"已完成 **{len(recorded)}** 笔自动定投记账（合计 **¥{total_amt:,.2f}**，预估费 ¥{total_fee:.2f}）：")
            for r in recorded:
                extra = " · 🎉 已达成目标自动暂停" if r["just_completed"] else ""
                f_info = r.get("funding")
                fund_txt = ""
                if f_info:
                    if f_info.get("insufficient"):
                        fund_txt = f" · ⚠️ {f_info['funding_name']}余额不足（实扣 ¥{f_info['deducted']:,.2f}，缺口 ¥{f_info['shortfall']:,.2f}，请充值）"
                    else:
                        fund_txt = f" · 已从「{f_info['funding_name']}」扣款，余 ¥{f_info['remaining']:,.2f}"
                lines.append(
                    f"- **{r['name']} ({r['code']})** 第 {r['period_num']} 期：定投 **¥{r['amount']:,.2f}** @ ¥{r['price']:.4f}（约 {r['shares']:.4f} 份，费 ¥{r['fee']:.2f}）{fund_txt}{extra}"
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
                account_id=account_id or (candidates[0].account_id if candidates else 1),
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


def _find_official_nav_for_date(
    db: Session,
    asset: Asset,
    target_date: date,
    allow_remote_fetch: bool = True,
) -> tuple[date | None, float | None]:
    """查找标的在 target_date（若遇休市则顺延最多 5 个自然日内首个交易日）的正式单位净值/收盘价."""
    from app.models.models import HistoricalPriceCache, PriceHistory

    norm_code = asset.code.strip().upper()
    window_end = target_date + timedelta(days=5)

    # 1. 优先查本地历史日线缓存表
    cache_row = (
        db.query(HistoricalPriceCache)
        .filter(
            HistoricalPriceCache.code == norm_code,
            HistoricalPriceCache.asset_type == asset.asset_type,
            HistoricalPriceCache.trade_date >= target_date,
            HistoricalPriceCache.trade_date <= window_end,
            HistoricalPriceCache.close_price > 0,
        )
        .order_by(HistoricalPriceCache.trade_date.asc())
        .first()
    )
    if cache_row:
        return cache_row.trade_date, float(cache_row.close_price)

    # 2. 查实时同步归档的资产最新净值日（若正好命中或顺延落在窗口内）
    if asset.nav_date and (asset.price_cny or 0) > 0:
        try:
            nav_d = date.fromisoformat(str(asset.nav_date)[:10])
            if target_date <= nav_d <= window_end:
                return nav_d, float(asset.price_cny)
        except ValueError:
            pass

    # 3. 查 PriceHistory 表
    ph_row = (
        db.query(PriceHistory)
        .filter(
            PriceHistory.asset_id == asset.id,
            PriceHistory.trade_date >= target_date,
            PriceHistory.trade_date <= window_end,
            PriceHistory.close_price > 0,
        )
        .order_by(PriceHistory.trade_date.asc())
        .first()
    )
    if ph_row:
        return ph_row.trade_date, float(ph_row.close_price)

    # 4. 若仍未找到且允许外部增量补齐，尝试拉取最近几日净值
    if allow_remote_fetch and target_date <= date.today():
        try:
            from app.services.market_data import get_cached_historical_series

            pts, _ = get_cached_historical_series(
                db,
                asset.code,
                asset.asset_type,
                target_date,
                min(date.today(), window_end),
            )
            for pt_d, pt_p in pts:
                if pt_d >= target_date and pt_p > 0:
                    return pt_d, float(pt_p)
        except Exception as exc:
            logger.warning("Remote NAV fetch during pending settlement failed for %s: %s", asset.code, exc)

    return None, None


def settle_pending_transactions(
    db: Session,
    asset_id: int | None = None,
    notify_webhook: bool = True,
    allow_remote_fetch: bool = True,
    account_id: int | None = None,
) -> dict[str, Any]:
    """
    自动巡检所有「在途 / 待确认 (status == 'pending')」的买入/定投流水：
    一旦对应确认净值日（如 QDII T+2）的正式净值公布入库，自动按优惠申购费换算确认份额并转为 confirmed。
    """
    aq = db.query(Asset)
    if account_id is not None:
        aq = aq.filter(Asset.account_id == account_id)
    asset_map = {a.id: a for a in aq.all()}
    if not asset_map:
        return {"settled_count": 0, "remaining_pending": 0, "settled": []}

    q = db.query(Transaction).filter(
        Transaction.status == "pending",
        Transaction.tx_type.in_(["buy", "dca", "rebalance_buy"]),
        Transaction.asset_id.in_(list(asset_map.keys())),
    )
    if asset_id is not None:
        q = q.filter(Transaction.asset_id == asset_id)
    pending_txs = q.order_by(Transaction.tx_date.asc(), Transaction.id.asc()).all()

    if not pending_txs:
        return {"settled_count": 0, "remaining_pending": 0, "settled": []}

    settled: list[dict[str, Any]] = []
    remaining = 0

    for tx in pending_txs:
        asset = asset_map.get(tx.asset_id)
        if not asset:
            continue
        target_d = tx.confirm_nav_date or tx.tx_date.date()
        nav_d, official_nav = _find_official_nav_for_date(
            db, asset, target_d, allow_remote_fetch=allow_remote_fetch
        )
        if not official_nav or official_nav <= 0 or nav_d is None:
            remaining += 1
            continue

        fee_rate = _estimate_dca_fee_rate(asset)
        fee = tx.fee if (tx.fee and tx.fee > 0) else round(tx.amount * fee_rate / 100.0, 2)
        net_amount = max(0.0, tx.amount - fee)
        shares = round((net_amount if asset.asset_type == "otc_fund" else tx.amount) / official_nav, 8)

        tx.price = round(official_nav, 4)
        tx.shares = shares
        tx.fee = fee
        tx.status = "confirmed"
        tx.confirm_nav_date = nav_d
        base_note = (tx.note or "").strip()
        suffix = f"已按 {nav_d.isoformat()} 净值 ¥{official_nav:.4f} 自动确认"
        tx.note = f"{base_note} · {suffix}" if base_note else suffix
        db.add(tx)

        settled.append({
            "tx_id": tx.id,
            "asset_id": asset.id,
            "code": asset.code,
            "name": asset.name,
            "amount": tx.amount,
            "nav_date": nav_d.isoformat(),
            "price": tx.price,
            "shares": shares,
            "fee": fee,
        })

    if settled:
        if notify_webhook:
            lines = [
                f"- **{s['name']} ({s['code']})**：¥{s['amount']:,.2f} 已按 {s['nav_date']} 净值 **¥{s['price']:.4f}** 确认 **{s['shares']:.4f} 份**（费 ¥{s['fee']:.2f}）"
                for s in settled
            ]
            title = f"在途份额自动确认回执：{len(settled)} 笔已入仓"
            msg = "以下在途/待确认申购在正式净值公布后已自动折算份额并计入持仓：\n" + "\n".join(lines)
            suggestion = "如实际确认份额与天天基金有极小舍入差异，可在「定投流水」中一键微调。"
            wh_status, wh_detail = _dispatch_to_webhooks(db, title, msg, suggestion)
            db.add(
                AlertLog(
                    account_id=account_id or (asset_map[settled[0]["asset_id"]].account_id if settled else 1),
                    severity="info",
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
        "settled_count": len(settled),
        "remaining_pending": remaining,
        "settled": settled,
    }


def apply_initial_holdings(
    db: Session,
    items: list[dict[str, Any]],
    account_id: int | None = None,
) -> dict[str, Any]:
    """
    期初持仓快捷录入 / 校准（完美兼容 QDII 在途待确认资金）：
    - mv_profit: 当前市值 + 持有收益(元)（若填了在途待确认金额，自动扣除在途金额后再反算已确认份额）
    - mv_return_pct: 当前市值 + 持有收益率(%)（同样自动扣除在途金额）
    - shares_cost: 已确认份额 + 持仓成本单价（QDII 最推荐，完全不受 T+2 净值延迟影响）
    - pending_only: 刚购买尚未确认份额，仅录入在途待确认金额
    """
    applied: list[dict[str, Any]] = []
    default_init_dt = datetime.now() - timedelta(days=30)

    for raw in items:
        aq = db.query(Asset).filter(Asset.id == raw["asset_id"])
        if account_id is not None:
            aq = aq.filter(Asset.account_id == account_id)
        asset = aq.first()
        if not asset:
            raise ValueError(f"未找到 ID={raw['asset_id']} 对应的产品")

        mode = raw.get("input_mode", "mv_profit")
        cur_price = asset.price_cny or asset.current_price

        # 汇总在途待确认订单（支持逐笔 pending_orders 或快捷总额 pending_amount）
        pending_orders_raw = raw.get("pending_orders") or []
        pending_orders: list[dict[str, Any]] = []
        for po in pending_orders_raw:
            amt = float(po.get("amount") or 0)
            if amt > 0:
                pending_orders.append({
                    "amount": round(amt, 2),
                    "nav_date": po.get("nav_date"),
                    "note": po.get("note"),
                })
        if not pending_orders and (raw.get("pending_amount") or 0) > 0:
            pending_orders.append({
                "amount": round(float(raw["pending_amount"]), 2),
                "nav_date": raw.get("pending_nav_date") or date.today(),
                "note": None,
            })
        pending_total = round(sum(p["amount"] for p in pending_orders), 2)

        shares = 0.0
        avg_cost = 0.0
        confirmed_cost_basis = 0.0
        has_confirmed = False

        if mode == "pending_only":
            if pending_total <= 0:
                raise ValueError(f"{asset.name} 仅在途模式下，在途待确认金额必须大于 0")
        elif mode == "mv_profit":
            total_mv_input = float(raw.get("current_value") or 0)
            profit = float(raw.get("profit_amount") or 0)
            confirmed_mv = round(total_mv_input - pending_total, 2) if total_mv_input > 0 else 0.0
            if confirmed_mv > 0.005:
                if not cur_price or cur_price <= 0:
                    raise ValueError(f"产品 {asset.name}({asset.code}) 暂无有效最新价，请先同步行情或改用「份额 + 成本价」录入")
                confirmed_cost_basis = confirmed_mv - profit
                if confirmed_cost_basis <= 0:
                    raise ValueError(f"{asset.name} 的反算本金（已确认市值 - 收益）必须大于 0，请核对输入")
                shares = confirmed_mv / cur_price
                avg_cost = confirmed_cost_basis / shares
                has_confirmed = True
            elif pending_total <= 0:
                raise ValueError(f"{asset.name} 请填写持仓市值或在途待确认金额")
        elif mode == "mv_return_pct":
            total_mv_input = float(raw.get("current_value") or 0)
            ret_pct = float(raw.get("return_pct") or 0)
            confirmed_mv = round(total_mv_input - pending_total, 2) if total_mv_input > 0 else 0.0
            if confirmed_mv > 0.005:
                if not cur_price or cur_price <= 0:
                    raise ValueError(f"产品 {asset.name}({asset.code}) 暂无有效最新价，请先同步行情或改用「份额 + 成本价」录入")
                if ret_pct <= -99.9:
                    raise ValueError(f"{asset.name} 的收益率不能低于 -99.9%")
                confirmed_cost_basis = confirmed_mv / (1.0 + ret_pct / 100.0)
                shares = confirmed_mv / cur_price
                avg_cost = confirmed_cost_basis / shares
                has_confirmed = True
            elif pending_total <= 0:
                raise ValueError(f"{asset.name} 请填写持仓市值或在途待确认金额")
        else:  # shares_cost
            shares_in = float(raw.get("shares") or 0)
            avg_cost_in = float(raw.get("avg_cost") or 0)
            if shares_in > 0:
                if avg_cost_in <= 0:
                    raise ValueError(f"{asset.name} 填写了持有份额时，成本价必须大于 0")
                shares = shares_in
                avg_cost = avg_cost_in
                confirmed_cost_basis = shares * avg_cost
                has_confirmed = True
            elif pending_total <= 0:
                raise ValueError(f"{asset.name} 请填写已确认份额+成本价，或在途待确认金额")

        if raw.get("replace_existing", True):
            db.query(Transaction).filter(Transaction.asset_id == asset.id).delete()

        tx_date = raw.get("init_date") or default_init_dt
        note = raw.get("note") or "期初持仓快捷导入"
        if has_confirmed:
            db.add(
                Transaction(
                    asset_id=asset.id,
                    tx_type="buy",
                    tx_date=tx_date,
                    shares=round(shares, 8),
                    price=round(avg_cost, 6),
                    amount=round(confirmed_cost_basis, 2),
                    fee=0.0,
                    status="confirmed",
                    note=note,
                )
            )

        for po in pending_orders:
            po_nav_d = po.get("nav_date") or date.today()
            if isinstance(po_nav_d, str):
                po_nav_d = date.fromisoformat(po_nav_d[:10])
            po_dt = datetime(po_nav_d.year, po_nav_d.month, po_nav_d.day, 14, 30, 0)
            db.add(
                Transaction(
                    asset_id=asset.id,
                    tx_type="dca",
                    tx_date=po_dt,
                    shares=0.0,
                    price=0.0,
                    amount=po["amount"],
                    fee=0.0,
                    status="pending",
                    confirm_nav_date=po_nav_d,
                    note=po.get("note") or f"在途待确认申购（待 {po_nav_d.isoformat()} 净值公布后自动折算）",
                )
            )

        asset.is_holding = True
        db.add(asset)
        applied.append({
            "asset_id": asset.id,
            "code": asset.code,
            "name": asset.name,
            "shares": round(shares, 8),
            "avg_cost": round(avg_cost, 4),
            "cost_basis": round(confirmed_cost_basis + pending_total, 2),
            "pending_amount": pending_total,
            "market_value": round((shares * (cur_price or avg_cost)) + pending_total, 2),
        })

    db.commit()
    return {"count": len(applied), "items": applied}
