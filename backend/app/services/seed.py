from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from app.models.models import Account, AlertLog, Asset, RebalanceRule, Transaction
from app.services.market_data import sync_all_assets


def seed_demo_data(db: Session, fetch_live: bool = True, account_id: int = 1) -> dict:
    """初始化全品类示例投资组合（场外基金 + 场内ETF + 黄金 + 加密货币 + A股），按账户隔离."""
    if db.query(Account).filter(Account.id == account_id).first() is None:
        db.add(Account(id=account_id, name="默认主账户", description="默认投资账户", color="#4F46E5", is_default=(account_id == 1)))
        db.commit()

    if db.query(Asset).filter(Asset.account_id == account_id).count() > 0:
        return {"seeded": False, "message": "当前账户已有数据"}

    demo_assets = [
        Asset(
            code="110011",
            name="易方达优质精选混合(QDII)A",
            asset_type="otc_fund",
            market="CN_FUND",
            currency="CNY",
            is_holding=True,
            is_watchlist=True,
            target_weight=20.0,
            dca_amount=1500.0,
            dca_frequency="monthly",
            current_price=4.0276,
            price_cny=4.0276,
            change_pct=-0.01,
            purchase_status="限大额",
            redeem_status="开放赎回",
            daily_limit_amount=50000.0,
            daily_limit_note="限大额(单日累计购买上限50000元)",
            purchase_fee_origin=1.50,
            purchase_fee_discount=0.15,
            management_fee=1.20,
            custodian_fee=0.20,
            service_fee=0.0,
            holding_fee_total=1.40,
            fund_company="易方达基金",
            fund_manager="张坤,彭珂",
            fund_type="QDII-混合偏股",
            fund_scale_yi=66.84,
            risk_level="R4 中高风险",
        ),
        Asset(
            code="510300",
            name="沪深300ETF华泰柏瑞",
            asset_type="etf",
            market="SH",
            currency="CNY",
            is_holding=True,
            is_watchlist=True,
            target_weight=25.0,
            dca_amount=2000.0,
            dca_frequency="monthly",
            current_price=4.151,
            price_cny=4.151,
            change_pct=-0.19,
            iopv=4.1515,
            premium_rate=-0.01,
            trade_commission_rate=0.01,
            management_fee=0.15,
            custodian_fee=0.05,
            service_fee=0.0,
            holding_fee_total=0.20,
            fund_scale_yi=2328.83,
            fund_type="股票型ETF",
        ),
        Asset(
            code="513100",
            name="纳指ETF国泰",
            asset_type="etf",
            market="SH",
            currency="CNY",
            is_holding=True,
            is_watchlist=True,
            target_weight=15.0,
            dca_amount=1000.0,
            dca_frequency="monthly",
            current_price=2.163,
            price_cny=2.163,
            change_pct=-0.60,
            iopv=1.8384,
            premium_rate=17.66,
            trade_commission_rate=0.01,
            management_fee=0.60,
            custodian_fee=0.20,
            service_fee=0.0,
            holding_fee_total=0.80,
            fund_scale_yi=209.48,
            fund_type="QDII-ETF",
        ),
        Asset(
            code="518880",
            name="华安黄金ETF",
            asset_type="gold",
            market="SH",
            currency="CNY",
            is_holding=True,
            is_watchlist=True,
            target_weight=20.0,
            dca_amount=1500.0,
            dca_frequency="monthly",
            current_price=7.348,
            price_cny=7.348,
            change_pct=-0.85,
            iopv=7.347,
            premium_rate=0.01,
            trade_commission_rate=0.01,
            management_fee=0.50,
            custodian_fee=0.10,
            holding_fee_total=0.60,
            fund_type="商品型黄金ETF",
        ),
        Asset(
            code="BTC",
            name="比特币 (Bitcoin)",
            asset_type="crypto",
            market="CRYPTO",
            currency="USDT",
            is_holding=True,
            is_watchlist=True,
            target_weight=10.0,
            dca_amount=1000.0,
            dca_frequency="monthly",
            current_price=60000.0,
            price_cny=420000.0,
            fx_rate_cny=7.0,
            change_pct=1.45,
            spread_rate=0.10,
        ),
        Asset(
            code="600519",
            name="贵州茅台",
            asset_type="stock",
            market="SH",
            currency="CNY",
            is_holding=True,
            is_watchlist=True,
            target_weight=10.0,
            dca_amount=0.0,
            dca_frequency="none",
            current_price=1481.78,
            price_cny=1481.78,
            change_pct=0.05,
            trade_commission_rate=0.015,
            stamp_duty_rate=0.05,
            pe_ttm=22.55,
            pb=6.83,
        ),
        Asset(
            code="000961",
            name="天弘沪深300ETF联接A",
            asset_type="otc_fund",
            market="CN_FUND",
            currency="CNY",
            is_holding=False,
            is_watchlist=True,
            target_weight=0.0,
            dca_amount=0.0,
            dca_frequency="none",
            current_price=1.42,
            price_cny=1.42,
            change_pct=0.12,
            purchase_status="开放申购",
            redeem_status="开放赎回",
            purchase_fee_origin=1.00,
            purchase_fee_discount=0.10,
            management_fee=0.50,
            custodian_fee=0.10,
            holding_fee_total=0.60,
        ),
        Asset(
            code="AU9999",
            name="上海黄金 Au99.99 (现货)",
            asset_type="gold",
            market="SGE",
            currency="CNY",
            is_holding=False,
            is_watchlist=True,
            target_weight=0.0,
            dca_amount=0.0,
            dca_frequency="none",
            current_price=773.80,
            price_cny=773.80,
            change_pct=0.35,
            spread_rate=0.15,
        ),
        Asset(
            code="ETH",
            name="以太坊 (Ethereum)",
            asset_type="crypto",
            market="CRYPTO",
            currency="USDT",
            is_holding=False,
            is_watchlist=True,
            target_weight=0.0,
            dca_amount=0.0,
            dca_frequency="none",
            current_price=2800.0,
            price_cny=19600.0,
            fx_rate_cny=7.0,
            change_pct=0.80,
            spread_rate=0.10,
        ),
    ]

    for a in demo_assets:
        a.account_id = account_id
        db.add(a)
    db.flush()

    asset_map = {a.code: a for a in demo_assets}

    # 先拉取真实最新行情和深度档案，确保示例数据真实鲜活
    if fetch_live:
        try:
            sync_all_assets(db, include_details=True, sync_type="initial_seed", account_id=account_id)
        except Exception:
            pass

    # 生成过去 10 个月的示例定投流水（构造轻微仓位偏离，便于直接体验调仓测算与提醒）
    now = datetime.now()
    dca_plan = [
        ("110011", 10, 2600.0, 0.96, 0.0015),  # 略低配
        ("510300", 10, 3800.0, 0.93, 0.0001),  # 接近目标
        ("513100", 10, 3200.0, 0.85, 0.0001),  # 涨幅大导致超配
        ("518880", 10, 3400.0, 0.82, 0.0001),  # 黄金涨幅大导致超配
        ("BTC", 8, 1900.0, 0.88, 0.0010),      # 加密定投
        ("600519", 1, 14800.0, 0.99, 0.00015), # 1手股票
    ]

    for code, count, amt, price_ratio_start, fee_rate in dca_plan:
        a = asset_map[code]
        cur_p = a.price_cny or 10.0
        for idx in range(count):
            tx_dt = now - timedelta(days=30 * (count - idx))
            # 模拟逐步演进的价格轨迹
            factor = price_ratio_start + (1.0 - price_ratio_start) * (idx / max(1, count))
            tx_price = round(cur_p * factor, 4)
            shares = round(amt / tx_price, 6)
            fee = round(amt * fee_rate, 2)
            db.add(
                Transaction(
                    asset_id=a.id,
                    tx_type="buy" if code == "600519" else "dca",
                    tx_date=tx_dt,
                    shares=shares,
                    price=tx_price,
                    amount=amt,
                    fee=fee,
                    note="系统示例定投记录" if code != "600519" else "示例建仓 10 股",
                )
            )

    # 默认调仓与风险监控规则
    rules = [
        RebalanceRule(
            name="全组合仓位绝对偏离 ±5% 提醒",
            rule_type="weight_deviation",
            asset_id=None,
            threshold_value=5.0,
            compare_mode="abs_deviation",
            schedule_desc="每次行情同步自动巡检",
            cooldown_hours=24,
            enabled=True,
        ),
        RebalanceRule(
            name="场内基金（ETF/LOF）高溢价 > 2% 预警",
            rule_type="etf_premium",
            asset_id=None,
            threshold_value=2.0,
            compare_mode="gt",
            schedule_desc="盘中每 5 分钟巡检",
            cooldown_hours=12,
            enabled=True,
        ),
        RebalanceRule(
            name="场外基金限购额度 ≤ 5万元 监控",
            rule_type="fund_limit",
            asset_id=None,
            threshold_value=50000.0,
            compare_mode="lt",
            schedule_desc="每日 08:45 / 13:15 巡检",
            cooldown_hours=24,
            enabled=True,
        ),
        RebalanceRule(
            name="标的急跌 ≥ 3% 定投加仓机会",
            rule_type="price_drop",
            asset_id=None,
            threshold_value=3.0,
            compare_mode="lt",
            schedule_desc="盘中及 14:50 估值刷新后巡检",
            cooldown_hours=12,
            enabled=True,
        ),
    ]
    for r in rules:
        r.account_id = account_id
        db.add(r)

    db.add(
        AlertLog(
            account_id=account_id,
            severity="info",
            title="欢迎使用追风灵投",
            message="已为你初始化涵盖场外基金、场内ETF、黄金、加密货币和A股的示例组合并拉取实时行情。你可在「提醒与设置」中随时一键清空并录入真实持仓。",
            suggestion="前往「提醒与设置」配置飞书/钉钉/企业微信 Webhook，即可实时接收调仓和高溢价预警。",
            webhook_status="none",
            is_read=False,
        )
    )

    db.commit()
    return {"seeded": True, "asset_count": len(demo_assets)}
