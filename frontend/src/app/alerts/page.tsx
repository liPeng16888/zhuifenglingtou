"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  BellRing,
  Webhook,
  Clock,
  Send,
  Plus,
  Trash2,
  CheckCheck,
  RefreshCw,
  RotateCcw,
  Database,
  Radar,
  Play,
  AlertCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import type { AlertLog, Asset, AssetGroup, HistoryCacheStats, RebalanceRule, WebhookChannel } from "@/lib/types";
import { fmtDateTime } from "@/lib/format";
import { useAppTheme } from "@/components/ThemeProvider";
import { MonitorRuleForm, MonitorRuleModal } from "@/components/MonitorRuleModal";
import { GroupedRuleList } from "@/components/GroupedRuleList";
import { MobileSection } from "@/components/MobileSection";

const CHANNEL_LABELS: Record<string, string> = {
  feishu: "飞书群机器人",
  dingtalk: "钉钉群机器人",
  wecom: "企业微信机器人",
  custom: "自定义 Webhook",
};

export default function AlertsPage() {
  const { toast } = useAppTheme();
  const [tab, setTab] = useState<"monitors" | "alerts" | "webhooks" | "scheduler">("monitors");
  const [alerts, setAlerts] = useState<AlertLog[]>([]);
  const [rules, setRules] = useState<RebalanceRule[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [groups, setGroups] = useState<AssetGroup[]>([]);
  const [editingRule, setEditingRule] = useState<RebalanceRule | null>(null);
  const [webhooks, setWebhooks] = useState<WebhookChannel[]>([]);
  const [jobs, setJobs] = useState<{ id: string; name: string; next_run_time: string | null }[]>([]);
  const [syncLogs, setSyncLogs] = useState<
    { id: number; sync_type: string; status: string; updated_count: number; duration_ms: number; summary: string; created_at: string }[]
  >([]);
  const [cacheStats, setCacheStats] = useState<HistoryCacheStats | null>(null);
  const [warmingCache, setWarmingCache] = useState(false);
  const [checkingAll, setCheckingAll] = useState(false);
  const [checkingRuleId, setCheckingRuleId] = useState<number | null>(null);

  // 新增 Webhook 表单
  const [whName, setWhName] = useState("");
  const [whType, setWhType] = useState<WebhookChannel["channel_type"]>("feishu");
  const [whUrl, setWhUrl] = useState("");
  const [whSecret, setWhSecret] = useState("");
  const [syncing, setSyncing] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [al, rl, asList, grpList, wh, st, cs] = await Promise.all([
        api.listAlerts(),
        api.listRules(),
        api.listAssets("all", "all"),
        api.listGroups(),
        api.listWebhooks(),
        api.getSyncStatus(),
        api.getHistoryCacheStats(),
      ]);
      setAlerts(al);
      setRules(rl);
      setAssets(asList);
      setGroups(grpList);
      setWebhooks(wh);
      setJobs(st.jobs || []);
      setSyncLogs(st.logs || []);
      setCacheStats(cs);
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "加载数据失败", "error");
    }
  }, [toast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleMarkAllRead = async () => {
    await api.markAllAlertsRead();
    toast("所有提醒已标记为已读", "success");
    await loadAll();
  };

  const handleAddWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whUrl.trim()) {
      toast("请填写 Webhook 地址", "error");
      return;
    }
    try {
      await api.createWebhook({
        name: whName.trim() || CHANNEL_LABELS[whType],
        channel_type: whType,
        webhook_url: whUrl.trim(),
        secret: whSecret.trim() || null,
        enabled: true,
      });
      toast("Webhook 推送通道已保存", "success");
      setWhName("");
      setWhUrl("");
      setWhSecret("");
      await loadAll();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "添加失败", "error");
    }
  };

  const handleTestWebhook = async (id: number) => {
    try {
      const res = await api.testWebhook(id);
      toast(res.ok ? `测试消息推送成功：${res.detail}` : `推送失败：${res.detail}`, res.ok ? "success" : "error");
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "测试失败", "error");
    }
  };

  const handleDeleteWebhook = async (id: number) => {
    await api.deleteWebhook(id);
    toast("通道已删除", "info");
    await loadAll();
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      const res = await api.syncNow(true);
      toast(res.summary, "success");
      await loadAll();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "同步失败", "error");
    } finally {
      setSyncing(false);
    }
  };

  const handleWarmHistoryCache = async () => {
    setWarmingCache(true);
    try {
      const res = await api.syncAllHistoryCache();
      toast(res.summary, "success");
      await loadAll();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "历史缓存同步失败", "error");
    } finally {
      setWarmingCache(false);
    }
  };

  const handleEvaluateAll = async () => {
    setCheckingAll(true);
    try {
      const res = await api.evaluateRules(true);
      toast(
        res.triggered_count > 0
          ? `检测完成：触发 ${res.triggered_count} 条监控规则，已写入提醒并同步推送至启用的 Webhook`
          : "检测完成：当前所有启用规则均未达到触发条件",
        res.triggered_count > 0 ? "info" : "success"
      );
      await loadAll();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "规则检测失败", "error");
    } finally {
      setCheckingAll(false);
    }
  };

  const handleEvaluateOne = async (ruleId: number) => {
    setCheckingRuleId(ruleId);
    try {
      const res = await api.evaluateRules(true, ruleId);
      toast(
        res.triggered_count > 0
          ? "该规则已满足条件，已触发告警并尝试推送至 Webhook"
          : "当前市场数据尚未达到该规则的触发阈值",
        res.triggered_count > 0 ? "success" : "info"
      );
      await loadAll();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "检测失败", "error");
    } finally {
      setCheckingRuleId(null);
    }
  };

  const handleToggleRule = async (r: RebalanceRule) => {
    try {
      await api.updateRule(r.id, { enabled: !r.enabled });
      await loadAll();
    } catch {
      // ignore
    }
  };

  const handleDeleteRule = async (id: number) => {
    try {
      await api.deleteRule(id);
      toast("监控规则已删除", "info");
      await loadAll();
    } catch {
      // ignore
    }
  };

  const handleReset = async (seedDemo: boolean) => {
    const msg = seedDemo
      ? "确定清空当前数据并重新生成默认示例投资组合吗？"
      : "确定清空所有示例资产、流水与告警，准备录入你的真实持仓吗？";
    if (!window.confirm(msg)) return;
    try {
      await api.resetSystem(seedDemo);
      toast(seedDemo ? "已重新初始化示例组合" : "已清空所有数据，现在可以录入你的真实投资了", "success");
      await loadAll();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : "重置失败", "error");
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            提醒中心、Webhook 与调度设置
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            管理调仓/溢价/限购预警通知、配置飞书/钉钉/企业微信机器人，并监控每日多轮实时更新任务
          </p>
        </div>
        <div className="flex items-center gap-1 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-1 rounded-2xl w-full sm:w-fit overflow-x-auto no-scrollbar">
          {[
            { key: "monitors", label: `监控规则 (${rules.filter((r) => r.enabled).length})`, icon: Radar },
            { key: "alerts", label: `预警消息 (${alerts.filter((a) => !a.is_read).length})`, icon: BellRing },
            { key: "webhooks", label: `Webhook 推送 (${webhooks.filter((w) => w.enabled).length})`, icon: Webhook },
            { key: "scheduler", label: "每日多轮调度", icon: Clock },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                onClick={() => setTab(t.key as typeof tab)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                  tab === t.key
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab 0: 监控提醒规则配置中心 */}
      {tab === "monitors" && (
        <div className="space-y-5">
          {/* Webhook 联动提示条 */}
          <div
            className={`rounded-2xl px-4 py-3 border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
              webhooks.some((w) => w.enabled)
                ? "bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-200/70 dark:border-emerald-500/25 text-emerald-800 dark:text-emerald-200"
                : "bg-amber-50/80 dark:bg-amber-500/10 border-amber-200/70 dark:border-amber-500/25 text-amber-800 dark:text-amber-200"
            }`}
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {webhooks.some((w) => w.enabled) ? (
                <span>
                  已接入 <strong>{webhooks.filter((w) => w.enabled).length}</strong> 个启用的 Webhook 机器人通道，下方规则触发后将自动推送实时提醒。
                </span>
              ) : (
                <span>
                  尚未配置 Webhook 机器人（飞书 / 钉钉 / 企业微信），目前触发后仅记录在站内「预警消息」。
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {!webhooks.some((w) => w.enabled) && (
                <button
                  onClick={() => setTab("webhooks")}
                  className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                >
                  去配置 Webhook
                </button>
              )}
              <button
                onClick={handleEvaluateAll}
                disabled={checkingAll}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer disabled:opacity-60"
              >
                <Play className={`w-3.5 h-3.5 ${checkingAll ? "animate-spin" : ""}`} />
                {checkingAll ? "巡检中..." : "立即检测全部规则"}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 sm:gap-5">
            {/* 左侧：新建多条件监控规则（手机端默认折叠，避免把已配置规则挤到屏幕外） */}
            <MobileSection
              title="新建监控提醒规则"
              summary="点击展开创建 · 支持价格、溢价、涨跌、限购与仓位偏离"
              icon={<Plus className="w-3.5 h-3.5 text-indigo-500" />}
              defaultOpen={false}
              breakpoint="xl"
              className="xl:col-span-6 glass-card rounded-3xl h-fit"
              bodyClassName="p-4 sm:p-5 space-y-4"
            >
              <div className="hidden xl:block">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-indigo-500" />
                  新建监控提醒规则
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  支持目标价格、溢价率区间、单日涨跌幅、持仓收益率、A 股 PE 估值、限购与仓位偏离
                </p>
              </div>
              <MonitorRuleForm assets={assets} groups={groups} onCreated={loadAll} />
            </MobileSection>

            {/* 右侧：按规则大类分组展示（手机端默认展开且可折叠） */}
            <MobileSection
              title="已配置监控规则"
              summary={`共 ${rules.length} 条规则 · ${rules.filter((r) => r.enabled).length} 条启用中`}
              icon={<Radar className="w-3.5 h-3.5 text-indigo-500" />}
              badge={
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-50 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-300 tabular-nums">
                  {rules.length}
                </span>
              }
              defaultOpen={true}
              breakpoint="xl"
              className="xl:col-span-6 glass-card rounded-3xl"
              bodyClassName="p-4 sm:p-5 space-y-3.5"
            >
              <div className="hidden xl:flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  已配置监控规则（{rules.length} 条）
                </h2>
                <span className="text-[11px] text-slate-400">按规则大类自动归组 · 仅展示已建分类</span>
              </div>

              <div className="xl:max-h-[680px] xl:overflow-y-auto xl:pr-1">
                <GroupedRuleList
                  rules={rules}
                  checkingRuleId={checkingRuleId}
                  onEvaluateOne={handleEvaluateOne}
                  onToggleRule={handleToggleRule}
                  onDeleteRule={handleDeleteRule}
                  onEditRule={(r) => setEditingRule(r)}
                  emptyText="暂无监控规则，可展开上方「新建监控提醒规则」快速创建。"
                />
              </div>
            </MobileSection>
          </div>

          <MonitorRuleModal
            open={editingRule != null}
            onClose={() => setEditingRule(null)}
            assets={assets}
            groups={groups}
            editingRule={editingRule}
            onCreated={loadAll}
          />
        </div>
      )}

      {/* Tab 1: 预警消息列表 */}
      {tab === "alerts" && (
        <div className="glass-card rounded-3xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">历史调仓与风控提醒</h2>
            <button
              onClick={handleMarkAllRead}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              全部标为已读
            </button>
          </div>
          {alerts.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">暂无预警记录</div>
          ) : (
            <div className="space-y-3">
              {alerts.map((a) => (
                <div
                  key={a.id}
                  onClick={() => {
                    if (!a.is_read) api.markAlertRead(a.id).then(loadAll);
                  }}
                  className={`p-4 rounded-2xl border transition-colors cursor-pointer ${
                    a.is_read
                      ? "bg-slate-50/50 dark:bg-slate-900/40 border-slate-100 dark:border-slate-800/70"
                      : "bg-indigo-50/40 dark:bg-indigo-500/10 border-indigo-200/70 dark:border-indigo-500/30"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2">
                      {!a.is_read && <span className="w-2 h-2 rounded-full bg-indigo-500 shrink-0" />}
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                          a.severity === "critical"
                            ? "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                            : a.severity === "warning"
                            ? "bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300"
                            : "bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300"
                        }`}
                      >
                        {a.severity === "critical" ? "重要预警" : a.severity === "warning" ? "调仓提醒" : "系统通知"}
                      </span>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">{a.title}</h3>
                    </div>
                    <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                      {fmtDateTime(a.created_at)}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-line mt-2 leading-relaxed">
                    {a.message.split(/(\*\*.*?\*\*)/g).map((seg, i) =>
                      seg.startsWith("**") && seg.endsWith("**") ? (
                        <strong key={i} className="font-semibold text-slate-900 dark:text-white">
                          {seg.slice(2, -2)}
                        </strong>
                      ) : (
                        <React.Fragment key={i}>{seg}</React.Fragment>
                      )
                    )}
                  </div>
                  {a.suggestion && (
                    <div className="mt-2.5 text-xs px-3 py-2 rounded-xl bg-white/80 dark:bg-slate-950/60 border border-slate-200/60 dark:border-slate-800 text-indigo-700 dark:text-indigo-300">
                      <strong>操作建议：</strong>
                      {a.suggestion}
                    </div>
                  )}
                  <div className="mt-2 text-[11px] text-slate-400">
                    Webhook 推送状态：
                    <span className="font-medium">
                      {a.webhook_status === "sent"
                        ? "已送达"
                        : a.webhook_status === "failed"
                        ? `推送失败 (${a.webhook_detail || ""})`
                        : "未配置或未启用 Webhook"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Webhook 通道配置 */}
      {tab === "webhooks" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-5">
          <MobileSection
            title="添加群机器人 Webhook"
            summary="支持飞书 / 钉钉 / 企业微信 / 自定义 JSON"
            icon={<Plus className="w-3.5 h-3.5 text-indigo-500" />}
            defaultOpen={webhooks.length === 0}
            breakpoint="lg"
            className="lg:col-span-5 glass-card rounded-3xl h-fit"
            bodyClassName="p-4 sm:p-5"
          >
            <form onSubmit={handleAddWebhook} className="space-y-4">
              <h2 className="hidden lg:flex text-sm font-bold text-slate-900 dark:text-white items-center gap-1.5">
                <Plus className="w-4 h-4 text-indigo-500" />
                添加群机器人 Webhook
              </h2>
              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">机器人平台</label>
                  <select
                    value={whType}
                    onChange={(e) => setWhType(e.target.value as WebhookChannel["channel_type"])}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2.5 outline-none"
                  >
                    <option value="feishu">飞书群机器人（支持卡片与签名校验）</option>
                    <option value="dingtalk">钉钉群机器人（支持 Markdown 与加签 Secret）</option>
                    <option value="wecom">企业微信群机器人（Markdown）</option>
                    <option value="custom">自定义 JSON Webhook</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">通道备注名称</label>
                  <input
                    type="text"
                    placeholder="例如：我的投资提醒群"
                    value={whName}
                    onChange={(e) => setWhName(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2.5 outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Webhook URL</label>
                  <input
                    type="url"
                    required
                    placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                    value={whUrl}
                    onChange={(e) => setWhUrl(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2.5 outline-none focus:border-indigo-500"
                  />
                </div>
                {(whType === "feishu" || whType === "dingtalk") && (
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">签名密钥 Secret（可选，如群机器人开启了加签则填写）</label>
                    <input
                      type="password"
                      placeholder="SEC... 或飞书签名校验密钥"
                      value={whSecret}
                      onChange={(e) => setWhSecret(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2.5 outline-none focus:border-indigo-500"
                    />
                  </div>
                )}
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
              >
                保存推送通道
              </button>
            </form>
          </MobileSection>

          <MobileSection
            title="已配置的 Webhook 通道"
            summary={webhooks.length > 0 ? `${webhooks.length} 个通道` : "尚未配置通道"}
            icon={<Webhook className="w-3.5 h-3.5 text-indigo-500" />}
            defaultOpen={true}
            breakpoint="lg"
            className="lg:col-span-7 glass-card rounded-3xl"
            bodyClassName="p-4 sm:p-5 space-y-3"
          >
            <h2 className="hidden lg:block text-sm font-bold text-slate-900 dark:text-white">已配置的 Webhook 通道</h2>
            {webhooks.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                尚未配置 Webhook。在左侧填入飞书、钉钉或企业微信机器人链接，触发调仓规则时即可实时接收推送。
              </div>
            ) : (
              webhooks.map((ch) => (
                <div
                  key={ch.id}
                  className="p-4 rounded-2xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">{ch.name}</span>
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                        {CHANNEL_LABELS[ch.channel_type]}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono truncate mt-1">{ch.webhook_url}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => handleTestWebhook(ch.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-indigo-400 cursor-pointer"
                    >
                      <Send className="w-3 h-3" />
                      发送测试
                    </button>
                    <button
                      onClick={() => handleDeleteWebhook(ch.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-500 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </MobileSection>
        </div>
      )}

      {/* Tab 3: 每日多轮调度与系统管理 */}
      {tab === "scheduler" && (
        <div className="space-y-3.5 sm:space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-5">
            <MobileSection
              title="每日多轮自动更新计划"
              summary={`共 ${jobs.length} 项定时调度任务运行中`}
              icon={<Clock className="w-3.5 h-3.5 text-indigo-500" />}
              defaultOpen={true}
              breakpoint="lg"
              className="lg:col-span-6 glass-card rounded-3xl"
              bodyClassName="p-4 sm:p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h2 className="hidden lg:block text-sm font-bold text-slate-900 dark:text-white">每日多轮自动更新计划</h2>
                <button
                  onClick={handleSyncNow}
                  disabled={syncing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 text-white cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
                  立即全量同步
                </button>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {jobs.map((j) => (
                  <div key={j.id} className="py-2.5 flex items-center justify-between gap-3">
                    <span className="font-medium text-slate-700 dark:text-slate-200">{j.name}</span>
                    <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                      下次：{fmtDateTime(j.next_run_time)}
                    </span>
                  </div>
                ))}
              </div>
            </MobileSection>

            <MobileSection
              title="最近行情同步日志"
              summary={syncLogs.length > 0 ? `最近 ${syncLogs.length} 条 · ${fmtDateTime(syncLogs[0].created_at)}` : "暂无同步日志"}
              icon={<RefreshCw className="w-3.5 h-3.5 text-emerald-500" />}
              defaultOpen={false}
              breakpoint="lg"
              className="lg:col-span-6 glass-card rounded-3xl"
              bodyClassName="p-4 sm:p-5 space-y-3"
            >
              <h2 className="hidden lg:block text-sm font-bold text-slate-900 dark:text-white">最近行情同步日志</h2>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs max-h-96 overflow-y-auto">
                {syncLogs.map((l) => (
                  <div key={l.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800 dark:text-slate-100 truncate">{l.summary}</div>
                      <div className="text-[10px] text-slate-400">{l.sync_type} · {fmtDateTime(l.created_at)}</div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-semibold shrink-0 ${
                        l.status === "success"
                          ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                          : "bg-amber-50 text-amber-700"
                      }`}
                    >
                      {l.status}
                    </span>
                  </div>
                ))}
              </div>
            </MobileSection>
          </div>

          {/* 本地历史日线缓存管理 */}
          <MobileSection
            title="本地历史日线缓存库"
            summary={`已缓存 ${cacheStats?.symbol_count ?? 0} 个标的 · ${(cacheStats?.total_rows ?? 0).toLocaleString()} 条日线`}
            icon={<Database className="w-3.5 h-3.5 text-indigo-500" />}
            defaultOpen={false}
            breakpoint="lg"
            className="glass-card rounded-3xl"
            bodyClassName="p-4 sm:p-5 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="hidden lg:flex text-sm font-bold text-slate-900 dark:text-white items-center gap-1.5">
                  <Database className="w-4 h-4 text-indigo-500" />
                  本地历史日线缓存库（防限流 · 增量同步）
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                  已缓存 <strong>{cacheStats?.symbol_count ?? 0}</strong> 个标的，共{" "}
                  <strong>{(cacheStats?.total_rows ?? 0).toLocaleString()}</strong> 条日线记录；回测与 CSV 导出将优先直接读取本地库，0 重复请求。
                </p>
              </div>
              <button
                onClick={handleWarmHistoryCache}
                disabled={warmingCache}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-60 w-fit"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${warmingCache ? "animate-spin" : ""}`} />
                {warmingCache ? "增量补齐中..." : "一键增量补齐全部产品历史"}
              </button>
            </div>
            {cacheStats && cacheStats.items.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                {cacheStats.items.map((it) => (
                  <div
                    key={`${it.code}-${it.asset_type}`}
                    className="p-3 rounded-2xl bg-slate-50/80 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{it.name}</div>
                      <div className="text-[10px] text-slate-400 tabular-nums mt-0.5">
                        {it.min_date} ~ {it.max_date}
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300 tabular-nums shrink-0">
                      {it.count} 天
                    </span>
                  </div>
                ))}
              </div>
            )}
          </MobileSection>

          <MobileSection
            title="数据管理与重置"
            summary="恢复示例组合或一键清空数据"
            icon={<RotateCcw className="w-3.5 h-3.5 text-rose-500" />}
            defaultOpen={false}
            breakpoint="lg"
            className="glass-card rounded-3xl"
            bodyClassName="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div>
              <h3 className="hidden lg:block text-sm font-bold text-slate-900 dark:text-white">数据管理与重置</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                体验完示例组合后，可一键清空全部示例数据以录入你的真实定投账户，或随时恢复示例数据。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                onClick={() => handleReset(true)}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                恢复示例组合
              </button>
              <button
                onClick={() => handleReset(false)}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 rounded-xl text-xs font-semibold bg-rose-50 dark:bg-rose-500/15 text-rose-600 dark:text-rose-400 hover:bg-rose-100 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                一键清空全部数据
              </button>
            </div>
          </MobileSection>
        </div>
      )}
    </div>
  );
}
