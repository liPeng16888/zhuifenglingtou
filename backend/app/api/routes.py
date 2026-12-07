import csv
from datetime import date, datetime, timedelta
import io
from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.auth import (
    COOKIE_NAME,
    check_rate_limit,
    clear_login_failures,
    create_access_token,
    extract_token_from_request,
    get_client_ip,
    record_login_failure,
    require_auth,
    verify_access_token,
    verify_credentials,
)
from app.core.config import settings
from app.core.database import get_db
from app.core.scheduler import get_scheduler_jobs
from app.models.models import (
    Account,
    AlertLog,
    AllocationItem,
    Asset,
    AssetGroup,
    AssetGroupMember,
    HistoricalPriceCache,
    PriceHistory,
    RebalanceRule,
    SyncLog,
    Transaction,
    WebhookChannel,
)
from app.schemas.schemas import (
    AccountCreate,
    AccountOut,
    AccountUpdate,
    AddDripBudgetRequest,
    AlertLogOut,
    AllocationItemCreate,
    AllocationItemUpdate,
    AssetCreate,
    AssetGroupCreate,
    AssetGroupUpdate,
    AssetOut,
    AssetUpdate,
    BacktestRequest,
    InitialHoldingBatchRequest,
    RebalanceCalcRequest,
    RebalanceRuleCreate,
    RebalanceRuleOut,
    RebalanceRuleUpdate,
    TransactionConfirmRequest,
    TransactionCreate,
    TransactionOut,
    TransactionUpdate,
    WebhookChannelCreate,
    WebhookChannelOut,
    WebhookChannelUpdate,
)
from app.services.auto_dca import (
    _estimate_dca_fee_rate,
    apply_funding_cashflow,
    apply_initial_holdings,
    execute_auto_dca,
    settle_pending_transactions,
)
from app.services.backtest import run_backtest
from app.services.market_data import (
    _infer_cn_prefix,
    fetch_intraday_series,
    get_cached_historical_series,
    get_history_cache_stats,
    search_instruments,
    sync_all_assets,
    sync_asset_details,
    warm_up_all_history_cache,
)
from app.services.portfolio import (
    DEFAULT_PALETTE,
    bootstrap_default_allocations,
    enrich_assets,
    enrich_groups,
    get_custom_allocations,
    get_portfolio_summary,
)
from app.services.rebalance import calculate_rebalance_plan, evaluate_rebalance_rules
from app.services.seed import seed_demo_data
from app.services.webhook import send_webhook_message

# 公开路由（仅健康检查与登录鉴权状态）
public_router = APIRouter(prefix="/api")
# 受保护业务路由（全部强制校验单用户登录态）
router = APIRouter(prefix="/api", dependencies=[Depends(require_auth)])


class LoginRequest(BaseModel):
    username: str
    password: str
    remember_me: bool = True


@public_router.get("/health")
def health_check():
    return {"status": "ok", "time": datetime.now().isoformat()}


@public_router.get("/auth/status")
def auth_status(request: Request):
    if not settings.auth_enabled:
        return {"auth_enabled": False, "authenticated": True, "username": settings.auth_username}
    token = extract_token_from_request(request)
    payload = verify_access_token(token)
    return {
        "auth_enabled": True,
        "authenticated": payload is not None,
        "username": payload.get("sub") if payload else None,
    }


@public_router.post("/auth/login")
def login(payload: LoginRequest, request: Request, response: Response):
    if not settings.auth_enabled:
        return {"ok": True, "auth_enabled": False, "username": settings.auth_username, "token": ""}

    ip = get_client_ip(request)
    locked_secs = check_rate_limit(ip)
    if locked_secs > 0:
        mins = max(1, (locked_secs + 59) // 60)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"登录失败次数过多，请 {mins} 分钟后再试",
        )

    if not verify_credentials(payload.username, payload.password):
        remaining = record_login_failure(ip)
        msg = (
            f"账号或密码错误，还可尝试 {remaining} 次"
            if remaining > 0
            else "连续 5 次输入错误，当前 IP 已被暂时锁定 15 分钟"
        )
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=msg)

    clear_login_failures(ip)
    token, max_age = create_access_token(settings.auth_username.strip(), remember_me=payload.remember_me)
    response.set_cookie(
        key=COOKIE_NAME,
        value=token,
        max_age=max_age,
        httponly=True,
        samesite="lax",
        secure=settings.auth_cookie_secure,
        path="/",
    )
    return {
        "ok": True,
        "auth_enabled": True,
        "username": settings.auth_username.strip(),
        "token": token,
        "expires_in_days": max_age // 86400,
    }


@public_router.post("/auth/logout")
def logout(response: Response):
    response.delete_cookie(key=COOKIE_NAME, path="/")
    return {"ok": True}


# ---------------- Investment Accounts (多投资账户切换与隔离) ----------------


def _ensure_default_account(db: Session) -> Account:
    acc = db.query(Account).order_by(Account.is_default.desc(), Account.id.asc()).first()
    if acc is None:
        acc = Account(
            id=1,
            name="默认主账户",
            description="默认投资账户",
            color="#4F46E5",
            is_default=True,
        )
        db.add(acc)
        db.commit()
        db.refresh(acc)
    return acc


def get_account_id(request: Request, db: Session = Depends(get_db)) -> int:
    """从请求头 X-Account-Id 或查询参数 account_id 解析当前激活的投资账户 ID（缺失时回落默认账户）."""
    raw = request.headers.get("X-Account-Id") or request.query_params.get("account_id")
    if raw:
        try:
            acc_id = int(raw)
            found = db.query(Account.id).filter(Account.id == acc_id).first()
            if found:
                return acc_id
        except (ValueError, TypeError):
            pass
    return _ensure_default_account(db).id


def _serialize_account(db: Session, acc: Account) -> AccountOut:
    items = enrich_assets(db, account_id=acc.id)
    total_mv = round(sum(i["market_value"] for i in items), 2)
    return AccountOut(
        id=acc.id,
        name=acc.name,
        description=acc.description,
        color=acc.color or "#4F46E5",
        is_default=bool(acc.is_default),
        asset_count=len(items),
        total_market_value=total_mv,
        created_at=acc.created_at,
    )


@router.get("/accounts", response_model=list[AccountOut])
def list_accounts(db: Session = Depends(get_db)):
    _ensure_default_account(db)
    accs = db.query(Account).order_by(Account.is_default.desc(), Account.id.asc()).all()
    return [_serialize_account(db, a) for a in accs]


@router.post("/accounts", response_model=AccountOut)
def create_account(payload: AccountCreate, db: Session = Depends(get_db)):
    _ensure_default_account(db)
    name = payload.name.strip()
    dup = db.query(Account).filter(Account.name == name).first()
    if dup:
        raise HTTPException(status_code=400, detail=f"已存在名为「{name}」的投资账户")
    acc = Account(
        name=name,
        description=payload.description.strip() if payload.description else None,
        color=payload.color or "#4F46E5",
        is_default=False,
    )
    db.add(acc)
    db.commit()
    db.refresh(acc)
    return _serialize_account(db, acc)


@router.patch("/accounts/{acc_id}", response_model=AccountOut)
def update_account(acc_id: int, payload: AccountUpdate, db: Session = Depends(get_db)):
    acc = db.query(Account).filter(Account.id == acc_id).first()
    if not acc:
        raise HTTPException(status_code=404, detail="投资账户不存在")
    data = payload.model_dump(exclude_unset=True)
    if "name" in data and data["name"]:
        new_name = data["name"].strip()
        dup = db.query(Account).filter(Account.name == new_name, Account.id != acc_id).first()
        if dup:
            raise HTTPException(status_code=400, detail=f"已存在名为「{new_name}」的投资账户")
        acc.name = new_name
    if "description" in data:
        acc.description = data["description"].strip() if data["description"] else None
    if "color" in data and data["color"]:
        acc.color = data["color"]
    db.add(acc)
    db.commit()
    db.refresh(acc)
    return _serialize_account(db, acc)


@router.delete("/accounts/{acc_id}")
def delete_account(acc_id: int, db: Session = Depends(get_db)):
    total = db.query(Account).count()
    if total <= 1:
        raise HTTPException(status_code=400, detail="至少需要保留 1 个投资账户，无法删除最后一个账户")
    acc = db.query(Account).filter(Account.id == acc_id).first()
    if not acc:
        raise HTTPException(status_code=404, detail="投资账户不存在")

    # 清理该账户下的全部业务数据（完全隔离，不影响其它账户）
    asset_ids = [a.id for a in db.query(Asset.id).filter(Asset.account_id == acc_id).all()]
    group_ids = [g.id for g in db.query(AssetGroup.id).filter(AssetGroup.account_id == acc_id).all()]
    db.query(AlertLog).filter(AlertLog.account_id == acc_id).delete(synchronize_session=False)
    db.query(AllocationItem).filter(AllocationItem.account_id == acc_id).delete(synchronize_session=False)
    if group_ids:
        db.query(AssetGroupMember).filter(AssetGroupMember.group_id.in_(group_ids)).delete(synchronize_session=False)
    db.query(AssetGroup).filter(AssetGroup.account_id == acc_id).delete(synchronize_session=False)
    db.query(RebalanceRule).filter(RebalanceRule.account_id == acc_id).delete(synchronize_session=False)
    if asset_ids:
        db.query(Transaction).filter(Transaction.asset_id.in_(asset_ids)).delete(synchronize_session=False)
        db.query(PriceHistory).filter(PriceHistory.asset_id.in_(asset_ids)).delete(synchronize_session=False)
    db.query(Asset).filter(Asset.account_id == acc_id).delete(synchronize_session=False)
    was_default = acc.is_default
    db.delete(acc)
    db.flush()
    if was_default:
        first_left = db.query(Account).order_by(Account.id.asc()).first()
        if first_left:
            first_left.is_default = True
            db.add(first_left)
    db.commit()
    return {"deleted": True, "id": acc_id}


@router.get("/dashboard")
def dashboard(account_id: int = Depends(get_account_id), db: Session = Depends(get_db)):
    summary = get_portfolio_summary(db, account_id=account_id)
    unread_alerts = (
        db.query(AlertLog)
        .filter(AlertLog.account_id == account_id, AlertLog.is_read.is_(False))
        .order_by(AlertLog.created_at.desc())
        .limit(5)
        .all()
    )
    unread_count = (
        db.query(AlertLog)
        .filter(AlertLog.account_id == account_id, AlertLog.is_read.is_(False))
        .count()
    )
    last_sync = db.query(SyncLog).order_by(SyncLog.created_at.desc()).first()
    return {
        **summary,
        "account_id": account_id,
        "unread_alert_count": unread_count,
        "recent_alerts": [AlertLogOut.model_validate(a).model_dump() for a in unread_alerts],
        "last_sync": {
            "sync_type": last_sync.sync_type,
            "status": last_sync.status,
            "summary": last_sync.summary,
            "created_at": last_sync.created_at.isoformat(),
        } if last_sync else None,
    }


@router.get("/search")
def search(q: str = Query(..., min_length=1), asset_type: str | None = None):
    return {"items": search_instruments(q, asset_type)}


# ---------------- Assets ----------------


@router.get("/assets", response_model=list[AssetOut])
def list_assets(
    asset_type: str | None = None,
    scope: str = Query("all", pattern="^(all|holding|watchlist)$"),
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    items = enrich_assets(db, account_id=account_id)
    if asset_type and asset_type != "all":
        items = [i for i in items if i["asset_type"] == asset_type]
    if scope == "holding":
        items = [i for i in items if i["is_holding"] or i["market_value"] > 0]
    elif scope == "watchlist":
        items = [i for i in items if i["is_watchlist"]]
    return items


@router.post("/assets", response_model=AssetOut)
def create_asset(
    payload: AssetCreate,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    code = payload.code.strip().upper()
    existing = (
        db.query(Asset)
        .filter(Asset.account_id == account_id, Asset.code == code)
        .first()
    )
    if existing:
        raise HTTPException(status_code=400, detail=f"标的 {code} 已存在于当前账户的资产列表中")

    market = payload.market
    if not market:
        if payload.asset_type == "otc_fund":
            market = "CN_FUND"
        elif payload.asset_type == "crypto":
            market = "CRYPTO"
        elif payload.asset_type == "cash":
            market = "CASH"
        elif payload.asset_type == "gold" and not code.isdigit():
            market = "SGE"
        else:
            market = _infer_cn_prefix(code)[0].upper()

    currency = "USDT" if payload.asset_type == "crypto" else "CNY"
    is_cash = payload.asset_type == "cash"
    asset = Asset(
        account_id=account_id,
        code=code,
        name=payload.name or code,
        asset_type=payload.asset_type,
        market=market,
        currency=currency,
        is_holding=payload.is_holding,
        is_watchlist=payload.is_watchlist,
        target_weight=payload.target_weight,
        dca_amount=payload.dca_amount,
        dca_frequency=payload.dca_frequency,
        auto_dca_enabled=payload.auto_dca_enabled,
        dca_day_of_week=payload.dca_day_of_week,
        dca_day_of_month=payload.dca_day_of_month,
        dca_schedules=[s.model_dump() for s in payload.dca_schedules] if payload.dca_schedules else None,
        dca_start_date=payload.dca_start_date,
        dca_initial_periods=payload.dca_initial_periods,
        dca_initial_invested=payload.dca_initial_invested,
        dca_strategy=payload.dca_strategy,
        dca_stop_mode=payload.dca_stop_mode,
        dca_stop_value=payload.dca_stop_value,
        reserved_budget=payload.reserved_budget,
        funding_asset_id=None if is_cash else payload.funding_asset_id,
        current_price=1.0 if is_cash else 0.0,
        price_cny=1.0 if is_cash else 0.0,
        prev_close=1.0 if is_cash else 0.0,
        change_pct=0.0,
        purchase_status="开放申购" if is_cash else None,
        redeem_status="开放赎回" if is_cash else None,
        trade_commission_rate=0.0 if is_cash else payload.trade_commission_rate,
        spread_rate=0.0 if is_cash else payload.spread_rate,
        notes=payload.notes,
    )
    db.add(asset)
    db.commit()
    db.refresh(asset)

    # 立即抓取该标的实时行情与深度详情
    try:
        sync_all_assets(
            db,
            asset_types=[asset.asset_type],
            include_details=True,
            sync_type="asset_added",
            account_id=account_id,
        )
        db.refresh(asset)
    except Exception:
        pass

    enriched = enrich_assets(db, account_id=account_id)
    for item in enriched:
        if item["id"] == asset.id:
            return item
    raise HTTPException(status_code=500, detail="创建资产后读取失败")


@router.get("/assets/{asset_id}", response_model=AssetOut)
def get_asset(
    asset_id: int,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    items = enrich_assets(db, account_id=account_id)
    for item in items:
        if item["id"] == asset_id:
            return item
    raise HTTPException(status_code=404, detail="资产不存在")


@router.patch("/assets/{asset_id}", response_model=AssetOut)
def update_asset(
    asset_id: int,
    payload: AssetUpdate,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    asset = db.query(Asset).filter(Asset.id == asset_id, Asset.account_id == account_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="资产不存在")

    data = payload.model_dump(exclude_unset=True)
    # 若前端传入了组合定投 schedules，自动同步 dca_amount / dca_frequency 汇总字段保持兼容
    if "dca_schedules" in data and data["dca_schedules"] is not None:
        scheds = data["dca_schedules"]
        if len(scheds) == 0:
            asset.dca_schedules = []
            if "dca_frequency" not in data:
                asset.dca_frequency = "none"
            if "dca_amount" not in data:
                asset.dca_amount = 0.0
        else:
            asset.dca_schedules = scheds
            if len(scheds) == 1:
                asset.dca_frequency = scheds[0]["frequency"]
                asset.dca_amount = float(scheds[0]["amount"])
                if scheds[0]["frequency"] in ("weekly", "biweekly"):
                    asset.dca_day_of_week = scheds[0].get("day")
                elif scheds[0]["frequency"] == "monthly":
                    asset.dca_day_of_month = scheds[0].get("day")
            else:
                asset.dca_frequency = "custom"
                asset.dca_amount = round(sum(float(s["amount"]) for s in scheds), 2)
        data.pop("dca_schedules", None)

    if "funding_asset_id" in data:
        fid = data["funding_asset_id"]
        if fid is not None:
            if fid == asset.id or asset.asset_type == "cash":
                data["funding_asset_id"] = None
            else:
                src = db.query(Asset).filter(Asset.id == fid, Asset.account_id == account_id).first()
                if not src:
                    raise HTTPException(status_code=400, detail="关联的扣款资金源不存在")

    for k, v in data.items():
        setattr(asset, k, v)
    db.add(asset)
    db.commit()

    items = enrich_assets(db, account_id=account_id)
    for item in items:
        if item["id"] == asset_id:
            return item
    raise HTTPException(status_code=404, detail="资产不存在")


@router.delete("/assets/{asset_id}")
def delete_asset(
    asset_id: int,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    asset = db.query(Asset).filter(Asset.id == asset_id, Asset.account_id == account_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="资产不存在")
    db.delete(asset)
    db.commit()
    return {"deleted": True, "id": asset_id}


@router.post("/assets/{asset_id}/sync", response_model=AssetOut)
def sync_single_asset(
    asset_id: int,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    asset = db.query(Asset).filter(Asset.id == asset_id, Asset.account_id == account_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="资产不存在")
    sync_all_assets(
        db,
        asset_types=[asset.asset_type],
        include_details=False,
        sync_type="single_asset",
        account_id=account_id,
    )
    sync_asset_details(db, asset)
    db.commit()
    settle_pending_transactions(db, asset_id=asset.id, notify_webhook=False, account_id=account_id)
    items = enrich_assets(db, account_id=account_id)
    for item in items:
        if item["id"] == asset_id:
            return item
    raise HTTPException(status_code=404, detail="资产不存在")


@router.post("/assets/{asset_id}/add-drip-budget", response_model=AssetOut)
def add_asset_drip_budget(
    asset_id: int,
    payload: AddDripBudgetRequest,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    """一键将调仓建议买入金额追加到产品的待滴灌预算（若已设满额暂停则直接叠加目标上限，否则计入手动预留预算）."""
    asset = db.query(Asset).filter(Asset.id == asset_id, Asset.account_id == account_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="资产不存在")
    amt = round(float(payload.amount), 2)
    use_stop = payload.mode == "stop_amount" or (
        payload.mode == "auto" and asset.dca_stop_mode == "amount" and (asset.dca_stop_value or 0) > 0
    )
    if use_stop:
        asset.dca_stop_mode = "amount"
        asset.dca_stop_value = round(float(asset.dca_stop_value or 0.0) + amt, 2)
        if asset.dca_schedules or (asset.dca_amount or 0) > 0:
            asset.auto_dca_enabled = True
    else:
        asset.reserved_budget = round(float(asset.reserved_budget or 0.0) + amt, 2)
    db.add(asset)
    db.commit()
    items = enrich_assets(db, account_id=account_id)
    for item in items:
        if item["id"] == asset_id:
            return item
    raise HTTPException(status_code=404, detail="资产不存在")


def _resolve_start_date(range_key: str | None, days: int) -> date:
    today = date.today()
    if range_key == "all":
        return date(2005, 1, 1)
    if range_key == "5y":
        return today - timedelta(days=365 * 5)
    if range_key == "3y":
        return today - timedelta(days=365 * 3)
    if range_key == "1y":
        return today - timedelta(days=365)
    if range_key == "180d":
        return today - timedelta(days=180)
    return today - timedelta(days=days)


@router.get("/assets/{asset_id}/history")
def get_asset_history(
    asset_id: int,
    days: int = Query(180, ge=7, le=36500),
    range_key: str | None = Query(None, alias="range"),
    interval: str = Query("1d", pattern="^(1d|60m|30m|15m|5m)$"),
    force_refresh: bool = False,
    db: Session = Depends(get_db),
):
    asset = db.query(Asset).filter(Asset.id == asset_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="资产不存在")

    if interval != "1d":
        pts, note = fetch_intraday_series(asset.code, asset.asset_type, interval=interval, limit=320)
        return {
            "asset_id": asset.id,
            "code": asset.code,
            "name": asset.name,
            "interval": interval,
            "points": pts,
            "cache_meta": {"source": "intraday_live", "cached_total": len(pts), "newly_fetched": len(pts)},
            "note": note,
        }

    end_d = date.today()
    start_d = _resolve_start_date(range_key, days)
    pts, cache_meta = get_cached_historical_series(
        db, asset.code, asset.asset_type, start_d, end_d, force_refresh=force_refresh
    )
    if not pts:
        rows = (
            db.query(PriceHistory)
            .filter(PriceHistory.asset_id == asset.id, PriceHistory.trade_date >= start_d)
            .order_by(PriceHistory.trade_date.asc())
            .all()
        )
        pts = [(r.trade_date, r.close_price) for r in rows]
    return {
        "asset_id": asset.id,
        "code": asset.code,
        "name": asset.name,
        "interval": "1d",
        "points": [{"date": d.isoformat(), "price": round(p, 4)} for d, p in pts],
        "cache_meta": cache_meta,
        "note": None,
    }


@router.get("/assets/{asset_id}/history/export")
def export_asset_history_csv(
    asset_id: int,
    range_key: str = Query("all", alias="range"),
    interval: str = Query("1d", pattern="^(1d|60m|30m|15m|5m)$"),
    db: Session = Depends(get_db),
):
    asset = db.query(Asset).filter(Asset.id == asset_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="资产不存在")

    buf = io.StringIO()
    buf.write("\ufeff")  # UTF-8 BOM 兼容 Excel / Mac Numbers 中文
    writer = csv.writer(buf)
    writer.writerow(["代码", "名称", "资产类型", "周期", "日期/时间", "价格或复权净值(CNY)"])

    if interval != "1d":
        pts, _ = fetch_intraday_series(asset.code, asset.asset_type, interval=interval, limit=320)
        for p in pts:
            writer.writerow([asset.code, asset.name, asset.asset_type, interval, p["date"], p["price"]])
    else:
        start_d = _resolve_start_date(range_key, 3650)
        pts, _ = get_cached_historical_series(db, asset.code, asset.asset_type, start_d, date.today())
        for d, price in pts:
            writer.writerow([asset.code, asset.name, asset.asset_type, "1d", d.isoformat(), round(price, 4)])

    filename = f"{asset.code}_{asset.name}_{interval}_{range_key}.csv"
    encoded = quote(filename)
    return StreamingResponse(
        iter([buf.getvalue().encode("utf-8")]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded}"},
    )


@router.get("/history/cache-stats")
def history_cache_stats(db: Session = Depends(get_db)):
    return get_history_cache_stats(db)


@router.post("/history/sync-all")
def sync_all_history_cache(db: Session = Depends(get_db)):
    return warm_up_all_history_cache(db)


# ---------------- Transactions ----------------


@router.get("/transactions", response_model=list[TransactionOut])
def list_transactions(
    asset_id: int | None = None,
    limit: int = Query(200, le=1000),
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    asset_map = {a.id: a for a in db.query(Asset).filter(Asset.account_id == account_id).all()}
    if not asset_map:
        return []
    q = (
        db.query(Transaction)
        .filter(Transaction.asset_id.in_(list(asset_map.keys())))
        .order_by(Transaction.tx_date.desc(), Transaction.id.desc())
    )
    if asset_id:
        q = q.filter(Transaction.asset_id == asset_id)
    txs = q.limit(limit).all()
    out = []
    for tx in txs:
        a = asset_map.get(tx.asset_id)
        out.append(
            TransactionOut(
                id=tx.id,
                asset_id=tx.asset_id,
                asset_code=a.code if a else "",
                asset_name=a.name if a else "",
                asset_type=a.asset_type if a else "",
                tx_type=tx.tx_type,
                tx_date=tx.tx_date,
                shares=tx.shares,
                price=tx.price,
                amount=tx.amount,
                fee=tx.fee,
                status=tx.status or "confirmed",
                confirm_nav_date=tx.confirm_nav_date,
                note=tx.note,
            )
        )
    return out


@router.post("/transactions", response_model=TransactionOut)
def create_transaction(
    payload: TransactionCreate,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    asset = db.query(Asset).filter(Asset.id == payload.asset_id, Asset.account_id == account_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="关联资产不存在")

    is_pending = payload.status == "pending" and payload.tx_type in ("buy", "dca", "rebalance_buy")
    if is_pending:
        price = 0.0
        shares = 0.0
        confirm_nav_d = payload.confirm_nav_date or payload.tx_date.date()
    else:
        price = payload.price or asset.price_cny or asset.current_price
        if not price or price <= 0:
            raise HTTPException(status_code=400, detail="请提供有效的成交单价（若尚未出净值可勾选在途待确认）")
        shares = payload.shares if (payload.shares and payload.shares > 0) else round(payload.amount / price, 8)
        confirm_nav_d = payload.confirm_nav_date

    tx = Transaction(
        asset_id=asset.id,
        tx_type=payload.tx_type,
        tx_date=payload.tx_date,
        shares=shares,
        price=price,
        amount=payload.amount,
        fee=0.0 if is_pending else payload.fee,
        status="pending" if is_pending else "confirmed",
        confirm_nav_date=confirm_nav_d,
        note=payload.note,
    )
    if payload.tx_type in ("buy", "dca", "rebalance_buy"):
        asset.is_holding = True
        if (asset.reserved_budget or 0.0) > 0:
            asset.reserved_budget = round(max(0.0, float(asset.reserved_budget) - float(payload.amount)), 2)
    db.add(tx)
    db.add(asset)
    db.flush()

    if payload.sync_funding and getattr(asset, "funding_asset_id", None):
        if payload.tx_type in ("buy", "dca", "rebalance_buy"):
            apply_funding_cashflow(
                db,
                funding_asset_id=asset.funding_asset_id,
                target_asset=asset,
                amount=payload.amount,
                direction="debit",
                tx_date=payload.tx_date,
                note_prefix="买入扣款" if payload.tx_type != "dca" else "定投扣款",
            )
        elif payload.tx_type in ("sell", "rebalance_sell"):
            net_proceeds = round(max(0.0, float(payload.amount) - float(payload.fee or 0.0)), 2)
            if net_proceeds > 0:
                apply_funding_cashflow(
                    db,
                    funding_asset_id=asset.funding_asset_id,
                    target_asset=asset,
                    amount=net_proceeds,
                    direction="credit",
                    tx_date=payload.tx_date,
                    note_prefix="卖出回款",
                )

    db.commit()
    db.refresh(tx)

    return TransactionOut(
        id=tx.id,
        asset_id=tx.asset_id,
        asset_code=asset.code,
        asset_name=asset.name,
        asset_type=asset.asset_type,
        tx_type=tx.tx_type,
        tx_date=tx.tx_date,
        shares=tx.shares,
        price=tx.price,
        amount=tx.amount,
        fee=tx.fee,
        status=tx.status or "confirmed",
        confirm_nav_date=tx.confirm_nav_date,
        note=tx.note,
    )


@router.post("/transactions/settle-pending")
def trigger_settle_pending(
    asset_id: int | None = None,
    notify_webhook: bool = False,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    return settle_pending_transactions(
        db,
        asset_id=asset_id,
        notify_webhook=notify_webhook,
        account_id=account_id,
    )


@router.post("/transactions/{tx_id}/confirm", response_model=TransactionOut)
def confirm_pending_transaction(
    tx_id: int,
    payload: TransactionConfirmRequest,
    db: Session = Depends(get_db),
):
    tx = db.query(Transaction).filter(Transaction.id == tx_id).first()
    if not tx:
        raise HTTPException(status_code=404, detail="交易记录不存在")
    asset = db.query(Asset).filter(Asset.id == tx.asset_id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="关联资产不存在")

    fee = payload.fee if payload.fee is not None else (
        tx.fee if tx.fee > 0 else round(tx.amount * _estimate_dca_fee_rate(asset) / 100.0, 2)
    )
    net_amount = max(0.0, tx.amount - fee)

    if payload.shares and payload.shares > 0:
        shares = round(payload.shares, 8)
        price = round(payload.price, 4) if (payload.price and payload.price > 0) else round(net_amount / shares, 4)
    else:
        price = payload.price or asset.price_cny or asset.current_price
        if not price or price <= 0:
            raise HTTPException(status_code=400, detail="请填写确认净值或确认份额")
        shares = round((net_amount if asset.asset_type == "otc_fund" else tx.amount) / price, 8)

    tx.price = round(price, 4)
    tx.shares = shares
    tx.fee = round(fee, 2)
    tx.status = "confirmed"
    if payload.note:
        tx.note = payload.note
    elif tx.note and "待确认" in tx.note:
        tx.note = f"{tx.note} · 已手动确认"
    db.add(tx)
    db.commit()
    db.refresh(tx)

    return TransactionOut(
        id=tx.id,
        asset_id=tx.asset_id,
        asset_code=asset.code,
        asset_name=asset.name,
        asset_type=asset.asset_type,
        tx_type=tx.tx_type,
        tx_date=tx.tx_date,
        shares=tx.shares,
        price=tx.price,
        amount=tx.amount,
        fee=tx.fee,
        status=tx.status or "confirmed",
        confirm_nav_date=tx.confirm_nav_date,
        note=tx.note,
    )


@router.delete("/transactions/{tx_id}")
def delete_transaction(tx_id: int, db: Session = Depends(get_db)):
    tx = db.query(Transaction).filter(Transaction.id == tx_id).first()
    if not tx:
        raise HTTPException(status_code=404, detail="交易记录不存在")
    db.delete(tx)
    db.commit()
    return {"deleted": True, "id": tx_id}


@router.patch("/transactions/{tx_id}", response_model=TransactionOut)
def update_transaction(tx_id: int, payload: TransactionUpdate, db: Session = Depends(get_db)):
    tx = db.query(Transaction).filter(Transaction.id == tx_id).first()
    if not tx:
        raise HTTPException(status_code=404, detail="交易记录不存在")
    data = payload.model_dump(exclude_unset=True)
    for k, v in data.items():
        setattr(tx, k, v)
    # 若只改了金额或单价且已确认，自动重算份额
    if (tx.status or "confirmed") == "confirmed" and ("amount" in data or "price" in data) and "shares" not in data and tx.price > 0:
        tx.shares = round(tx.amount / tx.price, 8)
    db.add(tx)
    db.commit()
    db.refresh(tx)
    asset = db.query(Asset).filter(Asset.id == tx.asset_id).first()
    return TransactionOut(
        id=tx.id,
        asset_id=tx.asset_id,
        asset_code=asset.code if asset else "",
        asset_name=asset.name if asset else "",
        asset_type=asset.asset_type if asset else "",
        tx_type=tx.tx_type,
        tx_date=tx.tx_date,
        shares=tx.shares,
        price=tx.price,
        amount=tx.amount,
        fee=tx.fee,
        status=tx.status or "confirmed",
        confirm_nav_date=tx.confirm_nav_date,
        note=tx.note,
    )


# ---------------- 期初持仓快捷导入 & 自动定投执行 ----------------


@router.post("/holdings/init-batch")
def init_holdings_batch(
    payload: InitialHoldingBatchRequest,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    try:
        return apply_initial_holdings(db, [it.model_dump() for it in payload.items], account_id=account_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/dca/run-now")
def run_auto_dca_now(
    asset_id: int | None = None,
    notify_webhook: bool = True,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    return execute_auto_dca(
        db,
        notify_webhook=notify_webhook,
        force_asset_id=asset_id,
        account_id=account_id,
    )


# ---------------- Sync & Scheduler ----------------


@router.post("/sync/now")
def trigger_sync(
    include_details: bool = True,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    res = sync_all_assets(db, include_details=include_details, sync_type="manual_all", account_id=account_id)
    settled = settle_pending_transactions(db, notify_webhook=False, account_id=account_id)
    alerts = evaluate_rebalance_rules(
        db,
        limit_changes=res.get("limit_changes"),
        fee_changes=res.get("fee_changes"),
        account_id=account_id,
    )
    return {**res, "settled_pending": settled, "triggered_alerts": alerts}


@router.get("/sync/status")
def sync_status(db: Session = Depends(get_db)):
    logs = db.query(SyncLog).order_by(SyncLog.created_at.desc()).limit(25).all()
    return {
        "jobs": get_scheduler_jobs(),
        "logs": [
            {
                "id": l.id,
                "sync_type": l.sync_type,
                "status": l.status,
                "updated_count": l.updated_count,
                "duration_ms": l.duration_ms,
                "summary": l.summary,
                "created_at": l.created_at.isoformat(),
            }
            for l in logs
        ],
    }


# ---------------- Rebalance & Rules ----------------


@router.post("/rebalance/calculate")
def rebalance_calculate(
    payload: RebalanceCalcRequest,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    return calculate_rebalance_plan(
        db,
        mode=payload.mode,
        cash_amount=payload.cash_amount,
        min_trade_amount=payload.min_trade_amount,
        use_groups=payload.use_groups,
        account_id=account_id,
        include_drip_budget=payload.include_drip_budget,
    )


class RebalanceExecuteItem(BaseModel):
    asset_id: int
    action: str
    trade_amount: float
    estimated_fee: float = 0.0
    price_cny: float


class RebalanceExecuteRequest(BaseModel):
    items: list[RebalanceExecuteItem]
    note: str = "智能调仓一键记账"
    sync_funding: bool = True


@router.post("/rebalance/execute")
def rebalance_execute(payload: RebalanceExecuteRequest, db: Session = Depends(get_db)):
    created = 0
    now = datetime.now()
    explicit_asset_ids = {
        it.asset_id for it in payload.items
        if it.action in ("buy", "sell") and it.trade_amount > 0 and it.price_cny > 0
    }
    for it in payload.items:
        if it.action not in ("buy", "sell") or it.trade_amount <= 0 or it.price_cny <= 0:
            continue
        tx_type = "rebalance_buy" if it.action == "buy" else "rebalance_sell"
        shares = round(it.trade_amount / it.price_cny, 8)
        asset_row = db.query(Asset).filter(Asset.id == it.asset_id).first()
        if it.action == "buy" and asset_row and (asset_row.reserved_budget or 0.0) > 0:
            asset_row.reserved_budget = round(max(0.0, float(asset_row.reserved_budget) - float(it.trade_amount)), 2)
            db.add(asset_row)
        db.add(
            Transaction(
                asset_id=it.asset_id,
                tx_type=tx_type,
                tx_date=now,
                shares=shares,
                price=it.price_cny,
                amount=it.trade_amount,
                fee=it.estimated_fee,
                note=payload.note,
            )
        )
        db.flush()
        if (
            payload.sync_funding
            and asset_row
            and getattr(asset_row, "funding_asset_id", None)
            and asset_row.funding_asset_id not in explicit_asset_ids
        ):
            if it.action == "buy":
                apply_funding_cashflow(
                    db,
                    funding_asset_id=asset_row.funding_asset_id,
                    target_asset=asset_row,
                    amount=it.trade_amount,
                    direction="debit",
                    tx_date=now,
                    note_prefix="调仓买入扣款",
                )
            else:
                net_proceeds = round(max(0.0, float(it.trade_amount) - float(it.estimated_fee or 0.0)), 2)
                if net_proceeds > 0:
                    apply_funding_cashflow(
                        db,
                        funding_asset_id=asset_row.funding_asset_id,
                        target_asset=asset_row,
                        amount=net_proceeds,
                        direction="credit",
                        tx_date=now,
                        note_prefix="调仓卖出回款",
                    )
        created += 1
    db.commit()
    return {"executed": created}


class BatchWeightsRequest(BaseModel):
    weights: dict[int, float] = {}
    group_weights: dict[int, float] = {}


@router.post("/rebalance/weights")
def update_target_weights(
    payload: BatchWeightsRequest,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    updated = 0
    for aid, w in payload.weights.items():
        asset = db.query(Asset).filter(Asset.id == aid, Asset.account_id == account_id).first()
        if asset:
            asset.target_weight = round(max(0.0, min(100.0, float(w))), 2)
            db.add(asset)
            updated += 1
    for gid, w in payload.group_weights.items():
        grp = db.query(AssetGroup).filter(AssetGroup.id == gid, AssetGroup.account_id == account_id).first()
        if grp:
            grp.target_weight = round(max(0.0, min(100.0, float(w))), 2)
            db.add(grp)
            updated += 1
    db.commit()
    return {"updated": updated}


def _serialize_rule(
    r: RebalanceRule,
    asset_map: dict[int, Asset],
    group_map: dict[int, AssetGroup],
) -> dict[str, Any]:
    d = {c.name: getattr(r, c.name) for c in r.__table__.columns}
    t_asset_ids: list[int] = list(r.target_asset_ids or [])
    if not t_asset_ids and r.asset_id:
        t_asset_ids = [r.asset_id]
    t_group_ids: list[int] = list(r.target_group_ids or [])

    labels: list[dict[str, Any]] = []
    for gid in t_group_ids:
        g = group_map.get(gid)
        if g:
            labels.append({"type": "group", "id": g.id, "name": g.name, "code": None, "color": g.color})
    for aid in t_asset_ids:
        a = asset_map.get(aid)
        if a:
            labels.append({"type": "asset", "id": a.id, "name": a.name, "code": a.code, "color": None})

    d["target_asset_ids"] = t_asset_ids
    d["target_group_ids"] = t_group_ids
    d["target_labels"] = labels

    if len(labels) == 0:
        d["asset_name"] = "全部标的"
        d["asset_code"] = None
    elif len(labels) == 1 and labels[0]["type"] == "asset":
        d["asset_name"] = labels[0]["name"]
        d["asset_code"] = labels[0]["code"]
    else:
        d["asset_name"] = "、".join(lb["name"] for lb in labels[:3]) + (f" 等{len(labels)}项" if len(labels) > 3 else "")
        d["asset_code"] = None
    return d


def _normalize_rule_targets(data: dict[str, Any]) -> None:
    """规范化规则绑定目标：同步 target_asset_ids / target_group_ids 与向后兼容的 asset_id."""
    has_multi = "target_asset_ids" in data or "target_group_ids" in data
    if has_multi:
        a_ids = [int(x) for x in (data.get("target_asset_ids") or [])]
        g_ids = [int(x) for x in (data.get("target_group_ids") or [])]
        data["target_asset_ids"] = list(dict.fromkeys(a_ids)) if a_ids else None
        data["target_group_ids"] = list(dict.fromkeys(g_ids)) if g_ids else None
        if len(a_ids) == 1 and not g_ids:
            data["asset_id"] = a_ids[0]
        else:
            data["asset_id"] = None
    elif data.get("asset_id") is not None:
        data["target_asset_ids"] = [int(data["asset_id"])]


@router.get("/rules", response_model=list[RebalanceRuleOut])
def list_rules(account_id: int = Depends(get_account_id), db: Session = Depends(get_db)):
    rules = (
        db.query(RebalanceRule)
        .filter(RebalanceRule.account_id == account_id)
        .order_by(RebalanceRule.id.desc())
        .all()
    )
    asset_map = {a.id: a for a in db.query(Asset).filter(Asset.account_id == account_id).all()}
    group_map = {g.id: g for g in db.query(AssetGroup).filter(AssetGroup.account_id == account_id).all()}
    return [_serialize_rule(r, asset_map, group_map) for r in rules]


@router.post("/rules", response_model=RebalanceRuleOut)
def create_rule(
    payload: RebalanceRuleCreate,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    data = payload.model_dump()
    _normalize_rule_targets(data)
    rule = RebalanceRule(account_id=account_id, **data)
    db.add(rule)
    db.commit()
    db.refresh(rule)
    asset_map = {a.id: a for a in db.query(Asset).filter(Asset.account_id == account_id).all()}
    group_map = {g.id: g for g in db.query(AssetGroup).filter(AssetGroup.account_id == account_id).all()}
    return _serialize_rule(rule, asset_map, group_map)


@router.patch("/rules/{rule_id}", response_model=RebalanceRuleOut)
def update_rule(
    rule_id: int,
    payload: RebalanceRuleUpdate,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    rule = (
        db.query(RebalanceRule)
        .filter(RebalanceRule.id == rule_id, RebalanceRule.account_id == account_id)
        .first()
    )
    if not rule:
        raise HTTPException(status_code=404, detail="规则不存在")
    data = payload.model_dump(exclude_unset=True)
    _normalize_rule_targets(data)
    for k, v in data.items():
        setattr(rule, k, v)
    db.add(rule)
    db.commit()
    db.refresh(rule)
    asset_map = {a.id: a for a in db.query(Asset).filter(Asset.account_id == account_id).all()}
    group_map = {g.id: g for g in db.query(AssetGroup).filter(AssetGroup.account_id == account_id).all()}
    return _serialize_rule(rule, asset_map, group_map)


@router.delete("/rules/{rule_id}")
def delete_rule(
    rule_id: int,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    rule = (
        db.query(RebalanceRule)
        .filter(RebalanceRule.id == rule_id, RebalanceRule.account_id == account_id)
        .first()
    )
    if not rule:
        raise HTTPException(status_code=404, detail="规则不存在")
    db.delete(rule)
    db.commit()
    return {"deleted": True}


@router.post("/rules/evaluate")
def run_rule_evaluation(
    force: bool = True,
    rule_id: int | None = None,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    alerts = evaluate_rebalance_rules(db, force_check=force, rule_id=rule_id, account_id=account_id)
    return {"triggered_count": len(alerts), "alerts": alerts}


# ---------------- Webhooks & Alerts ----------------


@router.get("/webhooks", response_model=list[WebhookChannelOut])
def list_webhooks(db: Session = Depends(get_db)):
    return db.query(WebhookChannel).order_by(WebhookChannel.id.asc()).all()


@router.post("/webhooks", response_model=WebhookChannelOut)
def create_webhook(payload: WebhookChannelCreate, db: Session = Depends(get_db)):
    ch = WebhookChannel(**payload.model_dump())
    db.add(ch)
    db.commit()
    db.refresh(ch)
    return ch


@router.patch("/webhooks/{channel_id}", response_model=WebhookChannelOut)
def update_webhook(channel_id: int, payload: WebhookChannelUpdate, db: Session = Depends(get_db)):
    ch = db.query(WebhookChannel).filter(WebhookChannel.id == channel_id).first()
    if not ch:
        raise HTTPException(status_code=404, detail="通道不存在")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(ch, k, v)
    db.add(ch)
    db.commit()
    db.refresh(ch)
    return ch


@router.delete("/webhooks/{channel_id}")
def delete_webhook(channel_id: int, db: Session = Depends(get_db)):
    ch = db.query(WebhookChannel).filter(WebhookChannel.id == channel_id).first()
    if not ch:
        raise HTTPException(status_code=404, detail="通道不存在")
    db.delete(ch)
    db.commit()
    return {"deleted": True}


@router.post("/webhooks/{channel_id}/test")
def test_webhook(channel_id: int, db: Session = Depends(get_db)):
    ch = db.query(WebhookChannel).filter(WebhookChannel.id == channel_id).first()
    if not ch:
        raise HTTPException(status_code=404, detail="通道不存在")
    ok, detail = send_webhook_message(
        ch,
        "追风灵投 · 测试推送",
        "这是一条来自 **追风灵投** 的测试提醒消息。\n\n当你的组合触发仓位偏离、场内基金高溢价、场外基金限购变动或急跌定投规则时，系统将实时推送至此群机器人。",
    )
    return {"ok": ok, "detail": detail}


@router.get("/alerts", response_model=list[AlertLogOut])
def list_alerts(
    limit: int = Query(50, le=200),
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    return (
        db.query(AlertLog)
        .filter(AlertLog.account_id == account_id)
        .order_by(AlertLog.created_at.desc())
        .limit(limit)
        .all()
    )


@router.post("/alerts/{alert_id}/read")
def mark_alert_read(
    alert_id: int,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    a = db.query(AlertLog).filter(AlertLog.id == alert_id, AlertLog.account_id == account_id).first()
    if a:
        a.is_read = True
        db.commit()
    return {"ok": True}


@router.post("/alerts/read-all")
def mark_all_alerts_read(
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    db.query(AlertLog).filter(
        AlertLog.account_id == account_id, AlertLog.is_read.is_(False)
    ).update({"is_read": True})
    db.commit()
    return {"ok": True}


# ---------------- Multi-Product Backtest ----------------


@router.post("/backtest/run")
def execute_backtest(payload: BacktestRequest, db: Session = Depends(get_db)):
    try:
        return run_backtest(payload, db=db)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"回测执行异常：{exc}")


@router.post("/backtest/export")
def export_backtest_csv(payload: BacktestRequest, db: Session = Depends(get_db)):
    try:
        res = run_backtest(payload, db=db)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    buf = io.StringIO()
    buf.write("\ufeff")
    writer = csv.writer(buf)

    # 第一部分：策略量化指标对比汇总
    writer.writerow(["=== 多策略回测指标汇总 ==="])
    writer.writerow([
        "策略名称", "总投入(CNY)", "期末总资产(CNY)", "净收益(CNY)",
        "累计收益率(%)", "年化CAGR(%)", "年化XIRR(%)", "最大回撤(%)",
        "最大回撤区间", "年化波动率(%)", "夏普比率", "调仓次数", "累计手续费(CNY)"
    ])
    all_strats = [res["primary"], *res["comparisons"]]
    for st in all_strats:
        m = st["metrics"]
        writer.writerow([
            st["label"], m["total_invested"], m["final_value"], m["total_profit"],
            m["total_return_pct"], m["cagr_pct"], m["xirr_pct"] if m["xirr_pct"] is not None else "",
            m["max_drawdown_pct"], m["max_drawdown_period"], m["annual_volatility_pct"],
            m["sharpe_ratio"], m["rebalance_count"], m["total_fees"],
        ])

    writer.writerow([])
    writer.writerow(["=== 主策略日度净值与回撤曲线 ==="])
    writer.writerow(["日期", "累计投入本金(CNY)", "组合总市值(CNY)", "累计收益率(%)", "回撤深度(%)"])
    for pt in res["primary"]["curve"]:
        writer.writerow([pt["date"], pt["invested"], pt["value"], pt["return_pct"], pt["drawdown_pct"]])

    filename = f"追风灵投_回测报告_{res['actual_start_date']}_{res['actual_end_date']}.csv"
    encoded = quote(filename)
    return StreamingResponse(
        iter([buf.getvalue().encode("utf-8")]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded}"},
    )


# ---------------- Custom Asset Groups (投资组合) ----------------


@router.get("/groups")
def list_groups(account_id: int = Depends(get_account_id), db: Session = Depends(get_db)):
    return enrich_groups(db, account_id=account_id)


@router.post("/groups")
def create_group(
    payload: AssetGroupCreate,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    group = AssetGroup(
        account_id=account_id,
        name=payload.name.strip(),
        description=payload.description.strip() if payload.description else None,
        color=payload.color or "#4F46E5",
        target_weight=payload.target_weight,
    )
    db.add(group)
    db.flush()

    unique_ids = list(dict.fromkeys(payload.asset_ids))
    if unique_ids:
        valid_ids = [
            a.id
            for a in db.query(Asset.id)
            .filter(Asset.account_id == account_id, Asset.id.in_(unique_ids))
            .all()
        ]
        for aid in valid_ids:
            db.add(AssetGroupMember(group_id=group.id, asset_id=aid))

        if payload.sync_to_allocation:
            db.query(AllocationItem).filter(
                AllocationItem.account_id == account_id,
                AllocationItem.item_type == "asset",
                AllocationItem.asset_id.in_(valid_ids),
            ).delete(synchronize_session=False)
            max_order = db.query(AllocationItem).filter(AllocationItem.account_id == account_id).count()
            db.add(
                AllocationItem(
                    account_id=account_id,
                    item_type="group",
                    group_id=group.id,
                    target_weight=payload.target_weight,
                    color=group.color,
                    sort_order=max_order,
                )
            )
    elif payload.sync_to_allocation:
        max_order = db.query(AllocationItem).filter(AllocationItem.account_id == account_id).count()
        db.add(
            AllocationItem(
                account_id=account_id,
                item_type="group",
                group_id=group.id,
                target_weight=payload.target_weight,
                color=group.color,
                sort_order=max_order,
            )
        )

    db.commit()
    for g in enrich_groups(db, account_id=account_id):
        if g["id"] == group.id:
            return g
    raise HTTPException(status_code=500, detail="创建组合失败")


@router.patch("/groups/{group_id}")
def update_group(
    group_id: int,
    payload: AssetGroupUpdate,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    group = db.query(AssetGroup).filter(AssetGroup.id == group_id, AssetGroup.account_id == account_id).first()
    if not group:
        raise HTTPException(status_code=404, detail="投资组合不存在")

    data = payload.model_dump(exclude_unset=True)
    asset_ids = data.pop("asset_ids", None)
    for k, v in data.items():
        setattr(group, k, v)

    if asset_ids is not None:
        db.query(AssetGroupMember).filter(AssetGroupMember.group_id == group.id).delete()
        unique_ids = list(dict.fromkeys(asset_ids))
        if unique_ids:
            valid_ids = [
                a.id
                for a in db.query(Asset.id)
                .filter(Asset.account_id == account_id, Asset.id.in_(unique_ids))
                .all()
            ]
            for aid in valid_ids:
                db.add(AssetGroupMember(group_id=group.id, asset_id=aid))

    alloc_row = (
        db.query(AllocationItem)
        .filter(
            AllocationItem.account_id == account_id,
            AllocationItem.item_type == "group",
            AllocationItem.group_id == group.id,
        )
        .first()
    )
    if alloc_row:
        if "target_weight" in data:
            alloc_row.target_weight = group.target_weight
        if "color" in data:
            alloc_row.color = group.color

    db.add(group)
    db.commit()
    for g in enrich_groups(db, account_id=account_id):
        if g["id"] == group.id:
            return g
    raise HTTPException(status_code=404, detail="投资组合不存在")


@router.delete("/groups/{group_id}")
def delete_group(
    group_id: int,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    group = db.query(AssetGroup).filter(AssetGroup.id == group_id, AssetGroup.account_id == account_id).first()
    if not group:
        raise HTTPException(status_code=404, detail="投资组合不存在")
    db.query(AllocationItem).filter(
        AllocationItem.account_id == account_id,
        AllocationItem.item_type == "group",
        AllocationItem.group_id == group.id,
    ).delete()
    db.delete(group)
    db.commit()
    return {"deleted": True, "id": group_id}


# ---------------- Custom Allocation Panel (首页资产配置与偏离自定义项) ----------------


@router.get("/allocations")
def list_allocations(account_id: int = Depends(get_account_id), db: Session = Depends(get_db)):
    assets = enrich_assets(db, account_id=account_id)
    groups = enrich_groups(db, assets, account_id=account_id)
    return get_custom_allocations(db, assets, groups, account_id=account_id)


@router.post("/allocations")
def add_allocation_item(
    payload: AllocationItemCreate,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    if payload.item_type == "group":
        if not payload.group_id:
            raise HTTPException(status_code=400, detail="请选择要添加的投资组合")
        group = (
            db.query(AssetGroup)
            .filter(AssetGroup.id == payload.group_id, AssetGroup.account_id == account_id)
            .first()
        )
        if not group:
            raise HTTPException(status_code=404, detail="投资组合不存在")
        dup = (
            db.query(AllocationItem)
            .filter(
                AllocationItem.account_id == account_id,
                AllocationItem.item_type == "group",
                AllocationItem.group_id == group.id,
            )
            .first()
        )
        if dup:
            raise HTTPException(status_code=400, detail="该投资组合已在配置面板中")
        item = AllocationItem(
            account_id=account_id,
            item_type="group",
            group_id=group.id,
            target_weight=payload.target_weight if payload.target_weight is not None else group.target_weight,
            color=payload.color or group.color,
            sort_order=db.query(AllocationItem).filter(AllocationItem.account_id == account_id).count(),
        )
    else:
        if not payload.asset_id:
            raise HTTPException(status_code=400, detail="请选择要添加的产品")
        asset = (
            db.query(Asset)
            .filter(Asset.id == payload.asset_id, Asset.account_id == account_id)
            .first()
        )
        if not asset:
            raise HTTPException(status_code=404, detail="产品不存在")
        dup = (
            db.query(AllocationItem)
            .filter(
                AllocationItem.account_id == account_id,
                AllocationItem.item_type == "asset",
                AllocationItem.asset_id == asset.id,
            )
            .first()
        )
        if dup:
            raise HTTPException(status_code=400, detail="该产品已在配置面板中")
        idx = db.query(AllocationItem).filter(AllocationItem.account_id == account_id).count()
        item = AllocationItem(
            account_id=account_id,
            item_type="asset",
            asset_id=asset.id,
            target_weight=payload.target_weight if payload.target_weight is not None else asset.target_weight,
            color=payload.color or DEFAULT_PALETTE[idx % len(DEFAULT_PALETTE)],
            sort_order=idx,
        )

    db.add(item)
    db.commit()
    return get_custom_allocations(db, account_id=account_id)


@router.patch("/allocations/{item_id}")
def update_allocation_item(
    item_id: int,
    payload: AllocationItemUpdate,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    item = (
        db.query(AllocationItem)
        .filter(AllocationItem.id == item_id, AllocationItem.account_id == account_id)
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="配置项不存在")
    data = payload.model_dump(exclude_unset=True)
    for k, v in data.items():
        setattr(item, k, v)
    if "target_weight" in data and data["target_weight"] is not None:
        if item.item_type == "group" and item.group_id:
            g = db.query(AssetGroup).filter(AssetGroup.id == item.group_id, AssetGroup.account_id == account_id).first()
            if g:
                g.target_weight = data["target_weight"]
        elif item.item_type == "asset" and item.asset_id:
            a = db.query(Asset).filter(Asset.id == item.asset_id, Asset.account_id == account_id).first()
            if a:
                a.target_weight = data["target_weight"]
    db.commit()
    return get_custom_allocations(db, account_id=account_id)


@router.delete("/allocations/{item_id}")
def delete_allocation_item(
    item_id: int,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    item = (
        db.query(AllocationItem)
        .filter(AllocationItem.id == item_id, AllocationItem.account_id == account_id)
        .first()
    )
    if not item:
        raise HTTPException(status_code=404, detail="配置项不存在")
    db.delete(item)
    db.commit()
    return get_custom_allocations(db, account_id=account_id)


@router.post("/allocations/reset")
def reset_allocations(account_id: int = Depends(get_account_id), db: Session = Depends(get_db)):
    db.query(AllocationItem).filter(AllocationItem.account_id == account_id).delete()
    db.commit()
    bootstrap_default_allocations(db, account_id=account_id)
    return get_custom_allocations(db, account_id=account_id)


# ---------------- System Reset / Demo (仅重置当前账户，不影响其它账户) ----------------


@router.post("/system/reset")
def reset_system(
    seed_demo: bool = False,
    account_id: int = Depends(get_account_id),
    db: Session = Depends(get_db),
):
    asset_ids = [a.id for a in db.query(Asset.id).filter(Asset.account_id == account_id).all()]
    group_ids = [g.id for g in db.query(AssetGroup.id).filter(AssetGroup.account_id == account_id).all()]
    db.query(AlertLog).filter(AlertLog.account_id == account_id).delete(synchronize_session=False)
    db.query(AllocationItem).filter(AllocationItem.account_id == account_id).delete(synchronize_session=False)
    if group_ids:
        db.query(AssetGroupMember).filter(AssetGroupMember.group_id.in_(group_ids)).delete(synchronize_session=False)
    db.query(AssetGroup).filter(AssetGroup.account_id == account_id).delete(synchronize_session=False)
    if asset_ids:
        db.query(Transaction).filter(Transaction.asset_id.in_(asset_ids)).delete(synchronize_session=False)
        db.query(PriceHistory).filter(PriceHistory.asset_id.in_(asset_ids)).delete(synchronize_session=False)
    db.query(RebalanceRule).filter(RebalanceRule.account_id == account_id).delete(synchronize_session=False)
    db.query(Asset).filter(Asset.account_id == account_id).delete(synchronize_session=False)
    db.commit()
    if seed_demo:
        res = seed_demo_data(db, fetch_live=True, account_id=account_id)
        bootstrap_default_allocations(db, account_id=account_id)
        return res
    return {"reset": True, "seeded": False, "account_id": account_id}
