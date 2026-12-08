"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ClipboardCheck, X, Check, Info, Clock, Plus } from "lucide-react";
import { api } from "@/lib/api";
import type { Asset } from "@/lib/types";
import { ASSET_TYPE_META, fmtCNY, fmtShares, getShareUnit } from "@/lib/format";
import { useAppTheme } from "./ThemeProvider";

type InputMode = "mv_profit" | "mv_return_pct" | "shares_cost";

interface PendingEntry {
  amount: string;
  navDate: string;
}

interface RowInput {
  v1: string; // current_value 或 shares
  v2: string; // profit_amount 或 return_pct 或 avg_cost
  pendingEntries: PendingEntry[]; // 支持同一产品多笔不同日期的在途待确认申购
}

interface InitialHoldingModalProps {
  open: boolean;
  onClose: () => void;
  assets: Asset[];
  focusAssetId?: number | null;
  onSuccess: () => void;
}

export function InitialHoldingModal({
  open,
  onClose,
  assets,
  focusAssetId,
  onSuccess,
}: InitialHoldingModalProps) {
  const { toast } = useAppTheme();
  const [mode, setMode] = useState<InputMode>("shares_cost");
  const [replaceExisting, setReplaceExisting] = useState(true);
  const todayStr = new Date().toISOString().slice(0, 10);
  const [initDate, setInitDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [rows, setRows] = useState<Record<number, RowInput>>({});
  const [submitting, setSubmitting] = useState(false);

  const visibleAssets = focusAssetId
    ? assets.filter((a) => a.id === focusAssetId)
    : assets;

  const emptyRow = (): RowInput => ({
    v1: "",
    v2: "",
    pendingEntries: [{ amount: "", navDate: todayStr }],
  });

  useEffect(() => {
    if (!open) return;
    const init: Record<number, RowInput> = {};
    for (const a of visibleAssets) {
      if (focusAssetId && (a.market_value > 0 || (a.pending_amount ?? 0) > 0)) {
        init[a.id] = {
          v1:
            a.holding_shares > 0
              ? a.holding_shares.toFixed(8).replace(/\.?0+$/, "")
              : "",
          v2: a.avg_cost > 0 ? String(Number(a.avg_cost.toFixed(4))) : "",
          pendingEntries: [
            {
              amount:
                (a.pending_amount ?? 0) > 0
                  ? String(Number((a.pending_amount ?? 0).toFixed(2)))
                  : "",
              navDate: todayStr,
            },
          ],
        };
      } else {
        init[a.id] = emptyRow();
      }
    }
    setRows(init);
    setMode(focusAssetId ? "shares_cost" : "shares_cost");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, focusAssetId]);

  const handleModeSwitch = (nextMode: InputMode) => {
    setMode(nextMode);
    if (focusAssetId && visibleAssets.length === 1) {
      const a = visibleAssets[0];
      setRows((prev) => {
        const cur = prev[a.id] || emptyRow();
        if (nextMode === "shares_cost") {
          return {
            ...prev,
            [a.id]: {
              ...cur,
              v1:
                a.holding_shares > 0
                  ? a.holding_shares.toFixed(8).replace(/\.?0+$/, "")
                  : "",
              v2: a.avg_cost > 0 ? String(Number(a.avg_cost.toFixed(4))) : "",
            },
          };
        }
        if (nextMode === "mv_profit") {
          return {
            ...prev,
            [a.id]: {
              ...cur,
              v1: a.market_value > 0 ? String(Number(a.market_value.toFixed(2))) : "",
              v2: a.market_value > 0 ? String(Number(a.unrealized_pnl.toFixed(2))) : "",
            },
          };
        }
        return {
          ...prev,
          [a.id]: {
            ...cur,
            v1: a.market_value > 0 ? String(Number(a.market_value.toFixed(2))) : "",
            v2: a.market_value > 0 ? String(Number(a.unrealized_pnl_pct.toFixed(2))) : "",
          },
        };
      });
    }
  };

  const setCell = (assetId: number, field: "v1" | "v2", val: string) => {
    setRows((prev) => ({
      ...prev,
      [assetId]: {
        ...(prev[assetId] || emptyRow()),
        [field]: val,
      },
    }));
  };

  const updatePendingEntry = (
    assetId: number,
    idx: number,
    patch: Partial<PendingEntry>
  ) => {
    setRows((prev) => {
      const cur = prev[assetId] || emptyRow();
      const nextEntries = cur.pendingEntries.map((item, i) =>
        i === idx ? { ...item, ...patch } : item
      );
      return { ...prev, [assetId]: { ...cur, pendingEntries: nextEntries } };
    });
  };

  const addPendingEntry = (assetId: number) => {
    setRows((prev) => {
      const cur = prev[assetId] || emptyRow();
      const lastAmt = cur.pendingEntries[cur.pendingEntries.length - 1]?.amount || "";
      return {
        ...prev,
        [assetId]: {
          ...cur,
          pendingEntries: [
            ...cur.pendingEntries,
            { amount: lastAmt, navDate: todayStr },
          ],
        },
      };
    });
  };

  const removePendingEntry = (assetId: number, idx: number) => {
    setRows((prev) => {
      const cur = prev[assetId] || emptyRow();
      const filtered = cur.pendingEntries.filter((_, i) => i !== idx);
      return {
        ...prev,
        [assetId]: {
          ...cur,
          pendingEntries:
            filtered.length > 0 ? filtered : [{ amount: "", navDate: todayStr }],
        },
      };
    });
  };

  const getValidPendingOrders = (r?: RowInput) => {
    if (!r) return [];
    return (r.pendingEntries || [])
      .map((p) => ({
        amount: parseFloat(p.amount),
        navDate: p.navDate || todayStr,
      }))
      .filter((p) => !Number.isNaN(p.amount) && p.amount > 0);
  };

  const computePreview = (a: Asset, r?: RowInput) => {
    if (!r) return null;
    const validOrders = getValidPendingOrders(r);
    const validPending = validOrders.reduce((acc, p) => acc + p.amount, 0);
    const pendingCount = validOrders.length;
    const hasV1 = r.v1 !== "" && !Number.isNaN(parseFloat(r.v1)) && parseFloat(r.v1) > 0;

    if (!hasV1 && validPending > 0) {
      return {
        pendingOnly: true,
        totalMv: validPending,
        cost: validPending,
        shares: 0,
        avgCost: 0,
        retPct: 0,
        pending: validPending,
        pendingCount,
      };
    }
    if (!hasV1) return null;

    const n1 = parseFloat(r.v1);
    const n2 = r.v2 === "" ? 0 : parseFloat(r.v2);
    if (Number.isNaN(n2)) return null;
    const curP = a.price_cny || a.current_price || 0;

    if (mode === "mv_profit") {
      const confirmedMv = n1 - validPending;
      if (confirmedMv < -0.01) return { error: "在途总额大于总市值" };
      if (confirmedMv <= 0.005) {
        return {
          pendingOnly: true,
          totalMv: validPending,
          cost: validPending,
          shares: 0,
          avgCost: 0,
          retPct: 0,
          pending: validPending,
          pendingCount,
        };
      }
      if (curP <= 0) return { error: "缺少最新净值，请改用份额+成本价" };
      const cost = confirmedMv - n2;
      if (cost <= 0) return { error: "已确认本金须>0" };
      const shares = confirmedMv / curP;
      const retPct = (n2 / cost) * 100;
      return {
        pendingOnly: false,
        totalMv: n1,
        cost: cost + validPending,
        shares,
        avgCost: cost / shares,
        retPct,
        pending: validPending,
        pendingCount,
      };
    }

    if (mode === "mv_return_pct") {
      const confirmedMv = n1 - validPending;
      if (confirmedMv < -0.01) return { error: "在途总额大于总市值" };
      if (confirmedMv <= 0.005) {
        return {
          pendingOnly: true,
          totalMv: validPending,
          cost: validPending,
          shares: 0,
          avgCost: 0,
          retPct: 0,
          pending: validPending,
          pendingCount,
        };
      }
      if (curP <= 0 || n2 <= -99.9) return null;
      const cost = confirmedMv / (1 + n2 / 100);
      const shares = confirmedMv / curP;
      return {
        pendingOnly: false,
        totalMv: n1,
        cost: cost + validPending,
        shares,
        avgCost: cost / shares,
        retPct: n2,
        pending: validPending,
        pendingCount,
      };
    }

    // shares_cost
    if (n2 <= 0) return null;
    const confirmedCost = n1 * n2;
    const confirmedMv = curP > 0 ? n1 * curP : confirmedCost;
    const retPct = confirmedCost > 0 ? ((confirmedMv - confirmedCost) / confirmedCost) * 100 : 0;
    return {
      pendingOnly: false,
      totalMv: confirmedMv + validPending,
      cost: confirmedCost + validPending,
      shares: n1,
      avgCost: n2,
      retPct,
      pending: validPending,
      pendingCount,
    };
  };

  const filledCount = visibleAssets.filter((a) => {
    const r = rows[a.id];
    if (!r) return false;
    const hasPending = getValidPendingOrders(r).length > 0;
    const hasV1 = r.v1 !== "" && parseFloat(r.v1) > 0;
    if (hasPending && !hasV1) return true;
    if (!hasV1) return false;
    if (mode === "shares_cost" && (!r.v2 || parseFloat(r.v2) <= 0)) return false;
    return true;
  }).length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payloadItems: Record<string, unknown>[] = [];
    const dtIso = new Date(`${initDate}T15:00:00`).toISOString();

    for (const a of visibleAssets) {
      const r = rows[a.id];
      if (!r) continue;
      const validOrders = getValidPendingOrders(r);
      const pendingOrdersPayload =
        validOrders.length > 0
          ? validOrders.map((p) => ({
              amount: p.amount,
              nav_date: p.navDate,
            }))
          : undefined;
      const hasV1 = r.v1 !== "" && parseFloat(r.v1) > 0;

      if (!hasV1 && validOrders.length === 0) continue;

      if (!hasV1 && validOrders.length > 0) {
        payloadItems.push({
          asset_id: a.id,
          input_mode: "pending_only",
          pending_orders: pendingOrdersPayload,
          init_date: dtIso,
          replace_existing: replaceExisting,
          note: "在途待确认申购（尚未确认份额）",
        });
        continue;
      }

      if (mode === "mv_profit") {
        payloadItems.push({
          asset_id: a.id,
          input_mode: "mv_profit",
          current_value: parseFloat(r.v1),
          profit_amount: r.v2 === "" ? 0 : parseFloat(r.v2),
          pending_orders: pendingOrdersPayload,
          init_date: dtIso,
          replace_existing: replaceExisting,
          note: "期初持仓快捷导入（按市值+收益）",
        });
      } else if (mode === "mv_return_pct") {
        payloadItems.push({
          asset_id: a.id,
          input_mode: "mv_return_pct",
          current_value: parseFloat(r.v1),
          return_pct: r.v2 === "" ? 0 : parseFloat(r.v2),
          pending_orders: pendingOrdersPayload,
          init_date: dtIso,
          replace_existing: replaceExisting,
          note: "期初持仓快捷导入（按市值+收益率）",
        });
      } else {
        if (!r.v2 || parseFloat(r.v2) <= 0) continue;
        payloadItems.push({
          asset_id: a.id,
          input_mode: "shares_cost",
          shares: parseFloat(r.v1),
          avg_cost: parseFloat(r.v2),
          pending_orders: pendingOrdersPayload,
          init_date: dtIso,
          replace_existing: replaceExisting,
          note: "期初持仓快捷导入（按份额+成本价）",
        });
      }
    }

    if (payloadItems.length === 0) {
      toast("请至少填写 1 只产品的持仓或在途待确认金额", "error");
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.initHoldingsBatch(payloadItems);
      toast(`已成功导入 ${res.count} 只产品的持仓与在途资金，市值与收益率已精准对齐`, "success");
      onSuccess();
      onClose();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "导入失败", "error");
    } finally {
      setSubmitting(false);
    }
  };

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
            className="relative w-full max-w-5xl rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-2xl p-4 sm:p-6 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:pb-6 max-h-[92dvh] overflow-y-auto"
          >
            <div className="sm:hidden w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-700 mx-auto mb-3" />
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <ClipboardCheck className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {focusAssetId ? "期初持仓快捷录入 / 校准" : "批量录入现有持仓与在途资金"}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    支持已确认持仓（含 BTC/ETH 8位小数精度）与同产品多笔不同日期的在途待确认申购分别录入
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
              {/* 录入方式切换 */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-2xl">
                  {(
                    [
                      ["shares_cost", "份额 + 成本价 (QDII最准)"],
                      ["mv_profit", "当前总资产 + 持有收益(元)"],
                      ["mv_return_pct", "当前总资产 + 收益率(%)"],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      type="button"
                      key={k}
                      onClick={() => handleModeSwitch(k)}
                      className={`px-3 py-1.5 rounded-xl font-semibold whitespace-nowrap transition-all cursor-pointer ${
                        mode === k
                          ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs"
                          : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-400">建仓参考日</span>
                  <input
                    type="date"
                    value={initDate}
                    onChange={(e) => setInitDate(e.target.value)}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div className="rounded-xl bg-indigo-50/70 dark:bg-indigo-500/10 border border-indigo-100 dark:border-indigo-500/20 px-3 py-2 text-[11px] text-indigo-700 dark:text-indigo-300 flex items-start gap-2">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  {mode === "shares_cost" && (
                    <div>
                      <strong>推荐用于 QDII / 场外基金与加密货币</strong>：直接填入「全部份额 / 币数（支持 8 位小数）」与「持仓成本单价」；若同一基金有多笔不同日期的在途申购（如 4 号 ¥10、7 号 ¥10），点击右侧 <strong>+</strong> 号逐笔填写即可分别按各自净值日自动确认。
                    </div>
                  )}
                  {mode === "mv_profit" && (
                    <div>
                      填入天天基金的<strong>「资产(元)」</strong>和<strong>「持仓收益(元)」</strong>；右侧可点击 <strong>+</strong> 逐笔填入多笔在途待确认金额，系统自动先扣除全部在途总额再反算准确份额。
                    </div>
                  )}
                  {mode === "mv_return_pct" && (
                    <div>
                      填入<strong>「当前总资产 (CNY)」</strong>与<strong>「持仓收益率 (%)」</strong>；右侧可逐笔添加多笔在途金额自动扣除。
                    </div>
                  )}
                  <div className="text-amber-700 dark:text-amber-300 flex items-center gap-1">
                    <Clock className="w-3 h-3 shrink-0" />
                    <span>刚买入还没形成持仓（0 份额）的 QDII 基金：前两列留空，仅填「在途待确认」与对应申购净值日即可入账，净值公布后自动折算份额！</span>
                  </div>
                </div>
              </div>

              {/* 手机端批量录入卡片列表 (< md) */}
              <div className="md:hidden space-y-2.5 max-h-[48vh] overflow-y-auto pr-0.5">
                {visibleAssets.map((a) => {
                  const meta = ASSET_TYPE_META[a.asset_type];
                  const r = rows[a.id] || emptyRow();
                  const prev = computePreview(a, r);
                  const unit = getShareUnit(a.asset_type, a.code);
                  return (
                    <div
                      key={`m-${a.id}`}
                      className="p-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold shrink-0 ${meta.bg}`}>
                            {meta.short}
                          </span>
                          <span className="font-bold text-slate-800 dark:text-slate-100 truncate">
                            {a.name}
                          </span>
                        </div>
                        <span className="text-[10px] text-slate-400 font-mono tabular-nums shrink-0">
                          {a.code} · ¥{a.price_cny.toFixed(a.price_cny < 20 ? 4 : 2)}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-1">
                            {mode === "shares_cost" ? "已确认份额/币数" : "当前总资产(¥)"}
                          </label>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            placeholder={
                              mode === "shares_cost"
                                ? a.asset_type === "crypto"
                                  ? "0.00501084"
                                  : "130.60"
                                : "232.92"
                            }
                            value={r.v1}
                            onChange={(e) => setCell(a.id, "v1", e.target.value)}
                            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs tabular-nums outline-none focus:border-indigo-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-1">
                            {mode === "mv_profit"
                              ? "持仓收益(¥)"
                              : mode === "mv_return_pct"
                              ? "收益率(%)"
                              : "成本单价(¥)"}
                          </label>
                          <input
                            type="number"
                            step="any"
                            placeholder={
                              mode === "mv_profit"
                                ? "2.92"
                                : mode === "mv_return_pct"
                                ? "1.46"
                                : "1.6068"
                            }
                            value={r.v2}
                            onChange={(e) => setCell(a.id, "v2", e.target.value)}
                            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs tabular-nums outline-none focus:border-indigo-500"
                          />
                        </div>
                      </div>

                      {/* 在途资金多笔录入 */}
                      <div className="space-y-1.5">
                        <div className="text-[10px] text-amber-600 dark:text-amber-400">
                          在途/待确认资金（选填，可点击 + 添多笔）
                        </div>
                        {r.pendingEntries.map((entry, idx) => {
                          const hasAmt = entry.amount !== "" && parseFloat(entry.amount) > 0;
                          return (
                            <div key={idx} className="flex items-center gap-1.5">
                              <input
                                type="number"
                                step="any"
                                min="0"
                                placeholder="在途 ¥"
                                value={entry.amount}
                                onChange={(e) =>
                                  updatePendingEntry(a.id, idx, { amount: e.target.value })
                                }
                                className="flex-1 min-w-0 rounded-xl border border-amber-200 dark:border-amber-500/40 bg-amber-50/40 dark:bg-amber-500/10 px-2.5 py-1.5 text-xs tabular-nums outline-none focus:border-amber-500"
                              />
                              {(hasAmt || r.pendingEntries.length > 1) && (
                                <input
                                  type="date"
                                  value={entry.navDate}
                                  onChange={(e) =>
                                    updatePendingEntry(a.id, idx, { navDate: e.target.value })
                                  }
                                  className="w-[116px] rounded-xl border border-amber-200 dark:border-amber-500/40 bg-white dark:bg-slate-950 px-2 py-1.5 text-[11px] tabular-nums outline-none"
                                />
                              )}
                              {idx === r.pendingEntries.length - 1 && (hasAmt || r.pendingEntries.length > 1) && (
                                <button
                                  type="button"
                                  onClick={() => addPendingEntry(a.id)}
                                  className="p-1.5 rounded-lg bg-amber-100/80 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 shrink-0"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {r.pendingEntries.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => removePendingEntry(a.id, idx)}
                                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 shrink-0"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {prev && (
                        <div className="pt-1.5 border-t border-slate-200/60 dark:border-slate-800/70 text-[11px] tabular-nums">
                          {"error" in prev ? (
                            <span className="text-rose-500">{prev.error}</span>
                          ) : prev.pendingOnly ? (
                            <span className="text-amber-600 dark:text-amber-400 font-semibold">
                              仅在途 {fmtCNY(prev.pending)}
                              {prev.pendingCount > 1 ? ` (${prev.pendingCount}笔)` : ""} · 待净值公布自动确认
                            </span>
                          ) : (
                            <span className="text-slate-600 dark:text-slate-300">
                              预览：<strong>{fmtCNY(prev.totalMv)}</strong> ({prev.retPct >= 0 ? "+" : ""}
                              {prev.retPct.toFixed(2)}%) · {fmtShares(prev.shares, a.asset_type)} {unit}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* 桌面端批量录入表格 (md+) */}
              <div className="hidden md:block rounded-2xl border border-slate-200/80 dark:border-slate-800 overflow-x-auto max-h-[48vh] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 z-10 border-b border-slate-200/70 dark:border-slate-800 text-[11px] text-slate-500">
                    <tr>
                      <th className="py-2.5 px-3">产品（最新净值/价）</th>
                      <th className="py-2.5 px-2 w-32">
                        {mode === "shares_cost" ? "已确认份额/币数" : "当前总资产(¥)"}
                      </th>
                      <th className="py-2.5 px-2 w-32">
                        {mode === "mv_profit"
                          ? "持仓收益(¥)"
                          : mode === "mv_return_pct"
                          ? "收益率(%)"
                          : "成本单价(¥)"}
                      </th>
                      <th className="py-2.5 px-2 min-w-[230px]">在途/待确认(¥) + 净值日（可多笔）</th>
                      <th className="py-2.5 px-3 text-right min-w-[140px]">自动核算预览</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {visibleAssets.map((a) => {
                      const meta = ASSET_TYPE_META[a.asset_type];
                      const r = rows[a.id] || emptyRow();
                      const prev = computePreview(a, r);
                      const unit = getShareUnit(a.asset_type, a.code);
                      return (
                        <tr key={a.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30 align-top">
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-1.5">
                              <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold shrink-0 ${meta.bg}`}>
                                {meta.short}
                              </span>
                              <span className="font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[155px]">
                                {a.name}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono mt-0.5 tabular-nums">
                              {a.code} · ¥{a.price_cny.toFixed(a.price_cny < 20 ? 4 : 2)}
                              {a.nav_date ? ` (${a.nav_date.slice(5)})` : ""}
                            </div>
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="number"
                              step="any"
                              min="0"
                              placeholder={
                                mode === "shares_cost"
                                  ? a.asset_type === "crypto"
                                    ? "如 0.00501084"
                                    : "如 130.60"
                                  : "如 232.92"
                              }
                              value={r.v1}
                              onChange={(e) => setCell(a.id, "v1", e.target.value)}
                              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums outline-none focus:border-indigo-500"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="number"
                              step="any"
                              placeholder={
                                mode === "mv_profit"
                                  ? "如 2.92"
                                  : mode === "mv_return_pct"
                                  ? "如 1.46"
                                  : "如 1.6068"
                              }
                              value={r.v2}
                              onChange={(e) => setCell(a.id, "v2", e.target.value)}
                              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums outline-none focus:border-indigo-500"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <div className="space-y-1.5">
                              {r.pendingEntries.map((entry, idx) => {
                                const hasAmt = entry.amount !== "" && parseFloat(entry.amount) > 0;
                                return (
                                  <div key={idx} className="flex items-center gap-1">
                                    <input
                                      type="number"
                                      step="any"
                                      min="0"
                                      aria-label={`${a.name}在途金额-${idx + 1}`}
                                      placeholder="在途 ¥"
                                      value={entry.amount}
                                      onChange={(e) =>
                                        updatePendingEntry(a.id, idx, { amount: e.target.value })
                                      }
                                      className="w-20 rounded-xl border border-amber-200 dark:border-amber-500/40 bg-amber-50/40 dark:bg-amber-500/10 px-2 py-1.5 tabular-nums outline-none focus:border-amber-500"
                                    />
                                    {(hasAmt || r.pendingEntries.length > 1) && (
                                      <input
                                        type="date"
                                        aria-label={`${a.name}在途净值日-${idx + 1}`}
                                        value={entry.navDate}
                                        onChange={(e) =>
                                          updatePendingEntry(a.id, idx, { navDate: e.target.value })
                                        }
                                        title="该笔申购对应的确认净值日"
                                        className="w-[106px] rounded-lg border border-amber-200 dark:border-amber-500/40 bg-white dark:bg-slate-950 px-1.5 py-1 text-[10px] tabular-nums outline-none"
                                      />
                                    )}
                                    {idx === r.pendingEntries.length - 1 && (hasAmt || r.pendingEntries.length > 1) && (
                                      <button
                                        type="button"
                                        onClick={() => addPendingEntry(a.id)}
                                        title="再添加一笔不同日期的在途资金"
                                        className="p-1 rounded-lg bg-amber-100/80 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 hover:bg-amber-200/80 cursor-pointer shrink-0"
                                      >
                                        <Plus className="w-3 h-3" />
                                      </button>
                                    )}
                                    {r.pendingEntries.length > 1 && (
                                      <button
                                        type="button"
                                        onClick={() => removePendingEntry(a.id, idx)}
                                        title="移除此笔在途"
                                        className="p-1 rounded-lg text-slate-400 hover:text-rose-500 cursor-pointer shrink-0"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums">
                            {prev && "error" in prev ? (
                              <span className="text-rose-500 text-[11px]">{prev.error}</span>
                            ) : prev ? (
                              prev.pendingOnly ? (
                                <div>
                                  <div className="font-semibold text-amber-600 dark:text-amber-400">
                                    仅在途 {fmtCNY(prev.pending)}
                                    {prev.pendingCount > 1 ? ` (${prev.pendingCount}笔)` : ""}
                                  </div>
                                  <div className="text-[10px] text-slate-400">待对应净值公布自动确认</div>
                                </div>
                              ) : (
                                <div>
                                  <div className="font-semibold text-slate-700 dark:text-slate-200">
                                    总资产 {fmtCNY(prev.totalMv)} · {prev.retPct >= 0 ? "+" : ""}
                                    {prev.retPct.toFixed(2)}%
                                  </div>
                                  <div className="text-[10px] text-slate-400">
                                    {fmtShares(prev.shares, a.asset_type)} {unit} @ ¥
                                    {prev.avgCost.toFixed(prev.avgCost < 20 ? 4 : 2)}
                                    {prev.pending > 0 && (
                                      <span className="text-amber-600 dark:text-amber-400">
                                        {" "}
                                        + 在途 ¥{prev.pending.toFixed(2)}
                                        {prev.pendingCount > 1 ? `(${prev.pendingCount}笔)` : ""}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              )
                            ) : (
                              <span className="text-slate-300 dark:text-slate-600">--</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={replaceExisting}
                  onChange={(e) => setReplaceExisting(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>
                  校准模式：覆盖本次所填产品原有的旧流水记录（推荐，确保导入后的市值、份额与在途金额 100% 精准一致）
                </span>
              </label>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                <span className="text-xs text-slate-400">
                  已填写 <strong className="text-indigo-600 dark:text-indigo-400">{filledCount}</strong> 只产品
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 rounded-xl font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || filledCount === 0}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    {submitting ? "导入中..." : `确认导入 (${filledCount} 只)`}
                  </button>
                </div>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
