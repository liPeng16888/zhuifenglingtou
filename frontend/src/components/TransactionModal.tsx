"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { X, Calculator, Clock } from "lucide-react";
import { api } from "@/lib/api";
import type { Asset } from "@/lib/types";
import { useAppTheme } from "./ThemeProvider";

interface TransactionModalProps {
  open: boolean;
  onClose: () => void;
  assets: Asset[];
  defaultAssetId?: number;
  onSuccess: () => void;
}

export function TransactionModal({
  open,
  onClose,
  assets,
  defaultAssetId,
  onSuccess,
}: TransactionModalProps) {
  const { toast } = useAppTheme();
  const [assetId, setAssetId] = useState<number>(defaultAssetId || assets[0]?.id || 0);
  const [txType, setTxType] = useState("dca");
  const [txDate, setTxDate] = useState(() => new Date().toISOString().slice(0, 16));
  const [amount, setAmount] = useState("1000");
  const [price, setPrice] = useState("");
  const [fee, setFee] = useState("0");
  const [isPending, setIsPending] = useState(false);
  const [confirmNavDate, setConfirmNavDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [syncFunding, setSyncFunding] = useState(true);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const selectedAsset = assets.find((a) => a.id === assetId);
  const canBePending = ["dca", "buy", "rebalance_buy"].includes(txType);

  useEffect(() => {
    if (open) {
      const targetId = defaultAssetId || assets[0]?.id || 0;
      setAssetId(targetId);
      const found = assets.find((a) => a.id === targetId);
      if (found) {
        setPrice(found.price_cny > 0 ? String(found.price_cny) : "");
        const defaultAmt = found.dca_amount > 0 ? found.dca_amount : 1000;
        setAmount(String(defaultAmt));
        const rate =
          found.asset_type === "cash"
            ? 0
            : found.asset_type === "otc_fund"
            ? found.purchase_fee_discount ?? 0.15
            : found.asset_type === "etf" || found.asset_type === "stock"
            ? found.trade_commission_rate ?? 0.01
            : found.spread_rate ?? 0.1;
        setFee(((defaultAmt * rate) / 100).toFixed(2));
      }
      const nowIso = new Date().toISOString();
      setTxDate(nowIso.slice(0, 16));
      setConfirmNavDate(nowIso.slice(0, 10));
      setIsPending(false);
      setSyncFunding(true);
      setNote("");
    }
  }, [open, defaultAssetId, assets]);

  const handleAssetChange = (id: number) => {
    setAssetId(id);
    const found = assets.find((a) => a.id === id);
    if (found) {
      setPrice(found.price_cny > 0 ? String(found.price_cny) : "");
      const amtNum = parseFloat(amount) || 1000;
      const rate =
        found.asset_type === "cash"
          ? 0
          : found.asset_type === "otc_fund"
          ? found.purchase_fee_discount ?? 0.15
          : found.trade_commission_rate ?? found.spread_rate ?? 0.05;
      setFee(((amtNum * rate) / 100).toFixed(2));
    }
  };

  const estShares =
    parseFloat(amount) > 0 && parseFloat(price) > 0
      ? selectedAsset?.asset_type === "crypto"
        ? (parseFloat(amount) / parseFloat(price)).toFixed(8).replace(/\.?0+$/, "")
        : (parseFloat(amount) / parseFloat(price)).toFixed(4)
      : "--";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assetId) {
      toast("请选择投资标的", "error");
      return;
    }
    setSubmitting(true);
    try {
      const pendingFlag = canBePending && isPending;
      await api.createTransaction({
        asset_id: assetId,
        tx_type: txType,
        tx_date: new Date(txDate).toISOString(),
        amount: parseFloat(amount),
        price: pendingFlag ? undefined : parseFloat(price),
        fee: pendingFlag ? 0 : parseFloat(fee) || 0,
        status: pendingFlag ? "pending" : "confirmed",
        confirm_nav_date: pendingFlag ? confirmNavDate || txDate.slice(0, 10) : undefined,
        note: note.trim() || (pendingFlag ? `在途待确认（待 ${confirmNavDate} 净值公布后自动折算）` : null),
        sync_funding: syncFunding,
      });
      toast(
        pendingFlag
          ? "已记入在途待确认资金，净值公布后将自动折算份额"
          : "交易记录已保存，持仓与权重已自动重算",
        "success"
      );
      onSuccess();
      onClose();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "保存失败", "error");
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
            className="relative w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-2xl p-5 sm:p-6 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:pb-6 max-h-[92dvh] overflow-y-auto"
          >
            <div className="sm:hidden w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-700 mx-auto mb-3" />
            <div className="flex items-center justify-between mb-5">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">记一笔定投 / 交易</h3>
                <p className="text-xs text-slate-500 mt-0.5">支持自动换算份额与默认费率估算</p>
              </div>
              <button
                onClick={onClose}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">选择产品</label>
                <select
                  value={assetId}
                  onChange={(e) => handleAssetChange(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
                >
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.code})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1.5">交易类型</label>
                  <select
                    value={txType}
                    onChange={(e) => setTxType(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
                  >
                    <option value="dca">定期定投</option>
                    <option value="buy">手动买入</option>
                    <option value="sell">手动卖出</option>
                    <option value="rebalance_buy">调仓买入</option>
                    <option value="rebalance_sell">调仓卖出</option>
                    <option value="dividend">现金分红</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1.5">成交时间</label>
                  <input
                    type="datetime-local"
                    value={txDate}
                    onChange={(e) => setTxDate(e.target.value)}
                    required
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 px-3 py-2.5 text-sm outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              {canBePending && (
                <div className="rounded-2xl bg-amber-50/70 dark:bg-amber-500/10 border border-amber-200/70 dark:border-amber-500/25 p-3 space-y-2">
                  <label className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isPending}
                      onChange={(e) => setIsPending(e.target.checked)}
                      className="rounded border-amber-300 text-amber-600 focus:ring-amber-500"
                    />
                    <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span>在途 / 待确认份额（适合 QDII T+2 尚未公布净值，净值到位后自动确认）</span>
                  </label>
                  {isPending && (
                    <div className="flex items-center gap-2 text-xs pl-5">
                      <span className="text-amber-700 dark:text-amber-300">确认净值日期：</span>
                      <input
                        type="date"
                        value={confirmNavDate}
                        onChange={(e) => setConfirmNavDate(e.target.value)}
                        className="rounded-lg border border-amber-200 dark:border-amber-500/40 bg-white dark:bg-slate-950 px-2.5 py-1 text-xs outline-none"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-xs font-medium text-slate-500 mb-1.5">成交金额 (CNY)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 px-3 py-2.5 text-sm tabular-nums outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1.5">单价/净值 (CNY)</label>
                  <input
                    type="number"
                    step="0.0001"
                    min="0.0001"
                    required={!(canBePending && isPending)}
                    disabled={canBePending && isPending}
                    placeholder={canBePending && isPending ? "待净值公布" : ""}
                    value={canBePending && isPending ? "" : price}
                    onChange={(e) => setPrice(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 px-3 py-2.5 text-sm tabular-nums outline-none focus:border-indigo-500 disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1.5">手续费 (CNY)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    disabled={canBePending && isPending}
                    value={canBePending && isPending ? "0" : fee}
                    onChange={(e) => setFee(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 px-3 py-2.5 text-sm tabular-nums outline-none focus:border-indigo-500 disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-500/10 text-xs text-indigo-700 dark:text-indigo-300">
                <span className="flex items-center gap-1.5">
                  <Calculator className="w-3.5 h-3.5" />
                  {canBePending && isPending ? "份额确认方式" : "预计确认份额"}
                </span>
                <span className="font-semibold tabular-nums">
                  {canBePending && isPending
                    ? `待 ${confirmNavDate} 净值公布后自动确认`
                    : `${estShares} ${
                        selectedAsset?.asset_type === "gold" && !/^\d+$/.test(selectedAsset.code)
                          ? "克"
                          : selectedAsset?.asset_type === "crypto"
                          ? selectedAsset.code
                          : "份/股"
                      }`}
                </span>
              </div>

              {selectedAsset?.funding_asset_id && txType !== "dividend" && (
                <label className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-teal-50/70 dark:bg-teal-500/10 border border-teal-200/70 dark:border-teal-500/20 text-xs text-teal-800 dark:text-teal-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncFunding}
                    onChange={(e) => setSyncFunding(e.target.checked)}
                    className="rounded border-teal-300 text-teal-600 focus:ring-teal-500"
                  />
                  <span>
                    {txType === "sell" || txType === "rebalance_sell"
                      ? `卖出净回款自动转入「${selectedAsset.funding_asset_name || "绑定活期宝"}」`
                      : `同步从「${selectedAsset.funding_asset_name || "绑定活期宝"}」自动扣款 ¥${amount || "0"}`}
                  </span>
                </label>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">备注（选填）</label>
                <input
                  type="text"
                  placeholder="例如：月度定投 / 急跌补仓 / 季度再平衡"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2.5 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-500/20 disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? "保存中..." : "确认记账"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
