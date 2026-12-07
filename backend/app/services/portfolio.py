from collections import defaultdict
from datetime import datetime
from typing import Any

from sqlalchemy.orm import Session

from app.models.models import AllocationItem, Asset, AssetGroup, AssetGroupMember, Transaction

ASSET_TYPE_LABELS = {
    "otc_fund": "场外基金",
    "etf": "场内基金 (ETF/LOF)",
    "gold": "黄金资产",
    "crypto": "加密货币",
    "stock": "A股股票",
    "cash": "现金 / 活期宝",
}

DEFAULT_PALETTE = [
    "#4F46E5",
    "#0EA5E9",
    "#D97706",
    "#10B981",
    "#8B5CF6",
    "#EC4899",
    "#14B8A6",
    "#F97316",
    "#6366F1",
]


def compute_xirr(cashflows: list[tuple[datetime, float]]) -> float | None:
    """使用牛顿迭代法计算年化内部收益率 XIRR（返回百分比数值，如 12.35 表示 12.35%）."""
    if len(cashflows) < 2:
        return None
    has_pos = any(cf > 0 for _, cf in cashflows)
    has_neg = any(cf < 0 for _, cf in cashflows)
    if not (has_pos and has_neg):
        return None

    t0 = min(dt for dt, _ in cashflows)
    years = [(dt - t0).total_seconds() / (365.0 * 86400.0) for dt, _ in cashflows]
    amounts = [cf for _, cf in cashflows]

    if max(years) < 7 / 365.0:
        return None

    rate = 0.1
    for _ in range(100):
        f_val = 0.0
        df_val = 0.0
        for y, amt in zip(years, amounts):
            denom = (1.0 + rate) ** y
            if denom == 0:
                return None
            f_val += amt / denom
            if y > 0:
                df_val -= y * amt / (denom * (1.0 + rate))
        if abs(f_val) < 1e-6:
            return round(rate * 100.0, 2)
        if abs(df_val) < 1e-12:
            break
        new_rate = rate - f_val / df_val
        if new_rate <= -0.99:
            new_rate = -0.95
        if new_rate > 20.0:
            new_rate = 20.0
        if abs(new_rate - rate) < 1e-6:
            return round(new_rate * 100.0, 2)
        rate = new_rate
    return None


def compute_asset_metrics(asset: Asset, txs: list[Transaction]) -> dict[str, float]:
    """
    根据交易流水按加权平均成本法计算单个标的的持仓份额、成本、市值、盈亏与日盈亏。
    兼容「在途 / 待确认资金 (status == 'pending')」：
    - 在途申购计入总资产 (market_value = confirmed_mv + pending_amount) 与总投入本金，保证总资产与仓位占比与天天基金一致；
    - 在途资金暂不折算份额、不产生虚假涨跌与虚假盈亏，持仓收益率基于已确认持仓成本核算；
    - 净值公布确认后自动转为 confirmed 份额参与收益计算。
    """
    shares = 0.0
    confirmed_cost_basis = 0.0
    pending_amount = 0.0
    pending_count = 0
    total_invested = 0.0
    realized_pnl = 0.0
    total_fee = 0.0

    for tx in sorted(txs, key=lambda x: (x.tx_date, x.id)):
        tx_status = getattr(tx, "status", None) or "confirmed"
        if tx_status == "pending":
            if tx.tx_type in ("buy", "dca", "rebalance_buy"):
                pending_amount += float(tx.amount or 0.0)
                pending_count += 1
                total_invested += float(tx.amount or 0.0)
            continue

        total_fee += tx.fee or 0.0
        if tx.tx_type in ("buy", "dca", "rebalance_buy"):
            shares += tx.shares
            confirmed_cost_basis += tx.amount + (tx.fee or 0.0)
            total_invested += tx.amount + (tx.fee or 0.0)
        elif tx.tx_type in ("sell", "rebalance_sell"):
            if shares > 1e-9:
                avg_c = confirmed_cost_basis / shares
                sell_shares = min(tx.shares, shares)
                cost_removed = avg_c * sell_shares
                realized_pnl += (tx.amount - (tx.fee or 0.0)) - cost_removed
                shares -= sell_shares
                confirmed_cost_basis = max(0.0, confirmed_cost_basis - cost_removed)
        elif tx.tx_type == "dividend":
            realized_pnl += tx.amount

    if shares < 1e-10:
        shares = 0.0
        confirmed_cost_basis = 0.0

    price_cny = asset.price_cny or asset.current_price or 0.0
    confirmed_mv = shares * price_cny
    market_value = confirmed_mv + pending_amount
    cost_basis = confirmed_cost_basis + pending_amount
    avg_cost = (confirmed_cost_basis / shares) if shares > 0 else 0.0
    unrealized_pnl = confirmed_mv - confirmed_cost_basis
    unrealized_pnl_pct = (unrealized_pnl / confirmed_cost_basis * 100.0) if confirmed_cost_basis > 0 else 0.0

    # 今日预估盈亏（仅对已确认份额计算，在途资金不计今日涨跌）
    chg_pct = asset.estimated_change_pct if (
        asset.asset_type == "otc_fund" and asset.estimated_change_pct is not None
    ) else (asset.change_pct or 0.0)
    if confirmed_mv > 0 and chg_pct != 0 and (100.0 + chg_pct) != 0:
        daily_pnl = confirmed_mv - confirmed_mv / (1.0 + chg_pct / 100.0)
    else:
        daily_pnl = 0.0

    return {
        "holding_shares": round(shares, 8),
        "avg_cost": round(avg_cost, 4),
        "cost_basis": round(cost_basis, 2),
        "market_value": round(market_value, 2),
        "confirmed_market_value": round(confirmed_mv, 2),
        "pending_amount": round(pending_amount, 2),
        "pending_count": pending_count,
        "unrealized_pnl": round(unrealized_pnl, 2),
        "unrealized_pnl_pct": round(unrealized_pnl_pct, 2),
        "realized_pnl": round(realized_pnl, 2),
        "daily_pnl": round(daily_pnl, 2),
        "total_fee": round(total_fee, 2),
    }


def enrich_assets(
    db: Session,
    assets: list[Asset] | None = None,
    account_id: int | None = None,
) -> list[dict[str, Any]]:
    """返回附带实时持仓市值、权重、偏离度的完整资产字典列表（支持按账户隔离）."""
    if assets is None:
        q = db.query(Asset)
        if account_id is not None:
            q = q.filter(Asset.account_id == account_id)
        assets = q.order_by(Asset.is_holding.desc(), Asset.target_weight.desc(), Asset.id.asc()).all()
    asset_ids = [a.id for a in assets]
    all_txs = (
        db.query(Transaction).filter(Transaction.asset_id.in_(asset_ids)).all()
        if asset_ids
        else []
    )
    tx_by_asset: dict[int, list[Transaction]] = defaultdict(list)
    for tx in all_txs:
        tx_by_asset[tx.asset_id].append(tx)

    from app.services.auto_dca import compute_dca_progress, get_effective_schedules

    metrics_map: dict[int, dict[str, float]] = {}
    dca_prog_map: dict[int, dict[str, Any]] = {}
    raw_drip_map: dict[int, tuple[float, float]] = {}
    asset_name_map: dict[int, str] = {a.id: a.name for a in assets}
    reserved_for_funding: dict[int, float] = defaultdict(float)
    total_mv = 0.0
    for a in assets:
        m = compute_asset_metrics(a, tx_by_asset[a.id])
        prog = compute_dca_progress(a, tx_by_asset[a.id])
        metrics_map[a.id] = m
        dca_prog_map[a.id] = prog

        # 计算待滴灌资金：
        # 1) 满额暂停：直接取剩余目标金额
        # 2) 满期暂停：取剩余期数 × 单期定投金额
        # 3) 加上可选的手动预留待买预算 (reserved_budget)
        if prog.get("dca_remaining_amount") is not None:
            drip_rem = round(max(0.0, float(prog["dca_remaining_amount"])), 2)
        elif prog.get("dca_remaining_periods") is not None and prog["dca_remaining_periods"] > 0:
            next_amt = float((prog.get("dca_next_run") or {}).get("amount") or 0.0)
            if next_amt <= 0:
                scheds = get_effective_schedules(a)
                next_amt = float(scheds[0]["amount"]) if scheds else float(a.dca_amount or 0.0)
            drip_rem = round(max(0.0, int(prog["dca_remaining_periods"]) * next_amt), 2)
        else:
            drip_rem = 0.0

        manual_reserved = round(max(0.0, float(getattr(a, "reserved_budget", 0.0) or 0.0)), 2)
        pending_drip_total = round(drip_rem + manual_reserved, 2)
        raw_drip_map[a.id] = (drip_rem, pending_drip_total)

        # 若该标的绑定了扣款资金源（如天天基金活期宝），则其待滴灌资金在有效仓位视角下从资金源余额中虚拟冻结扣减，防止重复计算
        fid = getattr(a, "funding_asset_id", None)
        if fid and fid in asset_name_map and fid != a.id and pending_drip_total > 0:
            reserved_for_funding[fid] += pending_drip_total

        total_mv += m["market_value"]

    drip_map: dict[int, tuple[float, float, float, float]] = {}
    total_eff_mv = 0.0
    for a in assets:
        m = metrics_map[a.id]
        drip_rem, pending_drip_total = raw_drip_map[a.id]
        drip_reserved_out = round(reserved_for_funding.get(a.id, 0.0), 2)
        eff_mv = round(max(0.0, m["market_value"] + pending_drip_total - drip_reserved_out), 2)
        drip_map[a.id] = (drip_rem, pending_drip_total, drip_reserved_out, eff_mv)
        total_eff_mv += eff_mv

    enriched: list[dict[str, Any]] = []
    for a in assets:
        m = metrics_map[a.id]
        drip_rem, pending_drip_total, drip_reserved_out, eff_mv = drip_map[a.id]
        actual_weight = round(m["market_value"] / total_mv * 100.0, 2) if total_mv > 0 else 0.0
        deviation = round(actual_weight - (a.target_weight or 0.0), 2)
        eff_weight = round(eff_mv / total_eff_mv * 100.0, 2) if total_eff_mv > 0 else 0.0
        eff_deviation = round(eff_weight - (a.target_weight or 0.0), 2)
        fid = getattr(a, "funding_asset_id", None)
        d = {c.name: getattr(a, c.name) for c in a.__table__.columns}
        d.update({
            "funding_asset_name": asset_name_map.get(fid) if fid else None,
            "holding_shares": m["holding_shares"],
            "avg_cost": m["avg_cost"],
            "cost_basis": m["cost_basis"],
            "market_value": m["market_value"],
            "confirmed_market_value": m["confirmed_market_value"],
            "pending_amount": m["pending_amount"],
            "pending_count": int(m["pending_count"]),
            "unrealized_pnl": m["unrealized_pnl"],
            "unrealized_pnl_pct": m["unrealized_pnl_pct"],
            "daily_pnl": m["daily_pnl"],
            "actual_weight": actual_weight,
            "weight_deviation": deviation,
            "drip_remaining_amount": drip_rem,
            "pending_drip_total": pending_drip_total,
            "drip_reserved_out": drip_reserved_out,
            "effective_market_value": eff_mv,
            "effective_weight": eff_weight,
            "effective_deviation": eff_deviation,
        })
        d.update(dca_prog_map[a.id])
        enriched.append(d)
    return enriched


def enrich_groups(
    db: Session,
    enriched_assets: list[dict[str, Any]] | None = None,
    account_id: int | None = None,
) -> list[dict[str, Any]]:
    """聚合计算每个手动投资组合的合计市值、本金、盈亏、日盈亏、实际占比与偏离."""
    if enriched_assets is None:
        enriched_assets = enrich_assets(db, account_id=account_id)
    asset_map = {a["id"]: a for a in enriched_assets}
    total_mv = sum(a["market_value"] for a in enriched_assets)
    total_eff_mv = sum(a.get("effective_market_value", a["market_value"]) for a in enriched_assets)

    gq = db.query(AssetGroup)
    if account_id is not None:
        gq = gq.filter(AssetGroup.account_id == account_id)
    groups = gq.order_by(AssetGroup.id.asc()).all()
    out: list[dict[str, Any]] = []
    for g in groups:
        member_ids = [m.asset_id for m in g.members]
        members = [asset_map[aid] for aid in member_ids if aid in asset_map]
        mv = sum(m["market_value"] for m in members)
        drip_total = sum(m.get("pending_drip_total", 0.0) for m in members)
        eff_mv = mv + drip_total
        cost = sum(m["cost_basis"] for m in members)
        pnl = mv - cost
        pnl_pct = (pnl / cost * 100.0) if cost > 0 else 0.0
        daily_pnl = sum(m["daily_pnl"] for m in members)
        daily_pnl_pct = (daily_pnl / (mv - daily_pnl) * 100.0) if (mv - daily_pnl) > 0 else 0.0
        actual_w = (mv / total_mv * 100.0) if total_mv > 0 else 0.0
        eff_w = (eff_mv / total_eff_mv * 100.0) if total_eff_mv > 0 else 0.0
        tw = g.target_weight or 0.0

        out.append({
            "id": g.id,
            "name": g.name,
            "description": g.description,
            "color": g.color or "#4F46E5",
            "target_weight": round(tw, 2),
            "market_value": round(mv, 2),
            "pending_drip_total": round(drip_total, 2),
            "effective_market_value": round(eff_mv, 2),
            "cost_basis": round(cost, 2),
            "unrealized_pnl": round(pnl, 2),
            "unrealized_pnl_pct": round(pnl_pct, 2),
            "daily_pnl": round(daily_pnl, 2),
            "daily_pnl_pct": round(daily_pnl_pct, 2),
            "actual_weight": round(actual_w, 2),
            "weight_deviation": round(actual_w - tw, 2),
            "effective_weight": round(eff_w, 2),
            "effective_deviation": round(eff_w - tw, 2),
            "member_count": len(members),
            "asset_ids": [m["id"] for m in members],
            "members": [
                {
                    "id": m["id"],
                    "code": m["code"],
                    "name": m["name"],
                    "asset_type": m["asset_type"],
                    "market_value": m["market_value"],
                    "pending_drip_total": m.get("pending_drip_total", 0.0),
                    "effective_market_value": m.get("effective_market_value", m["market_value"]),
                    "unrealized_pnl": m["unrealized_pnl"],
                    "change_pct": m["change_pct"],
                    "daily_limit_amount": m.get("daily_limit_amount"),
                    "purchase_status": m.get("purchase_status"),
                    "premium_rate": m.get("premium_rate"),
                }
                for m in members
            ],
            "created_at": g.created_at.isoformat() if g.created_at else None,
        })
    return out


def bootstrap_default_allocations(db: Session, account_id: int = 1) -> int:
    """若当前账户的 allocation_items 尚为空，自动从已有组合及未分组的持仓单品初始化首页配置面板."""
    if db.query(AllocationItem).filter(AllocationItem.account_id == account_id).count() > 0:
        return 0
    groups = (
        db.query(AssetGroup)
        .filter(AssetGroup.account_id == account_id)
        .order_by(AssetGroup.id.asc())
        .all()
    )
    grouped_asset_ids: set[int] = set()
    created = 0
    for idx, g in enumerate(groups):
        for m in g.members:
            grouped_asset_ids.add(m.asset_id)
        db.add(
            AllocationItem(
                account_id=account_id,
                item_type="group",
                group_id=g.id,
                target_weight=g.target_weight,
                color=g.color or DEFAULT_PALETTE[idx % len(DEFAULT_PALETTE)],
                sort_order=created,
            )
        )
        created += 1

    assets = (
        db.query(Asset)
        .filter(Asset.account_id == account_id, Asset.is_holding.is_(True))
        .order_by(Asset.target_weight.desc(), Asset.id.asc())
        .all()
    )
    for a in assets:
        if a.id in grouped_asset_ids:
            continue
        db.add(
            AllocationItem(
                account_id=account_id,
                item_type="asset",
                asset_id=a.id,
                target_weight=a.target_weight,
                color=DEFAULT_PALETTE[created % len(DEFAULT_PALETTE)],
                sort_order=created,
            )
        )
        created += 1

    if created > 0:
        db.commit()
    return created


def get_custom_allocations(
    db: Session,
    enriched_assets: list[dict[str, Any]] | None = None,
    enriched_groups: list[dict[str, Any]] | None = None,
    account_id: int | None = None,
) -> dict[str, Any]:
    """构建首页「资产配置与偏离」的自定义单品/组合统计列表（组合按合计资产呈现）."""
    if enriched_assets is None:
        enriched_assets = enrich_assets(db, account_id=account_id)
    if enriched_groups is None:
        enriched_groups = enrich_groups(db, enriched_assets, account_id=account_id)

    asset_map = {a["id"]: a for a in enriched_assets}
    group_map = {g["id"]: g for g in enriched_groups}

    rq = db.query(AllocationItem)
    if account_id is not None:
        rq = rq.filter(AllocationItem.account_id == account_id)
    rows = rq.order_by(AllocationItem.sort_order.asc(), AllocationItem.id.asc()).all()
    resolved: list[dict[str, Any]] = []
    seen_group_members: set[int] = set()
    standalone_asset_ids: set[int] = set()

    for idx, row in enumerate(rows):
        color = row.color or DEFAULT_PALETTE[idx % len(DEFAULT_PALETTE)]
        if row.item_type == "group" and row.group_id in group_map:
            g = group_map[row.group_id]
            for aid in g["asset_ids"]:
                seen_group_members.add(aid)
            tw = row.target_weight if row.target_weight is not None else g["target_weight"]
            resolved.append({
                "id": row.id,
                "item_type": "group",
                "group_id": g["id"],
                "asset_id": None,
                "name": g["name"],
                "code": f"组合 · {g['member_count']}只",
                "color": row.color or g["color"] or color,
                "market_value": g["market_value"],
                "pending_drip_total": g.get("pending_drip_total", 0.0),
                "effective_market_value": g.get("effective_market_value", g["market_value"]),
                "cost_basis": g["cost_basis"],
                "unrealized_pnl": g["unrealized_pnl"],
                "daily_pnl": g["daily_pnl"],
                "target_weight": round(tw or 0.0, 2),
                "member_count": g["member_count"],
                "member_names": [m["name"] for m in g["members"]],
                "sort_order": row.sort_order,
            })
        elif row.item_type == "asset" and row.asset_id in asset_map:
            a = asset_map[row.asset_id]
            standalone_asset_ids.add(a["id"])
            tw = row.target_weight if row.target_weight is not None else a["target_weight"]
            resolved.append({
                "id": row.id,
                "item_type": "asset",
                "group_id": None,
                "asset_id": a["id"],
                "name": a["name"],
                "code": a["code"],
                "asset_type": a["asset_type"],
                "color": color,
                "market_value": a["market_value"],
                "pending_drip_total": a.get("pending_drip_total", 0.0),
                "effective_market_value": a.get("effective_market_value", a["market_value"]),
                "cost_basis": a["cost_basis"],
                "unrealized_pnl": a["unrealized_pnl"],
                "daily_pnl": a["daily_pnl"],
                "target_weight": round(tw or 0.0, 2),
                "member_count": 1,
                "member_names": [],
                "sort_order": row.sort_order,
            })

    alloc_total_mv = sum(x["market_value"] for x in resolved)
    alloc_eff_total_mv = sum(x["effective_market_value"] for x in resolved)
    alloc_drip_total = sum(x["pending_drip_total"] for x in resolved)
    alloc_target_sum = sum(x["target_weight"] for x in resolved)
    for item in resolved:
        aw = (item["market_value"] / alloc_total_mv * 100.0) if alloc_total_mv > 0 else 0.0
        ew = (item["effective_market_value"] / alloc_eff_total_mv * 100.0) if alloc_eff_total_mv > 0 else 0.0
        item["actual_weight"] = round(aw, 2)
        item["deviation"] = round(aw - item["target_weight"], 2)
        item["effective_weight"] = round(ew, 2)
        item["effective_deviation"] = round(ew - item["target_weight"], 2)

    overlap_ids = seen_group_members.intersection(standalone_asset_ids)
    overlap_names = [asset_map[aid]["name"] for aid in overlap_ids if aid in asset_map]

    return {
        "items": resolved,
        "total_value": round(alloc_total_mv, 2),
        "effective_total_value": round(alloc_eff_total_mv, 2),
        "total_pending_drip": round(alloc_drip_total, 2),
        "target_weight_sum": round(alloc_target_sum, 2),
        "overlap_warning": f"注意：{', '.join(overlap_names)} 同时作为单品和组合成员被计入，建议移除单品避免重复统计。" if overlap_names else None,
    }


def get_portfolio_summary(db: Session, account_id: int | None = None) -> dict[str, Any]:
    """构建仪表盘核心聚合数据：净资产、盈亏、XIRR、大类配置分布、自定义组合配置与收益趋势（按账户隔离）."""
    items = enrich_assets(db, account_id=account_id)
    groups = enrich_groups(db, items, account_id=account_id)
    custom_alloc = get_custom_allocations(db, items, groups, account_id=account_id)
    asset_ids = [i["id"] for i in items]
    all_txs = (
        db.query(Transaction)
        .filter(Transaction.asset_id.in_(asset_ids))
        .order_by(Transaction.tx_date.asc())
        .all()
        if asset_ids
        else []
    )

    total_mv = sum(i["market_value"] for i in items)
    total_cost = sum(i["cost_basis"] for i in items)
    total_unrealized = sum(i["unrealized_pnl"] for i in items)
    total_daily_pnl = sum(i["daily_pnl"] for i in items)
    total_return_pct = round(total_unrealized / total_cost * 100.0, 2) if total_cost > 0 else 0.0
    daily_pnl_pct = (
        round(total_daily_pnl / (total_mv - total_daily_pnl) * 100.0, 2)
        if (total_mv - total_daily_pnl) > 0
        else 0.0
    )

    # XIRR 计算
    cashflows: list[tuple[datetime, float]] = []
    for tx in all_txs:
        if tx.tx_type in ("buy", "dca", "rebalance_buy"):
            cashflows.append((tx.tx_date, -(tx.amount + (tx.fee or 0.0))))
        elif tx.tx_type in ("sell", "rebalance_sell", "dividend"):
            cashflows.append((tx.tx_date, tx.amount - (tx.fee or 0.0)))
    if total_mv > 0:
        cashflows.append((datetime.now(), total_mv))
    xirr = compute_xirr(cashflows)

    # 大类资产分布
    by_type: dict[str, dict[str, Any]] = {}
    for t_key, t_label in ASSET_TYPE_LABELS.items():
        by_type[t_key] = {
            "asset_type": t_key,
            "label": t_label,
            "market_value": 0.0,
            "cost_basis": 0.0,
            "actual_weight": 0.0,
            "target_weight": 0.0,
            "count": 0,
        }
    for i in items:
        bucket = by_type[i["asset_type"]]
        bucket["market_value"] += i["market_value"]
        bucket["cost_basis"] += i["cost_basis"]
        bucket["target_weight"] += i["target_weight"] or 0.0
        if i["is_holding"] or i["market_value"] > 0:
            bucket["count"] += 1

    allocations = []
    for b in by_type.values():
        b["market_value"] = round(b["market_value"], 2)
        b["cost_basis"] = round(b["cost_basis"], 2)
        b["target_weight"] = round(b["target_weight"], 2)
        b["actual_weight"] = round(b["market_value"] / total_mv * 100.0, 2) if total_mv > 0 else 0.0
        b["deviation"] = round(b["actual_weight"] - b["target_weight"], 2)
        if b["market_value"] > 0 or b["target_weight"] > 0:
            allocations.append(b)

    # 构建月度累计投入 vs 估值轨迹（基于流水里程碑）
    timeline: list[dict[str, Any]] = []
    running_cost = 0.0
    shares_state: dict[int, float] = defaultdict(float)
    last_price_state: dict[int, float] = {}
    month_snapshots: dict[str, dict[str, Any]] = {}

    for tx in all_txs:
        ym = tx.tx_date.strftime("%Y-%m")
        if tx.tx_type in ("buy", "dca", "rebalance_buy"):
            shares_state[tx.asset_id] += tx.shares
            running_cost += tx.amount
            last_price_state[tx.asset_id] = tx.price
        elif tx.tx_type in ("sell", "rebalance_sell"):
            shares_state[tx.asset_id] = max(0.0, shares_state[tx.asset_id] - tx.shares)
            running_cost = max(0.0, running_cost - tx.amount)
            last_price_state[tx.asset_id] = tx.price

        est_val = sum(shares_state[aid] * last_price_state.get(aid, 0.0) for aid in shares_state)
        month_snapshots[ym] = {
            "date": ym,
            "invested": round(running_cost, 2),
            "value": round(est_val, 2),
        }

    for k in sorted(month_snapshots.keys()):
        timeline.append(month_snapshots[k])
    if total_mv > 0:
        now_label = datetime.now().strftime("%Y-%m-%d")
        timeline.append({
            "date": now_label,
            "invested": round(total_cost, 2),
            "value": round(total_mv, 2),
        })

    # 计划每月定投总额（优先汇总 dca_schedules 多条组合计划）
    monthly_dca_budget = 0.0
    for i in items:
        if i.get("dca_is_completed"):
            continue
        daily_mult = 30.0 if i["asset_type"] == "crypto" else 21.7
        mult_map = {"daily": daily_mult, "weekly": 4.33, "biweekly": 2.16, "monthly": 1.0}
        scheds = i.get("dca_schedules")
        if isinstance(scheds, list) and len(scheds) > 0:
            monthly_dca_budget += sum(
                float(s.get("amount") or 0) * mult_map.get(str(s.get("frequency") or ""), 0.0)
                for s in scheds
            )
        elif i["dca_amount"] > 0:
            monthly_dca_budget += i["dca_amount"] * mult_map.get(i["dca_frequency"], 0.0)

    total_pending_drip = round(sum(i.get("pending_drip_total", 0.0) for i in items), 2)
    total_effective_val = round(sum(i.get("effective_market_value", i["market_value"]) for i in items), 2)
    return {
        "total_market_value": round(total_mv, 2),
        "total_pending_drip": total_pending_drip,
        "total_effective_value": total_effective_val,
        "total_cost_basis": round(total_cost, 2),
        "total_unrealized_pnl": round(total_unrealized, 2),
        "total_return_pct": total_return_pct,
        "daily_pnl": round(total_daily_pnl, 2),
        "daily_pnl_pct": daily_pnl_pct,
        "xirr": xirr,
        "monthly_dca_budget": round(monthly_dca_budget, 2),
        "holding_count": sum(1 for i in items if i["market_value"] > 0 or i["is_holding"]),
        "watchlist_count": sum(1 for i in items if i["is_watchlist"]),
        "target_weight_sum": round(sum(i["target_weight"] or 0.0 for i in items), 2),
        "allocations": allocations,
        "groups": groups,
        "custom_allocations": custom_alloc["items"],
        "custom_allocation_total": custom_alloc["total_value"],
        "custom_allocation_effective_total": custom_alloc["effective_total_value"],
        "custom_allocation_pending_drip": custom_alloc["total_pending_drip"],
        "custom_allocation_target_sum": custom_alloc["target_weight_sum"],
        "custom_allocation_overlap_warning": custom_alloc["overlap_warning"],
        "timeline": timeline,
        "assets": items,
    }
