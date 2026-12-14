import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Users,
  Search,
  Clock,
  Loader2,
  AlertTriangle,
  ArrowLeft,
} from "lucide-react";
import { Link } from "react-router-dom";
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
import { Separator } from "@/components/ui/Separator";
import { supabase, ensureAuthenticatedClient } from "@/lib/supabase";
import { formatDate } from "@/lib/utils";

export interface UserProfile {
  id: string;
  display_name: string | null;
  badge_id: string | null;
  station: string | null;
  team: string | null;
  created_at: string;
  roles: { name: string }[];
}

export function mergeUsersWithRoles(
  profiles: Array<Omit<UserProfile, "roles">>,
  userRoles: Array<{ user_id?: string | null; role?: { name?: string } | Array<{ name?: string }> | null }>
): UserProfile[] {
  const roleMap = new Map<string, { name: string }[]>();
  for (const row of userRoles) {
    if (!row?.user_id) continue;
    const roleObj = Array.isArray(row.role) ? row.role[0] : row.role;
    if (!roleObj?.name) continue;
    const existing = roleMap.get(row.user_id) ?? [];
    if (!existing.some((r) => r.name === roleObj.name)) {
      existing.push({ name: roleObj.name });
    }
    roleMap.set(row.user_id, existing);
  }
  return profiles.map((u) => ({
    ...u,
    roles: roleMap.get(u.id) ?? [],
  }));
}

export async function fetchUsers(): Promise<UserProfile[]> {
  const isOfflineOrSandbox =
    (typeof navigator !== "undefined" && !navigator.onLine) ||
    (typeof window !== "undefined" && localStorage.getItem("tg_simulate_airgap") === "true");
  if (isOfflineOrSandbox) {
    const now = new Date().toISOString();
    return [
      {
        id: "demo-officer-fo8921",
        display_name: "Officer (Demo Sandbox)",
        badge_id: "FO-8921",
        station: "Indo-Nepal ICP Raxaul",
        team: "Primary Desk",
        created_at: now,
        roles: [{ name: "officer" }],
      },
      {
        id: "demo-supervisor-sup4402",
        display_name: "Supervisor (Demo Sandbox)",
        badge_id: "SUP-4402",
        station: "Indo-Nepal ICP Raxaul",
        team: "Secondary Review",
        created_at: now,
        roles: [{ name: "supervisor" }],
      },
      {
        id: "demo-admin-adm001",
        display_name: "Admin (Demo Sandbox)",
        badge_id: "ADM-001",
        station: "Central Command HQ",
        team: "Security Operations",
        created_at: now,
        roles: [{ name: "admin" }],
      },
      {
        id: "demo-analyst-for1109",
        display_name: "Analyst (Demo Sandbox)",
        badge_id: "FOR-1109",
        station: "Forensic Intelligence Unit",
        team: "Analytics",
        created_at: now,
        roles: [{ name: "analyst" }],
      },
    ];
  }

  await ensureAuthenticatedClient().catch(() => null);
  const [profilesRes, rolesRes] = await Promise.all([
    supabase
      .from("profiles")
      .select("id,display_name,badge_id,station,team,created_at")
      .order("created_at", { ascending: false }),
    supabase
      .from("user_roles")
      .select("user_id,role:roles(name)"),
  ]);
  if (profilesRes.error) throw profilesRes.error;
  const profiles = (profilesRes.data ?? []) as Array<Omit<UserProfile, "roles">>;
  const userRoles = rolesRes.error ? [] : ((rolesRes.data ?? []) as any[]);
  return mergeUsersWithRoles(profiles, userRoles);
}

function roleBadge(roles: { name: string }[]) {
  const names = roles.map((r) => r.name);
  if (names.includes("admin"))
    return <Badge variant="high">Admin</Badge>;
  if (names.includes("supervisor"))
    return <Badge variant="warning">Supervisor</Badge>;
  if (names.includes("analyst"))
    return <Badge variant="medium">Analyst</Badge>;
  return <Badge variant="default">Officer</Badge>;
}

export function AdminUsersPage() {
  const [search, setSearch] = React.useState("");

  const { data, isLoading, error } = useQuery<UserProfile[]>({
    queryKey: ["admin-users"],
    queryFn: fetchUsers,
    staleTime: 30_000,
  });

  const users = React.useMemo(() => {
    if (!data) return [];
    if (!search.trim()) return data;
    const s = search.trim().toLowerCase();
    return data.filter(
      (u) =>
        (u.display_name ?? "").toLowerCase().includes(s) ||
        (u.badge_id ?? "").toLowerCase().includes(s) ||
        (u.station ?? "").toLowerCase().includes(s) ||
        u.id.toLowerCase().includes(s)
    );
  }, [data, search]);

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3 flex-wrap">
        <Link to="/admin">
          <Button variant="ghost" size="sm">
            <ArrowLeft className="h-4 w-4" /> Admin
          </Button>
        </Link>
        <div className="flex-1">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight flex items-center gap-2">
            <Users className="h-6 w-6 text-signal-blue" />
            User Management
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            View and manage platform officers, supervisors, and administrators.
          </p>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Search Users</CardTitle>
        </CardHeader>
        <Separator />
        <CardContent className="pt-4">
          <div className="relative max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
            <Input
              placeholder="Name, badge ID, station…"
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base">All Users</CardTitle>
              <CardDescription>
                {isLoading ? "Loading…" : `${users.length} user${users.length !== 1 ? "s" : ""}`}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <Separator />
        <CardContent className="p-0">
          {error ? (
            <div className="flex items-center gap-3 px-5 py-10 text-risk-high text-sm">
              <AlertTriangle className="h-5 w-5" />
              {(error as Error).message}
            </div>
          ) : isLoading ? (
            <div className="flex items-center justify-center gap-3 py-16 text-slate-400">
              <Loader2 className="h-6 w-6 animate-spin text-signal-blue" />
              Loading users…
            </div>
          ) : users.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-slate-500 gap-3">
              <Users className="h-10 w-10 opacity-30" />
              <div className="text-sm">No users found.</div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-[10px] uppercase tracking-wide text-slate-500 border-b border-ink-border">
                    <th className="text-left font-medium px-5 py-3">User</th>
                    <th className="text-left font-medium px-5 py-3">Badge / Batch ID</th>
                    <th className="text-left font-medium px-5 py-3">Station</th>
                    <th className="text-left font-medium px-5 py-3">Team</th>
                    <th className="text-left font-medium px-5 py-3">Role</th>
                    <th className="text-left font-medium px-5 py-3">Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr
                      key={u.id}
                      className="border-b border-ink-border/60 last:border-none hover:bg-ink-raised/30 transition-colors"
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <div className="h-8 w-8 rounded-full bg-gradient-to-br from-signal-blue/50 to-signal-purple/50 flex items-center justify-center text-xs font-bold text-white flex-shrink-0">
                            {(u.display_name ?? "?")
                              .split(" ")
                              .map((w) => w[0])
                              .slice(0, 2)
                              .join("")
                              .toUpperCase()}
                          </div>
                          <div>
                            <div className="font-medium text-slate-100">
                              {u.display_name ?? <span className="text-slate-500 italic">No name</span>}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500">
                              {u.id.slice(0, 8)}…
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs text-slate-300">
                        {u.badge_id ? <span className="px-2 py-0.5 rounded bg-signal-blue/15 text-signal-cyan border border-signal-blue/30 font-bold">{u.badge_id}</span> : "—"}
                      </td>
                      <td className="px-5 py-3.5 text-slate-300">{u.station ?? "—"}</td>
                      <td className="px-5 py-3.5 text-slate-300">{u.team ?? "—"}</td>
                      <td className="px-5 py-3.5">{roleBadge(u.roles)}</td>
                      <td className="px-5 py-3.5 text-xs text-slate-400">
                        <div className="flex items-center gap-1.5">
                          <Clock className="h-3 w-3" />
                          {formatDate(u.created_at, "MMM d, yyyy")}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
