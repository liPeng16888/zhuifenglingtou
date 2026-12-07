"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ClipboardCheck, X, Check, Info } from "lucide-react";
import { api } from "@/lib/api";
import type { Asset } from "@/lib/types";
import { ASSET_TYPE_META, fmtCNY } from "@/lib/format";
import { useAppTheme } from "./ThemeProvider";

type InputMode = "mv_profit" | "mv_return_pct" | "shares_cost";

interface RowInput {
  v1: string; // current_value 或 shares
  v2: string; // profit_amount 或 return_pct 或 avg_cost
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
  const [mode, setMode] = useState<InputMode>("mv_profit");
  const [replaceExisting, setReplaceExisting] = useState(true);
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
      if (focusAssetId && a.market_value > 0) {
        init[a.id] = {
          v1: String(Number(a.market_value.toFixed(2))),
          v2: String(Number(a.unrealized_pnl.toFixed(2))),
        };
      } else {
        init[a.id] = { v1: "", v2: "" };
      }
    }
    setRows(init);
    setMode("mv_profit");
  }, [open, focusAssetId]);

  const setCell = (assetId: number, field: "v1" | "v2", val: string) => {
    setRows((prev) => ({
      ...prev,
      [assetId]: { ...(prev[assetId] || { v1: "", v2: "" }), [field]: val },
    }));
  };

  const computePreview = (a: Asset, r?: RowInput) => {
    if (!r || !r.v1) return null;
    const n1 = parseFloat(r.v1);
    const n2 = r.v2 === "" ? 0 : parseFloat(r.v2);
    if (Number.isNaN(n1) || n1 <= 0 || Number.isNaN(n2)) return null;
    const curP = a.price_cny || a.current_price || 0;

    if (mode === "mv_profit") {
      if (curP <= 0) return null;
      const cost = n1 - n2;
      if (cost <= 0) return { error: "本金须>0" };
      const shares = n1 / curP;
      const retPct = (n2 / cost) * 100;
      return { cost, shares, avgCost: cost / shares, retPct };
    }
    if (mode === "mv_return_pct") {
      if (curP <= 0 || n2 <= -99.9) return null;
      const cost = n1 / (1 + n2 / 100);
      const shares = n1 / curP;
      return { cost, shares, avgCost: cost / shares, retPct: n2 };
    }
    if (n2 <= 0) return null;
    const cost = n1 * n2;
    const mv = curP > 0 ? n1 * curP : cost;
    const retPct = cost > 0 ? ((mv - cost) / cost) * 100 : 0;
    return { cost, shares: n1, avgCost: n2, retPct };
  };

  const filledCount = visibleAssets.filter((a) => {
    const r = rows[a.id];
    if (!r || !r.v1) return false;
    if (mode === "shares_cost" && !r.v2) return false;
    return parseFloat(r.v1) > 0;
  }).length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payloadItems: Record<string, unknown>[] = [];
    const dtIso = new Date(`${initDate}T15:00:00`).toISOString();

    for (const a of visibleAssets) {
      const r = rows[a.id];
      if (!r || !r.v1 || parseFloat(r.v1) <= 0) continue;
      if (mode === "mv_profit") {
        payloadItems.push({
          asset_id: a.id,
          input_mode: "mv_profit",
          current_value: parseFloat(r.v1),
          profit_amount: r.v2 === "" ? 0 : parseFloat(r.v2),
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
          init_date: dtIso,
          replace_existing: replaceExisting,
          note: "期初持仓快捷导入（按份额+成本价）",
        });
      }
    }

    if (payloadItems.length === 0) {
      toast("请至少填写 1 只产品的持仓数据", "error");
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.initHoldingsBatch(payloadItems);
      toast(`已成功导入 ${res.count} 只产品的期初持仓，市值与收益率已精准对齐`, "success");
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
            className="relative w-full max-w-3xl rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-2xl p-6 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <ClipboardCheck className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {focusAssetId ? "期初持仓快捷录入 / 校准" : "批量录入现有持仓与收益率"}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    直接对照天天基金 / 券商 App 抄入现有数据，系统自动反算准确份额与持仓成本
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
                <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-2xl">
                  {(
                    [
                      ["mv_profit", "当前市值 + 持有收益(元)"],
                      ["mv_return_pct", "当前市值 + 收益率(%)"],
                      ["shares_cost", "持有份额 + 成本价"],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      type="button"
                      key={k}
                      onClick={() => setMode(k)}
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

              <div className="rounded-xl bg-indigo-50/70 dark:bg-indigo-500/10 border border-indigo-100 dark:border-indigo-500/20 px-3 py-2 text-[11px] text-indigo-700 dark:text-indigo-300 flex items-center gap-2">
                <Info className="w-3.5 h-3.5 shrink-0" />
                {mode === "mv_profit" && (
                  <span>
                    打开天天基金/支付宝，直接填入每只基金的<strong>「持有金额」</strong>和<strong>「持有收益（亏损填负数，如 -500）」</strong>，未填的行会自动跳过。
                  </span>
                )}
                {mode === "mv_return_pct" && (
                  <span>
                    填入每只产品的<strong>「当前市值 (CNY)」</strong>与<strong>「当前收益率 (%)，如 12.5 或 -5.2」</strong>，系统自动反算本金和份额。
                  </span>
                )}
                {mode === "shares_cost" && (
                  <span>
                    适合券商/交易所持仓：直接填入<strong>「持有股数/份额/币数」</strong>与<strong>「持仓成本价 (CNY)」</strong>。
                  </span>
                )}
              </div>

              {/* 批量录入表格 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 overflow-x-auto max-h-[46vh] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 z-10 border-b border-slate-200/70 dark:border-slate-800 text-[11px] text-slate-500">
                    <tr>
                      <th className="py-2.5 px-3">产品（最新价）</th>
                      <th className="py-2.5 px-2 w-36">
                        {mode === "shares_cost" ? "持有份额/股数" : "当前市值 (CNY)"}
                      </th>
                      <th className="py-2.5 px-2 w-36">
                        {mode === "mv_profit"
                          ? "持有收益 (CNY)"
                          : mode === "mv_return_pct"
                          ? "收益率 (%)"
                          : "成本价 (CNY)"}
                      </th>
                      <th className="py-2.5 px-3 text-right">自动反算预览</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {visibleAssets.map((a) => {
                      const meta = ASSET_TYPE_META[a.asset_type];
                      const r = rows[a.id] || { v1: "", v2: "" };
                      const prev = computePreview(a, r);
                      return (
                        <tr key={a.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-1.5">
                              <span className={`px-1.5 py-0.5 rounded text-[9px] font-semibold shrink-0 ${meta.bg}`}>
                                {meta.short}
                              </span>
                              <span className="font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[170px]">
                                {a.name}
                              </span>
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono mt-0.5 tabular-nums">
                              {a.code} · 现价 ¥{a.price_cny.toFixed(a.price_cny < 20 ? 4 : 2)}
                            </div>
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="number"
                              step="0.0001"
                              min="0"
                              placeholder={mode === "shares_cost" ? "如 1000" : "如 15000"}
                              value={r.v1}
                              onChange={(e) => setCell(a.id, "v1", e.target.value)}
                              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums outline-none focus:border-indigo-500"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="number"
                              step="0.01"
                              placeholder={
                                mode === "mv_profit"
                                  ? "如 1200 或 -300"
                                  : mode === "mv_return_pct"
                                  ? "如 8.5 或 -4.2"
                                  : "如 4.10"
                              }
                              value={r.v2}
                              onChange={(e) => setCell(a.id, "v2", e.target.value)}
                              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 tabular-nums outline-none focus:border-indigo-500"
                            />
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums">
                            {prev && "error" in prev ? (
                              <span className="text-rose-500 text-[11px]">{prev.error}</span>
                            ) : prev ? (
                              <div>
                                <div className="font-semibold text-slate-700 dark:text-slate-200">
                                  本金 {fmtCNY(prev.cost, 0)} · {prev.retPct >= 0 ? "+" : ""}
                                  {prev.retPct.toFixed(1)}%
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  {prev.shares.toFixed(2)} 份 @ ¥{prev.avgCost.toFixed(prev.avgCost < 20 ? 4 : 2)}
                                </div>
                              </div>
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
                  校准模式：覆盖本次所填产品原有的旧流水记录（推荐，确保导入后的市值与收益率 100% 精准一致）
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
