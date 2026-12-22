export const ALL_LIVE_SYNC_EVENTS = [
  "trustgate:case_saved",
  "trustgate:case-saved",
  "cases_changed",
  "trustgate:report_saved",
  "reports_changed",
  "tg:db_updated",
  "trustgate:db-updated",
] as const;

/**
 * Dispatch custom DOM events, cross-tab storage timestamp, and BroadcastChannel
 * messages so cases, reports, dashboard metrics, and open case studies refresh.
 */
export function emitLiveSyncEvents(options?: {
  includeReportEvents?: boolean;
  includeAuditEvents?: boolean;
  detail?: Record<string, unknown>;
  broadcastType?: string;
}): void {
  if (typeof window === "undefined") return;

  const events: string[] = [
    "trustgate:case_saved",
    "trustgate:case-saved",
    "cases_changed",
    "tg:db_updated",
    "trustgate:db-updated",
  ];
  if (options?.includeReportEvents !== false) {
    events.push("trustgate:report_saved", "reports_changed");
  }
  if (options?.includeAuditEvents) {
    events.push("trustgate:audit_log_added", "audit_logs_changed");
  }

  for (const evtName of events) {
    window.dispatchEvent(
      options?.detail ? new CustomEvent(evtName, { detail: options.detail }) : new CustomEvent(evtName)
    );
  }

  try {
    localStorage.setItem("tg:last_db_change", String(Date.now()));
    if (options?.includeAuditEvents) {
      localStorage.setItem("tg:last_audit_change", String(Date.now()));
    }
  } catch {}

  try {
    if (typeof BroadcastChannel !== "undefined") {
      const bc = new BroadcastChannel("trustgate_live_events");
      bc.postMessage({
        type: options?.broadcastType ?? (options?.includeReportEvents !== false ? "REPORT_SAVED" : "DB_UPDATED"),
        ...(options?.detail ?? {}),
        ts: Date.now(),
      });
      setTimeout(() => {
        try {
          bc.close();
        } catch {}
      }, 500);
    }
    if (options?.includeAuditEvents && typeof BroadcastChannel !== "undefined") {
      const abc = new BroadcastChannel("trustgate_audit_channel");
      abc.postMessage({
        type: "AUDIT_UPDATED",
        ts: Date.now(),
      });
      setTimeout(() => {
        try {
          abc.close();
        } catch {}
      }, 500);
    }
  } catch {}
}

/**
 * Subscribe to same-tab custom events, cross-tab storage updates, and BroadcastChannel
 * live database synchronization signals, returning a cleanup callback.
 */
export function subscribeToLiveSyncEvents(onSync: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  for (const evtName of ALL_LIVE_SYNC_EVENTS) {
    window.addEventListener(evtName, onSync);
  }

  const onStorage = (e: StorageEvent) => {
    if (e.key === "tg:last_db_change") {
      onSync();
    }
  };
  window.addEventListener("storage", onStorage);

  let bc: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      bc = new BroadcastChannel("trustgate_live_events");
      bc.onmessage = () => onSync();
    }
  } catch {}

  return () => {
    for (const evtName of ALL_LIVE_SYNC_EVENTS) {
      window.removeEventListener(evtName, onSync);
    }
    window.removeEventListener("storage", onStorage);
    if (bc) {
      try {
        bc.close();
      } catch {}
    }
  };
}
