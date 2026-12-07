"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ClipboardCheck, X, Check, Info, Clock } from "lucide-react";
import { api } from "@/lib/api";
import type { Asset } from "@/lib/types";
import { ASSET_TYPE_META, fmtCNY } from "@/lib/format";
import { useAppTheme } from "./ThemeProvider";

type InputMode = "mv_profit" | "mv_return_pct" | "shares_cost";

interface RowInput {
  v1: string; // current_value 或 shares
  v2: string; // profit_amount 或 return_pct 或 avg_cost
  pending: string; // 在途/待确认金额 (CNY)
  pendingDate: string; // 在途确认净值日 (YYYY-MM-DD)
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

  useEffect(() => {
    if (!open) return;
    const init: Record<number, RowInput> = {};
    for (const a of visibleAssets) {
      if (focusAssetId && (a.market_value > 0 || (a.pending_amount ?? 0) > 0)) {
        init[a.id] = {
          v1: a.holding_shares > 0 ? String(Number(a.holding_shares.toFixed(4))) : "",
          v2: a.avg_cost > 0 ? String(Number(a.avg_cost.toFixed(4))) : "",
          pending: (a.pending_amount ?? 0) > 0 ? String(Number((a.pending_amount ?? 0).toFixed(2))) : "",
          pendingDate: todayStr,
        };
      } else {
        init[a.id] = { v1: "", v2: "", pending: "", pendingDate: todayStr };
      }
    }
    setRows(init);
    // 单个产品若为场外/QDII默认「份额+成本价」，批量也可自由切换
    setMode(focusAssetId ? "shares_cost" : "mv_profit");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, focusAssetId]);

  const handleModeSwitch = (nextMode: InputMode) => {
    setMode(nextMode);
    if (focusAssetId && visibleAssets.length === 1) {
      const a = visibleAssets[0];
      setRows((prev) => {
        const cur = prev[a.id] || { v1: "", v2: "", pending: "", pendingDate: todayStr };
        if (nextMode === "shares_cost") {
          return {
            ...prev,
            [a.id]: {
              ...cur,
              v1: a.holding_shares > 0 ? String(Number(a.holding_shares.toFixed(4))) : "",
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

  const setCell = (assetId: number, field: keyof RowInput, val: string) => {
    setRows((prev) => ({
      ...prev,
      [assetId]: {
        ...(prev[assetId] || { v1: "", v2: "", pending: "", pendingDate: todayStr }),
        [field]: val,
      },
    }));
  };

  const computePreview = (a: Asset, r?: RowInput) => {
    if (!r) return null;
    const pendingNum = r.pending ? parseFloat(r.pending) : 0;
    const validPending = !Number.isNaN(pendingNum) && pendingNum > 0 ? pendingNum : 0;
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
      };
    }
    if (!hasV1) return null;

    const n1 = parseFloat(r.v1);
    const n2 = r.v2 === "" ? 0 : parseFloat(r.v2);
    if (Number.isNaN(n2)) return null;
    const curP = a.price_cny || a.current_price || 0;

    if (mode === "mv_profit") {
      const confirmedMv = n1 - validPending;
      if (confirmedMv < -0.01) return { error: "在途金额大于总市值" };
      if (confirmedMv <= 0.005) {
        return {
          pendingOnly: true,
          totalMv: validPending,
          cost: validPending,
          shares: 0,
          avgCost: 0,
          retPct: 0,
          pending: validPending,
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
      };
    }

    if (mode === "mv_return_pct") {
      const confirmedMv = n1 - validPending;
      if (confirmedMv < -0.01) return { error: "在途金额大于总市值" };
      if (confirmedMv <= 0.005) {
        return {
          pendingOnly: true,
          totalMv: validPending,
          cost: validPending,
          shares: 0,
          avgCost: 0,
          retPct: 0,
          pending: validPending,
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
    };
  };

  const filledCount = visibleAssets.filter((a) => {
    const r = rows[a.id];
    if (!r) return false;
    const pendingNum = r.pending ? parseFloat(r.pending) : 0;
    const hasPending = !Number.isNaN(pendingNum) && pendingNum > 0;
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
      const pendingNum = r.pending ? parseFloat(r.pending) : 0;
      const validPending = !Number.isNaN(pendingNum) && pendingNum > 0 ? pendingNum : 0;
      const hasV1 = r.v1 !== "" && parseFloat(r.v1) > 0;

      if (!hasV1 && validPending <= 0) continue;

      if (!hasV1 && validPending > 0) {
        payloadItems.push({
          asset_id: a.id,
          input_mode: "pending_only",
          pending_amount: validPending,
          pending_nav_date: r.pendingDate || todayStr,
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
          pending_amount: validPending > 0 ? validPending : undefined,
          pending_nav_date: validPending > 0 ? r.pendingDate || todayStr : undefined,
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
          pending_amount: validPending > 0 ? validPending : undefined,
          pending_nav_date: validPending > 0 ? r.pendingDate || todayStr : undefined,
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
          pending_amount: validPending > 0 ? validPending : undefined,
          pending_nav_date: validPending > 0 ? r.pendingDate || todayStr : undefined,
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
            className="relative w-full max-w-4xl rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-2xl p-6 max-h-[90vh] overflow-y-auto"
          >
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
                    支持已确认持仓与 QDII/场外基金「在途待确认资金」分开录入，正式净值公布后自动折算份额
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
                      <strong>推荐用于 QDII / 场外基金</strong>：直接照抄天天基金的「全部份额」和「持仓成本单价」（完全不受 T+2 净值延迟影响）；若有尚未确认份额的在途申购，填入右侧<strong>「在途待确认」</strong>即可。
                    </div>
                  )}
                  {mode === "mv_profit" && (
                    <div>
                      直接填入天天基金显示的<strong>「资产(元)」</strong>和<strong>「持仓收益(元)」</strong>；若该资产已包含待确认资金，填入右侧<strong>「在途待确认」</strong>后系统会自动先扣除在途金额再反算准确份额。
                    </div>
                  )}
                  {mode === "mv_return_pct" && (
                    <div>
                      填入<strong>「当前总资产 (CNY)」</strong>与<strong>「持仓收益率 (%)」</strong>；若有在途资金同样填入右侧即可自动扣除。
                    </div>
                  )}
                  <div className="text-amber-700 dark:text-amber-300 flex items-center gap-1">
                    <Clock className="w-3 h-3 shrink-0" />
                    <span>刚买入还没形成持仓（0 份额）的 QDII 基金：前两列留空，仅填「在途待确认」与申购日期即可入账，净值公布后自动折算份额！</span>
                  </div>
                </div>
              </div>

              {/* 批量录入表格 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 overflow-x-auto max-h-[46vh] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 z-10 border-b border-slate-200/70 dark:border-slate-800 text-[11px] text-slate-500">
                    <tr>
                      <th className="py-2.5 px-3">产品（最新净值/价）</th>
                      <th className="py-2.5 px-2 w-28">
                        {mode === "shares_cost" ? "已确认份额" : "当前总资产(¥)"}
                      </th>
                      <th className="py-2.5 px-2 w-28">
                        {mode === "mv_profit"
                          ? "持仓收益(¥)"
                          : mode === "mv_return_pct"
                          ? "收益率(%)"
                          : "成本单价(¥)"}
                      </th>
                      <th className="py-2.5 px-2 w-40">在途/待确认(¥) + 净值日</th>
                      <th className="py-2.5 px-3 text-right">自动核算预览</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {visibleAssets.map((a) => {
                      const meta = ASSET_TYPE_META[a.asset_type];
                      const r = rows[a.id] || { v1: "", v2: "", pending: "", pendingDate: todayStr };
                      const prev = computePreview(a, r);
                      return (
                        <tr key={a.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-1.5">
                              <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold shrink-0 ${meta.bg}`}>
                                {meta.short}
                              </span>
                              <span className="font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[160px]">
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
                              step="0.0001"
                              min="0"
                              placeholder={mode === "shares_cost" ? "如 130.60" : "如 232.92"}
                              value={r.v1}
                              onChange={(e) => setCell(a.id, "v1", e.target.value)}
                              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums outline-none focus:border-indigo-500"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="number"
                              step="0.0001"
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
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                aria-label={`${a.name}在途待确认金额`}
                                placeholder="在途 ¥ 如 20"
                                value={r.pending}
                                onChange={(e) => setCell(a.id, "pending", e.target.value)}
                                className="w-24 rounded-xl border border-amber-200 dark:border-amber-500/40 bg-amber-50/40 dark:bg-amber-500/10 px-2 py-1.5 tabular-nums outline-none focus:border-amber-500"
                              />
                              {r.pending && parseFloat(r.pending) > 0 && (
                                <input
                                  type="date"
                                  aria-label={`${a.name}在途净值日`}
                                  value={r.pendingDate}
                                  onChange={(e) => setCell(a.id, "pendingDate", e.target.value)}
                                  title="应按哪一天的净值确认份额"
                                  className="w-[106px] rounded-lg border border-amber-200 dark:border-amber-500/40 bg-white dark:bg-slate-950 px-1.5 py-1 text-[10px] tabular-nums outline-none"
                                />
                              )}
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
                                  </div>
                                  <div className="text-[10px] text-slate-400">待净值公布自动确认</div>
                                </div>
                              ) : (
                                <div>
                                  <div className="font-semibold text-slate-700 dark:text-slate-200">
                                    总资产 {fmtCNY(prev.totalMv)} · {prev.retPct >= 0 ? "+" : ""}
                                    {prev.retPct.toFixed(2)}%
                                  </div>
                                  <div className="text-[10px] text-slate-400">
                                    {prev.shares.toFixed(2)} 份 @ ¥{prev.avgCost.toFixed(prev.avgCost < 20 ? 4 : 2)}
                                    {prev.pending > 0 && (
                                      <span className="text-amber-600 dark:text-amber-400">
                                        {" "}
                                        + 在途 ¥{prev.pending.toFixed(2)}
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
