import logging
from datetime import datetime

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger

from app.core.config import settings
from app.core.database import SessionLocal
from app.services.auto_dca import execute_auto_dca, settle_pending_transactions
from app.services.market_data import sync_all_assets, warm_up_all_history_cache
from app.services.rebalance import evaluate_rebalance_rules

logger = logging.getLogger(__name__)

scheduler = BackgroundScheduler(timezone=settings.timezone)


def _job_intraday_cn():
    """交易日盘中同步：A股 + 场内ETF(含溢价率) + 黄金 + 规则检查."""
    db = SessionLocal()
    try:
        sync_all_assets(db, asset_types=["etf", "stock", "gold"], include_details=False, sync_type="intraday_quote")
        evaluate_rebalance_rules(db)
    except Exception as exc:
        logger.exception("intraday cn sync failed: %s", exc)
    finally:
        db.close()


def _job_otc_valuation():
    """交易日场外基金盘中估值关键节点（11:35 / 14:30 / 14:50）."""
    db = SessionLocal()
    try:
        sync_all_assets(db, asset_types=["otc_fund"], include_details=False, sync_type="otc_valuation")
        evaluate_rebalance_rules(db)
    except Exception as exc:
        logger.exception("otc valuation sync failed: %s", exc)
    finally:
        db.close()


def _job_otc_nav():
    """场外基金晚间正式净值与次日晨间复核（20:30 / 22:30 / 08:30），同步后自动确认在途份额."""
    db = SessionLocal()
    try:
        sync_all_assets(db, asset_types=["otc_fund"], include_details=False, sync_type="otc_nav")
        settle_pending_transactions(db, notify_webhook=True)
        evaluate_rebalance_rules(db)
    except Exception as exc:
        logger.exception("otc nav sync failed: %s", exc)
    finally:
        db.close()


def _job_fund_details():
    """每日同步场外基金限购额度、天天基金优惠费率与管理/托管费率（08:45 / 13:15）."""
    db = SessionLocal()
    try:
        res = sync_all_assets(db, include_details=True, sync_type="fund_detail")
        evaluate_rebalance_rules(
            db,
            limit_changes=res.get("limit_changes"),
            fee_changes=res.get("fee_changes"),
        )
    except Exception as exc:
        logger.exception("fund details sync failed: %s", exc)
    finally:
        db.close()


def _job_crypto():
    """加密货币 7x24 定时同步."""
    db = SessionLocal()
    try:
        sync_all_assets(db, asset_types=["crypto"], include_details=False, sync_type="crypto_quote")
        evaluate_rebalance_rules(db)
    except Exception as exc:
        logger.exception("crypto sync failed: %s", exc)
    finally:
        db.close()


def _job_daily_history_cache():
    """每日晚间增量补齐全部产品的本地历史日线缓存，并复核确认在途份额."""
    db = SessionLocal()
    try:
        warm_up_all_history_cache(db)
        settle_pending_transactions(db, notify_webhook=True, allow_remote_fetch=False)
    except Exception as exc:
        logger.exception("daily history cache sync failed: %s", exc)
    finally:
        db.close()


def _job_auto_dca_exchange():
    """交易日 15:05 按收盘价执行场内ETF / 黄金 / A股的到期自动定投记账."""
    db = SessionLocal()
    try:
        execute_auto_dca(db, asset_types=["etf", "stock", "gold"], notify_webhook=True)
    except Exception as exc:
        logger.exception("auto dca exchange failed: %s", exc)
    finally:
        db.close()


def _job_auto_dca_otc():
    """交易日 22:40（正式净值更新后）执行场外基金的到期自动定投记账."""
    db = SessionLocal()
    try:
        execute_auto_dca(db, asset_types=["otc_fund"], notify_webhook=True)
    except Exception as exc:
        logger.exception("auto dca otc failed: %s", exc)
    finally:
        db.close()


def _job_auto_dca_crypto():
    """每日 20:00 执行加密货币（7×24）的到期自动定投记账."""
    db = SessionLocal()
    try:
        execute_auto_dca(db, asset_types=["crypto"], notify_webhook=True)
    except Exception as exc:
        logger.exception("auto dca crypto failed: %s", exc)
    finally:
        db.close()


def start_scheduler():
    if scheduler.running:
        return

    # 1. A股/ETF/黄金 盘中高频（周一至周五 09:30-11:30, 13:00-15:00 每 5 分钟）
    scheduler.add_job(
        _job_intraday_cn,
        CronTrigger(day_of_week="mon-fri", hour="9", minute="30-59/5", timezone=settings.timezone),
        id="cn_intraday_am1",
        name="A股/ETF/黄金 早盘前段实时更新",
        replace_existing=True,
    )
    scheduler.add_job(
        _job_intraday_cn,
        CronTrigger(day_of_week="mon-fri", hour="10", minute="*/5", timezone=settings.timezone),
        id="cn_intraday_am2",
        name="A股/ETF/黄金 早盘中段实时更新",
        replace_existing=True,
    )
    scheduler.add_job(
        _job_intraday_cn,
        CronTrigger(day_of_week="mon-fri", hour="11", minute="0-30/5", timezone=settings.timezone),
        id="cn_intraday_am3",
        name="A股/ETF/黄金 早盘尾段实时更新",
        replace_existing=True,
    )
    scheduler.add_job(
        _job_intraday_cn,
        CronTrigger(day_of_week="mon-fri", hour="13-14", minute="*/5", timezone=settings.timezone),
        id="cn_intraday_pm",
        name="A股/ETF/黄金 午盘实时更新",
        replace_existing=True,
    )
    scheduler.add_job(
        _job_intraday_cn,
        CronTrigger(day_of_week="mon-fri", hour="15", minute="2", timezone=settings.timezone),
        id="cn_close_final",
        name="A股/ETF/黄金 收盘定格更新",
        replace_existing=True,
    )

    # 2. 场外基金盘中估值关键节点（辅助 15:00 前定投决策）
    scheduler.add_job(
        _job_otc_valuation,
        CronTrigger(day_of_week="mon-fri", hour="11", minute="35", timezone=settings.timezone),
        id="otc_val_noon",
        name="场外基金午间估值刷新 (11:35)",
        replace_existing=True,
    )
    scheduler.add_job(
        _job_otc_valuation,
        CronTrigger(day_of_week="mon-fri", hour="14", minute="30,50", timezone=settings.timezone),
        id="otc_val_preclose",
        name="场外基金尾盘决策估值刷新 (14:30/14:50)",
        replace_existing=True,
    )

    # 3. 场外基金晚间正式净值更新（多轮确保 QDII 与普通基金全部落库）
    scheduler.add_job(
        _job_otc_nav,
        CronTrigger(hour="20,22", minute="30", timezone=settings.timezone),
        id="otc_nav_evening",
        name="场外基金晚间正式净值同步 (20:30/22:30)",
        replace_existing=True,
    )
    scheduler.add_job(
        _job_otc_nav,
        CronTrigger(hour="8", minute="30", timezone=settings.timezone),
        id="otc_nav_morning",
        name="场外基金晨间净值补齐 (08:30)",
        replace_existing=True,
    )

    # 4. 场内外基金限购额度、费率深度档案同步
    scheduler.add_job(
        _job_fund_details,
        CronTrigger(hour="8", minute="45", timezone=settings.timezone),
        id="fund_detail_am",
        name="产品限购/费率深度档案晨间巡检 (08:45)",
        replace_existing=True,
    )
    scheduler.add_job(
        _job_fund_details,
        CronTrigger(day_of_week="mon-fri", hour="13", minute="15", timezone=settings.timezone),
        id="fund_detail_pm",
        name="产品限购/费率午后复检 (13:15)",
        replace_existing=True,
    )

    # 5. 加密货币 7x24 行情更新
    scheduler.add_job(
        _job_crypto,
        IntervalTrigger(minutes=settings.crypto_interval_minutes),
        id="crypto_24x7",
        name=f"加密货币 7×24 实时行情 (每 {settings.crypto_interval_minutes} 分钟)",
        replace_existing=True,
    )

    # 6. 每日晚间 22:45 自动增量归档本地历史日线缓存
    scheduler.add_job(
        _job_daily_history_cache,
        CronTrigger(hour="22", minute="45", timezone=settings.timezone),
        id="daily_history_cache",
        name="全产品历史日线增量缓存归档 (22:45)",
        replace_existing=True,
    )

    # 7. 自动定投记账定时任务（场内 15:05 / 加密 20:00 / 场外 22:40）
    scheduler.add_job(
        _job_auto_dca_exchange,
        CronTrigger(day_of_week="mon-fri", hour="15", minute="5", timezone=settings.timezone),
        id="auto_dca_exchange",
        name="场内ETF/黄金/A股 到期自动定投记账 (15:05)",
        replace_existing=True,
    )
    scheduler.add_job(
        _job_auto_dca_crypto,
        CronTrigger(hour="20", minute="0", timezone=settings.timezone),
        id="auto_dca_crypto",
        name="加密货币 7×24 到期自动定投记账 (20:00)",
        replace_existing=True,
    )
    scheduler.add_job(
        _job_auto_dca_otc,
        CronTrigger(day_of_week="mon-fri", hour="22", minute="40", timezone=settings.timezone),
        id="auto_dca_otc",
        name="场外基金晚间按正式净值自动定投记账 (22:40)",
        replace_existing=True,
    )

    scheduler.start()
    logger.info("APScheduler started with %d jobs at %s", len(scheduler.get_jobs()), datetime.now())


def stop_scheduler():
    if scheduler.running:
        scheduler.shutdown(wait=False)


def get_scheduler_jobs() -> list[dict]:
    jobs = []
    for j in scheduler.get_jobs():
        jobs.append({
            "id": j.id,
            "name": j.name,
            "next_run_time": j.next_run_time.isoformat() if j.next_run_time else None,
        })
    return jobs
