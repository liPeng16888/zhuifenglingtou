"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  X,
  RefreshCw,
  PlusCircle,
  AlertTriangle,
  ShieldCheck,
  Percent,
  Building2,
  Save,
  Trash2,
  Download,
  Database,
  BellPlus,
  Lock,
  ClipboardCheck,
  CalendarClock,
  Play,
  Plus,
  Droplets,
} from "lucide-react";
import type { Asset, DcaScheduleItem } from "@/lib/types";
import { api } from "@/lib/api";
import {
  ASSET_TYPE_META,
  fmtCNY,
  fmtDateTime,
  fmtLimitAmount,
  fmtPct,
  fmtShares,
  fmtSignedCNY,
  getShareUnit,
  getTrendColorClass,
} from "@/lib/format";
import { useAppTheme } from "./ThemeProvider";
import { EChartBox } from "./EChartBox";
import { MonitorRuleModal } from "./MonitorRuleModal";
import { InitialHoldingModal } from "./InitialHoldingModal";
import { MobileSection } from "./MobileSection";

interface AssetDetailDrawerProps {
  asset: Asset | null;
  onClose: () => void;
  onUpdated: () => void;
  onAddTx: (assetId: number) => void;
}

export function AssetDetailDrawer({
  asset,
  onClose,
  onUpdated,
  onAddTx,
}: AssetDetailDrawerProps) {
  const { dark, cnColor, toast } = useAppTheme();
  const [detail, setDetail] = useState<Asset | null>(asset);
  const [history, setHistory] = useState<{ date: string; price: number }[]>([]);
  const [histRange, setHistRange] = useState<"180d" | "1y" | "3y" | "5y" | "all">("180d");
  const [histInterval, setHistInterval] = useState<"1d" | "60m" | "15m" | "5m">("1d");
  const [cacheMeta, setCacheMeta] = useState<{ source: string; cached_total: number; newly_fetched: number } | null>(null);
  const [histNote, setHistNote] = useState<string | null>(null);
  const [loadingHist, setLoadingHist] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [runningDca, setRunningDca] = useState(false);
  const [monitorOpen, setMonitorOpen] = useState(false);
  const [initHoldingOpen, setInitHoldingOpen] = useState(false);

  // 可编辑规划、天天基金风格组合定投计划与自定义费率
  const [targetWeight, setTargetWeight] = useState("0");
  const [schedules, setSchedules] = useState<DcaScheduleItem[]>([]);
  const [autoDcaEnabled, setAutoDcaEnabled] = useState(false);
  const [dcaStartDate, setDcaStartDate] = useState("");
  const [dcaInitialPeriods, setDcaInitialPeriods] = useState("0");
  const [dcaInitialInvested, setDcaInitialInvested] = useState("0");
  const [dcaStrategy, setDcaStrategy] = useState<"normal" | "smart_ma" | "target_profit">("normal");
  const [dcaStopMode, setDcaStopMode] = useState<"none" | "amount" | "periods">("none");
  const [dcaStopValue, setDcaStopValue] = useState("");
  const [reservedBudget, setReservedBudget] = useState("0");
  const [fundingAssetId, setFundingAssetId] = useState<string>("");
  const [cashOptions, setCashOptions] = useState<Asset[]>([]);
  const [customFee, setCustomFee] = useState("");
  const [lockPurchaseFee, setLockPurchaseFee] = useState(false);

  useEffect(() => {
    setDetail(asset);
    if (!asset) return;
    setHistRange("180d");
    setHistInterval("1d");
    setTargetWeight(String(asset.target_weight ?? 0));
    setAutoDcaEnabled(Boolean(asset.auto_dca_enabled));
    setDcaStartDate(asset.dca_start_date || "");
    setDcaInitialPeriods(String(asset.dca_initial_periods ?? 0));
    setDcaInitialInvested(String(asset.dca_initial_invested ?? 0));
    setDcaStrategy(asset.dca_strategy || "normal");
    setDcaStopMode(asset.dca_stop_mode || "none");
    setDcaStopValue(asset.dca_stop_value != null ? String(asset.dca_stop_value) : "");
    setReservedBudget(String(asset.reserved_budget ?? 0));
    setFundingAssetId(asset.funding_asset_id ? String(asset.funding_asset_id) : "");
    setLockPurchaseFee(Boolean(asset.lock_purchase_fee));
    if (asset.asset_type !== "cash") {
      api
        .listAssets("all", "cash")
        .then((rows) => setCashOptions(rows))
        .catch(() => setCashOptions([]));
    } else {
      setCashOptions([]);
    }

    if (asset.dca_schedules && asset.dca_schedules.length > 0) {
      setSchedules(asset.dca_schedules);
    } else if (
      asset.dca_amount > 0 &&
      asset.dca_frequency &&
      asset.dca_frequency !== "none" &&
      asset.dca_frequency !== "custom"
    ) {
      const f = asset.dca_frequency as DcaScheduleItem["frequency"];
      setSchedules([
        {
          frequency: f,
          day:
            f === "weekly" || f === "biweekly"
              ? asset.dca_day_of_week ?? 3
              : f === "monthly"
              ? asset.dca_day_of_month ?? 15
              : null,
          amount: asset.dca_amount,
        },
      ]);
    } else {
      setSchedules([]);
    }

    if (asset.asset_type === "otc_fund") {
      setCustomFee(asset.purchase_fee_discount != null ? String(asset.purchase_fee_discount) : "0.15");
    } else if (asset.asset_type === "etf" || asset.asset_type === "stock") {
      setCustomFee(asset.trade_commission_rate != null ? String(asset.trade_commission_rate) : "0.01");
    } else {
      setCustomFee(asset.spread_rate != null ? String(asset.spread_rate) : "0.10");
    }
  }, [asset]);

  useEffect(() => {
    if (!detail) return;
    let active = true;
    setLoadingHist(true);
    setHistNote(null);
    api
      .getAssetHistory(detail.id, histRange, histInterval)
      .then((res) => {
        if (!active) return;
        setHistory(res.points || []);
        setCacheMeta(res.cache_meta || null);
        setHistNote(res.note || null);
      })
      .catch(() => {
        if (active) setHistory([]);
      })
      .finally(() => {
        if (active) setLoadingHist(false);
      });
    return () => {
      active = false;
    };
  }, [detail?.id, histRange, histInterval]);

  const handleSync = async () => {
    if (!detail) return;
    setSyncing(true);
    try {
      const updated = await api.syncAsset(detail.id);
      setDetail(updated);
      toast(`已刷新 ${updated.name} 最新行情、费率与限购信息`, "success");
      onUpdated();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "刷新失败", "error");
    } finally {
      setSyncing(false);
    }
  };

  const addScheduleRow = () => {
    setSchedules((prev) => [
      ...prev,
      {
        frequency: prev.length === 0 ? "daily" : "monthly",
        day: prev.length === 0 ? null : 15,
        amount: 100,
      },
    ]);
  };

  const updateScheduleRow = (idx: number, patch: Partial<DcaScheduleItem>) => {
    setSchedules((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const next = { ...row, ...patch };
        if (patch.frequency) {
          if (patch.frequency === "daily") next.day = null;
          else if (patch.frequency === "weekly" || patch.frequency === "biweekly") {
            if (next.day == null || next.day > 6) next.day = 3;
          } else if (patch.frequency === "monthly") {
            if (next.day == null || next.day < 1 || next.day > 28) next.day = 15;
          }
        }
        return next;
      })
    );
  };

  const removeScheduleRow = (idx: number) => {
    setSchedules((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSaveConfig = async () => {
    if (!detail) return;
    setSaving(true);
    try {
      const cleanedSchedules = schedules
        .filter((s) => Number(s.amount) > 0)
        .map((s) => ({
          frequency: s.frequency,
          day: s.frequency === "daily" ? null : s.day ?? (s.frequency === "monthly" ? 15 : 3),
          amount: Number(s.amount),
        }));

      const payload: Record<string, unknown> = {
        target_weight: parseFloat(targetWeight) || 0,
        dca_schedules: cleanedSchedules,
        auto_dca_enabled: cleanedSchedules.length > 0 ? autoDcaEnabled : false,
        dca_start_date: dcaStartDate || null,
        dca_initial_periods: Math.max(0, parseInt(dcaInitialPeriods, 10) || 0),
        dca_initial_invested: Math.max(0, parseFloat(dcaInitialInvested) || 0),
        dca_strategy: dcaStrategy,
        dca_stop_mode: dcaStopMode,
        dca_stop_value:
          dcaStopMode !== "none" && dcaStopValue !== "" ? Math.max(0, parseFloat(dcaStopValue) || 0) : null,
        reserved_budget: Math.max(0, parseFloat(reservedBudget) || 0),
        funding_asset_id:
          detail.asset_type === "cash" ? null : fundingAssetId ? parseInt(fundingAssetId, 10) : null,
      };
      const feeVal = parseFloat(customFee);
      if (!Number.isNaN(feeVal)) {
        if (detail.asset_type === "otc_fund") {
          payload.purchase_fee_discount = feeVal;
          payload.lock_purchase_fee = lockPurchaseFee;
        } else if (detail.asset_type === "etf" || detail.asset_type === "stock") {
          payload.trade_commission_rate = feeVal;
        } else {
          payload.spread_rate = feeVal;
        }
      }
      const updated = await api.updateAsset(detail.id, payload);
      setDetail(updated);
      toast("定投计划与费率配置已保存", "success");
      onUpdated();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "保存失败", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleRunSingleDca = async () => {
    if (!detail) return;
    setRunningDca(true);
    try {
      const res = await api.runAutoDcaNow(detail.id, true);
      if (res.recorded_count > 0) {
        toast(`已按最新价为 ${detail.name} 自动记入 1 笔定投流水`, "success");
        const refreshed = await api.getAsset(detail.id);
        setDetail(refreshed);
        onUpdated();
      } else {
        const reason = res.skipped[0]?.reason || "未满足定投条件";
        toast(`已跳过：${reason}`, "info");
      }
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "执行定投失败", "error");
    } finally {
      setRunningDca(false);
    }
  };

  const handleDelete = async () => {
    if (!detail) return;
    if (!window.confirm(`确定删除「${detail.name}」及其关联记录吗？`)) return;
    try {
      await api.deleteAsset(detail.id);
      toast("已移除产品", "info");
      onUpdated();
      onClose();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "删除失败", "error");
    }
  };

  const chartOption = useMemo(() => {
    const dates = history.map((p) => p.date);
    const prices = history.map((p) => p.price);
    const isUp = prices.length >= 2 ? prices[prices.length - 1] >= prices[0] : true;
    const stroke = isUp ? (cnColor ? "#E11D48" : "#10B981") : (cnColor ? "#10B981" : "#E11D48");
    return {
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: dark ? "#0f172a" : "#ffffff",
        borderColor: dark ? "#334155" : "#e2e8f0",
        textStyle: { color: dark ? "#f8fafc" : "#0f172a", fontSize: 12 },
      },
      grid: { top: 14, right: 24, bottom: 24, left: 48, containLabel: true },
      xAxis: {
        type: "category",
        data: dates,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: dark ? "#94a3b8" : "#64748b", fontSize: 10 },
      },
      yAxis: {
        type: "value",
        scale: true,
        splitLine: { lineStyle: { color: dark ? "rgba(148,163,184,0.1)" : "rgba(15,23,42,0.06)" } },
        axisLabel: { color: dark ? "#94a3b8" : "#64748b", fontSize: 10 },
      },
      series: [
        {
          type: "line",
          data: prices,
          smooth: 0.25,
          showSymbol: false,
          lineStyle: { width: 2, color: stroke },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: `${stroke}33` },
                { offset: 1, color: `${stroke}00` },
              ],
            },
          },
        },
      ],
    };
  }, [history, dark, cnColor]);

  const meta = detail ? ASSET_TYPE_META[detail.asset_type] : ASSET_TYPE_META.otc_fund;
  const highPremium = detail?.premium_rate != null && detail.premium_rate >= 2.0;

  return (
    <AnimatePresence>
      {detail && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/35 backdrop-blur-xs"
          />
          <motion.aside
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 360, damping: 34 }}
            className="relative w-full max-w-2xl h-full overflow-y-auto overflow-x-hidden bg-white dark:bg-slate-950 border-l border-slate-200/80 dark:border-slate-800 shadow-2xl p-4 sm:p-6 pb-[calc(1.75rem+env(safe-area-inset-bottom,0px))] sm:pb-6 flex flex-col gap-4 sm:gap-5"
          >
            {/* 头部概览 */}
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={`px-2.5 py-0.5 rounded-lg text-xs font-semibold ${meta.bg}`}>
                      {meta.label}
                    </span>
                    <span className="text-xs font-mono text-slate-400">{detail.code}</span>
                    {detail.risk_level && (
                      <span className="px-2 py-0.5 rounded-md text-[11px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {detail.risk_level}
                      </span>
                    )}
                  </div>
                  <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white mt-2 leading-snug">
                    {detail.name}
                  </h2>
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mt-1.5">
                    <span className="text-2xl sm:text-3xl font-bold tabular-nums tracking-tight">
                      {detail.asset_type === "crypto"
                        ? `$${detail.current_price.toLocaleString("en-US", { maximumFractionDigits: 2 })}`
                        : `¥${detail.price_cny.toFixed(detail.price_cny < 20 ? 4 : 2)}`}
                    </span>
                    <span className={`text-sm font-semibold tabular-nums ${getTrendColorClass(detail.change_pct, cnColor)}`}>
                      {fmtPct(detail.change_pct)}
                    </span>
                    {detail.asset_type === "crypto" && (
                      <span className="text-xs text-slate-400 tabular-nums">
                        ≈ {fmtCNY(detail.price_cny)} (汇率 {detail.fx_rate_cny})
                      </span>
                    )}
                    {detail.asset_type === "otc_fund" && detail.estimated_nav && (
                      <span className="text-xs px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 tabular-nums">
                        盘中估值 {detail.estimated_nav.toFixed(4)} ({fmtPct(detail.estimated_change_pct)})
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mt-1.5 tabular-nums">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-medium">
                      <CalendarClock className="w-3 h-3 text-indigo-500" />
                      价格更新于：{fmtDateTime(detail.last_synced_at)}
                    </span>
                    {detail.nav_date && (
                      <span>行情/净值日：{detail.nav_date}</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={handleSync}
                    disabled={syncing}
                    className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    title="立即刷新该产品行情与费率/限购"
                  >
                    <RefreshCw className={`w-4 h-4 ${syncing ? "animate-spin text-indigo-500" : ""}`} />
                  </button>
                  <button
                    onClick={() => setMonitorOpen(true)}
                    className="hidden sm:inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/70 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 text-xs font-semibold cursor-pointer whitespace-nowrap"
                    title="为此产品设置目标价格/溢价/涨跌 Webhook 监控"
                  >
                    <BellPlus className="w-3.5 h-3.5" />
                    设监控
                  </button>
                  <button
                    onClick={() => onAddTx(detail.id)}
                    className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    记一笔
                  </button>
                  <button
                    onClick={onClose}
                    className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* 手机端专属快捷双主按钮条 */}
              <div className="grid grid-cols-2 gap-2 sm:hidden">
                <button
                  onClick={() => setMonitorOpen(true)}
                  className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/70 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-xs font-semibold cursor-pointer active:scale-[0.98]"
                >
                  <BellPlus className="w-3.5 h-3.5" />
                  设置监控规则
                </button>
                <button
                  onClick={() => onAddTx(detail.id)}
                  className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer active:scale-[0.98]"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  记一笔交易
                </button>
              </div>
            </div>

            {/* 持仓 KPI 小卡 + 期初校准快捷入口 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-400">当前持仓概览</span>
                <button
                  onClick={() => setInitHoldingOpen(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  期初持仓录入 / 校准
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-900 p-3 border border-slate-100 dark:border-slate-800">
                <div className="text-[11px] text-slate-400">当前总资产</div>
                <div className="text-sm font-bold tabular-nums mt-1">{fmtCNY(detail.market_value)}</div>
                {(detail.pending_amount ?? 0) > 0 && (
                  <div className="text-[10px] text-amber-600 dark:text-amber-400 tabular-nums mt-0.5">
                    含在途 {fmtCNY(detail.pending_amount)} ({detail.pending_count ?? 1}笔待确认)
                  </div>
                )}
              </div>
              <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-900 p-3 border border-slate-100 dark:border-slate-800">
                <div className="text-[11px] text-slate-400">持仓收益</div>
                <div className={`text-sm font-bold tabular-nums mt-1 ${getTrendColorClass(detail.unrealized_pnl, cnColor)}`}>
                  {fmtSignedCNY(detail.unrealized_pnl)}
                </div>
              </div>
              <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-900 p-3 border border-slate-100 dark:border-slate-800">
                <div className="text-[11px] text-slate-400">持仓成本价 / 份额</div>
                <div className="text-sm font-bold tabular-nums mt-1">
                  {detail.avg_cost > 0 ? `¥${detail.avg_cost.toFixed(detail.avg_cost < 20 ? 4 : 2)}` : "--"}
                </div>
                {detail.holding_shares > 0 && (
                  <div className="text-[10px] text-slate-400 tabular-nums mt-0.5">
                    持有 {fmtShares(detail.holding_shares, detail.asset_type)} {getShareUnit(detail.asset_type, detail.code)}
                  </div>
                )}
              </div>
              <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-900 p-3 border border-slate-100 dark:border-slate-800">
                <div className="text-[11px] text-slate-400">实际 / 目标占比</div>
                <div className="text-sm font-bold tabular-nums mt-1">
                  {detail.actual_weight.toFixed(1)}% <span className="text-slate-400 font-normal">/ {detail.target_weight.toFixed(1)}%</span>
                </div>
                {(detail.pending_drip_total ?? 0) > 0 && (
                  <div className="text-[10px] text-sky-600 dark:text-sky-400 tabular-nums mt-0.5">
                    有效 {(detail.effective_weight ?? detail.actual_weight).toFixed(1)}% (含滴灌 {fmtCNY(detail.pending_drip_total, 0)})
                  </div>
                )}
              </div>
              </div>
            </div>

            {/* 多周期历史走势图 + 本地缓存状态 + 一键 CSV 导出（手机端可折叠，默认展开） */}
            <MobileSection
              title="历史走势图与数据导出"
              summary={
                loadingHist
                  ? "正在加载历史序列..."
                  : `已加载 ${history.length} 条记录 · 支持多周期与 CSV 导出`
              }
              icon={<Database className="w-3.5 h-3.5 text-indigo-500" />}
              defaultOpen={true}
              breakpoint="md"
              className="rounded-2xl border border-slate-200/70 dark:border-slate-800"
              bodyClassName="p-3.5 sm:p-4 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 flex-wrap">
                  {detail.asset_type !== "otc_fund" &&
                    (["15m", "60m"] as const).map((iv) => (
                      <button
                        key={iv}
                        onClick={() => setHistInterval(iv)}
                        className={`px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                          histInterval === iv
                            ? "bg-amber-500 text-white"
                            : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                        }`}
                      >
                        {iv === "60m" ? "60分" : "15分"}
                      </button>
                    ))}
                  {(
                    [
                      ["180d", "近半年"],
                      ["1y", "1年"],
                      ["3y", "3年"],
                      ["5y", "5年"],
                      ["all", "全部"],
                    ] as const
                  ).map(([rk, label]) => (
                    <button
                      key={rk}
                      onClick={() => {
                        setHistInterval("1d");
                        setHistRange(rk);
                      }}
                      className={`px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                        histInterval === "1d" && histRange === rk
                          ? "bg-indigo-600 text-white"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <a
                  href={api.getAssetHistoryExportUrl(detail.id, histRange, histInterval)}
                  download
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 transition-colors"
                >
                  <Download className="w-3 h-3" />
                  导出 CSV
                </a>
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="flex items-center gap-1.5">
                  <Database className="w-3 h-3 text-indigo-400" />
                  {loadingHist
                    ? "正在加载历史序列..."
                    : cacheMeta?.source === "local_cache"
                    ? `本地缓存直读 (${history.length} 条 · 0 次外部请求)`
                    : cacheMeta?.source === "incremental_sync"
                    ? `本地增量同步 (+${cacheMeta.newly_fetched} 条 · 库共 ${cacheMeta.cached_total} 条)`
                    : cacheMeta?.source === "full_fetch"
                    ? `首次全量入库 (${cacheMeta.cached_total} 条日线已落库)`
                    : `实时小时/分钟 K 线 (${history.length} 根)`}
                </span>
                {detail.asset_type === "otc_fund" && (
                  <span className="text-[10px] text-slate-400">场外基金仅支持日频官方净值</span>
                )}
              </div>

              {histNote && (
                <div className="text-[11px] px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 text-slate-500">
                  {histNote}
                </div>
              )}

              {history.length > 1 ? (
                <EChartBox option={chartOption} height={195} />
              ) : (
                <div className="h-[140px] flex items-center justify-center text-xs text-slate-400">
                  {loadingHist ? "正在拉取并缓存历史数据..." : "暂无足够历史数据"}
                </div>
              )}
            </MobileSection>

            {/* 场外基金专属深度档案：限购额度、交易费率、管理费、赎回阶梯（手机端默认折叠） */}
            {detail.asset_type === "otc_fund" && (
              <MobileSection
                title="场外基金档案 · 限购与费率"
                summary={`${fmtLimitAmount(detail.daily_limit_amount, detail.purchase_status)} · 申购 ${
                  detail.purchase_fee_discount ?? "--"
                }% · 持仓 ${detail.holding_fee_total?.toFixed(2) ?? "--"}%/年`}
                icon={<ShieldCheck className="w-3.5 h-3.5 text-indigo-500" />}
                defaultOpen={false}
                breakpoint="md"
                className="rounded-2xl border border-indigo-200/60 dark:border-indigo-500/20 bg-indigo-50/30 dark:bg-indigo-500/5"
                bodyClassName="p-3.5 sm:p-4 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-indigo-500 shrink-0" />
                    场外基金核心档案 · 限购与全费率明细
                  </h3>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      detail.purchase_status === "暂停申购"
                        ? "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                        : detail.daily_limit_amount
                        ? "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                        : "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                    }`}
                  >
                    {detail.purchase_status || "开放申购"} · {fmtLimitAmount(detail.daily_limit_amount, detail.purchase_status)}
                  </span>
                </div>

                {detail.daily_limit_note && (
                  <div className="text-xs px-3 py-2 rounded-xl bg-amber-50/80 dark:bg-amber-500/10 text-amber-800 dark:text-amber-200 border border-amber-200/60 dark:border-amber-500/20">
                    限购公告：{detail.daily_limit_note}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900/80 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-400 flex items-center justify-between gap-1">
                      <span>天天基金优惠申购费</span>
                      {detail.lock_purchase_fee && (
                        <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300 font-semibold">
                          <Lock className="w-2.5 h-2.5" /> 已锁定
                        </span>
                      )}
                    </div>
                    <div className="font-bold text-sm tabular-nums mt-1 text-indigo-600 dark:text-indigo-400">
                      {detail.purchase_fee_discount != null ? `${detail.purchase_fee_discount}%` : "--"}
                      <span className="text-xs font-normal text-slate-400 line-through ml-1.5">
                        {detail.purchase_fee_origin != null ? `${detail.purchase_fee_origin}%` : ""}
                      </span>
                    </div>
                    {detail.lock_purchase_fee && detail.extra_meta?.platform_purchase_fee != null && (
                      <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                        平台公开折后：{String(detail.extra_meta.platform_purchase_fee)}%
                      </div>
                    )}
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900/80 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-400">年化管理费率</div>
                    <div className="font-bold text-sm tabular-nums mt-1">
                      {detail.management_fee != null ? `${detail.management_fee}% / 年` : "--"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900/80 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-400">托管费 + 销售服务费</div>
                    <div className="font-bold text-sm tabular-nums mt-1">
                      {detail.custodian_fee != null ? `${detail.custodian_fee}%` : "--"} + {detail.service_fee != null ? `${detail.service_fee}%` : "0%"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900/80 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-400">综合年化持仓费率</div>
                    <div className="font-bold text-sm tabular-nums mt-1 text-slate-900 dark:text-white">
                      {detail.holding_fee_total != null ? `${detail.holding_fee_total.toFixed(2)}% / 年` : "--"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900/80 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-400">起购 / 最低定投</div>
                    <div className="font-bold text-sm tabular-nums mt-1">
                      ¥{detail.min_purchase_amount ?? 10} / ¥{detail.min_dca_amount ?? 10}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900/80 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-400">基金规模 / 赎回状态</div>
                    <div className="font-bold text-sm tabular-nums mt-1">
                      {detail.fund_scale_yi ? `${detail.fund_scale_yi} 亿` : "--"} · {detail.redeem_status || "开放"}
                    </div>
                  </div>
                </div>

                {detail.redeem_fee_schedule && detail.redeem_fee_schedule.length > 0 && (
                  <div>
                    <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">赎回费率阶梯</div>
                    <div className="rounded-xl overflow-hidden border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900/80 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {detail.redeem_fee_schedule.slice(0, 6).map((tier, idx) => (
                        <div key={idx} className="flex items-center justify-between px-3 py-2">
                          <span className="text-slate-600 dark:text-slate-300">{tier.period}</span>
                          <span className="font-semibold tabular-nums text-slate-900 dark:text-white">{tier.rate}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {(detail.fund_company || detail.fund_manager) && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 pt-1">
                    <span className="flex items-center gap-1"><Building2 className="w-3.5 h-3.5" /> {detail.fund_company || "--"}</span>
                    <span>基金经理：{detail.fund_manager || "--"}</span>
                    <span>类型：{detail.fund_type || "--"}</span>
                  </div>
                )}
              </MobileSection>
            )}

            {/* 场内基金（ETF / LOF / 黄金ETF）专属深度档案：溢价率、IOPV、交易费率、持仓费率（手机端默认折叠） */}
            {(detail.asset_type === "etf" || (detail.asset_type === "gold" && /^\d+$/.test(detail.code))) && (
              <MobileSection
                title="场内核心指标 · 溢价率与费率"
                summary={`溢价 ${fmtPct(detail.premium_rate)} · IOPV ${
                  detail.iopv ? `¥${detail.iopv.toFixed(4)}` : "--"
                } · 持仓费 ${detail.holding_fee_total?.toFixed(2) ?? "--"}%`}
                icon={<Percent className="w-3.5 h-3.5 text-sky-500" />}
                defaultOpen={false}
                breakpoint="md"
                className={`rounded-2xl border ${
                  highPremium
                    ? "border-rose-300/70 dark:border-rose-500/30 bg-rose-50/40 dark:bg-rose-500/5"
                    : "border-sky-200/60 dark:border-sky-500/20 bg-sky-50/30 dark:bg-sky-500/5"
                }`}
                bodyClassName="p-3.5 sm:p-4 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Percent className="w-4 h-4 text-sky-500 shrink-0" />
                    场内基金核心指标 · 溢价率与持仓费率
                  </h3>
                  {detail.premium_rate != null && (
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold tabular-nums ${
                        highPremium
                          ? "bg-rose-500 text-white"
                          : detail.premium_rate < -0.3
                          ? "bg-emerald-500 text-white"
                          : "bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-200"
                      }`}
                    >
                      {highPremium && <AlertTriangle className="w-3.5 h-3.5" />}
                      实时溢价率 {fmtPct(detail.premium_rate)}
                    </span>
                  )}
                </div>

                {highPremium && (
                  <div className="text-xs px-3 py-2 rounded-xl bg-rose-100/80 dark:bg-rose-500/15 text-rose-700 dark:text-rose-200">
                    高溢价预警：当前二级市场成交价显著高于 IOPV 参考净值，盲目追高可能承受溢价收敛亏损。
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900/80 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-400">IOPV 参考净值</div>
                    <div className="font-bold text-sm tabular-nums mt-1">
                      {detail.iopv ? `¥${detail.iopv.toFixed(4)}` : "--"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900/80 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-400">交易佣金费率</div>
                    <div className="font-bold text-sm tabular-nums mt-1 text-indigo-600 dark:text-indigo-400">
                      {detail.trade_commission_rate != null ? `${detail.trade_commission_rate}% (免印花税)` : "0.01%"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900/80 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-400">年化综合持仓费率</div>
                    <div className="font-bold text-sm tabular-nums mt-1">
                      {detail.holding_fee_total != null ? `${detail.holding_fee_total.toFixed(2)}% / 年` : "--"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900/80 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-400">管理费 / 托管费</div>
                    <div className="font-bold text-sm tabular-nums mt-1">
                      {detail.management_fee != null ? `${detail.management_fee}%` : "--"} / {detail.custodian_fee != null ? `${detail.custodian_fee}%` : "--"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900/80 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-400">场内基金规模</div>
                    <div className="font-bold text-sm tabular-nums mt-1">
                      {detail.fund_scale_yi ? `${detail.fund_scale_yi.toFixed(2)} 亿元` : "--"}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900/80 border border-slate-100 dark:border-slate-800">
                    <div className="text-slate-400">成交额 / 换手率</div>
                    <div className="font-bold text-sm tabular-nums mt-1">
                      {detail.amount ? `${(detail.amount / 10000).toFixed(2)} 亿` : "--"} · {detail.turnover_rate != null ? `${detail.turnover_rate}%` : "--"}
                    </div>
                  </div>
                </div>
              </MobileSection>
            )}

            {/* A股 / 黄金现货 / 加密货币详情（手机端默认折叠） */}
            {(detail.asset_type === "stock" || detail.asset_type === "crypto" || (detail.asset_type === "gold" && !/^\d+$/.test(detail.code))) && (
              <MobileSection
                title="估值与交易成本参数"
                summary={
                  detail.asset_type === "stock"
                    ? `PE ${detail.pe_ttm ?? "--"} · PB ${detail.pb ?? "--"} · 佣金 ${detail.trade_commission_rate ?? 0.015}%`
                    : detail.asset_type === "crypto"
                    ? `汇率 ${detail.fx_rate_cny} · 费率 ${detail.spread_rate ?? 0.1}%`
                    : `克价 ${fmtCNY(detail.price_cny)} · 点差 ${detail.spread_rate ?? 0.15}%`
                }
                icon={<Percent className="w-3.5 h-3.5 text-emerald-500" />}
                defaultOpen={false}
                breakpoint="md"
                className="rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40"
                bodyClassName="p-3.5 sm:p-4"
              >
                <h3 className="hidden md:block text-sm font-bold text-slate-900 dark:text-white mb-3">估值与交易成本参数</h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  {detail.asset_type === "stock" && (
                    <>
                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                        <div className="text-slate-400">市盈率 PE (TTM)</div>
                        <div className="font-bold text-sm tabular-nums mt-1">{detail.pe_ttm ?? "--"}</div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                        <div className="text-slate-400">市净率 PB</div>
                        <div className="font-bold text-sm tabular-nums mt-1">{detail.pb ?? "--"}</div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                        <div className="text-slate-400">佣金 / 卖出印花税</div>
                        <div className="font-bold text-sm tabular-nums mt-1">
                          {detail.trade_commission_rate ?? 0.015}% / {detail.stamp_duty_rate ?? 0.05}%
                        </div>
                      </div>
                    </>
                  )}
                  {detail.asset_type === "crypto" && (
                    <>
                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                        <div className="text-slate-400">实时汇率 (USD/CNY)</div>
                        <div className="font-bold text-sm tabular-nums mt-1">{detail.fx_rate_cny}</div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                        <div className="text-slate-400">交易所现货费率</div>
                        <div className="font-bold text-sm tabular-nums mt-1">{detail.spread_rate ?? 0.1}%</div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                        <div className="text-slate-400">24h 成交额</div>
                        <div className="font-bold text-sm tabular-nums mt-1">
                          {detail.amount ? `$${(detail.amount / 10000).toFixed(2)}B` : "--"}
                        </div>
                      </div>
                    </>
                  )}
                  {detail.asset_type === "gold" && (
                    <>
                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                        <div className="text-slate-400">实时克价</div>
                        <div className="font-bold text-sm tabular-nums mt-1">{fmtCNY(detail.price_cny)} / 克</div>
                      </div>
                      <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                        <div className="text-slate-400">买卖点差 / 手续费</div>
                        <div className="font-bold text-sm tabular-nums mt-1">{detail.spread_rate ?? 0.15}%</div>
                      </div>
                    </>
                  )}
                </div>
              </MobileSection>
            )}

            {/* 天天基金同款：组合定投计划与费率配置（手机端默认折叠） */}
            <MobileSection
              title="定投计划、待滴灌与费率配置"
              summary={`${
                detail.dca_is_completed
                  ? "已达目标暂停"
                  : detail.auto_dca_enabled && schedules.length > 0
                  ? `自动定投中 (${schedules.length}组)`
                  : "未开启自动定投"
              } · 目标仓位 ${detail.target_weight.toFixed(1)}%${
                (detail.pending_drip_total ?? 0) > 0
                  ? ` · 待滴灌 ${fmtCNY(detail.pending_drip_total, 0)}`
                  : ""
              }`}
              icon={<CalendarClock className="w-3.5 h-3.5 text-indigo-500" />}
              defaultOpen={false}
              breakpoint="md"
              className="rounded-2xl border border-slate-200/70 dark:border-slate-800"
              bodyClassName="p-3.5 sm:p-4 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">定投计划与费率配置</h3>
                  {detail.dca_start_date && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                      创建于 {detail.dca_start_date}
                    </span>
                  )}
                </div>
                {detail.dca_is_completed ? (
                  <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/30">
                    已达目标自动暂停
                  </span>
                ) : detail.auto_dca_enabled && schedules.length > 0 ? (
                  <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-500/30">
                    自动定投运行中
                  </span>
                ) : null}
              </div>

              {/* 定投进度总览卡片（对标天天基金定投计划详情） */}
              {(schedules.length > 0 || (detail.dca_total_periods ?? 0) > 0 || (detail.dca_total_invested ?? 0) > 0) && (
                <div className="rounded-xl bg-gradient-to-br from-indigo-50/90 via-sky-50/60 to-white dark:from-indigo-500/15 dark:via-slate-900 dark:to-slate-900 border border-indigo-100 dark:border-indigo-500/20 p-3.5 space-y-3">
                  <div className="grid grid-cols-3 gap-2.5 text-xs">
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">定投累计投入</div>
                      <div className="text-base font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                        {fmtCNY(detail.dca_total_invested ?? 0)}
                      </div>
                      {(detail.dca_initial_invested ?? 0) > 0 && (
                        <div className="text-[10px] text-slate-400 tabular-nums">
                          含外部已投 {fmtCNY(detail.dca_initial_invested ?? 0)}
                        </div>
                      )}
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">已定投 (期)</div>
                      <div className="text-base font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                        {detail.dca_total_periods ?? 0} <span className="text-xs font-normal text-slate-500">期</span>
                      </div>
                      {(detail.dca_initial_periods ?? 0) > 0 && (
                        <div className="text-[10px] text-slate-400 tabular-nums">
                          外部 {detail.dca_initial_periods ?? 0} 期 + 本站 {Math.max(0, (detail.dca_total_periods ?? 0) - (detail.dca_initial_periods ?? 0))} 期
                        </div>
                      )}
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">下次扣款计划</div>
                      {detail.dca_is_completed ? (
                        <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400 mt-1">已达目标暂停</div>
                      ) : detail.dca_next_run ? (
                        <>
                          <div className="text-xs font-bold text-indigo-700 dark:text-indigo-300 tabular-nums mt-1">
                            {detail.dca_next_run.short_date}({detail.dca_next_run.weekday})
                          </div>
                          <div className="text-[11px] font-semibold text-rose-500 dark:text-rose-400 tabular-nums">
                            定投 {fmtCNY(detail.dca_next_run.amount)}
                          </div>
                        </>
                      ) : (
                        <div className="text-xs text-slate-400 mt-1">保存组合后自动推算</div>
                      )}
                    </div>
                  </div>

                  {/* 满额/满期暂停进度条 */}
                  {detail.dca_stop_mode && detail.dca_stop_mode !== "none" && detail.dca_stop_value && detail.dca_stop_value > 0 && (
                    <div className="pt-2 border-t border-indigo-100/80 dark:border-indigo-500/20 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-600 dark:text-slate-300 font-medium">
                          {detail.dca_stop_mode === "amount"
                            ? `定投满 ${fmtCNY(detail.dca_stop_value)} 即暂停`
                            : `定投满 ${Math.round(detail.dca_stop_value)} 期即暂停`}
                        </span>
                        <span className="font-semibold text-indigo-600 dark:text-indigo-300 tabular-nums">
                          {detail.dca_is_completed
                            ? "已达成目标 ✓"
                            : detail.dca_stop_mode === "amount"
                            ? `剩余 ${fmtCNY(detail.dca_remaining_amount ?? 0)}`
                            : `剩余 ${detail.dca_remaining_periods ?? 0} 期`}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-indigo-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            detail.dca_is_completed ? "bg-emerald-500" : "bg-indigo-500"
                          }`}
                          style={{
                            width: `${Math.min(
                              100,
                              Math.max(
                                2,
                                detail.dca_stop_mode === "amount"
                                  ? ((detail.dca_total_invested ?? 0) / detail.dca_stop_value) * 100
                                  : ((detail.dca_total_periods ?? 0) / detail.dca_stop_value) * 100
                              )
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 多组「日期 + 金额」组合定投编辑器 */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    定投方式（金额 + 日期组合）
                  </span>
                  <button
                    type="button"
                    onClick={addScheduleRow}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    添加日期+金额
                  </button>
                </div>

                {schedules.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/40 px-3 py-3 text-xs text-slate-400 text-center">
                    当前为不定投状态。点击「+ 添加日期+金额」可添加单条或多条组合（如：每日交易日 ¥10 + 每月15日 ¥500）。
                  </div>
                ) : (
                  <div className="space-y-2">
                    {schedules.map((row, idx) => (
                      <div
                        key={idx}
                        className="flex flex-wrap sm:flex-nowrap items-center gap-2 rounded-xl border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/60 p-2"
                      >
                        <select
                          aria-label={`定投周期-${idx + 1}`}
                          value={row.frequency}
                          onChange={(e) =>
                            updateScheduleRow(idx, {
                              frequency: e.target.value as DcaScheduleItem["frequency"],
                            })
                          }
                          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                        >
                          <option value="daily">
                            每日({detail.asset_type === "crypto" ? "7×24" : "交易日"})
                          </option>
                          <option value="weekly">每周</option>
                          <option value="biweekly">每两周</option>
                          <option value="monthly">每月</option>
                        </select>

                        {(row.frequency === "weekly" || row.frequency === "biweekly") && (
                          <select
                            aria-label={`扣款星期-${idx + 1}`}
                            value={String(row.day ?? 3)}
                            onChange={(e) => updateScheduleRow(idx, { day: Number(e.target.value) })}
                            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                          >
                            <option value="0">周一</option>
                            <option value="1">周二</option>
                            <option value="2">周三</option>
                            <option value="3">周四</option>
                            <option value="4">周五</option>
                            {detail.asset_type === "crypto" && <option value="5">周六</option>}
                            {detail.asset_type === "crypto" && <option value="6">周日</option>}
                          </select>
                        )}

                        {row.frequency === "monthly" && (
                          <select
                            aria-label={`扣款日-${idx + 1}`}
                            value={String(row.day ?? 15)}
                            onChange={(e) => updateScheduleRow(idx, { day: Number(e.target.value) })}
                            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                          >
                            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                              <option key={d} value={String(d)}>
                                {d} 日 (遇周末顺延)
                              </option>
                            ))}
                          </select>
                        )}

                        <div className="relative flex-1 min-w-[100px]">
                          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400">¥</span>
                          <input
                            type="number"
                            aria-label={`定投金额-${idx + 1}`}
                            step="10"
                            min="0"
                            value={row.amount}
                            onChange={(e) =>
                              updateScheduleRow(idx, { amount: parseFloat(e.target.value) || 0 })
                            }
                            placeholder="金额"
                            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-6 pr-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-indigo-500"
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => removeScheduleRow(idx)}
                          title="删除此条组合"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 外部平台（天天基金）已有定投期数与计划元数据同步 */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">外部已定投 (期)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={dcaInitialPeriods}
                    onChange={(e) => setDcaInitialPeriods(e.target.value)}
                    placeholder="如 22"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm tabular-nums outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">外部累计投入 (¥)</label>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={dcaInitialInvested}
                    onChange={(e) => setDcaInitialInvested(e.target.value)}
                    placeholder="如 220"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm tabular-nums outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">定投创建日期</label>
                  <input
                    type="date"
                    value={dcaStartDate}
                    onChange={(e) => setDcaStartDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-2 text-xs tabular-nums outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">定投策略</label>
                  <select
                    value={dcaStrategy}
                    onChange={(e) =>
                      setDcaStrategy(e.target.value as "normal" | "smart_ma" | "target_profit")
                    }
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-2 text-sm outline-none focus:border-indigo-500"
                  >
                    <option value="normal">普通定投</option>
                    <option value="smart_ma">均线智能定投</option>
                    <option value="target_profit">目标止盈定投</option>
                  </select>
                </div>
              </div>

              {/* 定投暂停方式（满额 / 满期自动暂停） */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">定投暂停方式</label>
                  <select
                    value={dcaStopMode}
                    onChange={(e) => setDcaStopMode(e.target.value as "none" | "amount" | "periods")}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-2 text-sm outline-none focus:border-indigo-500"
                  >
                    <option value="none">持续定投（不自动暂停）</option>
                    <option value="amount">定投满指定金额即暂停</option>
                    <option value="periods">定投满指定期数即暂停</option>
                  </select>
                </div>
                {dcaStopMode !== "none" && (
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      {dcaStopMode === "amount" ? "目标累计金额 (¥)" : "目标累计期数 (期)"}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step={dcaStopMode === "amount" ? "50" : "1"}
                      value={dcaStopValue}
                      onChange={(e) => setDcaStopValue(e.target.value)}
                      placeholder={dcaStopMode === "amount" ? "如 350" : "如 50"}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm tabular-nums outline-none focus:border-indigo-500"
                    />
                  </div>
                )}
              </div>

              {/* 待滴灌预留预算（解决 QDII 限购滴灌期仓位失真） */}
              <div className="rounded-xl bg-sky-50/60 dark:bg-sky-500/10 border border-sky-200/70 dark:border-sky-500/20 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-900 dark:text-sky-200">
                    <Droplets className="w-3.5 h-3.5 text-sky-500" />
                    待滴灌预算（用于有效仓位核算）
                  </span>
                  <span className="text-[11px] font-bold text-sky-700 dark:text-sky-300 tabular-nums">
                    当前总计 {fmtCNY((detail.drip_remaining_amount ?? 0) + Math.max(0, parseFloat(reservedBudget) || 0))}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5 tabular-nums">
                    <div>
                      满额/满期计划自动结转：<strong>{fmtCNY(detail.drip_remaining_amount ?? 0)}</strong>
                    </div>
                    <div className="text-[10px] text-slate-400">
                      若未设暂停目标或有额外加仓资金排队中，可填右侧手动预留；每次买入或自动定投后自动抵扣。
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-1">
                      手动预留待买预算 (¥)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="10"
                      aria-label="手动预留待买预算"
                      value={reservedBudget}
                      onChange={(e) => setReservedBudget(e.target.value)}
                      placeholder="0"
                      className="w-full rounded-xl border border-sky-200 dark:border-sky-500/30 bg-white dark:bg-slate-950 px-3 py-1.5 text-sm font-semibold tabular-nums outline-none focus:border-sky-500"
                    />
                  </div>
                </div>
              </div>

              {/* 扣款/回款资金源联动（非现金标的）或 待滴灌冻结明细（现金/活期宝标的） */}
              {detail.asset_type === "cash" ? (
                (detail.drip_reserved_out ?? 0) > 0 && (
                  <div className="rounded-xl bg-teal-50/70 dark:bg-teal-500/10 border border-teal-200/70 dark:border-teal-500/20 p-3 text-[11px] text-teal-900 dark:text-teal-200 space-y-1 tabular-nums">
                    <div className="font-semibold">活期宝资金占用明细（防有效仓位重复计算）</div>
                    <div>
                      实盘余额 <strong>{fmtCNY(detail.market_value)}</strong> · 已冻结待滴灌预算{" "}
                      <strong>-{fmtCNY(detail.drip_reserved_out ?? 0)}</strong> · 有效机动现金{" "}
                      <strong>{fmtCNY(detail.effective_market_value ?? detail.market_value)}</strong>
                    </div>
                  </div>
                )
              ) : (
                <div className="rounded-xl bg-teal-50/50 dark:bg-teal-500/10 border border-teal-200/60 dark:border-teal-500/20 p-3 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-teal-900 dark:text-teal-200">
                      扣款 / 回款资金源（如天天基金活期宝）
                    </label>
                    <select
                      value={fundingAssetId}
                      onChange={(e) => setFundingAssetId(e.target.value)}
                      className="w-full sm:w-auto max-w-full rounded-xl border border-teal-200 dark:border-teal-500/30 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-medium outline-none focus:border-teal-500"
                    >
                      <option value="">独立资金（不联动扣款）</option>
                      {cashOptions.map((c) => (
                        <option key={c.id} value={String(c.id)}>
                          {c.name} ({c.code}) · 余 {fmtCNY(c.market_value)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    绑定后，每日自动定投及手动买入将自动从该现金仓扣款，且待滴灌预算会在有效仓位中自动从活期宝虚拟冻结，避免重复计算。
                  </div>
                </div>
              )}

              {/* 自动定投记账开关 */}
              {schedules.length > 0 && (
                <div className="rounded-xl bg-indigo-50/60 dark:bg-indigo-500/10 border border-indigo-100 dark:border-indigo-500/20 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs font-semibold text-indigo-900 dark:text-indigo-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoDcaEnabled}
                        onChange={(e) => setAutoDcaEnabled(e.target.checked)}
                        className="rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <CalendarClock className="w-3.5 h-3.5 text-indigo-500" />
                      <span>开启到期自动定投记账（达满额/满期后自动暂停并推送）</span>
                    </label>
                    {((detail.dca_schedules && detail.dca_schedules.length > 0) || detail.dca_amount > 0) && (
                      <button
                        type="button"
                        onClick={handleRunSingleDca}
                        disabled={runningDca}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-500/30 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 cursor-pointer disabled:opacity-50"
                      >
                        <Play className="w-3 h-3" />
                        {runningDca ? "记账中..." : "立即试记一笔"}
                      </button>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {detail.asset_type === "otc_fund"
                      ? "场外基金将于交易日 22:40 正式净值更新后按优惠申购费自动入账（暂停申购或超限购自动跳过）；"
                      : detail.asset_type === "crypto"
                      ? "加密货币将于每日 20:00 按实时折算价自动入账；"
                      : "场内标的将于交易日 15:05 按当日收盘价自动入账；"}
                    {detail.last_auto_dca_date ? ` 上次自动记账：${detail.last_auto_dca_date}` : " 尚未自动执行过"}
                  </div>
                </div>
              )}

              {/* 目标仓位与费率微调 */}
              <div className="grid grid-cols-2 gap-3 pt-1 border-t border-slate-100 dark:border-slate-800/80">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">目标仓位 (%)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={targetWeight}
                    onChange={(e) => setTargetWeight(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm tabular-nums outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    {detail.asset_type === "otc_fund" ? "折后申购费(%)" : detail.asset_type === "etf" || detail.asset_type === "stock" ? "交易佣金(%)" : "点差/费率(%)"}
                  </label>
                  <input
                    type="number"
                    step="0.005"
                    value={customFee}
                    onChange={(e) => setCustomFee(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-sm tabular-nums outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              {detail.asset_type === "otc_fund" && (
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer bg-slate-50/90 dark:bg-slate-900/60 px-3 py-2 rounded-xl border border-slate-200/70 dark:border-slate-800">
                  <input
                    type="checkbox"
                    checked={lockPurchaseFee}
                    onChange={(e) => setLockPurchaseFee(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                  <span>
                    锁定自定义申购费（开启后每日 08:45 / 13:15 同步天天基金档案时不会覆盖，如活期宝/超级转换 0 折）
                  </span>
                </label>
              )}

              <div className="flex items-center justify-between pt-2">
                <button
                  onClick={handleDelete}
                  className="inline-flex items-center gap-1.5 text-xs text-rose-500 hover:text-rose-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  移除此产品
                </button>
                <button
                  onClick={handleSaveConfig}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-indigo-600 text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving ? "保存中..." : "保存定投计划与配置"}
                </button>
              </div>
            </MobileSection>
          </motion.aside>

          <MonitorRuleModal
            open={monitorOpen}
            onClose={() => setMonitorOpen(false)}
            assets={detail ? [detail] : []}
            defaultAsset={detail}
            onCreated={onUpdated}
          />

          <InitialHoldingModal
            open={initHoldingOpen}
            onClose={() => setInitHoldingOpen(false)}
            assets={detail ? [detail] : []}
            focusAssetId={detail?.id ?? null}
            onSuccess={async () => {
              if (detail) {
                const refreshed = await api.getAsset(detail.id);
                setDetail(refreshed);
              }
              onUpdated();
            }}
          />
        </div>
      )}
    </AnimatePresence>
  );
}
