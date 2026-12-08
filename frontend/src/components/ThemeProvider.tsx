"use client";

import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";

interface ToastItem {
  id: number;
  type: "success" | "error" | "info";
  text: string;
}

interface AppContextValue {
  dark: boolean;
  toggleDark: () => void;
  cnColor: boolean; // true=红涨绿跌, false=绿涨红跌
  toggleCnColor: () => void;
  toast: (text: string, type?: "success" | "error" | "info") => void;
}

const AppContext = createContext<AppContextValue>({
  dark: false,
  toggleDark: () => {},
  cnColor: true,
  toggleCnColor: () => {},
  toast: () => {},
});

export function useAppTheme() {
  return useContext(AppContext);
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [dark, setDark] = useState(false);
  const [cnColor, setCnColor] = useState(true);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    const savedTheme = localStorage.getItem("flux_theme");
    const savedColor = localStorage.getItem("flux_cn_color");
    if (savedTheme === "dark") {
      setDark(true);
      document.documentElement.classList.add("dark");
    }
    if (savedColor === "false") {
      setCnColor(false);
    }
  }, []);

  const toggleDark = useCallback(() => {
    setDark((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle("dark", next);
      localStorage.setItem("flux_theme", next ? "dark" : "light");
      return next;
    });
  }, []);

  const toggleCnColor = useCallback(() => {
    setCnColor((prev) => {
      const next = !prev;
      localStorage.setItem("flux_cn_color", String(next));
      return next;
    });
  }, []);

  const toast = useCallback((text: string, type: "success" | "error" | "info" = "info") => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  return (
    <AppContext.Provider value={{ dark, toggleDark, cnColor, toggleCnColor, toast }}>
      {children}
      <div className="fixed top-[calc(3.75rem+env(safe-area-inset-top,0px))] inset-x-3 sm:inset-x-auto sm:top-auto sm:bottom-5 sm:right-5 z-[100] flex flex-col items-center sm:items-end gap-2 pointer-events-none">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: -12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.96 }}
              transition={{ type: "spring", stiffness: 420, damping: 32 }}
              className="pointer-events-auto flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/80 dark:border-slate-700/80 shadow-xl text-xs sm:text-sm font-medium text-slate-800 dark:text-slate-100 w-full sm:w-auto max-w-sm"
            >
              {t.type === "success" && <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />}
              {t.type === "error" && <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />}
              {t.type === "info" && <Info className="w-4 h-4 text-indigo-500 shrink-0" />}
              <span className="leading-snug">{t.text}</span>
              <button
                onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                className="ml-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </AppContext.Provider>
  );
}
