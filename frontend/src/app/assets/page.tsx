"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Plus,
  RefreshCw,
  Search,
  Star,
  Briefcase,
  AlertTriangle,
  FolderKanban,
  Pencil,
  Trash2,
  ClipboardCheck,
  CalendarClock,
  Clock,
} from "lucide-react";
import { api } from "@/lib/api";
import type { Asset, AssetGroup, AssetType } from "@/lib/types";
import {
  ASSET_TYPE_META,
  fmtCNY,
  fmtDateTime,
  fmtLimitAmount,
  fmtPct,
  fmtSignedCNY,
  getTrendColorClass,
} from "@/lib/format";
import { useAppTheme } from "@/components/ThemeProvider";
import { AssetDetailDrawer } from "@/components/AssetDetailDrawer";
import { AddAssetModal } from "@/components/AddAssetModal";
import { TransactionModal } from "@/components/TransactionModal";
import { AssetGroupModal } from "@/components/AssetGroupModal";
import { InitialHoldingModal } from "@/components/InitialHoldingModal";
import { MobileSection } from "@/components/MobileSection";

const CATEGORY_TABS: { key: "all" | AssetType; label: string }[] = [
  { key: "all", label: "全部品类" },
  { key: "otc_fund", label: "场外基金" },
  { key: "etf", label: "场内基金 (ETF)" },
  { key: "gold", label: "黄金" },
  { key: "crypto", label: "加密货币" },
  { key: "stock", label: "A股" },
  { key: "cash", label: "现金/活期" },
];

export default function AssetsPage() {
  const { cnColor, toast } = useAppTheme();
  const [assets, setAssets] = useState<Asset[]>([]);
  const [groups, setGroups] = useState<AssetGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [scope, setScope] = useState<"all" | "holding" | "groups" | "watchlist">("all");
  const [category, setCategory] = useState<"all" | AssetType>("all");
  const [keyword, setKeyword] = useState("");

  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<AssetGroup | null>(null);
  const [initHoldingOpen, setInitHoldingOpen] = useState(false);
  const [txOpen, setTxOpen] = useState(false);
  const [txAssetId, setTxAssetId] = useState<number | undefined>(undefined);

  const loadAssets = useCallback(async () => {
    try {
      const [list, groupList] = await Promise.all([api.listAssets("all", "all"), api.listGroups()]);
      setAssets(list);
      setGroups(groupList);
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "加载资产列表失败", "error");
    } finally {
      setLoading(false);
    }
  }, [toast]);

  const handleDeleteGroup = async (g: AssetGroup) => {
    if (!window.confirm(`确定删除投资组合「${g.name}」吗？（不会删除组合内的单个产品和交易流水）`)) return;
    try {
      await api.deleteGroup(g.id);
      toast(`已删除组合「${g.name}」`, "info");
      await loadAssets();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "删除组合失败", "error");
    }
  };

  useEffect(() => {
    loadAssets();
  }, [loadAssets]);

  const handleSyncAll = async () => {
    setSyncing(true);
    try {
      const res = await api.syncNow(true);
      toast(res.summary, "success");
      await loadAssets();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "同步失败", "error");
    } finally {
      setSyncing(false);
    }
  };

  const filtered = useMemo(() => {
    return assets.filter((a) => {
      if (scope === "holding" && !(a.is_holding || a.market_value > 0)) return false;
      if (scope === "watchlist" && !a.is_watchlist) return false;
      if (category !== "all" && a.asset_type !== category) return false;
      if (keyword.trim()) {
        const k = keyword.trim().toLowerCase();
        return a.code.toLowerCase().includes(k) || a.name.toLowerCase().includes(k);
      }
      return true;
    });
  }, [assets, scope, category, keyword]);

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            资产与关注池
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            查看场外基金限购额度与全费率、场内 ETF 实时溢价率与 IOPV、黄金/加密货币/A股详情
          </p>
        </div>
        <div className="grid grid-cols-2 sm:flex sm:flex-nowrap items-center gap-2 shrink-0">
          <button
            onClick={handleSyncAll}
            disabled={syncing}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-2xl text-xs font-semibold whitespace-nowrap bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-indigo-300 cursor-pointer disabled:opacity-60 active:scale-[0.98]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin text-indigo-500" : ""}`} />
            {syncing ? "更新中..." : "全量同步"}
          </button>
          <button
            onClick={() => setInitHoldingOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-2xl text-xs font-semibold whitespace-nowrap bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/25 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 cursor-pointer active:scale-[0.98]"
          >
            <ClipboardCheck className="w-3.5 h-3.5" />
            期初持仓导入
          </button>
          <button
            onClick={() => {
              setEditingGroup(null);
              setGroupModalOpen(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-2xl text-xs font-semibold whitespace-nowrap bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-500/25 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 cursor-pointer active:scale-[0.98]"
          >
            <FolderKanban className="w-3.5 h-3.5" />
            创建投资组合
          </button>
          <button
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl text-xs font-semibold whitespace-nowrap bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-500/20 cursor-pointer active:scale-[0.98]"
          >
            <Plus className="w-4 h-4" />
            添加产品
          </button>
        </div>
      </div>

      {/* 过滤栏 */}
      <div className="glass-card rounded-3xl p-3.5 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex items-center gap-1 bg-slate-100/80 dark:bg-slate-800/80 p-1 rounded-2xl w-full sm:w-fit shrink-0 overflow-x-auto no-scrollbar">
          {[
            { key: "all", label: `全部 (${assets.length})` },
            { key: "holding", label: `我的持仓 (${assets.filter((a) => a.is_holding || a.market_value > 0).length})`, icon: Briefcase },
            { key: "groups", label: `投资组合 (${groups.length})`, icon: FolderKanban },
            { key: "watchlist", label: `关注池 (${assets.filter((a) => a.is_watchlist).length})`, icon: Star },
          ].map((tab) => (
            <button
              key={tab.key}
              onClick={() => setScope(tab.key as typeof scope)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                scope === tab.key
                  ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs"
                  : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-1.5">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:pb-0">
            {CATEGORY_TABS.map((t) => (
              <button
                key={t.key}
                onClick={() => setCategory(t.key)}
                className={`px-2.5 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap transition-all cursor-pointer shrink-0 ${
                  category === t.key
                    ? "bg-slate-900 dark:bg-indigo-600 text-white"
                    : "bg-slate-100/80 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/70"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-auto">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="筛选代码/名称..."
              className="pl-8 pr-3 py-2 sm:py-1.5 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 outline-none focus:border-indigo-500 w-full sm:w-36"
            />
          </div>
        </div>
      </div>

      {/* 手动创建的投资组合聚合视图（手机端在全部/持仓视图下默认折叠，切到“投资组合”Tab 时自动展开） */}
      {(scope === "groups" || (scope !== "watchlist" && groups.length > 0)) && (
        <MobileSection
          title="我的投资组合"
          summary={
            groups.length > 0
              ? `${groups.length} 个组合 · 合并市值 ${fmtCNY(
                  groups.reduce((s, g) => s + (g.market_value || 0), 0),
                  0
                )}`
              : "暂无投资组合 · 可将同标的基金合并核算"
          }
          icon={<FolderKanban className="w-3.5 h-3.5 text-indigo-500" />}
          badge={
            groups.length > 0 ? (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300 tabular-nums">
                {groups.length}
              </span>
            ) : undefined
          }
          defaultOpen={scope === "groups"}
          forceOpen={scope === "groups"}
          breakpoint="md"
          className="glass-card rounded-3xl md:bg-transparent md:border-0 md:shadow-none"
          bodyClassName="p-3.5 sm:p-4 md:p-0 space-y-3"
        >
          <div className="hidden md:flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <FolderKanban className="w-4 h-4 text-indigo-500" />
              我的投资组合（同标的合并统一核算）
            </h2>
            <span className="text-[11px] text-slate-400">
              点击组合内的成员标签可直接查看该产品限购与溢价详情
            </span>
          </div>

          {groups.length === 0 ? (
            <div className="glass-card rounded-3xl p-10 text-center space-y-3">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <FolderKanban className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold text-slate-900 dark:text-white">还没有创建投资组合</div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                例如因 QDII 限购分散持有多只纳指基金、或同时持有沪深 300 场内 ETF 与场外联接基金时，可合并为一个组合统一计算合计市值、盈亏与目标占比。
              </p>
              <button
                onClick={() => {
                  setEditingGroup(null);
                  setGroupModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                创建第一个投资组合
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {groups.map((g) => (
                <div
                  key={g.id}
                  className="glass-card rounded-3xl p-5 flex flex-col justify-between gap-3.5 border-l-4"
                  style={{ borderLeftColor: g.color }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: g.color }} />
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">{g.name}</h3>
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 shrink-0">
                          {g.member_count} 只合计
                        </span>
                      </div>
                      {g.description && (
                        <p className="text-[11px] text-slate-400 mt-1 truncate">{g.description}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => {
                          setEditingGroup(g);
                          setGroupModalOpen(true);
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 cursor-pointer"
                        title="编辑组合"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDeleteGroup(g)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                        title="删除组合"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* 合计财务指标 */}
                  <div className="grid grid-cols-3 gap-2 rounded-2xl bg-slate-50/90 dark:bg-slate-900/70 p-3 text-xs tabular-nums">
                    <div>
                      <div className="text-[10px] text-slate-400">合计市值</div>
                      <div className="font-bold text-slate-900 dark:text-white mt-0.5">{fmtCNY(g.market_value, 0)}</div>
                      {(g.pending_drip_total ?? 0) > 0 && (
                        <div className="text-[10px] text-sky-600 dark:text-sky-400 mt-0.5">
                          +待滴灌 {fmtCNY(g.pending_drip_total, 0)}
                        </div>
                      )}
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">合计持仓收益</div>
                      <div className={`font-bold mt-0.5 ${getTrendColorClass(g.unrealized_pnl, cnColor)}`}>
                        {fmtSignedCNY(g.unrealized_pnl)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">占比 / 目标</div>
                      <div className="font-bold mt-0.5 text-slate-800 dark:text-slate-100">
                        {g.actual_weight.toFixed(1)}% <span className="text-slate-400 font-normal">/ {g.target_weight.toFixed(0)}%</span>
                      </div>
                      {(g.pending_drip_total ?? 0) > 0 && (
                        <div className="text-[10px] text-sky-600 dark:text-sky-400 mt-0.5">
                          有效 {(g.effective_weight ?? g.actual_weight).toFixed(1)}%
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 成员产品列表（可点击直达详情） */}
                  <div className="flex flex-wrap gap-1.5">
                    {g.members.map((m) => (
                      <button
                        key={m.id}
                        onClick={() => {
                          const full = assets.find((x) => x.id === m.id);
                          if (full) setSelectedAsset(full);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-indigo-400 transition-colors cursor-pointer tabular-nums"
                      >
                        <span className="font-medium text-slate-700 dark:text-slate-200 max-w-[120px] truncate">
                          {m.name}
                        </span>
                        <span className="text-slate-400">{fmtCNY(m.market_value, 0)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </MobileSection>
      )}

      {/* 单个资产卡片网格 */}
      {scope !== "groups" && (loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 animate-pulse">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-52 rounded-3xl bg-slate-200/70 dark:bg-slate-800" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="glass-card rounded-3xl p-12 text-center text-sm text-slate-400">
          暂无匹配产品，点击右上角「添加产品」即可自动检索并拉取实时数据。
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((a, idx) => {
            const meta = ASSET_TYPE_META[a.asset_type];
            const highPrem = a.premium_rate != null && a.premium_rate >= 2.0;
            return (
              <motion.div
                key={a.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: idx * 0.03 }}
                onClick={() => setSelectedAsset(a)}
                className="glass-card glass-card-hover rounded-3xl p-5 cursor-pointer flex flex-col justify-between gap-4"
              >
                {/* 卡片头部 */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold ${meta.bg}`}>
                        {meta.short}
                      </span>
                      <span className="text-xs font-mono text-slate-400">{a.code}</span>
                      {a.auto_dca_enabled && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                          <CalendarClock className="w-2.5 h-2.5" />
                          自动定投
                        </span>
                      )}
                      {(a.pending_amount ?? 0) > 0 && (
                        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300 tabular-nums">
                          在途 {fmtCNY(a.pending_amount, 0)}
                        </span>
                      )}
                      {(a.pending_drip_total ?? 0) > 0 && (
                        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300 tabular-nums">
                          待滴灌 {fmtCNY(a.pending_drip_total, 0)}
                        </span>
                      )}
                      {(a.dca_total_periods ?? 0) > 0 && (
                        <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300 tabular-nums">
                          已投 {a.dca_total_periods} 期
                        </span>
                      )}
                      {!a.is_holding && a.market_value === 0 && (
                        <span className="px-1.5 py-0.5 rounded-md text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-500">
                          仅关注
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white mt-1.5 truncate">
                      {a.name}
                    </h3>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <div className="text-base font-bold text-slate-900 dark:text-white">
                      {a.asset_type === "crypto"
                        ? `$${a.current_price.toLocaleString("en-US", { maximumFractionDigits: 1 })}`
                        : `¥${a.price_cny.toFixed(a.price_cny < 20 ? 4 : 2)}`}
                    </div>
                    <div className={`text-xs font-semibold ${getTrendColorClass(a.change_pct, cnColor)}`}>
                      {fmtPct(a.change_pct)}
                    </div>
                    <div
                      className="inline-flex items-center justify-end gap-0.5 text-[10px] text-slate-400 mt-0.5"
                      title={a.nav_date ? `行情/净值日期：${a.nav_date}` : "价格更新时间"}
                    >
                      <Clock className="w-2.5 h-2.5 shrink-0" />
                      <span>
                        {a.last_synced_at
                          ? `更新 ${fmtDateTime(a.last_synced_at)}`
                          : a.nav_date
                          ? `净值 ${a.nav_date.slice(5)}`
                          : "未同步"}
                      </span>
                    </div>
                  </div>
                </div>

                {/* 品类专属核心指标区 */}
                <div className="rounded-2xl bg-slate-50/90 dark:bg-slate-900/70 border border-slate-100 dark:border-slate-800/80 p-3 text-xs space-y-1.5">
                  {a.asset_type === "otc_fund" && (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-400">申购状态 / 限额</span>
                        <span
                          className={`font-semibold ${
                            a.daily_limit_amount != null || a.purchase_status === "暂停申购"
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-emerald-600 dark:text-emerald-400"
                          }`}
                        >
                          {fmtLimitAmount(a.daily_limit_amount, a.purchase_status)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between tabular-nums">
                        <span className="text-slate-400">折后申购费 / 管理费</span>
                        <span className="font-medium text-slate-700 dark:text-slate-200">
                          {a.purchase_fee_discount ?? "--"}% / {a.management_fee ?? "--"}%
                        </span>
                      </div>
                      <div className="flex items-center justify-between tabular-nums">
                        <span className="text-slate-400">综合年化持仓费率</span>
                        <span className="font-medium text-slate-700 dark:text-slate-200">
                          {a.holding_fee_total != null ? `${a.holding_fee_total.toFixed(2)}% / 年` : "--"}
                        </span>
                      </div>
                    </>
                  )}

                  {(a.asset_type === "etf" || (a.asset_type === "gold" && /^\d+$/.test(a.code))) && (
                    <>
                      <div className="flex items-center justify-between tabular-nums">
                        <span className="text-slate-400">实时溢价率</span>
                        <span
                          className={`inline-flex items-center gap-1 font-bold ${
                            highPrem ? "text-rose-600 dark:text-rose-400" : "text-slate-800 dark:text-slate-100"
                          }`}
                        >
                          {highPrem && <AlertTriangle className="w-3 h-3" />}
                          {fmtPct(a.premium_rate)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between tabular-nums">
                        <span className="text-slate-400">IOPV 参考净值</span>
                        <span className="font-medium text-slate-700 dark:text-slate-200">
                          {a.iopv ? `¥${a.iopv.toFixed(4)}` : "--"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between tabular-nums">
                        <span className="text-slate-400">交易佣金 / 持仓费率</span>
                        <span className="font-medium text-slate-700 dark:text-slate-200">
                          {a.trade_commission_rate ?? 0.01}% / {a.holding_fee_total?.toFixed(2) ?? "--"}%
                        </span>
                      </div>
                    </>
                  )}

                  {a.asset_type === "gold" && !/^\d+$/.test(a.code) && (
                    <>
                      <div className="flex items-center justify-between tabular-nums">
                        <span className="text-slate-400">上海金实时克价</span>
                        <span className="font-semibold text-amber-600 dark:text-amber-400">
                          {fmtCNY(a.price_cny)} / 克
                        </span>
                      </div>
                      <div className="flex items-center justify-between tabular-nums">
                        <span className="text-slate-400">参考点差费率</span>
                        <span className="font-medium">{a.spread_rate ?? 0.15}%</span>
                      </div>
                    </>
                  )}

                  {a.asset_type === "crypto" && (
                    <>
                      <div className="flex items-center justify-between tabular-nums">
                        <span className="text-slate-400">折合人民币单价</span>
                        <span className="font-semibold text-slate-800 dark:text-slate-100">
                          {fmtCNY(a.price_cny, 0)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between tabular-nums">
                        <span className="text-slate-400">实时汇率 / 交易费率</span>
                        <span className="font-medium">
                          {a.fx_rate_cny} / {a.spread_rate ?? 0.1}%
                        </span>
                      </div>
                    </>
                  )}

                  {a.asset_type === "stock" && (
                    <>
                      <div className="flex items-center justify-between tabular-nums">
                        <span className="text-slate-400">PE (TTM) / PB</span>
                        <span className="font-semibold">
                          {a.pe_ttm ?? "--"} / {a.pb ?? "--"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between tabular-nums">
                        <span className="text-slate-400">佣金 / 卖出印花税</span>
                        <span className="font-medium">
                          {a.trade_commission_rate ?? 0.015}% / {a.stamp_duty_rate ?? 0.05}%
                        </span>
                      </div>
                    </>
                  )}
                </div>

                {/* 底部持仓与占比状态 */}
                <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-100 dark:border-slate-800/70 tabular-nums">
                  <div>
                    <span className="text-slate-400">市值 </span>
                    <strong className="text-slate-900 dark:text-white">{fmtCNY(a.market_value, 0)}</strong>
                    {a.market_value > 0 && (
                      <span className={`ml-1.5 ${getTrendColorClass(a.unrealized_pnl, cnColor)}`}>
                        {fmtSignedCNY(a.unrealized_pnl)}
                      </span>
                    )}
                  </div>
                  <div className="text-slate-400">
                    占比 <strong className="text-slate-700 dark:text-slate-200">{a.actual_weight.toFixed(1)}%</strong>
                    {(a.pending_drip_total ?? 0) > 0 && (
                      <span className="text-sky-600 dark:text-sky-400 ml-1">
                        (有效 {(a.effective_weight ?? a.actual_weight).toFixed(1)}%)
                      </span>
                    )}{" "}
                    / {a.target_weight.toFixed(0)}%
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      ))}

      <AssetDetailDrawer
        asset={selectedAsset}
        onClose={() => setSelectedAsset(null)}
        onUpdated={loadAssets}
        onAddTx={(aid) => {
          setTxAssetId(aid);
          setTxOpen(true);
        }}
      />

      <AddAssetModal open={addOpen} onClose={() => setAddOpen(false)} onSuccess={loadAssets} />

      <AssetGroupModal
        open={groupModalOpen}
        onClose={() => setGroupModalOpen(false)}
        assets={assets}
        editingGroup={editingGroup}
        onSaved={loadAssets}
      />

      <InitialHoldingModal
        open={initHoldingOpen}
        onClose={() => setInitHoldingOpen(false)}
        assets={assets}
        onSuccess={loadAssets}
      />

      <TransactionModal
        open={txOpen}
        onClose={() => setTxOpen(false)}
        assets={assets}
        defaultAssetId={txAssetId}
        onSuccess={loadAssets}
      />
    </div>
  );
}
