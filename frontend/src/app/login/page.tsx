"use client";

import React, { useState } from "react";
import { motion } from "framer-motion";
import { Lock, User, Eye, EyeOff, ShieldCheck, Sun, Moon, Loader2 } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { useAppTheme } from "@/components/ThemeProvider";
import { BrandLogo } from "@/components/BrandLogo";

export default function LoginPage() {
  const { login } = useAuth();
  const { dark, toggleDark, toast } = useAppTheme();

  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError("请输入账号和密码");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await login(username.trim(), password, rememberMe);
      toast("登录成功，欢迎回来", "success");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "登录失败，请检查账号密码");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen relative flex items-center justify-center px-4 py-12 overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* 柔和氛围背景光晕 */}
      <div className="pointer-events-none absolute -top-40 -left-32 w-96 h-96 rounded-full bg-indigo-500/12 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-40 -right-32 w-96 h-96 rounded-full bg-sky-500/12 blur-3xl" />

      {/* 右上角深浅色切换 */}
      <button
        onClick={toggleDark}
        className="fixed top-5 right-5 p-2.5 rounded-2xl bg-white/80 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 backdrop-blur-md text-slate-600 dark:text-slate-300 hover:border-indigo-300 cursor-pointer transition-colors"
        title="切换浅色/深色模式"
      >
        {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-500" />}
      </button>

      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: "spring", stiffness: 360, damping: 30 }}
        className="relative w-full max-w-md glass-card rounded-3xl p-8 space-y-6"
      >
        <div className="text-center space-y-2.5">
          <BrandLogo
            size={54}
            className="mx-auto rounded-2xl shadow-lg shadow-slate-900/20"
          />
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              追风<span className="text-amber-500 dark:text-amber-400">灵投</span>
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              个人私有全资产定投、智能调仓与历史回测终端
            </p>
          </div>
        </div>

        {error && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-2xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200/80 dark:border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-300 font-medium"
          >
            {error}
          </motion.div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1.5">登录账号</label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="输入管理员账号"
                className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950/60 pl-10 pr-4 py-2.5 text-sm outline-none focus:border-indigo-500 transition-colors"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-500 mb-1.5">访问密码</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input
                type={showPwd ? "text" : "password"}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="输入私有访问密码"
                className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-950/60 pl-10 pr-10 py-2.5 text-sm outline-none focus:border-indigo-500 transition-colors"
              />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                className="absolute right-3 top-2.5 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                tabIndex={-1}
              >
                {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between text-xs pt-0.5">
            <label className="flex items-center gap-2 text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>记住登录 30 天</span>
            </label>
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              防爆破保护已启用
            </span>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold shadow-md shadow-indigo-500/25 transition-all cursor-pointer disabled:opacity-60"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
            {submitting ? "安全验证中..." : "进入我的投资工作台"}
          </button>
        </form>

        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-center text-[11px] text-slate-400 leading-relaxed">
          部署至 VPS 时请在 <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">.env</code> 中自定义强密码与{" "}
          <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">AUTH_SECRET</code>
        </div>
      </motion.div>
    </div>
  );
}
