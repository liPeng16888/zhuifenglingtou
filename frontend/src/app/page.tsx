"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  RefreshCw,
  Plus,
  BellRing,
  ArrowUpRight,
  AlertTriangle,
  TrendingUp,
  Wallet,
  Sparkles,
  Scale,
  ChevronRight,
  SlidersHorizontal,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Asset, DashboardData } from "@/lib/types";
import {
  ASSET_TYPE_META,
  fmtCNY,
  fmtDateTime,
  fmtLimitAmount,
  fmtPct,
  fmtSignedCNY,
  getTrendColorClass,
} from "@/lib/format";
import { useAppTheme } from "@/components/ThemeProvider";
import { EChartBox } from "@/components/EChartBox";
import { AssetDetailDrawer } from "@/components/AssetDetailDrawer";
import { TransactionModal } from "@/components/TransactionModal";
import { AllocationConfigModal } from "@/components/AllocationConfigModal";
import { AssetGroupModal } from "@/components/AssetGroupModal";
import { MobileSection } from "@/components/MobileSection";

export default function DashboardPage() {
  const { dark, cnColor, toast } = useAppTheme();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null);
  const [txModalOpen, setTxModalOpen] = useState(false);
  const [txDefaultAsset, setTxDefaultAsset] = useState<number | undefined>(undefined);
  const [allocConfigOpen, setAllocConfigOpen] = useState(false);
  const [groupCreateOpen, setGroupCreateOpen] = useState(false);
  const [allocView, setAllocView] = useState<"actual" | "effective">("effective");

  const loadData = useCallback(async () => {
    try {
      const res = await api.getDashboard();
      setData(res);
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "加载仪表盘失败", "error");
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = await api.syncNow(true);
      toast(`${res.summary}${res.triggered_alerts?.length ? ` · 触发 ${res.triggered_alerts.length} 条新提醒` : ""}`, "success");
      await loadData();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "同步失败", "error");
    } finally {
      setSyncing(false);
    }
  };

  // 收益走势面积图
  const timelineOption = useMemo(() => {
    const tl = data?.timeline || [];
    return {
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: dark ? "#0f172a" : "#ffffff",
        borderColor: dark ? "#334155" : "#e2e8f0",
        textStyle: { color: dark ? "#f8fafc" : "#0f172a", fontSize: 12 },
      },
      legend: {
        top: 0,
        right: 8,
        textStyle: { color: dark ? "#94a3b8" : "#64748b", fontSize: 12 },
      },
      grid: { top: 32, right: 12, bottom: 26, left: 48 },
      xAxis: {
        type: "category",
        data: tl.map((t) => t.date),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: dark ? "#94a3b8" : "#64748b", fontSize: 11 },
      },
      yAxis: {
        type: "value",
        scale: true,
        splitLine: { lineStyle: { color: dark ? "rgba(148,163,184,0.1)" : "rgba(15,23,42,0.05)" } },
        axisLabel: {
          color: dark ? "#94a3b8" : "#64748b",
          fontSize: 11,
          formatter: (v: number) => (v >= 10000 ? `${(v / 10000).toFixed(1)}万` : `${v}`),
        },
      },
      series: [
        {
          name: "组合总市值",
          type: "line",
          smooth: 0.35,
          showSymbol: false,
          data: tl.map((t) => t.value),
          lineStyle: { width: 2.5, color: "#4F46E5" },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: "rgba(79,70,229,0.22)" },
                { offset: 1, color: "rgba(79,70,229,0.0)" },
              ],
            },
          },
        },
        {
          name: "累计投入本金",
          type: "line",
          smooth: 0.25,
          showSymbol: false,
          data: tl.map((t) => t.invested),
          lineStyle: { width: 1.8, type: "dashed", color: "#94A3B8" },
        },
      ],
    };
  }, [data, dark]);

  // 自定义单品/组合配置环形图
  const useEffectiveView = allocView === "effective";

  const donutOption = useMemo(() => {
    const allocs = (data?.custom_allocations || []).filter((a) =>
      useEffectiveView ? (a.effective_market_value ?? a.market_value) > 0 : a.market_value > 0
    );
    return {
      tooltip: {
        trigger: "item",
        confine: true,
        backgroundColor: dark ? "#0f172a" : "#ffffff",
        borderColor: dark ? "#334155" : "#e2e8f0",
        textStyle: { color: dark ? "#f8fafc" : "#0f172a", fontSize: 12 },
        formatter: (p: { name: string; value: number; percent: number; data?: { extra?: string; drip?: number } }) =>
          `${p.name}${p.data?.extra ? ` (${p.data.extra})` : ""}<br/>¥${Number(p.value).toLocaleString("zh-CN", { minimumFractionDigits: 2 })} (${p.percent}%)${
            useEffectiveView && p.data?.drip && p.data.drip > 0
              ? `<br/><span style="color:#0284c7">含待滴灌 ¥${Number(p.data.drip).toLocaleString("zh-CN", { maximumFractionDigits: 0 })}</span>`
              : ""
          }`,
      },
      series: [
        {
          type: "pie",
          radius: ["60%", "82%"],
          center: ["50%", "50%"],
          avoidLabelOverlap: true,
          itemStyle: {
            borderRadius: 8,
            borderColor: dark ? "#111827" : "#ffffff",
            borderWidth: 3,
          },
          label: { show: false },
          data: allocs.map((a) => ({
            name: a.name,
            value: useEffectiveView ? (a.effective_market_value ?? a.market_value) : a.market_value,
            extra: a.item_type === "group" ? `组合合计·${a.member_count}只` : a.code,
            drip: a.pending_drip_total ?? 0,
            itemStyle: { color: a.color || "#6366F1" },
          })),
        },
      ],
    };
  }, [data, dark, useEffectiveView]);

  const holdings = useMemo(
    () => (data?.assets || []).filter((a) => a.is_holding || a.market_value > 0),
    [data]
  );

  // 风险与机会雷达：高溢价 ETF / 限购基金 / 偏离超 4% 标的
  const radarItems = useMemo(() => {
    const list: { tag: string; tone: string; title: string; desc: string; asset: Asset }[] = [];
    for (const a of data?.assets || []) {
      if (a.premium_rate != null && a.premium_rate >= 2.0) {
        list.push({
          tag: "高溢价",
          tone: "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
          title: `${a.name} (${a.code})`,
          desc: `场内溢价率 +${a.premium_rate.toFixed(2)}%，IOPV ¥${a.iopv?.toFixed(4) ?? "--"}`,
          asset: a,
        });
      }
      if (a.asset_type === "otc_fund" && (a.daily_limit_amount != null || a.purchase_status === "暂停申购")) {
        list.push({
          tag: "限购提示",
          tone: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
          title: `${a.name} (${a.code})`,
          desc: `${fmtLimitAmount(a.daily_limit_amount, a.purchase_status)} · 申购费 ${a.purchase_fee_discount ?? "--"}%`,
          asset: a,
        });
      }
      const dev = useEffectiveView
        ? (a.effective_deviation ?? a.weight_deviation)
        : a.weight_deviation;
      const curW = useEffectiveView
        ? (a.effective_weight ?? a.actual_weight)
        : a.actual_weight;
      if (Math.abs(dev) >= 4.0 && a.target_weight > 0) {
        list.push({
          tag: dev > 0 ? "超配偏离" : "低配待补",
          tone:
            dev > 0
              ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
              : "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
          title: `${a.name} (${a.code})`,
          desc: `${useEffectiveView && (a.pending_drip_total ?? 0) > 0 ? "有效" : "当前"} ${curW.toFixed(1)}% vs 目标 ${a.target_weight.toFixed(1)}%（偏离 ${fmtPct(dev)}）`,
          asset: a,
        });
      }
    }
    return list.slice(0, 6);
  }, [data, useEffectiveView]);

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-10 w-64 rounded-2xl bg-slate-200/70 dark:bg-slate-800" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 rounded-3xl bg-slate-200/70 dark:bg-slate-800" />
          ))}
        </div>
        <div className="h-80 rounded-3xl bg-slate-200/70 dark:bg-slate-800" />
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* ================= 手机端专属总资产 Hero 卡片 (< sm) ================= */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="sm:hidden glass-card rounded-3xl p-4 space-y-4 bg-gradient-to-br from-indigo-50/70 via-white to-sky-50/40 dark:from-indigo-950/50 dark:via-slate-900 dark:to-slate-900"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              总资产估值 (CNY)
            </div>
            <div className="text-[28px] leading-tight font-bold tabular-nums tracking-tight text-slate-900 dark:text-white mt-1">
              {fmtCNY(data?.total_market_value)}
            </div>
            <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-1 tabular-nums">
              {(data?.total_pending_drip ?? 0) > 0
                ? `本金 ${fmtCNY(data?.total_cost_basis, 0)} · 待滴灌 ${fmtCNY(data?.total_pending_drip, 0)}`
                : `累计本金 ${fmtCNY(data?.total_cost_basis, 0)} · ${data?.holding_count || 0} 支在投`}
            </div>
          </div>
          {data?.last_sync && (
            <span className="px-2 py-0.5 rounded-full text-[10px] bg-white/80 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/70 text-slate-400 tabular-nums shrink-0">
              {fmtDateTime(data.last_sync.created_at)}
            </span>
          )}
        </div>

        {/* 3 项核心收益指标紧凑横排 */}
        <div className="grid grid-cols-3 gap-2 rounded-2xl bg-white/80 dark:bg-slate-950/60 border border-slate-200/60 dark:border-slate-800/80 p-3 tabular-nums">
          <div className="min-w-0">
            <div className="text-[10px] text-slate-400">今日预估</div>
            <div className={`text-xs font-bold mt-0.5 truncate ${getTrendColorClass(data?.daily_pnl, cnColor)}`}>
              {fmtSignedCNY(data?.daily_pnl)}
            </div>
            <div className={`text-[10px] ${getTrendColorClass(data?.daily_pnl_pct, cnColor)}`}>
              {fmtPct(data?.daily_pnl_pct)}
            </div>
          </div>
          <div className="min-w-0 border-l border-slate-100 dark:border-slate-800 pl-2">
            <div className="text-[10px] text-slate-400">累计收益</div>
            <div className={`text-xs font-bold mt-0.5 truncate ${getTrendColorClass(data?.total_unrealized_pnl, cnColor)}`}>
              {fmtSignedCNY(data?.total_unrealized_pnl)}
            </div>
            <div className={`text-[10px] ${getTrendColorClass(data?.total_return_pct, cnColor)}`}>
              {fmtPct(data?.total_return_pct)}
            </div>
          </div>
          <div className="min-w-0 border-l border-slate-100 dark:border-slate-800 pl-2">
            <div className="text-[10px] text-slate-400">年化 XIRR</div>
            <div className={`text-xs font-bold mt-0.5 truncate ${getTrendColorClass(data?.xirr, cnColor)}`}>
              {data?.xirr != null ? fmtPct(data.xirr) : "--"}
            </div>
            <div className="text-[10px] text-slate-400 truncate">
              月定投 {fmtCNY(data?.monthly_dca_budget, 0)}
            </div>
          </div>
        </div>

        {/* 手机端高频双主操作按钮 */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            onClick={handleSyncNow}
            disabled={syncing}
            className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-2xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 shadow-xs active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin text-indigo-500" : ""}`} />
            {syncing ? "同步中..." : "刷新实时行情"}
          </button>
          <button
            onClick={() => {
              setTxDefaultAsset(undefined);
              setTxModalOpen(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-2xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-500/25 active:scale-[0.98] transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            记一笔定投
          </button>
        </div>
      </motion.div>

      {/* ================= PC / 平板端顶部标题与操作栏 (sm+) ================= */}
      <div className="hidden sm:flex sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            资产总览
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-2">
            <span>覆盖场外基金 · 场内ETF · 黄金 · 加密货币 · A股</span>
            {data?.last_sync && (
              <>
                <span>·</span>
                <span className="text-slate-400">
                  最近同步：{fmtDateTime(data.last_sync.created_at)}
                </span>
              </>
            )}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={handleSyncNow}
            disabled={syncing}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-indigo-300 dark:hover:border-indigo-500/40 shadow-xs transition-all cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin text-indigo-500" : ""}`} />
            {syncing ? "实时同步中..." : "刷新实时行情"}
          </button>
          <button
            onClick={() => {
              setTxDefaultAsset(undefined);
              setTxModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-500/25 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            记一笔定投
          </button>
        </div>
      </div>

      {/* 最新未读预警横幅 */}
      {data && data.recent_alerts.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          className="rounded-2xl bg-gradient-to-r from-indigo-50 via-white to-amber-50/70 dark:from-indigo-950/50 dark:via-slate-900 dark:to-amber-950/30 border border-indigo-200/60 dark:border-indigo-500/25 px-3.5 sm:px-4 py-3 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <BellRing className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                {data.recent_alerts[0].title}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {data.recent_alerts[0].suggestion || data.recent_alerts[0].message}
              </div>
            </div>
          </div>
          <Link
            href="/alerts"
            className="shrink-0 inline-flex items-center gap-0.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            <span>{data.unread_alert_count} 条未读</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        </motion.div>
      )}

      {/* PC / 平板端 4 大核心 KPI 卡片 (sm+) */}
      <div className="hidden sm:grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[
          {
            label: "总资产估值 (CNY)",
            value: fmtCNY(data?.total_market_value),
            sub:
              (data?.total_pending_drip ?? 0) > 0
                ? `本金 ${fmtCNY(data?.total_cost_basis, 0)} · 待滴灌 ${fmtCNY(data?.total_pending_drip, 0)}`
                : `累计投入本金 ${fmtCNY(data?.total_cost_basis)}`,
            icon: Wallet,
            accent: "from-indigo-500/10 to-sky-500/5 text-indigo-600 dark:text-indigo-400",
          },
          {
            label: "今日预估盈亏",
            value: fmtSignedCNY(data?.daily_pnl),
            sub: `日收益率 ${fmtPct(data?.daily_pnl_pct)}`,
            valClass: getTrendColorClass(data?.daily_pnl, cnColor),
            icon: TrendingUp,
            accent: "from-rose-500/10 to-amber-500/5 text-rose-500",
          },
          {
            label: "持仓累计收益",
            value: fmtSignedCNY(data?.total_unrealized_pnl),
            sub: `累计收益率 ${fmtPct(data?.total_return_pct)}`,
            valClass: getTrendColorClass(data?.total_unrealized_pnl, cnColor),
            icon: Sparkles,
            accent: "from-emerald-500/10 to-teal-500/5 text-emerald-600 dark:text-emerald-400",
          },
          {
            label: "年化收益率 (XIRR)",
            value: data?.xirr != null ? fmtPct(data.xirr) : "--",
            sub: `计划月定投 ${fmtCNY(data?.monthly_dca_budget, 0)} · ${data?.holding_count || 0} 支在投`,
            valClass: getTrendColorClass(data?.xirr, cnColor),
            icon: Scale,
            accent: "from-violet-500/10 to-indigo-500/5 text-violet-600 dark:text-violet-400",
          },
        ].map((card, i) => {
          const Icon = card.icon;
          return (
            <motion.div
              key={card.label}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05, duration: 0.35 }}
              className="glass-card glass-card-hover rounded-3xl p-5 flex flex-col justify-between"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {card.label}
                </span>
                <div className={`w-8 h-8 rounded-xl bg-gradient-to-br ${card.accent} flex items-center justify-center`}>
                  <Icon className="w-4 h-4" />
                </div>
              </div>
              <div className={`text-2xl font-bold tabular-nums tracking-tight mt-3 ${card.valClass || "text-slate-900 dark:text-white"}`}>
                {card.value}
              </div>
              <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-1.5 tabular-nums">
                {card.sub}
              </div>
            </motion.div>
          );
        })}
      </div>

      {/* 主视觉区：走势图 + 自定义资产配置环形图（手机端折叠栏，PC 端常驻） */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-5">
        <MobileSection
          title="资产净值 vs 累计投入"
          summary={`本金 ${fmtCNY(data?.total_cost_basis, 0)} → 估值 ${fmtCNY(data?.total_market_value, 0)} · 点开看曲线`}
          icon={<TrendingUp className="w-3.5 h-3.5 text-indigo-500" />}
          defaultOpen={false}
          breakpoint="lg"
          className="lg:col-span-6 glass-card rounded-3xl"
          bodyClassName="p-4 sm:p-5 flex flex-col justify-between"
        >
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="hidden lg:block text-sm font-bold text-slate-900 dark:text-white">资产净值 vs 累计投入</h2>
              <p className="text-[11px] text-slate-400 mt-0.5">追踪定投本金积累与资产增值曲线</p>
            </div>
            <Link
              href="/backtest"
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
            >
              前往多产品回测
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <EChartBox option={timelineOption} height={260} />
        </MobileSection>

        <MobileSection
          title="资产配置与偏离"
          summary={`${(data?.custom_allocations || []).length} 项配置 · ${
            useEffectiveView ? "有效" : "实盘"
          }合计 ${
            data
              ? `${(
                  (useEffectiveView
                    ? data.custom_allocation_effective_total ??
                      data.total_effective_value ??
                      data.total_market_value
                    : data.custom_allocation_total ?? data.total_market_value) / 10000
                ).toFixed(2)}万`
              : "--"
          }`}
          icon={<SlidersHorizontal className="w-3.5 h-3.5 text-sky-500" />}
          defaultOpen={false}
          breakpoint="lg"
          className="lg:col-span-6 glass-card rounded-3xl"
          bodyClassName="p-4 sm:p-5 flex flex-col"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="min-w-0">
              <h2 className="hidden lg:block text-sm font-bold text-slate-900 dark:text-white">资产配置与偏离</h2>
              <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                {useEffectiveView
                  ? (data?.custom_allocation_pending_drip ?? 0) > 0
                    ? `含待滴灌预算 ${fmtCNY(data?.custom_allocation_pending_drip, 0)} · 有效仓位 vs 目标占比`
                    : "已开启含待滴灌口径（当前展示项待滴灌 ¥0，可在产品详情或调仓页设置）"
                  : "纯实盘市值口径 · 实际 vs 目标占比"}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="inline-flex items-center rounded-xl bg-slate-100 dark:bg-slate-800 p-0.5 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setAllocView("actual")}
                  className={`px-2 py-0.5 rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                    allocView === "actual"
                      ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs"
                      : "text-slate-500 hover:text-slate-700 dark:text-slate-400"
                  }`}
                >
                  实盘占比
                </button>
                <button
                  type="button"
                  onClick={() => setAllocView("effective")}
                  className={`px-2 py-0.5 rounded-lg transition-all cursor-pointer whitespace-nowrap ${
                    allocView === "effective"
                      ? "bg-white dark:bg-slate-900 text-sky-600 dark:text-sky-300 shadow-2xs"
                      : "text-slate-500 hover:text-slate-700 dark:text-slate-400"
                  }`}
                  title="将满额暂停计划剩余金额和手动预留预算计入有效仓位，消除 QDII 限购滴灌期比例失真"
                >
                  含待滴灌
                  {(data?.custom_allocation_pending_drip ?? 0) > 0 && (
                    <span className="ml-1 text-[10px] text-sky-500">
                      +{fmtCNY(data?.custom_allocation_pending_drip, 0)}
                    </span>
                  )}
                </button>
              </div>
              <button
                onClick={() => setAllocConfigOpen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-indigo-500/20 dark:hover:text-indigo-300 transition-colors cursor-pointer whitespace-nowrap"
                title="手动添加或删除展示的产品与投资组合"
              >
                <SlidersHorizontal className="w-3 h-3" />
                管理配置
              </button>
              <Link
                href="/rebalance"
                className="inline-flex items-center gap-0.5 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
              >
                调仓
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>

          {(data?.custom_allocations || []).length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-8 text-center space-y-2.5">
              <p className="text-xs text-slate-400">尚未添加需要统计的产品或组合</p>
              <button
                onClick={() => setAllocConfigOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-indigo-600 text-white hover:bg-indigo-700 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                手动添加产品或组合
              </button>
            </div>
          ) : (
            <div className="flex flex-col 2xl:flex-row items-center gap-4 flex-1">
              <div className="relative w-[164px] shrink-0">
                <EChartBox option={donutOption} height={164} />
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-[10px] text-slate-400">
                    {useEffectiveView ? "有效合计" : "配置合计"}
                  </span>
                  <span className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                    {data
                      ? `${(
                          (useEffectiveView
                            ? data.custom_allocation_effective_total ??
                              data.total_effective_value ??
                              data.total_market_value
                            : data.custom_allocation_total ?? data.total_market_value) / 10000
                        ).toFixed(2)}万`
                      : "--"}
                  </span>
                  {useEffectiveView && (data?.custom_allocation_pending_drip ?? 0) > 0 && (
                    <span className="text-[9px] text-sky-600 dark:text-sky-400 tabular-nums">
                      含待滴灌 {fmtCNY(data?.custom_allocation_pending_drip, 0)}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex-1 min-w-0 w-full space-y-2.5 max-h-[240px] overflow-y-auto pr-1">
                {(data?.custom_allocations || []).map((b) => {
                  const displayVal = useEffectiveView
                    ? (b.effective_market_value ?? b.market_value)
                    : b.market_value;
                  const displayWeight = useEffectiveView
                    ? (b.effective_weight ?? b.actual_weight)
                    : b.actual_weight;
                  const dripAmt = b.pending_drip_total ?? 0;
                  return (
                  <div
                    key={b.id}
                    onClick={() => {
                      if (b.item_type === "asset" && b.asset_id) {
                        const found = data?.assets.find((x) => x.id === b.asset_id);
                        if (found) setSelectedAsset(found);
                      } else {
                        setAllocConfigOpen(true);
                      }
                    }}
                    className="space-y-1 cursor-pointer group"
                    title={
                      b.item_type === "group"
                        ? `${b.name}（含 ${b.member_names.join("、")}）· 实盘 ${fmtCNY(b.market_value)}${dripAmt > 0 ? ` + 待滴灌 ${fmtCNY(dripAmt)}` : ""}`
                        : `${b.name} (${b.code}) · 实盘 ${fmtCNY(b.market_value)}${dripAmt > 0 ? ` + 待滴灌 ${fmtCNY(dripAmt)}` : ""}`
                    }
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200 min-w-0 flex-1">
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: b.color }} />
                        <span className="truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                          {b.name}
                        </span>
                        {b.item_type === "group" && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300 shrink-0 whitespace-nowrap">
                            {b.member_count}只合计
                          </span>
                        )}
                        {useEffectiveView && dripAmt > 0 && (
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-sky-50 text-sky-600 dark:bg-sky-500/20 dark:text-sky-300 shrink-0 whitespace-nowrap tabular-nums">
                            +滴灌 {fmtCNY(dripAmt, 0)}
                          </span>
                        )}
                      </span>
                      <span className="tabular-nums text-slate-500 dark:text-slate-400 shrink-0 whitespace-nowrap">
                        <span className="text-[11px] text-slate-400 mr-1.5">
                          {displayVal >= 10000
                            ? `¥${(displayVal / 10000).toFixed(2)}万`
                            : fmtCNY(displayVal, 0)}
                        </span>
                        <strong className="text-slate-900 dark:text-white">{displayWeight.toFixed(1)}%</strong>
                        <span className="text-[11px]"> / {b.target_weight.toFixed(0)}%</span>
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${Math.min(100, displayWeight)}%`,
                          backgroundColor: b.color,
                        }}
                      />
                    </div>
                  </div>
                  );
                })}
              </div>
            </div>
          )}
        </MobileSection>
      </div>

      {/* 风险与调仓雷达 + 核心持仓速览（手机端折叠栏，PC 端常驻） */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-5">
        {/* 雷达卡片 */}
        <MobileSection
          title="实时信号与异动雷达"
          summary={
            radarItems.length > 0
              ? `${radarItems.length} 条信号（${radarItems[0].tag}：${radarItems[0].asset.name}）`
              : "当前组合状态均衡，无高溢价或大幅偏离"
          }
          icon={<AlertTriangle className="w-3.5 h-3.5 text-amber-500" />}
          badge={
            radarItems.length > 0 ? (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300 tabular-nums">
                {radarItems.length}
              </span>
            ) : undefined
          }
          defaultOpen={false}
          breakpoint="lg"
          className="lg:col-span-4 glass-card rounded-3xl"
          bodyClassName="p-4 sm:p-5"
        >
          <div className="hidden lg:flex items-center justify-between mb-3.5">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              实时信号与异动雷达
            </h2>
            <span className="text-[11px] text-slate-400">溢价 / 限购 / 偏离</span>
          </div>
          {radarItems.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              当前组合状态均衡，无高溢价或大幅偏离预警
            </div>
          ) : (
            <div className="space-y-2.5">
              {radarItems.map((item, idx) => (
                <button
                  key={idx}
                  onClick={() => setSelectedAsset(item.asset)}
                  className="w-full text-left p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-900/70 hover:bg-indigo-50/60 dark:hover:bg-indigo-500/10 border border-slate-100 dark:border-slate-800 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                      {item.title}
                    </span>
                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${item.tone}`}>
                      {item.tag}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                    {item.desc}
                  </div>
                </button>
              ))}
            </div>
          )}
        </MobileSection>

        {/* 核心持仓速览表（手机端默认展开且可折叠 + PC端常驻表格） */}
        <MobileSection
          title="我的持仓速览"
          summary={`${holdings.length} 支在投产品 · 点击任意产品看费率与走势`}
          icon={<Wallet className="w-3.5 h-3.5 text-indigo-500" />}
          badge={
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300 tabular-nums">
              {holdings.length}
            </span>
          }
          defaultOpen={true}
          breakpoint="lg"
          className="lg:col-span-8 glass-card rounded-3xl overflow-hidden"
          bodyClassName="p-4 sm:p-5"
        >
          <div className="flex items-center justify-between gap-2 mb-3.5">
            <div className="min-w-0">
              <h2 className="hidden lg:block text-sm font-bold text-slate-900 dark:text-white">我的持仓速览</h2>
              <p className="text-[11px] text-slate-400 mt-0.5 truncate">点击任意产品查看限购、溢价、费率与走势</p>
            </div>
            <Link
              href="/assets"
              className="inline-flex items-center gap-0.5 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
            >
              全部与关注池
              <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {/* 手机端触控持仓卡片列表 (< md) */}
          <div className="md:hidden space-y-2.5">
            {holdings.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">暂无持仓记录</div>
            ) : (
              holdings.map((a) => {
                const meta = ASSET_TYPE_META[a.asset_type];
                const w = useEffectiveView ? (a.effective_weight ?? a.actual_weight) : a.actual_weight;
                const d = useEffectiveView ? (a.effective_deviation ?? a.weight_deviation) : a.weight_deviation;
                return (
                  <div
                    key={a.id}
                    onClick={() => setSelectedAsset(a)}
                    className="p-3.5 rounded-2xl bg-slate-50/85 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800 active:scale-[0.99] transition-transform cursor-pointer space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${meta.bg}`}>
                            {meta.short}
                          </span>
                          <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {a.name}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-400 tabular-nums">
                          <span className="font-mono">{a.code}</span>
                          <span>
                            {a.asset_type === "crypto"
                              ? `$${a.current_price.toLocaleString("en-US", { maximumFractionDigits: 1 })}`
                              : `¥${a.price_cny.toFixed(a.price_cny < 20 ? 4 : 2)}`}
                          </span>
                          <span className={`font-semibold ${getTrendColorClass(a.change_pct, cnColor)}`}>
                            {fmtPct(a.change_pct)}
                          </span>
                        </div>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <div className="text-sm font-bold text-slate-900 dark:text-white">
                          {fmtCNY(a.market_value, 0)}
                        </div>
                        <div className={`text-[11px] font-medium ${getTrendColorClass(a.unrealized_pnl, cnColor)}`}>
                          {fmtSignedCNY(a.unrealized_pnl)} ({fmtPct(a.unrealized_pnl_pct)})
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/60 dark:border-slate-800/70 text-[10px]">
                      <div className="flex flex-wrap items-center gap-1 min-w-0">
                        {a.asset_type === "otc_fund" && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                            {fmtLimitAmount(a.daily_limit_amount, a.purchase_status)}
                          </span>
                        )}
                        {(a.asset_type === "etf" || (a.asset_type === "gold" && /^\d+$/.test(a.code))) && (
                          <span
                            className={`px-1.5 py-0.5 rounded tabular-nums ${
                              (a.premium_rate ?? 0) >= 2.0
                                ? "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                                : "bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300"
                            }`}
                          >
                            溢价 {fmtPct(a.premium_rate)}
                          </span>
                        )}
                        {(a.pending_drip_total ?? 0) > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300 tabular-nums">
                            +滴灌 {fmtCNY(a.pending_drip_total, 0)}
                          </span>
                        )}
                      </div>
                      <div className="tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                        占比 <strong className="text-slate-800 dark:text-slate-100">{w.toFixed(1)}%</strong> / {a.target_weight.toFixed(0)}%
                        <span className={`ml-1 ${Math.abs(d) >= 5 ? "text-amber-600 dark:text-amber-400 font-semibold" : ""}`}>
                          ({fmtPct(d, true, 1)})
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-400">
                  <th className="pb-2.5 pr-3">产品</th>
                  <th className="pb-2.5 px-2 text-right">现价 / 涨跌</th>
                  <th className="pb-2.5 px-2">核心特征（限购 / 溢价 / 费率）</th>
                  <th className="pb-2.5 px-2 text-right">持仓市值</th>
                  <th className="pb-2.5 pl-2 text-right">占比 / 偏离</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100/80 dark:divide-slate-800/70 text-xs">
                {holdings.map((a) => {
                  const meta = ASSET_TYPE_META[a.asset_type];
                  return (
                    <tr
                      key={a.id}
                      onClick={() => setSelectedAsset(a)}
                      className="hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-2">
                          <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold ${meta.bg}`}>
                            {meta.short}
                          </span>
                          <div>
                            <div className="font-semibold text-slate-800 dark:text-slate-100">{a.name}</div>
                            <div className="text-[11px] text-slate-400 font-mono">{a.code}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-2 text-right tabular-nums">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {a.asset_type === "crypto"
                            ? `$${a.current_price.toLocaleString("en-US", { maximumFractionDigits: 1 })}`
                            : `¥${a.price_cny.toFixed(a.price_cny < 20 ? 4 : 2)}`}
                        </div>
                        <div className={`text-[11px] font-medium ${getTrendColorClass(a.change_pct, cnColor)}`}>
                          {fmtPct(a.change_pct)}
                        </div>
                        {a.last_synced_at && (
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            更新 {fmtDateTime(a.last_synced_at)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-2">
                        <div className="flex flex-wrap gap-1">
                          {a.asset_type === "otc_fund" && (
                            <>
                              <span className="px-2 py-0.5 rounded-md text-[10px] bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                                {fmtLimitAmount(a.daily_limit_amount, a.purchase_status)}
                              </span>
                              <span className="px-2 py-0.5 rounded-md text-[10px] bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 tabular-nums">
                                申购 {a.purchase_fee_discount ?? "--"}% · 持仓 {a.holding_fee_total?.toFixed(2) ?? "--"}%
                              </span>
                            </>
                          )}
                          {(a.asset_type === "etf" || (a.asset_type === "gold" && /^\d+$/.test(a.code))) && (
                            <>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-medium tabular-nums ${
                                  (a.premium_rate ?? 0) >= 2.0
                                    ? "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                                    : "bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300"
                                }`}
                              >
                                溢价 {fmtPct(a.premium_rate)}
                              </span>
                              <span className="px-2 py-0.5 rounded-md text-[10px] bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 tabular-nums">
                                持仓费 {a.holding_fee_total?.toFixed(2) ?? "--"}%
                              </span>
                            </>
                          )}
                          {a.asset_type === "crypto" && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300 tabular-nums">
                              ≈ {fmtCNY(a.price_cny, 0)} · 费率 {a.spread_rate ?? 0.1}%
                            </span>
                          )}
                          {a.asset_type === "stock" && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 tabular-nums">
                              PE {a.pe_ttm ?? "--"} · 佣金 {a.trade_commission_rate ?? 0.015}%
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-2 text-right tabular-nums">
                        <div className="font-semibold text-slate-900 dark:text-white">{fmtCNY(a.market_value)}</div>
                        <div className={`text-[11px] ${getTrendColorClass(a.unrealized_pnl, cnColor)}`}>
                          {fmtSignedCNY(a.unrealized_pnl)} ({fmtPct(a.unrealized_pnl_pct)})
                        </div>
                        {(a.pending_drip_total ?? 0) > 0 && (
                          <div className="text-[10px] text-sky-600 dark:text-sky-400 mt-0.5">
                            +待滴灌 {fmtCNY(a.pending_drip_total, 0)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 pl-2 text-right tabular-nums">
                        {(() => {
                          const w = useEffectiveView ? (a.effective_weight ?? a.actual_weight) : a.actual_weight;
                          const d = useEffectiveView ? (a.effective_deviation ?? a.weight_deviation) : a.weight_deviation;
                          return (
                            <>
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {w.toFixed(1)}%
                                {useEffectiveView && (a.pending_drip_total ?? 0) > 0 && (
                                  <span className="ml-1 text-[10px] font-medium text-sky-500">有效</span>
                                )}
                              </div>
                              <div
                                className={`text-[11px] ${
                                  Math.abs(d) >= 5
                                    ? "text-amber-600 dark:text-amber-400 font-semibold"
                                    : "text-slate-400"
                                }`}
                              >
                                目标 {a.target_weight.toFixed(0)}% ({fmtPct(d, true, 1)})
                              </div>
                            </>
                          );
                        })()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </MobileSection>
      </div>

      {/* 深度产品详情抽屉 */}
      <AssetDetailDrawer
        asset={selectedAsset}
        onClose={() => setSelectedAsset(null)}
        onUpdated={loadData}
        onAddTx={(aid) => {
          setTxDefaultAsset(aid);
          setTxModalOpen(true);
        }}
      />

      {/* 快速记账弹窗 */}
      <TransactionModal
        open={txModalOpen}
        onClose={() => setTxModalOpen(false)}
        assets={data?.assets || []}
        defaultAssetId={txDefaultAsset}
        onSuccess={loadData}
      />

      {/* 自定义资产配置管理弹窗 */}
      <AllocationConfigModal
        open={allocConfigOpen}
        onClose={() => setAllocConfigOpen(false)}
        items={data?.custom_allocations || []}
        overlapWarning={data?.custom_allocation_overlap_warning}
        assets={data?.assets || []}
        groups={data?.groups || []}
        onUpdated={loadData}
        onCreateGroupClick={() => setGroupCreateOpen(true)}
      />

      {/* 首页快捷新建投资组合弹窗 */}
      <AssetGroupModal
        open={groupCreateOpen}
        onClose={() => setGroupCreateOpen(false)}
        assets={data?.assets || []}
        onSaved={loadData}
      />
    </div>
  );
}
