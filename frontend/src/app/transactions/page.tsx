"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Trash2, Filter, ClipboardCheck, CalendarClock, Pencil, Check, X } from "lucide-react";
import { api } from "@/lib/api";
import type { Asset, TransactionItem } from "@/lib/types";
import { fmtCNY, fmtDateTime, TX_TYPE_LABELS } from "@/lib/format";
import { useAppTheme } from "@/components/ThemeProvider";
import { TransactionModal } from "@/components/TransactionModal";
import { InitialHoldingModal } from "@/components/InitialHoldingModal";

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
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editPrice, setEditPrice] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editFee, setEditFee] = useState("");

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
    return { buySum, sellSum, feeSum, count: filtered.length };
  }, [filtered]);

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
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            定投流水
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            完整记录每一笔定投、加仓、调仓与分红，自动核算加权持仓成本与年化 XIRR
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleRunDueDca}
            disabled={runningDca}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-2xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-indigo-300 cursor-pointer disabled:opacity-60"
          >
            <CalendarClock className="w-3.5 h-3.5 text-indigo-500" />
            {runningDca ? "检测中..." : "执行今日到期定投"}
          </button>
          <button
            onClick={() => setInitModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-2xl text-xs font-semibold bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/25 hover:bg-emerald-100 cursor-pointer"
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            期初持仓批量导入
          </button>
          <button
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-500/20 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            记一笔交易
          </button>
        </div>
      </div>

      {/* 统计概览 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-card rounded-3xl p-4">
          <div className="text-xs text-slate-400">累计投入总额</div>
          <div className="text-xl font-bold tabular-nums mt-1.5">{fmtCNY(stats.buySum)}</div>
        </div>
        <div className="glass-card rounded-3xl p-4">
          <div className="text-xs text-slate-400">累计卖出回笼</div>
          <div className="text-xl font-bold tabular-nums mt-1.5">{fmtCNY(stats.sellSum)}</div>
        </div>
        <div className="glass-card rounded-3xl p-4">
          <div className="text-xs text-slate-400">累计交易手续费</div>
          <div className="text-xl font-bold tabular-nums mt-1.5 text-amber-600 dark:text-amber-400">
            {fmtCNY(stats.feeSum)}
          </div>
        </div>
        <div className="glass-card rounded-3xl p-4">
          <div className="text-xs text-slate-400">筛选记录笔数</div>
          <div className="text-xl font-bold tabular-nums mt-1.5">{stats.count} 笔</div>
        </div>
      </div>

      {/* 筛选栏 + 流水表 */}
      <div className="glass-card rounded-3xl p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
            <Filter className="w-3.5 h-3.5" /> 筛选
          </span>
          <select
            value={filterAsset}
            onChange={(e) => setFilterAsset(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs outline-none focus:border-indigo-500"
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
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-1.5 text-xs outline-none focus:border-indigo-500"
          >
            <option value="all">全部类型</option>
            {Object.entries(TX_TYPE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto">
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
                  return (
                    <tr key={tx.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                      <td className="py-3 pr-3 tabular-nums text-slate-500 whitespace-nowrap">
                        {fmtDateTime(tx.tx_date)}
                      </td>
                      <td className="py-3 px-2">
                        <div className="font-semibold text-slate-800 dark:text-slate-100">{tx.asset_name}</div>
                        <div className="text-[11px] text-slate-400 font-mono">{tx.asset_code}</div>
                      </td>
                      <td className="py-3 px-2">
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${badge.badge}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="py-3 px-2 text-right tabular-nums">
                        {editingId === tx.id ? (
                          <input
                            type="number"
                            step="0.0001"
                            value={editPrice}
                            onChange={(e) => setEditPrice(e.target.value)}
                            className="w-20 text-right rounded-lg border border-indigo-400 bg-white dark:bg-slate-950 px-1.5 py-1 text-xs"
                          />
                        ) : (
                          `¥${tx.price.toFixed(4)}`
                        )}
                      </td>
                      <td className="py-3 px-2 text-right tabular-nums">{tx.shares.toFixed(4)}</td>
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
                        {editingId === tx.id ? (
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
                        {editingId === tx.id ? (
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
                            <button
                              onClick={() => startEdit(tx)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 cursor-pointer"
                              title="微调成交价/金额/手续费"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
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
