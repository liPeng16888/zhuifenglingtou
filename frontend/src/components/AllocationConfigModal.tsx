"use client";

import React, { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  SlidersHorizontal,
  X,
  Plus,
  Trash2,
  RotateCcw,
  FolderKanban,
  AlertTriangle,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Asset, AssetGroup, CustomAllocationItem } from "@/lib/types";
import { ASSET_TYPE_META, fmtCNY } from "@/lib/format";
import { useAppTheme } from "./ThemeProvider";

interface AllocationConfigModalProps {
  open: boolean;
  onClose: () => void;
  items: CustomAllocationItem[];
  overlapWarning?: string | null;
  assets: Asset[];
  groups: AssetGroup[];
  onUpdated: () => void;
  onCreateGroupClick?: () => void;
}

export function AllocationConfigModal({
  open,
  onClose,
  items,
  overlapWarning,
  assets,
  groups,
  onUpdated,
  onCreateGroupClick,
}: AllocationConfigModalProps) {
  const { toast } = useAppTheme();
  const [addTab, setAddTab] = useState<"group" | "asset">("group");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [weightEdits, setWeightEdits] = useState<Record<number, string>>({});

  const addedGroupIds = useMemo(
    () => new Set(items.filter((i) => i.item_type === "group" && i.group_id).map((i) => i.group_id!)),
    [items]
  );
  const addedAssetIds = useMemo(
    () => new Set(items.filter((i) => i.item_type === "asset" && i.asset_id).map((i) => i.asset_id!)),
    [items]
  );

  const availableGroups = useMemo(
    () => groups.filter((g) => !addedGroupIds.has(g.id)),
    [groups, addedGroupIds]
  );
  const availableAssets = useMemo(
    () => assets.filter((a) => !addedAssetIds.has(a.id)),
    [assets, addedAssetIds]
  );

  const targetSum = items.reduce((s, x) => s + (x.target_weight || 0), 0);

  const handleAddGroup = async (g: AssetGroup) => {
    setBusyId(`g-${g.id}`);
    try {
      await api.addAllocationItem({
        item_type: "group",
        group_id: g.id,
        target_weight: g.target_weight,
        color: g.color,
      });
      toast(`已将组合「${g.name}」加入配置表`, "success");
      onUpdated();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "添加失败", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleAddAsset = async (a: Asset) => {
    setBusyId(`a-${a.id}`);
    try {
      await api.addAllocationItem({
        item_type: "asset",
        asset_id: a.id,
        target_weight: a.target_weight,
      });
      toast(`已将产品「${a.name}」加入配置表`, "success");
      onUpdated();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "添加失败", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (id: number) => {
    setBusyId(`del-${id}`);
    try {
      await api.deleteAllocationItem(id);
      toast("已从首页资产配置中移除", "info");
      onUpdated();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "移除失败", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveWeight = async (item: CustomAllocationItem) => {
    const raw = weightEdits[item.id];
    if (raw === undefined) return;
    const val = parseFloat(raw);
    if (Number.isNaN(val) || val < 0 || val > 100) return;
    if (Math.abs(val - item.target_weight) < 0.01) return;
    try {
      await api.updateAllocationItem(item.id, { target_weight: val });
      toast(`已更新「${item.name}」目标占比为 ${val}%`, "success");
      onUpdated();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "更新失败", "error");
    }
  };

  const handleReset = async () => {
    try {
      await api.resetAllocations();
      toast("已按当前全部投资组合与未分组持仓自动填充", "success");
      onUpdated();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "重置失败", "error");
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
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
            className="relative w-full max-w-2xl rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-2xl p-5 sm:p-6 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:pb-6 max-h-[92dvh] overflow-y-auto space-y-5"
          >
            <div className="sm:hidden w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-700 mx-auto -mt-1" />
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <SlidersHorizontal className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    管理「资产配置与偏离」展示项
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    自由添加或移除单个产品与手动组合，组合将按成员合计资产呈现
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

            {overlapWarning && (
              <div className="rounded-2xl bg-amber-50/90 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{overlapWarning}</span>
              </div>
            )}

            {/* 当前已加入的配置项 */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-800 dark:text-slate-100">
                  已纳入展示与核算（{items.length} 项）
                </span>
                <div className="flex items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
                      Math.abs(targetSum - 100) < 0.1
                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                        : "bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300"
                    }`}
                  >
                    目标合计 {targetSum.toFixed(1)}%
                  </span>
                  <button
                    onClick={handleReset}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-indigo-600 cursor-pointer"
                    title="按所有投资组合 + 未分组持仓自动重置"
                  >
                    <RotateCcw className="w-3 h-3" />
                    自动重置
                  </button>
                </div>
              </div>

              {items.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
                  尚未添加任何产品或组合，请在下方选择添加。
                </div>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {items.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: item.color }}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {item.name}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${
                                item.item_type === "group"
                                  ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300"
                                  : "bg-slate-200/70 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                              }`}
                            >
                              {item.item_type === "group" ? `组合·${item.member_count}只` : item.code}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400 tabular-nums mt-0.5">
                            {item.item_type === "group" ? "合计市值 " : "市值 "}
                            {fmtCNY(item.market_value, 0)} · 实际占比 {item.actual_weight.toFixed(1)}%
                            {(item.pending_drip_total ?? 0) > 0 && (
                              <span className="text-sky-600 dark:text-sky-400">
                                {" "}· +待滴灌 {fmtCNY(item.pending_drip_total, 0)} (有效 {(item.effective_weight ?? item.actual_weight).toFixed(1)}%)
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="flex items-center gap-1">
                          <span className="text-[10px] text-slate-400">目标</span>
                          <input
                            type="number"
                            step="1"
                            min="0"
                            max="100"
                            value={weightEdits[item.id] ?? String(item.target_weight)}
                            onChange={(e) =>
                              setWeightEdits((prev) => ({ ...prev, [item.id]: e.target.value }))
                            }
                            onBlur={() => handleSaveWeight(item)}
                            className="w-14 text-right rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-1 text-xs font-bold tabular-nums outline-none focus:border-indigo-500"
                          />
                          <span className="text-slate-400">%</span>
                        </div>
                        <button
                          onClick={() => handleRemove(item.id)}
                          disabled={busyId === `del-${item.id}`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                          title="从配置表中移除"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 下方：添加新的组合或单个产品 */}
            <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs">
                  <button
                    onClick={() => setAddTab("group")}
                    className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                      addTab === "group"
                        ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs"
                        : "text-slate-500"
                    }`}
                  >
                    添加投资组合 ({availableGroups.length})
                  </button>
                  <button
                    onClick={() => setAddTab("asset")}
                    className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                      addTab === "asset"
                        ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs"
                        : "text-slate-500"
                    }`}
                  >
                    添加单个产品 ({availableAssets.length})
                  </button>
                </div>

                {onCreateGroupClick && (
                  <button
                    onClick={() => {
                      onClose();
                      onCreateGroupClick();
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                  >
                    <FolderKanban className="w-3.5 h-3.5" />
                    新建投资组合
                  </button>
                )}
              </div>

              {addTab === "group" ? (
                availableGroups.length === 0 ? (
                  <div className="py-5 text-center text-xs text-slate-400 bg-slate-50/70 dark:bg-slate-950/40 rounded-2xl">
                    {groups.length === 0
                      ? "你还没有创建投资组合，点击右上角「新建投资组合」或前往资产页创建。"
                      : "所有已创建的投资组合都已添加到上方配置表中。"}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                    {availableGroups.map((g) => (
                      <div
                        key={g.id}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200/70 dark:border-slate-800 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold flex items-center gap-1.5 truncate">
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: g.color }} />
                            <span className="truncate">{g.name}</span>
                          </div>
                          <div className="text-[10px] text-slate-400 tabular-nums mt-0.5">
                            含 {g.member_count} 只 · 合计 {fmtCNY(g.market_value, 0)}
                          </div>
                        </div>
                        <button
                          onClick={() => handleAddGroup(g)}
                          disabled={busyId === `g-${g.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-semibold hover:bg-indigo-100 shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          添加
                        </button>
                      </div>
                    ))}
                  </div>
                )
              ) : availableAssets.length === 0 ? (
                <div className="py-5 text-center text-xs text-slate-400 bg-slate-50/70 dark:bg-slate-950/40 rounded-2xl">
                  所有产品均已添加到上方配置表中。
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                  {availableAssets.map((a) => {
                    const meta = ASSET_TYPE_META[a.asset_type];
                    return (
                      <div
                        key={a.id}
                        className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200/70 dark:border-slate-800 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold flex items-center gap-1.5 truncate">
                            <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold shrink-0 ${meta.bg}`}>
                              {meta.short}
                            </span>
                            <span className="truncate">{a.name}</span>
                          </div>
                          <div className="text-[10px] text-slate-400 tabular-nums mt-0.5">
                            {a.code} · 市值 {fmtCNY(a.market_value, 0)}
                          </div>
                        </div>
                        <button
                          onClick={() => handleAddAsset(a)}
                          disabled={busyId === `a-${a.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-semibold hover:bg-indigo-100 shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          添加
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
