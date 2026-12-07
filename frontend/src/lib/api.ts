import type {
  AlertLog,
  Asset,
  AssetGroup,
  BacktestResponse,
  CustomAllocationResponse,
  DashboardData,
  HistoryCacheStats,
  InvestmentAccount,
  RebalancePlan,
  RebalanceRule,
  TransactionItem,
  WebhookChannel,
} from "./types";

const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE !== undefined
    ? process.env.NEXT_PUBLIC_API_BASE
    : "http://localhost:8000";

const TOKEN_KEY = "flux_auth_token";
const ACCOUNT_KEY = "flux_active_account_id";

export function getActiveAccountId(): number | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(ACCOUNT_KEY);
  if (!raw) return null;
  const n = parseInt(raw, 10);
  return Number.isNaN(n) || n <= 0 ? null : n;
}

export function setActiveAccountId(id: number): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(ACCOUNT_KEY, String(id));
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string, remember: boolean): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
  if (!token) return;
  if (remember) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    sessionStorage.setItem(TOKEN_KEY, token);
  }
}

export function clearStoredToken(): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const accountId = getActiveAccountId();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(accountId ? { "X-Account-Id": String(accountId) } : {}),
    ...((init?.headers as Record<string, string>) || {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers,
    cache: "no-store",
  });
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("/api/auth/")) {
      clearStoredToken();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("flux:unauthorized"));
      }
    }
    let msg = `请求失败 (${res.status})`;
    try {
      const data = await res.json();
      if (data?.detail) msg = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json();
}

export const api = {
  getAuthStatus: () =>
    req<{ auth_enabled: boolean; authenticated: boolean; username: string | null }>("/api/auth/status"),
  login: (username: string, password: string, remember_me = true) =>
    req<{ ok: boolean; auth_enabled: boolean; username: string; token: string; expires_in_days?: number }>(
      "/api/auth/login",
      { method: "POST", body: JSON.stringify({ username, password, remember_me }) }
    ),
  logout: () => req<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),

  listAccounts: () => req<InvestmentAccount[]>("/api/accounts"),
  createAccount: (payload: { name: string; description?: string | null; color?: string }) =>
    req<InvestmentAccount>("/api/accounts", { method: "POST", body: JSON.stringify(payload) }),
  updateAccount: (id: number, payload: { name?: string; description?: string | null; color?: string }) =>
    req<InvestmentAccount>(`/api/accounts/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteAccount: (id: number) =>
    req<{ deleted: boolean; id: number }>(`/api/accounts/${id}`, { method: "DELETE" }),

  getDashboard: () => req<DashboardData>("/api/dashboard"),
  searchInstruments: (q: string, assetType?: string) =>
    req<{ items: { code: string; name: string; asset_type: string; market: string; extra?: string }[] }>(
      `/api/search?q=${encodeURIComponent(q)}${assetType ? `&asset_type=${assetType}` : ""}`
    ),

  listAssets: (scope = "all", assetType = "all") =>
    req<Asset[]>(`/api/assets?scope=${scope}&asset_type=${assetType}`),
  getAsset: (id: number) => req<Asset>(`/api/assets/${id}`),
  createAsset: (payload: Record<string, unknown>) =>
    req<Asset>("/api/assets", { method: "POST", body: JSON.stringify(payload) }),
  updateAsset: (id: number, payload: Record<string, unknown>) =>
    req<Asset>(`/api/assets/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteAsset: (id: number) => req<{ deleted: boolean }>(`/api/assets/${id}`, { method: "DELETE" }),
  syncAsset: (id: number) => req<Asset>(`/api/assets/${id}/sync`, { method: "POST" }),
  addDripBudget: (id: number, amount: number, mode: "auto" | "stop_amount" | "reserved" = "auto") =>
    req<Asset>(`/api/assets/${id}/add-drip-budget`, {
      method: "POST",
      body: JSON.stringify({ amount, mode }),
    }),
  getAssetHistory: (id: number, range = "180d", interval = "1d") =>
    req<{
      asset_id: number;
      code: string;
      name: string;
      interval: string;
      points: { date: string; price: number }[];
      cache_meta?: { source: string; cached_total: number; newly_fetched: number; min_date?: string; max_date?: string };
      note?: string | null;
    }>(`/api/assets/${id}/history?range=${range}&interval=${interval}`),
  getAssetHistoryExportUrl: (id: number, range = "all", interval = "1d") => {
    const tok = getStoredToken();
    const accId = getActiveAccountId();
    return `${API_BASE}/api/assets/${id}/history/export?range=${encodeURIComponent(range)}&interval=${encodeURIComponent(interval)}${
      tok ? `&token=${encodeURIComponent(tok)}` : ""
    }${accId ? `&account_id=${accId}` : ""}`;
  },
  getHistoryCacheStats: () => req<HistoryCacheStats>("/api/history/cache-stats"),
  syncAllHistoryCache: () =>
    req<{ synced_assets: number; newly_fetched: number; duration_ms: number; summary: string }>(
      "/api/history/sync-all",
      { method: "POST" }
    ),

  listTransactions: (assetId?: number) =>
    req<TransactionItem[]>(`/api/transactions${assetId ? `?asset_id=${assetId}` : ""}`),
  createTransaction: (payload: Record<string, unknown>) =>
    req<TransactionItem>("/api/transactions", { method: "POST", body: JSON.stringify(payload) }),
  updateTransaction: (id: number, payload: Record<string, unknown>) =>
    req<TransactionItem>(`/api/transactions/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteTransaction: (id: number) =>
    req<{ deleted: boolean }>(`/api/transactions/${id}`, { method: "DELETE" }),
  settlePendingTransactions: (assetId?: number, notifyWebhook = false) =>
    req<{ settled_count: number; remaining_pending: number; settled: unknown[] }>(
      `/api/transactions/settle-pending?notify_webhook=${notifyWebhook}${assetId ? `&asset_id=${assetId}` : ""}`,
      { method: "POST" }
    ),
  confirmTransaction: (
    id: number,
    payload: { price?: number; shares?: number; fee?: number; note?: string }
  ) =>
    req<TransactionItem>(`/api/transactions/${id}/confirm`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  initHoldingsBatch: (items: Record<string, unknown>[]) =>
    req<{ count: number; items: { asset_id: number; code: string; name: string; shares: number; avg_cost: number; cost_basis: number; market_value: number }[] }>(
      "/api/holdings/init-batch",
      { method: "POST", body: JSON.stringify({ items }) }
    ),
  runAutoDcaNow: (assetId?: number, notifyWebhook = true) =>
    req<{ date: string; recorded_count: number; skipped_count: number; recorded: unknown[]; skipped: { code: string; name: string; reason: string }[] }>(
      `/api/dca/run-now?notify_webhook=${notifyWebhook}${assetId ? `&asset_id=${assetId}` : ""}`,
      { method: "POST" }
    ),

  syncNow: (includeDetails = true) =>
    req<{ status: string; updated_count: number; total_count: number; summary: string; triggered_alerts: unknown[] }>(
      `/api/sync/now?include_details=${includeDetails}`,
      { method: "POST" }
    ),
  getSyncStatus: () =>
    req<{
      jobs: { id: string; name: string; next_run_time: string | null }[];
      logs: { id: number; sync_type: string; status: string; updated_count: number; duration_ms: number; summary: string; created_at: string }[];
    }>("/api/sync/status"),

  calculateRebalance: (payload: {
    mode: "cashflow" | "full";
    cash_amount: number;
    min_trade_amount?: number;
    use_groups?: boolean;
    include_drip_budget?: boolean;
  }) =>
    req<RebalancePlan>("/api/rebalance/calculate", { method: "POST", body: JSON.stringify(payload) }),
  executeRebalance: (payload: { items: unknown[]; note?: string }) =>
    req<{ executed: number }>("/api/rebalance/execute", { method: "POST", body: JSON.stringify(payload) }),
  saveTargetWeights: (weights: Record<number, number>, groupWeights: Record<number, number> = {}) =>
    req<{ updated: number }>("/api/rebalance/weights", {
      method: "POST",
      body: JSON.stringify({ weights, group_weights: groupWeights }),
    }),

  listRules: () => req<RebalanceRule[]>("/api/rules"),
  createRule: (payload: Record<string, unknown>) =>
    req<RebalanceRule>("/api/rules", { method: "POST", body: JSON.stringify(payload) }),
  updateRule: (id: number, payload: Record<string, unknown>) =>
    req<RebalanceRule>(`/api/rules/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteRule: (id: number) => req<{ deleted: boolean }>(`/api/rules/${id}`, { method: "DELETE" }),
  evaluateRules: (force = true, ruleId?: number) =>
    req<{ triggered_count: number; alerts: AlertLog[] }>(
      `/api/rules/evaluate?force=${force}${ruleId ? `&rule_id=${ruleId}` : ""}`,
      { method: "POST" }
    ),

  listWebhooks: () => req<WebhookChannel[]>("/api/webhooks"),
  createWebhook: (payload: Record<string, unknown>) =>
    req<WebhookChannel>("/api/webhooks", { method: "POST", body: JSON.stringify(payload) }),
  updateWebhook: (id: number, payload: Record<string, unknown>) =>
    req<WebhookChannel>(`/api/webhooks/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteWebhook: (id: number) => req<{ deleted: boolean }>(`/api/webhooks/${id}`, { method: "DELETE" }),
  testWebhook: (id: number) => req<{ ok: boolean; detail: string }>(`/api/webhooks/${id}/test`, { method: "POST" }),

  listAlerts: () => req<AlertLog[]>("/api/alerts"),
  markAlertRead: (id: number) => req<{ ok: boolean }>(`/api/alerts/${id}/read`, { method: "POST" }),
  markAllAlertsRead: () => req<{ ok: boolean }>("/api/alerts/read-all", { method: "POST" }),

  runBacktest: (payload: Record<string, unknown>) =>
    req<BacktestResponse>("/api/backtest/run", { method: "POST", body: JSON.stringify(payload) }),
  exportBacktestCsv: async (payload: Record<string, unknown>) => {
    const tok = getStoredToken();
    const res = await fetch(`${API_BASE}/api/backtest/export`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("导出回测 CSV 失败");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `追风灵投_回测报告_${payload.start_date || ""}_${payload.end_date || ""}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  listGroups: () => req<AssetGroup[]>("/api/groups"),
  createGroup: (payload: {
    name: string;
    description?: string | null;
    color?: string;
    target_weight?: number;
    asset_ids: number[];
    sync_to_allocation?: boolean;
  }) => req<AssetGroup>("/api/groups", { method: "POST", body: JSON.stringify(payload) }),
  updateGroup: (
    id: number,
    payload: {
      name?: string;
      description?: string | null;
      color?: string;
      target_weight?: number;
      asset_ids?: number[];
    }
  ) => req<AssetGroup>(`/api/groups/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteGroup: (id: number) => req<{ deleted: boolean }>(`/api/groups/${id}`, { method: "DELETE" }),

  listAllocations: () => req<CustomAllocationResponse>("/api/allocations"),
  addAllocationItem: (payload: {
    item_type: "group" | "asset";
    group_id?: number;
    asset_id?: number;
    target_weight?: number;
    color?: string;
  }) => req<CustomAllocationResponse>("/api/allocations", { method: "POST", body: JSON.stringify(payload) }),
  updateAllocationItem: (id: number, payload: { target_weight?: number; color?: string; sort_order?: number }) =>
    req<CustomAllocationResponse>(`/api/allocations/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  deleteAllocationItem: (id: number) =>
    req<CustomAllocationResponse>(`/api/allocations/${id}`, { method: "DELETE" }),
  resetAllocations: () => req<CustomAllocationResponse>("/api/allocations/reset", { method: "POST" }),

  resetSystem: (seedDemo = false) =>
    req<{ reset?: boolean; seeded?: boolean }>(`/api/system/reset?seed_demo=${seedDemo}`, { method: "POST" }),
};
