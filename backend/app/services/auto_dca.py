from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy.orm import Session

from app.models.models import AlertLog, Asset, Transaction
from app.services.rebalance import _dispatch_to_webhooks


def _estimate_dca_fee_rate(asset: Asset) -> float:
    """获取定投买入适用的费率（%，尊重场外基金锁定费率与天天基金最新折后费率）."""
    if asset.asset_type == "otc_fund":
        return asset.purchase_fee_discount if asset.purchase_fee_discount is not None else 0.15
    if asset.asset_type in ("etf", "stock"):
        return asset.trade_commission_rate if asset.trade_commission_rate is not None else 0.01
    return asset.spread_rate if asset.spread_rate is not None else 0.10


def is_dca_due_on_date(asset: Asset, target_date: date) -> bool:
    """判断某个开启了自动定投的资产在 target_date 是否应执行定投记账."""
    if not asset.auto_dca_enabled:
        return False
    if not asset.dca_amount or asset.dca_amount <= 0:
        return False
    freq = asset.dca_frequency or "none"
    if freq == "none":
        return False

    # 幂等防重：当日已记账则跳过
    if asset.last_auto_dca_date == target_date:
        return False

    # 非加密货币产品周末休市不执行
    is_crypto = asset.asset_type == "crypto"
    if not is_crypto and target_date.weekday() >= 5:
        return False

    if freq == "daily":
        return True

    if freq == "weekly":
        target_wd = asset.dca_day_of_week if asset.dca_day_of_week is not None else 3  # 默认周四
        if not is_crypto and target_wd >= 5:
            target_wd = 0  # 若用户误选周末则顺延周一
        return target_date.weekday() == target_wd

    if freq == "biweekly":
        target_wd = asset.dca_day_of_week if asset.dca_day_of_week is not None else 3
        if not is_crypto and target_wd >= 5:
            target_wd = 0
        if target_date.weekday() != target_wd:
            return False
        if asset.last_auto_dca_date is None:
            return True
        return (target_date - asset.last_auto_dca_date).days >= 13

    if freq == "monthly":
        target_dom = asset.dca_day_of_month if asset.dca_day_of_month is not None else 15
        # 若本月已执行过则跳过
        if (
            asset.last_auto_dca_date is not None
            and asset.last_auto_dca_date.year == target_date.year
            and asset.last_auto_dca_date.month == target_date.month
        ):
            return False
        # 到达或刚顺延过定投日（例如 15 号是周六，则周一 17 号执行）
        return target_date.day >= target_dom

    return False


def execute_auto_dca(
    db: Session,
    asset_types: list[str] | None = None,
    target_date: date | None = None,
    notify_webhook: bool = True,
    force_asset_id: int | None = None,
) -> dict[str, Any]:
    """
    执行到期自动定投记账：
    - 校验交易日/周末与防重复记账锁；
    - 场外基金自动检查暂停申购及单日限购额度；
    - 自动套用优惠申购费率/佣金并写入 Transaction；
    - 写入 AlertLog 并发送 Webhook 记账确认回执。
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
        if force_asset_id is None and not is_dca_due_on_date(asset, today):
            continue
        if not asset.dca_amount or asset.dca_amount <= 0:
            skipped.append({"code": asset.code, "name": asset.name, "reason": "未设置每期定投金额"})
            continue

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
            if asset.daily_limit_amount is not None and asset.dca_amount > asset.daily_limit_amount:
                skipped.append({
                    "code": asset.code,
                    "name": asset.name,
                    "reason": f"计划定投 ¥{asset.dca_amount:,.0f} 超出单日限购 ¥{asset.daily_limit_amount:,.0f}，已跳过避免偏差",
                })
                continue

        fee_rate = _estimate_dca_fee_rate(asset)
        fee = round(asset.dca_amount * fee_rate / 100.0, 2)
        net_amount = max(0.0, asset.dca_amount - fee)
        shares = round((net_amount if asset.asset_type == "otc_fund" else asset.dca_amount) / price, 6)

        tx = Transaction(
            asset_id=asset.id,
            tx_type="dca",
            tx_date=now,
            shares=shares,
            price=round(price, 4),
            amount=round(asset.dca_amount, 2),
            fee=fee,
            note=f"自动定投记账 ({asset.dca_frequency} · 费率 {fee_rate}%)",
        )
        asset.last_auto_dca_date = today
        asset.is_holding = True
        db.add(tx)
        db.add(asset)
        recorded.append({
            "asset_id": asset.id,
            "code": asset.code,
            "name": asset.name,
            "amount": round(asset.dca_amount, 2),
            "price": round(price, 4),
            "shares": shares,
            "fee": fee,
            "fee_rate": fee_rate,
        })

    if recorded or skipped:
        lines = []
        if recorded:
            total_amt = sum(r["amount"] for r in recorded)
            total_fee = sum(r["fee"] for r in recorded)
            lines.append(f"已完成 **{len(recorded)}** 笔自动定投记账（合计 **¥{total_amt:,.2f}**，预估费 ¥{total_fee:.2f}）：")
            for r in recorded:
                lines.append(
                    f"- **{r['name']} ({r['code']})**：定投 **¥{r['amount']:,.2f}** @ ¥{r['price']:.4f}（约 {r['shares']:.4f} 份，费 ¥{r['fee']:.2f}）"
                )
        if skipped:
            lines.append("\n以下标的本次自动定投已跳过：")
            for s in skipped:
                lines.append(f"- **{s['name']} ({s['code']})**：{s['reason']}")

        title = (
            f"自动定投记账回执：{len(recorded)} 笔已入账"
            if recorded
            else f"自动定投跳过提醒：{len(skipped)} 只标的未执行"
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
