"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  LayoutDashboard,
  Layers,
  ReceiptText,
  Scale,
  FlaskConical,
  BellRing,
  Sun,
  Moon,
  ArrowUpDown,
  LogOut,
  SlidersHorizontal,
  X,
  ChevronRight,
} from "lucide-react";
import { useAppTheme } from "./ThemeProvider";
import { useAuth } from "./AuthProvider";
import { BrandLogo } from "./BrandLogo";
import { AccountSwitcher } from "./AccountSwitcher";
import { api, getActiveAccountId } from "@/lib/api";
import type { InvestmentAccount } from "@/lib/types";

const NAV_ITEMS = [
  { href: "/", label: "总览仪表盘", shortLabel: "总览", icon: LayoutDashboard },
  { href: "/assets", label: "资产与关注池", shortLabel: "资产", icon: Layers },
  { href: "/transactions", label: "定投流水", shortLabel: "流水", icon: ReceiptText },
  { href: "/rebalance", label: "智能调仓", shortLabel: "调仓", icon: Scale },
  { href: "/backtest", label: "多产品回测", shortLabel: "回测", icon: FlaskConical },
  { href: "/alerts", label: "提醒与调度", shortLabel: "提醒", icon: BellRing },
];

const MOBILE_BOTTOM_TABS = NAV_ITEMS.filter((item) => item.href !== "/backtest");

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { dark, toggleDark, cnColor, toggleCnColor } = useAppTheme();
  const { authEnabled, authenticated, username, logout } = useAuth();
  const [unread, setUnread] = useState(0);
  const [activeAccountId, setActiveAccountIdState] = useState<number>(() => getActiveAccountId() || 1);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isAuthedReady = pathname !== "/login" && (!authEnabled || authenticated);

  useEffect(() => {
    if (!isAuthedReady) return;
    let active = true;
    api
      .listAlerts()
      .then((list) => {
        if (active) setUnread(list.filter((a) => !a.is_read).length);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [pathname, isAuthedReady, activeAccountId]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  const handleSelectAccount = React.useCallback((acc: InvestmentAccount) => {
    setActiveAccountIdState(acc.id);
  }, []);

  // 登录页采用独立全屏极简布局，不渲染侧边栏与底栏
  if (pathname === "/login") {
    return <>{children}</>;
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* ================= 手机端顶部吸顶导航栏 (< lg) ================= */}
      <header className="lg:hidden sticky top-0 z-30 pt-safe bg-white/88 dark:bg-slate-950/88 backdrop-blur-xl border-b border-slate-200/70 dark:border-slate-800/80">
        <div className="h-14 px-3.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Link href="/" className="flex items-center gap-2 shrink-0">
              <BrandLogo
                size={32}
                className="shrink-0 rounded-xl shadow-sm shadow-slate-900/15"
              />
              <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-white hidden xs:inline sm:inline">
                追风<span className="text-amber-500 dark:text-amber-400">灵投</span>
              </span>
            </Link>
            <AccountSwitcher
              activeAccountId={activeAccountId}
              onSelectAccount={handleSelectAccount}
              enabled={isAuthedReady}
              compact
            />
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Link
              href="/backtest"
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                pathname === "/backtest"
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "bg-slate-100/90 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-800"
              }`}
              title="多产品历史回测"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              <span>回测</span>
            </Link>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="p-2 rounded-xl bg-slate-100/90 dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 text-slate-600 dark:text-slate-300 active:scale-95 transition-transform cursor-pointer"
              aria-label="打开偏好设置与更多菜单"
              title="偏好设置与更多"
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* ================= PC 端左侧简约灵动侧边栏 (lg+) ================= */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-screen flex-col justify-between border-r border-slate-200/70 dark:border-slate-800/80 bg-white/80 dark:bg-slate-950/75 backdrop-blur-xl px-4 py-6 z-30">
        <div>
          <Link href="/" className="flex items-center gap-3 px-2 mb-4 group">
            <BrandLogo
              size={38}
              className="shrink-0 rounded-2xl shadow-md shadow-slate-900/15 group-hover:scale-105 transition-transform"
            />
            <div>
              <div className="text-base font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
                追风<span className="text-amber-500 dark:text-amber-400">灵投</span>
              </div>
              <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                全资产定投 · 智能调仓 · 回测
              </div>
            </div>
          </Link>

          {/* 多投资账户切换器（数据完全隔离） */}
          <AccountSwitcher
            activeAccountId={activeAccountId}
            onSelectAccount={handleSelectAccount}
            enabled={isAuthedReady}
          />

          <nav className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`relative flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                    active
                      ? "text-indigo-700 dark:text-indigo-300"
                      : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100/70 dark:hover:bg-slate-800/50"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="nav-active-pill"
                      transition={{ type: "spring", stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-xl bg-indigo-50/90 dark:bg-indigo-500/15 border border-indigo-200/60 dark:border-indigo-500/25 -z-10"
                    />
                  )}
                  <Icon className={`w-4 h-4 shrink-0 ${active ? "text-indigo-600 dark:text-indigo-400" : ""}`} />
                  <span>{item.label}</span>
                  {item.href === "/alerts" && unread > 0 && (
                    <span className="ml-auto inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-semibold bg-rose-500 text-white tabular-nums">
                      {unread > 99 ? "99+" : unread}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* 底部主题与涨跌配色快捷切换 */}
        <div className="flex flex-col gap-2 pt-4 border-t border-slate-200/70 dark:border-slate-800/80">
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={toggleDark}
              className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-slate-100/80 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/80 transition-colors cursor-pointer"
              title="切换浅色/深色模式"
            >
              {dark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-indigo-500" />}
              <span>{dark ? "浅色" : "深色"}</span>
            </button>
            <button
              onClick={toggleCnColor}
              className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-slate-100/80 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/80 transition-colors cursor-pointer"
              title="切换涨跌配色习惯"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />
              <span>{cnColor ? "红涨绿跌" : "绿涨红跌"}</span>
            </button>
          </div>
          {authEnabled && authenticated && (
            <button
              onClick={logout}
              className="flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium bg-slate-100/70 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15 dark:hover:text-rose-300 transition-colors cursor-pointer"
              title="退出当前登录会话"
            >
              <span className="truncate">已登录：{username || "admin"}</span>
              <span className="inline-flex items-center gap-1 shrink-0 font-semibold">
                <LogOut className="w-3.5 h-3.5" />
                退出
              </span>
            </button>
          )}
          <div className="px-2 pt-1 flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500">
            <span className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              多轮实时调度运行中
            </span>
            <span>v1.0</span>
          </div>
        </div>
      </aside>

      {/* ================= 主内容区域 ================= */}
      <main className="flex-1 min-w-0">
        <div
          key={activeAccountId}
          className="max-w-[1440px] mx-auto px-3.5 sm:px-6 lg:px-8 pt-4 pb-[calc(5.25rem+env(safe-area-inset-bottom,0px))] lg:py-8"
        >
          {children}
        </div>
      </main>

      {/* ================= 手机端固定底部 5-Tab 导航栏 (< lg) ================= */}
      <nav
        aria-label="移动端主导航"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 pb-safe bg-white/92 dark:bg-slate-950/92 backdrop-blur-xl border-t border-slate-200/80 dark:border-slate-800/90 shadow-[0_-4px_24px_-8px_rgba(15,23,42,0.08)]"
      >
        <div className="grid grid-cols-5 h-[60px] px-1">
          {MOBILE_BOTTOM_TABS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`relative flex flex-col items-center justify-center gap-0.5 rounded-xl transition-colors active:scale-95 ${
                  active
                    ? "text-indigo-600 dark:text-indigo-400"
                    : "text-slate-500 dark:text-slate-400"
                }`}
              >
                <span className="relative flex items-center justify-center w-9 h-6">
                  {active && (
                    <motion.span
                      layoutId="mobile-tab-pill"
                      transition={{ type: "spring", stiffness: 450, damping: 34 }}
                      className="absolute inset-0 rounded-full bg-indigo-50 dark:bg-indigo-500/20 -z-10"
                    />
                  )}
                  <Icon className="w-[19px] h-[19px]" strokeWidth={active ? 2.25 : 1.9} />
                  {item.href === "/alerts" && unread > 0 && (
                    <span className="absolute -top-1 -right-1.5 inline-flex items-center justify-center min-w-[16px] h-4 px-1 rounded-full text-[9px] font-bold bg-rose-500 text-white tabular-nums ring-2 ring-white dark:ring-slate-950">
                      {unread > 99 ? "99+" : unread}
                    </span>
                  )}
                </span>
                <span className={`text-[10px] leading-none ${active ? "font-bold" : "font-medium"}`}>
                  {item.shortLabel}
                </span>
              </Link>
            );
          })}
        </div>
      </nav>

      {/* ================= 手机端偏好设置与更多抽屉 ================= */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <div className="lg:hidden fixed inset-0 z-[65] flex items-end justify-center">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileMenuOpen(false)}
              className="absolute inset-0 bg-slate-900/45 backdrop-blur-xs"
            />
            <motion.div
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", stiffness: 380, damping: 34 }}
              className="relative w-full max-w-lg rounded-t-3xl bg-white dark:bg-slate-900 border-t border-slate-200/90 dark:border-slate-800 shadow-2xl p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] space-y-4"
            >
              <div className="w-10 h-1 rounded-full bg-slate-200 dark:bg-slate-700 mx-auto -mt-1" />
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <BrandLogo size={34} className="rounded-xl shadow-sm" />
                  <div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white">
                      追风<span className="text-amber-500 dark:text-amber-400">灵投</span> · 移动终端
                    </div>
                    <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                      多轮实时调度运行中 · v1.0
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* 快捷功能直达 */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-400 px-1">快捷页面</div>
                <Link
                  href="/backtest"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center justify-between px-3.5 py-3 rounded-2xl bg-slate-50 dark:bg-slate-800/70 text-sm font-semibold text-slate-800 dark:text-slate-100"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <FlaskConical className="w-4 h-4 text-indigo-500" />
                    多产品历史回测实验室
                  </span>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </Link>
              </div>

              {/* 显示与偏好设置 */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-400 px-1">界面与行情偏好</div>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={toggleDark}
                    className="flex items-center justify-center gap-2 py-3 rounded-2xl text-xs font-semibold bg-slate-100/90 dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer active:scale-[0.98]"
                  >
                    {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-500" />}
                    <span>{dark ? "切换浅色模式" : "切换深色模式"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={toggleCnColor}
                    className="flex items-center justify-center gap-2 py-3 rounded-2xl text-xs font-semibold bg-slate-100/90 dark:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer active:scale-[0.98]"
                  >
                    <ArrowUpDown className="w-4 h-4 text-slate-500" />
                    <span>{cnColor ? "红涨绿跌" : "绿涨红跌"}</span>
                  </button>
                </div>
              </div>

              {/* 账号退出 */}
              {authEnabled && authenticated && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    logout();
                  }}
                  className="w-full flex items-center justify-between px-4 py-3 rounded-2xl text-xs font-semibold bg-rose-50/80 dark:bg-rose-500/10 text-rose-600 dark:text-rose-300 border border-rose-200/60 dark:border-rose-500/20 cursor-pointer active:scale-[0.99]"
                >
                  <span>当前已登录：{username || "admin"}</span>
                  <span className="inline-flex items-center gap-1">
                    <LogOut className="w-3.5 h-3.5" />
                    退出登录
                  </span>
                </button>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
