"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  Wallet,
  ChevronDown,
  Check,
  Plus,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import { api, getActiveAccountId, setActiveAccountId } from "@/lib/api";
import type { InvestmentAccount } from "@/lib/types";
import { fmtCNY } from "@/lib/format";
import { useAppTheme } from "./ThemeProvider";

const ACCOUNT_COLORS = [
  "#4F46E5",
  "#0EA5E9",
  "#10B981",
  "#D97706",
  "#8B5CF6",
  "#EC4899",
  "#F97316",
];

interface AccountSwitcherProps {
  activeAccountId: number;
  onSelectAccount: (acc: InvestmentAccount) => void;
  enabled: boolean;
  compact?: boolean;
}

export function AccountSwitcher({
  activeAccountId,
  onSelectAccount,
  enabled,
  compact = false,
}: AccountSwitcherProps) {
  const { toast } = useAppTheme();
  const [accounts, setAccounts] = useState<InvestmentAccount[]>([]);
  const [open, setOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAcc, setEditingAcc] = useState<InvestmentAccount | null>(null);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [color, setColor] = useState("#4F46E5");
  const [submitting, setSubmitting] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  const loadAccounts = useCallback(async () => {
    if (!enabled) return;
    try {
      const list = await api.listAccounts();
      setAccounts(list);
      if (list.length > 0) {
        const stored = getActiveAccountId();
        const found = list.find((a) => a.id === (stored || activeAccountId)) || list[0];
        if (found.id !== activeAccountId || stored !== found.id) {
          setActiveAccountId(found.id);
          onSelectAccount(found);
        }
      }
    } catch {
      // ignore during unauthenticated state
    }
  }, [enabled, activeAccountId, onSelectAccount]);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  useEffect(() => {
    if (compact) return;
    const onDocClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [compact]);

  const currentAcc = accounts.find((a) => a.id === activeAccountId) || accounts[0] || null;

  const handleSelect = (acc: InvestmentAccount) => {
    setOpen(false);
    if (acc.id === activeAccountId) return;
    setActiveAccountId(acc.id);
    onSelectAccount(acc);
    toast(`已切换至投资账户「${acc.name}」`, "info");
  };

  const openCreateModal = () => {
    setOpen(false);
    setEditingAcc(null);
    setName("");
    setDesc("");
    setColor(ACCOUNT_COLORS[accounts.length % ACCOUNT_COLORS.length]);
    setModalOpen(true);
  };

  const openEditModal = (acc: InvestmentAccount, e: React.MouseEvent) => {
    e.stopPropagation();
    setOpen(false);
    setEditingAcc(acc);
    setName(acc.name);
    setDesc(acc.description || "");
    setColor(acc.color || "#4F46E5");
    setModalOpen(true);
  };

  const handleDelete = async (acc: InvestmentAccount, e: React.MouseEvent) => {
    e.stopPropagation();
    if (accounts.length <= 1) {
      toast("至少需要保留 1 个投资账户", "error");
      return;
    }
    if (!window.confirm(`确定删除投资账户「${acc.name}」吗？\n\n该账户下的所有产品、持仓流水、组合与规则将被永久删除（不影响其它账户）。`)) {
      return;
    }
    try {
      await api.deleteAccount(acc.id);
      toast(`已删除投资账户「${acc.name}」`, "info");
      const list = await api.listAccounts();
      setAccounts(list);
      if (acc.id === activeAccountId && list.length > 0) {
        setActiveAccountId(list[0].id);
        onSelectAccount(list[0]);
      }
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "删除账户失败", "error");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast("请填写账户名称", "error");
      return;
    }
    setSubmitting(true);
    try {
      if (editingAcc) {
        const updated = await api.updateAccount(editingAcc.id, {
          name: name.trim(),
          description: desc.trim() || null,
          color,
        });
        toast(`账户「${updated.name}」已更新`, "success");
        await loadAccounts();
      } else {
        const created = await api.createAccount({
          name: name.trim(),
          description: desc.trim() || null,
          color,
        });
        toast(`已创建并切换至新账户「${created.name}」（数据独立隔离）`, "success");
        setActiveAccountId(created.id);
        onSelectAccount(created);
        const list = await api.listAccounts();
        setAccounts(list);
      }
      setModalOpen(false);
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "保存账户失败", "error");
    } finally {
      setSubmitting(false);
    }
  };

  if (!enabled) return null;

  return (
    <div ref={boxRef} className={compact ? "relative" : "relative mb-4"}>
      {compact ? (
        <button
          type="button"
          onClick={() => {
            setOpen((v) => !v);
            if (!open) loadAccounts();
          }}
          className="inline-flex items-center gap-1.5 max-w-[170px] px-2.5 py-1.5 rounded-full bg-slate-100/90 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 active:scale-[0.98] transition-all cursor-pointer"
          title="切换或新建投资账户"
        >
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: currentAcc?.color || "#4F46E5" }}
          />
          <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
            {currentAcc?.name || "默认主账户"}
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => {
            setOpen((v) => !v);
            if (!open) loadAccounts();
          }}
          className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-2xl bg-slate-100/80 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-500/40 transition-colors cursor-pointer"
          title="点击切换或新建投资账户"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-7 h-7 rounded-xl flex items-center justify-center text-white shrink-0 shadow-xs"
              style={{ backgroundColor: currentAcc?.color || "#4F46E5" }}
            >
              <Wallet className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0 text-left">
              <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                {currentAcc?.name || "默认主账户"}
              </div>
              <div className="text-[10px] text-slate-400 tabular-nums truncate">
                {currentAcc
                  ? `${currentAcc.asset_count} 只产品 · ${fmtCNY(currentAcc.total_market_value, 0)}`
                  : "点击切换账户"}
              </div>
            </div>
          </div>
          <ChevronDown
            className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>
      )}

      {/* 下拉账户切换面板（桌面端为下拉框，手机端 compact 通过 Portal 挂载到 body 避开顶栏 backdrop-filter 层叠上下文） */}
      {compact && typeof document !== "undefined"
        ? createPortal(
            <AnimatePresence>
              {open && (
                <div className="fixed inset-0 z-[80] flex items-end justify-center">
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    onClick={() => setOpen(false)}
                    className="absolute inset-0 bg-slate-900/45 backdrop-blur-xs"
                  />
                  <motion.div
                    initial={{ y: "100%" }}
                    animate={{ y: 0 }}
                    exit={{ y: "100%" }}
                    transition={{ type: "spring", stiffness: 380, damping: 34 }}
                    className="relative w-full max-w-lg rounded-t-3xl bg-white dark:bg-slate-900 border-t border-slate-200/90 dark:border-slate-800 shadow-2xl p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] space-y-3"
                  >
                    <div className="w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-700 mx-auto" />
                    <div className="flex items-center justify-between px-1">
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">切换投资账户</h3>
                        <p className="text-[11px] text-slate-400">各账户资产、流水与调仓规则完全独立隔离</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setOpen(false)}
                        className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="max-h-[52vh] overflow-y-auto space-y-1.5">
                      {accounts.map((acc) => {
                        const isActive = acc.id === activeAccountId;
                        return (
                          <div
                            key={acc.id}
                            onClick={() => handleSelect(acc)}
                            className={`flex items-center justify-between gap-2 px-3 py-3 rounded-2xl cursor-pointer transition-colors ${
                              isActive
                                ? "bg-indigo-50/90 dark:bg-indigo-500/15 border border-indigo-200/70 dark:border-indigo-500/30 text-indigo-700 dark:text-indigo-200"
                                : "bg-slate-50/80 dark:bg-slate-800/50 border border-transparent text-slate-700 dark:text-slate-200"
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="w-3 h-3 rounded-full shrink-0"
                                style={{ backgroundColor: acc.color || "#4F46E5" }}
                              />
                              <div className="min-w-0">
                                <div className="text-sm font-semibold truncate flex items-center gap-1.5">
                                  <span>{acc.name}</span>
                                  {isActive && <Check className="w-3.5 h-3.5 text-indigo-500 shrink-0" />}
                                </div>
                                <div className="text-xs text-slate-400 tabular-nums mt-0.5">
                                  {acc.asset_count} 只产品 · {fmtCNY(acc.total_market_value, 0)}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => openEditModal(acc, e)}
                                className="p-2 rounded-xl text-slate-400 hover:text-indigo-600 bg-white/80 dark:bg-slate-900/80 cursor-pointer"
                                title="重命名/修改颜色"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              {accounts.length > 1 && (
                                <button
                                  type="button"
                                  onClick={(e) => handleDelete(acc, e)}
                                  className="p-2 rounded-xl text-slate-400 hover:text-rose-500 bg-white/80 dark:bg-slate-900/80 cursor-pointer"
                                  title="删除账户"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={openCreateModal}
                      className="w-full flex items-center justify-center gap-1.5 py-3 rounded-2xl text-xs font-semibold bg-indigo-600 text-white shadow-sm cursor-pointer active:scale-[0.99]"
                    >
                      <Plus className="w-4 h-4" />
                      新建投资账户
                    </button>
                  </motion.div>
                </div>
              )}
            </AnimatePresence>,
            document.body
          )
        : null}

      <AnimatePresence>
        {open && !compact && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.14 }}
            className="absolute left-0 right-0 mt-1.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-xl p-2 z-50 space-y-1"
          >
            <div className="px-2 py-1 text-[10px] font-semibold text-slate-400 flex items-center justify-between">
              <span>切换投资账户（数据完全隔离）</span>
              <span>{accounts.length} 个</span>
            </div>

            <div className="max-h-60 overflow-y-auto space-y-0.5">
              {accounts.map((acc) => {
                const isActive = acc.id === activeAccountId;
                return (
                  <div
                    key={acc.id}
                    onClick={() => handleSelect(acc)}
                    className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl cursor-pointer transition-colors ${
                      isActive
                        ? "bg-indigo-50/90 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-200"
                        : "hover:bg-slate-100/80 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200"
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: acc.color || "#4F46E5" }}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate flex items-center gap-1">
                          <span>{acc.name}</span>
                          {isActive && <Check className="w-3 h-3 text-indigo-500 shrink-0" />}
                        </div>
                        <div className="text-[10px] text-slate-400 tabular-nums">
                          {acc.asset_count} 只 · {fmtCNY(acc.total_market_value, 0)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shrink-0">
                      <button
                        type="button"
                        onClick={(e) => openEditModal(acc, e)}
                        className="p-1 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-white dark:hover:bg-slate-900 cursor-pointer"
                        title="重命名/修改颜色"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      {accounts.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => handleDelete(acc, e)}
                          className="p-1 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-white dark:hover:bg-slate-900 cursor-pointer"
                          title="删除账户"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-1 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={openCreateModal}
                className="w-full flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-semibold text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                新建投资账户
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 新建 / 编辑账户弹窗（通过 Portal 挂载到 body，手机端底部抽屉） */}
      {typeof document !== "undefined"
        ? createPortal(
            <AnimatePresence>
              {modalOpen && (
                <div className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center p-0 sm:p-4">
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    onClick={() => setModalOpen(false)}
                    className="absolute inset-0 bg-slate-900/40 backdrop-blur-xs"
                  />
                  <motion.div
                    initial={{ opacity: 0, scale: 0.96, y: 24 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96, y: 24 }}
                    className="relative w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-2xl p-5 sm:p-6 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:pb-6 max-h-[92dvh] overflow-y-auto"
                  >
                    <div className="sm:hidden w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-700 mx-auto mb-3" />
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2.5">
                  <div
                    className="w-9 h-9 rounded-2xl flex items-center justify-center text-white"
                    style={{ backgroundColor: color }}
                  >
                    <Wallet className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {editingAcc ? "编辑投资账户" : "新建投资账户"}
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      各账户的资产、持仓、流水、调仓规划与规则完全独立隔离
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setModalOpen(false)}
                  className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    账户名称 *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={64}
                    placeholder="如：实盘定投 / 养老长期账户 / 家人账户 / 模拟策略"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-sm outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    账户备注（选填）
                  </label>
                  <input
                    type="text"
                    placeholder="如：天天基金定投专户 / 华泰券商场内账户"
                    value={desc}
                    onChange={(e) => setDesc(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1.5">
                    账户标识色
                  </label>
                  <div className="flex items-center gap-2">
                    {ACCOUNT_COLORS.map((c) => (
                      <button
                        type="button"
                        key={c}
                        onClick={() => setColor(c)}
                        className={`w-6 h-6 rounded-full cursor-pointer flex items-center justify-center transition-transform ${
                          color === c ? "scale-110 ring-2 ring-offset-2 ring-slate-400 dark:ring-offset-slate-900" : ""
                        }`}
                        style={{ backgroundColor: c }}
                      >
                        {color === c && <Check className="w-3.5 h-3.5 text-white" />}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2 rounded-xl font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? "保存中..." : editingAcc ? "保存修改" : "创建并切换"}
                  </button>
                </div>
              </form>
                  </motion.div>
                </div>
              )}
            </AnimatePresence>,
            document.body
          )
        : null}
    </div>
  );
}
