/**
 * TRUSTGATE AI — Live Supabase Integration Smoke Tests
 *
 * Runs against the live Supabase backend.
 * Credentials are loaded from environment variables — NEVER hardcoded.
 *
 * Required env vars (set in .env.integration or CI secrets):
 *   INTEGRATION_BASE_URL         — Supabase project URL
 *   INTEGRATION_ANON_KEY         — Supabase publishable/anon key
 *   INTEGRATION_ADMIN_EMAIL      — Admin account email
 *   INTEGRATION_ADMIN_PASSWORD   — Admin account password
 *   INTEGRATION_SUP_EMAIL        — Supervisor account email
 *   INTEGRATION_SUP_PASSWORD     — Supervisor account password
 *   INTEGRATION_OFFICER_EMAIL    — Officer account email
 *   INTEGRATION_OFFICER_PASSWORD — Officer account password
 */

import { vi, describe, it, expect, beforeAll, afterAll } from "vitest";
vi.unmock("@supabase/supabase-js");
vi.unmock("react-router-dom");
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/supabase";

const BASE_URL = process.env.INTEGRATION_BASE_URL ?? "";
const ANON_KEY = process.env.INTEGRATION_ANON_KEY ?? "";

const DEMO_ACCOUNTS = {
  admin: {
    email: process.env.INTEGRATION_ADMIN_EMAIL ?? "",
    password: process.env.INTEGRATION_ADMIN_PASSWORD ?? "",
    role: "admin",
  },
  supervisor: {
    email: process.env.INTEGRATION_SUP_EMAIL ?? "",
    password: process.env.INTEGRATION_SUP_PASSWORD ?? "",
    role: "supervisor",
  },
  officer: {
    email: process.env.INTEGRATION_OFFICER_EMAIL ?? "",
    password: process.env.INTEGRATION_OFFICER_PASSWORD ?? "",
    role: "officer",
  },
};

const SKIP_REASON =
  !BASE_URL || !ANON_KEY || !DEMO_ACCOUNTS.admin.email
    ? "Integration env vars not configured. Create .env.integration from .env.integration.example."
    : undefined;

let client: SupabaseClient<Database>;

beforeAll(() => {
  if (SKIP_REASON) return;
  client = createClient<Database>(BASE_URL, ANON_KEY);
});

afterAll(async () => {
  if (!client) return;
  await client.auth.signOut().catch(() => undefined);
});

describe("Backend connectivity", () => {
  it("Supabase Auth health endpoint returns 200", async () => {
    if (SKIP_REASON) { console.warn("SKIP:", SKIP_REASON); return; }
    const res = await fetch(`${BASE_URL}/auth/v1/health`, {
      headers: { apikey: ANON_KEY },
    });
    expect(res.ok).toBe(true);
  });
});

describe.each(Object.values(DEMO_ACCOUNTS))(
  "Auth — $role",
  ({ email, password, role }) => {
    it(`can sign in as ${role}`, async () => {
      if (SKIP_REASON || !email || !password) { console.warn("SKIP:", SKIP_REASON ?? "missing credentials"); return; }
      const { error } = await client.auth.signInWithPassword({ email, password });
      expect(error).toBeNull();
    });

    it(`RPC current_app_role returns '${role}'`, async () => {
      if (SKIP_REASON || !email) return;
      const { data, error } = await client.rpc("current_app_role");
      expect(error).toBeNull();
      expect(data).toBe(role);
    });

    it("profile row exists with display_name", async () => {
      if (SKIP_REASON || !email) return;
      const { data: u } = await client.auth.getUser();
      expect(u?.user?.id).toBeTruthy();
      const { data: profile, error } = await client
        .from("profiles")
        .select("id,display_name,badge_id")
        .eq("id", u!.user!.id)
        .maybeSingle();
      expect(error).toBeNull();
      expect(profile?.display_name).toBeTruthy();
    });

    afterAll(async () => {
      if (!client) return;
      await client.auth.signOut().catch(() => undefined);
    });
  }
);

describe("Seed data integrity", () => {
  beforeAll(async () => {
    if (SKIP_REASON) return;
    const { error } = await client.auth.signInWithPassword({
      email: DEMO_ACCOUNTS.admin.email,
      password: DEMO_ACCOUNTS.admin.password,
    });
    if (error) throw error;
  });

  afterAll(async () => {
    if (!client) return;
    await client.auth.signOut().catch(() => undefined);
  });

  it("roles table has 4 canonical roles", async () => {
    if (SKIP_REASON) return;
    const { data, error } = await client.from("roles").select("name").order("name");
    expect(error).toBeNull();
    expect(data).toHaveLength(4);
    expect(data!.map((r: { name: string }) => r.name)).toEqual(["admin", "analyst", "officer", "supervisor"]);
  });

  it("model_versions table has 5 seeded rows", async () => {
    if (SKIP_REASON) return;
    const { data, error } = await client.from("model_versions").select("key,status").order("key");
    expect(error).toBeNull();
    expect(data).toHaveLength(5);
    expect(data!.map((m: { key: string }) => m.key)).toEqual(["document", "face", "ocr", "risk", "tampering"]);
  });

  it("settings table has 5 seeded rows", async () => {
    if (SKIP_REASON) return;
    const { data, error } = await client.from("settings").select("key,value").order("key");
    expect(error).toBeNull();
    expect(data).toHaveLength(5);
  });
});

describe("RLS — access isolation", () => {
  it("unauthenticated anon client cannot read cases or model_versions", async () => {
    if (SKIP_REASON) return;
    await client.auth.signOut();
    const casesRes = await client.from("cases").select("id").limit(5);
    expect(casesRes.data ?? []).toEqual([]);
    const mvRes = await client.from("model_versions").select("key").limit(5);
    expect(mvRes.data ?? []).toEqual([]);
  });
});
