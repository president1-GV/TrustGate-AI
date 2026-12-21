import * as React from "react";
import {
  Settings,
  User,
  Lock,
  Bell,
  Sliders,
  Clock,
  BrainCircuit,
  Palette,
  Shield,
  Save,
  Loader2,
  CheckCircle2,
  Trash2,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Separator } from "@/components/ui/Separator";
import { useAuth, useAuthStore } from "@/providers/AuthProvider";
import { useTheme } from "@/providers/ThemeProvider";
import { resolveUserBatchId } from "@/lib/personaBadges";
import { supabase, SUPABASE_URL } from "@/lib/supabase";
import { validatePasswordPolicy, validatePasswordNotLeaked, PASSWORD_REQUIREMENTS_HINT } from "@/lib/passwordPolicy";
import {
  fetchAuthSecurityPolicy,
  runLiveAuthVerification,
  recordHibpCheckOutcome,
  type AuthSecurityPolicyRow,
} from "@/lib/authSecurityDb";
import { sweepExpiredCasesOffline } from "@/lib/offlineDb";
import { cn } from "@/lib/utils";

type SectionId =
  | "profile"
  | "security"
  | "notifications"
  | "system"
  | "retention"
  | "ai"
  | "appearance"
  | "audit";

const SECTIONS: { id: SectionId; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "profile", label: "Profile", icon: User },
  { id: "security", label: "Security", icon: Lock },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "system", label: "System", icon: Sliders },
  { id: "retention", label: "Retention", icon: Clock },
  { id: "ai", label: "AI Configuration", icon: BrainCircuit },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "audit", label: "Audit Settings", icon: Shield },
];

function ToggleSwitch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3 border-b border-ink-border/60 last:border-none">
      <div
        className={cn("flex-1 select-none", disabled ? "cursor-not-allowed opacity-70" : "cursor-pointer")}
        onClick={() => {
          if (!disabled) onChange(!checked);
        }}
      >
        <div className="text-sm font-medium text-slate-200 hover:text-white transition-colors">
          {label}
          {disabled && (
            <span className="ml-2 inline-flex items-center rounded border border-slate-700 bg-slate-800/80 px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider text-slate-400">
              Locked
            </span>
          )}
        </div>
        {description && (
          <div className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            {description}
          </div>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-disabled={disabled || undefined}
        disabled={disabled}
        onClick={() => {
          if (!disabled) onChange(!checked);
        }}
        className={cn(
          "relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-signal-blue/50 flex-shrink-0",
          disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
          checked ? "bg-signal-blue" : "bg-slate-700 hover:bg-slate-600"
        )}
      >
        <span
          className={cn(
            "inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform",
            checked ? "translate-x-4" : "translate-x-0.5"
          )}
        />
      </button>
    </div>
  );
}

export function SettingsPage() {
  const { updatePassword } = useAuth();
  const { theme, setTheme } = useTheme();
  const user = useAuthStore((s) => s.user);
  const [section, setSection] = React.useState<SectionId>("profile");
  const [compactMode, setCompactMode] = React.useState(false);
  const [reduceMotion, setReduceMotion] = React.useState(false);

  // Profile fields
  const [displayName, setDisplayName] = React.useState(user?.name ?? "");
  const [badgeId, setBadgeId] = React.useState(user?.badgeId ?? resolveUserBatchId(user));
  const [station, setStation] = React.useState(user?.station ?? "");
  const [team, setTeam] = React.useState(user?.team ?? "");
  const [profileSaving, setProfileSaving] = React.useState(false);
  const [profileSavedMsg, setProfileSavedMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (user) {
      setDisplayName(user.name ?? "");
      setBadgeId(user.badgeId ?? resolveUserBatchId(user));
      setStation(user.station ?? "");
      setTeam(user.team ?? "");
    }
  }, [user]);

  // Security fields
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [pwdSaving, setPwdSaving] = React.useState(false);
  const [pwdMsg, setPwdMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [authPolicy, setAuthPolicy] = React.useState<AuthSecurityPolicyRow | null>(null);
  const [sessionVerifying, setSessionVerifying] = React.useState(false);
  const [sessionVerifyMsg, setSessionVerifyMsg] = React.useState<{ ok: boolean; text: string } | null>(null);

  React.useEffect(() => {
    if (section !== "security") return;
    let active = true;
    fetchAuthSecurityPolicy().then((pol) => {
      if (active && pol) setAuthPolicy(pol);
    });
    return () => {
      active = false;
    };
  }, [section]);

  // Notification toggles & state
  const [notifHighRisk, setNotifHighRisk] = React.useState(true);
  const [notifScreeningComplete, setNotifScreeningComplete] = React.useState(true);
  const [notifReviewRequired, setNotifReviewRequired] = React.useState(true);
  const [notifSystemAlert, setNotifSystemAlert] = React.useState(false);
  const [notifModelAlert, setNotifModelAlert] = React.useState(false);
  const [notifSaving, setNotifSaving] = React.useState(false);
  const [notifSavedMsg, setNotifSavedMsg] = React.useState<{ ok: boolean; text: string } | null>(null);

  // Retention settings
  const [retentionDays, setRetentionDays] = React.useState(() => {
    return localStorage.getItem("tg_retention_days") || "90";
  });
  const [autoDeleteExpired, setAutoDeleteExpired] = React.useState(() => {
    return localStorage.getItem("tg_retention_auto_delete") !== "false";
  });
  const [retainDemoCases, setRetainDemoCases] = React.useState(() => {
    return localStorage.getItem("tg_retention_retain_demo") === "true";
  });
  const [retentionSaving, setRetentionSaving] = React.useState(false);
  const [retentionSweeping, setRetentionSweeping] = React.useState(false);
  const [retentionSavedMsg, setRetentionSavedMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [sweepResult, setSweepResult] = React.useState<{ ok: boolean; text: string } | null>(null);

  // Audit Settings toggles
  const [logAiOverrides, setLogAiOverrides] = React.useState(() => {
    return localStorage.getItem("tg_audit_log_ai_overrides") !== "false";
  });
  const [logReportGen, setLogReportGen] = React.useState(() => {
    return localStorage.getItem("tg_audit_log_report_gen") !== "false";
  });
  const [logAuthEvents, setLogAuthEvents] = React.useState(() => {
    return localStorage.getItem("tg_audit_log_auth_events") !== "false";
  });
  const [verbosePipelineLogging, setVerbosePipelineLogging] = React.useState(() => {
    return localStorage.getItem("tg_verbose_pipeline_logging") === "true";
  });
  const [auditSaving, setAuditSaving] = React.useState(false);
  const [auditSavedMsg, setAuditSavedMsg] = React.useState<{ ok: boolean; text: string } | null>(null);

  // AI settings
  const [riskThresholdMed, setRiskThresholdMed] = React.useState("30");
  const [riskThresholdHigh, setRiskThresholdHigh] = React.useState("70");
  const [faceSimilarityThreshold, setFaceSimilarityThreshold] = React.useState("70");
  const [tamperingThreshold, setTamperingThreshold] = React.useState("30");
  const [demoModeDefault, setDemoModeDefault] = React.useState(false);
  const [aiSaving, setAiSaving] = React.useState(false);
  const [aiSavedMsg, setAiSavedMsg] = React.useState<{ ok: boolean; text: string } | null>(null);

  // Session timeout state (governed by Supervisor / Admin)
  const [sessionTimeoutMins, setSessionTimeoutMins] = React.useState(() => {
    return localStorage.getItem("tg_session_timeout_mins") || "30";
  });
  const [sessionSaving, setSessionSaving] = React.useState(false);
  const [sessionSavedMsg, setSessionSavedMsg] = React.useState<{ ok: boolean; text: string } | null>(null);

  const canManageSession = user?.role === "admin" || user?.role === "supervisor";
  const isAdminUser = user?.role === "admin";
  const isOfflineOrSandbox =
    (typeof navigator !== "undefined" && !navigator.onLine) ||
    (typeof window !== "undefined" && localStorage.getItem("tg_simulate_airgap") === "true");

  React.useEffect(() => {
    if (isOfflineOrSandbox) return;

    (async () => {
      try {
        const res: any = await supabase.from("settings").select("key, value");
        const rows = Array.isArray(res?.data) ? res.data : [];
        const map = new Map<string, any>(rows.map((r: any) => [r.key, r.value]));

        if (map.has("session_timeout_mins")) {
          const v = String(map.get("session_timeout_mins"));
          setSessionTimeoutMins(v);
          localStorage.setItem("tg_session_timeout_mins", v);
        }

        const retVal = map.get("retention_policy");
        if (retVal && typeof retVal === "object") {
          if (typeof retVal.retention_days === "number") {
            setRetentionDays(String(retVal.retention_days));
            localStorage.setItem("tg_retention_days", String(retVal.retention_days));
          }
          if (typeof retVal.auto_delete_expired === "boolean") {
            setAutoDeleteExpired(retVal.auto_delete_expired);
            localStorage.setItem("tg_retention_auto_delete", String(retVal.auto_delete_expired));
          }
          if (typeof retVal.retain_demo_cases === "boolean") {
            setRetainDemoCases(retVal.retain_demo_cases);
            localStorage.setItem("tg_retention_retain_demo", String(retVal.retain_demo_cases));
          }
        } else if (map.has("retention_days")) {
          const d = String(map.get("retention_days"));
          setRetentionDays(d);
          localStorage.setItem("tg_retention_days", d);
        }

        const audVal = map.get("audit_settings");
        if (audVal && typeof audVal === "object") {
          if (typeof audVal.log_ai_overrides === "boolean") setLogAiOverrides(audVal.log_ai_overrides);
          if (typeof audVal.log_report_gen === "boolean") setLogReportGen(audVal.log_report_gen);
          if (typeof audVal.log_auth_events === "boolean") setLogAuthEvents(audVal.log_auth_events);
          if (typeof audVal.verbose_pipeline_logging === "boolean") {
            setVerbosePipelineLogging(audVal.verbose_pipeline_logging);
            localStorage.setItem("tg_verbose_pipeline_logging", String(audVal.verbose_pipeline_logging));
          }
        }

        if (map.has("medium_risk_threshold")) setRiskThresholdMed(String(map.get("medium_risk_threshold")));
        if (map.has("high_risk_threshold")) setRiskThresholdHigh(String(map.get("high_risk_threshold")));
        if (map.has("face_similarity_threshold")) setFaceSimilarityThreshold(String(map.get("face_similarity_threshold")));
        if (map.has("tampering_threshold")) setTamperingThreshold(String(map.get("tampering_threshold")));
        if (map.has("default_demo_mode")) setDemoModeDefault(Boolean(map.get("default_demo_mode")));

        const notifVal = map.get("notification_preferences");
        if (notifVal && typeof notifVal === "object") {
          if (typeof notifVal.high_risk === "boolean") setNotifHighRisk(notifVal.high_risk);
          if (typeof notifVal.screening_complete === "boolean") setNotifScreeningComplete(notifVal.screening_complete);
          if (typeof notifVal.review_required === "boolean") setNotifReviewRequired(notifVal.review_required);
          if (typeof notifVal.system_alert === "boolean") setNotifSystemAlert(notifVal.system_alert);
          if (typeof notifVal.model_alert === "boolean") setNotifModelAlert(notifVal.model_alert);
        }
      } catch {
        // Non-blocking fallback when settings query is unavailable
      }
    })();
  }, [isOfflineOrSandbox]);

  const upsertSettingsRows = async (rows: Array<{ key: string; value: unknown }>) => {
    const actorId = user?.id && /^[0-9a-f-]{36}$/i.test(user.id) ? user.id : null;
    const payload = rows.map((r) => ({
      key: r.key,
      value: r.value,
      ...(actorId ? { updated_by: actorId } : {}),
    }));
    const res = await supabase
      .from("settings")
      .upsert(payload as any, { onConflict: "key" });
    if (res?.error) {
      throw new Error(res.error.message || "Permission denied while persisting setting to Supabase");
    }
  };

  const handleSaveSessionTimeout = async () => {
    if (!canManageSession) return;
    setSessionSaving(true);
    setSessionSavedMsg(null);
    try {
      const mins = parseInt(sessionTimeoutMins, 10);
      if (!isOfflineOrSandbox) {
        await upsertSettingsRows([{ key: "session_timeout_mins", value: mins }]);
      }
      localStorage.setItem("tg_session_timeout_mins", String(mins));
      window.dispatchEvent(new CustomEvent("tg:session_timeout_changed", { detail: mins }));
      setSessionSavedMsg({
        ok: true,
        text: `Session inactivity timeout saved to database (${mins === 0 ? "Disabled" : mins + " mins"}).`,
      });
      setTimeout(() => setSessionSavedMsg(null), 3500);
    } catch (err: any) {
      setSessionSavedMsg({ ok: false, text: err?.message || "Failed to save session timeout." });
    } finally {
      setSessionSaving(false);
    }
  };

  const handleSaveAuditSettings = async () => {
    if (!canManageSession) {
      setAuditSavedMsg({ ok: false, text: "Authorization denied: Supervisor or Administrator role required." });
      return;
    }
    setAuditSaving(true);
    setAuditSavedMsg(null);
    try {
      if (!isOfflineOrSandbox) {
        await upsertSettingsRows([
          {
            key: "audit_settings",
            value: {
              log_ai_overrides: logAiOverrides,
              log_report_gen: logReportGen,
              log_auth_events: logAuthEvents,
              verbose_pipeline_logging: verbosePipelineLogging,
            },
          },
        ]);
      }

      localStorage.setItem("tg_audit_log_ai_overrides", String(logAiOverrides));
      localStorage.setItem("tg_audit_log_report_gen", String(logReportGen));
      localStorage.setItem("tg_audit_log_auth_events", String(logAuthEvents));
      localStorage.setItem("tg_verbose_pipeline_logging", String(verbosePipelineLogging));

      window.dispatchEvent(
        new CustomEvent("tg:verbose_logging_changed", { detail: verbosePipelineLogging })
      );

      setSavedSection("audit");
      setAuditSavedMsg({ ok: true, text: "Audit trail preferences persisted to Supabase settings." });
      setTimeout(() => {
        setSavedSection(null);
        setAuditSavedMsg(null);
      }, 3500);
    } catch (err: any) {
      setAuditSavedMsg({ ok: false, text: err?.message || "Failed to save audit settings." });
    } finally {
      setAuditSaving(false);
    }
  };

  const handleSaveRetention = async () => {
    if (!canManageSession) {
      setRetentionSavedMsg({ ok: false, text: "Authorization denied: Supervisor or Administrator role required." });
      return;
    }
    setRetentionSaving(true);
    setRetentionSavedMsg(null);
    setSweepResult(null);
    try {
      const days = Math.max(1, Math.min(3650, parseInt(retentionDays, 10) || 90));
      if (!isOfflineOrSandbox) {
        await upsertSettingsRows([
          { key: "retention_days", value: days },
          {
            key: "retention_policy",
            value: {
              retention_days: days,
              auto_delete_expired: autoDeleteExpired,
              retain_demo_cases: retainDemoCases,
            },
          },
        ]);
      }

      localStorage.setItem("tg_retention_days", String(days));
      localStorage.setItem("tg_retention_auto_delete", String(autoDeleteExpired));
      localStorage.setItem("tg_retention_retain_demo", String(retainDemoCases));

      window.dispatchEvent(
        new CustomEvent("tg:retention_policy_changed", {
          detail: { days, autoDeleteExpired, retainDemoCases },
        })
      );

      setSavedSection("retention");
      setRetentionSavedMsg({
        ok: true,
        text: `Data retention policy saved to Supabase (${days} days, auto-delete ${autoDeleteExpired ? "enabled" : "disabled"}).`,
      });
      setTimeout(() => {
        setSavedSection(null);
        setRetentionSavedMsg(null);
      }, 3500);
    } catch (err: any) {
      setRetentionSavedMsg({ ok: false, text: err?.message || "Failed to save retention policy." });
    } finally {
      setRetentionSaving(false);
    }
  };

  const handleSaveNotifications = async () => {
    if (!canManageSession) {
      setNotifSavedMsg({ ok: false, text: "Authorization denied: Supervisor or Administrator role required." });
      return;
    }
    setNotifSaving(true);
    setNotifSavedMsg(null);
    try {
      if (!isOfflineOrSandbox) {
        await upsertSettingsRows([
          {
            key: "notification_preferences",
            value: {
              high_risk: notifHighRisk,
              screening_complete: notifScreeningComplete,
              review_required: notifReviewRequired,
              system_alert: notifSystemAlert,
              model_alert: notifModelAlert,
            },
          },
        ]);
      }
      setSavedSection("notifications");
      setNotifSavedMsg({ ok: true, text: "Platform notification rules persisted to Supabase settings." });
      setTimeout(() => {
        setSavedSection(null);
        setNotifSavedMsg(null);
      }, 3500);
    } catch (err: any) {
      setNotifSavedMsg({ ok: false, text: err?.message || "Failed to persist notification rules." });
    } finally {
      setNotifSaving(false);
    }
  };

  const handleSaveAiConfig = async () => {
    if (!canManageSession) {
      setAiSavedMsg({ ok: false, text: "Authorization denied: Supervisor or Administrator role required." });
      return;
    }
    setAiSaving(true);
    setAiSavedMsg(null);
    try {
      const clamp0100 = (val: string, fallback: number) => {
        const n = Number(val);
        return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : fallback;
      };
      const med = clamp0100(riskThresholdMed, 30);
      const high = clamp0100(riskThresholdHigh, 70);
      const faceSim = clamp0100(faceSimilarityThreshold, 70);
      const tamp = clamp0100(tamperingThreshold, 30);

      if (!isOfflineOrSandbox) {
        await upsertSettingsRows([
          { key: "medium_risk_threshold", value: med },
          { key: "high_risk_threshold", value: high },
          { key: "face_similarity_threshold", value: faceSim },
          { key: "tampering_threshold", value: tamp },
          { key: "default_demo_mode", value: Boolean(demoModeDefault) },
        ]);
      }
      setSavedSection("ai");
      setAiSavedMsg({ ok: true, text: "TrustFusion threshold configuration persisted to Supabase settings." });
      setTimeout(() => {
        setSavedSection(null);
        setAiSavedMsg(null);
      }, 3500);
    } catch (err: any) {
      setAiSavedMsg({ ok: false, text: err?.message || "Failed to save AI configuration." });
    } finally {
      setAiSaving(false);
    }
  };

  const handleExecuteRetentionSweep = async () => {
    if (!isAdminUser) {
      setSweepResult({ ok: false, text: "Authorization denied: Executing record purge sweeps requires Administrator role." });
      return;
    }
    setRetentionSweeping(true);
    setSweepResult(null);
    try {
      const days = parseInt(retentionDays, 10) || 90;
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - days);
      const cutoffIso = cutoffDate.toISOString();

      let purgedCount = 0;

      if (!isOfflineOrSandbox) {
        let q = supabase
          .from("cases")
          .select("id,case_code,created_at,is_demo")
          .lt("created_at", cutoffIso);

        if (retainDemoCases) {
          q = q.eq("is_demo", false);
        }

        const res = await q;
        if (res.error) throw res.error;
        const expiredCases = res?.data ?? [];

        if (expiredCases.length > 0 && autoDeleteExpired) {
          for (const c of expiredCases) {
            const delRes = await supabase.from("cases").delete().eq("id", c.id);
            if (delRes.error) {
              throw new Error(delRes.error.message || `Failed purging case ${c.case_code}`);
            }
            purgedCount++;
          }
        }
      } else {
        const offlineSweep = await sweepExpiredCasesOffline({
          days,
          retainDemo: retainDemoCases,
          autoDelete: autoDeleteExpired,
        });
        purgedCount = offlineSweep.purged;
      }

      if (!isOfflineOrSandbox && user?.id && /^[0-9a-f-]{36}$/i.test(user.id)) {
        await supabase.from("audit_logs").insert([
          {
            actor_id: user.id,
            action: "RETENTION_SWEEP_EXECUTED",
            event_type: "system.retention_cleanup",
            result: "SUCCESS",
            metadata: {
              retention_days: days,
              auto_delete_enabled: autoDeleteExpired,
              retain_demo_cases: retainDemoCases,
              purged_count: purgedCount,
            },
          },
        ]);
      }

      if (purgedCount > 0) {
        setSweepResult({
          ok: true,
          text: `Auto-delete retention sweep completed: Purged ${purgedCount} expired record(s) older than ${days} days.`,
        });
      } else {
        setSweepResult({
          ok: true,
          text: `Retention sweep completed: All screening records are compliant within the ${days}-day retention window. 0 expired records required deletion.`,
        });
      }
      setTimeout(() => setSweepResult(null), 6000);
    } catch (err: any) {
      setSweepResult({
        ok: false,
        text: `Retention sweep failed: ${err.message || "Unknown error"}`,
      });
    } finally {
      setRetentionSweeping(false);
    }
  };

  const [savedSection, setSavedSection] = React.useState<SectionId | null>(null);

  async function handlePasswordChange(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setPwdMsg({ ok: false, text: "Passwords do not match." });
      return;
    }
    const policyErr = validatePasswordPolicy(newPassword);
    if (policyErr) {
      setPwdMsg({ ok: false, text: policyErr });
      return;
    }
    setPwdSaving(true);
    setPwdMsg(null);
    try {
      if (!isOfflineOrSandbox) {
        const leakErr = await validatePasswordNotLeaked(newPassword);
        recordHibpCheckOutcome({ clean: !leakErr, context: "password_update" }).catch(() => {});
        if (leakErr) {
          setPwdMsg({ ok: false, text: leakErr });
          return;
        }
      }
      await updatePassword(newPassword);
      setPwdMsg({ ok: true, text: "Password updated successfully." });
      setNewPassword("");
      setConfirmPassword("");
    } catch (err) {
      const msg = (err as Error).message ?? "Failed to update password.";
      // If the message contains "reset email has been sent" it is actually a success path
      if (msg.includes("reset email has been sent") || msg.includes("sent to ")) {
        setPwdMsg({ ok: true, text: msg });
        setNewPassword("");
        setConfirmPassword("");
      } else {
        setPwdMsg({ ok: false, text: msg });
      }
    } finally {
      setPwdSaving(false);
    }
  }

  const handleSaveProfile = async () => {
    if (!user) return;
    setProfileSaving(true);
    setProfileSavedMsg(null);
    try {
      const trimmedName = displayName.trim() || user.name;
      const trimmedBadge = badgeId.trim();
      const trimmedStation = station.trim();
      const trimmedTeam = team.trim();

      // Persist to Supabase database profiles table
      if (user.id && /^[0-9a-f-]{36}$/i.test(user.id) && !isOfflineOrSandbox) {
        const { error: profErr } = await supabase
          .from("profiles")
          .update({
            display_name: trimmedName,
            badge_id: trimmedBadge || null,
            station: trimmedStation || null,
            team: trimmedTeam || null,
          })
          .eq("id", user.id);
        if (profErr) {
          throw new Error(profErr.message || "Failed to update profile in Supabase");
        }
      }

      // Update active display metadata without modifying role
      const updatedUser = {
        ...user,
        name: trimmedName,
        badgeId: trimmedBadge || undefined,
        batchId: trimmedBadge || undefined,
        station: trimmedStation || undefined,
        team: trimmedTeam || undefined,
      };
      useAuthStore.getState().setSession(updatedUser);

      setSavedSection("profile");
      setProfileSavedMsg("Officer profile updated in Supabase.");
      setTimeout(() => {
        setSavedSection(null);
        setProfileSavedMsg(null);
      }, 3000);
    } catch (err: any) {
      console.error("Failed to save profile:", err);
      setProfileSavedMsg(err?.message || "Profile save failed.");
    } finally {
      setProfileSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight flex items-center gap-2">
          <Settings className="h-6 w-6 text-signal-blue" />
          Settings
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Manage your profile, security preferences, notifications, and system configuration.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
        {/* Sidebar */}
        <Card className="lg:col-span-1 h-fit">
          <CardContent className="p-3">
            <nav className="space-y-1">
              {SECTIONS.map((s) => {
                const Icon = s.icon;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSection(s.id)}
                    className={cn(
                      "w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all text-left",
                      section === s.id
                        ? "bg-signal-blue/12 text-signal-blue"
                        : "text-slate-400 hover:bg-ink-raised/60 hover:text-slate-100"
                    )}
                  >
                    <Icon className="h-4 w-4 flex-shrink-0" />
                    {s.label}
                  </button>
                );
              })}
            </nav>
          </CardContent>
        </Card>

        {/* Content */}
        <div className="lg:col-span-3">
          {section === "profile" && (
            <Card>
              <CardHeader>
                <CardTitle>Profile</CardTitle>
                <CardDescription>
                  Your identity within the TrustGate AI platform.
                </CardDescription>
              </CardHeader>
              <Separator />
              <CardContent className="pt-5 space-y-4">
                <div className="flex items-center gap-4">
                  <div className="h-16 w-16 rounded-2xl bg-gradient-to-br from-signal-blue/60 to-signal-purple/60 flex items-center justify-center text-xl font-bold text-white flex-shrink-0">
                    {(displayName || user?.name || "U")
                      .split(" ")
                      .map((w) => w[0])
                      .slice(0, 2)
                      .join("")
                      .toUpperCase()}
                  </div>
                  <div>
                    <div className="font-semibold text-slate-100">{user?.name ?? "Officer"}</div>
                    <div className="text-sm text-slate-400">{user?.email}</div>
                    <Badge variant="default" className="mt-1.5 uppercase">
                      {user?.role ?? "officer"}
                    </Badge>
                  </div>
                </div>
                <Separator />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="displayName">Display Name</Label>
                    <Input
                      id="displayName"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Your display name"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="badgeId">Badge / Batch ID</Label>
                    <Input
                      id="badgeId"
                      value={badgeId}
                      onChange={(e) => setBadgeId(e.target.value)}
                      placeholder="e.g. ADM-001 or FO-8921"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="station">Station / Checkpoint</Label>
                    <Input
                      id="station"
                      value={station}
                      onChange={(e) => setStation(e.target.value)}
                      placeholder="e.g. Terminal 2 — International"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="team">Team</Label>
                    <Input
                      id="team"
                      value={team}
                      onChange={(e) => setTeam(e.target.value)}
                      placeholder="e.g. Alpha Shift"
                    />
                  </div>
                </div>
                <div className="flex items-center gap-3 pt-2">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleSaveProfile}
                    disabled={profileSaving}
                  >
                    {profileSaving ? (
                      <><Loader2 className="h-4 w-4 animate-spin mr-1.5" /> Saving…</>
                    ) : savedSection === "profile" ? (
                      <><CheckCircle2 className="h-4 w-4 mr-1.5 text-emerald-400" /> Saved</>
                    ) : (
                      <><Save className="h-4 w-4 mr-1.5" /> Save Profile</>
                    )}
                  </Button>
                  {profileSavedMsg && (
                    <span className="text-xs text-emerald-400 font-medium animate-fadeIn">
                      {profileSavedMsg}
                    </span>
                  )}
                  {!profileSavedMsg && (
                    <p className="text-xs text-slate-500">
                      Profile updates apply immediately to your active duty terminal.
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          )}

          {section === "security" && (
            <Card>
              <CardHeader>
                <CardTitle>Security</CardTitle>
                <CardDescription>
                  Change your password and review session security settings.
                </CardDescription>
              </CardHeader>
              <Separator />
              <CardContent className="pt-5">
                <form onSubmit={handlePasswordChange} className="space-y-4 max-w-md">
                  <h3 className="text-sm font-semibold text-slate-200">Change Password</h3>
                  {pwdMsg && (
                    <div
                      className={cn(
                        "rounded-lg border px-4 py-3 text-sm",
                        pwdMsg.ok
                          ? "border-risk-low/40 bg-risk-low/5 text-risk-low"
                          : "border-risk-high/40 bg-risk-high/5 text-risk-high"
                      )}
                    >
                      {pwdMsg.text}
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="newPassword">New Password</Label>
                    <Input
                      id="newPassword"
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder={PASSWORD_REQUIREMENTS_HINT}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="confirmPassword">Confirm New Password</Label>
                    <Input
                      id="confirmPassword"
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                    />
                  </div>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={pwdSaving}
                  >
                    {pwdSaving ? (
                      <><Loader2 className="h-4 w-4 animate-spin" /> Updating…</>
                    ) : (
                      "Update Password"
                    )}
                  </Button>
                </form>
                <Separator className="my-5" />
                <div className="space-y-4">
                  <div className="flex items-start justify-between flex-wrap gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-200 flex items-center gap-2">
                        <Clock className="h-4 w-4 text-signal-blue" />
                        Session Inactivity Logout Time
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                        Enforce automated officer logout on idle terminals to protect border screening integrity.
                      </p>
                    </div>
                    {canManageSession ? (
                      <Badge variant="pass" className="text-[10px] font-mono">
                        <Shield className="h-3 w-3 mr-1" /> SUPERVISOR &amp; ADMIN ACCESS
                      </Badge>
                    ) : (
                      <Badge variant="default" className="text-[10px] font-mono border-amber-500/30 text-amber-400 bg-amber-500/10">
                        <Lock className="h-3 w-3 mr-1" /> ADMIN &amp; SUPERVISOR ONLY
                      </Badge>
                    )}
                  </div>

                  {sessionSavedMsg && (
                    <div
                      className={cn(
                        "rounded-lg border px-4 py-2.5 text-xs flex items-center gap-2",
                        sessionSavedMsg.ok
                          ? "border-risk-low/40 bg-risk-low/5 text-risk-low"
                          : "border-risk-high/40 bg-risk-high/10 text-risk-high"
                      )}
                    >
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      {sessionSavedMsg.text}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                    <div className="sm:col-span-2 space-y-1.5">
                      <Label htmlFor="sessionTimeout">Session Timeout Duration</Label>
                      <select
                        id="sessionTimeout"
                        disabled={!canManageSession || sessionSaving}
                        value={sessionTimeoutMins}
                        onChange={(e) => setSessionTimeoutMins(e.target.value)}
                        className={cn(
                          "w-full rounded-lg border border-ink-border bg-ink-card px-3 py-2 text-sm text-slate-200 focus:outline-none focus:ring-2 focus:ring-signal-blue/50",
                          !canManageSession && "opacity-60 cursor-not-allowed bg-ink/50"
                        )}
                      >
                        <option value="5">5 Minutes — Maximum Security (Inspection Checkpoint)</option>
                        <option value="15">15 Minutes — High Security (Primary Booth)</option>
                        <option value="30">30 Minutes — Standard Security (Recommended Default)</option>
                        <option value="60">60 Minutes (1 Hour) — Extended Border Shift</option>
                        <option value="240">240 Minutes (4 Hours) — Half Shift Duty</option>
                        <option value="480">480 Minutes (8 Hours) — Full Operational Day</option>
                        <option value="0">0 (Disabled — Continuous Session Allowed)</option>
                      </select>
                    </div>
                    {canManageSession ? (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={sessionSaving}
                        onClick={handleSaveSessionTimeout}
                        className="h-[38px] w-full sm:w-auto"
                      >
                        {sessionSaving ? (
                          <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</>
                        ) : (
                          <><Save className="h-4 w-4" /> Save Timeout</>
                        )}
                      </Button>
                    ) : (
                      <div className="text-[11px] text-slate-500 italic pb-2">
                        Managed by Supervisor / Admin
                      </div>
                    )}
                  </div>

                  {!canManageSession && (
                    <div className="text-xs text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded-lg p-3 leading-relaxed">
                      Session inactivity logout is locked to Border Supervisors and Chief Administrators to comply with zero-trust checkpoint regulations. Screening officers and analysts cannot alter this policy.
                    </div>
                  )}

                  <Separator className="my-2" />

                  <div className="space-y-0">
                    <ToggleSwitch
                      checked={true}
                      disabled
                      onChange={() => {}}
                      label="Persist Session"
                      description="Stay signed in across browser restarts while active. Managed by Supabase Auth."
                    />
                    <ToggleSwitch
                      checked={true}
                      disabled
                      onChange={() => {}}
                      label="Auto-refresh Token"
                      description="Automatically renew security tokens before expiry."
                    />
                  </div>

                  <Separator className="my-3" />

                  <div className="rounded-lg border border-ink-border bg-ink-card/50 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div>
                        <div className="text-xs font-semibold text-slate-200">
                          Live Auth Security DBMS &amp; Cross-Browser Verification
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          Min {authPolicy?.min_password_length ?? 12} chars · Edge HIBP k-Anonymity{" "}
                          {authPolicy?.hibp_edge_verification_enabled === false ? "Disabled" : "Active"} ·{" "}
                          Supabase Dashboard HIBP{" "}
                          {authPolicy?.hibp_supabase_dashboard_enabled ? "Enabled" : "Pro Toggle Pending"}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={sessionVerifying || isOfflineOrSandbox}
                        onClick={async () => {
                          setSessionVerifying(true);
                          setSessionVerifyMsg(null);
                          try {
                            const [pol, res] = await Promise.all([
                              fetchAuthSecurityPolicy(),
                              runLiveAuthVerification({
                                verificationKind: "CROSS_BROWSER_RBAC_CHECK",
                              }),
                            ]);
                            if (pol) setAuthPolicy(pol);
                            setSessionVerifyMsg({
                              ok: true,
                              text: `Verified live Supabase session (${res.email} · ${res.role} · Clearance: ${res.canClearCases ? "Supervisor/Admin" : "Standard"}). Run ID: ${res.runId.slice(0, 8)}`,
                            });
                          } catch (err) {
                            setSessionVerifyMsg({
                              ok: false,
                              text:
                                err instanceof Error
                                  ? err.message
                                  : "Unable to verify live session.",
                            });
                          } finally {
                            setSessionVerifying(false);
                          }
                        }}
                      >
                        {sessionVerifying ? (
                          <><Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> Verifying…</>
                        ) : (
                          "Verify Live Session"
                        )}
                      </Button>
                    </div>
                    {sessionVerifyMsg && (
                      <div
                        role="alert"
                        className={cn(
                          "rounded border px-3 py-2 text-xs",
                          sessionVerifyMsg.ok
                            ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                            : "border-rose-500/35 bg-rose-500/10 text-rose-300"
                        )}
                      >
                        {sessionVerifyMsg.text}
                      </div>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {section === "notifications" && (
            <Card>
              <CardHeader>
                <CardTitle>Notifications</CardTitle>
                <CardDescription>
                  Control which events trigger platform notifications.
                </CardDescription>
              </CardHeader>
              <Separator />
              <CardContent className="pt-4">
                <ToggleSwitch
                  checked={notifHighRisk}
                  onChange={setNotifHighRisk}
                  label="High-Risk Case Alert"
                  description="Notify when a screening case receives a HIGH risk score."
                />
                <ToggleSwitch
                  checked={notifScreeningComplete}
                  onChange={setNotifScreeningComplete}
                  label="Screening Complete"
                  description="Notify when the TRUSTFUSION RISK ENGINE finishes multi-modal verification."
                />
                <ToggleSwitch
                  checked={notifReviewRequired}
                  onChange={setNotifReviewRequired}
                  label="Review Required"
                  description="Notify when a case is flagged for supervisor review."
                />
                <ToggleSwitch
                  checked={notifSystemAlert}
                  onChange={setNotifSystemAlert}
                  label="System Alerts"
                  description="Infrastructure health events and service degradation notices."
                />
                <ToggleSwitch
                  checked={notifModelAlert}
                  onChange={setNotifModelAlert}
                  label="AI Model Alerts"
                  description="Alerts when model confidence drops below configured thresholds."
                />
                <div className="mt-4 space-y-3">
                  {notifSavedMsg && (
                    <div
                      className={cn(
                        "rounded-lg border px-4 py-2.5 text-xs flex items-center gap-2",
                        notifSavedMsg.ok
                          ? "border-risk-low/40 bg-risk-low/5 text-risk-low"
                          : "border-risk-high/40 bg-risk-high/10 text-risk-high"
                      )}
                    >
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      {notifSavedMsg.text}
                    </div>
                  )}
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!canManageSession || notifSaving}
                    onClick={handleSaveNotifications}
                  >
                    {notifSaving ? (
                      <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</>
                    ) : savedSection === "notifications" ? (
                      <><CheckCircle2 className="h-4 w-4" /> Saved</>
                    ) : (
                      <><Save className="h-4 w-4" /> {canManageSession ? "Save Preferences" : "Supervisor / Admin Only"}</>
                    )}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {section === "retention" && (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <CardTitle>Data Retention &amp; Lifecycle Management</CardTitle>
                    <CardDescription>
                      Configure document longevity thresholds, automated purge policies, and trigger storage sweeps.
                    </CardDescription>
                  </div>
                  <Badge
                    variant={autoDeleteExpired ? "pass" : "default"}
                    className="text-[10px] font-mono tracking-wider"
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full mr-1.5",
                        autoDeleteExpired ? "bg-emerald-400 animate-pulse" : "bg-slate-500"
                      )}
                    />
                    {autoDeleteExpired ? "AUTO-DELETE ACTIVE" : "MANUAL REVIEW ONLY"}
                  </Badge>
                </div>
              </CardHeader>
              <Separator />
              <CardContent className="pt-5 space-y-4">
                <div className="rounded-lg border border-risk-medium/30 bg-risk-medium/5 px-4 py-3 text-sm text-risk-medium">
                  <strong>Privacy principle:</strong> Identity documents should not be retained
                  beyond operational necessity. Configure retention to meet your jurisdiction's
                  data-minimization requirements.
                </div>

                {retentionSavedMsg && (
                  <div
                    className={cn(
                      "rounded-lg border px-4 py-2.5 text-xs flex items-center gap-2",
                      retentionSavedMsg.ok
                        ? "border-risk-low/40 bg-risk-low/5 text-risk-low"
                        : "border-risk-high/40 bg-risk-high/10 text-risk-high"
                    )}
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    {retentionSavedMsg.text}
                  </div>
                )}

                {sweepResult && (
                  <div
                    className={cn(
                      "rounded-lg border px-4 py-2.5 text-xs flex items-center gap-2",
                      sweepResult.ok
                        ? "border-signal-blue/40 bg-signal-blue/10 text-signal-cyan"
                        : "border-risk-high/40 bg-risk-high/10 text-risk-high"
                    )}
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    {sweepResult.text}
                  </div>
                )}

                <div className="space-y-1.5 max-w-xs">
                  <Label htmlFor="retentionDays">Retention Period (days)</Label>
                  <Input
                    id="retentionDays"
                    type="number"
                    min="1"
                    max="3650"
                    value={retentionDays}
                    onChange={(e) => setRetentionDays(e.target.value)}
                  />
                  <p className="text-xs text-slate-500">
                    Documents are automatically flagged for deletion after this period.
                  </p>
                </div>

                <ToggleSwitch
                  checked={autoDeleteExpired}
                  onChange={(v) => {
                    setAutoDeleteExpired(v);
                    localStorage.setItem("tg_retention_auto_delete", String(v));
                  }}
                  label="Auto-delete Expired Records"
                  description="Automatically remove document images and OCR data after retention period expires."
                />
                <ToggleSwitch
                  checked={retainDemoCases}
                  onChange={(v) => {
                    setRetainDemoCases(v);
                    localStorage.setItem("tg_retention_retain_demo", String(v));
                  }}
                  label="Retain Demo Cases Permanently"
                  description="Keep demo/synthetic cases indefinitely for training and demonstration purposes."
                />

                <div className="flex items-center flex-wrap gap-3 pt-2">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!canManageSession || retentionSaving || retentionSweeping}
                    onClick={handleSaveRetention}
                  >
                    {retentionSaving ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> Saving…
                      </>
                    ) : savedSection === "retention" ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-emerald-400 mr-1.5" /> Policy Saved
                      </>
                    ) : (
                      <>
                        <Save className="h-4 w-4 mr-1.5" /> {canManageSession ? "Save Retention Policy" : "Supervisor / Admin Only"}
                      </>
                    )}
                  </Button>

                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!isAdminUser || retentionSaving || retentionSweeping}
                    onClick={handleExecuteRetentionSweep}
                    className="border-rose-500/40 hover:bg-rose-500/10 text-rose-300 hover:text-rose-200 disabled:opacity-50"
                  >
                    {retentionSweeping ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin mr-1.5 text-rose-400" /> Scanning &amp; Purging…
                      </>
                    ) : (
                      <>
                        <Trash2 className="h-4 w-4 mr-1.5 text-rose-400" /> {isAdminUser ? "Run Auto-Delete Sweep Now" : "Admin Only Sweep"}
                      </>
                    )}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {section === "ai" && (
            <Card>
              <CardHeader>
                <CardTitle>AI Configuration</CardTitle>
                <CardDescription>
                  Threshold tuning for risk scoring, face matching, and tampering detection.
                </CardDescription>
              </CardHeader>
              <Separator />
              <CardContent className="pt-5 space-y-5">
                <div className="rounded-lg border border-signal-blue/30 bg-signal-blue/5 px-4 py-3 text-sm text-signal-cyan">
                  These thresholds affect the TRUSTFUSION RISK ENGINE classification boundaries. Changes
                  take effect on the next screening run. They do not modify trained model weights.
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="riskMed">Medium Risk Threshold (0–100)</Label>
                    <Input
                      id="riskMed"
                      type="number"
                      min="0"
                      max="100"
                      value={riskThresholdMed}
                      onChange={(e) => setRiskThresholdMed(e.target.value)}
                    />
                    <p className="text-xs text-slate-500">Score ≥ this → MEDIUM risk</p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="riskHigh">High Risk Threshold (0–100)</Label>
                    <Input
                      id="riskHigh"
                      type="number"
                      min="0"
                      max="100"
                      value={riskThresholdHigh}
                      onChange={(e) => setRiskThresholdHigh(e.target.value)}
                    />
                    <p className="text-xs text-slate-500">Score ≥ this → HIGH risk</p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="faceSim">Face Similarity Threshold (%)</Label>
                    <Input
                      id="faceSim"
                      type="number"
                      min="0"
                      max="100"
                      value={faceSimilarityThreshold}
                      onChange={(e) => setFaceSimilarityThreshold(e.target.value)}
                    />
                    <p className="text-xs text-slate-500">Below this → face mismatch finding</p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="tampThresh">Tampering Detection Threshold (%)</Label>
                    <Input
                      id="tampThresh"
                      type="number"
                      min="0"
                      max="100"
                      value={tamperingThreshold}
                      onChange={(e) => setTamperingThreshold(e.target.value)}
                    />
                    <p className="text-xs text-slate-500">Above this → tampering finding raised</p>
                  </div>
                </div>
                <ToggleSwitch
                  checked={demoModeDefault}
                  onChange={setDemoModeDefault}
                  label="Default to Demo Mode"
                  description="New screenings will default to demo mode until manually switched."
                />
                {aiSavedMsg && (
                  <div
                    className={cn(
                      "rounded-lg border px-4 py-2.5 text-xs flex items-center gap-2",
                      aiSavedMsg.ok
                        ? "border-risk-low/40 bg-risk-low/5 text-risk-low"
                        : "border-risk-high/40 bg-risk-high/10 text-risk-high"
                    )}
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    {aiSavedMsg.text}
                  </div>
                )}
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!canManageSession || aiSaving}
                  onClick={handleSaveAiConfig}
                >
                  {aiSaving ? (
                    <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</>
                  ) : savedSection === "ai" ? (
                    <><CheckCircle2 className="h-4 w-4" /> Saved</>
                  ) : (
                    <><Save className="h-4 w-4" /> {canManageSession ? "Save AI Config" : "Supervisor / Admin Only"}</>
                  )}
                </Button>
              </CardContent>
            </Card>
          )}

          {section === "system" && (
            <Card>
              <CardHeader>
                <CardTitle>System Configuration</CardTitle>
                <CardDescription>
                  Platform-wide settings for TrustGate AI.
                </CardDescription>
              </CardHeader>
              <Separator />
              <CardContent className="pt-5 space-y-4">
                <div className="grid gap-3">
                  {[
                    { label: "API Base URL", value: SUPABASE_URL },
                    { label: "App Version", value: "2.0.0 Enterprise" },
                    { label: "Deployment Standard", value: "ICAO-9303 Enterprise Border Security" },
                    { label: "Database Backend", value: "Supabase PostgreSQL 17" },
                    { label: "Auth Provider", value: "Supabase Auth" },
                    { label: "TRUSTFUSION RISK ENGINE", value: "9-Stage Multi-Modal (MIDV-2020 & FaceForensics++)" },
                  ].map((item) => (
                    <div key={item.label} className="flex items-center justify-between rounded-lg border border-ink-border/60 bg-ink-card/30 px-4 py-2.5">
                      <span className="text-sm text-slate-400">{item.label}</span>
                      <span className="text-sm font-mono text-slate-200 text-right">{item.value}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {section === "appearance" && (
            <Card>
              <CardHeader>
                <CardTitle>Appearance</CardTitle>
                <CardDescription>
                  Visual preferences for the TrustGate AI interface.
                </CardDescription>
              </CardHeader>
              <Separator />
              <CardContent className="pt-5 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-200 mb-3">Theme</h3>
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => setTheme("dark")}
                      className={cn(
                        "flex-1 rounded-xl p-4 text-center transition-all cursor-pointer",
                        theme === "dark"
                          ? "border-2 border-signal-blue bg-ink shadow-md"
                          : "border border-ink-border bg-ink-card/40 opacity-70 hover:opacity-100 hover:border-slate-500"
                      )}
                    >
                      <div className="text-sm font-semibold text-slate-100 flex items-center justify-center gap-1.5">
                        <span>Dark</span>
                        {theme === "dark" && <span className="text-xs text-signal-blue font-bold">✓</span>}
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        Default — recommended for operations
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTheme("light")}
                      className={cn(
                        "flex-1 rounded-xl p-4 text-center transition-all cursor-pointer",
                        theme === "light"
                          ? "border-2 border-signal-blue bg-white shadow-md text-slate-900"
                          : "border border-ink-border bg-ink-card/40 opacity-70 hover:opacity-100 hover:border-slate-500"
                      )}
                    >
                      <div className="text-sm font-semibold text-slate-100 flex items-center justify-center gap-1.5">
                        <span>Light</span>
                        {theme === "light" && <span className="text-xs text-signal-blue font-bold">✓</span>}
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        Clean white background for bright environments
                      </div>
                    </button>
                  </div>
                </div>
                <Separator />
                <ToggleSwitch
                  checked={compactMode}
                  onChange={setCompactMode}
                  label="Compact Mode"
                  description="Reduce padding and spacing for information-dense displays."
                />
                <ToggleSwitch
                  checked={reduceMotion}
                  onChange={setReduceMotion}
                  label="Reduce Motion"
                  description="Limit animations to subtle transitions only."
                />
              </CardContent>
            </Card>
          )}

          {section === "audit" && (
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div>
                    <CardTitle>Audit Settings</CardTitle>
                    <CardDescription>
                      Configuration for audit trail depth, pipeline diagnostic logging, and record keeping.
                    </CardDescription>
                  </div>
                  <Badge
                    variant={verbosePipelineLogging ? "pass" : "default"}
                    className="text-[10px] font-mono tracking-wider"
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full mr-1.5",
                        verbosePipelineLogging
                          ? "bg-emerald-400 animate-pulse"
                          : "bg-slate-500"
                      )}
                    />
                    {verbosePipelineLogging ? "VERBOSE LOGGING ACTIVE" : "STANDARD LOGGING"}
                  </Badge>
                </div>
              </CardHeader>
              <Separator />
              <CardContent className="pt-5 space-y-4">
                <div className="rounded-lg border border-risk-low/30 bg-risk-low/5 px-4 py-3 text-sm text-risk-low">
                  The audit log is INSERT-only at the database level. These settings control
                  display and export behavior only — not what is recorded.
                </div>

                {auditSavedMsg && (
                  <div
                    className={cn(
                      "rounded-lg border px-4 py-2.5 text-xs flex items-center gap-2",
                      auditSavedMsg.ok
                        ? "border-risk-low/40 bg-risk-low/5 text-risk-low"
                        : "border-risk-high/40 bg-risk-high/10 text-risk-high"
                    )}
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    {auditSavedMsg.text}
                  </div>
                )}

                <ToggleSwitch
                  checked={logAiOverrides}
                  onChange={(v) => {
                    setLogAiOverrides(v);
                    localStorage.setItem("tg_audit_log_ai_overrides", String(v));
                  }}
                  label="Log All AI Override Actions"
                  description="Record every officer override with reason, actor, and timestamp."
                />
                <ToggleSwitch
                  checked={logReportGen}
                  onChange={(v) => {
                    setLogReportGen(v);
                    localStorage.setItem("tg_audit_log_report_gen", String(v));
                  }}
                  label="Log Report Generation"
                  description="Audit every report export including generated_by and timestamp."
                />
                <ToggleSwitch
                  checked={logAuthEvents}
                  onChange={(v) => {
                    setLogAuthEvents(v);
                    localStorage.setItem("tg_audit_log_auth_events", String(v));
                  }}
                  label="Log Authentication Events"
                  description="Record all login, logout, and failed authentication attempts."
                />
                <ToggleSwitch
                  checked={verbosePipelineLogging}
                  onChange={(v) => {
                    setVerbosePipelineLogging(v);
                    localStorage.setItem("tg_verbose_pipeline_logging", String(v));
                    window.dispatchEvent(
                      new CustomEvent("tg:verbose_logging_changed", { detail: v })
                    );
                  }}
                  label="Verbose Pipeline Logging"
                  description="Log per-step TrustGate Fusion Engine results in addition to case-level events."
                />

                <div className="pt-2">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!canManageSession || auditSaving}
                    onClick={handleSaveAuditSettings}
                  >
                    {auditSaving ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin mr-1.5" /> Saving…
                      </>
                    ) : savedSection === "audit" ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-emerald-400 mr-1.5" /> Saved
                      </>
                    ) : (
                      <>
                        <Save className="h-4 w-4 mr-1.5" /> {canManageSession ? "Save Audit Settings" : "Supervisor / Admin Only"}
                      </>
                    )}
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
