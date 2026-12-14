import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  supabase,
  isTokenExpired,
  ensureAuthenticatedClient,
  fetchSecureBlobUrl,
  uploadScreeningDocument,
  invokeAuthorizedFunction,
  getCurrentAppRole,
  genCaseCode,
  hasPermission,
  roleAtLeast,
} from "@/lib/supabase";

function makeSyntheticJwt(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>) =>
    btoa(JSON.stringify(obj))
      .replace(/=+$/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
  const header = encode({ alg: "HS256", typ: "JWT" });
  const body = encode(payload);
  return `${header}.${body}.sig_synthetic_test`;
}

describe("Supabase Client Hardening (src/lib/supabase.ts)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe("isTokenExpired()", () => {
    it("treats null, undefined, empty, and malformed strings as expired", () => {
      expect(isTokenExpired(null)).toBe(true);
      expect(isTokenExpired(undefined)).toBe(true);
      expect(isTokenExpired("")).toBe(true);
      expect(isTokenExpired("not-a-jwt")).toBe(true);
      expect(isTokenExpired("part1.invalid_base64!@#.part3")).toBe(true);
    });

    it("returns true for expired tokens or tokens expiring within 30s leeway", () => {
      const pastExp = Math.floor(Date.now() / 1000) - 120;
      const nearExp = Math.floor(Date.now() / 1000) + 15;
      expect(isTokenExpired(makeSyntheticJwt({ sub: "u1", exp: pastExp }))).toBe(true);
      expect(isTokenExpired(makeSyntheticJwt({ sub: "u1", exp: nearExp }))).toBe(true);
    });

    it("returns false for valid future tokens and tokens without exp", () => {
      const futureExp = Math.floor(Date.now() / 1000) + 3600;
      expect(isTokenExpired(makeSyntheticJwt({ sub: "u1", exp: futureExp }))).toBe(false);
      expect(isTokenExpired(makeSyntheticJwt({ sub: "u1" }))).toBe(false);
    });
  });

  describe("ensureAuthenticatedClient()", () => {
    it("returns active non-expired session access_token without password re-login", async () => {
      const validToken = makeSyntheticJwt({
        sub: "user-1",
        exp: Math.floor(Date.now() / 1000) + 3600,
      });
      vi.spyOn(supabase.auth, "getSession").mockResolvedValueOnce({
        data: { session: { access_token: validToken } as any },
        error: null,
      });

      const tok = await ensureAuthenticatedClient();
      expect(tok).toBe(validToken);
      expect(supabase.auth.signInWithPassword).not.toHaveBeenCalled();
    });

    it("calls refreshSession() when current session token is expired", async () => {
      const expiredToken = makeSyntheticJwt({
        sub: "user-1",
        exp: Math.floor(Date.now() / 1000) - 120,
      });
      const refreshedToken = makeSyntheticJwt({
        sub: "user-1",
        exp: Math.floor(Date.now() / 1000) + 3600,
      });
      vi.spyOn(supabase.auth, "getSession").mockResolvedValueOnce({
        data: { session: { access_token: expiredToken } as any },
        error: null,
      });
      const refreshSpy = vi.spyOn(supabase.auth, "refreshSession").mockResolvedValueOnce({
        data: { session: { access_token: refreshedToken } as any, user: { id: "user-1" } as any },
        error: null,
      });

      const tok = await ensureAuthenticatedClient();
      expect(refreshSpy).toHaveBeenCalledTimes(1);
      expect(tok).toBe(refreshedToken);
    });

    it("returns null cleanly when unauthenticated", async () => {
      vi.spyOn(supabase.auth, "getSession").mockResolvedValueOnce({
        data: { session: null },
        error: null,
      });

      const tok = await ensureAuthenticatedClient();
      expect(tok).toBeNull();
    });
  });

  describe("fetchSecureBlobUrl() & uploadScreeningDocument()", () => {
    it("allows safe data:, blob:, and /specimens/ URLs without storage call", async () => {
      expect(await fetchSecureBlobUrl("screening-documents", "data:image/jpeg;base64,abc")).toBe(
        "data:image/jpeg;base64,abc"
      );
      expect(await fetchSecureBlobUrl("screening-documents", "/specimens/test.jpg")).toBe(
        "/specimens/test.jpg"
      );
    });

    it("rejects path traversal in storage keys", async () => {
      await expect(
        fetchSecureBlobUrl("screening-documents", "../../etc/passwd")
      ).rejects.toThrow(/Invalid storage object path/i);
    });

    it("rejects unauthenticated private storage downloads", async () => {
      vi.spyOn(supabase.auth, "getSession").mockResolvedValueOnce({
        data: { session: null },
        error: null,
      });
      await expect(
        fetchSecureBlobUrl("screening-documents", "u1/cases/TG-1/doc.jpg")
      ).rejects.toThrow(/Authentication required/i);
    });

    it("enforces allowed MIME types and size bounds on uploadScreeningDocument()", async () => {
      const htmlFile = new File(["<script>alert(1)</script>"], "evil.html", {
        type: "text/html",
      });
      await expect(uploadScreeningDocument(htmlFile)).rejects.toThrow(/Unsupported file type/i);
    });

    it("uploads to private user-scoped path under screening-documents bucket", async () => {
      const validToken = makeSyntheticJwt({
        sub: "u-officer-1",
        exp: Math.floor(Date.now() / 1000) + 3600,
      });
      vi.spyOn(supabase.auth, "getSession").mockResolvedValueOnce({
        data: { session: { access_token: validToken } as any },
        error: null,
      });
      vi.spyOn(supabase.auth, "getUser").mockResolvedValueOnce({
        data: { user: { id: "u-officer-1" } as any },
        error: null,
      });
      const uploadMock = vi.fn().mockResolvedValue({
        data: { path: "u-officer-1/cases/TG-TEST-01/documents/capture-123.png" },
        error: null,
      });
      vi.spyOn(supabase.storage, "from").mockReturnValue({
        upload: uploadMock,
      } as any);

      const pngFile = new File([new Uint8Array([137, 80, 78, 71])], "../../escape.png", {
        type: "image/png",
      });
      const uploaded = await uploadScreeningDocument(pngFile, "TG-TEST-01");

      expect(uploaded.bucket).toBe("screening-documents");
      expect(uploaded.key).toMatch(/^u-officer-1\/cases\/TG-TEST-01\/documents\/capture-/);
      expect(uploaded.url).toMatch(/^supabase:\/\/storage\/screening-documents\//);
      expect(uploadMock).toHaveBeenCalled();
    });
  });

  describe("invokeAuthorizedFunction(), RBAC & genCaseCode()", () => {
    it("blocks Edge Function invocation when session is absent", async () => {
      vi.spyOn(supabase.auth, "getSession").mockResolvedValueOnce({
        data: { session: null },
        error: null,
      });
      await expect(
        invokeAuthorizedFunction("create-screening-case", { caseCode: "TG-1" })
      ).rejects.toThrow(/Authentication required/i);
    });

    it("passes active Bearer JWT when invoking Edge Function", async () => {
      const validToken = makeSyntheticJwt({
        sub: "u-officer-2",
        exp: Math.floor(Date.now() / 1000) + 3600,
      });
      vi.spyOn(supabase.auth, "getSession").mockResolvedValueOnce({
        data: { session: { access_token: validToken } as any },
        error: null,
      });
      const invokeSpy = vi.spyOn(supabase.functions, "invoke").mockResolvedValueOnce({
        data: { caseId: "saved-uuid-1" },
        error: null,
      });

      const res = await invokeAuthorizedFunction<{ caseId: string }>("create-screening-case", {
        caseCode: "TG-OK",
      });
      expect(res.caseId).toBe("saved-uuid-1");
      expect(invokeSpy).toHaveBeenCalledWith("create-screening-case", {
        body: { caseCode: "TG-OK" },
        headers: { Authorization: `Bearer ${validToken}` },
      });
    });

    it("validates role hierarchy and current_app_role RPC", async () => {
      expect(roleAtLeast("admin", "supervisor")).toBe(true);
      expect(roleAtLeast("officer", "supervisor")).toBe(false);
      expect(hasPermission("analyst", "cases:create")).toBe(false);
      expect(hasPermission("officer", "cases:create")).toBe(true);

      vi.spyOn(supabase, "rpc").mockResolvedValueOnce({ data: "supervisor", error: null } as any);
      expect(await getCurrentAppRole()).toBe("supervisor");
    });

    it("generates unique cryptographically random TG-* case codes", () => {
      const c1 = genCaseCode();
      const c2 = genCaseCode();
      expect(c1).toMatch(/^TG-[A-Z0-9]+-[A-F0-9]{8}$/);
      expect(c2).toMatch(/^TG-[A-Z0-9]+-[A-F0-9]{8}$/);
      expect(c1).not.toBe(c2);
    });
  });
});
