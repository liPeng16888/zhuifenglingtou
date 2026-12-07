import type { AssetType } from "./types";

export const ASSET_TYPE_META: Record<
  AssetType,
  { label: string; short: string; color: string; bg: string }
> = {
  otc_fund: {
    label: "场外基金",
    short: "场外",
    color: "#4F46E5",
    bg: "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
  },
  etf: {
    label: "场内基金 (ETF)",
    short: "场内ETF",
    color: "#0EA5E9",
    bg: "bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
  },
  gold: {
    label: "黄金资产",
    short: "黄金",
    color: "#D97706",
    bg: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  },
  crypto: {
    label: "加密货币",
    short: "加密",
    color: "#8B5CF6",
    bg: "bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300",
  },
  stock: {
    label: "A股股票",
    short: "A股",
    color: "#10B981",
    bg: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  },
  cash: {
    label: "现金 / 活期宝",
    short: "现金",
    color: "#14B8A6",
    bg: "bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300",
  },
};

export const TX_TYPE_LABELS: Record<string, { label: string; badge: string }> = {
  dca: { label: "定期定投", badge: "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300" },
  buy: { label: "手动买入", badge: "bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300" },
  sell: { label: "手动卖出", badge: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300" },
  rebalance_buy: { label: "调仓买入", badge: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" },
  rebalance_sell: { label: "调仓卖出", badge: "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300" },
  dividend: { label: "现金分红", badge: "bg-purple-50 text-purple-700 dark:bg-purple-500/15 dark:text-purple-300" },
};

export function fmtCNY(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "--";
  return `¥${val.toLocaleString("zh-CN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

export function fmtSignedCNY(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "--";
  const sign = val > 0 ? "+" : val < 0 ? "-" : "";
  return `${sign}¥${Math.abs(val).toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function fmtPct(val: number | null | undefined, signed = true, digits = 2): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "--";
  const sign = signed && val > 0 ? "+" : "";
  return `${sign}${val.toFixed(digits)}%`;
}

/**
 * 智能份额格式化：
 * - 加密货币（如 BTC/ETH）或小于 0.1 的极小份额自动保留最多 8 位有效小数（自动去除末尾多余 0），绝不四舍五入成 0.00
 * - 普通基金 / ETF / A股 保留 2~4 位清晰小数
 */
export function fmtShares(val: number | null | undefined, assetType?: string | null): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "--";
  if (val === 0) return "0";
  const abs = Math.abs(val);
  if (assetType === "crypto" || abs < 0.1) {
    return val.toFixed(8).replace(/\.?0+$/, "");
  }
  if (abs < 10) {
    return val.toFixed(4).replace(/0+$/, "").replace(/\.$/, ".00");
  }
  return val.toFixed(2);
}

export function getShareUnit(assetType?: string | null, code?: string | null): string {
  if (assetType === "cash") return "元";
  if (assetType === "crypto") return (code || "币").toUpperCase();
  if (assetType === "gold" && code && !/^\d+$/.test(code)) return "克";
  if (assetType === "stock") return "股";
  return "份";
}

export function fmtLimitAmount(amount: number | null | undefined, status?: string | null): string {
  if (status === "暂停申购") return "暂停申购";
  if (amount === null || amount === undefined) return "不限购";
  if (amount === 0) return "暂停申购";
  if (amount >= 10000) {
    const w = amount / 10000;
    return `限购 ${Number.isInteger(w) ? w : w.toFixed(1)} 万/日`;
  }
  return `限购 ¥${amount.toLocaleString("zh-CN")}/日`;
}

export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "--";
  try {
    const d = new Date(iso);
    return d.toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function getTrendColorClass(val: number | null | undefined, cnColor = true): string {
  if (val === null || val === undefined || Math.abs(val) < 1e-6) {
    return "text-slate-500 dark:text-slate-400";
  }
  if (cnColor) {
    return val > 0
      ? "text-rose-600 dark:text-rose-400"
      : "text-emerald-600 dark:text-emerald-400";
  }
  return val > 0
    ? "text-emerald-600 dark:text-emerald-400"
    : "text-rose-600 dark:text-rose-400";
}
