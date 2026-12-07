"use client";

import React, { useMemo } from "react";
import { FolderKanban, Globe, Pencil, Play, Plus, Trash2 } from "lucide-react";
import type { MonitorRuleType, RebalanceRule } from "@/lib/types";
import { fmtDateTime } from "@/lib/format";
import {
  MONITOR_RULE_META,
  MONITOR_RULE_ORDER,
  describeRuleCondition,
} from "./MonitorRuleModal";

interface GroupedRuleListProps {
  rules: RebalanceRule[];
  checkingRuleId?: number | null;
  onEvaluateOne?: (ruleId: number) => void;
  onToggleRule: (rule: RebalanceRule) => void;
  onDeleteRule: (ruleId: number) => void;
  onEditRule?: (rule: RebalanceRule) => void;
  onQuickAddCategory?: (ruleType: MonitorRuleType) => void;
  emptyText?: string;
}

export function GroupedRuleList({
  rules,
  checkingRuleId,
  onEvaluateOne,
  onToggleRule,
  onDeleteRule,
  onEditRule,
  onQuickAddCategory,
  emptyText = "尚未创建任何调仓或监控规则，点击「新增规则」按产品波动特征灵活配置。",
}: GroupedRuleListProps) {
  // 严格按规则大类分组，且仅保留用户实际已创建规则的分类（空分类不展示）
  const groupedSections = useMemo(() => {
    const bucket = new Map<MonitorRuleType, RebalanceRule[]>();
    for (const r of rules) {
      const rt = r.rule_type as MonitorRuleType;
      const list = bucket.get(rt) || [];
      list.push(r);
      bucket.set(rt, list);
    }

    const ordered: { type: MonitorRuleType; items: RebalanceRule[] }[] = [];
    for (const rt of MONITOR_RULE_ORDER) {
      const items = bucket.get(rt);
      if (items && items.length > 0) {
        ordered.push({ type: rt, items });
        bucket.delete(rt);
      }
    }
    // 兜底：若有未在预设顺序中的类型也展示
    for (const [rt, items] of bucket.entries()) {
      if (items.length > 0) ordered.push({ type: rt, items });
    }
    return ordered;
  }, [rules]);

  if (groupedSections.length === 0) {
    return (
      <div className="py-10 text-center text-xs text-slate-400 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
        {emptyText}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {groupedSections.map(({ type, items }) => {
        const meta = MONITOR_RULE_META[type] || MONITOR_RULE_META.weight_deviation;
        const enabledCount = items.filter((r) => r.enabled).length;

        return (
          <div
            key={type}
            className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/30 overflow-hidden"
          >
            {/* 分类大类标题栏 */}
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-slate-100/70 dark:bg-slate-800/60 border-b border-slate-200/70 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <span className={`px-2 py-0.5 rounded-lg text-[11px] font-bold ${meta.color}`}>
                  {meta.short}
                </span>
                <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                  {meta.label}
                </span>
                <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                  {enabledCount}/{items.length} 条启用
                </span>
              </div>
              {onQuickAddCategory && (
                <button
                  type="button"
                  onClick={() => onQuickAddCategory(type)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 cursor-pointer shrink-0"
                >
                  <Plus className="w-3 h-3" />
                  新增此类
                </button>
              )}
            </div>

            {/* 该分类下的所有规则卡片 */}
            <div className="divide-y divide-slate-200/60 dark:divide-slate-800/70">
              {items.map((r) => {
                const targetLabels = r.target_labels || [];
                const isGlobal = targetLabels.length === 0;
                return (
                  <div
                    key={r.id}
                    className={`px-4 py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3 transition-colors ${
                      r.enabled
                        ? "bg-white/70 dark:bg-slate-950/30"
                        : "bg-slate-50/40 dark:bg-slate-900/20 opacity-60"
                    }`}
                  >
                    <div className="min-w-0 space-y-1.5 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {r.name}
                        </span>
                        <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-300 tabular-nums">
                          {describeRuleCondition(r)}
                        </span>
                      </div>

                      {/* 绑定的产品 / 合并品种标签 */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isGlobal ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                            <Globe className="w-2.5 h-2.5" />
                            全部标的
                          </span>
                        ) : (
                          targetLabels.map((lb) =>
                            lb.type === "group" ? (
                              <span
                                key={`g-${lb.id}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-500/30"
                              >
                                <span
                                  className="w-1.5 h-1.5 rounded-full"
                                  style={{ backgroundColor: lb.color || "#4F46E5" }}
                                />
                                <FolderKanban className="w-2.5 h-2.5" />
                                {lb.name}
                              </span>
                            ) : (
                              <span
                                key={`a-${lb.id}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700"
                              >
                                <span>{lb.name}</span>
                                {lb.code && (
                                  <span className="text-[9px] text-slate-400 font-mono">{lb.code}</span>
                                )}
                              </span>
                            )
                          )
                        )}
                        <span className="text-[10px] text-slate-400 tabular-nums ml-1">
                          冷却 {r.cooldown_hours}h
                        </span>
                        {r.last_triggered_at && (
                          <span className="text-[10px] text-slate-400 tabular-nums">
                            · 上次触发 {fmtDateTime(r.last_triggered_at)}
                          </span>
                        )}
                      </div>

                      {r.custom_note && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/70 px-2.5 py-1 rounded-lg border border-slate-100 dark:border-slate-800 w-fit max-w-full">
                          备忘：{r.custom_note}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {onEvaluateOne && (
                        <button
                          type="button"
                          onClick={() => onEvaluateOne(r.id)}
                          disabled={checkingRuleId === r.id}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-indigo-400 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
                          title="立即检测此规则"
                        >
                          <Play className="w-3 h-3" />
                          检测
                        </button>
                      )}
                      {onEditRule && (
                        <button
                          type="button"
                          onClick={() => onEditRule(r)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 cursor-pointer"
                          title="编辑规则"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onToggleRule(r)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold cursor-pointer ${
                          r.enabled
                            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
                            : "bg-slate-200 text-slate-500 dark:bg-slate-800"
                        }`}
                      >
                        {r.enabled ? "启用" : "暂停"}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteRule(r.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                        title="删除规则"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
