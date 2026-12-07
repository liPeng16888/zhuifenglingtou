import json
import logging
import re
import time
from datetime import date, datetime, timedelta
from typing import Any

import httpx
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.models import Asset, HistoricalPriceCache, PriceHistory, SyncLog

logger = logging.getLogger(__name__)

# 记录已探到底部（早于上市/成立日期）的标的，避免重复尝试拉取更早历史
_head_exhausted_cache: set[tuple[str, str]] = set()

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "*/*",
}

_fx_cache: dict[str, Any] = {"rate": 7.15, "ts": 0.0}

KNOWN_CRYPTO = {
    "BTC": "比特币 (Bitcoin)",
    "ETH": "以太坊 (Ethereum)",
    "SOL": "Solana",
    "BNB": "币安币 (BNB)",
    "XRP": "瑞波币 (XRP)",
    "DOGE": "狗狗币 (Dogecoin)",
    "ADA": "艾达币 (Cardano)",
    "AVAX": "Avalanche",
    "LINK": "Chainlink",
    "UNI": "Uniswap",
}

KNOWN_GOLD = {
    "AU9999": {"name": "上海黄金 Au99.99 (现货)", "market": "SGE", "secid": "118.AU9999"},
    "518880": {"name": "华安黄金ETF", "market": "SH", "secid": "1.518880"},
    "159934": {"name": "易方达黄金ETF", "market": "SZ", "secid": "0.159934"},
    "159937": {"name": "博时黄金ETF", "market": "SZ", "secid": "0.159937"},
}

KNOWN_CASH = {
    "CASH_HQB": {"name": "天天基金活期宝", "market": "CASH"},
    "CASH_CNY": {"name": "现金机动仓 (CNY)", "market": "CASH"},
    "CASH_YEB": {"name": "支付宝余额宝", "market": "CASH"},
    "CASH_LQT": {"name": "微信零钱通", "market": "CASH"},
}


def _safe_float(val: Any, default: float | None = None) -> float | None:
    if val is None or val == "" or val == "--" or val == "-":
        return default
    try:
        s = str(val).strip().replace("%", "").replace(",", "")
        return float(s)
    except (ValueError, TypeError):
        return default


def _infer_cn_prefix(code: str) -> tuple[str, str]:
    """返回 (腾讯前缀 sh/sz/bj, 东财市场码 1/0)."""
    c = code.strip().upper()
    if c.startswith(("SH", "SZ", "BJ")):
        p = c[:2].lower()
        return p, "1" if p == "sh" else "0"
    if c.startswith(("5", "6", "9")):
        return "sh", "1"
    if c.startswith(("4", "8")):
        return "bj", "0"
    return "sz", "0"


def get_usd_cny_rate() -> float:
    now = time.time()
    if now - _fx_cache["ts"] < 1800 and _fx_cache["ts"] > 0:
        return _fx_cache["rate"]
    try:
        with httpx.Client(timeout=6.0, headers=HEADERS) as client:
            r = client.get("https://open.er-api.com/v6/latest/USD")
            if r.status_code == 200:
                rate = _safe_float(r.json().get("rates", {}).get("CNY"))
                if rate and 5.0 < rate < 10.0:
                    _fx_cache["rate"] = round(rate, 4)
                    _fx_cache["ts"] = now
                    return _fx_cache["rate"]
    except Exception as exc:
        logger.warning("Failed to fetch USD/CNY FX rate: %s", exc)
    return _fx_cache["rate"]


def fetch_fund_fee_html(code: str) -> dict[str, Any]:
    """解析天天基金费率页面，提取管理费、托管费、销售服务费与赎回费率阶梯."""
    result: dict[str, Any] = {}
    url = f"https://fundf10.eastmoney.com/jjfl_{code}.html"
    try:
        with httpx.Client(timeout=8.0, headers=HEADERS) as client:
            r = client.get(url)
            if r.status_code != 200:
                return result
            html = r.text

        def _extract_rate(label: str) -> float | None:
            m = re.search(rf"{label}.*?<td[^>]*>(.*?)</td>", html, re.S)
            if not m:
                return None
            txt = re.sub(r"<[^>]+>", "", m.group(1)).strip()
            num = re.search(r"(\d+(?:\.\d+)?)\s*%", txt)
            return float(num.group(1)) if num else None

        mg = _extract_rate("管理费率")
        tg = _extract_rate("托管费率")
        xs = _extract_rate("销售服务费率")
        if mg is not None:
            result["management_fee"] = mg
        if tg is not None:
            result["custodian_fee"] = tg
        if xs is not None:
            result["service_fee"] = xs
        if any(x is not None for x in (mg, tg, xs)):
            result["holding_fee_total"] = round((mg or 0.0) + (tg or 0.0) + (xs or 0.0), 4)

        # 提取赎回费率阶梯
        redeem_section = re.search(r"赎回费率.*?<table[^>]*>(.*?)</table>", html, re.S)
        if redeem_section:
            rows = re.findall(r"<tr[^>]*>(.*?)</tr>", redeem_section.group(1), re.S)
            tiers = []
            for row in rows[1:]:
                cols = [re.sub(r"<[^>]+>", "", c).strip() for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
                if len(cols) >= 3:
                    tiers.append({"period": cols[1], "rate": cols[2]})
                elif len(cols) == 2:
                    tiers.append({"period": cols[0], "rate": cols[1]})
            if tiers:
                result["redeem_fee_schedule"] = tiers
    except Exception as exc:
        logger.warning("fetch_fund_fee_html failed for %s: %s", code, exc)
    return result


def fetch_otc_fund_detail(code: str) -> dict[str, Any]:
    """拉取场外/场内基金基础档案、限购额度、申购费率、管理/托管/赎回费率."""
    data: dict[str, Any] = {}
    url = (
        f"https://fundmobapi.eastmoney.com/FundMNewApi/FundMNBasicInformation"
        f"?FCODE={code}&deviceid=Wap&plat=Wap&product=EFund&version=2.0.0"
    )
    try:
        with httpx.Client(timeout=8.0, headers=HEADERS) as client:
            r = client.get(url)
            if r.status_code == 200:
                datas = r.json().get("Datas") or {}
                if datas:
                    data["name"] = datas.get("SHORTNAME") or code
                    dwjz = _safe_float(datas.get("DWJZ"))
                    if dwjz:
                        data["current_price"] = dwjz
                        data["price_cny"] = dwjz
                    rzdf = _safe_float(datas.get("RZDF"))
                    if rzdf is not None:
                        data["change_pct"] = rzdf
                    data["nav_date"] = datas.get("FSRQ")
                    data["purchase_status"] = datas.get("SGZT")
                    data["redeem_status"] = datas.get("SHZT")
                    data["daily_limit_note"] = datas.get("SGZTMARK") or (
                        "，".join(datas.get("TRADEMARKLIST") or []) or None
                    )
                    maxsg = _safe_float(datas.get("MAXSG"))
                    # 东方财富用极大值如 1e11 表示不限购
                    if maxsg is not None and 0 < maxsg < 1e9:
                        data["daily_limit_amount"] = maxsg
                    elif datas.get("SGZT") == "暂停申购":
                        data["daily_limit_amount"] = 0.0
                    else:
                        data["daily_limit_amount"] = None

                    data["min_purchase_amount"] = _safe_float(datas.get("MINSG"))
                    data["min_dca_amount"] = _safe_float(datas.get("MINDT"))
                    data["purchase_fee_origin"] = _safe_float(datas.get("SOURCERATE"))
                    data["purchase_fee_discount"] = _safe_float(datas.get("RATE"))
                    data["fund_company"] = datas.get("JJGS")
                    data["fund_manager"] = datas.get("JJJL")
                    data["fund_type"] = datas.get("FTYPE")
                    endnav = _safe_float(datas.get("ENDNAV"))
                    if endnav:
                        data["fund_scale_yi"] = round(endnav / 1e8, 2)
                    risk_map = {"1": "R1 低风险", "2": "R2 中低风险", "3": "R3 中风险", "4": "R4 中高风险", "5": "R5 高风险"}
                    rl = str(datas.get("RISKLEVEL") or "")
                    data["risk_level"] = risk_map.get(rl, rl or None)
                    data["extra_meta"] = {
                        "syl_1w": _safe_float(datas.get("SYL_Z")),
                        "syl_1m": _safe_float(datas.get("SYL_Y")),
                        "syl_3m": _safe_float(datas.get("SYL_3Y")),
                        "syl_6m": _safe_float(datas.get("SYL_6Y")),
                        "syl_1y": _safe_float(datas.get("SYL_1N")),
                        "syl_ytd": _safe_float(datas.get("SYL_JN")),
                        "sharpe_1y": _safe_float(datas.get("SHARP1")),
                        "max_drawdown_1y": _safe_float(datas.get("MAXRETRA1")),
                        "stddev_1y": _safe_float(datas.get("STDDEV1")),
                        "estab_date": datas.get("ESTABDATE"),
                    }
    except Exception as exc:
        logger.warning("fetch_otc_fund_detail failed for %s: %s", code, exc)

    fee_data = fetch_fund_fee_html(code)
    data.update(fee_data)
    return data


def fetch_otc_fund_quotes(codes: list[str]) -> dict[str, dict[str, Any]]:
    """批量拉取场外基金最新净值与盘中估值."""
    if not codes:
        return {}
    out: dict[str, dict[str, Any]] = {}
    url = (
        "https://fundmobapi.eastmoney.com/FundMNewApi/FundMNFInfo"
        f"?pageIndex=1&pageSize={max(20, len(codes))}&plat=Android&appType=ttjj"
        f"&product=EFund&Version=1&deviceid=1&Fcodes={','.join(codes)}"
    )
    try:
        with httpx.Client(timeout=8.0, headers=HEADERS) as client:
            r = client.get(url)
            if r.status_code == 200:
                for item in r.json().get("Datas") or []:
                    code = item.get("FCODE")
                    if not code:
                        continue
                    nav = _safe_float(item.get("NAV"))
                    gsz = _safe_float(item.get("GSZ"))
                    gszzl = _safe_float(item.get("GSZZL"))
                    nav_chg = _safe_float(item.get("NAVCHGRT"), 0.0)
                    eff_price = gsz if (gsz and gsz > 0) else (nav or 0.0)
                    eff_chg = gszzl if gszzl is not None else (nav_chg or 0.0)
                    out[code] = {
                        "name": item.get("SHORTNAME"),
                        "current_price": nav or eff_price,
                        "price_cny": eff_price,
                        "change_pct": eff_chg,
                        "estimated_nav": gsz,
                        "estimated_change_pct": gszzl,
                        "nav_date": item.get("PDATE"),
                    }
    except Exception as exc:
        logger.warning("fetch_otc_fund_quotes failed: %s", exc)
    return out


def fetch_cn_exchange_quotes(codes: list[str]) -> dict[str, dict[str, Any]]:
    """批量拉取 A股 / 场内ETF / 场内黄金ETF 实时行情（含 IOPV、实时溢价率、PE/PB、规模）."""
    if not codes:
        return {}
    symbol_map: dict[str, str] = {}
    q_list = []
    for c in codes:
        pure = re.sub(r"^(sh|sz|bj)", "", c.strip(), flags=re.I)
        prefix, _ = _infer_cn_prefix(pure)
        sym = f"{prefix}{pure}"
        symbol_map[sym] = c
        q_list.append(sym)

    out: dict[str, dict[str, Any]] = {}
    url = f"https://qt.gtimg.cn/q={','.join(q_list)}"
    try:
        with httpx.Client(timeout=8.0, headers=HEADERS) as client:
            r = client.get(url)
            text = r.content.decode("gbk", errors="ignore")
        for line in text.strip().splitlines():
            m = re.match(r"v_([a-z]{2}\d+)=\"(.*)\";?", line.strip())
            if not m:
                continue
            sym, payload = m.group(1), m.group(2)
            parts = payload.split("~")
            if len(parts) < 40:
                continue
            orig_code = symbol_map.get(sym, parts[1])
            price = _safe_float(parts[3], 0.0) or 0.0
            prev_close = _safe_float(parts[4], price) or price
            chg_pct = _safe_float(parts[32], 0.0) or 0.0
            vol = _safe_float(parts[36])
            amt = _safe_float(parts[37])
            turnover = _safe_float(parts[38])
            pe_ttm = _safe_float(parts[39])
            scale_yi = _safe_float(parts[45])
            pb = _safe_float(parts[46])
            premium = _safe_float(parts[77]) if len(parts) > 77 else None
            iopv = _safe_float(parts[78]) if len(parts) > 78 else None
            if premium is None and iopv and iopv > 0 and price > 0:
                premium = round((price - iopv) / iopv * 100.0, 2)
            out[orig_code] = {
                "name": parts[1] if False else parts[1],  # fallback below
                "display_name": parts[1],
                "real_name": parts[1],
                "current_price": price,
                "price_cny": price,
                "prev_close": prev_close,
                "change_pct": chg_pct,
                "volume": vol,
                "amount": amt,
                "turnover_rate": turnover,
                "pe_ttm": pe_ttm,
                "pb": pb,
                "fund_scale_yi": scale_yi,
                "iopv": iopv,
                "premium_rate": premium,
                "nav_date": datetime.now().strftime("%Y-%m-%d"),
            }
            # Tencent: parts[1]=name, parts[2]=code
            out[orig_code]["name"] = parts[1]
    except Exception as exc:
        logger.warning("fetch_cn_exchange_quotes failed: %s", exc)
    return out


def fetch_gold_spot_quote(code: str = "AU9999") -> dict[str, Any]:
    """拉取上海黄金交易所 Au99.99 实时金价（元/克）."""
    url = "https://push2.eastmoney.com/api/qt/stock/get?secid=118.AU9999&fields=f43,f44,f45,f46,f57,f58,f59,f60,f169,f170"
    for attempt in range(2):
        try:
            with httpx.Client(
                timeout=6.0,
                headers={**HEADERS, "Referer": "https://quote.eastmoney.com/"},
            ) as client:
                r = client.get(url)
                if r.status_code == 200:
                    d = r.json().get("data") or {}
                    decimals = int(d.get("f59") or 2)
                    scale = 10 ** decimals
                    price = _safe_float(d.get("f43"))
                    prev = _safe_float(d.get("f60"))
                    chg = _safe_float(d.get("f170"))
                    if price and price > 0:
                        real_price = round(price / scale, 2)
                        real_prev = round(prev / scale, 2) if prev else real_price
                        real_chg = round(chg / 100.0, 2) if chg is not None else 0.0
                        return {
                            "name": "上海黄金 Au99.99 (现货)",
                            "current_price": real_price,
                            "price_cny": real_price,
                            "prev_close": real_prev,
                            "change_pct": real_chg,
                            "nav_date": datetime.now().strftime("%Y-%m-%d"),
                        }
        except Exception as exc:
            logger.warning("fetch_gold_spot_quote attempt %d failed: %s", attempt + 1, exc)
            time.sleep(0.3)

    # 容错降级：以华安黄金 ETF (518880) * 105 近似参考现货金价
    etf_q = fetch_cn_exchange_quotes(["518880"]).get("518880")
    if etf_q and etf_q.get("current_price"):
        approx = round(etf_q["current_price"] * 105.0, 2)
        return {
            "name": "上海黄金 Au99.99 (参考)",
            "current_price": approx,
            "price_cny": approx,
            "prev_close": round(etf_q["prev_close"] * 105.0, 2),
            "change_pct": etf_q["change_pct"],
            "nav_date": datetime.now().strftime("%Y-%m-%d"),
        }
    return {}


def fetch_crypto_quote(symbol: str) -> dict[str, Any]:
    """拉取加密货币 USDT 实时行情并折算 CNY，支持 OKX 主源 + Binance 备用源."""
    sym = symbol.upper().replace("-USDT", "").replace("USDT", "").strip()
    fx = get_usd_cny_rate()

    # Primary: OKX
    try:
        with httpx.Client(timeout=6.0, headers=HEADERS) as client:
            r = client.get(f"https://www.okx.com/api/v5/market/ticker?instId={sym}-USDT")
            if r.status_code == 200:
                arr = r.json().get("data") or []
                if arr:
                    item = arr[0]
                    last = _safe_float(item.get("last"), 0.0) or 0.0
                    open24 = _safe_float(item.get("open24h"), last) or last
                    chg_pct = round((last - open24) / open24 * 100.0, 2) if open24 > 0 else 0.0
                    vol_ccy = _safe_float(item.get("volCcy24h"))
                    return {
                        "name": KNOWN_CRYPTO.get(sym, f"{sym} (Crypto)"),
                        "current_price": round(last, 4),
                        "price_cny": round(last * fx, 2),
                        "prev_close": round(open24, 4),
                        "change_pct": chg_pct,
                        "amount": round(vol_ccy / 1e4, 2) if vol_ccy else None,
                        "fx_rate_cny": fx,
                        "nav_date": datetime.now().strftime("%Y-%m-%d"),
                    }
    except Exception as exc:
        logger.warning("OKX crypto fetch failed for %s: %s", sym, exc)

    # Fallback: Binance
    try:
        with httpx.Client(timeout=6.0, headers=HEADERS) as client:
            r = client.get(f"https://api.binance.com/api/v3/ticker/24hr?symbol={sym}USDT")
            if r.status_code == 200:
                item = r.json()
                last = _safe_float(item.get("lastPrice"), 0.0) or 0.0
                prev = _safe_float(item.get("prevClosePrice"), last) or last
                chg_pct = _safe_float(item.get("priceChangePercent"), 0.0) or 0.0
                qv = _safe_float(item.get("quoteVolume"))
                return {
                    "name": KNOWN_CRYPTO.get(sym, f"{sym} (Crypto)"),
                    "current_price": round(last, 4),
                    "price_cny": round(last * fx, 2),
                    "prev_close": round(prev, 4),
                    "change_pct": round(chg_pct, 2),
                    "amount": round(qv / 1e4, 2) if qv else None,
                    "fx_rate_cny": fx,
                    "nav_date": datetime.now().strftime("%Y-%m-%d"),
                }
    except Exception as exc:
        logger.warning("Binance crypto fetch failed for %s: %s", sym, exc)

    return {}


def fetch_historical_series(
    code: str,
    asset_type: str,
    start_date: date,
    end_date: date,
) -> list[tuple[date, float]]:
    """
    获取任意品类资产的统一人民币日频历史价格序列 [(trade_date, price_cny), ...]。
    - otc_fund: 天天基金 pingzhongdata 累计复权净值
    - etf / stock / 黄金ETF: 东方财富前复权日K线（腾讯 fqKline 兜底）
    - gold (AU9999): 东方财富 118.AU9999 日K线
    - crypto: Binance / OKX 日K线 * USD/CNY 汇率
    """
    if asset_type == "cash":
        # 现金 / 活期宝 / 货币基金恒定 1.0000 净值（按工作日生成基准序列供回测对齐）
        pts: list[tuple[date, float]] = []
        cur = start_date
        while cur <= end_date:
            if cur.weekday() < 5:
                pts.append((cur, 1.0))
            cur += timedelta(days=1)
        return pts
    if asset_type == "otc_fund":
        return _fetch_otc_fund_history(code, start_date, end_date)
    if asset_type == "crypto":
        return _fetch_crypto_history(code, start_date, end_date)
    if asset_type == "gold" and code.upper() in ("AU9999", "AU99.99", "SGE_AU9999"):
        return _fetch_eastmoney_kline("118.AU9999", start_date, end_date)
    # etf, stock, or gold ETF (6-digit numeric)
    pure = re.sub(r"^(sh|sz|bj)", "", code.strip(), flags=re.I)
    _, mkt = _infer_cn_prefix(pure)
    series = _fetch_eastmoney_kline(f"{mkt}.{pure}", start_date, end_date)
    if series:
        return series
    return _fetch_tencent_kline(pure, start_date, end_date)


def _fetch_otc_fund_history(code: str, start_date: date, end_date: date) -> list[tuple[date, float]]:
    url = f"https://fund.eastmoney.com/pingzhongdata/{code}.js"
    try:
        with httpx.Client(timeout=12.0, headers=HEADERS) as client:
            r = client.get(url)
            if r.status_code != 200:
                return []
            text = r.text
        # 优先使用累计净值 Data_ACWorthTrend，包含分红再投效应
        m = re.search(r"var\s+Data_ACWorthTrend\s*=\s*(\[\[.*?\]\]);", text, re.S)
        points: list[tuple[date, float]] = []
        if m:
            arr = json.loads(m.group(1))
            for ts_ms, val in arr:
                if val is None or val <= 0:
                    continue
                d = datetime.fromtimestamp(ts_ms / 1000.0).date()
                if start_date <= d <= end_date:
                    points.append((d, float(val)))
            if points:
                return points
        # 回退到单位净值 Data_netWorthTrend
        m2 = re.search(r"var\s+Data_netWorthTrend\s*=\s*(\[\{.*?\}\]);", text, re.S)
        if m2:
            arr2 = json.loads(m2.group(1))
            for item in arr2:
                val = _safe_float(item.get("y"))
                ts_ms = item.get("x")
                if not val or not ts_ms:
                    continue
                d = datetime.fromtimestamp(ts_ms / 1000.0).date()
                if start_date <= d <= end_date:
                    points.append((d, val))
        return points
    except Exception as exc:
        logger.warning("_fetch_otc_fund_history failed for %s: %s", code, exc)
        return []


def _fetch_eastmoney_kline(secid: str, start_date: date, end_date: date) -> list[tuple[date, float]]:
    url = (
        "https://push2his.eastmoney.com/api/qt/stock/kline/get"
        f"?secid={secid}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56"
        f"&klt=101&fqt=1&beg={start_date.strftime('%Y%m%d')}&end={end_date.strftime('%Y%m%d')}"
    )
    for attempt in range(2):
        try:
            with httpx.Client(
                timeout=10.0,
                headers={**HEADERS, "Referer": "https://quote.eastmoney.com/"},
            ) as client:
                r = client.get(url)
                if r.status_code == 200:
                    klines = (r.json().get("data") or {}).get("klines") or []
                    pts = []
                    for row in klines:
                        cols = row.split(",")
                        if len(cols) >= 3:
                            d = date.fromisoformat(cols[0])
                            close = _safe_float(cols[2])
                            if close and close > 0:
                                pts.append((d, close))
                    if pts:
                        return pts
        except Exception as exc:
            logger.warning("_fetch_eastmoney_kline %s attempt %d failed: %s", secid, attempt + 1, exc)
            time.sleep(0.3)
    return []


def _fetch_tencent_kline(pure_code: str, start_date: date, end_date: date) -> list[tuple[date, float]]:
    prefix, _ = _infer_cn_prefix(pure_code)
    sym = f"{prefix}{pure_code}"
    url = (
        f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get"
        f"?param={sym},day,{start_date.isoformat()},{end_date.isoformat()},1500,qfq"
    )
    try:
        with httpx.Client(timeout=10.0, headers=HEADERS) as client:
            r = client.get(url)
            if r.status_code != 200:
                return []
            node = (r.json().get("data") or {}).get(sym) or {}
            rows = node.get("qfqday") or node.get("day") or []
            pts = []
            for row in rows:
                if len(row) >= 3:
                    d = date.fromisoformat(row[0])
                    close = _safe_float(row[2])
                    if close and close > 0 and start_date <= d <= end_date:
                        pts.append((d, close))
            return pts
    except Exception as exc:
        logger.warning("_fetch_tencent_kline %s failed: %s", sym, exc)
        return []


def _fetch_crypto_history(symbol: str, start_date: date, end_date: date) -> list[tuple[date, float]]:
    sym = symbol.upper().replace("-USDT", "").replace("USDT", "").strip()
    fx = get_usd_cny_rate()
    pts: list[tuple[date, float]] = []

    # Primary: Binance klines (supports pagination up to 1000 days per call)
    try:
        cur_start = datetime.combine(start_date, datetime.min.time())
        end_dt = datetime.combine(end_date, datetime.max.time())
        with httpx.Client(timeout=10.0, headers=HEADERS) as client:
            for _ in range(6):
                if cur_start > end_dt:
                    break
                params = {
                    "symbol": f"{sym}USDT",
                    "interval": "1d",
                    "startTime": int(cur_start.timestamp() * 1000),
                    "endTime": int(end_dt.timestamp() * 1000),
                    "limit": 1000,
                }
                r = client.get("https://api.binance.com/api/v3/klines", params=params)
                if r.status_code != 200:
                    break
                rows = r.json()
                if not isinstance(rows, list) or not rows:
                    break
                for row in rows:
                    d = datetime.fromtimestamp(row[0] / 1000.0).date()
                    close_usd = _safe_float(row[4])
                    if close_usd and close_usd > 0 and start_date <= d <= end_date:
                        pts.append((d, round(close_usd * fx, 4)))
                last_ts = rows[-1][0]
                next_dt = datetime.fromtimestamp(last_ts / 1000.0) + timedelta(days=1)
                if next_dt <= cur_start:
                    break
                cur_start = next_dt
                if len(rows) < 1000:
                    break
        if pts:
            # 去重按日期排序
            dedup = dict(pts)
            return sorted(dedup.items(), key=lambda x: x[0])
    except Exception as exc:
        logger.warning("Binance history failed for %s: %s", sym, exc)

    # Fallback: OKX candles
    try:
        with httpx.Client(timeout=10.0, headers=HEADERS) as client:
            r = client.get(f"https://www.okx.com/api/v5/market/candles?instId={sym}-USDT&bar=1D&limit=300")
            if r.status_code == 200:
                rows = r.json().get("data") or []
                for row in rows:
                    d = datetime.fromtimestamp(int(row[0]) / 1000.0).date()
                    close_usd = _safe_float(row[4])
                    if close_usd and close_usd > 0 and start_date <= d <= end_date:
                        pts.append((d, round(close_usd * fx, 4)))
        if pts:
            return sorted(dict(pts).items(), key=lambda x: x[0])
    except Exception as exc:
        logger.warning("OKX history failed for %s: %s", sym, exc)

    return []


def search_instruments(query: str, asset_type: str | None = None) -> list[dict[str, Any]]:
    """支持按代码或中文简称搜索全品类标的（基金、ETF、A股、黄金、加密货币）."""
    q = query.strip()
    if not q:
        return []
    q_up = q.upper()
    results: list[dict[str, Any]] = []

    # 1. 内置加密与黄金快捷匹配
    if asset_type in (None, "", "crypto"):
        for sym, cname in KNOWN_CRYPTO.items():
            if q_up in sym or q_up in cname.upper():
                results.append({"code": sym, "name": cname, "asset_type": "crypto", "market": "CRYPTO"})

    if asset_type in (None, "", "gold"):
        for gcode, info in KNOWN_GOLD.items():
            if q_up in gcode or q_up in info["name"].upper() or "黄金" in q:
                results.append({"code": gcode, "name": info["name"], "asset_type": "gold", "market": info["market"]})

    if asset_type in (None, "", "cash"):
        for ccode, info in KNOWN_CASH.items():
            if (
                q_up in ccode
                or q_up in info["name"].upper()
                or any(kw in q for kw in ("现金", "活期", "货币", "余额", "零钱", "机动"))
            ):
                results.append({"code": ccode, "name": info["name"], "asset_type": "cash", "market": info["market"]})

    # 2. 天天基金/东方财富搜索接口
    if asset_type in (None, "", "otc_fund", "etf", "stock"):
        try:
            url = (
                "https://fundsuggest.eastmoney.com/FundSearch/api/FundSearchAPI.ashx"
                f"?m=1&key={q}"
            )
            if asset_type in (None, "", "otc_fund", "etf"):
                with httpx.Client(timeout=5.0, headers=HEADERS) as client:
                    r = client.get(url)
                    if r.status_code == 200:
                        for item in (r.json().get("Datas") or [])[:10]:
                            code = item.get("CODE")
                            name = item.get("NAME")
                            cat = str(item.get("CATEGORY") or "")
                            if not code or not name:
                                continue
                            # 场内 ETF/LOF 通常为 51xxxx / 159xxx / 588xxx / 56xxxx / 16xxxx
                            is_etf = code.startswith(("51", "159", "588", "56", "50", "16")) and (
                                "ETF" in name.upper() or "LOF" in name.upper()
                            )
                            inferred = "etf" if is_etf else "otc_fund"
                            if asset_type and asset_type != inferred:
                                continue
                            results.append({
                                "code": code,
                                "name": name,
                                "asset_type": inferred,
                                "market": _infer_cn_prefix(code)[0].upper() if inferred == "etf" else "CN_FUND",
                                "extra": cat,
                            })
        except Exception as exc:
            logger.warning("fund suggest failed: %s", exc)

    # 3. 东方财富股票/ETF联想
    if asset_type in (None, "", "stock", "etf"):
        try:
            url = (
                "https://searchapi.eastmoney.com/api/suggest/get"
                f"?input={q}&type=14&token=D43BF722C8E33BDC906FB84D85E326E8&count=8"
            )
            with httpx.Client(timeout=5.0, headers=HEADERS) as client:
                r = client.get(url)
                if r.status_code == 200:
                    rows = (r.json().get("QuotationCodeTable") or {}).get("Data") or []
                    for row in rows:
                        code = row.get("Code")
                        name = row.get("Name")
                        sec_type = str(row.get("SecurityTypeName") or "")
                        mkt_num = str(row.get("MktNum") or "")
                        if not code or mkt_num not in ("0", "1"):
                            continue
                        inferred = "etf" if ("ETF" in sec_type.upper() or "LOF" in sec_type.upper() or "基金" in sec_type) else "stock"
                        if asset_type and asset_type != inferred:
                            continue
                        if not any(x["code"] == code for x in results):
                            results.append({
                                "code": code,
                                "name": name,
                                "asset_type": inferred,
                                "market": "SH" if mkt_num == "1" else "SZ",
                                "extra": sec_type,
                            })
        except Exception as exc:
            logger.warning("stock suggest failed: %s", exc)

    # 去重
    seen = set()
    deduped = []
    for item in results:
        key = (item["code"], item["asset_type"])
        if key not in seen:
            seen.add(key)
            deduped.append(item)
    return deduped[:15]


def _snapshot_asset_fees(asset: Asset) -> dict[str, float | None]:
    meta = asset.extra_meta or {}
    return {
        "platform_purchase_fee": meta.get("platform_purchase_fee") if meta.get("platform_purchase_fee") is not None else asset.purchase_fee_discount,
        "management_fee": asset.management_fee,
        "custodian_fee": asset.custodian_fee,
        "service_fee": asset.service_fee,
    }


def _diff_asset_fees(asset: Asset, old_fees: dict[str, float | None]) -> list[dict[str, Any]]:
    """对比同步前后的天天基金优惠申购费、管理费、托管费、销售服务费变化."""
    new_fees = _snapshot_asset_fees(asset)
    labels = {
        "platform_purchase_fee": "天天基金优惠申购费",
        "management_fee": "年化管理费率",
        "custodian_fee": "年化托管费率",
        "service_fee": "销售服务费率",
    }
    diffs = []
    for k, label in labels.items():
        ov, nv = old_fees.get(k), new_fees.get(k)
        if ov is not None and nv is not None and abs(float(ov) - float(nv)) >= 1e-4:
            diffs.append({
                "asset_id": asset.id,
                "code": asset.code,
                "name": asset.name,
                "field": k,
                "label": label,
                "old_value": float(ov),
                "new_value": float(nv),
            })
    return diffs


def sync_asset_details(db: Session, asset: Asset) -> bool:
    """同步单个产品的深度详情（场外基金限购/费率、场内基金持仓费率、基础档案），尊重自定义申购费锁定."""
    now = datetime.now()
    updated = False

    if asset.asset_type == "otc_fund":
        info = fetch_otc_fund_detail(asset.code)
        if info:
            platform_fee = info.get("purchase_fee_discount")
            merged_meta = dict(asset.extra_meta or {})
            if isinstance(info.get("extra_meta"), dict):
                merged_meta.update(info["extra_meta"])
            if platform_fee is not None:
                merged_meta["platform_purchase_fee"] = platform_fee

            for k, v in info.items():
                if k == "extra_meta":
                    continue
                if k == "purchase_fee_discount" and asset.lock_purchase_fee:
                    # 用户锁定了自定义申购费（如活期宝/超级转换0折），不覆盖
                    continue
                if hasattr(asset, k) and v is not None:
                    setattr(asset, k, v)
            asset.extra_meta = merged_meta
            asset.detail_synced_at = now
            asset.last_synced_at = now
            updated = True
    elif asset.asset_type == "etf" or (asset.asset_type == "gold" and asset.code.isdigit()):
        info = fetch_otc_fund_detail(asset.code)
        if info:
            for k in (
                "management_fee",
                "custodian_fee",
                "service_fee",
                "holding_fee_total",
                "fund_company",
                "fund_manager",
                "fund_type",
                "risk_level",
                "extra_meta",
            ):
                if info.get(k) is not None:
                    setattr(asset, k, info[k])
            if asset.trade_commission_rate is None:
                asset.trade_commission_rate = 0.01  # 默认万一
            asset.detail_synced_at = now
            updated = True
    elif asset.asset_type == "stock":
        if asset.trade_commission_rate is None:
            asset.trade_commission_rate = 0.015  # 万1.5
        if asset.stamp_duty_rate is None:
            asset.stamp_duty_rate = 0.05  # 卖出印花税 0.05%
        asset.detail_synced_at = now
        updated = True
    elif asset.asset_type == "gold":
        if asset.spread_rate is None:
            asset.spread_rate = 0.15  # 积存金/现货参考点差 0.15%
        asset.detail_synced_at = now
        updated = True
    elif asset.asset_type == "crypto":
        if asset.spread_rate is None:
            asset.spread_rate = 0.10  # 交易所现货 maker/taker 0.10%
        asset.detail_synced_at = now
        updated = True
    elif asset.asset_type == "cash":
        asset.current_price = 1.0
        asset.price_cny = 1.0
        asset.prev_close = 1.0
        asset.change_pct = 0.0
        asset.spread_rate = 0.0
        asset.purchase_status = asset.purchase_status or "开放申购"
        asset.redeem_status = asset.redeem_status or "开放赎回"
        asset.detail_synced_at = now
        asset.last_synced_at = now
        updated = True

    if updated:
        db.add(asset)
    return updated


def sync_all_assets(
    db: Session,
    asset_types: list[str] | None = None,
    include_details: bool = False,
    sync_type: str = "manual_all",
    account_id: int | None = None,
) -> dict[str, Any]:
    """统一同步所有（或指定账户/类型）资产的实时行情与可选深度详情，并写入 SyncLog 和当日 PriceHistory."""
    t0 = time.time()
    query = db.query(Asset)
    if account_id is not None:
        query = query.filter(Asset.account_id == account_id)
    if asset_types:
        query = query.filter(Asset.asset_type.in_(asset_types))
    assets = query.all()
    now = datetime.now()
    today = now.date()
    updated_count = 0
    limit_changes: list[dict[str, Any]] = []
    fee_changes: list[dict[str, Any]] = []

    # 按品类分组批量抓取
    otc_assets = [a for a in assets if a.asset_type == "otc_fund"]
    exchange_assets = [
        a for a in assets
        if a.asset_type in ("etf", "stock") or (a.asset_type == "gold" and a.code.isdigit())
    ]
    gold_spot_assets = [a for a in assets if a.asset_type == "gold" and not a.code.isdigit()]
    crypto_assets = [a for a in assets if a.asset_type == "crypto"]
    cash_assets = [a for a in assets if a.asset_type == "cash"]

    # 1. 场外基金行情
    if otc_assets:
        quotes = fetch_otc_fund_quotes([a.code for a in otc_assets])
        for a in otc_assets:
            q = quotes.get(a.code)
            if q and q.get("price_cny", 0) > 0:
                if q.get("name"):
                    a.name = q["name"]
                a.current_price = q["current_price"]
                a.price_cny = q["price_cny"]
                a.change_pct = q["change_pct"]
                a.estimated_nav = q.get("estimated_nav")
                a.estimated_change_pct = q.get("estimated_change_pct")
                a.nav_date = q.get("nav_date") or a.nav_date
                a.last_synced_at = now
                updated_count += 1
                _upsert_price_history(db, a, today)
            if include_details or a.detail_synced_at is None:
                was_synced = a.detail_synced_at is not None
                old_limit = a.daily_limit_amount
                old_status = a.purchase_status
                old_fees = _snapshot_asset_fees(a) if was_synced else {}
                if sync_asset_details(db, a):
                    if was_synced and old_status and (old_status != a.purchase_status or old_limit != a.daily_limit_amount):
                        limit_changes.append({
                            "asset_id": a.id,
                            "code": a.code,
                            "name": a.name,
                            "old_status": old_status,
                            "new_status": a.purchase_status,
                            "old_limit": old_limit,
                            "new_limit": a.daily_limit_amount,
                        })
                    if was_synced:
                        fee_changes.extend(_diff_asset_fees(a, old_fees))

    # 2. A股 + 场内ETF + 黄金ETF
    if exchange_assets:
        quotes = fetch_cn_exchange_quotes([a.code for a in exchange_assets])
        for a in exchange_assets:
            q = quotes.get(a.code)
            if q and q.get("price_cny", 0) > 0:
                if q.get("name") and (not a.name or a.name == a.code):
                    a.name = q["name"]
                a.current_price = q["current_price"]
                a.price_cny = q["price_cny"]
                a.prev_close = q["prev_close"]
                a.change_pct = q["change_pct"]
                a.volume = q.get("volume")
                a.amount = q.get("amount")
                a.turnover_rate = q.get("turnover_rate")
                a.pe_ttm = q.get("pe_ttm")
                a.pb = q.get("pb")
                if q.get("fund_scale_yi"):
                    a.fund_scale_yi = q["fund_scale_yi"]
                if q.get("iopv"):
                    a.iopv = q["iopv"]
                if q.get("premium_rate") is not None:
                    a.premium_rate = q["premium_rate"]
                a.nav_date = q.get("nav_date")
                a.last_synced_at = now
                updated_count += 1
                _upsert_price_history(db, a, today)
            if include_details or a.detail_synced_at is None:
                was_synced = a.detail_synced_at is not None
                old_fees = _snapshot_asset_fees(a) if was_synced else {}
                if sync_asset_details(db, a) and was_synced:
                    fee_changes.extend(_diff_asset_fees(a, old_fees))

    # 3. 黄金现货
    for a in gold_spot_assets:
        q = fetch_gold_spot_quote(a.code)
        if q and q.get("price_cny", 0) > 0:
            a.current_price = q["current_price"]
            a.price_cny = q["price_cny"]
            a.prev_close = q["prev_close"]
            a.change_pct = q["change_pct"]
            a.nav_date = q.get("nav_date")
            a.last_synced_at = now
            updated_count += 1
            _upsert_price_history(db, a, today)
        if include_details or a.detail_synced_at is None:
            sync_asset_details(db, a)

    # 4. 加密货币
    for a in crypto_assets:
        q = fetch_crypto_quote(a.code)
        if q and q.get("price_cny", 0) > 0:
            a.current_price = q["current_price"]
            a.price_cny = q["price_cny"]
            a.prev_close = q["prev_close"]
            a.change_pct = q["change_pct"]
            a.amount = q.get("amount")
            a.fx_rate_cny = q.get("fx_rate_cny", 7.15)
            a.nav_date = q.get("nav_date")
            a.last_synced_at = now
            updated_count += 1
            _upsert_price_history(db, a, today)
        if include_details or a.detail_synced_at is None:
            sync_asset_details(db, a)

    # 5. 现金 / 活期宝 / 货币机动仓（恒定 ¥1.0000，无需外部接口）
    for a in cash_assets:
        a.current_price = 1.0
        a.price_cny = 1.0
        a.prev_close = 1.0
        a.change_pct = 0.0
        a.nav_date = today.isoformat()
        a.last_synced_at = now
        updated_count += 1
        _upsert_price_history(db, a, today)
        if include_details or a.detail_synced_at is None:
            sync_asset_details(db, a)

    duration_ms = int((time.time() - t0) * 1000)
    status = "success" if updated_count == len(assets) else ("partial" if updated_count > 0 else "failed")
    summary = f"同步 {updated_count}/{len(assets)} 个标的（耗时 {duration_ms}ms）"
    if include_details:
        summary += "，含限购/费率深度档案"

    log = SyncLog(
        sync_type=sync_type,
        status=status if assets else "success",
        updated_count=updated_count,
        duration_ms=duration_ms,
        summary=summary,
    )
    db.add(log)
    db.commit()

    return {
        "status": log.status,
        "updated_count": updated_count,
        "total_count": len(assets),
        "duration_ms": duration_ms,
        "summary": summary,
        "limit_changes": limit_changes,
        "fee_changes": fee_changes,
    }


def _upsert_price_history(db: Session, asset: Asset, trade_date: date) -> None:
    if not asset.price_cny or asset.price_cny <= 0:
        return
    existing = (
        db.query(PriceHistory)
        .filter(PriceHistory.asset_id == asset.id, PriceHistory.trade_date == trade_date)
        .first()
    )
    if existing:
        existing.close_price = asset.price_cny
        existing.raw_price = asset.current_price
        existing.iopv = asset.iopv
        existing.premium_rate = asset.premium_rate
        existing.change_pct = asset.change_pct
    else:
        db.add(
            PriceHistory(
                asset_id=asset.id,
                trade_date=trade_date,
                close_price=asset.price_cny,
                raw_price=asset.current_price,
                iopv=asset.iopv,
                premium_rate=asset.premium_rate,
                change_pct=asset.change_pct,
            )
        )
    # 同步写入通用历史缓存表
    _upsert_historical_cache_rows(db, asset.code, asset.asset_type, [(trade_date, asset.price_cny)], commit=False)


def _upsert_historical_cache_rows(
    db: Session,
    code: str,
    asset_type: str,
    pts: list[tuple[date, float]],
    commit: bool = True,
) -> int:
    if not pts:
        return 0
    norm_code = code.strip().upper()
    dates = [d for d, _ in pts]
    existing_rows = (
        db.query(HistoricalPriceCache)
        .filter(
            HistoricalPriceCache.code == norm_code,
            HistoricalPriceCache.asset_type == asset_type,
            HistoricalPriceCache.trade_date.in_(dates),
        )
        .all()
    )
    existing_map = {r.trade_date: r for r in existing_rows}
    inserted = 0
    for d, price in pts:
        if price is None or price <= 0:
            continue
        if d in existing_map:
            existing_map[d].close_price = float(price)
        else:
            db.add(
                HistoricalPriceCache(
                    code=norm_code,
                    asset_type=asset_type,
                    trade_date=d,
                    close_price=float(price),
                )
            )
            inserted += 1
    if commit:
        db.commit()
    return inserted


def _latest_expected_trading_date(asset_type: str) -> date:
    """估算当前应有的最新历史收盘日（国内股市/基金周末自动回退至周五，避免周末无效重试）."""
    today = date.today()
    if asset_type == "crypto":
        return today
    # 场外基金晚间才出当日净值，收盘前期望日为上一交易日
    now_hour = datetime.now().hour
    ref = today if now_hour >= 21 else (today - timedelta(days=1))
    if asset_type in ("etf", "stock", "gold") and now_hour >= 15:
        ref = today
    while ref.weekday() >= 5:  # Sat=5, Sun=6
        ref -= timedelta(days=1)
    return ref


def get_cached_historical_series(
    db: Session | None,
    code: str,
    asset_type: str,
    start_date: date,
    end_date: date,
    force_refresh: bool = False,
) -> tuple[list[tuple[date, float]], dict[str, Any]]:
    """
    带本地数据库持久化 + 智能增量同步的历史日线拉取器：
    1. 首次查询自动拉取目标区间并写入 historical_price_cache；
    2. 后续查询直接命中本地 DB（0 外部请求），仅在缺少更早头部或缺少最新尾部日期时发增量请求；
    3. 返回 (points, cache_meta)。
    """
    norm_code = code.strip().upper()
    if db is None:
        pts = fetch_historical_series(norm_code, asset_type, start_date, end_date)
        return pts, {
            "source": "live_direct",
            "cached_total": len(pts),
            "newly_fetched": len(pts),
            "min_date": pts[0][0].isoformat() if pts else None,
            "max_date": pts[-1][0].isoformat() if pts else None,
        }

    stats = (
        db.query(
            func.count(HistoricalPriceCache.id),
            func.min(HistoricalPriceCache.trade_date),
            func.max(HistoricalPriceCache.trade_date),
        )
        .filter(
            HistoricalPriceCache.code == norm_code,
            HistoricalPriceCache.asset_type == asset_type,
        )
        .first()
    )
    cached_count = int(stats[0] or 0) if stats else 0
    min_cached: date | None = stats[1] if stats else None
    max_cached: date | None = stats[2] if stats else None

    source = "local_cache"
    newly_fetched = 0
    expected_latest = min(end_date, _latest_expected_trading_date(asset_type))

    if force_refresh or cached_count < 5 or min_cached is None or max_cached is None:
        # 首次全量下载（默认多往前取至 2015-01-01 或 start_date，避免下次扩大窗口再重复拉）
        fetch_start = min(start_date, date(2015, 1, 1)) if asset_type != "crypto" else min(start_date, date(2018, 1, 1))
        pts_live = fetch_historical_series(norm_code, asset_type, fetch_start, max(end_date, date.today()))
        if pts_live:
            newly_fetched = _upsert_historical_cache_rows(db, norm_code, asset_type, pts_live, commit=True)
            source = "full_fetch"
            if pts_live[0][0] > fetch_start + timedelta(days=15):
                _head_exhausted_cache.add((norm_code, asset_type))
    else:
        # 检查是否需要增量补头部（更早历史）
        if (
            start_date < min_cached - timedelta(days=14)
            and (norm_code, asset_type) not in _head_exhausted_cache
        ):
            head_pts = fetch_historical_series(norm_code, asset_type, start_date, min_cached - timedelta(days=1))
            if head_pts:
                newly_fetched += _upsert_historical_cache_rows(db, norm_code, asset_type, head_pts, commit=True)
                source = "incremental_sync"
            else:
                _head_exhausted_cache.add((norm_code, asset_type))

        # 检查是否需要增量补尾部（最新交易日）
        if max_cached < expected_latest:
            tail_start = max_cached + timedelta(days=1)
            tail_pts = fetch_historical_series(norm_code, asset_type, tail_start, max(end_date, date.today()))
            if tail_pts:
                newly_fetched += _upsert_historical_cache_rows(db, norm_code, asset_type, tail_pts, commit=True)
                source = "incremental_sync"

    # 从本地缓存读取最终请求区间
    rows = (
        db.query(HistoricalPriceCache.trade_date, HistoricalPriceCache.close_price)
        .filter(
            HistoricalPriceCache.code == norm_code,
            HistoricalPriceCache.asset_type == asset_type,
            HistoricalPriceCache.trade_date >= start_date,
            HistoricalPriceCache.trade_date <= end_date,
        )
        .order_by(HistoricalPriceCache.trade_date.asc())
        .all()
    )
    points = [(r[0], float(r[1])) for r in rows]

    # 更新总缓存统计
    final_stats = (
        db.query(
            func.count(HistoricalPriceCache.id),
            func.min(HistoricalPriceCache.trade_date),
            func.max(HistoricalPriceCache.trade_date),
        )
        .filter(
            HistoricalPriceCache.code == norm_code,
            HistoricalPriceCache.asset_type == asset_type,
        )
        .first()
    )
    return points, {
        "source": source,
        "cached_total": int(final_stats[0] or 0) if final_stats else len(points),
        "newly_fetched": newly_fetched,
        "min_date": final_stats[1].isoformat() if (final_stats and final_stats[1]) else None,
        "max_date": final_stats[2].isoformat() if (final_stats and final_stats[2]) else None,
    }


def fetch_intraday_series(
    code: str,
    asset_type: str,
    interval: str = "60m",
    limit: int = 320,
) -> tuple[list[dict[str, Any]], str | None]:
    """
    获取小时/分钟级别历史 K 线（5m / 15m / 30m / 60m）。
    - 场外基金：无官方小时/分钟历史净值，返回提示
    - 加密货币：Binance (主) / OKX (备) 折算 CNY
    - A股 / ETF / 黄金ETF：腾讯财经 mkline (m5/m15/m30/m60)
    - 黄金现货 AU9999：东方财富或以华安黄金 ETF 参考换算
    """
    if asset_type == "otc_fund":
        return [], "场外公募基金每日仅在收盘后公布 1 次正式单位净值，不支持小时/分钟级历史 K 线。"

    valid_map = {"5m": ("5m", "m5", "5m"), "15m": ("15m", "m15", "15m"), "30m": ("30m", "m30", "30m"), "60m": ("1h", "m60", "1H")}
    if interval not in valid_map:
        interval = "60m"
    bn_int, qq_int, okx_int = valid_map[interval]

    if asset_type == "crypto":
        sym = code.upper().replace("-USDT", "").replace("USDT", "").strip()
        fx = get_usd_cny_rate()
        try:
            with httpx.Client(timeout=8.0, headers=HEADERS) as client:
                r = client.get(
                    "https://api.binance.com/api/v3/klines",
                    params={"symbol": f"{sym}USDT", "interval": bn_int, "limit": min(limit, 500)},
                )
                if r.status_code == 200 and isinstance(r.json(), list):
                    pts = []
                    for row in r.json():
                        ts = datetime.fromtimestamp(row[0] / 1000.0).strftime("%Y-%m-%d %H:%M")
                        close_usd = _safe_float(row[4])
                        if close_usd and close_usd > 0:
                            pts.append({"date": ts, "price": round(close_usd * fx, 2)})
                    if pts:
                        return pts, None
        except Exception as exc:
            logger.warning("Binance intraday failed for %s: %s", sym, exc)

        # OKX fallback
        try:
            with httpx.Client(timeout=8.0, headers=HEADERS) as client:
                r = client.get(
                    f"https://www.okx.com/api/v5/market/candles?instId={sym}-USDT&bar={okx_int}&limit={min(limit, 300)}"
                )
                if r.status_code == 200:
                    rows = list(reversed(r.json().get("data") or []))
                    pts = []
                    for row in rows:
                        ts = datetime.fromtimestamp(int(row[0]) / 1000.0).strftime("%Y-%m-%d %H:%M")
                        close_usd = _safe_float(row[4])
                        if close_usd and close_usd > 0:
                            pts.append({"date": ts, "price": round(close_usd * fx, 2)})
                    if pts:
                        return pts, None
        except Exception as exc:
            logger.warning("OKX intraday failed for %s: %s", sym, exc)
        return [], "加密货币分钟/小时线拉取失败，请稍后重试。"

    # A股 / ETF / 黄金ETF / 黄金现货(参考黄金ETF)
    note = None
    scale_mult = 1.0
    if asset_type == "gold" and not code.isdigit():
        pure = "518880"
        scale_mult = 105.0
        note = "黄金现货暂以华安黄金ETF (518880) 分钟/小时 K 线按克价比例参考换算"
    else:
        pure = re.sub(r"^(sh|sz|bj)", "", code.strip(), flags=re.I)

    prefix, _ = _infer_cn_prefix(pure)
    sym = f"{prefix}{pure}"
    url = f"https://ifzq.gtimg.cn/appstock/app/kline/mkline?param={sym},{qq_int},,{min(limit, 320)}"
    try:
        with httpx.Client(timeout=8.0, headers=HEADERS) as client:
            r = client.get(url)
            if r.status_code == 200:
                rows = ((r.json().get("data") or {}).get(sym) or {}).get(qq_int) or []
                pts = []
                for row in rows:
                    if len(row) >= 3:
                        raw_t = str(row[0])
                        if len(raw_t) == 12:
                            ts = f"{raw_t[:4]}-{raw_t[4:6]}-{raw_t[6:8]} {raw_t[8:10]}:{raw_t[10:12]}"
                        else:
                            ts = raw_t
                        close = _safe_float(row[2])
                        if close and close > 0:
                            pts.append({"date": ts, "price": round(close * scale_mult, 4)})
                if pts:
                    return pts, note
    except Exception as exc:
        logger.warning("Tencent mkline failed for %s: %s", sym, exc)

    return [], "当前标的暂无可用的小时/分钟级历史 K 线。"


def warm_up_all_history_cache(db: Session, start_date: date | None = None) -> dict[str, Any]:
    """为库中所有资产批量执行本地历史日线增量缓存同步（内置温和限速，防触发外部源限流）."""
    t0 = time.time()
    assets = db.query(Asset).all()
    start_d = start_date or date(2015, 1, 1)
    end_d = date.today()
    total_new = 0
    synced_assets = 0

    for idx, a in enumerate(assets):
        _, meta = get_cached_historical_series(db, a.code, a.asset_type, start_d, end_d)
        newly = meta.get("newly_fetched", 0)
        total_new += newly
        synced_assets += 1
        # 若发生了实际外部抓取，温和节流 0.25s 保护免费数据源
        if meta.get("source") != "local_cache" and idx < len(assets) - 1:
            time.sleep(0.25)

    duration_ms = int((time.time() - t0) * 1000)
    summary = f"历史日线缓存同步完成：{synced_assets} 个标的，新增落库 {total_new} 条（耗时 {duration_ms}ms）"
    db.add(
        SyncLog(
            sync_type="history_cache_sync",
            status="success",
            updated_count=total_new,
            duration_ms=duration_ms,
            summary=summary,
        )
    )
    db.commit()
    return {
        "synced_assets": synced_assets,
        "newly_fetched": total_new,
        "duration_ms": duration_ms,
        "summary": summary,
    }


def get_history_cache_stats(db: Session) -> dict[str, Any]:
    """统计本地历史缓存表的落库规模与各标的可回溯时间区间."""
    rows = (
        db.query(
            HistoricalPriceCache.code,
            HistoricalPriceCache.asset_type,
            func.count(HistoricalPriceCache.id),
            func.min(HistoricalPriceCache.trade_date),
            func.max(HistoricalPriceCache.trade_date),
        )
        .group_by(HistoricalPriceCache.code, HistoricalPriceCache.asset_type)
        .order_by(func.count(HistoricalPriceCache.id).desc())
        .all()
    )
    asset_name_map = {a.code: a.name for a in db.query(Asset).all()}
    items = []
    total_rows = 0
    for code, atype, cnt, min_d, max_d in rows:
        cnt_i = int(cnt or 0)
        total_rows += cnt_i
        items.append({
            "code": code,
            "name": asset_name_map.get(code, code),
            "asset_type": atype,
            "count": cnt_i,
            "min_date": min_d.isoformat() if min_d else None,
            "max_date": max_d.isoformat() if max_d else None,
        })
    return {"total_rows": total_rows, "symbol_count": len(items), "items": items}
