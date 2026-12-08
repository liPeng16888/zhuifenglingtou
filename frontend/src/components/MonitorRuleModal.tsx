"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { BellPlus, X, Check, FolderKanban, Search, Globe } from "lucide-react";
import { api } from "@/lib/api";
import type { Asset, AssetGroup, MonitorRuleType, RebalanceRule } from "@/lib/types";
import { useAppTheme } from "./ThemeProvider";

export const MONITOR_RULE_ORDER: MonitorRuleType[] = [
  "weight_deviation",
  "pnl_pct",
  "price_target",
  "etf_premium",
  "daily_change",
  "price_drop",
  "fund_limit",
  "fee_change",
  "valuation_pe",
  "periodic",
];

export const MONITOR_RULE_META: Record<
  MonitorRuleType,
  { label: string; short: string; color: string; desc: string }
> = {
  weight_deviation: {
    label: "仓位偏离监控",
    short: "仓位偏离",
    color: "bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
    desc: "实际仓位（支持按合并品种汇总）偏离目标权重超过阈值时提醒调仓",
  },
  pnl_pct: {
    label: "持仓收益率监控",
    short: "持仓收益率",
    color: "bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300",
    desc: "持仓累计浮盈达到止盈线或浮亏达到补仓线时提醒",
  },
  price_target: {
    label: "目标价格监控",
    short: "目标价格",
    color: "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
    desc: "现价涨破、跌破目标价或超出区间时提醒",
  },
  etf_premium: {
    label: "溢价率范围监控",
    short: "溢价率",
    color: "bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
    desc: "场内 ETF/LOF 高溢价、深度折价或超出区间时提醒",
  },
  daily_change: {
    label: "单日涨跌幅监控",
    short: "单日涨跌幅",
    color: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
    desc: "单日上涨、下跌或剧烈波动达到设定百分点时提醒",
  },
  price_drop: {
    label: "单日急跌加仓监控",
    short: "急跌加仓",
    color: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
    desc: "单日跌幅超过阈值时提示定投加仓机会",
  },
  fund_limit: {
    label: "场外基金限购监控",
    short: "限购预警",
    color: "bg-orange-50 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300",
    desc: "场外基金单日限购额度降低或暂停申购时提醒",
  },
  fee_change: {
    label: "基金费率变动监控",
    short: "费率变动",
    color: "bg-fuchsia-50 text-fuchsia-700 dark:bg-fuchsia-500/15 dark:text-fuchsia-300",
    desc: "天天基金优惠申购费、管理费、托管费发生调整或超标时提醒",
  },
  valuation_pe: {
    label: "A 股 PE 估值监控",
    short: "PE估值",
    color: "bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300",
    desc: "个股 PE(TTM) 进入低估或高估区间时提醒",
  },
  periodic: {
    label: "定期再平衡提醒",
    short: "定期巡检",
    color: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
    desc: "按计划周期例行检查资产再平衡",
  },
};

export function describeRuleCondition(r: RebalanceRule): string {
  const m = r.compare_mode || "";
  const unit = r.price_unit === "raw" ? "$" : "¥";
  if (r.rule_type === "price_target") {
    if (m === "outside") return `价格超出 [${unit}${r.threshold_min ?? "--"}, ${unit}${r.threshold_max ?? "--"}]`;
    if (m === "lte" || m === "lt") return `价格 ≤ ${unit}${r.threshold_value}`;
    return `价格 ≥ ${unit}${r.threshold_value}`;
  }
  if (r.rule_type === "etf_premium") {
    if (m === "outside") return `溢价率超出 [${r.threshold_min ?? "--"}%, ${r.threshold_max ?? "--"}%]`;
    if (m === "lt" || m === "lte") return `溢价/折价率 ≤ ${r.threshold_value}%`;
    return `溢价率 ≥ +${r.threshold_value}%`;
  }
  if (r.rule_type === "daily_change") {
    if (m === "outside") return `单日涨跌幅超出 [${r.threshold_min ?? "--"}%, ${r.threshold_max ?? "--"}%]`;
    if (m === "gte" || m === "gt") return `单日上涨 ≥ +${Math.abs(r.threshold_value)}%`;
    if (m === "abs_gt") return `单日双向波动 ≥ ±${Math.abs(r.threshold_value)}%`;
    return `单日下跌 ≤ -${Math.abs(r.threshold_value)}%`;
  }
  if (r.rule_type === "price_drop") return `单日下跌 ≤ -${Math.abs(r.threshold_value)}%`;
  if (r.rule_type === "pnl_pct") {
    if (m === "outside") return `持仓收益率超出 [${r.threshold_min ?? "--"}%, ${r.threshold_max ?? "--"}%]`;
    if (m === "lte" || m === "lt") return `持仓收益率 ≤ ${r.threshold_value}%`;
    return `持仓收益率 ≥ +${r.threshold_value}%`;
  }
  if (r.rule_type === "valuation_pe") {
    if (m === "outside") return `PE(TTM) 超出 [${r.threshold_min ?? "--"}, ${r.threshold_max ?? "--"}]`;
    if (m === "gte" || m === "gt") return `PE(TTM) ≥ ${r.threshold_value}`;
    return `PE(TTM) ≤ ${r.threshold_value}`;
  }
  if (r.rule_type === "fund_limit") return `单日限购 ≤ ¥${r.threshold_value.toLocaleString()} 或暂停申购`;
  if (r.rule_type === "fee_change") {
    if (m === "gt" || m === "gte") return `综合持仓费或折后申购费 ≥ ${r.threshold_value}%`;
    return "天天基金优惠申购费 / 管理费 / 托管费发生任意变动";
  }
  if (r.rule_type === "weight_deviation") {
    const modeTag = r.include_drip_budget === false ? "（仅实盘）" : "（含待滴灌）";
    if (m === "outside") {
      return `仓位超出 [${r.threshold_min ?? "--"}%, ${r.threshold_max ?? "--"}%]${modeTag}`;
    }
    if (m === "gte" || m === "gt") {
      return `仓位 ≥ ${r.threshold_value}%（仅控上限）${modeTag}`;
    }
    if (m === "lte" || m === "lt") {
      return `仓位 ≤ ${r.threshold_value}%（仅控下限）${modeTag}`;
    }
    if (m === "sum_gte") {
      return `合并总仓位 ≥ ${r.threshold_value}%（合计上限）${modeTag}`;
    }
    if (m === "sum_lte") {
      return `合并总仓位 ≤ ${r.threshold_value}%（合计下限）${modeTag}`;
    }
    return `${m === "rel_deviation" ? "相对" : "绝对"}偏离 ≥ ±${r.threshold_value}%${modeTag}`;
  }
  return r.schedule_desc || "定期巡检";
}

interface MonitorRuleFormProps {
  assets: Asset[];
  groups?: AssetGroup[];
  defaultAsset?: Asset | null;
  defaultRuleType?: MonitorRuleType;
  editingRule?: RebalanceRule | null;
  onCreated: () => void;
  compact?: boolean;
}

export function MonitorRuleForm({
  assets,
  groups = [],
  defaultAsset,
  defaultRuleType,
  editingRule,
  onCreated,
  compact = false,
}: MonitorRuleFormProps) {
  const { toast } = useAppTheme();
  const [ruleType, setRuleType] = useState<MonitorRuleType>(
    editingRule?.rule_type || defaultRuleType || "weight_deviation"
  );
  // 监控范围：all = 全部标的 | custom = 指定单/多产品或合并品种
  const [scopeMode, setScopeMode] = useState<"all" | "custom">(
    defaultAsset ? "custom" : "custom"
  );
  const [selectedAssetIds, setSelectedAssetIds] = useState<number[]>(
    defaultAsset ? [defaultAsset.id] : []
  );
  const [selectedGroupIds, setSelectedGroupIds] = useState<number[]>([]);
  const [targetSearch, setTargetSearch] = useState("");
  const [compareMode, setCompareMode] = useState<string>("abs_deviation");
  const [thresholdVal, setThresholdVal] = useState<string>("5");
  const [thresholdMin, setThresholdMin] = useState<string>("");
  const [thresholdMax, setThresholdMax] = useState<string>("");
  const [priceUnit, setPriceUnit] = useState<string>("cny");
  const [includeDripBudget, setIncludeDripBudget] = useState<boolean>(true);
  const [cooldownHours, setCooldownHours] = useState<string>("24");
  const [name, setName] = useState<string>("");
  const [customNote, setCustomNote] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);

  // 初始化表单（支持编辑已有规则、按预设类型新建、或从单个产品抽屉新建）
  useEffect(() => {
    if (editingRule) {
      setRuleType(editingRule.rule_type);
      const aIds =
        editingRule.target_asset_ids && editingRule.target_asset_ids.length > 0
          ? editingRule.target_asset_ids
          : editingRule.asset_id
          ? [editingRule.asset_id]
          : [];
      const gIds = editingRule.target_group_ids || [];
      setSelectedAssetIds(aIds);
      setSelectedGroupIds(gIds);
      setScopeMode(aIds.length > 0 || gIds.length > 0 ? "custom" : "all");
      setCompareMode(editingRule.compare_mode || "gte");
      setThresholdVal(String(editingRule.threshold_value ?? ""));
      setThresholdMin(editingRule.threshold_min != null ? String(editingRule.threshold_min) : "");
      setThresholdMax(editingRule.threshold_max != null ? String(editingRule.threshold_max) : "");
      setPriceUnit(editingRule.price_unit || "cny");
      setIncludeDripBudget(editingRule.include_drip_budget !== false);
      setCooldownHours(String(editingRule.cooldown_hours ?? 24));
      setName(editingRule.name || "");
      setCustomNote(editingRule.custom_note || "");
      return;
    }

    const initType = defaultRuleType || (defaultAsset ? "price_target" : "weight_deviation");
    setRuleType(initType);
    applyDefaultsForRuleType(initType, defaultAsset || null);
    if (defaultAsset) {
      setScopeMode("custom");
      setSelectedAssetIds([defaultAsset.id]);
      setSelectedGroupIds([]);
    } else {
      setScopeMode(initType === "price_target" ? "custom" : "custom");
      setSelectedAssetIds([]);
      setSelectedGroupIds([]);
    }
    setIncludeDripBudget(true);
    setName("");
    setCustomNote("");
    setTargetSearch("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingRule, defaultRuleType, defaultAsset?.id]);

  const applyDefaultsForRuleType = (nextType: MonitorRuleType, focusAsset: Asset | null) => {
    if (nextType === "price_target") {
      setCompareMode("lte");
      setScopeMode("custom");
      if (focusAsset) {
        const nextUnit = focusAsset.asset_type === "crypto" ? "raw" : "cny";
        setPriceUnit(nextUnit);
        const p = nextUnit === "raw" ? focusAsset.current_price : focusAsset.price_cny;
        setThresholdVal(p > 0 ? (p * 0.95).toFixed(p < 20 ? 4 : 2) : "");
      } else {
        setThresholdVal("");
      }
    } else if (nextType === "etf_premium") {
      setCompareMode("outside");
      setThresholdMin("-0.5");
      setThresholdMax("2.0");
      setThresholdVal("2.0");
    } else if (nextType === "daily_change") {
      setCompareMode("lte");
      setThresholdVal("3.0");
      setThresholdMin("-3.0");
      setThresholdMax("4.0");
    } else if (nextType === "price_drop") {
      setCompareMode("lte");
      setThresholdVal("3.0");
    } else if (nextType === "pnl_pct") {
      setCompareMode("gte");
      setThresholdVal("20");
      setThresholdMin("-10");
      setThresholdMax("20");
    } else if (nextType === "weight_deviation") {
      setCompareMode("abs_deviation");
      setThresholdVal("5");
    } else if (nextType === "fund_limit") {
      setCompareMode("lt");
      setThresholdVal("10000");
    } else if (nextType === "fee_change") {
      setCompareMode("changed");
      setThresholdVal("0");
    } else if (nextType === "valuation_pe") {
      setCompareMode("lte");
      setThresholdVal("20");
      setThresholdMin("15");
      setThresholdMax("35");
    } else if (nextType === "periodic") {
      setCompareMode("gte");
      setThresholdVal("0");
    }
  };

  const singleSelectedAsset = useMemo(() => {
    if (selectedAssetIds.length === 1 && selectedGroupIds.length === 0) {
      return assets.find((a) => a.id === selectedAssetIds[0]) || null;
    }
    return null;
  }, [assets, selectedAssetIds, selectedGroupIds]);

  const handleRuleTypeChange = (nextType: MonitorRuleType) => {
    setRuleType(nextType);
    applyDefaultsForRuleType(nextType, singleSelectedAsset || defaultAsset || null);
  };

  const toggleAssetId = (id: number) => {
    setScopeMode("custom");
    setSelectedAssetIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      if (next.length === 1 && ruleType === "price_target") {
        const found = assets.find((a) => a.id === next[0]);
        if (found) {
          const nextUnit = found.asset_type === "crypto" ? "raw" : "cny";
          setPriceUnit(nextUnit);
          const p = nextUnit === "raw" ? found.current_price : found.price_cny;
          if (p > 0 && !thresholdVal) setThresholdVal((p * 0.95).toFixed(p < 20 ? 4 : 2));
        }
      }
      return next;
    });
  };

  const toggleGroupId = (id: number) => {
    setScopeMode("custom");
    setSelectedGroupIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const filteredAssets = useMemo(() => {
    const kw = targetSearch.trim().toLowerCase();
    if (!kw) return assets;
    return assets.filter((a) => a.name.toLowerCase().includes(kw) || a.code.toLowerCase().includes(kw));
  }, [assets, targetSearch]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const useCustom = scopeMode === "custom" && (selectedAssetIds.length > 0 || selectedGroupIds.length > 0);

    if (ruleType === "price_target" && selectedAssetIds.length === 0 && selectedGroupIds.length === 0) {
      toast("目标价格监控请至少勾选 1 个产品", "error");
      return;
    }
    if (compareMode === "outside" && thresholdMin === "" && thresholdMax === "") {
      toast("请至少填写区间下限或上限之一", "error");
      return;
    }
    if (compareMode !== "outside" && compareMode !== "changed" && thresholdVal === "" && ruleType !== "periodic") {
      toast("请填写触发阈值", "error");
      return;
    }

    const pickedNames: string[] = [
      ...groups.filter((g) => selectedGroupIds.includes(g.id)).map((g) => g.name),
      ...assets.filter((a) => selectedAssetIds.includes(a.id)).map((a) => a.name),
    ];
    const scopeLabel = !useCustom
      ? "全部标的"
      : pickedNames.length <= 2
      ? pickedNames.join("、")
      : `${pickedNames[0]} 等${pickedNames.length}项`;

    const autoName = name.trim() || `${scopeLabel} · ${MONITOR_RULE_META[ruleType].short}`;

    const payload = {
      name: autoName,
      rule_type: ruleType,
      asset_id: useCustom && selectedAssetIds.length === 1 && selectedGroupIds.length === 0 ? selectedAssetIds[0] : null,
      target_asset_ids: useCustom ? selectedAssetIds : [],
      target_group_ids: useCustom ? selectedGroupIds : [],
      threshold_value: parseFloat(thresholdVal) || 0,
      threshold_min: compareMode === "outside" && thresholdMin !== "" ? parseFloat(thresholdMin) : null,
      threshold_max: compareMode === "outside" && thresholdMax !== "" ? parseFloat(thresholdMax) : null,
      compare_mode: compareMode,
      price_unit: ruleType === "price_target" ? priceUnit : "cny",
      include_drip_budget: includeDripBudget,
      custom_note: customNote.trim() || null,
      cooldown_hours: parseInt(cooldownHours, 10) || 24,
      enabled: editingRule ? editingRule.enabled : true,
    };

    setSubmitting(true);
    try {
      if (editingRule) {
        await api.updateRule(editingRule.id, payload);
        toast("监控规则已更新", "success");
      } else {
        await api.createRule(payload);
        toast("监控规则已创建并启用，达到条件后将自动通过 Webhook 推送", "success");
      }
      setName("");
      setCustomNote("");
      onCreated();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "保存监控规则失败", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const isOutside = compareMode === "outside";
  const selectedTotal = selectedAssetIds.length + selectedGroupIds.length;

  return (
    <form onSubmit={handleSubmit} className="space-y-4 text-xs">
      {/* 1. 监控类型选择 */}
      <div>
        <label className="block text-[11px] font-medium text-slate-500 mb-1.5">选择规则大类 / 监控维度</label>
        <div className={`grid ${compact ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-2 sm:grid-cols-4"} gap-1.5`}>
          {(
            [
              "weight_deviation",
              "pnl_pct",
              "price_target",
              "etf_premium",
              "daily_change",
              "price_drop",
              "fund_limit",
              "fee_change",
              "valuation_pe",
            ] as MonitorRuleType[]
          ).map((rt) => (
            <button
              type="button"
              key={rt}
              onClick={() => handleRuleTypeChange(rt)}
              className={`px-2.5 py-2 rounded-xl text-left border transition-all cursor-pointer ${
                ruleType === rt
                  ? "border-indigo-500 bg-indigo-50/80 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-semibold"
                  : "border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 text-slate-600 dark:text-slate-300 hover:border-indigo-300"
              }`}
            >
              <div className="truncate">{MONITOR_RULE_META[rt].short}</div>
            </button>
          ))}
        </div>
        <p className="text-[11px] text-slate-400 mt-1">{MONITOR_RULE_META[ruleType].desc}</p>
      </div>

      {/* 2. 监控标的（支持单选/多选产品、合并品种或全局） */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
            作用对象（可按波动特性为单个或多个产品/合并品种定制规则）
          </label>
          <div className="flex items-center gap-1 bg-white dark:bg-slate-950 p-0.5 rounded-xl border border-slate-200/80 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setScopeMode("custom")}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                scopeMode === "custom"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
            >
              指定产品/组合 ({selectedTotal})
            </button>
            {ruleType !== "price_target" && (
              <button
                type="button"
                onClick={() => {
                  setScopeMode("all");
                  setSelectedAssetIds([]);
                  setSelectedGroupIds([]);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer transition-colors ${
                  scopeMode === "all"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                }`}
              >
                <Globe className="w-3 h-3" />
                全部标的
              </button>
            )}
          </div>
        </div>

        {scopeMode === "all" ? (
          <div className="text-[11px] text-slate-500 dark:text-slate-400 bg-white/80 dark:bg-slate-950/60 rounded-xl px-3 py-2 border border-slate-100 dark:border-slate-800">
            {ruleType === "weight_deviation" && groups.length > 0
              ? "将对所有「合并品种（按组内仓位相加核算）」及未归组的独立产品统一巡检仓位偏离。"
              : "将对当前库中所有持仓与关注标的生效；若希望按产品波动率设置不同阈值，请切换至「指定产品/组合」勾选对应标的。"}
          </div>
        ) : (
          <div className="space-y-2.5">
            {/* 合并品种（投资组合）选择区 */}
            {groups.length > 0 && ruleType !== "price_target" && (
              <div className="space-y-1.5">
                <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-400">
                  <FolderKanban className="w-3 h-3 text-indigo-500" />
                  <span>合并品种 / 投资组合（按组内总仓位与总收益核算）</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {groups.map((g) => {
                    const active = selectedGroupIds.includes(g.id);
                    return (
                      <button
                        type="button"
                        key={`g-${g.id}`}
                        onClick={() => toggleGroupId(g.id)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] border transition-all cursor-pointer ${
                          active
                            ? "border-indigo-500 bg-indigo-600 text-white font-semibold shadow-xs"
                            : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-indigo-300"
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: active ? "#ffffff" : g.color }}
                        />
                        <span>{g.name}</span>
                        <span className={`text-[10px] ${active ? "text-indigo-100" : "text-slate-400"}`}>
                          {g.member_count}只 · {g.actual_weight.toFixed(1)}%
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 单个产品多选区 */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold text-slate-400">
                  单个产品（可多选，点击即可勾选或取消）
                </span>
                {assets.length > 6 && (
                  <div className="relative w-36">
                    <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={targetSearch}
                      onChange={(e) => setTargetSearch(e.target.value)}
                      placeholder="筛选产品..."
                      className="w-full pl-6 pr-2 py-0.5 text-[11px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 outline-none focus:border-indigo-500"
                    />
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto pr-0.5">
                {filteredAssets.map((a) => {
                  const active = selectedAssetIds.includes(a.id);
                  return (
                    <button
                      type="button"
                      key={`a-${a.id}`}
                      onClick={() => toggleAssetId(a.id)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] border transition-all cursor-pointer ${
                        active
                          ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200 font-semibold"
                          : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:border-indigo-300"
                      }`}
                    >
                      {active && <Check className="w-3 h-3 text-indigo-500 shrink-0" />}
                      <span className="max-w-[150px] truncate">{a.name}</span>
                      <span className="text-[10px] text-slate-400 font-mono">{a.code}</span>
                    </button>
                  );
                })}
              </div>
              {selectedTotal === 0 && ruleType !== "price_target" && (
                <div className="text-[10px] text-amber-600 dark:text-amber-400">
                  提示：当前未勾选具体标的，直接保存将自动作为「全部标的」规则生效。
                </div>
              )}
              {singleSelectedAsset && (
                <div className="text-[10px] text-indigo-600 dark:text-indigo-400 tabular-nums">
                  参考现价：
                  {singleSelectedAsset.asset_type === "crypto"
                    ? `$${singleSelectedAsset.current_price.toLocaleString()} (¥${singleSelectedAsset.price_cny.toLocaleString()})`
                    : `¥${singleSelectedAsset.price_cny.toFixed(singleSelectedAsset.price_cny < 20 ? 4 : 2)}`}
                  {" · "}实际占比 {singleSelectedAsset.actual_weight.toFixed(1)}%
                  {" · "}日涨跌 {singleSelectedAsset.change_pct >= 0 ? "+" : ""}
                  {singleSelectedAsset.change_pct.toFixed(2)}%
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 3. 触发条件方向 + 阈值输入 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">触发条件方向</label>
          {ruleType === "price_target" && (
            <select
              value={compareMode}
              onChange={(e) => setCompareMode(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none"
            >
              <option value="lte">价格跌破 / 达到 ≤ 目标价（抄底/加仓）</option>
              <option value="gte">价格涨破 / 达到 ≥ 目标价（止盈/突破）</option>
              <option value="outside">价格超出 [下限, 上限] 监控区间</option>
            </select>
          )}
          {ruleType === "etf_premium" && (
            <select
              value={compareMode}
              onChange={(e) => setCompareMode(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none"
            >
              <option value="outside">溢价率超出 [下限%, 上限%] 范围</option>
              <option value="gt">高溢价预警（溢价率 ≥ 上限%）</option>
              <option value="lt">折价/低溢价机会（溢价率 ≤ 下限%）</option>
            </select>
          )}
          {ruleType === "daily_change" && (
            <select
              value={compareMode}
              onChange={(e) => setCompareMode(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none"
            >
              <option value="lte">单日下跌 ≥ X 个百分点（如跌超 3%）</option>
              <option value="gte">单日上涨 ≥ X 个百分点（如涨超 3%）</option>
              <option value="abs_gt">单日双向剧烈波动 ≥ ±X 个百分点</option>
              <option value="outside">单日涨跌幅超出 [下限%, 上限%] 范围</option>
            </select>
          )}
          {ruleType === "price_drop" && (
            <input
              type="text"
              disabled
              value="单日跌幅达到或超过 -X% 时提示急跌加仓"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-slate-500"
            />
          )}
          {ruleType === "pnl_pct" && (
            <select
              value={compareMode}
              onChange={(e) => setCompareMode(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none"
            >
              <option value="gte">持仓盈利达到 ≥ +X%（止盈提醒）</option>
              <option value="lte">持仓浮亏达到 ≤ -X%（补仓提醒）</option>
              <option value="outside">持仓收益率超出 [下限%, 上限%]</option>
            </select>
          )}
          {ruleType === "weight_deviation" && (
            <select
              value={compareMode}
              onChange={(e) => setCompareMode(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none"
            >
              <option value="outside">实际仓位超出 [下限%, 上限%] 区间（支持非对称区间）</option>
              <option value="gte">实际仓位 ≥ 上限 X%（仅控上限止盈，如高波卫星仓）</option>
              <option value="lte">实际仓位 ≤ 下限 X%（仅控下限加仓）</option>
              <option value="sum_gte">多标的/组合合计仓位 ≥ 上限 X%（如美股合计控上限）</option>
              <option value="abs_deviation">绝对权重偏离 ≥ ±X%（如目标20%，实际超25%或低于15%）</option>
              <option value="rel_deviation">相对目标权重偏离 ≥ ±X%（如目标20%，相对偏离20%即±4%）</option>
            </select>
          )}
          {ruleType === "valuation_pe" && (
            <select
              value={compareMode}
              onChange={(e) => setCompareMode(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none"
            >
              <option value="lte">PE(TTM) 低于低估线 ≤ X</option>
              <option value="gte">PE(TTM) 高于高估线 ≥ X</option>
              <option value="outside">PE(TTM) 超出 [下限, 上限] 区间</option>
            </select>
          )}
          {ruleType === "fund_limit" && (
            <input
              type="text"
              disabled
              value="单日限购额度 ≤ 阈值元，或状态变为暂停申购"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-slate-500"
            />
          )}
          {ruleType === "fee_change" && (
            <select
              value={compareMode}
              onChange={(e) => {
                setCompareMode(e.target.value);
                if (e.target.value === "gte" && (!thresholdVal || thresholdVal === "0")) {
                  setThresholdVal("1.5");
                }
              }}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none"
            >
              <option value="changed">天天基金优惠申购费 / 管理费 / 托管费发生变动即提醒</option>
              <option value="gte">综合持仓费率或折后申购费率 ≥ 阈值 (%)</option>
            </select>
          )}
          {ruleType === "periodic" && (
            <input
              type="text"
              disabled
              value="手动或定期巡检时触发再平衡提醒"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-slate-500"
            />
          )}
        </div>

        {/* 阈值输入 */}
        <div>
          {isOutside ? (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  区间下限 {ruleType === "price_target" ? (priceUnit === "raw" ? "(USD)" : "(CNY)") : ruleType === "valuation_pe" ? "(PE)" : "(%)"}
                </label>
                <input
                  type="number"
                  step="0.01"
                  placeholder="如 -10"
                  value={thresholdMin}
                  onChange={(e) => setThresholdMin(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 tabular-nums outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  区间上限 {ruleType === "price_target" ? (priceUnit === "raw" ? "(USD)" : "(CNY)") : ruleType === "valuation_pe" ? "(PE)" : "(%)"}
                </label>
                <input
                  type="number"
                  step="0.01"
                  placeholder="如 20"
                  value={thresholdMax}
                  onChange={(e) => setThresholdMax(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 tabular-nums outline-none focus:border-indigo-500"
                />
              </div>
            </div>
          ) : compareMode === "changed" ? (
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">变动触发说明</label>
              <input
                type="text"
                disabled
                value="每日 08:45 / 13:15 同步费率后，有任何变动即推送"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-slate-500"
              />
            </div>
          ) : (
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                {ruleType === "price_target"
                  ? `目标监控价格 (${priceUnit === "raw" ? "USDT" : "CNY"})`
                  : ruleType === "fund_limit"
                  ? "单日限购阈值 (CNY)"
                  : ruleType === "valuation_pe"
                  ? "PE 阈值"
                  : "触发阈值 (%)"}
              </label>
              <div className="flex gap-2">
                <input
                  type="number"
                  step={ruleType === "price_target" ? "0.0001" : "0.1"}
                  value={thresholdVal}
                  onChange={(e) => setThresholdVal(e.target.value)}
                  placeholder="输入数值"
                  className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 tabular-nums outline-none focus:border-indigo-500"
                />
                {ruleType === "price_target" && singleSelectedAsset?.asset_type === "crypto" && (
                  <select
                    value={priceUnit}
                    onChange={(e) => setPriceUnit(e.target.value)}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-2 outline-none"
                  >
                    <option value="raw">USDT</option>
                    <option value="cny">CNY</option>
                  </select>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 仓位偏离专属：是否计入待滴灌预算 */}
      {ruleType === "weight_deviation" && (
        <label className="flex items-start gap-2 rounded-xl bg-sky-50/70 dark:bg-sky-500/10 border border-sky-200/70 dark:border-sky-500/20 px-3 py-2.5 text-xs text-sky-900 dark:text-sky-200 cursor-pointer">
          <input
            type="checkbox"
            checked={includeDripBudget}
            onChange={(e) => setIncludeDripBudget(e.target.checked)}
            className="mt-0.5 rounded border-sky-300 text-sky-600 focus:ring-sky-500"
          />
          <span>
            <strong>计入待滴灌预算（有效仓位视角）</strong>
            <span className="block text-[11px] text-sky-700/80 dark:text-sky-300/80 mt-0.5">
              按「当前市值 + 满额/满期定投剩余 + 手动预留预算」计算占比，避免 QDII 限购滴灌期反复触发低配误报。
            </span>
          </span>
        </label>
      )}

      {/* 4. 冷却 + 名称 + 备忘 */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">规则名称 (可选)</label>
          <input
            type="text"
            placeholder="留空自动命名"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none focus:border-indigo-500"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">冷却防刷屏 (小时)</label>
          <input
            type="number"
            min="1"
            max="720"
            value={cooldownHours}
            onChange={(e) => setCooldownHours(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 tabular-nums outline-none focus:border-indigo-500"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">操作备忘 (可选)</label>
          <input
            type="text"
            placeholder="如：超配减半/补仓加倍"
            value={customNote}
            onChange={(e) => setCustomNote(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm shadow-indigo-500/20 cursor-pointer disabled:opacity-50"
      >
        <Check className="w-4 h-4" />
        {submitting ? "保存中..." : editingRule ? "保存规则修改" : "创建并启用 Webhook 监控规则"}
      </button>
    </form>
  );
}

interface MonitorRuleModalProps {
  open: boolean;
  onClose: () => void;
  assets: Asset[];
  groups?: AssetGroup[];
  defaultAsset?: Asset | null;
  defaultRuleType?: MonitorRuleType;
  editingRule?: RebalanceRule | null;
  onCreated: () => void;
}

export function MonitorRuleModal({
  open,
  onClose,
  assets,
  groups = [],
  defaultAsset,
  defaultRuleType,
  editingRule,
  onCreated,
}: MonitorRuleModalProps) {
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/40 backdrop-blur-xs"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 24 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 24 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="relative w-full max-w-2xl rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-2xl p-5 sm:p-6 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:pb-6 max-h-[92dvh] overflow-y-auto"
          >
            <div className="sm:hidden w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-700 mx-auto mb-3" />
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <BellPlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {editingRule ? "编辑调仓与监控规则" : "新建调仓与监控规则"}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    支持按单个产品、多个产品或合并品种分别定制差异化阈值
                  </p>
                </div>
              </div>
              <button
                onClick={onClose}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <MonitorRuleForm
              assets={assets}
              groups={groups}
              defaultAsset={defaultAsset}
              defaultRuleType={defaultRuleType}
              editingRule={editingRule}
              compact
              onCreated={() => {
                onCreated();
                onClose();
              }}
            />
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
