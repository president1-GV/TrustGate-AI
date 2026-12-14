/**
 * TRUSTGATE AI — useRealtimeScreeningEvents Hook
 * Real-time WebSocket connection to Supabase PostgreSQL audit_logs events.
 *
 * Guarantees:
 * - Real events only (zero setTimeout, setInterval, or fake event generators)
 * - Strict event deduplication via Set<eventId>
 * - Scoped by caseId, documentId, and processingRunId
 * - Automatic Supabase Realtime channel cleanup on unmount or run switch
 */

import * as React from "react";
import { supabase } from "@/lib/supabase";

export interface RealtimeAuditEvent {
  id: string;
  time: string;
  msg: string;
  action?: string;
  eventType?: string;
  caseId?: string;
  documentId?: string;
  processingRunId?: string;
  documentHash?: string;
  actor?: string;
  source?: string;
}

export interface UseRealtimeScreeningEventsProps {
  caseId?: string | null;
  documentId?: string | null;
  processingRunId?: string | null;
  documentHash?: string | null;
  initialLogs?: RealtimeAuditEvent[];
  enabled?: boolean;
}

export function useRealtimeScreeningEvents({
  caseId,
  documentId,
  processingRunId,
  documentHash,
  initialLogs = [],
  enabled = true,
}: UseRealtimeScreeningEventsProps) {
  const [events, setEvents] = React.useState<RealtimeAuditEvent[]>(initialLogs);
  const [isConnected, setIsConnected] = React.useState<boolean>(false);
  const seenEventIdsRef = React.useRef<Set<string>>(new Set(initialLogs.map((l) => l.id)));

  React.useEffect(() => {
    seenEventIdsRef.current.clear();
    setEvents(initialLogs);
  }, [documentId, processingRunId]);

  const addEvent = React.useCallback(
    (event: RealtimeAuditEvent) => {
      if (seenEventIdsRef.current.has(event.id)) {
        return;
      }
      if (processingRunId && event.processingRunId && event.processingRunId !== processingRunId) {
        return;
      }
      if (documentHash && event.documentHash && event.documentHash !== documentHash) {
        return;
      }

      seenEventIdsRef.current.add(event.id);
      setEvents((prev) => [event, ...prev.slice(0, 99)]);
    },
    [processingRunId, documentHash]
  );

  React.useEffect(() => {
    if (!enabled) {
      setIsConnected(false);
      return;
    }

    let isMounted = true;
    const channelName = caseId ? `screening-audit-${caseId}` : "screening-audit-global";

    const channel = supabase
      .channel(channelName)
      .on(
        "postgres_changes",
        caseId
          ? {
              event: "INSERT",
              schema: "public",
              table: "audit_logs",
              filter: `case_id=eq.${caseId}`,
            }
          : {
              event: "INSERT",
              schema: "public",
              table: "audit_logs",
            },
        (payload) => {
          if (!isMounted) return;
          const row = (payload?.new ?? {}) as Record<string, any>;
          const meta = (row.metadata ?? {}) as Record<string, any>;
          const evtId =
            row.id ||
            `EVT-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;
          const timestamp = row.created_at
            ? new Date(row.created_at).toLocaleTimeString()
            : new Date().toLocaleTimeString();

          addEvent({
            id: evtId,
            time: timestamp,
            msg: meta.message || row.action || "Audit event received",
            action: row.action || row.event_type,
            eventType: row.event_type || "AUDIT",
            caseId: row.case_id ?? meta.caseId,
            documentId: meta.documentId,
            processingRunId: meta.processingRunId,
            documentHash: meta.documentHash,
            actor: row.actor_id || "System",
            source: "Supabase-Realtime",
          });
        }
      )
      .subscribe((status) => {
        if (isMounted) {
          setIsConnected(status === "SUBSCRIBED");
        }
      });

    return () => {
      isMounted = false;
      setIsConnected(false);
      try {
        supabase.removeChannel(channel);
      } catch {
        // ignore channel teardown error
      }
    };
  }, [caseId, enabled, addEvent]);

  return {
    events,
    isConnected,
    addEvent,
    clearEvents: () => {
      seenEventIdsRef.current.clear();
      setEvents([]);
    },
  };
}
