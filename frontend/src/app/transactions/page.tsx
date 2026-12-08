"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Trash2, Filter, ClipboardCheck, CalendarClock, Pencil, Check, X, Clock, CheckCircle2 } from "lucide-react";
import { api } from "@/lib/api";
import type { Asset, TransactionItem } from "@/lib/types";
import { fmtCNY, fmtDateTime, fmtShares, TX_TYPE_LABELS } from "@/lib/format";
import { useAppTheme } from "@/components/ThemeProvider";
import { TransactionModal } from "@/components/TransactionModal";
import { InitialHoldingModal } from "@/components/InitialHoldingModal";
import { MobileSection } from "@/components/MobileSection";

export default function TransactionsPage() {
  const { toast } = useAppTheme();
  const [txs, setTxs] = useState<TransactionItem[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterAsset, setFilterAsset] = useState<string>("all");
  const [filterType, setFilterType] = useState<string>("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [initModalOpen, setInitModalOpen] = useState(false);
  const [runningDca, setRunningDca] = useState(false);
  const [settling, setSettling] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [editPrice, setEditPrice] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editFee, setEditFee] = useState("");
  const [confirmPrice, setConfirmPrice] = useState("");
  const [confirmShares, setConfirmShares] = useState("");
  const [confirmFee, setConfirmFee] = useState("");

  const loadAll = useCallback(async () => {
    try {
      const [txList, assetList] = await Promise.all([api.listTransactions(), api.listAssets()]);
      setTxs(txList);
      setAssets(assetList);
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "加载交易流水失败", "error");
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const filtered = useMemo(() => {
    return txs.filter((t) => {
      if (filterAsset !== "all" && String(t.asset_id) !== filterAsset) return false;
      if (filterType !== "all" && t.tx_type !== filterType) return false;
      return true;
    });
  }, [txs, filterAsset, filterType]);

  const stats = useMemo(() => {
    const buySum = filtered
      .filter((t) => ["dca", "buy", "rebalance_buy"].includes(t.tx_type))
      .reduce((acc, t) => acc + t.amount, 0);
    const sellSum = filtered
      .filter((t) => ["sell", "rebalance_sell"].includes(t.tx_type))
      .reduce((acc, t) => acc + t.amount, 0);
    const feeSum = filtered.reduce((acc, t) => acc + (t.fee || 0), 0);
    const pendingList = txs.filter((t) => t.status === "pending");
    const pendingSum = pendingList.reduce((acc, t) => acc + t.amount, 0);
    return {
      buySum,
      sellSum,
      feeSum,
      count: filtered.length,
      pendingCount: pendingList.length,
      pendingSum,
    };
  }, [filtered, txs]);

  const handleSettlePending = async () => {
    setSettling(true);
    try {
      const res = await api.settlePendingTransactions(undefined, false);
      if (res.settled_count > 0) {
        toast(
          `已按对应交易日正式净值自动确认 ${res.settled_count} 笔在途份额${
            res.remaining_pending > 0 ? `（仍有 ${res.remaining_pending} 笔等待净值公布）` : ""
          }`,
          "success"
        );
      } else {
        toast(`待确认记录的对应日期正式净值尚未公布（仍余 ${res.remaining_pending} 笔在途）`, "info");
      }
      await loadAll();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "自动确认失败", "error");
    } finally {
      setSettling(false);
    }
  };

  const startConfirm = (tx: TransactionItem) => {
    const a = assets.find((x) => x.id === tx.asset_id);
    setConfirmingId(tx.id);
    setEditingId(null);
    setConfirmPrice(a && a.price_cny > 0 ? String(a.price_cny) : "");
    setConfirmShares("");
    setConfirmFee(String(tx.fee || 0));
  };

  const submitConfirm = async (txId: number) => {
    try {
      const pVal = parseFloat(confirmPrice);
      const sVal = parseFloat(confirmShares);
      const fVal = parseFloat(confirmFee);
      if ((Number.isNaN(pVal) || pVal <= 0) && (Number.isNaN(sVal) || sVal <= 0)) {
        toast("请填写确认净值或确认份额", "error");
        return;
      }
      await api.confirmTransaction(txId, {
        price: !Number.isNaN(pVal) && pVal > 0 ? pVal : undefined,
        shares: !Number.isNaN(sVal) && sVal > 0 ? sVal : undefined,
        fee: !Number.isNaN(fVal) && fVal >= 0 ? fVal : undefined,
      });
      toast("该笔在途资金已手动确认份额，持仓与收益已更新", "success");
      setConfirmingId(null);
      await loadAll();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "确认份额失败", "error");
    }
  };

  const handleRunDueDca = async () => {
    setRunningDca(true);
    try {
      const res = await api.runAutoDcaNow(undefined, true);
      if (res.recorded_count > 0) {
        toast(`已自动记入 ${res.recorded_count} 笔今日到期定投流水`, "success");
      } else if (res.skipped_count > 0) {
        toast(`今日有 ${res.skipped_count} 笔因限购/暂停申购跳过，请在预警消息中查看`, "info");
      } else {
        toast("今日暂无到期且未记账的自动定投计划", "info");
      }
      await loadAll();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "执行失败", "error");
    } finally {
      setRunningDca(false);
    }
  };

  const startEdit = (tx: TransactionItem) => {
    setEditingId(tx.id);
    setEditPrice(String(tx.price));
    setEditAmount(String(tx.amount));
    setEditFee(String(tx.fee));
  };

  const saveEdit = async (txId: number) => {
    try {
      await api.updateTransaction(txId, {
        price: parseFloat(editPrice),
        amount: parseFloat(editAmount),
        fee: parseFloat(editFee) || 0,
      });
      toast("流水已更新，持仓成本已自动重算", "success");
      setEditingId(null);
      await loadAll();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "修改失败", "error");
    }
  };

  const handleDelete = async (id: number) => {
    if (!window.confirm("确定删除这条交易记录吗？删除后持仓将自动重算。")) return;
    try {
      await api.deleteTransaction(id);
      toast("记录已删除", "info");
      await loadAll();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "删除失败", "error");
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            定投流水
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            完整记录每一笔定投、加仓、调仓与分红，自动核算加权持仓成本与年化 XIRR
          </p>
        </div>
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
          <button
            onClick={handleRunDueDca}
            disabled={runningDca}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-2xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-indigo-300 cursor-pointer disabled:opacity-60 active:scale-[0.98]"
          >
            <CalendarClock className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            <span className="truncate">{runningDca ? "检测中..." : "执行到期定投"}</span>
          </button>
          <button
            onClick={() => setInitModalOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-2xl text-xs font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/25 hover:bg-emerald-100 cursor-pointer active:scale-[0.98]"
          >
            <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">期初批量导入</span>
          </button>
          <button
            onClick={() => setModalOpen(true)}
            className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-500/20 cursor-pointer active:scale-[0.98]"
          >
            <Plus className="w-4 h-4" />
            记一笔交易
          </button>
        </div>
      </div>

      {/* 统计概览（手机端折叠栏，一行速览核心汇总，点开看 4 项明细） */}
      <MobileSection
        title="资金投入与费用统计"
        summary={`投入 ${fmtCNY(stats.buySum, 0)} · 手续费 ${fmtCNY(stats.feeSum)} · ${stats.count} 笔`}
        icon={<Filter className="w-3.5 h-3.5 text-indigo-500" />}
        defaultOpen={false}
        breakpoint="md"
        className="glass-card rounded-3xl md:bg-transparent md:border-0 md:shadow-none"
        bodyClassName="p-3.5 md:p-0"
      >
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          <div className="glass-card rounded-2xl sm:rounded-3xl p-3.5 sm:p-4">
            <div className="text-[11px] sm:text-xs text-slate-400">累计投入总额</div>
            <div className="text-lg sm:text-xl font-bold tabular-nums mt-1 sm:mt-1.5 truncate">{fmtCNY(stats.buySum)}</div>
          </div>
          <div className="glass-card rounded-2xl sm:rounded-3xl p-3.5 sm:p-4">
            <div className="text-[11px] sm:text-xs text-slate-400">累计卖出回笼</div>
            <div className="text-lg sm:text-xl font-bold tabular-nums mt-1 sm:mt-1.5 truncate">{fmtCNY(stats.sellSum)}</div>
          </div>
          <div className="glass-card rounded-2xl sm:rounded-3xl p-3.5 sm:p-4">
            <div className="text-[11px] sm:text-xs text-slate-400">累计交易手续费</div>
            <div className="text-lg sm:text-xl font-bold tabular-nums mt-1 sm:mt-1.5 text-amber-600 dark:text-amber-400 truncate">
              {fmtCNY(stats.feeSum)}
            </div>
          </div>
          <div className="glass-card rounded-2xl sm:rounded-3xl p-3.5 sm:p-4">
            <div className="text-[11px] sm:text-xs text-slate-400">筛选记录笔数</div>
            <div className="text-lg sm:text-xl font-bold tabular-nums mt-1 sm:mt-1.5">{stats.count} 笔</div>
          </div>
        </div>
      </MobileSection>

      {/* 在途/待确认资金提醒横幅 */}
      {stats.pendingCount > 0 && (
        <div className="rounded-3xl bg-amber-50/80 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <Clock className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold">
                当前有 {stats.pendingCount} 笔在途待确认交易，合计 {fmtCNY(stats.pendingSum)}
              </div>
              <div className="text-[11px] text-amber-700/90 dark:text-amber-300/80 mt-0.5">
                已计入总资产与仓位占比但不产生虚假盈亏；QDII / 场外基金正式净值公布后将自动折算份额，也可在下方手动填入净值/份额立即确认。
              </div>
            </div>
          </div>
          <button
            onClick={handleSettlePending}
            disabled={settling}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white shadow-xs cursor-pointer disabled:opacity-60 shrink-0 w-fit"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {settling ? "检查净值中..." : "检查净值并自动确认"}
          </button>
        </div>
      )}

      {/* 筛选栏 + 流水表（手机端卡片 + PC端表格） */}
      <div className="glass-card rounded-3xl p-4 sm:p-5 space-y-4">
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2.5 sm:gap-3">
          <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <Filter className="w-3.5 h-3.5" /> 筛选
          </span>
          <select
            value={filterAsset}
            onChange={(e) => setFilterAsset(e.target.value)}
            className="w-full sm:w-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 sm:py-1.5 text-xs outline-none focus:border-indigo-500"
          >
            <option value="all">全部标的</option>
            {assets.map((a) => (
              <option key={a.id} value={String(a.id)}>
                {a.name} ({a.code})
              </option>
            ))}
          </select>
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="w-full sm:w-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 sm:py-1.5 text-xs outline-none focus:border-indigo-500"
          >
            <option value="all">全部类型</option>
            {Object.entries(TX_TYPE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </div>

        {/* 手机端流水卡片列表 (< md) */}
        <div className="md:hidden space-y-2.5">
          {loading ? (
            <div className="py-10 text-center text-xs text-slate-400">加载中...</div>
          ) : filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">暂无交易流水</div>
          ) : (
            filtered.map((tx) => {
              const badge = TX_TYPE_LABELS[tx.tx_type] || {
                label: tx.tx_type,
                badge: "bg-slate-100 text-slate-600",
              };
              const isPending = tx.status === "pending";
              const isConfirming = confirmingId === tx.id;
              const isEditing = editingId === tx.id;
              return (
                <div
                  key={tx.id}
                  className={`p-3.5 rounded-2xl border space-y-2.5 text-xs ${
                    isPending
                      ? "bg-amber-50/50 dark:bg-amber-500/8 border-amber-200/70 dark:border-amber-500/25"
                      : "bg-slate-50/80 dark:bg-slate-900/60 border-slate-100 dark:border-slate-800"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${badge.badge}`}>
                          {badge.label}
                        </span>
                        {isPending && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
                            <Clock className="w-2.5 h-2.5" />
                            在途待确认
                          </span>
                        )}
                      </div>
                      <div className="font-bold text-slate-900 dark:text-white mt-1 truncate">
                        {tx.asset_name}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                        {tx.asset_code} · {fmtDateTime(tx.tx_date)}
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        {fmtCNY(tx.amount)}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        手续费 {fmtCNY(tx.fee)}
                      </div>
                    </div>
                  </div>

                  {/* 价格与份额概览 */}
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums bg-white/80 dark:bg-slate-950/60 rounded-xl px-3 py-2 border border-slate-200/50 dark:border-slate-800/70">
                    <span>
                      单价：
                      <strong className="text-slate-800 dark:text-slate-200">
                        {isPending ? "待公布" : `¥${tx.price.toFixed(4)}`}
                      </strong>
                    </span>
                    <span>
                      份额：
                      <strong className="text-slate-800 dark:text-slate-200">
                        {isPending ? "待折算" : fmtShares(tx.shares, tx.asset_type)}
                      </strong>
                    </span>
                  </div>

                  {isPending && tx.confirm_nav_date && (
                    <div className="text-[11px] text-amber-600 dark:text-amber-400 tabular-nums">
                      待 {tx.confirm_nav_date} 净值公布后自动折算
                    </div>
                  )}

                  {tx.note && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 break-words">
                      备注：{tx.note}
                    </div>
                  )}

                  {/* 手机端展开式确认份额表单 */}
                  {isConfirming && (
                    <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200/70 dark:border-emerald-500/25 space-y-2.5">
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[10px] text-slate-500 mb-1">确认净值</label>
                          <input
                            type="number"
                            step="0.0001"
                            placeholder="净值"
                            value={confirmPrice}
                            onChange={(e) => setConfirmPrice(e.target.value)}
                            className="w-full rounded-lg border border-emerald-400 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500 mb-1">份额(选填)</label>
                          <input
                            type="number"
                            step="0.0001"
                            placeholder="份额"
                            value={confirmShares}
                            onChange={(e) => setConfirmShares(e.target.value)}
                            className="w-full rounded-lg border border-emerald-400 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500 mb-1">手续费</label>
                          <input
                            type="number"
                            step="0.01"
                            value={confirmFee}
                            onChange={(e) => setConfirmFee(e.target.value)}
                            className="w-full rounded-lg border border-emerald-400 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs tabular-nums"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          onClick={() => setConfirmingId(null)}
                          className="py-2 rounded-xl text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                        >
                          取消
                        </button>
                        <button
                          onClick={() => submitConfirm(tx.id)}
                          className="py-2 rounded-xl text-xs font-semibold bg-emerald-600 text-white"
                        >
                          提交确认份额
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 手机端展开式编辑表单 */}
                  {isEditing && (
                    <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-500/10 border border-indigo-200/70 dark:border-indigo-500/25 space-y-2.5">
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[10px] text-slate-500 mb-1">成交单价</label>
                          <input
                            type="number"
                            step="0.0001"
                            value={editPrice}
                            onChange={(e) => setEditPrice(e.target.value)}
                            className="w-full rounded-lg border border-indigo-400 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500 mb-1">成交金额</label>
                          <input
                            type="number"
                            step="0.01"
                            value={editAmount}
                            onChange={(e) => setEditAmount(e.target.value)}
                            className="w-full rounded-lg border border-indigo-400 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500 mb-1">手续费</label>
                          <input
                            type="number"
                            step="0.01"
                            value={editFee}
                            onChange={(e) => setEditFee(e.target.value)}
                            className="w-full rounded-lg border border-indigo-400 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs tabular-nums"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          onClick={() => setEditingId(null)}
                          className="py-2 rounded-xl text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                        >
                          取消
                        </button>
                        <button
                          onClick={() => saveEdit(tx.id)}
                          className="py-2 rounded-xl text-xs font-semibold bg-indigo-600 text-white"
                        >
                          保存修改
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 底部操作按钮 */}
                  {!isConfirming && !isEditing && (
                    <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-200/60 dark:border-slate-800/70">
                      {isPending && (
                        <button
                          onClick={() => startConfirm(tx)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/30"
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          确认份额
                        </button>
                      )}
                      {!isPending && (
                        <button
                          onClick={() => startEdit(tx)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                        >
                          <Pencil className="w-3 h-3" />
                          编辑
                        </button>
                      )}
                      <button
                        onClick={() => handleDelete(tx.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-medium bg-rose-50/70 dark:bg-rose-500/10 text-rose-600 dark:text-rose-400"
                      >
                        <Trash2 className="w-3 h-3" />
                        删除
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-medium text-slate-400">
                <th className="pb-2.5 pr-3">时间</th>
                <th className="pb-2.5 px-2">产品</th>
                <th className="pb-2.5 px-2">类型</th>
                <th className="pb-2.5 px-2 text-right">成交单价</th>
                <th className="pb-2.5 px-2 text-right">份额 / 数量</th>
                <th className="pb-2.5 px-2 text-right">成交金额</th>
                <th className="pb-2.5 px-2 text-right">手续费</th>
                <th className="pb-2.5 px-2">备注</th>
                <th className="pb-2.5 pl-2 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100/80 dark:divide-slate-800/70 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">加载中...</td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-400">暂无交易流水</td>
                </tr>
              ) : (
                filtered.map((tx) => {
                  const badge = TX_TYPE_LABELS[tx.tx_type] || {
                    label: tx.tx_type,
                    badge: "bg-slate-100 text-slate-600",
                  };
                  const isPending = tx.status === "pending";
                  return (
                    <tr
                      key={tx.id}
                      className={
                        isPending
                          ? "bg-amber-50/40 dark:bg-amber-500/5 hover:bg-amber-50/70 dark:hover:bg-amber-500/10"
                          : "hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                      }
                    >
                      <td className="py-3 pr-3 tabular-nums text-slate-500 whitespace-nowrap">
                        <div>{fmtDateTime(tx.tx_date)}</div>
                        {isPending && tx.confirm_nav_date && (
                          <div className="text-[10px] text-amber-600 dark:text-amber-400">
                            待 {tx.confirm_nav_date} 净值
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-2">
                        <div className="font-semibold text-slate-800 dark:text-slate-100">{tx.asset_name}</div>
                        <div className="text-[11px] text-slate-400 font-mono">{tx.asset_code}</div>
                      </td>
                      <td className="py-3 px-2 whitespace-nowrap">
                        <div className="flex items-center gap-1 flex-wrap">
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${badge.badge}`}>
                            {badge.label}
                          </span>
                          {isPending && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
                              <Clock className="w-2.5 h-2.5" />
                              在途待确认
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-2 text-right tabular-nums">
                        {confirmingId === tx.id ? (
                          <input
                            type="number"
                            step="0.0001"
                            placeholder="确认净值"
                            value={confirmPrice}
                            onChange={(e) => setConfirmPrice(e.target.value)}
                            className="w-20 text-right rounded-lg border border-emerald-400 bg-white dark:bg-slate-950 px-1.5 py-1 text-xs"
                          />
                        ) : editingId === tx.id ? (
                          <input
                            type="number"
                            step="0.0001"
                            value={editPrice}
                            onChange={(e) => setEditPrice(e.target.value)}
                            className="w-20 text-right rounded-lg border border-indigo-400 bg-white dark:bg-slate-950 px-1.5 py-1 text-xs"
                          />
                        ) : isPending ? (
                          <span className="text-amber-600 dark:text-amber-400 text-[11px]">待公布</span>
                        ) : (
                          `¥${tx.price.toFixed(4)}`
                        )}
                      </td>
                      <td className="py-3 px-2 text-right tabular-nums">
                        {confirmingId === tx.id ? (
                          <input
                            type="number"
                            step="0.0001"
                            placeholder="份额(选填)"
                            value={confirmShares}
                            onChange={(e) => setConfirmShares(e.target.value)}
                            className="w-20 text-right rounded-lg border border-emerald-400 bg-white dark:bg-slate-950 px-1.5 py-1 text-xs"
                          />
                        ) : isPending ? (
                          <span className="text-amber-600 dark:text-amber-400 text-[11px]">待折算</span>
                        ) : (
                          fmtShares(tx.shares, tx.asset_type)
                        )}
                      </td>
                      <td className="py-3 px-2 text-right font-semibold tabular-nums">
                        {editingId === tx.id ? (
                          <input
                            type="number"
                            step="0.01"
                            value={editAmount}
                            onChange={(e) => setEditAmount(e.target.value)}
                            className="w-24 text-right rounded-lg border border-indigo-400 bg-white dark:bg-slate-950 px-1.5 py-1 text-xs"
                          />
                        ) : (
                          fmtCNY(tx.amount)
                        )}
                      </td>
                      <td className="py-3 px-2 text-right tabular-nums text-slate-400">
                        {confirmingId === tx.id ? (
                          <input
                            type="number"
                            step="0.01"
                            value={confirmFee}
                            onChange={(e) => setConfirmFee(e.target.value)}
                            className="w-16 text-right rounded-lg border border-emerald-400 bg-white dark:bg-slate-950 px-1.5 py-1 text-xs"
                          />
                        ) : editingId === tx.id ? (
                          <input
                            type="number"
                            step="0.01"
                            value={editFee}
                            onChange={(e) => setEditFee(e.target.value)}
                            className="w-16 text-right rounded-lg border border-indigo-400 bg-white dark:bg-slate-950 px-1.5 py-1 text-xs"
                          />
                        ) : (
                          fmtCNY(tx.fee)
                        )}
                      </td>
                      <td className="py-3 px-2 text-slate-500 max-w-[180px] truncate">{tx.note || "--"}</td>
                      <td className="py-3 pl-2 text-right whitespace-nowrap">
                        {confirmingId === tx.id ? (
                          <span className="inline-flex items-center gap-1">
                            <button
                              onClick={() => submitConfirm(tx.id)}
                              className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-[11px] font-semibold bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer"
                              title="提交确认份额"
                            >
                              <Check className="w-3 h-3" />
                              确认
                            </button>
                            <button
                              onClick={() => setConfirmingId(null)}
                              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              title="取消"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </span>
                        ) : editingId === tx.id ? (
                          <span className="inline-flex items-center gap-1">
                            <button
                              onClick={() => saveEdit(tx.id)}
                              className="p-1.5 rounded-lg text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 cursor-pointer"
                              title="保存修改"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => setEditingId(null)}
                              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              title="取消"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            {isPending && (
                              <button
                                onClick={() => startConfirm(tx)}
                                className="inline-flex items-center gap-0.5 px-2 py-1 rounded-lg text-[11px] font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/30 hover:bg-emerald-100 cursor-pointer"
                                title="手动填入净值或份额立即确认"
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                确认份额
                              </button>
                            )}
                            {!isPending && (
                              <button
                                onClick={() => startEdit(tx)}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 cursor-pointer"
                                title="微调成交价/金额/手续费"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              onClick={() => handleDelete(tx.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                              title="删除/撤销记录"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <TransactionModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        assets={assets}
        onSuccess={loadAll}
      />

      <InitialHoldingModal
        open={initModalOpen}
        onClose={() => setInitModalOpen(false)}
        assets={assets}
        onSuccess={loadAll}
      />
    </div>
  );
}
