import * as React from "react";
import {
  FileText,
  ScanSearch,
  AlertTriangle,
  AlertOctagon,
  ShieldCheck,
  Flag,
  Clock,
  Target,
  TrendingUp,
  TrendingDown,
  ArrowRight,
  Eye,
  Loader2,
  Activity,
  RefreshCw,
  Layers,
  BarChart3,
  PieChart as PieIcon,
} from "lucide-react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { hasPermission, subscribeToRealtimeTable } from "@/lib/supabase";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as ReTooltip,
  ResponsiveContainer,
  Legend,
} from "recharts";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  listCasesForDashboard,
  flushSyncQueue,
  syncLocalDbWithRemote,
  sanitizeMediaUrl,
  type DashboardSummary,
  type CaseRow,
} from "@/lib/db";
import { DocumentThumbnail } from "@/components/common/DocumentThumbnail";
import { useAuthStore } from "@/store/auth";
import { useAuth } from "@/providers/AuthProvider";

function isDashboardAirGap(): boolean {
  const offline = typeof navigator !== "undefined" && !navigator.onLine;
  let sim = false;
  try {
    sim = typeof window !== "undefined" && localStorage.getItem("tg_simulate_airgap") === "true";
  } catch {}
  return offline || sim;
}
import {
  resolveSpecimenUrl,
  getUserScannedSpecimens,
} from "@/lib/specimenResolver";
import {
  cn,
  formatTimeAgo,
  statusColor,
  riskColor,
  formatDuration,
} from "@/lib/utils";

/* ─── Modern High-Tech Stat Card ─── */
type AccentColor =
  | "sky"
  | "cyan"
  | "rose"
  | "amber"
  | "emerald"
  | "purple"
  | "indigo"
  | "teal";

interface StatCardProps {
  icon: React.ComponentType<{ className?: string }>;
  accent: AccentColor;
  label: string;
  value: string | number;
  subValue?: string;
  badge?: {
    text: string;
    variant: AccentColor;
  };
  progress?: {
    value: number; // 0 to 100
    colorClass: string;
  };
  delta?: { value: string; positive?: boolean };
  loading?: boolean;
}

const ACCENT_STYLES: Record<
  AccentColor,
  {
    iconBox: string;
    badgeCls: string;
  }
> = {
  sky: {
    iconBox: "bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300 border border-blue-200 dark:border-blue-800",
    badgeCls: "bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800",
  },
  cyan: {
    iconBox: "bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300 border border-sky-200 dark:border-sky-800",
    badgeCls: "bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800",
  },
  rose: {
    iconBox: "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300 border border-rose-200 dark:border-rose-800",
    badgeCls: "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800",
  },
  amber: {
    iconBox: "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-200 dark:border-amber-800",
    badgeCls: "bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
  },
  emerald: {
    iconBox: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800",
    badgeCls: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800",
  },
  purple: {
    iconBox: "bg-purple-50 text-purple-700 dark:bg-purple-950/50 dark:text-purple-300 border border-purple-200 dark:border-purple-800",
    badgeCls: "bg-purple-50 text-purple-800 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800",
  },
  indigo: {
    iconBox: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800",
    badgeCls: "bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800",
  },
  teal: {
    iconBox: "bg-teal-50 text-teal-700 dark:bg-teal-950/50 dark:text-teal-300 border border-teal-200 dark:border-teal-800",
    badgeCls: "bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800",
  },
};

function StatCard({
  icon: Icon,
  accent,
  label,
  value,
  subValue,
  badge,
  progress,
  delta,
  loading,
}: StatCardProps) {
  const styles = ACCENT_STYLES[accent] || ACCENT_STYLES.sky;

  return (
    <div className="group relative rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-slate-900/95 p-5 shadow-xs hover:shadow-md hover:border-slate-300 dark:hover:border-slate-700/80 transition-all duration-200 flex flex-col justify-between overflow-hidden">
      <div className="absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-blue-500/30 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none" />
      <div>
        <div className="flex items-start justify-between gap-2.5">
          <div
            className={cn(
              "h-10 w-10 rounded-lg flex items-center justify-center shadow-2xs",
              styles.iconBox
            )}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
          </div>

          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            {badge && !loading && (
              <span
                className={cn(
                  "inline-flex items-center px-2 py-0.5 rounded text-[10px] font-mono font-semibold border tracking-wide",
                  styles.badgeCls
                )}
              >
                {badge.text}
              </span>
            )}
            {delta && !loading && (
              <span
                className={cn(
                  "inline-flex items-center gap-0.5 text-[11px] font-semibold font-mono px-1.5 py-0.5 rounded border",
                  delta.positive
                    ? "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800"
                    : "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800"
                )}
              >
                {delta.positive ? (
                  <TrendingUp className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <TrendingDown className="h-3 w-3" aria-hidden="true" />
                )}
                {delta.value}
              </span>
            )}
          </div>
        </div>

        <div className="mt-3.5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
            {label}
          </div>

          {loading ? (
            <div className="h-7 w-20 bg-slate-100 dark:bg-slate-800 animate-pulse rounded" />
          ) : (
            <div className="flex items-baseline justify-between gap-2">
              <div className="text-2xl font-bold tabular-nums tracking-tight text-slate-900 dark:text-slate-100">
                {value}
              </div>
              {subValue && (
                <span className="text-xs text-slate-500 dark:text-slate-400 truncate text-right">
                  {subValue}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {progress && !loading && (
        <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800/80">
          <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className={cn(
                "h-full rounded-full transition-all duration-300",
                progress.colorClass
              )}
              style={{
                width: `${Math.min(100, Math.max(0, progress.value))}%`,
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/* ─── Dashboard Page ─── */
export function DashboardPage() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const user = useAuthStore((s) => s.user);
  const { logout } = useAuth();
  const queryClient = useQueryClient();
  const [syncTick, setSyncTick] = React.useState(0);
  const [isManualSyncing, setIsManualSyncing] = React.useState(false);
  const [syncNotice, setSyncNotice] = React.useState<{
    tone: "info" | "success" | "warning" | "error";
    text: string;
  } | null>(null);
  const isLocalOnlyUser = Boolean(
    user?.name?.includes("Demo Sandbox") ||
      user?.name?.includes("Air-Gap") ||
      user?.email?.endsWith("@trustgate.local")
  );
  const isOfflineOrAirGap = isDashboardAirGap() || isLocalOnlyUser;
  const { data, isLoading, refetch, dataUpdatedAt } =
    useQuery<DashboardSummary>({
      queryKey: ["dashboard"],
      queryFn: listCasesForDashboard,
      enabled: isAuthenticated,
      staleTime: 0,
      refetchInterval: isAuthenticated && !isOfflineOrAirGap ? 3_000 : false,
    });

  // Real-time WebSocket connection and window event updates for instant sync
  React.useEffect(() => {
    if (!isAuthenticated) return;
    let active = true;

    const onUpdate = () => {
      if (active && useAuthStore.getState().isAuthenticated) {
        setSyncTick((t) => t + 1);
        queryClient.invalidateQueries({ queryKey: ["dashboard"] });
        refetch();
      }
    };

    window.addEventListener("trustgate:case_saved", onUpdate);
    window.addEventListener("cases_changed", onUpdate);
    window.addEventListener("trustgate:report_saved", onUpdate);
    window.addEventListener("reports_changed", onUpdate);
    window.addEventListener("tg:new_alert", onUpdate);
    window.addEventListener("tg:db_updated", onUpdate);

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== "undefined") {
        bc = new BroadcastChannel("trustgate_live_events");
        bc.onmessage = () => onUpdate();
      }
    } catch {}

    const onStorage = (e: StorageEvent) => {
      if (e.key === "tg:last_db_change") {
        onUpdate();
      }
    };
    window.addEventListener("storage", onStorage);

    const unsubscribeRealtimeCases = subscribeToRealtimeTable(
      "dashboard-cases-sync",
      "cases",
      () => onUpdate()
    );
    const unsubscribeRealtimeReports = subscribeToRealtimeTable(
      "dashboard-reports-sync",
      "reports",
      () => onUpdate()
    );
    const unsubscribeRealtimeDocs = subscribeToRealtimeTable(
      "dashboard-documents-sync",
      "documents",
      () => onUpdate()
    );
    const unsubscribeRealtimeDocImages = subscribeToRealtimeTable(
      "dashboard-doc-images-sync",
      "document_images",
      () => onUpdate()
    );
    const onNetworkOrAirGapChange = () => onUpdate();
    window.addEventListener("tg:airgap_changed", onNetworkOrAirGapChange);
    window.addEventListener("online", onNetworkOrAirGapChange);
    window.addEventListener("offline", onNetworkOrAirGapChange);
    return () => {
      active = false;
      window.removeEventListener("trustgate:case_saved", onUpdate);
      window.removeEventListener("cases_changed", onUpdate);
      window.removeEventListener("trustgate:report_saved", onUpdate);
      window.removeEventListener("reports_changed", onUpdate);
      window.removeEventListener("tg:new_alert", onUpdate);
      window.removeEventListener("tg:db_updated", onUpdate);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("tg:airgap_changed", onNetworkOrAirGapChange);
      window.removeEventListener("online", onNetworkOrAirGapChange);
      window.removeEventListener("offline", onNetworkOrAirGapChange);
      unsubscribeRealtimeCases();
      unsubscribeRealtimeReports();
      unsubscribeRealtimeDocs();
      unsubscribeRealtimeDocImages();
      if (bc) bc.close();
    };
  }, [queryClient, refetch, isAuthenticated]);

  /* Real-time live data computed directly from Supabase PostgreSQL */
  const riskDistribution = data?.riskDistribution ?? [];
  const screeningVolume = data?.dailyScreeningVolume ?? [];
  const alertTrends = data?.dailyAlertTrends ?? [];
  const documentTypes = data?.documentTypes ?? [];
  const statusFlow = data?.statusFlow ?? [];

  const liveRecentCases = React.useMemo(() => {
    const userScanned = isOfflineOrAirGap ? getUserScannedSpecimens() : [];
    const dbCases = data?.recentCases ?? [];
    const list: CaseRow[] = [];
    const existingCodes = new Set<string>();
    const existingIds = new Set<string>();

    for (const u of userScanned) {
      if (existingCodes.has(u.case_code) || existingIds.has(u.id)) continue;
      existingCodes.add(u.case_code);
      existingIds.add(u.id);

      const resolvedImg = resolveSpecimenUrl(
        u.image_url,
        u.case_code,
        u.document_type
      );
      list.push({
        id: u.id,
        case_code: u.case_code,
        created_by: "1400f02a-dbaa-40d0-9e56-de2d00d30b88",
        created_at: u.created_at,
        updated_at: u.created_at,
        document_type: u.document_type,
        country_code: u.country_code ?? null,
        status: u.risk_level === "HIGH" ? "FLAGGED" : "CLEARED",
        risk_score:
          u.risk_level === "HIGH" ? 85 : u.risk_level === "MEDIUM" ? 50 : 15,
        risk_level: u.risk_level,
        processing_time_ms: 1250,
        review_status: u.risk_level === "HIGH" ? "IN_REVIEW" : "COMPLETED",
        priority: u.risk_level === "HIGH" ? "HIGH" : "NORMAL",
        is_demo: false,
        officer_decision: u.risk_level === "HIGH" ? "FLAGGED" : "CLEARED",
        decision_timestamp: u.created_at,
        notes: "Live evaluated biometric document screening.",
        storage_url: resolvedImg,
        image_url: resolvedImg,
        profiles: {
          display_name: "Field Officer (Active)",
          badge_id: "FO-8921",
        },
        assigned: { display_name: "Field Officer (Active)" },
      });
    }

    for (const c of dbCases) {
      if (existingCodes.has(c.case_code) || existingIds.has(c.id)) continue;
      existingCodes.add(c.case_code);
      existingIds.add(c.id);

      const resolved = isOfflineOrAirGap
        ? resolveSpecimenUrl(c.storage_url || c.image_url, c.case_code, c.document_type)
        : sanitizeMediaUrl(c.storage_url || c.image_url);
      list.push({
        ...c,
        storage_url: resolved,
        image_url: resolved,
      });
    }

    list.sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

    return list.slice(0, 10);
  }, [data?.recentCases, syncTick, isOfflineOrAirGap]);

  const userScannedList = isOfflineOrAirGap ? getUserScannedSpecimens() : [];
  const dbCodes = new Set((data?.recentCases ?? []).map((c) => c.case_code));
  const newScansCount = isOfflineOrAirGap
    ? userScannedList.filter((u) => !dbCodes.has(u.case_code)).length
    : 0;
  const baseTotal = data?.totalCases ?? 0;
  const displayTotalCases = Math.max(baseTotal, baseTotal + newScansCount);

  // Compute live percentages for high, medium, low, flagged
  const totalCasesNum = Math.max(1, displayTotalCases);
  const highCount = data?.highRiskCount ?? 0;
  const medCount = data?.mediumRiskCount ?? 0;
  const lowCount = data?.lowRiskCount ?? 0;
  const flaggedCount = data?.flaggedCount ?? 0;

  const highPct = Math.round((highCount / totalCasesNum) * 100);
  const medPct = Math.round((medCount / totalCasesNum) * 100);
  const lowPct = Math.round((lowCount / totalCasesNum) * 100);
  const flaggedPct = Math.round((flaggedCount / totalCasesNum) * 100);

  const statCards: StatCardProps[] = [
    {
      icon: FileText,
      accent: "sky",
      label: "Total Cases",
      value: displayTotalCases.toLocaleString(),
      subValue: isOfflineOrAirGap ? "Local Offline Sandbox" : "Live Supabase DB",
      badge: {
        text: "PERSISTED",
        variant: "sky",
      },
      progress: {
        value: 100,
        colorClass: "bg-sky-500",
      },
      loading: isLoading,
    },
    {
      icon: ScanSearch,
      accent: "cyan",
      label: "Today's Screenings",
      value: data?.todayCases.toLocaleString() ?? "0",
      subValue: "Terminal 01..04",
      badge: {
        text: "ACTIVE",
        variant: "cyan",
      },
      progress: {
        value: data?.todayCases ? Math.min(100, data.todayCases * 12) : 6,
        colorClass: "bg-cyan-500",
      },
      loading: isLoading,
    },
    {
      icon: AlertOctagon,
      accent: "rose",
      label: "High Risk",
      value: highCount.toLocaleString(),
      subValue: `${highPct}% of total volume`,
      badge: {
        text: `${highPct}% HIGH RISK`,
        variant: "rose",
      },
      progress: {
        value: highPct,
        colorClass: "bg-gradient-to-r from-rose-500 to-red-600",
      },
      loading: isLoading,
    },
    {
      icon: AlertTriangle,
      accent: "amber",
      label: "Medium Risk",
      value: medCount.toLocaleString(),
      subValue: `${medPct}% of total volume`,
      badge: {
        text: `${medPct}% MEDIUM RISK`,
        variant: "amber",
      },
      progress: {
        value: medPct,
        colorClass: "bg-gradient-to-r from-amber-500 to-yellow-500",
      },
      loading: isLoading,
    },
    {
      icon: ShieldCheck,
      accent: "emerald",
      label: "Low Risk",
      value: lowCount.toLocaleString(),
      subValue: `${lowPct}% of total volume`,
      badge: {
        text: `${lowPct}% CLEARED`,
        variant: "emerald",
      },
      progress: {
        value: lowPct,
        colorClass: "bg-gradient-to-r from-emerald-500 to-teal-500",
      },
      loading: isLoading,
    },
    {
      icon: Flag,
      accent: "purple",
      label: "Flagged",
      value: flaggedCount.toLocaleString(),
      subValue: `${flaggedPct}% supervisory hold`,
      badge: {
        text: `${flaggedPct}% FLAGGED`,
        variant: "purple",
      },
      progress: {
        value: flaggedPct,
        colorClass: "bg-gradient-to-r from-purple-500 to-indigo-500",
      },
      loading: isLoading,
    },
    {
      icon: Clock,
      accent: "indigo",
      label: "Avg Processing Time",
      value: data && data.totalCases > 0 && data.avgProcessingTimeMs ? formatDuration(data.avgProcessingTimeMs) : "—",
      subValue: data && data.totalCases > 0 ? "GPU Neural Pipeline" : "Awaiting telemetry",
      badge: {
        text: data && data.totalCases > 0 ? "NOMINAL" : "UNAVAILABLE",
        variant: "indigo",
      },
      progress: {
        value: Math.min(
          100,
          Math.round(((data?.avgProcessingTimeMs ?? 3900) / 5000) * 100)
        ),
        colorClass: "bg-indigo-500",
      },
      loading: isLoading,
    },
    {
      icon: Target,
      accent: "teal",
      label: "AI Risk Score Avg",
      value: data && data.totalCases > 0 && typeof data.avgAiConfidencePct === "number" ? `${data.avgAiConfidencePct}/100` : "—",
      subValue: data && data.totalCases > 0 ? "Mean Confidence Index" : "Awaiting evaluation",
      badge: {
        text: data && data.totalCases > 0 ? "MEASURED" : "UNAVAILABLE",
        variant: "teal",
      },
      progress: {
        value: data?.avgAiConfidencePct ?? 48,
        colorClass:
          "bg-gradient-to-r from-emerald-500 via-amber-500 to-rose-500",
      },
      loading: isLoading,
    },
  ];

  return (
    <div className="space-y-6">
      {/* ── Page Header & Dynamic Action Bar ── */}
      <div className="flex items-start justify-between flex-wrap gap-4 pb-2 border-b border-slate-200/80 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight flex items-center gap-2">
              <span>Command Center</span>
            </h1>
            {isOfflineOrAirGap ? (
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md text-xs font-mono font-semibold bg-amber-50 text-amber-800 border border-amber-200/90 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/90 shadow-2xs">
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                <span>AIR-GAPPED SANDBOX</span>
              </div>
            ) : (
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md text-xs font-mono font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200/90 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/90 shadow-2xs">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                </span>
                <span>LIVE DATABASE</span>
              </div>
            )}

          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 flex items-center gap-2 flex-wrap">
            <span>
              {isOfflineOrAirGap
                ? `Isolated air-gapped local IndexedDB sandbox (${displayTotalCases} local records).`
                : `Real-time operational overview connected to live Supabase PostgreSQL database (${displayTotalCases} active records).`}
            </span>
            {dataUpdatedAt > 0 && (
              <span
                className={cn(
                  "text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md border shadow-2xs",
                  isOfflineOrAirGap
                    ? "text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30"
                    : "text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/20"
                )}
              >
                {isOfflineOrAirGap ? "Local Snapshot" : "Live Synced"}: {new Date(dataUpdatedAt).toLocaleTimeString()}
              </span>
            )}
          </p>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              if (isOfflineOrAirGap) {
                setSyncNotice({
                  tone: "warning",
                  text: "Live Supabase backend sync requires an authenticated session. Exit Air-Gapped Sandbox and sign in with verified station credentials to load live database records.",
                });
                refetch();
                setSyncTick((t) => t + 1);
                return;
              }
              setIsManualSyncing(true);
              setSyncNotice(null);
              try {
                await flushSyncQueue();
                const synced = await syncLocalDbWithRemote();
                await refetch();
                setSyncTick((t) => t + 1);
                if (typeof window !== "undefined") {
                  window.dispatchEvent(new CustomEvent("tg:db_updated"));
                  window.dispatchEvent(new CustomEvent("cases_changed"));
                }
                setSyncNotice({
                  tone: "success",
                  text: `Live database synchronized (${synced} local mirror record${synced === 1 ? "" : "s"} updated).`,
                });
              } catch (err) {
                setSyncNotice({
                  tone: "error",
                  text:
                    err instanceof Error
                      ? `Live sync failed: ${err.message}`
                      : "Live sync failed. Check your connection and sign-in status.",
                });
              } finally {
                setIsManualSyncing(false);
              }
            }}
            disabled={isManualSyncing}
            className="group h-9 px-3.5 border-slate-300 dark:border-slate-700 hover:border-blue-500 text-slate-700 dark:text-slate-200 font-semibold shadow-xs hover:shadow-sm transition-all duration-200"
            title={
              isOfflineOrAirGap
                ? "Local sandbox active — sign in to live Supabase to sync backend records"
                : "Force immediate live database re-sync"
            }
          >
            <RefreshCw
              className={cn(
                "h-3.5 w-3.5 mr-2 transition-transform duration-300",
                isManualSyncing ? "animate-spin text-blue-600 dark:text-blue-400" : "group-hover:rotate-180 text-slate-500 group-hover:text-blue-600 dark:group-hover:text-blue-400"
              )}
            />
            <span>
              {isManualSyncing
                ? isOfflineOrAirGap
                  ? "Refreshing Local..."
                  : "Syncing Database..."
                : isOfflineOrAirGap
                ? "Refresh Local DB"
                : "Sync Live Data"}
            </span>
          </Button>

          {user && hasPermission(user.role, "reports:access") && (
            <Link to="/reports">
              <Button
                variant="outline"
                size="sm"
                className="h-9 px-3.5 border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600 text-slate-700 dark:text-slate-200 font-semibold shadow-xs hover:shadow-sm"
              >
                <FileText className="h-3.5 w-3.5 mr-2 text-slate-500" />
                Reports Registry
              </Button>
            </Link>
          )}

          {user && hasPermission(user.role, "cases:create") && (
            <Link to="/screening">
              <Button
                variant="primary"
                size="sm"
                className="h-9 px-4 font-bold shadow-md shadow-signal-blue/20 group"
              >
                Start Screening
                <ArrowRight className="h-4 w-4 ml-1.5 transition-transform group-hover:translate-x-1" />
              </Button>
            </Link>
          )}
        </div>
      </div>

      {/* ── Sync Feedback Notice ── */}
      {syncNotice && (
        <div
          role="status"
          className={cn(
            "px-4 py-2.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-3",
            syncNotice.tone === "warning"
              ? "bg-amber-50 border-amber-300 text-amber-900 dark:bg-amber-500/10 dark:border-amber-500/40 dark:text-amber-200"
              : syncNotice.tone === "error"
              ? "bg-rose-50 border-rose-300 text-rose-900 dark:bg-rose-500/10 dark:border-rose-500/40 dark:text-rose-200"
              : syncNotice.tone === "success"
              ? "bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-500/10 dark:border-emerald-500/40 dark:text-emerald-200"
              : "bg-sky-50 border-sky-300 text-sky-900 dark:bg-sky-500/10 dark:border-sky-500/40 dark:text-sky-200"
          )}
        >
          <span className="font-medium">{syncNotice.text}</span>
          <div className="flex items-center gap-2">
            {isOfflineOrAirGap && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={logout}
                className="h-7 text-[11px] border-amber-400 text-amber-950 dark:text-amber-200"
              >
                Sign In for Live Data
              </Button>
            )}
            <button
              type="button"
              onClick={() => setSyncNotice(null)}
              className="text-[11px] font-semibold opacity-75 hover:opacity-100 underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* ── 8 High-Tech Stat Cards Grid ── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {statCards.map((card) => (
          <StatCard key={card.label} {...card} />
        ))}
      </div>

      {/* ── Screening & Officer Decision Flow ── */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 shadow-xs">
        <div className="flex items-center justify-between flex-wrap gap-2 pb-4 mb-4 border-b border-slate-100 dark:border-slate-800/80">
          <div>
            <div className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Activity className="h-4 w-4 text-signal-blue" />
              Screening & Officer Decision Flow
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Live operational pipeline status across all {displayTotalCases} active screening records.
            </div>
          </div>
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
            <span className={`h-1.5 w-1.5 rounded-full animate-pulse ${isOfflineOrAirGap ? "bg-amber-500" : "bg-signal-blue"}`} />
            <span>{isOfflineOrAirGap ? "AIR-GAPPED LOCAL TELEMETRY" : "REAL-TIME SUPABASE TELEMETRY"}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {statusFlow.map((step) => {
            const config: Record<
              string,
              {
                borderTop: string;
                icon: React.ComponentType<{ className?: string }>;
                iconColor: string;
                badgeCls: string;
                hoverBorder: string;
              }
            > = {
              UNDER_REVIEW: {
                borderTop: "border-t-2 border-t-sky-500",
                icon: Clock,
                iconColor: "text-sky-600 dark:text-sky-400",
                badgeCls:
                  "bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-500/20 dark:text-sky-300 dark:border-sky-500/30",
                hoverBorder: "hover:border-sky-500/50 hover:shadow-sky-500/5",
              },
              CLEARED: {
                borderTop: "border-t-2 border-t-emerald-500",
                icon: ShieldCheck,
                iconColor: "text-emerald-600 dark:text-emerald-400",
                badgeCls:
                  "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/30",
                hoverBorder:
                  "hover:border-emerald-500/50 hover:shadow-emerald-500/5",
              },
              FLAGGED: {
                borderTop: "border-t-2 border-t-amber-500",
                icon: Flag,
                iconColor: "text-amber-600 dark:text-amber-400",
                badgeCls:
                  "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/30",
                hoverBorder:
                  "hover:border-amber-500/50 hover:shadow-amber-500/5",
              },
              ESCALATED: {
                borderTop: "border-t-2 border-t-rose-500",
                icon: AlertTriangle,
                iconColor: "text-rose-600 dark:text-rose-400",
                badgeCls:
                  "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/30",
                hoverBorder:
                  "hover:border-rose-500/50 hover:shadow-rose-500/5",
              },
            };

            const cfg = config[step.status] || config.UNDER_REVIEW;
            const StepIcon = cfg.icon;

            return (
              <Link
                key={step.status}
                to={`/cases?status=${step.status}`}
                className={cn(
                  "group relative rounded-xl border border-slate-200 dark:border-slate-800",
                  "bg-slate-50/70 dark:bg-slate-800/40 p-4 transition-all duration-300",
                  "hover:bg-white dark:hover:bg-slate-800/80 transition-colors",
                  cfg.borderTop,
                  cfg.hoverBorder
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <StepIcon className={cn("h-4 w-4", cfg.iconColor)} />
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                      {step.label}
                    </span>
                  </div>
                  <span
                    className={cn(
                      "text-[11px] font-black font-mono px-2 py-0.5 rounded-md border shadow-2xs",
                      cfg.badgeCls
                    )}
                  >
                    {step.percentage}%
                  </span>
                </div>

                <div className="mt-3 flex items-baseline justify-between">
                  <span className="text-2xl font-black tabular-nums text-slate-900 dark:text-slate-50 group-hover:text-signal-blue transition-colors">
                    {step.count}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                    of {data?.totalCases ?? 0} cases
                  </span>
                </div>

                <div className="mt-3 h-1.5 w-full bg-slate-200 dark:bg-slate-700/80 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-700"
                    style={{
                      width: `${Math.max(step.percentage, step.count > 0 ? 6 : 0)}%`,
                      backgroundColor: step.color,
                    }}
                  />
                </div>

                <div className="mt-2.5 flex items-center justify-end text-[10px] font-semibold text-slate-400 group-hover:text-signal-blue transition-colors">
                  <span>View cases →</span>
                </div>
              </Link>
            );
          })}
        </div>
      </div>

      {/* ── Real-time Interactive Charts Grid ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 1. Screening Volume — Live Timeline */}
        <div className="group rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 shadow-xs hover:shadow-sm transition-all duration-200 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 mb-2 border-b border-slate-100 dark:border-slate-800/80">
              <div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-sky-500" />
                  Screening Volume — Last 14 Days
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Daily throughput and officer clearance rate from active database records.
                </div>
              </div>
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span>14-DAY VOLUME</span>
              </div>
            </div>

            <div className="h-72 mt-2">
              {isLoading ? (
                <div className="h-full flex items-center justify-center text-slate-500 gap-2">
                  <Loader2 className="h-5 w-5 animate-spin text-signal-blue" /> Loading live data…
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={screeningVolume}
                    margin={{ top: 10, right: 10, left: -15, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="gradScreenings" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#0EA5FF" stopOpacity={0.45} />
                        <stop offset="95%" stopColor="#0EA5FF" stopOpacity={0.0} />
                      </linearGradient>
                      <linearGradient id="gradCleared" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10B981" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#10B981" stopOpacity={0.0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
                    <XAxis
                      dataKey="day"
                      stroke="#64748b"
                      tick={{ fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      stroke="#64748b"
                      tick={{ fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      allowDecimals={false}
                    />
                    <ReTooltip
                      content={({ active, payload, label }) => {
                        if (active && payload && payload.length) {
                          const p = payload[0]?.payload;
                          return (
                            <div className="chart-tooltip rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-3.5 shadow-xl text-xs space-y-2 min-w-[170px]">
                              <div className="font-bold text-sm text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-700 pb-1.5">
                                {label} ({p?.weekday})
                              </div>
                              <div className="flex items-center justify-between gap-4 text-slate-700 dark:text-slate-200">
                                <span className="font-medium">Total Screened:</span>
                                <span className="font-black font-mono text-sm text-sky-600 dark:text-sky-400">
                                  {p?.screenings ?? 0}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-4 text-emerald-700 dark:text-emerald-400">
                                <span className="font-medium">Cleared:</span>
                                <span className="font-black font-mono text-sm">
                                  {p?.cleared ?? 0}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-4 text-amber-700 dark:text-amber-400">
                                <span className="font-medium">Under Review:</span>
                                <span className="font-black font-mono text-sm">
                                  {p?.underReview ?? 0}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-4 text-rose-700 dark:text-rose-400">
                                <span className="font-medium">Flagged / Escalated:</span>
                                <span className="font-black font-mono text-sm">
                                  {p?.flagged ?? 0}
                                </span>
                              </div>
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12, paddingTop: 10 }} />
                    <Area
                      type="monotone"
                      dataKey="screenings"
                      stroke="#0EA5FF"
                      strokeWidth={2.5}
                      fill="url(#gradScreenings)"
                      name="Total Screened"
                    />
                    <Area
                      type="monotone"
                      dataKey="cleared"
                      stroke="#10B981"
                      strokeWidth={2.5}
                      fill="url(#gradCleared)"
                      name="Cleared"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>

        {/* 2. Risk Distribution — Live Donut Chart */}
        <div className="group rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 shadow-xs hover:shadow-sm transition-all duration-200 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 mb-2 border-b border-slate-100 dark:border-slate-800/80">
              <div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <PieIcon className="h-4 w-4 text-purple-500" />
                  Risk Distribution
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Live case proportion across AI risk evaluation tiers.
                </div>
              </div>
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                {data?.totalCases ?? 0} CASES
              </span>
            </div>

            <div className="relative h-60 flex items-center justify-center">
              {isLoading ? (
                <div className="w-full flex items-center justify-center text-slate-500 gap-2">
                  <Loader2 className="h-5 w-5 animate-spin text-signal-blue" /> Loading live data…
                </div>
              ) : (
                <>
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={riskDistribution}
                        cx="50%"
                        cy="50%"
                        innerRadius={68}
                        outerRadius={96}
                        paddingAngle={4}
                        dataKey="value"
                      >
                        {riskDistribution.map((entry) => (
                          <Cell
                            key={entry.name}
                            fill={entry.color}
                            stroke="rgba(255,255,255,0.6)"
                            strokeWidth={2}
                          />
                        ))}
                      </Pie>
                      <ReTooltip
                        content={({ active, payload }) => {
                          if (active && payload && payload.length) {
                            const p = payload[0].payload;
                            return (
                              <div className="chart-tooltip rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-3 shadow-xl text-xs min-w-[150px]">
                                <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-700 pb-1.5 mb-2">
                                  <span
                                    className="h-2.5 w-2.5 rounded-full shrink-0 shadow-xs"
                                    style={{ backgroundColor: p.color }}
                                  />
                                  <span className="text-sm">{p.name}</span>
                                </div>
                                <div className="flex items-center justify-between gap-3 text-slate-700 dark:text-slate-200">
                                  <span className="font-medium">Total Cases:</span>
                                  <span className="text-base font-black text-slate-900 dark:text-white tabular-nums">
                                    {p.value}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-3 mt-1.5 pt-1.5 border-t border-slate-100 dark:border-slate-800">
                                  <span className="font-medium text-slate-600 dark:text-slate-400">Proportion:</span>
                                  <span className="font-mono font-black text-xs px-2 py-0.5 rounded-md bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700">
                                    {p.percentage}%
                                  </span>
                                </div>
                              </div>
                            );
                          }
                          return null;
                        }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                  {/* Biometric HUD Center Label */}
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none pb-2">
                    <span className="text-3xl font-black text-slate-900 dark:text-slate-100 tabular-nums tracking-tight">
                      {data?.totalCases ?? 0}
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500 dark:text-slate-400">
                      Live Cases
                    </span>
                  </div>
                </>
              )}
            </div>

            {/* Stylized Risk Breakdown Tiles */}
            <div className="grid grid-cols-3 gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800/80">
              {riskDistribution.map((r) => {
                const isLow = r.name.toLowerCase().includes("low");
                const isMed = r.name.toLowerCase().includes("medium");
                const isHigh = r.name.toLowerCase().includes("high");

                const badgeCls = isLow
                  ? "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/20 dark:text-emerald-300 dark:border-emerald-500/40"
                  : isMed
                  ? "bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/40"
                  : isHigh
                  ? "bg-rose-50 text-rose-900 border-rose-200 dark:bg-rose-500/20 dark:text-rose-300 dark:border-rose-500/40"
                  : "bg-slate-100 text-slate-900 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700";

                const dotCls = isLow
                  ? "bg-emerald-500 shadow-emerald-500/30"
                  : isMed
                  ? "bg-amber-500 shadow-amber-500/30"
                  : isHigh
                  ? "bg-rose-500 shadow-rose-500/30"
                  : "bg-signal-blue shadow-signal-blue/30";

                return (
                  <div
                    key={r.name}
                    className="rounded-xl bg-slate-50/70 dark:bg-slate-800/50 p-3 text-center border border-slate-200/80 dark:border-slate-800 shadow-2xs hover:border-signal-blue/30 transition-all flex flex-col items-center justify-between"
                  >
                    <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                      <span className={cn("h-2 w-2 rounded-full shrink-0 shadow-2xs", dotCls)} />
                      <span>{r.name}</span>
                    </div>
                    <div className="my-1 text-2xl font-black text-slate-900 dark:text-white tabular-nums tracking-tight">
                      {r.value}
                    </div>
                    <span
                      className={cn(
                        "inline-flex items-center justify-center px-2 py-0.5 rounded-md font-mono text-xs font-black border shadow-2xs tracking-wide",
                        badgeCls
                      )}
                    >
                      {r.percentage}%
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* 3. Alert Trends — Live Risk Severity Bar Chart */}
        <div className="group rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 shadow-xs hover:shadow-sm transition-all duration-200 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 mb-2 border-b border-slate-100 dark:border-slate-800/80">
              <div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-amber-500" />
                  Alert Trends — Recent Days
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Daily evaluated screenings categorized by risk severity level.
                </div>
              </div>
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30">
                DAILY SEVERITY
              </span>
            </div>

            <div className="h-72 mt-2">
              {isLoading ? (
                <div className="h-full flex items-center justify-center text-slate-500 gap-2">
                  <Loader2 className="h-5 w-5 animate-spin text-signal-blue" /> Loading live data…
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={alertTrends}
                    margin={{ top: 10, right: 10, left: -15, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" vertical={false} />
                    <XAxis
                      dataKey="day"
                      stroke="#64748b"
                      tick={{ fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                    />
                    <YAxis
                      stroke="#64748b"
                      tick={{ fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      allowDecimals={false}
                    />
                    <ReTooltip
                      content={({ active, payload, label }) => {
                        if (active && payload && payload.length) {
                          const p = payload[0]?.payload;
                          return (
                            <div className="chart-tooltip rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-3.5 shadow-xl text-xs space-y-2 min-w-[160px]">
                              <div className="font-bold text-sm text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-700 pb-1.5">
                                {label} ({p?.date})
                              </div>
                              <div className="flex items-center justify-between gap-4 text-emerald-700 dark:text-emerald-400">
                                <span className="font-medium">Low Risk:</span>
                                <span className="font-black font-mono text-sm">{p?.low ?? 0}</span>
                              </div>
                              <div className="flex items-center justify-between gap-4 text-amber-700 dark:text-amber-400">
                                <span className="font-medium">Medium Risk:</span>
                                <span className="font-black font-mono text-sm">{p?.med ?? 0}</span>
                              </div>
                              <div className="flex items-center justify-between gap-4 text-rose-700 dark:text-rose-400">
                                <span className="font-medium">High Risk:</span>
                                <span className="font-black font-mono text-sm">{p?.high ?? 0}</span>
                              </div>
                              <div className="border-t border-slate-200 dark:border-slate-700 pt-1.5 flex items-center justify-between gap-4 text-slate-900 dark:text-slate-100 font-extrabold">
                                <span>Total Evaluated:</span>
                                <span className="font-mono text-sm">{p?.total ?? 0}</span>
                              </div>
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12, paddingTop: 10 }} />
                    <Bar dataKey="low" fill="#10B981" name="Low" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="med" fill="#F59E0B" name="Medium" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="high" fill="#EF4444" name="High" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>

        {/* 4. Document Types — Live Distribution Horizontal Bar Chart */}
        <div className="group rounded-xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 shadow-xs hover:shadow-sm transition-all duration-200 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 mb-2 border-b border-slate-100 dark:border-slate-800/80">
              <div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Layers className="h-4 w-4 text-signal-cyan" />
                  Document Types Breakdown
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Proportion of credentials categorized by passport, visa, and national identity.
                </div>
              </div>
              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-cyan-50 text-cyan-800 border border-cyan-200 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/30">
                {documentTypes.length} CATEGORIES
              </span>
            </div>

            <div className="h-72 mt-2">
              {isLoading ? (
                <div className="h-full flex items-center justify-center text-slate-500 gap-2">
                  <Loader2 className="h-5 w-5 animate-spin text-signal-blue" /> Loading live data…
                </div>
              ) : documentTypes.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-slate-500 text-xs">
                  No documents screened yet
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={documentTypes}
                    layout="vertical"
                    margin={{ top: 10, right: 25, left: 10, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" horizontal={false} />
                    <XAxis
                      type="number"
                      stroke="#64748b"
                      tick={{ fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      allowDecimals={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="type"
                      stroke="#64748b"
                      tick={{ fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      width={125}
                    />
                    <ReTooltip
                      content={({ active, payload }) => {
                        if (active && payload && payload.length) {
                          const d = payload[0].payload;
                          return (
                            <div className="chart-tooltip rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-3.5 shadow-xl text-xs space-y-2 min-w-[160px]">
                              <div className="font-bold text-sm text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-700 pb-1.5">
                                {d.type}
                              </div>
                              <div className="flex items-center justify-between gap-4 text-slate-700 dark:text-slate-200">
                                <span className="font-medium">Total Docs:</span>
                                <span className="font-black font-mono text-sm text-sky-600 dark:text-sky-400">
                                  {d.count}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-4 text-slate-700 dark:text-slate-200">
                                <span className="font-medium">Proportion:</span>
                                <span className="font-mono font-black text-xs px-2 py-0.5 rounded-md bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700">
                                  {d.percentage}%
                                </span>
                              </div>
                              {d.highRisk > 0 && (
                                <div className="text-rose-600 dark:text-rose-400 text-xs font-bold pt-1.5 border-t border-slate-200 dark:border-slate-700">
                                  ⚠ {d.highRisk} High Risk Flagged
                                </div>
                              )}
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                    <Bar
                      dataKey="count"
                      fill="#0EA5FF"
                      radius={[0, 6, 6, 0]}
                      name="Documents"
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── Recent Cases Live Sentry Table ── */}
      <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 shadow-xs overflow-hidden">
        <div className="p-5 pb-4 flex items-center justify-between flex-wrap gap-3 border-b border-slate-100 dark:border-slate-800/80">
          <div>
            <div className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <FileText className="h-4 w-4 text-signal-blue" />
              Recent Screened Cases
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isLoading
                ? "Loading live cases…"
                : `Latest ${liveRecentCases.length} authoritative border inspections synchronized with live database.`}
            </div>
          </div>
          <Link to="/cases">
            <Button
              variant="ghost"
              size="sm"
              className="font-semibold text-xs text-signal-blue hover:text-signal-cyan"
            >
              View all cases
              <ArrowRight className="h-3.5 w-3.5 ml-1" />
            </Button>
          </Link>
        </div>

        <div>
          {isLoading ? (
            <div className="flex items-center justify-center gap-3 py-16 text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin text-signal-blue" />
              Loading recent cases…
            </div>
          ) : liveRecentCases.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-slate-500 gap-3 px-4 text-center">
              <FileText className="h-10 w-10 opacity-30" />
              <div className="text-sm font-medium max-w-md">
                {isOfflineOrAirGap
                  ? "No local sandbox cases yet. Live Supabase backend records require an authenticated sign-in."
                  : "No cases yet. Start a screening to create the first case."}
              </div>
              <div className="flex items-center gap-2.5 flex-wrap justify-center">
                {isOfflineOrAirGap && (
                  <Button variant="outline" size="sm" onClick={logout} className="font-semibold">
                    Sign In for Live Data
                  </Button>
                )}
                {user && hasPermission(user.role, "cases:create") && (
                  <Link to="/screening">
                    <Button variant="primary" size="sm" className="font-bold">
                      <ScanSearch className="h-4 w-4 mr-1.5" /> New Screening
                    </Button>
                  </Link>
                )}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40">
                    <th className="px-5 py-3">Photo Specimen</th>
                    <th className="px-5 py-3">Case ID</th>
                    <th className="px-5 py-3">Document & Country</th>
                    <th className="px-5 py-3">AI Risk Tier</th>
                    <th className="px-5 py-3">Inspection Status</th>
                    <th className="px-5 py-3">Assigned Officer</th>
                    <th className="px-5 py-3">Recorded At</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {liveRecentCases.map((c: CaseRow) => {
                    const rc = c.risk_level ? riskColor(c.risk_level) : null;
                    const photoUrl = isOfflineOrAirGap
                      ? resolveSpecimenUrl(
                          c.storage_url || c.image_url,
                          c.case_code,
                          c.document_type
                        )
                      : sanitizeMediaUrl(c.storage_url || c.image_url);
                    return (
                      <tr
                        key={c.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors group"
                      >
                        <td className="px-5 py-3">
                          <div className="relative group/thumb inline-block">
                            <DocumentThumbnail
                              src={photoUrl}
                              alt={c.case_code}
                              className="h-10 w-15 rounded-md transition-transform duration-200 group-hover/thumb:scale-120 group-hover/thumb:z-20 group-hover/thumb:shadow-md"
                            />
                          </div>
                        </td>
                        <td className="px-5 py-3.5 font-mono text-xs text-signal-blue font-bold tracking-tight">
                          {c.case_code}
                        </td>
                        <td className="px-5 py-3.5 text-slate-800 dark:text-slate-200 font-medium capitalize">
                          <span>{c.document_type}</span>
                          {c.country_code && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                              {c.country_code}
                            </span>
                          )}
                          {c.is_demo && (
                            <Badge
                              variant="warning"
                              className="ml-2 text-[9px] py-0"
                            >
                              DEMO
                            </Badge>
                          )}
                        </td>
                        <td className="px-5 py-3.5">
                          {rc && c.risk_level ? (
                            <Badge className={cn("font-bold", rc.badge)}>
                              {c.risk_level}
                            </Badge>
                          ) : (
                            <span className="text-slate-500 text-xs">—</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5">
                          <Badge
                            className={cn(
                              "uppercase font-bold tracking-wide text-[10px]",
                              statusColor(c.status)
                            )}
                          >
                            {(c.status || "").replace(/_/g, " ")}
                          </Badge>
                        </td>
                        <td className="px-5 py-3.5 text-slate-700 dark:text-slate-300 text-xs font-medium">
                          {c.profiles?.display_name ?? "Field Officer"}
                        </td>
                        <td className="px-5 py-3.5 text-slate-500 dark:text-slate-400 tabular-nums text-xs font-mono">
                          {formatTimeAgo(c.created_at)}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <Link to={`/cases/${c.id}`}>
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 px-3 text-xs font-semibold hover:border-signal-blue hover:text-signal-blue transition-colors"
                            >
                              <Eye className="h-3.5 w-3.5 mr-1" />
                              Inspect
                            </Button>
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
