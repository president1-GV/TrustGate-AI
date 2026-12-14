import { describe, it, expect, vi, beforeEach } from "vitest";
import { supabase } from "@/lib/supabase";
import { mergeUsersWithRoles, fetchUsers } from "@/pages/admin/AdminUsersPage";

describe("AdminUsersPage Role Merging & Split Query (src/pages/admin/AdminUsersPage.tsx)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("mergeUsersWithRoles maps single object and array role shapes and deduplicates roles", () => {
    const profiles = [
      {
        id: "user-1",
        display_name: "Alice Officer",
        badge_id: "FO-101",
        station: "Terminal 1",
        team: "Alpha",
        created_at: "2026-01-01T00:00:00Z",
      },
      {
        id: "user-2",
        display_name: "Bob Supervisor",
        badge_id: "SUP-202",
        station: "HQ",
        team: "Command",
        created_at: "2026-01-02T00:00:00Z",
      },
      {
        id: "user-3",
        display_name: "No Role User",
        badge_id: null,
        station: null,
        team: null,
        created_at: "2026-01-03T00:00:00Z",
      },
    ];

    const userRoles = [
      { user_id: "user-1", role: { name: "officer" } },
      { user_id: "user-1", role: [{ name: "officer" }] }, // duplicate in array form
      { user_id: "user-1", role: { name: "analyst" } },
      { user_id: "user-2", role: [{ name: "supervisor" }] },
      { user_id: null, role: { name: "admin" } },
      { user_id: "user-3", role: null },
    ];

    const merged = mergeUsersWithRoles(profiles, userRoles);
    expect(merged).toHaveLength(3);
    expect(merged[0].roles).toEqual([{ name: "officer" }, { name: "analyst" }]);
    expect(merged[1].roles).toEqual([{ name: "supervisor" }]);
    expect(merged[2].roles).toEqual([]);
  });

  it("fetchUsers runs split profiles and user_roles queries and merges results", async () => {
    const profilesOrder = vi.fn().mockResolvedValue({
      data: [
        {
          id: "u-admin",
          display_name: "Chief Admin",
          badge_id: "ADM-001",
          station: "HQ",
          team: "Cyber",
          created_at: "2026-02-01T00:00:00Z",
        },
        {
          id: "u-off",
          display_name: "Gate Officer",
          badge_id: "FO-009",
          station: "Lane 2",
          team: "Beta",
          created_at: "2026-02-02T00:00:00Z",
        },
      ],
      error: null,
    });

    const profilesSelect = vi.fn(() => ({ order: profilesOrder }));
    const rolesSelect = vi.fn().mockResolvedValue({
      data: [
        { user_id: "u-admin", role: { name: "admin" } },
        { user_id: "u-admin", role: { name: "admin" } },
        { user_id: "u-off", role: [{ name: "officer" }] },
      ],
      error: null,
    });

    const fromSpy = vi.spyOn(supabase, "from").mockImplementation((table: string) => {
      if (table === "profiles") {
        return { select: profilesSelect } as any;
      }
      if (table === "user_roles") {
        return { select: rolesSelect } as any;
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    try {
      const users = await fetchUsers();
      expect(fromSpy).toHaveBeenCalledWith("profiles");
      expect(fromSpy).toHaveBeenCalledWith("user_roles");
      expect(profilesSelect).toHaveBeenCalledWith(
        "id,display_name,badge_id,station,team,created_at"
      );
      expect(rolesSelect).toHaveBeenCalledWith("user_id,role:roles(name)");
      expect(users[0].roles).toEqual([{ name: "admin" }]);
      expect(users[1].roles).toEqual([{ name: "officer" }]);
    } finally {
      fromSpy.mockRestore();
    }
  });

  it("fetchUsers degrades gracefully if user_roles query errors, and throws if profiles errors", async () => {
    const fromSpy = vi.spyOn(supabase, "from").mockImplementation((table: string) => {
      if (table === "profiles") {
        return {
          select: () => ({
            order: vi.fn().mockResolvedValue({
              data: [
                {
                  id: "u-1",
                  display_name: "Officer One",
                  badge_id: "FO-1",
                  station: null,
                  team: null,
                  created_at: "2026-02-01T00:00:00Z",
                },
              ],
              error: null,
            }),
          }),
        } as any;
      }
      return {
        select: vi.fn().mockResolvedValue({
          data: null,
          error: { message: "permission denied on user_roles" },
        }),
      } as any;
    });

    try {
      const users = await fetchUsers();
      expect(users).toHaveLength(1);
      expect(users[0].roles).toEqual([]);
    } finally {
      fromSpy.mockRestore();
    }

    const errSpy = vi.spyOn(supabase, "from").mockImplementation((table: string) => {
      if (table === "profiles") {
        return {
          select: () => ({
            order: vi.fn().mockResolvedValue({
              data: null,
              error: new Error("profiles query failed"),
            }),
          }),
        } as any;
      }
      return {
        select: vi.fn().mockResolvedValue({ data: [], error: null }),
      } as any;
    });

    try {
      await expect(fetchUsers()).rejects.toThrow("profiles query failed");
    } finally {
      errSpy.mockRestore();
    }
  });
});
