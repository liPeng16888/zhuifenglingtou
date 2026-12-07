"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Scale,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Play,
  Plus,
  Trash2,
  Save,
  BellRing,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Asset, RebalancePlan, RebalanceRule } from "@/lib/types";
import { ASSET_TYPE_META, fmtCNY, fmtPct } from "@/lib/format";
import { useAppTheme } from "@/components/ThemeProvider";
import { MONITOR_RULE_META, describeRuleCondition } from "@/components/MonitorRuleModal";

const RULE_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(MONITOR_RULE_META).map(([k, v]) => [k, v.label])
);

export default function RebalancePage() {
  const { toast } = useAppTheme();
  const [assets, setAssets] = useState<Asset[]>([]);
  const [weights, setWeights] = useState<Record<number, number>>({});
  const [mode, setMode] = useState<"cashflow" | "full">("cashflow");
  const [cashAmount, setCashAmount] = useState("5000");
  const [plan, setPlan] = useState<RebalancePlan | null>(null);
  const [rules, setRules] = useState<RebalanceRule[]>([]);
  const [savingWeights, setSavingWeights] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [evaluating, setEvaluating] = useState(false);

  // 新增规则表单
  const [ruleName, setRuleName] = useState("");
  const [ruleType, setRuleType] = useState<RebalanceRule["rule_type"]>("weight_deviation");
  const [ruleThreshold, setRuleThreshold] = useState("5");
  const [ruleCooldown, setRuleCooldown] = useState("24");
  const [showAddRule, setShowAddRule] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [assetList, ruleList] = await Promise.all([api.listAssets("all", "all"), api.listRules()]);
      setAssets(assetList);
      setRules(ruleList);
      const wMap: Record<number, number> = {};
      for (const a of assetList) {
        if (a.is_holding || a.target_weight > 0 || a.market_value > 0) {
          wMap[a.id] = a.target_weight || 0;
        }
      }
      setWeights(wMap);
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "加载调仓数据失败", "error");
    }
  }, [toast]);

  const recalc = useCallback(
    async (m: "cashflow" | "full", cash: number) => {
      try {
        const res = await api.calculateRebalance({ mode: m, cash_amount: cash });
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
    recalc(mode, parseFloat(cashAmount) || 0);
  }, [mode, cashAmount, assets.length, recalc]);

  const weightSum = useMemo(
    () => Object.values(weights).reduce((acc, v) => acc + (Number(v) || 0), 0),
    [weights]
  );

  const handleSaveWeights = async () => {
    setSavingWeights(true);
    try {
      await api.saveTargetWeights(weights);
      toast("目标权重已保存并重新测算调仓方案", "success");
      await loadAll();
      await recalc(mode, parseFloat(cashAmount) || 0);
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "保存权重失败", "error");
    } finally {
      setSavingWeights(false);
    }
  };

  const handleExecutePlan = async () => {
    if (!plan) return;
    const actionable = plan.actions.filter((a) => a.action !== "hold" && a.trade_amount > 0);
    if (actionable.length === 0) {
      toast("当前无需执行的调仓操作", "info");
      return;
    }
    if (!window.confirm(`确定将这 ${actionable.length} 笔调仓建议一键记入交易流水吗？`)) return;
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

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createRule({
        name: ruleName.trim() || `${RULE_TYPE_LABELS[ruleType]} 提醒`,
        rule_type: ruleType,
        threshold_value: parseFloat(ruleThreshold) || 5,
        compare_mode: ruleType === "weight_deviation" ? "abs_deviation" : ruleType === "etf_premium" ? "gt" : "lt",
        cooldown_hours: parseInt(ruleCooldown, 10) || 24,
        enabled: true,
      });
      toast("新规则已添加", "success");
      setRuleName("");
      setShowAddRule(false);
      await loadAll();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "添加规则失败", "error");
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

  const plannedAssets = assets.filter((a) => a.is_holding || a.target_weight > 0 || a.market_value > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            智能调仓与规则引擎
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            根据预设的目标配置自动计算调仓买卖方案，并在触发偏离、高溢价或限购规则时实时推送提醒
          </p>
        </div>
        <button
          onClick={handleEvaluateRules}
          disabled={evaluating}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-500/20 cursor-pointer disabled:opacity-60 w-fit"
        >
          <BellRing className={`w-3.5 h-3.5 ${evaluating ? "animate-bounce" : ""}`} />
          {evaluating ? "规则巡检中..." : "立即巡检规则并推送提醒"}
        </button>
      </div>

      {/* 上半部分：目标权重编辑 + 调仓方案测算 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* 目标配置规划 */}
        <div className="xl:col-span-5 glass-card rounded-3xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Scale className="w-4 h-4 text-indigo-500" />
                目标资产配比规划
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">调整目标权重，系统自动核算偏离度</p>
            </div>
            <span
              className={`px-2.5 py-1 rounded-full text-xs font-bold tabular-nums ${
                Math.abs(weightSum - 100) < 0.1
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                  : "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
              }`}
            >
              合计 {weightSum.toFixed(1)}%
            </span>
          </div>

          <div className="space-y-3">
            {plannedAssets.map((a) => {
              const meta = ASSET_TYPE_META[a.asset_type];
              const wVal = weights[a.id] ?? 0;
              return (
                <div
                  key={a.id}
                  className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-2">
                      <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold ${meta.bg}`}>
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
                    <span>当前实际：{a.actual_weight.toFixed(1)}% ({fmtCNY(a.market_value, 0)})</span>
                    <span
                      className={
                        Math.abs(a.actual_weight - wVal) >= 5
                          ? "text-amber-600 dark:text-amber-400 font-semibold"
                          : ""
                      }
                    >
                      偏离 {fmtPct(a.actual_weight - wVal, true, 1)}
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
        </div>

        {/* 调仓执行方案测算器 */}
        <div className="xl:col-span-7 glass-card rounded-3xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-indigo-500" />
                  调仓建议单测算
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  自动考虑基金单日限购额度、场内溢价风险与交易手续费
                </p>
              </div>
              <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-2xl w-fit shrink-0">
                <button
                  onClick={() => setMode("cashflow")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                    mode === "cashflow"
                      ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs"
                      : "text-slate-500"
                  }`}
                >
                  增量定投法（免卖出）
                </button>
                <button
                  onClick={() => setMode("full")}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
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

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 whitespace-nowrap">
                    <th className="pb-2.5 pr-2">标的</th>
                    <th className="pb-2.5 px-2 text-right">当前 → 目标</th>
                    <th className="pb-2.5 px-2 text-center">建议动作</th>
                    <th className="pb-2.5 px-2 text-right">调仓金额 / 预估费</th>
                    <th className="pb-2.5 pl-2 text-right">调后占比</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100/80 dark:divide-slate-800/70">
                  {(plan?.actions || []).map((act) => (
                    <tr key={act.asset_id}>
                      <td className="py-3 pr-2">
                        <div className="font-semibold text-slate-800 dark:text-slate-100">{act.name}</div>
                        <div className="text-[11px] text-slate-400 font-mono">{act.code}</div>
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
                            约 {act.estimated_shares.toFixed(2)} 份 · 费 {fmtCNY(act.estimated_fee)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 pl-2 text-right font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
                        {act.post_weight.toFixed(1)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div className="text-xs text-slate-500 tabular-nums">
              调后总市值 <strong>{fmtCNY(plan?.post_total_value)}</strong> · 预计总手续费{" "}
              <strong className="text-amber-600 dark:text-amber-400">{fmtCNY(plan?.estimated_total_fee)}</strong>
            </div>
            <button
              onClick={handleExecutePlan}
              disabled={executing}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {executing ? "记账中..." : "按此方案一键记入流水"}
            </button>
          </div>
        </div>
      </div>

      {/* 下半部分：自动化调仓与风控规则引擎 */}
      <div className="glass-card rounded-3xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">调仓与监控提醒规则</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              每日多轮行情同步后自动执行规则扫描，触发后即时推送至你配置的飞书 / 钉钉 / 企业微信机器人
            </p>
          </div>
          <button
            onClick={() => setShowAddRule((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 dark:bg-indigo-600 text-white cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            新增规则
          </button>
        </div>

        {showAddRule && (
          <form
            onSubmit={handleAddRule}
            className="grid grid-cols-1 sm:grid-cols-5 gap-3 p-4 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800"
          >
            <input
              type="text"
              placeholder="规则名称（如 偏离超5%）"
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs outline-none focus:border-indigo-500"
            />
            <select
              value={ruleType}
              onChange={(e) => setRuleType(e.target.value as RebalanceRule["rule_type"])}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs outline-none"
            >
              {Object.entries(RULE_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <input
              type="number"
              step="0.5"
              value={ruleThreshold}
              onChange={(e) => setRuleThreshold(e.target.value)}
              placeholder="触发阈值 (% 或 元)"
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs tabular-nums outline-none"
            />
            <input
              type="number"
              min="1"
              value={ruleCooldown}
              onChange={(e) => setRuleCooldown(e.target.value)}
              placeholder="冷却小时 (24)"
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs tabular-nums outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              保存启用
            </button>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {rules.map((r) => (
            <div
              key={r.id}
              className="p-4 rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-white truncate">{r.name}</span>
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                    {RULE_TYPE_LABELS[r.rule_type] || r.rule_type}
                  </span>
                </div>
                <div className="text-[11px] text-slate-500 mt-1 tabular-nums">
                  {describeRuleCondition(r)} · 冷却 {r.cooldown_hours}h · 范围：{r.asset_name || "全组合"}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => toggleRule(r)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer transition-colors ${
                    r.enabled
                      ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                      : "bg-slate-200 text-slate-500 dark:bg-slate-800"
                  }`}
                >
                  {r.enabled ? "已启用" : "已暂停"}
                </button>
                <button
                  onClick={() => removeRule(r.id)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
