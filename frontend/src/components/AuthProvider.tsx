"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { api, clearStoredToken, setStoredToken } from "@/lib/api";
import { BrandLogo } from "./BrandLogo";

interface AuthContextValue {
  authEnabled: boolean;
  authenticated: boolean;
  username: string | null;
  checking: boolean;
  login: (username: string, password: string, rememberMe: boolean) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  authEnabled: false,
  authenticated: false,
  username: null,
  checking: true,
  login: async () => {},
  logout: async () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [authEnabled, setAuthEnabled] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [username, setUsername] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);

  const checkStatus = useCallback(async () => {
    try {
      const res = await api.getAuthStatus();
      setAuthEnabled(res.auth_enabled);
      setAuthenticated(res.authenticated);
      setUsername(res.username);
    } catch {
      // 后端不可达或未鉴权时保守置为未认证
      setAuthenticated(false);
      setUsername(null);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    checkStatus();
  }, [checkStatus]);

  useEffect(() => {
    const onUnauthorized = () => {
      setAuthenticated(false);
      setUsername(null);
      if (pathname !== "/login") {
        router.replace("/login");
      }
    };
    window.addEventListener("flux:unauthorized", onUnauthorized);
    return () => window.removeEventListener("flux:unauthorized", onUnauthorized);
  }, [pathname, router]);

  useEffect(() => {
    if (checking) return;
    if (authEnabled && !authenticated && pathname !== "/login") {
      router.replace("/login");
    } else if ((!authEnabled || authenticated) && pathname === "/login") {
      router.replace("/");
    }
  }, [checking, authEnabled, authenticated, pathname, router]);

  const login = useCallback(
    async (user: string, pass: string, rememberMe: boolean) => {
      const res = await api.login(user, pass, rememberMe);
      if (res.token) {
        setStoredToken(res.token, rememberMe);
      }
      setAuthEnabled(res.auth_enabled);
      setAuthenticated(true);
      setUsername(res.username);
      router.replace("/");
    },
    [router]
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    clearStoredToken();
    setAuthenticated(false);
    setUsername(null);
    router.replace("/login");
  }, [router]);

  const shouldBlock = checking || (authEnabled && !authenticated && pathname !== "/login");

  return (
    <AuthContext.Provider value={{ authEnabled, authenticated, username, checking, login, logout }}>
      {shouldBlock ? (
        <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-primary)] gap-3">
          <BrandLogo size={48} className="rounded-2xl shadow-lg shadow-slate-900/20" />
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" />
            <span>正在验证安全会话...</span>
          </div>
        </div>
      ) : (
        children
      )}
    </AuthContext.Provider>
  );
}
