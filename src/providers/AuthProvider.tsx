import { createContext, useContext, useEffect, type ReactNode } from "react";
import {
  supabase,
  getCurrentAppRole,
  ensureAuthenticatedClient,
  setAuthPersistencePreference,
  clearAdaptiveAuthStorage,
  type AppRole,
} from "@/lib/supabase";
import { useAuthStore } from "@/store/auth";
import { createMemberAccessRequest } from "@/lib/authRequests";
import { auditSecurityEvent, AUTHORITATIVE_SYSTEM_ACTOR_ID } from "@/lib/security";
import { syncStationLoginToDb } from "@/lib/authSecurityDb";
import { resolveUserBatchId, DEMO_BATCH_IDS } from "@/lib/personaBadges";

interface AuthContextValue {
  login: (email: string, password: string, rememberMe?: boolean) => Promise<void>;
  loginOffline: (role?: AppRole, email?: string) => void;
  register: (email: string, password: string, name: string, badgeId?: string) => Promise<void>;
  logout: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  updatePassword: (password: string) => Promise<void>;
  refreshRole: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isOfflineOrAirGapMode(): boolean {
  const offline = typeof navigator !== "undefined" && !navigator.onLine;
  let simulated = false;
  try {
    simulated =
      typeof window !== "undefined" &&
      localStorage.getItem("tg_simulate_airgap") === "true";
  } catch {}
  return offline || simulated;
}

/**
 * Sanitize cached sessions to purge legacy hardcoded demo personas.
 */
function sanitizeSession<T extends Record<string, any>>(session: T): T {
  if (!session) return session;
  let name = session.name;
  let badgeId = session.badgeId;

  if (name === "Officer Sarah Chen" || name === "Sarah Chen") {
    name = "Officer";
    if (badgeId === "TG-OFF-702" || !badgeId) badgeId = DEMO_BATCH_IDS.officer;
  } else if (name === "Supervisor Marcus Vance" || name === "Marcus Vance") {
    name = "Supervisor";
    if (badgeId === "TG-SUP-104" || !badgeId) badgeId = DEMO_BATCH_IDS.supervisor;
  } else if (name === "Chief Security Officer" && session.email === "admin@trustgate.ai") {
    name = "Admin";
    if (badgeId === "TG-SEC-001" || !badgeId) badgeId = DEMO_BATCH_IDS.admin;
  } else if (name === "Border Intelligence Analyst" && session.email === "analyst@trustgate.ai") {
    name = "Analyst";
    if (badgeId === "TG-ANA-409" || !badgeId) badgeId = DEMO_BATCH_IDS.analyst;
  }

  const sanitized = {
    ...session,
    name,
    badgeId:
      badgeId ||
      session.batchId ||
      resolveUserBatchId({ role: session.role, email: session.email, badgeId }),
    batchId:
      badgeId ||
      session.batchId ||
      resolveUserBatchId({ role: session.role, email: session.email, badgeId }),
  };

  try {
    localStorage.setItem("tg_authenticated_session", JSON.stringify(sanitized));
  } catch {}

  return sanitized;
}

function clearLegacyTokenStorage(): void {
  try {
    if (typeof window !== "undefined" && typeof window.localStorage?.removeItem === "function") {
      window.localStorage.removeItem("tg_access_token");
      window.localStorage.removeItem("tg_authenticated_session");
    }
  } catch {}
}

/**
 * Fetch the verified current user from Supabase Auth, load their PostgreSQL
 * profile and authoritative role, and hydrate the Zustand auth store.
 */
async function hydrate(
  setSession: (u: NonNullable<ReturnType<typeof useAuthStore.getState>["user"]>) => void,
  clearSession: () => void
): Promise<void> {
  if (isOfflineOrAirGapMode()) {
    try {
      const cached = localStorage.getItem("tg_authenticated_session");
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed && parsed.id && parsed.role) {
          setSession(sanitizeSession(parsed));
          return;
        }
      }
    } catch {}

    setSession({
      id: AUTHORITATIVE_SYSTEM_ACTOR_ID,
      email: "offline@trustgate.local",
      name: "Field Officer (Air-Gapped Standalone Station)",
      role: "officer" as AppRole,
      badgeId: "AIRGAP-001",
      station: "Indo-Nepal ICP Raxaul · Terminal 01 (Offline)",
      team: "Border Defense Rapid Response",
      status: "approved" as const,
    });
    return;
  }

  try {
    const token = await ensureAuthenticatedClient();
    if (!token) {
      clearLegacyTokenStorage();
      clearSession();
      return;
    }

    const { data, error } = await supabase.auth.getUser();
    const u = data?.user;

    if (error || !u) {
      // Security: Never fall back to mutable localStorage session/role during online network errors.
      if (isOfflineOrAirGapMode()) {
        try {
          const cached = localStorage.getItem("tg_authenticated_session");
          if (cached) {
            const parsed = JSON.parse(cached);
            if (parsed && parsed.id && parsed.role) {
              setSession(sanitizeSession(parsed));
              return;
            }
          }
        } catch {}
      }

      clearLegacyTokenStorage();
      clearSession();
      return;
    }

    const role: AppRole = await getCurrentAppRole();
    const { data: profile } = await supabase
      .from("profiles")
      .select("display_name, badge_id, station, team, status, process_id")
      .eq("id", u.id)
      .maybeSingle();

    const p = (profile as Record<string, string | null> | null) ?? {};
    const metaName =
      typeof u.user_metadata?.display_name === "string"
        ? u.user_metadata.display_name
        : typeof u.user_metadata?.name === "string"
        ? u.user_metadata.name
        : "";

    const resolvedName =
      (p.display_name && p.display_name.trim()) ||
      metaName.trim() ||
      (u.email ? u.email.split("@")[0] : "Officer");

    let userStatus: "pending" | "approved" | "rejected" = "pending";
    let processId: string | undefined = p.process_id ?? undefined;

    if (role === "admin") {
      userStatus = "approved";
    } else if (p.status === "approved") {
      userStatus = "approved";
    } else if (p.status === "rejected") {
      userStatus = "rejected";
    } else {
      userStatus = "pending";
      const normalizedEmail = (u.email ?? "").toLowerCase();
      const { data: reqRows } = await supabase
        .from("member_access_requests")
        .select("process_id, status")
        .or(normalizedEmail ? `user_id.eq.${u.id},email.eq.${normalizedEmail}` : `user_id.eq.${u.id}`)
        .order("created_at", { ascending: false })
        .limit(1);

      if (reqRows && reqRows.length > 0) {
        processId = reqRows[0].process_id;
        userStatus = reqRows[0].status as "pending" | "approved" | "rejected";
      } else if (u.email) {
        try {
          const newReq = await createMemberAccessRequest({
            email: u.email,
            displayName: resolvedName,
            badgeId: p.badge_id ?? undefined,
            station: p.station ?? undefined,
            requestedRole: role,
            userId: u.id,
          });
          processId = newReq.process_id;
          userStatus = newReq.status;
        } catch {
          // Leave pending without failing session hydration
        }
      }
    }

    const sessionObj = {
      id: u.id,
      email: u.email ?? "",
      name: resolvedName,
      role,
      badgeId:
        (p.badge_id && p.badge_id.trim()) ||
        resolveUserBatchId({ role, email: u.email }),
      batchId:
        (p.badge_id && p.badge_id.trim()) ||
        resolveUserBatchId({ role, email: u.email }),
      station: p.station ?? undefined,
      team: p.team ?? undefined,
      status: userStatus,
      processId,
    };

    try {
      if (processId) {
        localStorage.setItem("tg_last_process_id", processId);
      }
      // Never retain legacy offline session cache when operating online
      localStorage.removeItem("tg_authenticated_session");
    } catch {}
    setSession(sessionObj);
  } catch {
    if (isOfflineOrAirGapMode()) {
      try {
        const cached = localStorage.getItem("tg_authenticated_session");
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed && parsed.id && parsed.role) {
            setSession(sanitizeSession(parsed));
            return;
          }
        }
      } catch {}
    }

    clearLegacyTokenStorage();
    clearSession();
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const setSession = useAuthStore((s) => s.setSession);
  const clearSession = useAuthStore((s) => s.clearSession);
  const updateRole = useAuthStore((s) => s.updateRole);
  const user = useAuthStore((s) => s.user);

  useEffect(() => {
    let cancelled = false;

    hydrate(
      (u) => {
        if (!cancelled) setSession(u);
      },
      () => {
        if (!cancelled) clearSession();
      }
    );

    const { data: authListener } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        clearLegacyTokenStorage();
        if (!cancelled) clearSession();
      } else if (
        event === "SIGNED_IN" ||
        event === "TOKEN_REFRESHED" ||
        event === "USER_UPDATED"
      ) {
        hydrate(
          (u) => {
            if (!cancelled) setSession(u);
          },
          () => {
            if (!cancelled) clearSession();
          }
        );
      }
    });

    return () => {
      cancelled = true;
      authListener?.subscription?.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Sign in via Supabase Auth email + password. Never bypasses credentials when offline. */
  async function login(email: string, password: string, rememberMe = true): Promise<void> {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      throw new Error(
        "Network unavailable for live Supabase sign-in. Restore connectivity or explicitly choose Air-Gapped Standalone Mode."
      );
    }

    // Ensure explicit manual credential login uses live Supabase Auth rather than any prior demo/air-gap flag
    try {
      if (typeof window !== "undefined" && localStorage.getItem("tg_simulate_airgap") === "true") {
        localStorage.removeItem("tg_simulate_airgap");
        window.dispatchEvent(new Event("tg:airgap_changed"));
      }
    } catch {}

    setAuthPersistencePreference(rememberMe);

    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      throw error;
    }

    await hydrate(
      (u) => setSession(u),
      () => clearSession()
    );

    const activeUser = useAuthStore.getState().user;
    if (activeUser?.id) {
      syncStationLoginToDb().catch(() => {});
      auditSecurityEvent({
        actorId: activeUser.id,
        action: "USER_LOGIN",
        eventType: "auth.login.success",
        result: "SUCCESS",
        metadata: {
          email: activeUser.email || email,
          role: activeUser.role,
          station: activeUser.station || "Border Checkpoint Central",
          name: activeUser.name,
          auth_provider: "supabase_auth",
        },
      }).catch(() => {});
    }
  }

  /** Air-gapped offline / local demo sandbox fallback — strictly gated to offline/air-gap/sandbox operation. */
  function loginOffline(role: AppRole = "officer", email?: string): void {
    if (!isOfflineOrAirGapMode()) {
      throw new Error(
        "Air-gapped offline session is unavailable while online. Authenticate with valid Supabase credentials."
      );
    }

    const safeRole: AppRole = role;
    const isDemoPersona = Boolean(email && email.toLowerCase().endsWith("@trustgate.ai"));
    const defaultName =
      safeRole === "admin"
        ? "Admin"
        : safeRole === "supervisor"
        ? "Supervisor"
        : safeRole === "analyst"
        ? "Analyst"
        : "Officer";
    const modeLabel = isDemoPersona ? "Demo Sandbox" : "Air-Gap Offline";

    const offlineSession = {
      id: AUTHORITATIVE_SYSTEM_ACTOR_ID,
      email: email || `${safeRole}@trustgate.local`,
      name: `${defaultName} (${modeLabel})`,
      role: safeRole,
      badgeId: resolveUserBatchId({ role: safeRole, email }),
      batchId: resolveUserBatchId({ role: safeRole, email }),
      station: "Indo-Nepal ICP Raxaul · Terminal 01 (Offline)",
      team: "Border Defense Rapid Response",
      status: "approved" as const,
    };
    try {
      localStorage.setItem("tg_authenticated_session", JSON.stringify(offlineSession));
    } catch {}
    setSession(offlineSession);

    auditSecurityEvent({
      actorId: AUTHORITATIVE_SYSTEM_ACTOR_ID,
      action: "USER_LOGIN",
      eventType: "auth.login.offline",
      result: "SUCCESS",
      metadata: {
        email: offlineSession.email,
        role: safeRole,
        station: offlineSession.station,
        name: offlineSession.name,
        auth_provider: "airgap_station",
      },
    }).catch(() => {});
  }

  /**
   * Register a new operator via Supabase Auth.
   * DB trigger creates profiles (pending), assigns baseline officer role, and logs member_access_requests.
   */
  async function register(
    email: string,
    password: string,
    name: string,
    badgeId?: string
  ): Promise<void> {
    const trimmedName = name.trim();
    const trimmedBadge = badgeId?.trim() || undefined;

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          display_name: trimmedName,
          badge_id: trimmedBadge,
        },
        emailRedirectTo:
          typeof window !== "undefined" ? `${window.location.origin}/login` : undefined,
      },
    });

    if (error) throw error;

    if (!data?.session) {
      throw new Error(
        "Account created. Please check your email inbox to verify your address before signing in."
      );
    }

    if (data.user?.id) {
      try {
        const updatePayload: { display_name: string; badge_id?: string } = {
          display_name: trimmedName,
        };
        if (trimmedBadge) {
          updatePayload.badge_id = trimmedBadge;
        }
        await supabase.from("profiles").update(updatePayload).eq("id", data.user.id);
      } catch {}
    }

    await hydrate(
      (u) => setSession(u),
      () => clearSession()
    );
  }

  /** Sign out cleanly from Supabase Auth and clear local auth state. */
  async function logout(): Promise<void> {
    const currentUser = useAuthStore.getState().user;
    if (currentUser?.id && !isOfflineOrAirGapMode()) {
      await auditSecurityEvent({
        actorId: currentUser.id,
        action: "USER_LOGOUT",
        eventType: "auth.logout",
        result: "SUCCESS",
        metadata: {
          email: currentUser.email,
          role: currentUser.role,
          name: currentUser.name,
        },
      }).catch(() => {});
    }

    // Clear Zustand auth state first so ProtectedRoute / queries unmount before air-gap flags reset.
    clearSession();
    try {
      clearLegacyTokenStorage();
      clearAdaptiveAuthStorage();
      localStorage.removeItem("tg_simulate_airgap");
      window.dispatchEvent(new Event("tg:airgap_changed"));
      await supabase.auth.signOut();
    } catch {}
  }

  function getResetRedirectUrl(): string {
    if (typeof window !== "undefined" && window.location?.origin) {
      return `${window.location.origin}/reset-password`;
    }
    const configured = (import.meta.env.VITE_APP_URL as string | undefined)?.trim();
    return `${configured || "http://localhost:5173"}/reset-password`;
  }

  async function sendPasswordReset(email: string): Promise<void> {
    const redirectTo = getResetRedirectUrl();
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) throw error;
  }

  /**
   * Update the currently authenticated operator's password directly via Supabase Auth.
   */
  async function updatePassword(newPassword: string): Promise<void> {
    const { data, error } = await supabase.auth.updateUser({ password: newPassword });
    if (error || !data?.user) {
      throw error ?? new Error("Failed to update password. Please re-authenticate and retry.");
    }
  }

  async function refreshRole(): Promise<void> {
    if (!user) return;
    const role = await getCurrentAppRole();
    updateRole(role);
  }

  return (
    <AuthContext.Provider
      value={{
        login,
        loginOffline,
        register,
        logout,
        sendPasswordReset,
        updatePassword,
        refreshRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

export { useAuthStore };
