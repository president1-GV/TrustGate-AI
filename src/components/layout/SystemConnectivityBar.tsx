import * as React from "react";
import {
  Wifi,
  WifiOff,
  Database,
  Cpu,
  ShieldCheck,
  RefreshCw,
  Sliders,
} from "lucide-react";
import {
  getOfflineDbStats,
  syncLocalDbWithRemote,
  flushSyncQueue,
  listCasesForDashboard,
} from "@/lib/db";
import { checkMidvHealth } from "@/lib/midvService";
import { subscribeToRealtimeTable } from "@/lib/supabase";
import { useAuthStore } from "@/store/auth";
import { cn } from "@/lib/utils";

export function SystemConnectivityBar() {
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isLocalSessionOnly = Boolean(
    user?.name?.includes("Demo Sandbox") ||
      user?.name?.includes("Air-Gap") ||
      user?.email?.endsWith("@trustgate.local")
  );
  const [isOnline, setIsOnline] = React.useState(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );
  const [simulatedAirGap, setSimulatedAirGap] = React.useState(() => {
    try {
      return localStorage.getItem("tg_simulate_airgap") === "true";
    } catch {
      return false;
    }
  });
  const [dbStats, setDbStats] = React.useState({
    totalCases: 0,
    totalAuditLogs: 0,
    pendingSyncCount: 0,
    isAvailable: true,
  });
  const [engineStatus, setEngineStatus] = React.useState<{
    isDaemonRunning: boolean;
    provider: string;
    version: string;
  }>({
    isDaemonRunning: false,
    provider: "Client-Side Neural Heuristic Engine",
    version: "FaceForensics++ c23 & MIDV-2020",
  });
  const [isRefreshing, setIsRefreshing] = React.useState(false);

  const effectiveAirGap = simulatedAirGap || isLocalSessionOnly;
  const effectiveOnline = isAuthenticated && isOnline && !effectiveAirGap;

  const refreshDbStats = React.useCallback(async () => {
    try {
      // 1. Proactively reconcile local IndexedDB with remote PostgreSQL only when genuinely online & authenticated
      if (typeof navigator !== "undefined" && navigator.onLine && effectiveOnline) {
        syncLocalDbWithRemote().catch(() => {});
      }

      const stats = await getOfflineDbStats();

      if (typeof navigator !== "undefined" && navigator.onLine && effectiveOnline) {
        try {
          const dashboardSummary = await listCasesForDashboard();
          if (
            dashboardSummary &&
            typeof dashboardSummary.totalCases === "number" &&
            dashboardSummary.totalCases > 0
          ) {
            setDbStats({
              ...stats,
              totalCases: dashboardSummary.totalCases,
            });
            return;
          }
        } catch {
          // fallback to offline count
        }
      }

      setDbStats(stats);
    } catch {
      /* noop */
    }
  }, [effectiveOnline]);

  const checkEngine = React.useCallback(async () => {
    try {
      const health = await checkMidvHealth();
      if (health.online && health.metadata) {
        setEngineStatus({
          isDaemonRunning: true,
          provider: "Localhost Python Daemon (Port 8000)",
          version: "MIDV-2020 & FF++ c23 Live Server",
        });
        return;
      }
    } catch {
      /* fallback */
    }
    setEngineStatus({
      isDaemonRunning: false,
      provider: "Air-Gapped Neural-Heuristic In-Memory Pipeline",
      version: "FaceForensics++ c23 & ICAO 9303",
    });
  }, []);

  React.useEffect(() => {
    refreshDbStats();
    checkEngine();

    const handleOnline = () => {
      setIsOnline(true);
      if (effectiveOnline) {
        flushSyncQueue().then(() => refreshDbStats()).catch(() => {});
      }
    };
    const handleOffline = () => setIsOnline(false);
    const handleDbChange = () => refreshDbStats();
    const handleAirGapChange = () => {
      try {
        setSimulatedAirGap(localStorage.getItem("tg_simulate_airgap") === "true");
      } catch {}
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("tg:airgap_changed", handleAirGapChange);
    window.addEventListener("tg:db_updated", handleDbChange);
    window.addEventListener("trustgate:case_saved", handleDbChange);
    window.addEventListener("cases_changed", handleDbChange);

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== "undefined") {
        bc = new BroadcastChannel("trustgate_live_events");
        bc.onmessage = () => handleDbChange();
      }
    } catch {}

    const onStorage = (e: StorageEvent) => {
      if (e.key === "tg_simulate_airgap") {
        handleAirGapChange();
      }
      if (
        e.key === "tg:last_db_change" ||
        e.key === "tg_user_scanned_documents" ||
        (e.key && e.key.startsWith("tg_doc_img_"))
      ) {
        handleDbChange();
      }
    };
    window.addEventListener("storage", onStorage);

    const unsubscribeRealtime = effectiveOnline
      ? subscribeToRealtimeTable(
          "connectivity-cases-sync",
          "cases",
          () => {
            handleDbChange();
          }
        )
      : () => {};

    const poll = setInterval(() => {
      refreshDbStats();
    }, 10000);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("tg:airgap_changed", handleAirGapChange);
      window.removeEventListener("tg:db_updated", handleDbChange);
      window.removeEventListener("trustgate:case_saved", handleDbChange);
      window.removeEventListener("cases_changed", handleDbChange);
      window.removeEventListener("storage", onStorage);
      if (bc) bc.close();
      unsubscribeRealtime();
      clearInterval(poll);
    };
  }, [refreshDbStats, checkEngine, effectiveAirGap, effectiveOnline]);

  const toggleAirGap = () => {
    if (isLocalSessionOnly) {
      return;
    }
    const next = !simulatedAirGap;
    setSimulatedAirGap(next);
    try {
      localStorage.setItem("tg_simulate_airgap", String(next));
      window.dispatchEvent(new Event("tg:airgap_changed"));
    } catch {}
  };

  return (
    <div className="border-b border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 backdrop-blur-md px-6 py-2 flex items-center justify-between gap-3 flex-wrap text-xs">
      {/* Left: System Status Badges */}
      <div className="flex items-center gap-2.5 flex-wrap">
        {/* Network & Air-Gap status */}
        <div
          className={cn(
            "flex items-center gap-1.5 px-2.5 py-1 rounded-md font-mono text-[11px] font-bold border transition-all shadow-xs",
            effectiveOnline
              ? "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/40"
              : "bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-500/20 dark:text-amber-300 dark:border-amber-500/50"
          )}
        >
          {effectiveOnline ? (
            <>
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              <Wifi className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>ONLINE BORDER NETWORK</span>
            </>
          ) : (
            <>
              <span className="h-2 w-2 rounded-full bg-amber-500 animate-ping" />
              <WifiOff className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span className="tracking-wide">AIR-GAPPED OFFLINE READY</span>
            </>
          )}
        </div>

        {/* Real-time Local Database */}
        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md font-mono text-[11px] font-bold bg-sky-50 text-sky-800 border border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/40 shadow-xs">
          <Database className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
          <span>REALTIME LOCAL DB</span>
          <span className="px-1.5 py-0.5 rounded bg-sky-600 text-white font-bold text-[10px]">
            {dbStats.totalCases} {dbStats.totalCases === 1 ? "Case" : "Cases"}
          </span>
          {dbStats.pendingSyncCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-amber-600 text-white font-bold text-[10px]">
              {dbStats.pendingSyncCount} Sync
            </span>
          )}
        </div>

        {/* Active Engine */}
        <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-md font-mono text-[11px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/40 shadow-xs">
          <Cpu className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
          <span>
            {engineStatus.isDaemonRunning
              ? "PYTHON DAEMON (8000)"
              : "NEURAL HEURISTIC ENGINE"}
          </span>
          <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-300">· FF++ c23</span>
        </div>

        {/* Ground Truth Benchmark Badge */}
        <div className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[10px] font-mono font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-xs">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-cyan-400" />
          <span>ICAO 9303 · MIDV-2020 · FF++</span>
        </div>
      </div>

      {/* Right: Operational Controls */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={isLocalSessionOnly}
          onClick={toggleAirGap}
          title={
            isLocalSessionOnly
              ? "Locked to local browser storage in Demo Sandbox / Air-Gapped Standalone Mode — click Exit to Live Sign In to authenticate with Supabase"
              : effectiveAirGap
              ? "Switch back to online mode"
              : "Simulate an air-gapped network disconnection to test 100% offline autonomy"
          }
          className={cn(
            "flex items-center gap-1.5 px-2.5 py-1 rounded-md font-mono text-[11px] font-bold border transition-all shadow-xs",
            isLocalSessionOnly ? "cursor-not-allowed opacity-90" : "cursor-pointer",
            effectiveAirGap
              ? "bg-amber-600 text-white border-amber-600 hover:bg-amber-700 shadow-sm"
              : "bg-slate-100 hover:bg-slate-200 text-slate-800 border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700"
          )}
        >
          <Sliders className="h-3 w-3" />
          <span>
            {isLocalSessionOnly
              ? "Air-Gap: ON (Local)"
              : effectiveAirGap
              ? "Air-Gap: ON"
              : "Air-Gap: OFF"}
          </span>
        </button>

        <button
          type="button"
          disabled={isRefreshing}
          onClick={async () => {
            setIsRefreshing(true);
            try {
              if (effectiveOnline) {
                await flushSyncQueue();
              }
              await Promise.all([refreshDbStats(), checkEngine()]);
            } catch {
              /* noop */
            } finally {
              setIsRefreshing(false);
            }
          }}
          className="h-7 w-7 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer shadow-xs disabled:opacity-60"
          title={
            effectiveOnline
              ? "Refresh system status and flush sync queue"
              : "Refresh local IndexedDB status and AI engine check"
          }
          aria-label="Refresh system status"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", isRefreshing && "animate-spin text-signal-blue")} />
        </button>
      </div>
    </div>
  );
}
