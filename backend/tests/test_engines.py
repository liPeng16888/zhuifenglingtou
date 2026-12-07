from datetime import date, datetime, timedelta
import pandas as pd
import numpy as np
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.core.database import Base
from app.models.models import Asset, RebalanceRule, Transaction
from app.schemas.schemas import BacktestAssetItem
from app.services.backtest import simulate_portfolio
from app.services.portfolio import compute_xirr, enrich_assets
from app.services.rebalance import calculate_rebalance_plan, evaluate_rebalance_rules
from app.services.webhook import _build_dingtalk_request, _build_feishu_payload, _build_wecom_payload


def _make_memory_db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=engine)
    Session = sessionmaker(bind=engine)
    return Session()


def test_xirr_positive_return():
    t0 = datetime(2024, 1, 1)
    t1 = datetime(2025, 1, 1)
    xirr = compute_xirr([(t0, -10000.0), (t1, 11200.0)])
    assert xirr is not None
    assert 11.8 <= xirr <= 12.2


def test_rebalance_cashflow_and_full():
    db = _make_memory_db()
    a1 = Asset(
        code="510300", name="沪深300ETF", asset_type="etf",
        target_weight=50.0, current_price=4.0, price_cny=4.0, premium_rate=0.05,
        trade_commission_rate=0.01,
    )
    a2 = Asset(
        code="518880", name="黄金ETF", asset_type="gold",
        target_weight=50.0, current_price=7.0, price_cny=7.0, premium_rate=3.2,
        trade_commission_rate=0.01,
    )
    db.add_all([a1, a2])
    db.flush()

    # a1 价值 8000 (80%), a2 价值 2000 (20%)
    db.add(Transaction(asset_id=a1.id, tx_type="buy", tx_date=datetime(2025, 1, 1), shares=2000, price=4.0, amount=8000, fee=1))
    db.add(Transaction(asset_id=a2.id, tx_type="buy", tx_date=datetime(2025, 1, 1), shares=2000 / 7.0, price=7.0, amount=2000, fee=1))
    db.commit()

    # 增量定投 4000 元应全部买低配的 a2
    cf_plan = calculate_rebalance_plan(db, mode="cashflow", cash_amount=4000.0)
    act_map = {x["code"]: x for x in cf_plan["actions"]}
    assert act_map["518880"]["action"] == "buy"
    assert abs(act_map["518880"]["trade_amount"] - 4000.0) < 1.0
    assert act_map["510300"]["action"] == "hold"
    assert any("溢价" in w for w in cf_plan["warnings"])

    # 存量调仓应卖 3000 的 a1，买 3000 的 a2
    full_plan = calculate_rebalance_plan(db, mode="full")
    f_map = {x["code"]: x for x in full_plan["actions"]}
    assert f_map["510300"]["action"] == "sell"
    assert abs(f_map["510300"]["trade_amount"] - 3000.0) < 1.0
    assert f_map["518880"]["action"] == "buy"
    assert abs(f_map["518880"]["trade_amount"] - 3000.0) < 1.0


def test_rule_evaluation_triggers_alerts():
    db = _make_memory_db()
    a1 = Asset(
        code="513100", name="纳指ETF", asset_type="etf",
        target_weight=20.0, current_price=2.2, price_cny=2.2, iopv=1.9, premium_rate=15.79,
    )
    a2 = Asset(
        code="110011", name="易方达优质精选", asset_type="otc_fund",
        target_weight=80.0, current_price=4.0, price_cny=4.0,
        purchase_status="限大额", daily_limit_amount=10000.0,
    )
    db.add_all([a1, a2])
    db.flush()
    db.add(Transaction(asset_id=a1.id, tx_type="buy", tx_date=datetime(2025, 1, 1), shares=10000, price=2.2, amount=22000, fee=2))
    db.add(Transaction(asset_id=a2.id, tx_type="buy", tx_date=datetime(2025, 1, 1), shares=2000, price=4.0, amount=8000, fee=12))
    db.add(RebalanceRule(name="偏离5%", rule_type="weight_deviation", threshold_value=5.0, enabled=True))
    db.add(RebalanceRule(name="高溢价2%", rule_type="etf_premium", threshold_value=2.0, enabled=True))
    db.add(RebalanceRule(name="限购监控", rule_type="fund_limit", threshold_value=50000.0, enabled=True))
    db.commit()

    alerts = evaluate_rebalance_rules(db, force_check=True)
    assert len(alerts) == 3


def test_backtest_simulation_dca_and_rebalance():
    idx = pd.date_range("2023-01-01", periods=365, freq="D")
    rng = np.random.default_rng(42)
    p1 = 100.0 * np.cumprod(1.0 + rng.normal(0.0005, 0.01, len(idx)))
    p2 = 50.0 * np.cumprod(1.0 + rng.normal(0.0003, 0.006, len(idx)))
    df = pd.DataFrame({"510300": p1, "518880": p2}, index=idx)

    items = [
        BacktestAssetItem(code="510300", name="沪深300ETF", asset_type="etf", weight=60, fee_rate=0.01),
        BacktestAssetItem(code="518880", name="黄金ETF", asset_type="gold", weight=40, fee_rate=0.01),
    ]
    res = simulate_portfolio(
        df=df,
        assets=items,
        strategy="dca",
        initial_capital=10000.0,
        periodic_amount=2000.0,
        frequency="monthly",
        rebalance_mode="quarterly",
        rebalance_threshold=5.0,
    )
    assert res["metrics"]["total_invested"] > 30000.0
    assert res["metrics"]["final_value"] > 0
    assert res["metrics"]["rebalance_count"] >= 3
    assert len(res["curve"]) > 20
    assert len(res["breakdown"]) == 2


def test_webhook_payload_builders():
    feishu = _build_feishu_payload("测试标题", "测试内容", secret="my_secret")
    assert feishu["msg_type"] == "interactive"
    assert "sign" in feishu and "timestamp" in feishu

    dt_url, dt_body = _build_dingtalk_request("https://oapi.dingtalk.com/robot/send?access_token=abc", "标题", "正文", secret="SEC123")
    assert "sign=" in dt_url and "timestamp=" in dt_url
    assert dt_body["msgtype"] == "markdown"

    wc = _build_wecom_payload("标题", "正文")
    assert wc["msgtype"] == "markdown"


def test_historical_cache_zero_external_on_second_read(monkeypatch):
    from app.services import market_data as md

    db = _make_memory_db()
    calls = []

    def fake_fetch(code, asset_type, start_date, end_date):
        calls.append((code, start_date, end_date))
        return [
            (date(2025, 1, 2), 4.01),
            (date(2025, 1, 3), 4.05),
            (date(2025, 1, 6), 4.08),
            (date(2025, 1, 7), 4.10),
            (date(2025, 1, 8), 4.12),
        ]

    monkeypatch.setattr(md, "fetch_historical_series", fake_fetch)

    pts1, meta1 = md.get_cached_historical_series(db, "510300", "etf", date(2025, 1, 1), date(2025, 1, 8))
    assert len(pts1) == 5
    assert meta1["source"] == "full_fetch"
    assert len(calls) == 1

    # 第二次读取同区间必须 100% 命中本地缓存，0 次外部请求
    pts2, meta2 = md.get_cached_historical_series(db, "510300", "etf", date(2025, 1, 2), date(2025, 1, 8))
    assert len(pts2) == 5
    assert meta2["source"] == "local_cache"
    assert len(calls) == 1


def test_advanced_monitoring_rules_and_webhook_dispatch(monkeypatch):
    from app.models.models import WebhookChannel
    from app.services import rebalance as rb

    db = _make_memory_db()
    sent_messages = []

    def fake_send(channel, title, content):
        sent_messages.append((channel.name, title, content))
        return True, "HTTP 200 OK"

    monkeypatch.setattr(rb, "send_webhook_message", fake_send)

    btc = Asset(
        code="BTC", name="比特币", asset_type="crypto", currency="USDT",
        current_price=62000.0, price_cny=434000.0, change_pct=4.5, target_weight=10.0,
    )
    etf = Asset(
        code="513100", name="纳指ETF", asset_type="etf",
        current_price=2.16, price_cny=2.16, iopv=1.84, premium_rate=17.4, change_pct=-3.8, target_weight=20.0,
    )
    stock = Asset(
        code="600519", name="贵州茅台", asset_type="stock",
        current_price=1480.0, price_cny=1480.0, change_pct=0.5, pe_ttm=18.5, target_weight=20.0,
    )
    db.add_all([btc, etf, stock])
    db.flush()

    # 给 BTC 造一笔成本 300000 的持仓（浮盈 > +40%）
    db.add(Transaction(asset_id=btc.id, tx_type="buy", tx_date=datetime(2025, 1, 1), shares=1.0, price=300000.0, amount=300000.0, fee=0))
    db.add(WebhookChannel(name="飞书监控群", channel_type="feishu", webhook_url="https://example.com/hook", enabled=True))

    db.add_all([
        RebalanceRule(name="BTC突破6万刀", rule_type="price_target", asset_id=btc.id, compare_mode="gte", threshold_value=60000.0, price_unit="raw", custom_note="分批止盈10%"),
        RebalanceRule(name="ETF溢价超出[-0.5%,2%]", rule_type="etf_premium", asset_id=etf.id, compare_mode="outside", threshold_min=-0.5, threshold_max=2.0),
        RebalanceRule(name="单日大涨超4%", rule_type="daily_change", asset_id=btc.id, compare_mode="gte", threshold_value=4.0),
        RebalanceRule(name="单日大跌超3%", rule_type="daily_change", asset_id=etf.id, compare_mode="lte", threshold_value=3.0),
        RebalanceRule(name="持仓盈利超30%止盈", rule_type="pnl_pct", asset_id=btc.id, compare_mode="gte", threshold_value=30.0),
        RebalanceRule(name="茅台PE低估<=20", rule_type="valuation_pe", asset_id=stock.id, compare_mode="lte", threshold_value=20.0),
    ])
    db.commit()

    alerts = rb.evaluate_rebalance_rules(db, force_check=True)
    assert len(alerts) == 6
    assert len(sent_messages) == 6
    assert all(a["webhook_status"] == "sent" for a in alerts)
    assert any("分批止盈10%" in m[2] for m in sent_messages)


def test_asset_group_aggregation_and_custom_allocations():
    from app.models.models import AllocationItem, AssetGroup, AssetGroupMember
    from app.services.portfolio import enrich_assets, enrich_groups, get_custom_allocations

    db = _make_memory_db()
    qdii1 = Asset(code="161130", name="易方达纳指LOF", asset_type="otc_fund", current_price=2.0, price_cny=2.0, target_weight=15.0)
    qdii2 = Asset(code="513100", name="纳指ETF国泰", asset_type="etf", current_price=2.5, price_cny=2.5, target_weight=15.0)
    gold = Asset(code="518880", name="华安黄金ETF", asset_type="gold", current_price=7.0, price_cny=7.0, target_weight=40.0)
    db.add_all([qdii1, qdii2, gold])
    db.flush()

    db.add_all([
        Transaction(asset_id=qdii1.id, tx_type="dca", tx_date=datetime(2025, 1, 1), shares=10000, price=1.8, amount=18000, fee=0),  # mv=20000
        Transaction(asset_id=qdii2.id, tx_type="dca", tx_date=datetime(2025, 1, 1), shares=12000, price=2.0, amount=24000, fee=0),  # mv=30000
        Transaction(asset_id=gold.id, tx_type="dca", tx_date=datetime(2025, 1, 1), shares=7142.857, price=6.0, amount=42857.14, fee=0),  # mv=50000
    ])

    grp = AssetGroup(name="纳指100组合", color="#4F46E5", target_weight=60.0)
    db.add(grp)
    db.flush()
    db.add_all([
        AssetGroupMember(group_id=grp.id, asset_id=qdii1.id),
        AssetGroupMember(group_id=grp.id, asset_id=qdii2.id),
    ])
    db.add_all([
        AllocationItem(item_type="group", group_id=grp.id, target_weight=60.0, sort_order=0),
        AllocationItem(item_type="asset", asset_id=gold.id, target_weight=40.0, sort_order=1),
    ])
    db.commit()

    assets = enrich_assets(db)
    groups = enrich_groups(db, assets)
    assert len(groups) == 1
    assert groups[0]["market_value"] == 50000.0
    assert groups[0]["cost_basis"] == 42000.0
    assert groups[0]["unrealized_pnl"] == 8000.0
    assert groups[0]["member_count"] == 2

    alloc = get_custom_allocations(db, assets, groups)
    assert len(alloc["items"]) == 2
    assert alloc["overlap_warning"] is None
    assert abs(alloc["total_value"] - 100000.0) < 1.0
    assert abs(alloc["items"][0]["actual_weight"] - 50.0) < 0.2
    assert abs(alloc["items"][0]["deviation"] - (-10.0)) < 0.2


def test_lock_purchase_fee_and_fee_change_webhook(monkeypatch):
    from app.models.models import WebhookChannel
    from app.services import market_data as md
    from app.services import rebalance as rb

    db = _make_memory_db()
    sent = []
    monkeypatch.setattr(rb, "send_webhook_message", lambda ch, t, c: (sent.append((t, c)) or True, "OK"))
    monkeypatch.setattr(
        md,
        "fetch_otc_fund_detail",
        lambda code: {
            "name": "易方达优质精选混合(QDII)A",
            "purchase_fee_origin": 1.50,
            "purchase_fee_discount": 0.60,  # 模拟天天基金从 0.15% 调整为 0.60%
            "management_fee": 1.00,         # 模拟管理费从 1.20% 降费至 1.00%
            "custodian_fee": 0.20,
            "service_fee": 0.0,
            "holding_fee_total": 1.20,
        },
    )

    fund = Asset(
        code="110011",
        name="易方达优质精选混合(QDII)A",
        asset_type="otc_fund",
        current_price=4.0,
        price_cny=4.0,
        purchase_fee_origin=1.50,
        purchase_fee_discount=0.0,     # 用户自定义 0 折（超级转换）
        lock_purchase_fee=True,
        management_fee=1.20,
        custodian_fee=0.20,
        service_fee=0.0,
        holding_fee_total=1.40,
        extra_meta={"platform_purchase_fee": 0.15},
        detail_synced_at=datetime(2026, 12, 1),
    )
    db.add(fund)
    db.add(WebhookChannel(name="飞书费率群", channel_type="feishu", webhook_url="https://example.com/hook", enabled=True))
    db.add(RebalanceRule(name="基金费率变动监控", rule_type="fee_change", compare_mode="changed", threshold_value=0.0, enabled=True))
    db.commit()

    old_fees = md._snapshot_asset_fees(fund)
    md.sync_asset_details(db, fund)
    db.commit()

    # 锁定后用户自定义 0.0% 申购费未被覆盖，但平台公开费率已更新为 0.60%
    assert fund.purchase_fee_discount == 0.0
    assert fund.extra_meta["platform_purchase_fee"] == 0.60
    assert fund.management_fee == 1.00

    diffs = md._diff_asset_fees(fund, old_fees)
    assert len(diffs) == 2

    alerts = rb.evaluate_rebalance_rules(db, force_check=True, fee_changes=diffs)
    assert len(alerts) == 1
    assert len(sent) == 1
    assert "0.15%" in sent[0][1] and "0.60%" in sent[0][1]
    assert "1.20%" in sent[0][1] and "1.00%" in sent[0][1]


def test_initial_holdings_exact_roundtrip():
    from app.services.auto_dca import apply_initial_holdings

    db = _make_memory_db()
    f1 = Asset(code="110011", name="易方达优质", asset_type="otc_fund", current_price=4.0, price_cny=4.0)
    f2 = Asset(code="510300", name="沪深300ETF", asset_type="etf", current_price=4.2, price_cny=4.2)
    f3 = Asset(code="600519", name="贵州茅台", asset_type="stock", current_price=1500.0, price_cny=1500.0)
    db.add_all([f1, f2, f3])
    db.commit()

    res = apply_initial_holdings(db, [
        {"asset_id": f1.id, "input_mode": "mv_profit", "current_value": 12000.0, "profit_amount": 2000.0},
        {"asset_id": f2.id, "input_mode": "mv_return_pct", "current_value": 22000.0, "return_pct": 10.0},
        {"asset_id": f3.id, "input_mode": "shares_cost", "shares": 10.0, "avg_cost": 1400.0},
    ])
    assert res["count"] == 3

    enriched = {a["code"]: a for a in enrich_assets(db)}
    # f1: 市值 12000, 收益 2000, 本金 10000, 收益率 +20%
    assert abs(enriched["110011"]["market_value"] - 12000.0) < 0.1
    assert abs(enriched["110011"]["unrealized_pnl"] - 2000.0) < 0.1
    assert abs(enriched["110011"]["unrealized_pnl_pct"] - 20.0) < 0.1
    # f2: 市值 22000, 收益率 +10%, 本金 20000
    assert abs(enriched["510300"]["market_value"] - 22000.0) < 0.1
    assert abs(enriched["510300"]["unrealized_pnl_pct"] - 10.0) < 0.1
    # f3: 10股 @ 成本1400 -> 市值 15000, 收益 +1000
    assert abs(enriched["600519"]["market_value"] - 15000.0) < 0.1
    assert abs(enriched["600519"]["unrealized_pnl"] - 1000.0) < 0.1


def test_auto_dca_daily_weekend_skip_limit_and_idempotency(monkeypatch):
    from app.models.models import WebhookChannel
    from app.services import auto_dca as ad

    db = _make_memory_db()
    sent = []
    monkeypatch.setattr(ad, "_dispatch_to_webhooks", lambda _db, t, m, s: (sent.append((t, m)) or "sent", "OK"))

    etf = Asset(
        code="510300", name="沪深300ETF", asset_type="etf",
        current_price=4.0, price_cny=4.0, trade_commission_rate=0.01,
        dca_amount=500.0, dca_frequency="daily", auto_dca_enabled=True,
    )
    suspended_fund = Asset(
        code="161125", name="易方达标普500", asset_type="otc_fund",
        current_price=2.0, price_cny=2.0, purchase_status="暂停申购",
        dca_amount=300.0, dca_frequency="daily", auto_dca_enabled=True,
    )
    db.add_all([etf, suspended_fund])
    db.add(WebhookChannel(name="定投回执群", channel_type="feishu", webhook_url="https://example.com/hook", enabled=True))
    db.commit()

    # 周六（2026-12-05）：非加密资产均不执行
    sat = date(2026, 12, 5)
    r_sat = ad.execute_auto_dca(db, target_date=sat, notify_webhook=True)
    assert r_sat["recorded_count"] == 0
    assert r_sat["skipped_count"] == 0

    # 周四（2026-12-03）：ETF 正常记账 1 笔，暂停申购基金被跳过并提醒
    thu = date(2026, 12, 3)
    r_thu = ad.execute_auto_dca(db, target_date=thu, notify_webhook=True)
    assert r_thu["recorded_count"] == 1
    assert r_thu["skipped_count"] == 1
    assert len(sent) == 1

    # 同日二次执行（幂等保护）：不会重复记账
    r_thu2 = ad.execute_auto_dca(db, target_date=thu, notify_webhook=True)
    assert r_thu2["recorded_count"] == 0


def test_auth_token_sha256_and_bruteforce_lock(monkeypatch):
    import hashlib
    from fastapi.testclient import TestClient
    from app.core import auth as auth_mod
    from app.core.config import settings
    from app.main import app

    monkeypatch.setattr(settings, "auth_enabled", True)
    monkeypatch.setattr(settings, "auth_username", "admin")
    raw_pwd = "MySuperStrongPass!2026"
    monkeypatch.setattr(settings, "auth_password", "sha256:" + hashlib.sha256(raw_pwd.encode()).hexdigest())
    monkeypatch.setattr(settings, "auth_secret", "unit-test-secret-key")
    auth_mod._failed_logins.clear()

    client = TestClient(app)

    # 1. 未登录访问受保护接口必须返回 401
    r_unauth = client.get("/api/dashboard")
    assert r_unauth.status_code == 401

    # 2. 伪造 Token 必须返回 401
    r_fake = client.get("/api/dashboard", headers={"Authorization": "Bearer fake.token"})
    assert r_fake.status_code == 401

    # 3. 连续 5 次错密码触发第 6 次 429 防爆破锁定
    for _ in range(5):
        r_bad = client.post("/api/auth/login", json={"username": "admin", "password": "wrong"})
        assert r_bad.status_code == 401
    r_locked = client.post("/api/auth/login", json={"username": "admin", "password": raw_pwd})
    assert r_locked.status_code == 429

    # 4. 清除锁定后用正确 SHA-256 密码登录成功，并可正常访问受保护接口
    auth_mod._failed_logins.clear()
    r_ok = client.post("/api/auth/login", json={"username": "admin", "password": raw_pwd, "remember_me": True})
    assert r_ok.status_code == 200
    tok = r_ok.json()["token"]
    assert auth_mod.verify_access_token(tok)["sub"] == "admin"

    r_status = client.get("/api/auth/status", headers={"Authorization": f"Bearer {tok}"})
    assert r_status.status_code == 200
    assert r_status.json()["authenticated"] is True


def test_combo_dca_schedules_initial_periods_and_auto_pause(monkeypatch):
    from app.models.models import WebhookChannel
    from app.services import auto_dca as ad

    db = _make_memory_db()
    sent = []
    monkeypatch.setattr(ad, "_dispatch_to_webhooks", lambda _db, t, m, s: (sent.append((t, m)) or "sent", "OK"))

    # 还原用户天天基金截图场景：每日(交易日) ¥10 + 每周一额外 ¥15，已定投 22 期 / ¥220，定投满 ¥250 即暂停
    qdii = Asset(
        code="019172",
        name="摩根纳斯达克100指数(QDII)人民币A",
        asset_type="otc_fund",
        current_price=1.6068,
        price_cny=1.6068,
        purchase_fee_discount=0.15,
        dca_schedules=[
            {"frequency": "daily", "day": None, "amount": 10.0},
            {"frequency": "weekly", "day": 0, "amount": 15.0},  # 周一额外加投 15 -> 周一合计 25
        ],
        dca_start_date=date(2026, 11, 3),
        dca_initial_periods=22,
        dca_initial_invested=220.0,
        dca_strategy="normal",
        dca_stop_mode="amount",
        dca_stop_value=250.0,
        auto_dca_enabled=True,
    )
    db.add(qdii)
    db.add(WebhookChannel(name="定投回执群", channel_type="feishu", webhook_url="https://example.com/hook", enabled=True))
    db.commit()

    # 1. 检查进度推算（从周日 2026-12-06 推算下次扣款 -> 周一 2026-12-07 合计 ¥25）
    prog0 = ad.compute_dca_progress(qdii, [], today=date(2026, 12, 6))
    assert prog0["dca_total_periods"] == 22
    assert prog0["dca_total_invested"] == 220.0
    assert prog0["dca_remaining_amount"] == 30.0
    assert prog0["dca_is_completed"] is False
    assert prog0["dca_next_run"]["date"] == "2026-12-07"
    assert prog0["dca_next_run"]["weekday"] == "周一"
    assert prog0["dca_next_run"]["amount"] == 25.0

    # 2. 周一 2026-12-07 自动执行：组合合计 ¥25（剩余 ¥5，未满额）
    r1 = ad.execute_auto_dca(db, target_date=date(2026, 12, 7), notify_webhook=True)
    assert r1["recorded_count"] == 1
    assert r1["recorded"][0]["amount"] == 25.0
    db.refresh(qdii)
    assert qdii.auto_dca_enabled is True

    # 3. 周二 2026-12-08 自动执行：原计划 ¥10，但剩余仅 ¥5 -> 自动截断至 ¥5 扣款并自动暂停计划！
    r2 = ad.execute_auto_dca(db, target_date=date(2026, 12, 8), notify_webhook=True)
    assert r2["recorded_count"] == 1
    assert r2["recorded"][0]["amount"] == 5.0
    db.refresh(qdii)
    assert qdii.auto_dca_enabled is False

    txs = db.query(Transaction).filter(Transaction.asset_id == qdii.id).all()
    prog_done = ad.compute_dca_progress(qdii, txs, today=date(2026, 12, 8))
    assert prog_done["dca_total_periods"] == 24
    assert prog_done["dca_total_invested"] == 250.0
    assert prog_done["dca_remaining_amount"] == 0.0
    assert prog_done["dca_is_completed"] is True
    assert prog_done["dca_next_run"] is None
    assert any("已达成目标自动暂停" in m[1] for m in sent)


def test_merged_group_rebalance_and_multi_target_rules(monkeypatch):
    from app.models.models import AssetGroup, AssetGroupMember, WebhookChannel
    from app.services import rebalance as rb

    db = _make_memory_db()
    sent = []
    monkeypatch.setattr(rb, "send_webhook_message", lambda ch, t, c: (sent.append((t, c)) or True, "OK"))

    # 两只纳指基金 + 黄金 + 高波动 BTC / ETH
    ndq1 = Asset(
        code="016452", name="南方纳斯达克100", asset_type="otc_fund",
        current_price=2.0, price_cny=2.0, daily_limit_amount=10.0, target_weight=0.0,
    )
    ndq2 = Asset(
        code="019172", name="摩根纳斯达克100", asset_type="otc_fund",
        current_price=2.0, price_cny=2.0, daily_limit_amount=1000.0, target_weight=0.0,
    )
    gold = Asset(
        code="518880", name="华安黄金ETF", asset_type="gold",
        current_price=5.0, price_cny=5.0, target_weight=30.0,
    )
    btc = Asset(
        code="BTC", name="比特币", asset_type="crypto",
        current_price=50000.0, price_cny=350000.0, target_weight=20.0,
    )
    eth = Asset(
        code="ETH", name="以太坊", asset_type="crypto",
        current_price=3000.0, price_cny=21000.0, target_weight=10.0,
    )
    db.add_all([ndq1, ndq2, gold, btc, eth])
    db.flush()

    # 总市值 = 10000: ndq1=2500 (25%) + ndq2=1500 (15%) => 合并纳指=4000 (40%, 目标40% -> 偏离0%)
    # gold=2500 (25%, 目标30% -> 偏离-5%)
    # btc=2600 (26%, 目标20% -> 偏离+6%)
    # eth=900 (9%, 目标10% -> 偏离-1%)
    db.add_all([
        Transaction(asset_id=ndq1.id, tx_type="buy", tx_date=datetime(2026, 1, 1), shares=1250, price=1.6, amount=2000, fee=0),  # mv=2500, cost=2000
        Transaction(asset_id=ndq2.id, tx_type="buy", tx_date=datetime(2026, 1, 1), shares=750, price=1.6, amount=1200, fee=0),   # mv=1500, cost=1200 -> 组收益 +25%
        Transaction(asset_id=gold.id, tx_type="buy", tx_date=datetime(2026, 1, 1), shares=500, price=5.0, amount=2500, fee=0),
        Transaction(asset_id=btc.id, tx_type="buy", tx_date=datetime(2026, 1, 1), shares=2600 / 350000, price=350000, amount=2600, fee=0),
        Transaction(asset_id=eth.id, tx_type="buy", tx_date=datetime(2026, 1, 1), shares=900 / 21000, price=21000, amount=900, fee=0),
    ])

    ndq_group = AssetGroup(name="纳斯达克100组合", color="#4F46E5", target_weight=40.0)
    db.add(ndq_group)
    db.flush()
    db.add_all([
        AssetGroupMember(group_id=ndq_group.id, asset_id=ndq1.id),
        AssetGroupMember(group_id=ndq_group.id, asset_id=ndq2.id),
    ])
    db.add(WebhookChannel(name="飞书调仓群", channel_type="feishu", webhook_url="https://example.com/hook", enabled=True))
    db.commit()

    # 1. 合并同品种调仓测算：两只纳指合并为 1 行，当前占比 25% + 15% = 40%
    plan = rb.calculate_rebalance_plan(db, mode="cashflow", cash_amount=2000.0, use_groups=True)
    assert plan["use_groups"] is True
    assert len(plan["actions"]) == 4  # 1 组合 + 3 独立单品（不再重复列出 ndq1 / ndq2）
    grp_act = next(a for a in plan["actions"] if a["item_type"] == "group")
    assert grp_act["name"] == "纳斯达克100组合"
    assert abs(grp_act["current_weight"] - 40.0) < 0.1
    assert abs(grp_act["target_weight"] - 40.0) < 0.1
    assert len(grp_act["members"]) == 2
    # 买入推荐应自动优先限额更高的摩根纳斯达克100（1000 > 10）
    assert grp_act["asset_id"] == ndq2.id

    # 2. 按不同波动特征创建差异化规则：
    # 规则A：高波动加密组 [BTC, ETH] 允许偏离 ±10%（BTC当前+6%，不应触发）
    # 规则B：低波动黄金 [Gold] 偏离 ±4% 即提醒（Gold当前-5%，应触发）
    # 规则C：合并品种 [纳斯达克100组合] 整体收益率 >= +20% 止盈（组总浮盈+25%，应触发）
    db.add_all([
        RebalanceRule(
            name="加密高波动宽幅偏离", rule_type="weight_deviation",
            target_asset_ids=[btc.id, eth.id], compare_mode="abs_deviation", threshold_value=10.0, enabled=True,
        ),
        RebalanceRule(
            name="黄金低波动窄幅偏离", rule_type="weight_deviation",
            target_asset_ids=[gold.id], compare_mode="abs_deviation", threshold_value=4.0, enabled=True,
        ),
        RebalanceRule(
            name="纳指组合止盈20%", rule_type="pnl_pct",
            target_group_ids=[ndq_group.id], compare_mode="gte", threshold_value=20.0, enabled=True,
        ),
    ])
    db.commit()

    alerts = rb.evaluate_rebalance_rules(db, force_check=True)
    titles = [a["title"] for a in alerts]
    assert len(alerts) == 2
    assert any("黄金低波动窄幅偏离" in t for t in titles)
    assert any("纳指组合止盈20%" in t for t in titles)
    assert not any("加密高波动宽幅偏离" in t for t in titles)


def test_qdii_pending_holdings_and_auto_settlement(monkeypatch):
    from app.models.models import HistoricalPriceCache, WebhookChannel
    from app.services import auto_dca as ad

    db = _make_memory_db()
    sent = []
    monkeypatch.setattr(ad, "_dispatch_to_webhooks", lambda _db, t, m, s: (sent.append((t, m)) or "sent", "OK"))

    # 精确还原用户天天基金 019172 截图：最新净值(12-03) 1.6303，资产 232.92，持仓收益 +2.92，含 12-04/12-07 各 ¥10 待确认
    qdii = Asset(
        code="019172",
        name="摩根纳斯达克100指数(QDII)人民币A",
        asset_type="otc_fund",
        current_price=1.6303,
        price_cny=1.6303,
        nav_date="2026-12-03",
        purchase_fee_discount=0.15,
        dca_amount=10.0,
        dca_frequency="daily",
        auto_dca_enabled=True,
    )
    new_qdii = Asset(
        code="019305",
        name="摩根标普500指数(QDII)人民币C",
        asset_type="otc_fund",
        current_price=1.5000,
        price_cny=1.5000,
        nav_date="2026-12-03",
    )
    db.add_all([qdii, new_qdii])
    db.add(WebhookChannel(name="飞书确认群", channel_type="feishu", webhook_url="https://example.com/hook", enabled=True))
    db.commit()

    # 1. 期初导入：既有「总资产232.92 + 收益2.92 + 2笔待确认共¥20」，也有「刚买0份额仅在途¥50」
    ad.apply_initial_holdings(db, [
        {
            "asset_id": qdii.id,
            "input_mode": "mv_profit",
            "current_value": 232.92,
            "profit_amount": 2.92,
            "pending_orders": [
                {"amount": 10.0, "nav_date": date(2026, 12, 4)},
                {"amount": 10.0, "nav_date": date(2026, 12, 7)},
            ],
        },
        {
            "asset_id": new_qdii.id,
            "input_mode": "pending_only",
            "pending_amount": 50.0,
            "pending_nav_date": date(2026, 12, 7),
        },
    ])

    enriched = {a["code"]: a for a in enrich_assets(db)}
    # 019172：自动扣除在途¥20后，确认市值212.92 -> 份额精确反算为 130.60 份，总资产=232.92，持仓收益=+2.92
    assert abs(enriched["019172"]["holding_shares"] - 130.6017) < 0.01
    assert abs(enriched["019172"]["confirmed_market_value"] - 212.92) < 0.05
    assert abs(enriched["019172"]["pending_amount"] - 20.0) < 0.01
    assert enriched["019172"]["pending_count"] == 2
    assert abs(enriched["019172"]["market_value"] - 232.92) < 0.05
    assert abs(enriched["019172"]["unrealized_pnl"] - 2.92) < 0.05

    # 019305：刚买未出份额，总资产=50.0，持有份额=0，无虚假盈亏
    assert enriched["019305"]["holding_shares"] == 0.0
    assert enriched["019305"]["pending_amount"] == 50.0
    assert enriched["019305"]["market_value"] == 50.0
    assert enriched["019305"]["unrealized_pnl"] == 0.0

    # 2. 模拟 12-04 正式净值 (1.6400) 公布入库 -> 自动确认 12-04 那笔 ¥10，12-07 仍保持待确认
    db.add(HistoricalPriceCache(code="019172", asset_type="otc_fund", trade_date=date(2026, 12, 4), close_price=1.6400))
    db.commit()

    settle_res = ad.settle_pending_transactions(db, notify_webhook=True, allow_remote_fetch=False)
    assert settle_res["settled_count"] == 1
    assert settle_res["remaining_pending"] == 2  # 019172 的 12-07 + 019305 的 12-07
    assert settle_res["settled"][0]["nav_date"] == "2026-12-04"
    assert abs(settle_res["settled"][0]["price"] - 1.6400) < 0.0001
    assert len(sent) == 1

    # 3. QDII 在 12-08 自动定投时，因 nav_date("2026-12-03") < "2026-12-08"，自动记为 pending 而非错用旧净值
    dca_res = ad.execute_auto_dca(db, target_date=date(2026, 12, 8), notify_webhook=False)
    assert dca_res["recorded_count"] == 1
    assert dca_res["recorded"][0]["status"] == "pending"
    assert dca_res["recorded"][0]["shares"] == 0.0


def test_multi_account_complete_isolation():
    from app.models.models import Account, AlertLog
    from app.services import rebalance as rb
    from app.services.portfolio import enrich_assets, get_portfolio_summary

    db = _make_memory_db()
    acc1 = Account(id=1, name="实盘主账户", color="#4F46E5", is_default=True)
    acc2 = Account(id=2, name="养老模拟账户", color="#10B981", is_default=False)
    db.add_all([acc1, acc2])
    db.flush()

    # 两个账户可以同时持有同一个产品代码 518880，数据完全独立
    a1 = Asset(account_id=1, code="518880", name="华安黄金ETF", asset_type="gold", current_price=7.0, price_cny=7.0, target_weight=50.0)
    a2 = Asset(account_id=2, code="518880", name="华安黄金ETF", asset_type="gold", current_price=7.0, price_cny=7.0, target_weight=20.0)
    db.add_all([a1, a2])
    db.flush()

    db.add_all([
        Transaction(asset_id=a1.id, tx_type="buy", tx_date=datetime(2026, 1, 1), shares=1000.0, price=6.0, amount=6000.0, fee=0),  # mv=7000
        Transaction(asset_id=a2.id, tx_type="buy", tx_date=datetime(2026, 1, 1), shares=100.0, price=6.5, amount=650.0, fee=0),    # mv=700
        RebalanceRule(account_id=1, name="主账户偏离规则", rule_type="weight_deviation", threshold_value=5.0, enabled=True),
        RebalanceRule(account_id=2, name="养老账户偏离规则", rule_type="weight_deviation", threshold_value=5.0, enabled=True),
    ])
    db.commit()

    # 1. 账户 1 与账户 2 资产、总市值完全隔离
    s1 = get_portfolio_summary(db, account_id=1)
    s2 = get_portfolio_summary(db, account_id=2)
    assert s1["total_market_value"] == 7000.0
    assert s2["total_market_value"] == 700.0
    assert len(enrich_assets(db, account_id=1)) == 1
    assert len(enrich_assets(db, account_id=2)) == 1

    # 2. 按账户巡检规则只评估对应账户，告警记录归属各自 account_id
    alerts1 = rb.evaluate_rebalance_rules(db, force_check=True, account_id=1)
    assert len(alerts1) == 1
    assert "[实盘主账户]" in alerts1[0]["title"]
    assert db.query(AlertLog).filter(AlertLog.account_id == 1).count() == 1
    assert db.query(AlertLog).filter(AlertLog.account_id == 2).count() == 0


def test_effective_weight_with_drip_budget_and_auto_deduct():
    """验证 QDII 限购滴灌预算：满额暂停自动结转 + 手动预留预算 + 有效仓位防误报 + 调仓天数推算 + 自动抵扣"""
    from app.services import auto_dca as ad
    from app.services import rebalance as rb
    from app.services.portfolio import enrich_assets, get_portfolio_summary

    db = _make_memory_db()
    # 场景：总目标 50% 黄金(不限购) + 50% 纳指QDII(限购 ¥10/日)
    # 当前实盘：黄金 ¥1000 (76.9%)，纳指 ¥300 (23.1%)
    # 但纳指正在进行滴灌：满额暂停计划目标 ¥800（已投 ¥300 → 剩余 ¥500）+ 手动预留 ¥200 = 待滴灌 ¥700
    # 计入待滴灌后，纳指有效资产 = 300 + 700 = ¥1000 (50.0%)，黄金 = ¥1000 (50.0%)，完美平衡！
    a_gold = Asset(
        code="008701",
        name="华夏黄金ETF联接A",
        asset_type="otc_fund",
        current_price=1.0,
        price_cny=1.0,
        nav_date="2026-12-07",
        target_weight=50.0,
    )
    a_qdii = Asset(
        code="016452",
        name="南方纳斯达克100(QDII)A",
        asset_type="otc_fund",
        current_price=1.0,
        price_cny=1.0,
        nav_date="2026-12-07",
        target_weight=50.0,
        daily_limit_amount=10.0,
        dca_schedules=[{"frequency": "daily", "day": None, "amount": 10.0}],
        dca_initial_invested=300.0,
        dca_initial_periods=30,
        dca_stop_mode="amount",
        dca_stop_value=800.0,
        reserved_budget=200.0,
        auto_dca_enabled=True,
    )
    db.add_all([a_gold, a_qdii])
    db.flush()

    db.add_all([
        Transaction(asset_id=a_gold.id, tx_type="buy", tx_date=datetime(2026, 12, 1), shares=1000.0, price=1.0, amount=1000.0, fee=0),
        Transaction(asset_id=a_qdii.id, tx_type="buy", tx_date=datetime(2026, 12, 1), shares=300.0, price=1.0, amount=300.0, fee=0),
    ])

    # 规则 1：默认含待滴灌（有效仓位偏离 0%，不应误报）
    r_eff = RebalanceRule(
        name="纳指偏离(含待滴灌)",
        rule_type="weight_deviation",
        asset_id=a_qdii.id,
        target_asset_ids=[a_qdii.id],
        threshold_value=5.0,
        include_drip_budget=True,
        enabled=True,
    )
    # 规则 2：仅实盘（实盘偏离 -26.9%，应触发告警）
    r_act = RebalanceRule(
        name="纳指偏离(仅实盘)",
        rule_type="weight_deviation",
        asset_id=a_qdii.id,
        target_asset_ids=[a_qdii.id],
        threshold_value=5.0,
        include_drip_budget=False,
        enabled=True,
    )
    db.add_all([r_eff, r_act])
    db.commit()

    # 1. 验证 portfolio 有效仓位核算
    enriched = {x["code"]: x for x in enrich_assets(db)}
    assert abs(enriched["016452"]["drip_remaining_amount"] - 500.0) < 0.01
    assert abs(enriched["016452"]["pending_drip_total"] - 700.0) < 0.01
    assert abs(enriched["016452"]["effective_market_value"] - 1000.0) < 0.01
    assert abs(enriched["016452"]["effective_weight"] - 50.0) < 0.05
    assert abs(enriched["016452"]["effective_deviation"]) < 0.05

    summary = get_portfolio_summary(db)
    assert abs(summary["total_pending_drip"] - 700.0) < 0.01
    assert abs(summary["total_effective_value"] - 2000.0) < 0.01

    # 2. 验证仓位偏离规则：含待滴灌不误报，仅实盘触发
    res_eff = rb.evaluate_rebalance_rules(db, force_check=True, rule_id=r_eff.id)
    assert len(res_eff) == 0
    res_act = rb.evaluate_rebalance_rules(db, force_check=True, rule_id=r_act.id)
    assert len(res_act) == 1

    # 3. 验证增量调仓：追加 ¥400，含待滴灌时平均各分 ¥200（纳指推算需 20 个交易日）；不含待滴灌时全部 ¥400 挤给纳指
    plan_eff = rb.calculate_rebalance_plan(db, mode="cashflow", cash_amount=400.0, use_groups=False, include_drip_budget=True)
    act_map_eff = {a["code"]: a for a in plan_eff["actions"]}
    assert abs(act_map_eff["008701"]["trade_amount"] - 200.0) < 1.0
    assert abs(act_map_eff["016452"]["trade_amount"] - 200.0) < 1.0
    assert act_map_eff["016452"]["estimated_drip_days"] == 20

    plan_act = rb.calculate_rebalance_plan(db, mode="cashflow", cash_amount=400.0, use_groups=False, include_drip_budget=False)
    act_map_act = {a["code"]: a for a in plan_act["actions"]}
    assert abs(act_map_act["016452"]["trade_amount"] - 400.0) < 1.0

    # 4. 验证自动定投记账 1 笔 ¥10 后：reserved_budget 自动从 200 抵扣为 190
    dca_out = ad.execute_auto_dca(db, target_date=date(2026, 12, 7), notify_webhook=False)
    assert dca_out["recorded_count"] == 1
    db.refresh(a_qdii)
    assert abs(a_qdii.reserved_budget - 190.0) < 0.01


def test_weight_deviation_band_cap_and_sum_modes():
    from app.models.models import AssetGroup, AssetGroupMember

    db = _make_memory_db()
    # 构造总市值 10000：标普 3700 (37%)、纳指 2000 (20%)、红利 2500 (25%)、日经 750 (7.5%)、科创 800 (8%)、BTC 250 (2.5%)
    sp = Asset(code="SP500", name="标普", asset_type="otc_fund", target_weight=0.0, current_price=1.0, price_cny=1.0)
    nq = Asset(code="NDX100", name="纳指", asset_type="otc_fund", target_weight=0.0, current_price=1.0, price_cny=1.0)
    dv = Asset(code="DIV", name="红利低波", asset_type="otc_fund", target_weight=15.0, current_price=1.0, price_cny=1.0)
    nk = Asset(code="N225", name="日经225", asset_type="otc_fund", target_weight=5.0, current_price=1.0, price_cny=1.0)
    kc = Asset(code="KC50", name="科创50", asset_type="otc_fund", target_weight=5.0, current_price=1.0, price_cny=1.0)
    btc = Asset(code="BTC", name="比特币", asset_type="crypto", target_weight=5.0, current_price=1.0, price_cny=1.0)
    db.add_all([sp, nq, dv, nk, kc, btc])
    db.flush()

    for asset, amt in [(sp, 3700), (nq, 2000), (dv, 2500), (nk, 750), (kc, 800), (btc, 250)]:
        db.add(Transaction(asset_id=asset.id, tx_type="buy", tx_date=datetime(2025, 1, 1), shares=amt, price=1.0, amount=amt, fee=0))

    g_sp = AssetGroup(name="标普500", target_weight=30.0)
    g_nq = AssetGroup(name="纳斯达克100", target_weight=20.0)
    db.add_all([g_sp, g_nq])
    db.flush()
    db.add_all([AssetGroupMember(group_id=g_sp.id, asset_id=sp.id), AssetGroupMember(group_id=g_nq.id, asset_id=nq.id)])

    # 1. outside 区间模式：标普 37% 超 [24, 36] 触发；纳指 20% 在 [16, 24] 内不触发；日经 7.5% 超非对称区间 [3.5, 7.0] 触发
    r_sp = RebalanceRule(name="标普区间", rule_type="weight_deviation", target_group_ids=[g_sp.id], compare_mode="outside", threshold_min=24.0, threshold_max=36.0)
    r_nq = RebalanceRule(name="纳指区间", rule_type="weight_deviation", target_group_ids=[g_nq.id], compare_mode="outside", threshold_min=16.0, threshold_max=24.0)
    r_nk = RebalanceRule(name="日经区间", rule_type="weight_deviation", target_asset_ids=[nk.id], compare_mode="outside", threshold_min=3.5, threshold_max=7.0)
    # 2. gte 仅控上限：科创 8% >= 7.5% 触发；BTC 2.5% < 8% 不触发（跌了不从主仓补）
    r_kc = RebalanceRule(name="科创上限", rule_type="weight_deviation", target_asset_ids=[kc.id], compare_mode="gte", threshold_value=7.5)
    r_btc = RebalanceRule(name="加密上限", rule_type="weight_deviation", target_asset_ids=[btc.id], compare_mode="gte", threshold_value=8.0)
    # 3. sum_gte 多组合合并上限：标普(37%)+纳指(20%)=57% >= 55% 触发
    r_us = RebalanceRule(name="美股合计上限", rule_type="weight_deviation", target_group_ids=[g_sp.id, g_nq.id], compare_mode="sum_gte", threshold_value=55.0)
    db.add_all([r_sp, r_nq, r_nk, r_kc, r_btc, r_us])
    db.commit()

    assert len(evaluate_rebalance_rules(db, force_check=True, rule_id=r_sp.id)) == 1
    assert len(evaluate_rebalance_rules(db, force_check=True, rule_id=r_nq.id)) == 0
    assert len(evaluate_rebalance_rules(db, force_check=True, rule_id=r_nk.id)) == 1
    assert len(evaluate_rebalance_rules(db, force_check=True, rule_id=r_kc.id)) == 1
    assert len(evaluate_rebalance_rules(db, force_check=True, rule_id=r_btc.id)) == 0
    us_alerts = evaluate_rebalance_rules(db, force_check=True, rule_id=r_us.id)
    assert len(us_alerts) == 1
    assert "57.00%" in us_alerts[0]["message"]


def test_cash_asset_sync_search_and_zero_fee():
    from app.services.market_data import fetch_historical_series, search_instruments, sync_all_assets

    db = _make_memory_db()
    hqb = Asset(code="CASH_HQB", name="天天基金活期宝", asset_type="cash", market="CASH", target_weight=10.0)
    db.add(hqb)
    db.flush()
    db.add(Transaction(asset_id=hqb.id, tx_type="buy", tx_date=datetime(2025, 1, 1), shares=1000.0, price=1.0, amount=1000.0, fee=0.0))
    db.commit()

    res = sync_all_assets(db, asset_types=["cash"], include_details=True)
    assert res["updated_count"] == 1
    db.refresh(hqb)
    assert hqb.price_cny == 1.0
    assert hqb.change_pct == 0.0

    hits = search_instruments("活期宝", asset_type="cash")
    assert any(h["code"] == "CASH_HQB" for h in hits)

    hist = fetch_historical_series("CASH_HQB", "cash", date(2025, 1, 1), date(2025, 1, 10))
    assert len(hist) >= 5 and all(p == 1.0 for _, p in hist)

    plan = calculate_rebalance_plan(db, mode="cashflow", cash_amount=500.0, use_groups=False)
    assert plan["estimated_total_fee"] == 0.0


def test_funding_cashflow_auto_deduct_and_drip_conservation():
    from app.services import auto_dca as ad
    from app.services.portfolio import get_portfolio_summary

    db = _make_memory_db()
    # 活期宝余额 ¥1000，标普500实盘 ¥1000 + 手动预留待滴灌 ¥400（绑定活期宝），BTC ¥500（不绑定活期宝）
    hqb = Asset(
        code="CASH_HQB", name="天天基金活期宝", asset_type="cash", market="CASH",
        target_weight=10.0, current_price=1.0, price_cny=1.0,
    )
    db.add(hqb)
    db.flush()

    sp = Asset(
        code="017641", name="摩根标普500A", asset_type="otc_fund",
        target_weight=60.0, current_price=1.0, price_cny=1.0,
        purchase_fee_discount=0.0, auto_dca_enabled=True,
        dca_schedules=[{"frequency": "daily", "day": None, "amount": 50.0}],
        reserved_budget=400.0, funding_asset_id=hqb.id,
        nav_date="2026-12-07",
    )
    btc = Asset(
        code="BTC", name="比特币", asset_type="crypto",
        target_weight=30.0, current_price=500.0, price_cny=500.0,
        auto_dca_enabled=True,
        dca_schedules=[{"frequency": "daily", "day": None, "amount": 100.0}],
        funding_asset_id=None,
    )
    db.add_all([sp, btc])
    db.flush()

    db.add_all([
        Transaction(asset_id=hqb.id, tx_type="buy", tx_date=datetime(2026, 12, 1), shares=1000.0, price=1.0, amount=1000.0, fee=0.0),
        Transaction(asset_id=sp.id, tx_type="buy", tx_date=datetime(2026, 12, 1), shares=1000.0, price=1.0, amount=1000.0, fee=0.0),
        Transaction(asset_id=btc.id, tx_type="buy", tx_date=datetime(2026, 12, 1), shares=1.0, price=500.0, amount=500.0, fee=0.0),
    ])
    db.commit()

    # 1. 验证会计守恒：总实盘 = 2500，总有效资产也必须 = 2500（活期宝冻结 -400 -> 有效 600；标普 +400 -> 有效 1400）
    s1 = get_portfolio_summary(db)
    assert abs(s1["total_market_value"] - 2500.0) < 0.01
    assert abs(s1["total_effective_value"] - 2500.0) < 0.01
    by_code1 = {a["code"]: a for a in s1["assets"]}
    assert abs(by_code1["CASH_HQB"]["drip_reserved_out"] - 400.0) < 0.01
    assert abs(by_code1["CASH_HQB"]["effective_market_value"] - 600.0) < 0.01
    assert abs(by_code1["017641"]["effective_market_value"] - 1400.0) < 0.01

    # 2. 执行每日自动定投：标普定投 ¥50（从活期宝扣 ¥50，待滴灌降为 350），BTC 定投 ¥100（独立，不扣活期宝）
    res = ad.execute_auto_dca(db, target_date=date(2026, 12, 7), notify_webhook=False)
    assert res["recorded_count"] == 2

    s2 = get_portfolio_summary(db)
    by_code2 = {a["code"]: a for a in s2["assets"]}
    # 活期宝实盘从 1000 -> 950（只扣标普 ¥50，不扣 BTC ¥100），被占用待滴灌从 400 -> 350，有效机动现金仍恒定为 600！
    assert abs(by_code2["CASH_HQB"]["market_value"] - 950.0) < 0.01
    assert abs(by_code2["CASH_HQB"]["drip_reserved_out"] - 350.0) < 0.01
    assert abs(by_code2["CASH_HQB"]["effective_market_value"] - 600.0) < 0.01
    # 标普实盘 1050 + 待滴灌 350 = 有效 1400（纹丝不动！）
    assert abs(by_code2["017641"]["market_value"] - 1050.0) < 0.01
    assert abs(by_code2["017641"]["effective_market_value"] - 1400.0) < 0.01
    # 组合总实盘 = 2600（仅新增 BTC 的 ¥100 外部资金），总有效资产同样 = 2600！
    assert abs(s2["total_market_value"] - 2600.0) < 0.01
    assert abs(s2["total_effective_value"] - 2600.0) < 0.01

    # 3. 余额不足保护：尝试从活期宝扣 ¥2000，实扣 ¥950，余额归 0 不变负
    f_res = ad.apply_funding_cashflow(db, hqb.id, sp, 2000.0, direction="debit", note_prefix="大额加仓")
    assert f_res is not None
    assert f_res["insufficient"] is True
    assert abs(f_res["deducted"] - 950.0) < 0.01
    assert abs(f_res["shortfall"] - 1050.0) < 0.01
    assert abs(f_res["remaining"] - 0.0) < 0.01

    # 4. 卖出回款测试：卖出回款 ¥300 自动回到活期宝
    c_res = ad.apply_funding_cashflow(db, hqb.id, sp, 300.0, direction="credit", note_prefix="止盈回款")
    assert c_res is not None
    assert abs(c_res["remaining"] - 300.0) < 0.01




