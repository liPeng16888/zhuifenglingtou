"use client";

import React, { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Search, X, Loader2, Plus } from "lucide-react";
import { api } from "@/lib/api";
import type { AssetType } from "@/lib/types";
import { ASSET_TYPE_META } from "@/lib/format";
import { useAppTheme } from "./ThemeProvider";

interface AddAssetModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

export function AddAssetModal({ open, onClose, onSuccess }: AddAssetModalProps) {
  const { toast } = useAppTheme();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<{ code: string; name: string; asset_type: string; market: string }[]>([]);

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [assetType, setAssetType] = useState<AssetType>("otc_fund");
  const [targetWeight, setTargetWeight] = useState("10");
  const [dcaAmount, setDcaAmount] = useState("1000");
  const [isHolding, setIsHolding] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const handleSearch = async (val: string) => {
    setQuery(val);
    if (val.trim().length < 2) {
      setResults([]);
      return;
    }
    setSearching(true);
    try {
      const res = await api.searchInstruments(val.trim());
      setResults(res.items || []);
    } catch {
      // ignore
    } finally {
      setSearching(false);
    }
  };

  const selectCandidate = (item: { code: string; name: string; asset_type: string }) => {
    setCode(item.code);
    setName(item.name);
    setAssetType(item.asset_type as AssetType);
    setResults([]);
    setQuery(`${item.name} (${item.code})`);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) {
      toast("请输入或搜索标的代码", "error");
      return;
    }
    setSubmitting(true);
    try {
      await api.createAsset({
        code: code.trim().toUpperCase(),
        name: name.trim() || code.trim().toUpperCase(),
        asset_type: assetType,
        is_holding: isHolding,
        is_watchlist: true,
        target_weight: parseFloat(targetWeight) || 0,
        dca_amount: parseFloat(dcaAmount) || 0,
        dca_frequency: parseFloat(dcaAmount) > 0 ? "monthly" : "none",
      });
      toast("产品已添加并自动抓取最新行情、费率与限购档案", "success");
      setCode("");
      setName("");
      setQuery("");
      onSuccess();
      onClose();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "添加失败", "error");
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
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">添加投资 / 关注产品</h3>
                <p className="text-xs text-slate-500 mt-0.5">支持场外基金、场内ETF/LOF、黄金、加密货币与A股实时自动检索</p>
              </div>
              <button onClick={onClose} className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 实时联想搜索 */}
            <div className="relative mb-4">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input
                type="text"
                placeholder="输入代码或名称检索，如 510300、沪深300、黄金、BTC、茅台..."
                value={query}
                onChange={(e) => handleSearch(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/80 pl-10 pr-9 py-2.5 text-sm outline-none focus:border-indigo-500"
              />
              {searching && <Loader2 className="w-4 h-4 animate-spin text-indigo-500 absolute right-3.5 top-3" />}

              {results.length > 0 && (
                <div className="absolute left-0 right-0 mt-1.5 max-h-56 overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl z-20 divide-y divide-slate-100 dark:divide-slate-800">
                  {results.map((item) => {
                    const meta = ASSET_TYPE_META[item.asset_type as AssetType] || ASSET_TYPE_META.otc_fund;
                    return (
                      <button
                        type="button"
                        key={`${item.code}-${item.asset_type}`}
                        onClick={() => selectCandidate(item)}
                        className="w-full flex items-center justify-between px-3.5 py-2.5 text-left hover:bg-indigo-50/60 dark:hover:bg-indigo-500/10 transition-colors cursor-pointer"
                      >
                        <div>
                          <div className="text-sm font-medium text-slate-800 dark:text-slate-100">{item.name}</div>
                          <div className="text-xs text-slate-400 tabular-nums">{item.code} · {item.market}</div>
                        </div>
                        <span className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${meta.bg}`}>
                          {meta.short}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1.5">产品代码</label>
                  <input
                    type="text"
                    required
                    placeholder="如 110011 / 510300 / BTC"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1.5">资产类别</label>
                  <select
                    value={assetType}
                    onChange={(e) => setAssetType(e.target.value as AssetType)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
                  >
                    <option value="otc_fund">场外公募基金</option>
                    <option value="etf">场内基金 (ETF/LOF)</option>
                    <option value="gold">黄金资产</option>
                    <option value="crypto">加密货币</option>
                    <option value="stock">A股股票</option>
                    <option value="cash">现金 / 活期宝 / 货币仓</option>
                  </select>
                </div>
              </div>
              {assetType === "cash" && (
                <div className="rounded-xl bg-teal-50/80 dark:bg-teal-500/10 border border-teal-200/70 dark:border-teal-500/20 px-3 py-2 text-[11px] text-teal-800 dark:text-teal-200">
                  现金/活期宝类标的净值恒定 ¥1.0000（1 元 = 1 份，0 手续费），不会因货币基金万份收益接口而算错市值。可直接输入代码如 <code className="font-mono font-semibold">CASH_HQB</code>。
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1.5">产品名称（可留空自动抓取）</label>
                <input
                  type="text"
                  placeholder="自动同步官方名称"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1.5">目标仓位占比 (%)</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    max="100"
                    value={targetWeight}
                    onChange={(e) => setTargetWeight(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 px-3.5 py-2.5 text-sm tabular-nums outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1.5">计划月定投额 (CNY)</label>
                  <input
                    type="number"
                    step="100"
                    min="0"
                    value={dcaAmount}
                    onChange={(e) => setDcaAmount(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/70 px-3.5 py-2.5 text-sm tabular-nums outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isHolding}
                  onChange={(e) => setIsHolding(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>纳入「我的持仓组合」（取消勾选则仅放入「关注观察池」）</span>
              </label>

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
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-500/20 disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  {submitting ? "抓取数据中..." : "添加并同步详情"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
