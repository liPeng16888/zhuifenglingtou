"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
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
} from "lucide-react";
import { useAppTheme } from "./ThemeProvider";
import { useAuth } from "./AuthProvider";
import { BrandLogo } from "./BrandLogo";
import { AccountSwitcher } from "./AccountSwitcher";
import { api, getActiveAccountId } from "@/lib/api";
import type { InvestmentAccount } from "@/lib/types";

const NAV_ITEMS = [
  { href: "/", label: "总览仪表盘", icon: LayoutDashboard },
  { href: "/assets", label: "资产与关注池", icon: Layers },
  { href: "/transactions", label: "定投流水", icon: ReceiptText },
  { href: "/rebalance", label: "智能调仓", icon: Scale },
  { href: "/backtest", label: "多产品回测", icon: FlaskConical },
  { href: "/alerts", label: "提醒与调度", icon: BellRing },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { dark, toggleDark, cnColor, toggleCnColor } = useAppTheme();
  const { authEnabled, authenticated, username, logout } = useAuth();
  const [unread, setUnread] = useState(0);
  const [activeAccountId, setActiveAccountIdState] = useState<number>(() => getActiveAccountId() || 1);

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

  const handleSelectAccount = React.useCallback((acc: InvestmentAccount) => {
    setActiveAccountIdState(acc.id);
  }, []);

  // 登录页采用独立全屏极简布局，不渲染侧边栏
  if (pathname === "/login") {
    return <>{children}</>;
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* 左侧简约灵动侧边栏 */}
      <aside className="lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-screen flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-slate-200/70 dark:border-slate-800/80 bg-white/80 dark:bg-slate-950/75 backdrop-blur-xl px-4 py-4 lg:py-6 z-30">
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

          <nav className="flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0">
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
        <div className="hidden lg:flex flex-col gap-2 pt-4 border-t border-slate-200/70 dark:border-slate-800/80">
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

      {/* 主内容区域（按 activeAccountId 自动切换重挂载，确保不同账户数据 100% 隔离刷新） */}
      <main className="flex-1 min-w-0">
        <div key={activeAccountId} className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
          {children}
        </div>
      </main>
    </div>
  );
}
