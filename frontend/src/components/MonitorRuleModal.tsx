"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { BellPlus, X, Check } from "lucide-react";
import { api } from "@/lib/api";
import type { Asset, MonitorRuleType, RebalanceRule } from "@/lib/types";
import { useAppTheme } from "./ThemeProvider";

export const MONITOR_RULE_META: Record<
  MonitorRuleType,
  { label: string; short: string; color: string; desc: string }
> = {
  price_target: {
    label: "目标价格监控",
    short: "价格监控",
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
    short: "日涨跌幅",
    color: "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
    desc: "单日上涨、下跌或剧烈波动达到设定百分点时提醒",
  },
  price_drop: {
    label: "单日急跌加仓监控",
    short: "急跌加仓",
    color: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
    desc: "单日跌幅超过阈值时提示定投加仓机会",
  },
  pnl_pct: {
    label: "持仓收益率监控",
    short: "收益率",
    color: "bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300",
    desc: "持仓累计浮盈达到止盈线或浮亏达到补仓线时提醒",
  },
  weight_deviation: {
    label: "仓位偏离监控",
    short: "仓位偏离",
    color: "bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300",
    desc: "实际仓位偏离目标权重超过阈值时提醒调仓",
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
    return `${m === "rel_deviation" ? "相对" : "绝对"}偏离 ≥ ±${r.threshold_value}%`;
  }
  return r.schedule_desc || "定期巡检";
}

interface MonitorRuleFormProps {
  assets: Asset[];
  defaultAsset?: Asset | null;
  onCreated: () => void;
  compact?: boolean;
}

export function MonitorRuleForm({ assets, defaultAsset, onCreated, compact = false }: MonitorRuleFormProps) {
  const { toast } = useAppTheme();
  const [ruleType, setRuleType] = useState<MonitorRuleType>("price_target");
  const [assetId, setAssetId] = useState<string>(defaultAsset ? String(defaultAsset.id) : "");
  const [compareMode, setCompareMode] = useState<string>("lte");
  const [thresholdVal, setThresholdVal] = useState<string>("");
  const [thresholdMin, setThresholdMin] = useState<string>("");
  const [thresholdMax, setThresholdMax] = useState<string>("");
  const [priceUnit, setPriceUnit] = useState<string>("cny");
  const [cooldownHours, setCooldownHours] = useState<string>("12");
  const [name, setName] = useState<string>("");
  const [customNote, setCustomNote] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);

  const selectedAsset = assets.find((a) => String(a.id) === assetId) || defaultAsset || null;

  useEffect(() => {
    if (defaultAsset) {
      setAssetId(String(defaultAsset.id));
      if (defaultAsset.asset_type === "crypto") setPriceUnit("raw");
      else setPriceUnit("cny");
      const basePrice = defaultAsset.asset_type === "crypto" ? defaultAsset.current_price : defaultAsset.price_cny;
      if (basePrice > 0) setThresholdVal((basePrice * 0.95).toFixed(basePrice < 20 ? 4 : 2));
    }
  }, [defaultAsset]);

  // 切换规则类型时智能重置默认条件与占位阈值
  const handleRuleTypeChange = (nextType: MonitorRuleType) => {
    setRuleType(nextType);
    if (nextType === "price_target") {
      setCompareMode("lte");
      if (selectedAsset) {
        const p = selectedAsset.asset_type === "crypto" && priceUnit === "raw" ? selectedAsset.current_price : selectedAsset.price_cny;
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
    }
  };

  const handleAssetChange = (val: string) => {
    setAssetId(val);
    const found = assets.find((a) => String(a.id) === val);
    if (found) {
      const nextUnit = found.asset_type === "crypto" ? "raw" : "cny";
      setPriceUnit(nextUnit);
      if (ruleType === "price_target") {
        const p = nextUnit === "raw" ? found.current_price : found.price_cny;
        if (p > 0) setThresholdVal((p * 0.95).toFixed(p < 20 ? 4 : 2));
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ruleType === "price_target" && !assetId) {
      toast("目标价格监控请选择具体监控产品", "error");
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

    const autoName =
      name.trim() ||
      `${selectedAsset ? selectedAsset.name : "全组合"} · ${MONITOR_RULE_META[ruleType].short}`;

    setSubmitting(true);
    try {
      await api.createRule({
        name: autoName,
        rule_type: ruleType,
        asset_id: assetId ? Number(assetId) : null,
        threshold_value: parseFloat(thresholdVal) || 0,
        threshold_min: compareMode === "outside" && thresholdMin !== "" ? parseFloat(thresholdMin) : null,
        threshold_max: compareMode === "outside" && thresholdMax !== "" ? parseFloat(thresholdMax) : null,
        compare_mode: compareMode,
        price_unit: ruleType === "price_target" ? priceUnit : "cny",
        custom_note: customNote.trim() || null,
        cooldown_hours: parseInt(cooldownHours, 10) || 12,
        enabled: true,
      });
      toast("监控规则已创建并启用，达到条件后将自动通过 Webhook 推送", "success");
      setName("");
      setCustomNote("");
      onCreated();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "创建监控规则失败", "error");
    } finally {
      setSubmitting(false);
    }
  };

  const isOutside = compareMode === "outside";

  return (
    <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
      {/* 1. 监控类型选择 */}
      <div>
        <label className="block text-[11px] font-medium text-slate-500 mb-1.5">选择监控维度</label>
        <div className={`grid ${compact ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4"} gap-1.5`}>
          {(
            [
              "price_target",
              "etf_premium",
              "daily_change",
              "pnl_pct",
              "weight_deviation",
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
              <div className="truncate">{MONITOR_RULE_META[rt].label}</div>
            </button>
          ))}
        </div>
        <p className="text-[11px] text-slate-400 mt-1">{MONITOR_RULE_META[ruleType].desc}</p>
      </div>

      {/* 2. 监控标的 + 触发条件 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">
            监控产品 {ruleType === "price_target" ? "(必选)" : "(留空则监控全部)"}
          </label>
          <select
            value={assetId}
            onChange={(e) => handleAssetChange(e.target.value)}
            required={ruleType === "price_target"}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none focus:border-indigo-500"
          >
            {ruleType !== "price_target" && <option value="">全部持仓与关注标的</option>}
            {ruleType === "price_target" && <option value="">-- 请选择具体产品 --</option>}
            {assets.map((a) => (
              <option key={a.id} value={String(a.id)}>
                {a.name} ({a.code})
              </option>
            ))}
          </select>
          {selectedAsset && (
            <div className="text-[10px] text-indigo-600 dark:text-indigo-400 mt-1 tabular-nums">
              当前价：
              {selectedAsset.asset_type === "crypto"
                ? `$${selectedAsset.current_price.toLocaleString()} (¥${selectedAsset.price_cny.toLocaleString()})`
                : `¥${selectedAsset.price_cny.toFixed(selectedAsset.price_cny < 20 ? 4 : 2)}`}
              {" · "}日涨跌 {selectedAsset.change_pct >= 0 ? "+" : ""}
              {selectedAsset.change_pct.toFixed(2)}%
              {selectedAsset.premium_rate != null && ` · 溢价 ${selectedAsset.premium_rate >= 0 ? "+" : ""}${selectedAsset.premium_rate.toFixed(2)}%`}
            </div>
          )}
        </div>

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
              <option value="abs_deviation">绝对权重偏离 ≥ ±X%</option>
              <option value="rel_deviation">相对目标权重偏离 ≥ ±X%</option>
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
      </div>

      {/* 3. 阈值输入区域 */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {isOutside ? (
          <>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                区间下限 {ruleType === "price_target" ? (priceUnit === "raw" ? "(USD)" : "(CNY)") : ruleType === "valuation_pe" ? "(PE)" : "(%)"}
              </label>
              <input
                type="number"
                step="0.01"
                placeholder="如 -0.5"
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
                placeholder="如 2.0"
                value={thresholdMax}
                onChange={(e) => setThresholdMax(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 tabular-nums outline-none focus:border-indigo-500"
              />
            </div>
          </>
        ) : compareMode === "changed" ? (
          <div className="col-span-2">
            <label className="block text-[11px] font-medium text-slate-500 mb-1">变动触发说明</label>
            <input
              type="text"
              disabled
              value="每日 08:45 / 13:15 同步费率后，有任何变动即推送"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-3 py-2 text-slate-500"
            />
          </div>
        ) : (
          <div className="col-span-2">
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
              {ruleType === "price_target" && selectedAsset?.asset_type === "crypto" && (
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
          <label className="block text-[11px] font-medium text-slate-500 mb-1">规则名称 (可选)</label>
          <input
            type="text"
            placeholder="留空自动命名"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      {/* 4. 自定义 Webhook 提醒备注 */}
      <div>
        <label className="block text-[11px] font-medium text-slate-500 mb-1">
          触发后附带的操作备忘（可选，将直接展示在 Webhook 推送卡片中）
        </label>
        <input
          type="text"
          placeholder="例如：跌破 4.0 元立即追加定投 3000 元 / 溢价超 3% 暂停场内买入"
          value={customNote}
          onChange={(e) => setCustomNote(e.target.value)}
          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 outline-none focus:border-indigo-500"
        />
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm shadow-indigo-500/20 cursor-pointer disabled:opacity-50"
      >
        <Check className="w-4 h-4" />
        {submitting ? "保存中..." : "创建并启用 Webhook 监控规则"}
      </button>
    </form>
  );
}

interface MonitorRuleModalProps {
  open: boolean;
  onClose: () => void;
  assets: Asset[];
  defaultAsset?: Asset | null;
  onCreated: () => void;
}

export function MonitorRuleModal({
  open,
  onClose,
  assets,
  defaultAsset,
  onCreated,
}: MonitorRuleModalProps) {
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/40 backdrop-blur-xs"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="relative w-full max-w-xl rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-2xl p-6 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <BellPlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    设置产品监控与 Webhook 提醒
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    达到目标价、溢价率范围或涨跌幅条件时自动推送提醒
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
              defaultAsset={defaultAsset}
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
