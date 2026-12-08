"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Scale,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Plus,
  Save,
  BellRing,
  FolderKanban,
  Layers,
  Pencil,
  Droplets,
} from "lucide-react";
import { api } from "@/lib/api";
import type {
  Asset,
  AssetGroup,
  MonitorRuleType,
  RebalancePlan,
  RebalanceRule,
} from "@/lib/types";
import { ASSET_TYPE_META, fmtCNY, fmtPct, fmtShares, getShareUnit } from "@/lib/format";
import { useAppTheme } from "@/components/ThemeProvider";
import { MonitorRuleModal } from "@/components/MonitorRuleModal";
import { GroupedRuleList } from "@/components/GroupedRuleList";
import { AssetGroupModal } from "@/components/AssetGroupModal";
import { MobileSection } from "@/components/MobileSection";

export default function RebalancePage() {
  const { toast } = useAppTheme();
  const [assets, setAssets] = useState<Asset[]>([]);
  const [groups, setGroups] = useState<AssetGroup[]>([]);
  const [useGroups, setUseGroups] = useState(true);
  const [includeDrip, setIncludeDrip] = useState(true);
  const [addingDripId, setAddingDripId] = useState<number | null>(null);
  const [weights, setWeights] = useState<Record<number, number>>({});
  const [groupWeights, setGroupWeights] = useState<Record<number, number>>({});
  const [mode, setMode] = useState<"cashflow" | "full">("cashflow");
  const [cashAmount, setCashAmount] = useState("5000");
  const [plan, setPlan] = useState<RebalancePlan | null>(null);
  const [rules, setRules] = useState<RebalanceRule[]>([]);
  const [savingWeights, setSavingWeights] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [checkingRuleId, setCheckingRuleId] = useState<number | null>(null);

  // 合并同品种弹窗
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<AssetGroup | null>(null);

  // 规则新建/编辑弹窗
  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [ruleModalDefaultType, setRuleModalDefaultType] = useState<MonitorRuleType | undefined>(
    "weight_deviation"
  );
  const [editingRule, setEditingRule] = useState<RebalanceRule | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [assetList, groupList, ruleList] = await Promise.all([
        api.listAssets("all", "all"),
        api.listGroups(),
        api.listRules(),
      ]);
      setAssets(assetList);
      setGroups(groupList);
      setRules(ruleList);

      const wMap: Record<number, number> = {};
      for (const a of assetList) {
        if (a.is_holding || a.target_weight > 0 || a.market_value > 0) {
          wMap[a.id] = a.target_weight || 0;
        }
      }
      setWeights(wMap);

      const gwMap: Record<number, number> = {};
      for (const g of groupList) {
        gwMap[g.id] = g.target_weight || 0;
      }
      setGroupWeights(gwMap);
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "加载调仓数据失败", "error");
    }
  }, [toast]);

  const recalc = useCallback(
    async (m: "cashflow" | "full", cash: number, mergeGroups: boolean, withDrip: boolean) => {
      try {
        const res = await api.calculateRebalance({
          mode: m,
          cash_amount: cash,
          use_groups: mergeGroups,
          include_drip_budget: withDrip,
        });
        setPlan(res);
      } catch (err: unknown) {
        toast(err instanceof Error ? err.message : "测算调仓方案失败", "error");
      }
    },
    [toast]
  );

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    recalc(mode, parseFloat(cashAmount) || 0, useGroups, includeDrip);
  }, [mode, cashAmount, useGroups, includeDrip, assets.length, groups.length, recalc]);

  // 已被合并品种纳管的资产 ID（用于合并模式下隐藏重复单品、汇总计算权重）
  const groupedAssetIds = useMemo(() => {
    const s = new Set<number>();
    if (useGroups && groups.length > 0) {
      for (const g of groups) {
        for (const id of g.asset_ids || []) s.add(id);
      }
    }
    return s;
  }, [groups, useGroups]);

  const visibleGroups = useMemo(() => {
    if (!useGroups) return [];
    return groups.filter((g) => g.member_count > 0 && (g.market_value > 0 || g.target_weight > 0));
  }, [groups, useGroups]);

  const plannedAssets = useMemo(
    () =>
      assets.filter(
        (a) =>
          !groupedAssetIds.has(a.id) &&
          (a.is_holding || a.target_weight > 0 || a.market_value > 0)
      ),
    [assets, groupedAssetIds]
  );

  const totalPendingDrip = useMemo(() => {
    const groupDrip = visibleGroups.reduce((acc, g) => acc + (g.pending_drip_total || 0), 0);
    const singleDrip = plannedAssets.reduce((acc, a) => acc + (a.pending_drip_total || 0), 0);
    return groupDrip + singleDrip;
  }, [visibleGroups, plannedAssets]);

  const totalPortfolioMv = useMemo(() => {
    const groupMv = visibleGroups.reduce(
      (acc, g) => acc + (g.market_value || 0) + (includeDrip ? g.pending_drip_total || 0 : 0),
      0
    );
    const singleMv = plannedAssets.reduce(
      (acc, a) => acc + (a.market_value || 0) + (includeDrip ? a.pending_drip_total || 0 : 0),
      0
    );
    return groupMv + singleMv;
  }, [visibleGroups, plannedAssets, includeDrip]);

  const weightSum = useMemo(() => {
    const gSum = visibleGroups.reduce((acc, g) => acc + (Number(groupWeights[g.id]) || 0), 0);
    const aSum = plannedAssets.reduce((acc, a) => acc + (Number(weights[a.id]) || 0), 0);
    return gSum + aSum;
  }, [visibleGroups, plannedAssets, groupWeights, weights]);

  const handleSaveWeights = async () => {
    setSavingWeights(true);
    try {
      const assetWeightsPayload: Record<number, number> = {};
      for (const a of plannedAssets) {
        assetWeightsPayload[a.id] = Number(weights[a.id]) || 0;
      }
      const groupWeightsPayload: Record<number, number> = {};
      for (const g of visibleGroups) {
        groupWeightsPayload[g.id] = Number(groupWeights[g.id]) || 0;
      }
      await api.saveTargetWeights(assetWeightsPayload, groupWeightsPayload);
      toast("目标配比已保存并重新测算调仓方案", "success");
      await loadAll();
      await recalc(mode, parseFloat(cashAmount) || 0, useGroups, includeDrip);
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "保存权重失败", "error");
    } finally {
      setSavingWeights(false);
    }
  };

  const handleAddDripBudget = async (assetId: number, amount: number) => {
    if (!assetId || amount <= 0) return;
    setAddingDripId(assetId);
    try {
      const updated = await api.addDripBudget(assetId, Number(amount.toFixed(2)));
      toast(
        `已将 ${fmtCNY(amount)} 计入「${updated.name}」的待滴灌预算（当前总待滴灌 ${fmtCNY(updated.pending_drip_total ?? 0)}）`,
        "success"
      );
      await loadAll();
      await recalc(mode, parseFloat(cashAmount) || 0, useGroups, includeDrip);
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "计入待滴灌失败", "error");
    } finally {
      setAddingDripId(null);
    }
  };

  const handleExecutePlan = async () => {
    if (!plan) return;
    const actionable = plan.actions.filter((a) => a.action !== "hold" && a.trade_amount > 0);
    if (actionable.length === 0) {
      toast("当前无需执行的调仓操作", "info");
      return;
    }
    const groupHints = actionable
      .filter((a) => a.item_type === "group" && a.recommended_member_name)
      .map((a) => `· ${a.name} → 记入 ${a.recommended_member_name}`)
      .join("\n");
    const confirmText = groupHints
      ? `确定将这 ${actionable.length} 笔调仓建议一键记入交易流水吗？\n\n其中合并品种将自动记入推荐标的：\n${groupHints}`
      : `确定将这 ${actionable.length} 笔调仓建议一键记入交易流水吗？`;
    if (!window.confirm(confirmText)) return;

    setExecuting(true);
    try {
      const res = await api.executeRebalance({
        items: actionable.map((a) => ({
          asset_id: a.asset_id,
          action: a.action,
          trade_amount: a.trade_amount,
          estimated_fee: a.estimated_fee,
          price_cny: a.price_cny,
        })),
        note: mode === "cashflow" ? "增量定投再平衡执行" : "存量卖高买低再平衡执行",
      });
      toast(`已生成 ${res.executed} 笔调仓流水，仓位已回归目标比例`, "success");
      await loadAll();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "执行失败", "error");
    } finally {
      setExecuting(false);
    }
  };

  const handleEvaluateRules = async () => {
    setEvaluating(true);
    try {
      const res = await api.evaluateRules(true);
      toast(
        res.triggered_count > 0
          ? `巡检完成：触发 ${res.triggered_count} 条规则提醒并已同步推送至启用的 Webhook`
          : "巡检完成：当前未触发任何调仓或风控告警",
        res.triggered_count > 0 ? "info" : "success"
      );
      await loadAll();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "巡检失败", "error");
    } finally {
      setEvaluating(false);
    }
  };

  const handleEvaluateOne = async (ruleId: number) => {
    setCheckingRuleId(ruleId);
    try {
      const res = await api.evaluateRules(true, ruleId);
      toast(
        res.triggered_count > 0
          ? "该规则已满足条件，已触发告警并尝试推送至 Webhook"
          : "当前市场数据尚未达到该规则的触发阈值",
        res.triggered_count > 0 ? "success" : "info"
      );
      await loadAll();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "检测失败", "error");
    } finally {
      setCheckingRuleId(null);
    }
  };

  const toggleRule = async (r: RebalanceRule) => {
    try {
      await api.updateRule(r.id, { enabled: !r.enabled });
      await loadAll();
    } catch {
      // ignore
    }
  };

  const removeRule = async (id: number) => {
    try {
      await api.deleteRule(id);
      toast("规则已删除", "info");
      await loadAll();
    } catch {
      // ignore
    }
  };

  const openCreateRule = (rt?: MonitorRuleType) => {
    setEditingRule(null);
    setRuleModalDefaultType(rt || "weight_deviation");
    setRuleModalOpen(true);
  };

  const openEditRule = (r: RebalanceRule) => {
    setEditingRule(r);
    setRuleModalDefaultType(r.rule_type);
    setRuleModalOpen(true);
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            智能调仓与规则引擎
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            支持将同品种的多只限购基金合并计算仓位偏离，并为不同波动特征的产品定制差异化调仓与风控规则
          </p>
        </div>
        <button
          onClick={handleEvaluateRules}
          disabled={evaluating}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-500/20 cursor-pointer disabled:opacity-60 w-full sm:w-fit active:scale-[0.98]"
        >
          <BellRing className={`w-3.5 h-3.5 ${evaluating ? "animate-bounce" : ""}`} />
          {evaluating ? "规则巡检中..." : "立即巡检规则并推送提醒"}
        </button>
      </div>

      {/* 上半部分：目标权重编辑（支持合并同品种） + 调仓方案测算 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 sm:gap-5">
        {/* 左侧：目标资产配比规划（手机端默认折叠，需要调整配比时点开） */}
        <MobileSection
          title="目标资产配比规划"
          summary={`合计 ${weightSum.toFixed(1)}% · ${
            visibleGroups.length > 0 ? `${visibleGroups.length} 合并组 + ` : ""
          }${plannedAssets.length} 单品${totalPendingDrip > 0 ? ` · 待滴灌 ${fmtCNY(totalPendingDrip, 0)}` : ""}`}
          icon={<Scale className="w-3.5 h-3.5 text-indigo-500" />}
          badge={
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                Math.abs(weightSum - 100) < 0.1
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                  : "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
              }`}
            >
              {weightSum.toFixed(0)}%
            </span>
          }
          defaultOpen={false}
          breakpoint="xl"
          className="xl:col-span-5 glass-card rounded-3xl"
          bodyClassName="p-4 sm:p-5 space-y-4"
        >
          <div className="hidden xl:flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Scale className="w-4 h-4 text-indigo-500" />
                目标资产配比规划
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                同品种基金可合并为一个整体仓位，按仓位相加计算偏离
              </p>
            </div>
            <span
              className={`px-2.5 py-1 rounded-full text-xs font-bold tabular-nums shrink-0 ${
                Math.abs(weightSum - 100) < 0.1
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                  : "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
              }`}
            >
              合计 {weightSum.toFixed(1)}%
            </span>
          </div>

          {/* 合并同品种 & 待滴灌预算工具条 */}
          <div className="space-y-2 p-2.5 rounded-2xl bg-indigo-50/60 dark:bg-indigo-500/10 border border-indigo-100/80 dark:border-indigo-500/20">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-indigo-900 dark:text-indigo-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useGroups}
                  onChange={(e) => setUseGroups(e.target.checked)}
                  className="rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
                />
                <Layers className="w-3.5 h-3.5 text-indigo-500" />
                <span>合并同品种仓位计算</span>
                {groups.length > 0 && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300">
                    {groups.length} 组
                  </span>
                )}
              </label>
              <button
                type="button"
                onClick={() => {
                  setEditingGroup(null);
                  setGroupModalOpen(true);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-500/30 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/60 dark:hover:bg-indigo-500/20 cursor-pointer"
              >
                <FolderKanban className="w-3 h-3" />
                + 合并同品种
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-indigo-100/80 dark:border-indigo-500/20">
              <label
                className="inline-flex items-center gap-2 text-xs font-semibold text-sky-900 dark:text-sky-200 cursor-pointer"
                title="将满额/满期暂停定投计划的剩余待买金额与手动预留预算计入有效仓位，防止 QDII 限购滴灌期仓位比例失真"
              >
                <input
                  type="checkbox"
                  checked={includeDrip}
                  onChange={(e) => setIncludeDrip(e.target.checked)}
                  className="rounded border-sky-300 text-sky-600 focus:ring-sky-500"
                />
                <Droplets className="w-3.5 h-3.5 text-sky-500" />
                <span>计入待滴灌预算（防 QDII 限购失真）</span>
              </label>
              {totalPendingDrip > 0 && (
                <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold bg-sky-100 dark:bg-sky-500/25 text-sky-700 dark:text-sky-300 tabular-nums">
                  待滴灌 {fmtCNY(totalPendingDrip, 0)}
                </span>
              )}
            </div>
          </div>

          <div className="space-y-2.5">
            {/* 合并品种卡片 */}
            {visibleGroups.map((g) => {
              const wVal = groupWeights[g.id] ?? 0;
              const dripAmt = g.pending_drip_total || 0;
              const itemVal = (g.market_value || 0) + (includeDrip ? dripAmt : 0);
              const actualW = totalPortfolioMv > 0 ? (itemVal / totalPortfolioMv) * 100 : g.actual_weight;
              const dev = actualW - wVal;
              return (
                <div
                  key={`grp-${g.id}`}
                  className="p-3 rounded-2xl bg-indigo-50/40 dark:bg-indigo-500/10 border border-indigo-200/70 dark:border-indigo-500/25 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: g.color || "#4F46E5" }}
                      />
                      <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-indigo-100 dark:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 shrink-0">
                        合并 {g.member_count} 只
                      </span>
                      <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {g.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingGroup(g);
                          setGroupModalOpen(true);
                        }}
                        className="p-1 rounded-md text-slate-400 hover:text-indigo-600 cursor-pointer shrink-0"
                        title="编辑此合并品种包含的产品"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <input
                        type="number"
                        step="1"
                        min="0"
                        max="100"
                        aria-label={`${g.name}目标仓位`}
                        value={wVal}
                        onChange={(e) =>
                          setGroupWeights((prev) => ({
                            ...prev,
                            [g.id]: parseFloat(e.target.value) || 0,
                          }))
                        }
                        className="w-16 text-right rounded-lg border border-indigo-200 dark:border-indigo-500/40 bg-white dark:bg-slate-950 px-2 py-1 text-xs font-bold tabular-nums outline-none focus:border-indigo-500"
                      />
                      <span className="text-xs text-slate-400">%</span>
                    </div>
                  </div>

                  {/* 成员仓位相加明细 */}
                  <div className="flex flex-wrap gap-1">
                    {g.members.map((m) => {
                      const mVal = (m.market_value || 0) + (includeDrip ? m.pending_drip_total || 0 : 0);
                      const mw = totalPortfolioMv > 0 ? (mVal / totalPortfolioMv) * 100 : 0;
                      return (
                        <span
                          key={m.id}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] bg-white/85 dark:bg-slate-900/80 border border-indigo-100 dark:border-slate-800 text-slate-600 dark:text-slate-300 tabular-nums"
                        >
                          <span className="max-w-[130px] truncate">{m.name}</span>
                          <span className="text-indigo-600 dark:text-indigo-300 font-semibold">
                            {mw.toFixed(1)}%
                          </span>
                        </span>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    <span>
                      {includeDrip && dripAmt > 0 ? (
                        <>
                          有效占比：<strong className="text-sky-700 dark:text-sky-300">{actualW.toFixed(1)}%</strong>{" "}
                          (实盘 {fmtCNY(g.market_value, 0)} + 待滴灌 {fmtCNY(dripAmt, 0)})
                        </>
                      ) : (
                        <>
                          合并实际：<strong className="text-slate-800 dark:text-slate-200">{actualW.toFixed(1)}%</strong> ({fmtCNY(g.market_value, 0)})
                        </>
                      )}
                    </span>
                    <span
                      className={
                        Math.abs(dev) >= 5
                          ? "text-amber-600 dark:text-amber-400 font-semibold"
                          : ""
                      }
                    >
                      偏离 {fmtPct(dev, true, 1)}
                    </span>
                  </div>
                </div>
              );
            })}

            {/* 独立单品卡片 */}
            {plannedAssets.map((a) => {
              const meta = ASSET_TYPE_META[a.asset_type];
              const wVal = weights[a.id] ?? 0;
              const dripAmt = a.pending_drip_total || 0;
              const itemVal = (a.market_value || 0) + (includeDrip ? dripAmt : 0);
              const actualW = totalPortfolioMv > 0 ? (itemVal / totalPortfolioMv) * 100 : a.actual_weight;
              const dev = actualW - wVal;
              return (
                <div
                  key={a.id}
                  className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-2">
                      <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${meta.bg}`}>
                        {meta.short}
                      </span>
                      <span className="text-xs font-semibold truncate">{a.name}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <input
                        type="number"
                        step="1"
                        min="0"
                        max="100"
                        value={wVal}
                        onChange={(e) =>
                          setWeights((prev) => ({ ...prev, [a.id]: parseFloat(e.target.value) || 0 }))
                        }
                        className="w-16 text-right rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs font-bold tabular-nums outline-none focus:border-indigo-500"
                      />
                      <span className="text-xs text-slate-400">%</span>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                    <span>
                      {includeDrip && dripAmt > 0 ? (
                        <>
                          有效占比：<strong className="text-sky-600 dark:text-sky-300">{actualW.toFixed(1)}%</strong>{" "}
                          (实盘 {fmtCNY(a.market_value, 0)} + 待滴灌 {fmtCNY(dripAmt, 0)})
                        </>
                      ) : (
                        <>当前实际：{actualW.toFixed(1)}% ({fmtCNY(a.market_value, 0)})</>
                      )}
                    </span>
                    <span
                      className={
                        Math.abs(dev) >= 5
                          ? "text-amber-600 dark:text-amber-400 font-semibold"
                          : ""
                      }
                    >
                      偏离 {fmtPct(dev, true, 1)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <button
            onClick={handleSaveWeights}
            disabled={savingWeights}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-2xl text-xs font-semibold bg-slate-900 dark:bg-indigo-600 text-white hover:opacity-90 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {savingWeights ? "保存中..." : "保存目标配比并更新测算"}
          </button>
        </MobileSection>

        {/* 右侧：调仓执行方案测算器（手机端默认展开且可折叠） */}
        <MobileSection
          title="调仓建议单测算"
          summary={`${mode === "cashflow" ? `增量定投 ¥${cashAmount || 0}` : "存量卖高买低"} · ${
            (plan?.actions || []).filter((a) => a.action !== "hold").length
          } 笔操作建议`}
          icon={<Sparkles className="w-3.5 h-3.5 text-indigo-500" />}
          defaultOpen={true}
          breakpoint="xl"
          className="xl:col-span-7 glass-card rounded-3xl"
          bodyClassName="p-4 sm:p-5 flex flex-col justify-between gap-4"
        >
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="hidden xl:block">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-indigo-500" />
                  调仓建议单测算
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  {plan?.use_groups
                    ? "已按合并品种汇总仓位计算偏离，并自动推荐组内最优执行基金"
                    : "自动考虑基金单日限购额度、场内溢价风险与交易手续费"}
                </p>
              </div>
              <div className="grid grid-cols-2 sm:flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-2xl w-full sm:w-fit shrink-0">
                <button
                  onClick={() => setMode("cashflow")}
                  className={`px-3 py-2 sm:py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    mode === "cashflow"
                      ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs"
                      : "text-slate-500"
                  }`}
                >
                  增量定投法（免卖出）
                </button>
                <button
                  onClick={() => setMode("full")}
                  className={`px-3 py-2 sm:py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    mode === "full"
                      ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs"
                      : "text-slate-500"
                  }`}
                >
                  存量卖高买低
                </button>
              </div>
            </div>

            {mode === "cashflow" && (
              <div className="flex flex-wrap items-center gap-3 p-3.5 rounded-2xl bg-indigo-50/60 dark:bg-indigo-500/10 border border-indigo-100 dark:border-indigo-500/20">
                <span className="text-xs font-medium text-indigo-900 dark:text-indigo-200">
                  本期计划追加定投资金 (CNY)：
                </span>
                <input
                  type="number"
                  step="500"
                  min="100"
                  value={cashAmount}
                  onChange={(e) => setCashAmount(e.target.value)}
                  className="w-32 rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm font-bold tabular-nums outline-none focus:border-indigo-500"
                />
                <span className="text-[11px] text-indigo-600/80 dark:text-indigo-300/80 ml-auto">
                  优先买入低配资产，零赎回费
                </span>
              </div>
            )}

            {plan && plan.warnings.length > 0 && (
              <div className="rounded-2xl bg-amber-50/80 dark:bg-amber-500/10 border border-amber-200/70 dark:border-amber-500/25 p-3 space-y-1">
                {plan.warnings.map((w, idx) => (
                  <div key={idx} className="flex items-start gap-2 text-xs text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {/* 手机端调仓建议单卡片列表 (< md) */}
            <div className="md:hidden space-y-2.5">
              {(plan?.actions || []).map((act) => {
                const isGroup = act.item_type === "group";
                return (
                  <div
                    key={isGroup ? `m-g-${act.group_id}` : `m-a-${act.asset_id}`}
                    className="p-3.5 rounded-2xl bg-slate-50/85 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800 space-y-2.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {isGroup && (
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: act.color || "#4F46E5" }}
                            />
                          )}
                          <span className="font-bold text-slate-900 dark:text-white">{act.name}</span>
                          {isGroup && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                              {act.code}
                            </span>
                          )}
                        </div>
                        {!isGroup && (
                          <div className="text-[11px] text-slate-400 font-mono mt-0.5">{act.code}</div>
                        )}
                      </div>
                      <div className="shrink-0">
                        {act.action === "buy" && (
                          <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                            买入补配
                          </span>
                        )}
                        {act.action === "sell" && (
                          <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                            卖出止盈
                          </span>
                        )}
                        {act.action === "hold" && (
                          <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] bg-slate-100 text-slate-500 dark:bg-slate-800">
                            持有不动
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 rounded-xl bg-white/85 dark:bg-slate-950/60 border border-slate-200/50 dark:border-slate-800/70 p-2.5 tabular-nums">
                      <div>
                        <div className="text-[10px] text-slate-400">当前 → 目标</div>
                        <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5">
                          {act.current_weight.toFixed(1)}% → {act.target_weight.toFixed(1)}%
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400">建议金额</div>
                        <div className="font-bold text-slate-900 dark:text-white mt-0.5">
                          {act.trade_amount > 0 ? fmtCNY(act.trade_amount) : "--"}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] text-slate-400">调后占比</div>
                        <div className="font-bold text-indigo-600 dark:text-indigo-400 mt-0.5">
                          {act.post_weight.toFixed(1)}%
                        </div>
                      </div>
                    </div>

                    {act.trade_amount > 0 && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        约 {fmtShares(act.estimated_shares, act.asset_type === "group" ? "otc_fund" : act.asset_type)}{" "}
                        {getShareUnit(act.asset_type === "group" ? "otc_fund" : act.asset_type, act.code)} · 预估费{" "}
                        {fmtCNY(act.estimated_fee)}
                        {act.action === "buy" && act.estimated_drip_days ? (
                          <span className="text-amber-600 dark:text-amber-400 ml-1.5">
                            (需分 {act.estimated_drip_days} 天滴灌)
                          </span>
                        ) : null}
                      </div>
                    )}

                    {plan?.include_drip_budget && (act.pending_drip_amount ?? 0) > 0 && (
                      <div className="text-[11px] text-sky-600 dark:text-sky-400 tabular-nums">
                        已含待滴灌预算 {fmtCNY(act.pending_drip_amount, 0)}
                      </div>
                    )}

                    {isGroup && act.action !== "hold" && act.recommended_member_name && (
                      <div className="text-[11px] text-indigo-600 dark:text-indigo-300">
                        推荐执行：{act.recommended_member_name}
                      </div>
                    )}

                    {act.risk_note && (
                      <div className="text-[11px] text-rose-500">{act.risk_note}</div>
                    )}

                    {act.action === "buy" && act.trade_amount > 0 && act.asset_id > 0 && (
                      <button
                        type="button"
                        disabled={addingDripId === act.asset_id}
                        onClick={() => handleAddDripBudget(act.asset_id, act.trade_amount)}
                        className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-semibold bg-sky-50 hover:bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/30 cursor-pointer disabled:opacity-50"
                      >
                        <Droplets className="w-3.5 h-3.5" />
                        {addingDripId === act.asset_id ? "记入中..." : "+ 将此金额计入待滴灌预算"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 whitespace-nowrap">
                    <th className="pb-2.5 pr-2">标的 / 合并品种</th>
                    <th className="pb-2.5 px-2 text-right">当前 → 目标</th>
                    <th className="pb-2.5 px-2 text-center">建议动作</th>
                    <th className="pb-2.5 px-2 text-right">调仓金额 / 预估费</th>
                    <th className="pb-2.5 pl-2 text-right">调后占比</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100/80 dark:divide-slate-800/70">
                  {(plan?.actions || []).map((act) => {
                    const isGroup = act.item_type === "group";
                    return (
                      <tr key={isGroup ? `g-${act.group_id}` : `a-${act.asset_id}`}>
                        <td className="py-3 pr-2">
                          <div className="flex items-center gap-1.5">
                            {isGroup && (
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: act.color || "#4F46E5" }}
                              />
                            )}
                            <span className="font-semibold text-slate-800 dark:text-slate-100">
                              {act.name}
                            </span>
                            {isGroup && (
                              <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                                {act.code}
                              </span>
                            )}
                            {plan?.include_drip_budget && (act.pending_drip_amount ?? 0) > 0 && (
                              <span
                                className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-sky-50 dark:bg-sky-500/15 text-sky-600 dark:text-sky-300 tabular-nums"
                                title="已计入当前标的的满额暂停计划剩余金额或手动预留预算"
                              >
                                含待滴灌 {fmtCNY(act.pending_drip_amount, 0)}
                              </span>
                            )}
                          </div>
                          {!isGroup && (
                            <div className="text-[11px] text-slate-400 font-mono">{act.code}</div>
                          )}
                          {isGroup && act.members && act.members.length > 0 && (
                            <div className="text-[10px] text-slate-400 mt-0.5">
                              {act.members.map((m) => `${m.name} ${m.actual_weight.toFixed(1)}%`).join(" + ")}
                            </div>
                          )}
                          {isGroup && act.action !== "hold" && act.recommended_member_name && (
                            <div className="text-[10px] text-indigo-600 dark:text-indigo-300 mt-0.5">
                              推荐执行：{act.recommended_member_name}
                            </div>
                          )}
                          {act.risk_note && (
                            <div className="text-[10px] text-rose-500 mt-0.5">{act.risk_note}</div>
                          )}
                        </td>
                        <td className="py-3 px-2 text-right tabular-nums whitespace-nowrap">
                          <span>{act.current_weight.toFixed(1)}%</span>
                          <span className="text-slate-400 mx-1">→</span>
                          <span className="font-semibold">{act.target_weight.toFixed(1)}%</span>
                        </td>
                        <td className="py-3 px-2 text-center whitespace-nowrap">
                          {act.action === "buy" && (
                            <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                              买入补配
                            </span>
                          )}
                          {act.action === "sell" && (
                            <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                              卖出止盈
                            </span>
                          )}
                          {act.action === "hold" && (
                            <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] bg-slate-100 text-slate-500 dark:bg-slate-800">
                              持有不动
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-2 text-right tabular-nums">
                          <div className="font-bold text-slate-900 dark:text-white">
                            {act.trade_amount > 0 ? fmtCNY(act.trade_amount) : "--"}
                          </div>
                          {act.trade_amount > 0 && (
                            <div className="text-[10px] text-slate-400">
                              约 {fmtShares(act.estimated_shares, act.asset_type === "group" ? "otc_fund" : act.asset_type)}{" "}
                              {getShareUnit(act.asset_type === "group" ? "otc_fund" : act.asset_type, act.code)} · 费{" "}
                              {fmtCNY(act.estimated_fee)}
                            </div>
                          )}
                          {act.action === "buy" && act.trade_amount > 0 && act.estimated_drip_days && (
                            <div className="text-[10px] text-amber-600 dark:text-amber-400 mt-0.5">
                              预计需分 {act.estimated_drip_days} 个交易日滴灌
                            </div>
                          )}
                          {act.action === "buy" && act.trade_amount > 0 && act.asset_id > 0 && (
                            <button
                              type="button"
                              disabled={addingDripId === act.asset_id}
                              onClick={() => handleAddDripBudget(act.asset_id, act.trade_amount)}
                              className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-sky-50 hover:bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:hover:bg-sky-500/25 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/30 cursor-pointer disabled:opacity-50"
                              title={
                                isGroup && act.recommended_member_name
                                  ? `将本次建议买入金额计入「${act.recommended_member_name}」的待滴灌预算（不立即生成流水，待后续分批买入时自动抵扣）`
                                  : "将本次建议买入金额计入该产品的待滴灌预算（不立即生成流水，待后续分批买入时自动抵扣）"
                              }
                            >
                              <Droplets className="w-2.5 h-2.5" />
                              {addingDripId === act.asset_id ? "记入中..." : "+ 计入待滴灌"}
                            </button>
                          )}
                        </td>
                        <td className="py-3 pl-2 text-right font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                          {act.post_weight.toFixed(1)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div className="text-xs text-slate-500 tabular-nums">
              {plan?.include_drip_budget && (plan?.total_pending_drip ?? 0) > 0 ? (
                <>
                  调后有效总资产 <strong>{fmtCNY(plan?.post_total_value)}</strong>
                  <span className="text-[11px] text-sky-600 dark:text-sky-400 ml-1">
                    (含待滴灌 {fmtCNY(plan?.total_pending_drip, 0)})
                  </span>
                </>
              ) : (
                <>
                  调后总市值 <strong>{fmtCNY(plan?.post_total_value)}</strong>
                </>
              )}{" "}
              · 预计总手续费{" "}
              <strong className="text-amber-600 dark:text-amber-400">{fmtCNY(plan?.estimated_total_fee)}</strong>
            </div>
            <button
              onClick={handleExecutePlan}
              disabled={executing}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs cursor-pointer disabled:opacity-50 active:scale-[0.98]"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {executing ? "记账中..." : "按此方案一键记入流水"}
            </button>
          </div>
        </MobileSection>
      </div>

      {/* 下半部分：按大类分组展示的调仓与监控提醒规则（手机端默认折叠） */}
      <MobileSection
        title="调仓与监控提醒规则"
        summary={`共 ${rules.length} 条规则 · ${rules.filter((r) => r.enabled).length} 条启用`}
        icon={<BellRing className="w-3.5 h-3.5 text-amber-500" />}
        badge={
          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
            {rules.length}
          </span>
        }
        defaultOpen={false}
        breakpoint="lg"
        className="glass-card rounded-3xl"
        bodyClassName="p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="hidden lg:block">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              调仓与监控提醒规则（共 {rules.length} 条）
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              按规则大类自动归组展示（仅显示已创建规则的分类）；支持按单个产品、多个产品或合并品种分别定制阈值
            </p>
          </div>
          <button
            onClick={() => openCreateRule("weight_deviation")}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 dark:bg-indigo-600 text-white cursor-pointer w-full sm:w-fit"
          >
            <Plus className="w-3.5 h-3.5" />
            新增规则
          </button>
        </div>

        <GroupedRuleList
          rules={rules}
          checkingRuleId={checkingRuleId}
          onEvaluateOne={handleEvaluateOne}
          onToggleRule={toggleRule}
          onDeleteRule={removeRule}
          onEditRule={openEditRule}
          onQuickAddCategory={openCreateRule}
        />
      </MobileSection>

      {/* 合并同品种弹窗 */}
      <AssetGroupModal
        open={groupModalOpen}
        onClose={() => {
          setGroupModalOpen(false);
          setEditingGroup(null);
        }}
        assets={assets}
        editingGroup={editingGroup}
        onSaved={() => {
          setUseGroups(true);
          loadAll();
        }}
      />

      {/* 规则新建 / 编辑弹窗 */}
      <MonitorRuleModal
        open={ruleModalOpen}
        onClose={() => {
          setRuleModalOpen(false);
          setEditingRule(null);
        }}
        assets={assets}
        groups={groups}
        defaultRuleType={ruleModalDefaultType}
        editingRule={editingRule}
        onCreated={loadAll}
      />
    </div>
  );
}
