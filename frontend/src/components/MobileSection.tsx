"use client";

import React, { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";

type Breakpoint = "md" | "lg" | "xl";

const BP_HIDE_TRIGGER: Record<Breakpoint, string> = {
  md: "md:hidden",
  lg: "lg:hidden",
  xl: "xl:hidden",
};

const BP_SHOW_BODY: Record<Breakpoint, string> = {
  md: "hidden md:block",
  lg: "hidden lg:block",
  xl: "hidden xl:block",
};

const BP_NO_BORDER: Record<Breakpoint, string> = {
  md: "md:border-t-0",
  lg: "lg:border-t-0",
  xl: "xl:border-t-0",
};

interface MobileSectionProps {
  title: string;
  summary?: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  defaultOpen?: boolean;
  forceOpen?: boolean;
  breakpoint?: Breakpoint;
  /** 外层卡片容器样式（如 glass-card rounded-3xl lg:col-span-6） */
  className?: string;
  /** 内容区在展开/PC 端的内边距，默认 p-4 sm:p-5 */
  bodyClassName?: string;
  children: React.ReactNode;
}

/**
 * 移动端专属可折叠功能栏：
 * - 在移动端（< breakpoint）呈现紧凑的一行折叠条，展示图标、标题与核心汇总信息，点击展开/收起，大幅减少竖向滚动占用。
 * - 在 PC/平板端（>= breakpoint）自动常驻展开，不显示折叠条，100% 保持原 PC 端视觉与布局。
 */
export function MobileSection({
  title,
  summary,
  icon,
  badge,
  defaultOpen = false,
  forceOpen,
  breakpoint = "lg",
  className = "glass-card rounded-3xl",
  bodyClassName = "p-4 sm:p-5",
  children,
}: MobileSectionProps) {
  const [open, setOpen] = useState(defaultOpen);

  useEffect(() => {
    if (forceOpen !== undefined) {
      setOpen(forceOpen);
    }
  }, [forceOpen]);

  const handleToggle = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next && typeof window !== "undefined") {
        // 展开时触发一次 resize，确保内部的 ECharts 画布能从隐藏态正确重算宽度
        requestAnimationFrame(() => {
          window.dispatchEvent(new Event("resize"));
        });
      }
      return next;
    });
  };

  return (
    <div className={className}>
      {/* 手机端折叠栏头部按钮 */}
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        className={`${BP_HIDE_TRIGGER[breakpoint]} w-full flex items-center justify-between gap-2.5 px-4 py-3.5 text-left cursor-pointer active:bg-slate-50/70 dark:active:bg-slate-800/40 rounded-3xl transition-colors`}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {icon && (
            <span className="w-7 h-7 rounded-xl bg-slate-100/90 dark:bg-slate-800/90 flex items-center justify-center shrink-0">
              {icon}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {title}
              </span>
              {badge}
            </div>
            {summary && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                {summary}
              </div>
            )}
          </div>
        </div>
        <span
          className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 transition-all ${
            open
              ? "bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 rotate-180"
              : "bg-slate-100/80 dark:bg-slate-800/80 text-slate-400"
          }`}
        >
          <ChevronDown className="w-4 h-4" />
        </span>
      </button>

      {/* 内容区：手机端按 open 状态显隐，PC 端常驻展示 */}
      <div
        className={`${
          open ? `block border-t border-slate-100 dark:border-slate-800/80 ${BP_NO_BORDER[breakpoint]}` : BP_SHOW_BODY[breakpoint]
        } ${bodyClassName}`}
      >
        {children}
      </div>
    </div>
  );
}
