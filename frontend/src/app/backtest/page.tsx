"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  FlaskConical,
  Play,
  Plus,
  Trash2,
  Loader2,
  Sparkles,
  Download,
  Search,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Asset, AssetType, BacktestResponse } from "@/lib/types";
import { ASSET_TYPE_META, fmtCNY, fmtPct } from "@/lib/format";
import { useAppTheme } from "@/components/ThemeProvider";
import { EChartBox } from "@/components/EChartBox";
import { MobileSection } from "@/components/MobileSection";

interface PortfolioRow {
  code: string;
  name: string;
  asset_type: AssetType;
  weight: number;
  fee_rate: number;
}

const PRESETS: { name: string; desc: string; items: PortfolioRow[] }[] = [
  {
    name: "全天候四象限 (沪深300+纳指+黄金+BTC)",
    desc: "股金加密低相关性均衡配置",
    items: [
      { code: "510300", name: "沪深300ETF华泰柏瑞", asset_type: "etf", weight: 35, fee_rate: 0.01 },
      { code: "513100", name: "纳指ETF国泰", asset_type: "etf", weight: 25, fee_rate: 0.01 },
      { code: "518880", name: "华安黄金ETF", asset_type: "gold", weight: 25, fee_rate: 0.01 },
      { code: "BTC", name: "比特币 (Bitcoin)", asset_type: "crypto", weight: 15, fee_rate: 0.1 },
    ],
  },
  {
    name: "经典股金防波堤 (沪深300+黄金ETF)",
    desc: "国内核心指数搭配避险黄金",
    items: [
      { code: "510300", name: "沪深300ETF华泰柏瑞", asset_type: "etf", weight: 60, fee_rate: 0.01 },
      { code: "518880", name: "华安黄金ETF", asset_type: "gold", weight: 40, fee_rate: 0.01 },
    ],
  },
  {
    name: "场外主动 + 场内宽基组合",
    desc: "优质主动基金与宽基ETF混合定投",
    items: [
      { code: "110011", name: "易方达优质精选混合(QDII)A", asset_type: "otc_fund", weight: 40, fee_rate: 0.15 },
      { code: "510300", name: "沪深300ETF华泰柏瑞", asset_type: "etf", weight: 40, fee_rate: 0.01 },
      { code: "518880", name: "华安黄金ETF", asset_type: "gold", weight: 20, fee_rate: 0.01 },
    ],
  },
];

const STRATEGY_COLORS = ["#4F46E5", "#10B981", "#F59E0B", "#EC4899"];

export default function BacktestPage() {
  const { dark, toast } = useAppTheme();
  const [myAssets, setMyAssets] = useState<Asset[]>([]);
  const [items, setItems] = useState<PortfolioRow[]>(PRESETS[0].items);

  // 搜索添加新标的到回测篮子
  const [searchQ, setSearchQ] = useState("");
  const [candidates, setCandidates] = useState<{ code: string; name: string; asset_type: string }[]>([]);

  // 策略参数
  const [startDate, setStartDate] = useState("2024-01-01");
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [strategy, setStrategy] = useState<"dca" | "smart_dca" | "lump_sum">("dca");
  const [initialCapital, setInitialCapital] = useState("20000");
  const [periodicAmount, setPeriodicAmount] = useState("3000");
  const [frequency, setFrequency] = useState<"weekly" | "biweekly" | "monthly">("monthly");
  const [rebalanceMode, setRebalanceMode] = useState<"none" | "monthly" | "quarterly" | "yearly" | "threshold">("quarterly");
  const [rebalanceThreshold, setRebalanceThreshold] = useState("5");
  const [smartMaDays, setSmartMaDays] = useState("120");
  const [compareStrategies, setCompareStrategies] = useState(true);

  const [chartMode, setChartMode] = useState<"return" | "value">("return");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<BacktestResponse | null>(null);

  useEffect(() => {
    api.listAssets("holding", "all").then(setMyAssets).catch(() => {});
  }, []);

  const handleSearch = async (q: string) => {
    setSearchQ(q);
    if (q.trim().length < 2) {
      setCandidates([]);
      return;
    }
    try {
      const res = await api.searchInstruments(q.trim());
      setCandidates(res.items || []);
    } catch {
      // ignore
    }
  };

  const addCandidate = (c: { code: string; name: string; asset_type: string }) => {
    if (items.some((x) => x.code === c.code)) {
      toast("该标的已在回测组合中", "info");
      return;
    }
    setItems((prev) => [
      ...prev,
      {
        code: c.code,
        name: c.name,
        asset_type: c.asset_type as AssetType,
        weight: 20,
        fee_rate: c.asset_type === "otc_fund" ? 0.15 : c.asset_type === "etf" ? 0.01 : 0.1,
      },
    ]);
    setSearchQ("");
    setCandidates([]);
  };

  const importMyPortfolio = () => {
    const valid = myAssets.filter((a) => a.target_weight > 0 || a.market_value > 0);
    if (valid.length === 0) {
      toast("暂无持仓可导入", "info");
      return;
    }
    setItems(
      valid.map((a) => ({
        code: a.code,
        name: a.name,
        asset_type: a.asset_type,
        weight: a.target_weight > 0 ? a.target_weight : Math.max(5, Math.round(a.actual_weight)),
        fee_rate:
          a.asset_type === "otc_fund"
            ? a.purchase_fee_discount ?? 0.15
            : a.trade_commission_rate ?? a.spread_rate ?? 0.05,
      }))
    );
    toast(`已导入 ${valid.length} 支当前持仓标的`, "success");
  };

  const buildBacktestPayload = () => ({
    assets: items,
    start_date: startDate,
    end_date: endDate,
    strategy,
    initial_capital: parseFloat(initialCapital) || 0,
    periodic_amount: parseFloat(periodicAmount) || 0,
    frequency,
    rebalance_mode: rebalanceMode,
    rebalance_threshold: parseFloat(rebalanceThreshold) || 5,
    smart_ma_days: parseInt(smartMaDays, 10) || 120,
    compare_strategies: compareStrategies,
  });

  const handleRun = async () => {
    if (items.length === 0) {
      toast("请至少添加一个回测产品", "error");
      return;
    }
    setRunning(true);
    try {
      const res = await api.runBacktest(buildBacktestPayload());
      setResult(res);
      const cachedHit = (res.cache_stats || []).filter((c) => c.source === "local_cache").length;
      const totalSyms = (res.cache_stats || []).length;
      toast(
        `回测完成：覆盖 ${res.trading_days} 个交易日${
          totalSyms > 0 ? `（本地缓存直读 ${cachedHit}/${totalSyms} 个标的）` : ""
        }`,
        "success"
      );
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "回测失败", "error");
    } finally {
      setRunning(false);
    }
  };

  const handleExportBacktest = async () => {
    try {
      await api.exportBacktestCsv(buildBacktestPayload());
      toast("已导出回测报告 CSV（含指标对比与净值曲线）", "success");
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "导出失败", "error");
    }
  };

  const weightSum = items.reduce((s, x) => s + (Number(x.weight) || 0), 0);

  // 多策略主曲线 Option
  const equityOption = useMemo(() => {
    if (!result) return {};
    const allStrategies = [result.primary, ...result.comparisons];
    const dates = result.primary.curve.map((p) => p.date);
    const series: Record<string, unknown>[] = allStrategies.map((st, idx) => ({
      name: st.label,
      type: "line",
      smooth: 0.2,
      showSymbol: false,
      data: st.curve.map((p) => (chartMode === "return" ? p.return_pct : p.value)),
      lineStyle: {
        width: idx === 0 ? 2.6 : 1.8,
        type: idx === 0 ? "solid" : "dashed",
        color: STRATEGY_COLORS[idx % STRATEGY_COLORS.length],
      },
      areaStyle:
        idx === 0
          ? {
              color: {
                type: "linear",
                x: 0,
                y: 0,
                x2: 0,
                y2: 1,
                colorStops: [
                  { offset: 0, color: "rgba(79,70,229,0.18)" },
                  { offset: 1, color: "rgba(79,70,229,0)" },
                ],
              },
            }
          : undefined,
    }));

    if (chartMode === "value") {
      series.push({
        name: "主策略累计投入本金",
        type: "line",
        showSymbol: false,
        data: result.primary.curve.map((p) => p.invested),
        lineStyle: { width: 1.5, type: "dotted", color: "#94A3B8" },
      });
    }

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
        type: "scroll",
        textStyle: { color: dark ? "#94a3b8" : "#64748b", fontSize: 11 },
      },
      grid: { top: 44, right: 12, bottom: 28, left: 48 },
      xAxis: {
        type: "category",
        data: dates,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: dark ? "#94a3b8" : "#64748b", fontSize: 11 },
      },
      yAxis: {
        type: "value",
        scale: true,
        splitLine: { lineStyle: { color: dark ? "rgba(148,163,184,0.1)" : "rgba(15,23,42,0.06)" } },
        axisLabel: {
          color: dark ? "#94a3b8" : "#64748b",
          fontSize: 11,
          formatter: (v: number) => (chartMode === "return" ? `${v}%` : v >= 10000 ? `${(v / 10000).toFixed(1)}万` : `${v}`),
        },
      },
      series,
    };
  }, [result, chartMode, dark]);

  // 回撤深度曲线
  const ddOption = useMemo(() => {
    if (!result) return {};
    const dates = result.primary.curve.map((p) => p.date);
    return {
      tooltip: {
        trigger: "axis",
        confine: true,
        backgroundColor: dark ? "#0f172a" : "#ffffff",
        borderColor: dark ? "#334155" : "#e2e8f0",
        textStyle: { color: dark ? "#f8fafc" : "#0f172a", fontSize: 12 },
      },
      grid: { top: 18, right: 12, bottom: 26, left: 44 },
      xAxis: {
        type: "category",
        data: dates,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: dark ? "#94a3b8" : "#64748b", fontSize: 10 },
      },
      yAxis: {
        type: "value",
        max: 0,
        splitLine: { lineStyle: { color: dark ? "rgba(148,163,184,0.1)" : "rgba(15,23,42,0.06)" } },
        axisLabel: { color: dark ? "#94a3b8" : "#64748b", fontSize: 10, formatter: "{value}%" },
      },
      series: [
        {
          name: "主策略回撤",
          type: "line",
          showSymbol: false,
          data: result.primary.curve.map((p) => p.drawdown_pct),
          lineStyle: { width: 1.8, color: "#E11D48" },
          areaStyle: { color: "rgba(225,29,72,0.16)" },
        },
      ],
    };
  }, [result, dark]);

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            多产品历史回测实验室
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            拉取真实历史复权净值与日 K 线，对比定投、均线智能定投、一次性投入与再平衡策略表现
          </p>
        </div>
        <button
          onClick={handleRun}
          disabled={running}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-500/25 cursor-pointer disabled:opacity-60 w-full sm:w-fit active:scale-[0.98]"
        >
          {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
          {running ? "拉取历史数据并回测..." : "开始历史回测"}
        </button>
      </div>

      {/* 快捷模板栏 */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
        <span className="text-xs font-medium text-slate-400 shrink-0">快捷模板：</span>
        {PRESETS.map((p) => (
          <button
            key={p.name}
            onClick={() => setItems(p.items)}
            className="px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-indigo-400 transition-colors cursor-pointer"
          >
            {p.name}
          </button>
        ))}
        <button
          onClick={importMyPortfolio}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          导入我的当前持仓
        </button>
      </div>

      {/* 参数配置区（手机端可折叠，避免配置区占满两屏） */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 sm:gap-5">
        {/* 左侧：组合标的与权重 */}
        <MobileSection
          title="回测资产组合"
          summary={`已选 ${items.length} 只标的 · 权重合计 ${weightSum.toFixed(0)}%`}
          icon={<FlaskConical className="w-3.5 h-3.5 text-indigo-500" />}
          defaultOpen={true}
          breakpoint="xl"
          className="xl:col-span-6 glass-card rounded-3xl"
          bodyClassName="p-4 sm:p-5 space-y-4"
        >
          <div className="hidden xl:flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <FlaskConical className="w-4 h-4 text-indigo-500" />
              回测资产组合
            </h2>
            <span className="text-xs font-semibold tabular-nums text-slate-500">
              权重总计：{weightSum.toFixed(0)}%（自动归一化）
            </span>
          </div>

          {/* 检索添加标的 */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="搜索并添加任意基金/ETF/黄金/加密/A股到组合（如 159915、ETH、600519）..."
              value={searchQ}
              onChange={(e) => handleSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 outline-none focus:border-indigo-500"
            />
            {candidates.length > 0 && (
              <div className="absolute left-0 right-0 mt-1 max-h-48 overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl z-20 divide-y divide-slate-100 dark:divide-slate-800">
                {candidates.map((c) => (
                  <button
                    key={`${c.code}-${c.asset_type}`}
                    onClick={() => addCandidate(c)}
                    className="w-full px-3 py-2 text-left text-xs flex items-center justify-between hover:bg-indigo-50 dark:hover:bg-indigo-500/10 cursor-pointer"
                  >
                    <span>
                      <strong>{c.name}</strong> <span className="text-slate-400 font-mono">{c.code}</span>
                    </span>
                    <Plus className="w-3.5 h-3.5 text-indigo-500" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2">
            {items.map((row, idx) => {
              const meta = ASSET_TYPE_META[row.asset_type] || ASSET_TYPE_META.otc_fund;
              return (
                <div
                  key={`${row.code}-${idx}`}
                  className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-2.5 p-3 sm:p-2.5 rounded-2xl bg-slate-50/80 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800"
                >
                  <div className="flex items-center gap-2 min-w-0 flex-1">
                    <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${meta.bg}`}>
                      {meta.short}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate">{row.name}</div>
                      <div className="text-[10px] text-slate-400 font-mono">{row.code}</div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between sm:justify-end gap-2 pt-1.5 sm:pt-0 border-t sm:border-t-0 border-slate-200/60 dark:border-slate-800/70">
                    <div className="flex items-center gap-1 text-xs">
                      <span className="text-[10px] text-slate-400">占比</span>
                      <input
                        type="number"
                        min="1"
                        max="100"
                        value={row.weight}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, weight: parseFloat(e.target.value) || 0 } : x))
                          )
                        }
                        className="w-14 text-right rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 text-xs font-bold tabular-nums"
                      />
                      <span className="text-slate-400">%</span>
                    </div>
                    <div className="flex items-center gap-1 text-xs">
                      <span className="text-[10px] text-slate-400">费率</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={row.fee_rate}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, fee_rate: parseFloat(e.target.value) || 0 } : x))
                          )
                        }
                        className="w-14 text-right rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-1 text-xs tabular-nums"
                      />
                      <span className="text-slate-400">%</span>
                    </div>
                    <button
                      onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1.5 text-slate-400 hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </MobileSection>

        {/* 右侧：投资方式与再平衡参数（手机端默认折叠） */}
        <MobileSection
          title="投资方式与再平衡规则"
          summary={`${
            strategy === "dca" ? "定期定投" : strategy === "smart_dca" ? "均线智能定投" : "一次性投入"
          } · ${startDate} ~ ${endDate}`}
          icon={<Sparkles className="w-3.5 h-3.5 text-indigo-500" />}
          defaultOpen={false}
          breakpoint="xl"
          className="xl:col-span-6 glass-card rounded-3xl"
          bodyClassName="p-4 sm:p-5 space-y-4"
        >
          <h2 className="hidden xl:flex text-sm font-bold text-slate-900 dark:text-white items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-indigo-500" />
            投资方式与再平衡规则
          </h2>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">开始日期</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">结束日期</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">投资方式</label>
              <select
                value={strategy}
                onChange={(e) => setStrategy(e.target.value as "dca" | "smart_dca" | "lump_sum")}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none focus:border-indigo-500"
              >
                <option value="dca">定期定投 (DCA)</option>
                <option value="smart_dca">均线智能定投 (低估多投)</option>
                <option value="lump_sum">期初一次性投入</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">初始投入本金 (CNY)</label>
              <input
                type="number"
                step="1000"
                min="0"
                value={initialCapital}
                onChange={(e) => setInitialCapital(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 tabular-nums outline-none"
              />
            </div>
            {strategy !== "lump_sum" && (
              <>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">每期定投金额 (CNY)</label>
                  <input
                    type="number"
                    step="500"
                    min="0"
                    value={periodicAmount}
                    onChange={(e) => setPeriodicAmount(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 tabular-nums outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">定投频率</label>
                  <select
                    value={frequency}
                    onChange={(e) => setFrequency(e.target.value as "weekly" | "biweekly" | "monthly")}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none"
                  >
                    <option value="weekly">每周定投</option>
                    <option value="biweekly">每两周定投</option>
                    <option value="monthly">每月定投</option>
                  </select>
                </div>
              </>
            )}
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">再平衡调仓模式</label>
              <select
                value={rebalanceMode}
                onChange={(e) => setRebalanceMode(e.target.value as typeof rebalanceMode)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none"
              >
                <option value="none">不调仓（自然漂移）</option>
                <option value="monthly">月度再平衡</option>
                <option value="quarterly">季度再平衡</option>
                <option value="yearly">年度再平衡</option>
                <option value="threshold">阈值偏离再平衡</option>
              </select>
            </div>
            {rebalanceMode === "threshold" && (
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">偏离触发阈值 (±%)</label>
                <input
                  type="number"
                  step="1"
                  min="1"
                  max="50"
                  value={rebalanceThreshold}
                  onChange={(e) => setRebalanceThreshold(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 tabular-nums outline-none"
                />
              </div>
            )}
            {strategy === "smart_dca" && (
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">智能定投参考均线 (日)</label>
                <input
                  type="number"
                  step="10"
                  min="20"
                  max="360"
                  value={smartMaDays}
                  onChange={(e) => setSmartMaDays(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 tabular-nums outline-none"
                />
              </div>
            )}
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={compareStrategies}
              onChange={(e) => setCompareStrategies(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600"
            />
            <span>自动叠加对比「普通定投(不调仓)」「均线智能定投」「一次性投入」曲线</span>
          </label>
        </MobileSection>
      </div>

      {/* 回测结果可视化报告 */}
      {result && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <div className="flex flex-wrap items-center gap-2">
              <span>
                有效回测区间：<strong>{result.actual_start_date}</strong> 至 <strong>{result.actual_end_date}</strong>（共 {result.trading_days} 个交易日）
              </span>
              {result.cache_stats && result.cache_stats.length > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[11px] bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 font-medium">
                  本地缓存命中 {result.cache_stats.filter((c) => c.source === "local_cache").length}/{result.cache_stats.length}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3">
              <span className="font-semibold text-indigo-600 dark:text-indigo-400">{result.primary.label}</span>
              <button
                onClick={handleExportBacktest}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                导出回测 CSV
              </button>
            </div>
          </div>

          {/* 6 大量化核心 KPI */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3.5">
            {[
              {
                label: "累计收益率",
                val: fmtPct(result.primary.metrics.total_return_pct),
                sub: `净收益 ${fmtCNY(result.primary.metrics.total_profit)}`,
                highlight: result.primary.metrics.total_return_pct >= 0 ? "text-rose-600 dark:text-rose-400" : "text-emerald-600",
              },
              {
                label: "期末总资产",
                val: fmtCNY(result.primary.metrics.final_value, 0),
                sub: `总投入 ${fmtCNY(result.primary.metrics.total_invested, 0)}`,
              },
              {
                label: "年化 XIRR / CAGR",
                val: result.primary.metrics.xirr_pct != null ? fmtPct(result.primary.metrics.xirr_pct) : fmtPct(result.primary.metrics.cagr_pct),
                sub: `CAGR ${fmtPct(result.primary.metrics.cagr_pct)}`,
              },
              {
                label: "最大回撤",
                val: fmtPct(result.primary.metrics.max_drawdown_pct, false),
                sub: result.primary.metrics.max_drawdown_period,
                highlight: "text-rose-600 dark:text-rose-400",
              },
              {
                label: "夏普 / 卡玛比率",
                val: `${result.primary.metrics.sharpe_ratio.toFixed(2)} / ${result.primary.metrics.calmar_ratio.toFixed(2)}`,
                sub: `年化波动 ${result.primary.metrics.annual_volatility_pct}%`,
              },
              {
                label: "调仓次数 / 手续费",
                val: `${result.primary.metrics.rebalance_count} 次`,
                sub: `累计费 ${fmtCNY(result.primary.metrics.total_fees)}`,
              },
            ].map((k) => (
              <div key={k.label} className="glass-card rounded-2xl p-4">
                <div className="text-[11px] text-slate-400">{k.label}</div>
                <div className={`text-lg font-bold tabular-nums mt-1 ${k.highlight || "text-slate-900 dark:text-white"}`}>
                  {k.val}
                </div>
                <div className="text-[10px] text-slate-400 mt-1 truncate tabular-nums">{k.sub}</div>
              </div>
            ))}
          </div>

          {/* 收益曲线 + 回撤曲线 */}
          <MobileSection
            title="多策略历史收益对比曲线"
            summary="累计收益走势与历史回撤深度图"
            icon={<Sparkles className="w-3.5 h-3.5 text-indigo-500" />}
            defaultOpen={true}
            breakpoint="lg"
            className="glass-card rounded-3xl"
            bodyClassName="p-4 sm:p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="hidden lg:block text-sm font-bold text-slate-900 dark:text-white">多策略历史收益对比曲线</h3>
              <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs">
                <button
                  onClick={() => setChartMode("return")}
                  className={`px-3 py-1 rounded-lg font-medium cursor-pointer ${
                    chartMode === "return" ? "bg-white dark:bg-slate-900 text-indigo-600 shadow-xs" : "text-slate-500"
                  }`}
                >
                  累计收益率 (%)
                </button>
                <button
                  onClick={() => setChartMode("value")}
                  className={`px-3 py-1 rounded-lg font-medium cursor-pointer ${
                    chartMode === "value" ? "bg-white dark:bg-slate-900 text-indigo-600 shadow-xs" : "text-slate-500"
                  }`}
                >
                  总资产净值 (¥)
                </button>
              </div>
            </div>
            <EChartBox option={equityOption} height={300} />

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="text-xs font-semibold text-slate-500 mb-1">主策略历史回撤深度 (Underwater Drawdown)</div>
              <EChartBox option={ddOption} height={150} />
            </div>
          </MobileSection>

          {/* 多策略对比表 + 单标的贡献拆解 */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-5">
            <MobileSection
              title="投资方式横向量化对比"
              summary={`共 ${1 + result.comparisons.length} 套策略对比`}
              icon={<FlaskConical className="w-3.5 h-3.5 text-indigo-500" />}
              defaultOpen={false}
              breakpoint="lg"
              className="lg:col-span-7 glass-card rounded-3xl"
              bodyClassName="p-4 sm:p-5"
            >
              <h3 className="hidden lg:block text-sm font-bold text-slate-900 dark:text-white mb-3">投资方式横向量化对比</h3>
              {/* 手机端策略对比卡片 (< md) */}
              <div className="md:hidden space-y-2.5 text-xs tabular-nums">
                {[result.primary, ...result.comparisons].map((st, idx) => (
                  <div
                    key={st.label}
                    className={`p-3 rounded-2xl border space-y-2 ${
                      idx === 0
                        ? "bg-indigo-50/50 dark:bg-indigo-500/10 border-indigo-200/70 dark:border-indigo-500/25"
                        : "bg-slate-50/80 dark:bg-slate-900/60 border-slate-100 dark:border-slate-800"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 truncate">
                        <span
                          className="inline-block w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: STRATEGY_COLORS[idx % STRATEGY_COLORS.length] }}
                        />
                        {st.label}
                      </span>
                      <span className="font-bold text-indigo-600 dark:text-indigo-400 shrink-0">
                        {fmtPct(st.metrics.total_return_pct)}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11px]">
                      <div>
                        <span className="text-slate-400 block">期末/投入</span>
                        <strong className="text-slate-800 dark:text-slate-200">
                          {fmtCNY(st.metrics.final_value, 0)}
                        </strong>
                        <span className="text-[10px] text-slate-400 block">
                          投 {fmtCNY(st.metrics.total_invested, 0)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block">XIRR / 夏普</span>
                        <strong className="text-slate-800 dark:text-slate-200">
                          {st.metrics.xirr_pct != null ? fmtPct(st.metrics.xirr_pct) : "--"}
                        </strong>
                        <span className="text-[10px] text-slate-400 block">
                          夏普 {st.metrics.sharpe_ratio.toFixed(2)}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-400 block">最大回撤</span>
                        <strong className="text-rose-500">{fmtPct(st.metrics.max_drawdown_pct, false)}</strong>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-400">
                      <th className="pb-2 pr-2">策略方案</th>
                      <th className="pb-2 px-2 text-right">总投入</th>
                      <th className="pb-2 px-2 text-right">期末市值</th>
                      <th className="pb-2 px-2 text-right">累计收益</th>
                      <th className="pb-2 px-2 text-right">XIRR</th>
                      <th className="pb-2 px-2 text-right">最大回撤</th>
                      <th className="pb-2 pl-2 text-right">夏普</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100/80 dark:divide-slate-800/70 tabular-nums">
                    {[result.primary, ...result.comparisons].map((st, idx) => (
                      <tr key={st.label} className={idx === 0 ? "bg-indigo-50/40 dark:bg-indigo-500/5 font-semibold" : ""}>
                        <td className="py-2.5 pr-2">
                          <span
                            className="inline-block w-2 h-2 rounded-full mr-1.5"
                            style={{ backgroundColor: STRATEGY_COLORS[idx % STRATEGY_COLORS.length] }}
                          />
                          {st.label}
                        </td>
                        <td className="py-2.5 px-2 text-right">{fmtCNY(st.metrics.total_invested, 0)}</td>
                        <td className="py-2.5 px-2 text-right">{fmtCNY(st.metrics.final_value, 0)}</td>
                        <td className="py-2.5 px-2 text-right">{fmtPct(st.metrics.total_return_pct)}</td>
                        <td className="py-2.5 px-2 text-right">
                          {st.metrics.xirr_pct != null ? fmtPct(st.metrics.xirr_pct) : "--"}
                        </td>
                        <td className="py-2.5 px-2 text-right text-rose-500">{fmtPct(st.metrics.max_drawdown_pct, false)}</td>
                        <td className="py-2.5 pl-2 text-right">{st.metrics.sharpe_ratio.toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </MobileSection>

            <MobileSection
              title="各产品区间贡献拆解"
              summary={`共 ${result.primary.breakdown.length} 只标的期末占比与涨跌`}
              icon={<Sparkles className="w-3.5 h-3.5 text-emerald-500" />}
              defaultOpen={false}
              breakpoint="lg"
              className="lg:col-span-5 glass-card rounded-3xl"
              bodyClassName="p-4 sm:p-5 overflow-x-auto"
            >
              <h3 className="hidden lg:block text-sm font-bold text-slate-900 dark:text-white mb-3">各产品区间贡献拆解</h3>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-400">
                    <th className="pb-2 pr-2">产品</th>
                    <th className="pb-2 px-2 text-right">目标 → 期末占比</th>
                    <th className="pb-2 pl-2 text-right">标的区间涨跌</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100/80 dark:divide-slate-800/70 tabular-nums">
                  {result.primary.breakdown.map((b) => (
                    <tr key={b.code}>
                      <td className="py-2.5 pr-2">
                        <div className="font-semibold">{b.name}</div>
                        <div className="text-[10px] text-slate-400 font-mono">{b.code}</div>
                      </td>
                      <td className="py-2.5 px-2 text-right">
                        {b.target_weight.toFixed(1)}% → <strong>{b.end_weight.toFixed(1)}%</strong>
                      </td>
                      <td className="py-2.5 pl-2 text-right font-semibold">
                        {fmtPct(b.asset_period_return_pct)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </MobileSection>
          </div>
        </div>
      )}
    </div>
  );
}
