"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { FolderKanban, X, Search, Check } from "lucide-react";
import { api } from "@/lib/api";
import type { Asset, AssetGroup } from "@/lib/types";
import { ASSET_TYPE_META, fmtCNY } from "@/lib/format";
import { useAppTheme } from "./ThemeProvider";

const GROUP_COLORS = [
  "#4F46E5",
  "#0EA5E9",
  "#10B981",
  "#D97706",
  "#8B5CF6",
  "#EC4899",
  "#14B8A6",
  "#F97316",
];

interface AssetGroupModalProps {
  open: boolean;
  onClose: () => void;
  assets: Asset[];
  editingGroup?: AssetGroup | null;
  onSaved: () => void;
}

export function AssetGroupModal({
  open,
  onClose,
  assets,
  editingGroup,
  onSaved,
}: AssetGroupModalProps) {
  const { toast } = useAppTheme();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState("#4F46E5");
  const [targetWeight, setTargetWeight] = useState("20");
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [syncToAllocation, setSyncToAllocation] = useState(true);
  const [search, setSearch] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editingGroup) {
      setName(editingGroup.name);
      setDescription(editingGroup.description || "");
      setColor(editingGroup.color || "#4F46E5");
      setTargetWeight(String(editingGroup.target_weight ?? 0));
      setSelectedIds(editingGroup.asset_ids || []);
    } else {
      setName("");
      setDescription("");
      setColor(GROUP_COLORS[Math.floor(Math.random() * GROUP_COLORS.length)]);
      setTargetWeight("20");
      setSelectedIds([]);
      setSyncToAllocation(true);
    }
    setSearch("");
  }, [open, editingGroup]);

  const toggleAsset = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const filteredAssets = useMemo(() => {
    const k = search.trim().toLowerCase();
    if (!k) return assets;
    return assets.filter(
      (a) => a.name.toLowerCase().includes(k) || a.code.toLowerCase().includes(k)
    );
  }, [assets, search]);

  const selectedTotalValue = useMemo(
    () =>
      assets
        .filter((a) => selectedIds.includes(a.id))
        .reduce((sum, a) => sum + (a.market_value || 0), 0),
    [assets, selectedIds]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast("请填写投资组合名称", "error");
      return;
    }
    if (selectedIds.length === 0) {
      toast("请至少勾选 1 只产品加入该组合", "error");
      return;
    }
    setSubmitting(true);
    try {
      if (editingGroup) {
        await api.updateGroup(editingGroup.id, {
          name: name.trim(),
          description: description.trim() || null,
          color,
          target_weight: parseFloat(targetWeight) || 0,
          asset_ids: selectedIds,
        });
        toast(`投资组合「${name.trim()}」已更新`, "success");
      } else {
        await api.createGroup({
          name: name.trim(),
          description: description.trim() || null,
          color,
          target_weight: parseFloat(targetWeight) || 0,
          asset_ids: selectedIds,
          sync_to_allocation: syncToAllocation,
        });
        toast(
          syncToAllocation
            ? `已创建组合「${name.trim()}」并同步至首页资产配置`
            : `已创建组合「${name.trim()}」`,
          "success"
        );
      }
      onSaved();
      onClose();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "保存组合失败", "error");
    } finally {
      setSubmitting(false);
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
            className="relative w-full max-w-xl rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-2xl p-5 sm:p-6 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:pb-6 max-h-[92dvh] overflow-y-auto"
          >
            <div className="sm:hidden w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-700 mx-auto mb-3" />
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-2.5">
                <div
                  className="w-9 h-9 rounded-2xl flex items-center justify-center text-white shadow-sm"
                  style={{ backgroundColor: color }}
                >
                  <FolderKanban className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {editingGroup ? "编辑投资组合" : "手动创建投资组合"}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    将同标的的多只限购基金或场内外产品合并为一个组合统一计算资产与占比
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

            <form onSubmit={handleSubmit} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    组合名称 *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="如：纳斯达克100组合 / 沪深300合集 / 黄金资产组"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    目标仓位占比 (%)
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="100"
                    value={targetWeight}
                    onChange={(e) => setTargetWeight(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 tabular-nums outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    组合说明（可选）
                  </label>
                  <input
                    type="text"
                    placeholder="如：多只限购 QDII 纳指基金汇总"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1.5">
                    图表标识色
                  </label>
                  <div className="flex items-center gap-2">
                    {GROUP_COLORS.map((c) => (
                      <button
                        type="button"
                        key={c}
                        onClick={() => setColor(c)}
                        className={`w-6 h-6 rounded-full transition-transform cursor-pointer flex items-center justify-center ${
                          color === c ? "scale-110 ring-2 ring-offset-2 ring-slate-400 dark:ring-offset-slate-900" : ""
                        }`}
                        style={{ backgroundColor: c }}
                      >
                        {color === c && <Check className="w-3.5 h-3.5 text-white" />}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 多选组合包含的产品 */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-medium text-slate-500">
                    勾选纳入该组合的产品（已选 <strong>{selectedIds.length}</strong> 只 · 合计市值{" "}
                    <strong className="text-indigo-600 dark:text-indigo-400 tabular-nums">
                      {fmtCNY(selectedTotalValue)}
                    </strong>
                    ）
                  </label>
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="搜索产品代码或名称..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="max-h-56 overflow-y-auto rounded-2xl border border-slate-200/80 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
                  {filteredAssets.map((a) => {
                    const checked = selectedIds.includes(a.id);
                    const meta = ASSET_TYPE_META[a.asset_type];
                    return (
                      <label
                        key={a.id}
                        className={`flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer transition-colors ${
                          checked
                            ? "bg-indigo-50/70 dark:bg-indigo-500/10"
                            : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleAsset(a.id)}
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${meta.bg}`}>
                            {meta.short}
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {a.name}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono">{a.code}</div>
                          </div>
                        </div>
                        <div className="text-right tabular-nums shrink-0">
                          <div className="font-semibold text-slate-800 dark:text-slate-100">
                            {fmtCNY(a.market_value, 0)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {a.is_holding || a.market_value > 0 ? "持仓中" : "仅关注"}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {!editingGroup && (
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer bg-indigo-50/60 dark:bg-indigo-500/10 px-3.5 py-2.5 rounded-xl border border-indigo-100 dark:border-indigo-500/20">
                  <input
                    type="checkbox"
                    checked={syncToAllocation}
                    onChange={(e) => setSyncToAllocation(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600"
                  />
                  <span>
                    创建后自动加入首页「资产配置与偏离」（并自动替换成员单品，避免重复统计）
                  </span>
                </label>
              )}

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-500/20 disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? "保存中..." : editingGroup ? "保存修改" : "创建组合"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
