import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  supabase,
  setAuthPersistencePreference,
  clearAdaptiveAuthStorage,
} from "@/lib/supabase";
import { AuthProvider, useAuth, useAuthStore } from "@/providers/AuthProvider";
import { ThemeProvider } from "@/providers/ThemeProvider";
import { LoginPage } from "@/pages/auth/LoginPage";
import { RegisterPage } from "@/pages/auth/RegisterPage";
import { ResetPasswordPage } from "@/pages/auth/ResetPasswordPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { SystemConnectivityBar } from "@/components/layout/SystemConnectivityBar";
import { subscribeToAccessRequests, checkRequestStatus } from "@/lib/authRequests";

function makeSyntheticJwt(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>) =>
    btoa(JSON.stringify(obj))
      .replace(/=+$/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
  const header = encode({ alg: "HS256", typ: "JWT" });
  const body = encode(payload);
  return `${header}.${body}.sig_auth_flow_test`;
}

function makeChain(result: { data: any; error: any }) {
  const chain: any = {
    select: vi.fn(() => chain),
    insert: vi.fn(() => chain),
    update: vi.fn(() => chain),
    upsert: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    or: vi.fn(() => chain),
    lt: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(() => chain),
    single: vi.fn(() => Promise.resolve(result)),
    maybeSingle: vi.fn(() => Promise.resolve(result)),
    then: (resolve: (v: any) => any) => Promise.resolve(result).then(resolve),
  };
  return chain;
}

function resetSdkMocks() {
  vi.mocked(supabase.auth.getUser).mockReset().mockResolvedValue({
    data: { user: null as any },
    error: null,
  });
  vi.mocked(supabase.auth.getSession).mockReset().mockResolvedValue({
    data: { session: null },
    error: null,
  });
  vi.mocked(supabase.auth.refreshSession).mockReset().mockResolvedValue({
    data: { session: null, user: null },
    error: null,
  });
  vi.mocked(supabase.auth.signInWithPassword).mockReset().mockResolvedValue({
    data: { user: null, session: null } as any,
    error: null,
  });
  vi.mocked(supabase.auth.signUp).mockReset().mockResolvedValue({
    data: { user: null, session: null } as any,
    error: null,
  });
  vi.mocked(supabase.auth.resetPasswordForEmail).mockReset().mockResolvedValue({
    data: {},
    error: null,
  });
  vi.mocked(supabase.auth.verifyOtp).mockReset().mockResolvedValue({
    data: { user: null, session: null } as any,
    error: null,
  });
  vi.mocked(supabase.auth.updateUser).mockReset().mockResolvedValue({
    data: { user: null } as any,
    error: null,
  });
  vi.mocked(supabase.auth.onAuthStateChange).mockReset().mockImplementation(() => ({
    data: { subscription: { unsubscribe: vi.fn() } },
  }) as any);
  vi.mocked(supabase.rpc).mockReset().mockResolvedValue({
    data: "officer",
    error: null,
  } as any);
  vi.mocked(supabase.from).mockReset().mockImplementation(() =>
    makeChain({ data: [], error: null })
  );
}

describe("Supabase Auth Flows & Realtime Subscription", () => {
  const origOnLineDescriptor = Object.getOwnPropertyDescriptor(navigator, "onLine");

  beforeEach(() => {
    vi.clearAllMocks();
    resetSdkMocks();
    localStorage.clear();
    useAuthStore.getState().clearSession();
    useAuthStore.getState().setLoading(true);
    Object.defineProperty(navigator, "onLine", {
      value: true,
      configurable: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    localStorage.clear();
    useAuthStore.getState().clearSession();
    if (origOnLineDescriptor) {
      Object.defineProperty(navigator, "onLine", origOnLineDescriptor);
    }
  });

  describe("AuthProvider hydrate() & onAuthStateChange()", () => {
    it("hydrate() restores verified Supabase user & authoritative DB role after refresh", async () => {
      const freshToken = makeSyntheticJwt({
        sub: "u-hyd",
        exp: Math.floor(Date.now() / 1000) + 3600,
      });

      vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: { access_token: freshToken } as any },
        error: null,
      });
      vi.spyOn(supabase.auth, "getUser").mockResolvedValue({
        data: { user: { id: "u-hyd", email: "officer@trustgate.ai", user_metadata: {} } as any },
        error: null,
      });
      vi.spyOn(supabase, "rpc").mockResolvedValue({
        data: "officer",
        error: null,
      } as any);
      vi.spyOn(supabase, "from").mockImplementation(() =>
        makeChain({
          data: { display_name: "Officer", badge_id: "FO-8921", station: "ICP", team: "Alpha", status: "approved" },
          error: null,
        })
      );

      render(
        <AuthProvider>
          <div>hydrated</div>
        </AuthProvider>
      );

      await waitFor(() => {
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
      });

      expect(useAuthStore.getState().user?.email).toBe("officer@trustgate.ai");
      expect(useAuthStore.getState().user?.role).toBe("officer");
      expect(useAuthStore.getState().user?.status).toBe("approved");
    });

    it("hydrate() refreshes expired JWT cleanly via supabase.auth.refreshSession()", async () => {
      const expiredToken = makeSyntheticJwt({
        sub: "u-ref",
        exp: Math.floor(Date.now() / 1000) - 600,
      });
      const refreshedToken = makeSyntheticJwt({
        sub: "u-ref",
        exp: Math.floor(Date.now() / 1000) + 3600,
      });

      vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: { access_token: expiredToken } as any },
        error: null,
      });
      vi.spyOn(supabase.auth, "refreshSession").mockResolvedValueOnce({
        data: {
          session: { access_token: refreshedToken } as any,
          user: { id: "u-ref", email: "admin@trustgate.ai", user_metadata: {} } as any,
        },
        error: null,
      });
      vi.spyOn(supabase.auth, "getUser").mockResolvedValue({
        data: { user: { id: "u-ref", email: "admin@trustgate.ai", user_metadata: {} } as any },
        error: null,
      });
      vi.spyOn(supabase, "rpc").mockResolvedValue({
        data: "admin",
        error: null,
      } as any);
      vi.spyOn(supabase, "from").mockImplementation(() =>
        makeChain({
          data: { display_name: "Admin", badge_id: "ADM-001", station: "HQ", team: "Cyber", status: "approved" },
          error: null,
        })
      );

      render(
        <AuthProvider>
          <div>refreshed</div>
        </AuthProvider>
      );

      await waitFor(() => {
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
      });
      expect(useAuthStore.getState().user?.role).toBe("admin");
    });

    it("onAuthStateChange handles TOKEN_REFRESHED and clears session on SIGNED_OUT", async () => {
      const token1 = makeSyntheticJwt({ sub: "u-sub", exp: Math.floor(Date.now() / 1000) + 1800 });
      const token2 = makeSyntheticJwt({ sub: "u-sub", exp: Math.floor(Date.now() / 1000) + 7200 });

      let authCallback: ((event: string, session: any) => void) | null = null;
      vi.spyOn(supabase.auth, "onAuthStateChange").mockImplementation((cb: any) => {
        authCallback = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } } as any;
      });
      const sessionSpy = vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: { access_token: token1 } as any },
        error: null,
      });
      vi.spyOn(supabase.auth, "getUser").mockResolvedValue({
        data: { user: { id: "u-sub", email: "supervisor@trustgate.ai", user_metadata: {} } as any },
        error: null,
      });
      vi.spyOn(supabase, "rpc").mockResolvedValue({ data: "supervisor", error: null } as any);
      vi.spyOn(supabase, "from").mockImplementation(() =>
        makeChain({
          data: { display_name: "Supervisor", badge_id: "SUP-4402", status: "approved" },
          error: null,
        })
      );

      render(
        <AuthProvider>
          <div>listener</div>
        </AuthProvider>
      );

      await waitFor(() => {
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
      });

      sessionSpy.mockResolvedValue({
        data: { session: { access_token: token2 } as any },
        error: null,
      });

      await act(async () => {
        authCallback?.("TOKEN_REFRESHED", { access_token: token2 });
      });
      expect(useAuthStore.getState().isAuthenticated).toBe(true);

      await act(async () => {
        authCallback?.("SIGNED_OUT", null);
      });
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
    });

    it("rejects tampered localStorage session fallback during online network errors when air-gap mode is inactive", async () => {
      const validJwt = makeSyntheticJwt({ sub: "u-net", exp: Math.floor(Date.now() / 1000) + 3600 });
      localStorage.removeItem("tg_simulate_airgap");
      localStorage.setItem(
        "tg_authenticated_session",
        JSON.stringify({
          id: "tampered-id",
          email: "admin@trustgate.ai",
          name: "Forged Admin",
          role: "admin",
          badgeId: "ADM-999",
          station: "Forged",
          team: "Forged",
          status: "approved",
        })
      );

      vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: { access_token: validJwt } as any },
        error: null,
      });
      vi.spyOn(supabase.auth, "getUser").mockResolvedValue({
        data: { user: null },
        error: { message: "Failed to fetch network resource" } as any,
      });

      render(
        <AuthProvider>
          <div>net-check</div>
        </AuthProvider>
      );

      await waitFor(() => {
        expect(useAuthStore.getState().loading).toBe(false);
      });
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
      expect(useAuthStore.getState().user).toBeNull();
      expect(localStorage.getItem("tg_authenticated_session")).toBeNull();
    });
  });

  describe("LoginPage live station account selection & isolated air-gap mode", () => {
    it("clears air-gap flag, pre-fills email, focuses password, and shows non-error sky-blue guidance without offline bypass", async () => {
      const airgapEvents: Event[] = [];
      const onAirgap = (e: Event) => airgapEvents.push(e);
      window.addEventListener("tg:airgap_changed", onAirgap);

      const signInSpy = vi.spyOn(supabase.auth, "signInWithPassword");

      render(
        <ThemeProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={["/login"]}>
              <LoginPage />
            </MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      );

      await waitFor(() => {
        expect(useAuthStore.getState().loading).toBe(false);
      });

      localStorage.setItem("tg_simulate_airgap", "true");

      const airGapBtn = screen.getByRole("button", { name: /Air-Gapped Standalone Mode/i });
      expect(airGapBtn).not.toBeDisabled();

      const officerBtn = screen.getByRole("button", { name: /Officer/i });
      await act(async () => {
        fireEvent.click(officerBtn);
      });

      expect(localStorage.getItem("tg_simulate_airgap")).toBeNull();
      expect(airgapEvents.length).toBeGreaterThanOrEqual(1);
      expect((screen.getByLabelText(/Email address/i) as HTMLInputElement).value).toBe("live.officer@trustgate.internal");
      expect(document.activeElement).toBe(screen.getByLabelText(/^Password$/i));
      expect(screen.queryByText(/Authentication failed/i)).not.toBeInTheDocument();
      expect(screen.getByText(/Live Station Account Ready/i)).toBeInTheDocument();
      expect(screen.getByText(/Enter your verified password above and click Sign in/i)).toBeInTheDocument();
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
      expect(signInSpy).not.toHaveBeenCalled();

      window.removeEventListener("tg:airgap_changed", onAirgap);
    });

    it("enforces loginOffline gating while Supervisor & Admin station selectors pre-fill live Supabase credentials without entering offline sandbox", async () => {
      let capturedAuth: ReturnType<typeof useAuth> | null = null;
      function AuthHarness() {
        capturedAuth = useAuth();
        return null;
      }

      const signInSpy = vi.spyOn(supabase.auth, "signInWithPassword");

      render(
        <ThemeProvider>
          <AuthProvider>
            <AuthHarness />
            <MemoryRouter initialEntries={["/login"]}>
              <LoginPage />
            </MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      );

      await waitFor(() => {
        expect(useAuthStore.getState().loading).toBe(false);
      });

      // Calling loginOffline directly while online without sandbox/airgap flag must throw
      expect(() => capturedAuth!.loginOffline("officer")).toThrow(
        /Air-gapped offline session is unavailable while online/i
      );

      const supervisorBtn = screen.getByRole("button", { name: /Supervisor/i });
      await act(async () => {
        fireEvent.click(supervisorBtn);
      });
      expect((screen.getByLabelText(/Email address/i) as HTMLInputElement).value).toBe("live.supervisor@trustgate.internal");
      expect(localStorage.getItem("tg_simulate_airgap")).toBeNull();
      expect(useAuthStore.getState().isAuthenticated).toBe(false);

      const adminBtn = screen.getByRole("button", { name: /Admin/i });
      await act(async () => {
        fireEvent.click(adminBtn);
      });
      expect((screen.getByLabelText(/Email address/i) as HTMLInputElement).value).toBe("live.admin@trustgate.internal");
      expect(localStorage.getItem("tg_simulate_airgap")).toBeNull();
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
      expect(signInSpy).not.toHaveBeenCalled();
    });

    it("activates Air-Gapped Standalone Mode when clicking anywhere on the Air-Gapped Standalone Mode card and locks connectivity bar locally", async () => {
      const signInSpy = vi.spyOn(supabase.auth, "signInWithPassword");
      const fromSpy = vi.spyOn(supabase, "from");

      render(
        <ThemeProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={["/login"]}>
              <LoginPage />
            </MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      );

      await waitFor(() => {
        expect(useAuthStore.getState().loading).toBe(false);
      });

      const airGapLabel = screen.getByText(/Air-Gapped Standalone Mode/i);
      await act(async () => {
        fireEvent.click(airGapLabel);
      });

      await waitFor(() => {
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
      });
      expect(localStorage.getItem("tg_simulate_airgap")).toBe("true");
      expect(useAuthStore.getState().user?.name).toContain("Air-Gap Offline");
      expect(signInSpy).not.toHaveBeenCalled();

      // Verify connectivity bar displays Air-Gap mode and keeps local isolation locked
      render(<SystemConnectivityBar />);
      expect(screen.getByText(/AIR-GAPPED OFFLINE READY/i)).toBeInTheDocument();
      const lockBtn = screen.getByRole("button", { name: /Air-Gap: ON \(Local\)/i });
      expect(lockBtn).toBeDisabled();
      expect(fromSpy).not.toHaveBeenCalled();
    });

    it("allows selecting Supervisor, Admin, or Analyst role inside Air-Gapped Sandbox Mode without hardcoding live passwords", async () => {
      const signInSpy = vi.spyOn(supabase.auth, "signInWithPassword");

      render(
        <ThemeProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={["/login"]}>
              <LoginPage />
            </MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      );

      await waitFor(() => {
        expect(useAuthStore.getState().loading).toBe(false);
      });

      const supRadio = screen.getByRole("radio", { name: /Sandbox Supervisor/i });
      fireEvent.click(supRadio);
      expect(supRadio).toHaveAttribute("aria-checked", "true");

      const airGapLabel = screen.getByText(/Air-Gapped Standalone Mode/i);
      await act(async () => {
        fireEvent.click(airGapLabel);
      });

      await waitFor(() => {
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
      });
      expect(useAuthStore.getState().user?.role).toBe("supervisor");
      expect(useAuthStore.getState().user?.email).toBe("supervisor@trustgate.local");
      expect(signInSpy).not.toHaveBeenCalled();
    });

    it("uses an explicit password placeholder instead of misleading dots and clears stale password errors when switching station accounts", async () => {
      render(
        <ThemeProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={["/login"]}>
              <LoginPage />
            </MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      );

      await waitFor(() => {
        expect(useAuthStore.getState().loading).toBe(false);
      });

      const passwordInput = screen.getByLabelText(/^Password$/i) as HTMLInputElement;
      expect(passwordInput.placeholder).not.toContain("•");
      expect(passwordInput.placeholder).toMatch(/Enter verified account password/i);

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /^Sign in$/i }));
      });

      await waitFor(() => {
        expect(screen.getByText(/Password must be at least 6 characters/i)).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Officer/i }));
      });

      expect(screen.queryByText(/Password must be at least 6 characters/i)).not.toBeInTheDocument();
    });
  });

  describe("RegisterPage 12-char password policy", () => {
    it("rejects weak/short passwords and submits valid Supabase signUp metadata", async () => {
      const tok = makeSyntheticJwt({ sub: "u-reg", exp: Math.floor(Date.now() / 1000) + 3600 });
      const signUpSpy = vi.spyOn(supabase.auth, "signUp").mockResolvedValue({
        data: { user: { id: "u-reg", email: "new.officer@trustgate.ai" }, session: { access_token: tok } } as any,
        error: null,
      });

      render(
        <ThemeProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={["/register"]}>
              <RegisterPage />
            </MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      );

      fireEvent.change(screen.getByLabelText(/Full name/i), { target: { value: "Officer Arjun" } });
      fireEvent.change(screen.getByLabelText(/Email address/i), { target: { value: "new.officer@trustgate.ai" } });

      const weakPass = ["Short", "1!"].join("");
      fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: weakPass } });
      fireEvent.change(screen.getByLabelText(/Confirm password/i), { target: { value: weakPass } });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Submit registration request/i }));
      });
      await waitFor(() => {
        expect(screen.getByText(/at least 12 characters/i)).toBeInTheDocument();
      });
      expect(signUpSpy).not.toHaveBeenCalled();

      const validComplex = ["Border", "Guard", "2026", "#!"].join("");
      fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: validComplex } });
      fireEvent.change(screen.getByLabelText(/Confirm password/i), { target: { value: validComplex } });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Submit registration request/i }));
      });

      await waitFor(() => {
        expect(signUpSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            email: "new.officer@trustgate.ai",
            password: validComplex,
          })
        );
      });
    });
  });

  describe("ResetPasswordPage OTP & recovery flows", () => {
    it("verifies 6-digit recovery OTP via verifyOtp before calling updateUser", async () => {
      const verifySpy = vi.spyOn(supabase.auth, "verifyOtp").mockResolvedValueOnce({
        data: { user: { id: "u1" } as any, session: { access_token: "tok" } as any },
        error: null,
      });
      const updateSpy = vi.spyOn(supabase.auth, "updateUser").mockResolvedValueOnce({
        data: { user: { id: "u1" } as any },
        error: null,
      });

      render(
        <ThemeProvider>
          <MemoryRouter initialEntries={["/reset-password?email=officer@trustgate.ai&otp=654321"]}>
            <ResetPasswordPage />
          </MemoryRouter>
        </ThemeProvider>
      );

      const strongInput = ["Rotate", "Pass", "2026", "@$"].join("");
      fireEvent.change(screen.getByLabelText(/^New password$/i), { target: { value: strongInput } });
      fireEvent.change(screen.getByLabelText(/^Confirm new password$/i), { target: { value: strongInput } });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Reset password/i }));
      });

      await waitFor(() => {
        expect(screen.getByText(/Password successfully updated/i)).toBeInTheDocument();
      });
      expect(verifySpy).toHaveBeenCalledWith({
        email: "officer@trustgate.ai",
        token: "654321",
        type: "recovery",
      });
      expect(updateSpy).toHaveBeenCalledWith({ password: strongInput });
    });
  });

  describe("SettingsPage direct Supabase password update", () => {
    it("calls supabase.auth.updateUser when 12-char password complexity passes", async () => {
      const validTok = makeSyntheticJwt({ sub: "u-set", exp: Math.floor(Date.now() / 1000) + 3600 });
      vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
        data: { session: { access_token: validTok } as any },
        error: null,
      });
      vi.spyOn(supabase.auth, "getUser").mockResolvedValue({
        data: { user: { id: "u-set", email: "officer@trustgate.ai", user_metadata: {} } as any },
        error: null,
      });
      vi.spyOn(supabase, "rpc").mockResolvedValue({ data: "officer", error: null } as any);
      vi.spyOn(supabase, "from").mockImplementation(() =>
        makeChain({
          data: { display_name: "Officer", badge_id: "FO-8921", status: "approved" },
          error: null,
        })
      );
      const updateUserSpy = vi.spyOn(supabase.auth, "updateUser").mockResolvedValue({
        data: { user: { id: "u-set" } as any },
        error: null,
      });

      render(
        <ThemeProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={["/settings"]}>
              <SettingsPage />
            </MemoryRouter>
          </AuthProvider>
        </ThemeProvider>
      );

      await waitFor(() => {
        expect(useAuthStore.getState().isAuthenticated).toBe(true);
      });

      fireEvent.click(screen.getByRole("button", { name: /^Security$/i }));

      const validComplex = ["Settings", "Gate", "2026", "$%"].join("");
      fireEvent.change(screen.getByLabelText(/^New Password$/i), { target: { value: validComplex } });
      fireEvent.change(screen.getByLabelText(/^Confirm New Password$/i), { target: { value: validComplex } });
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /Update Password/i }));
      });

      await waitFor(() => {
        expect(updateUserSpy).toHaveBeenCalledWith({ password: validComplex });
      });
      expect(screen.getByText(/Password updated successfully/i)).toBeInTheDocument();
    });
  });

  describe("authRequests.ts subscribeToAccessRequests()", () => {
    it("subscribes to member_access_requests via Supabase channel and cleans up with removeChannel", () => {
      const cb = vi.fn();
      const removeSpy = vi.spyOn(supabase, "removeChannel");
      const channelSpy = vi.spyOn(supabase, "channel");

      const cleanup = subscribeToAccessRequests(cb);
      expect(channelSpy).toHaveBeenCalled();
      cleanup();
      expect(removeSpy).toHaveBeenCalled();
    });

    it("rejects offline credential bypass in AuthProvider.login() and honors rememberMe ephemeral storage", async () => {
      let capturedAuth: ReturnType<typeof useAuth> | null = null;
      function Harness() {
        capturedAuth = useAuth();
        return null;
      }

      render(
        <ThemeProvider>
          <AuthProvider>
            <Harness />
          </AuthProvider>
        </ThemeProvider>
      );

      await waitFor(() => {
        expect(useAuthStore.getState().loading).toBe(false);
      });
      expect(useAuthStore.getState().isAuthenticated).toBe(false);

      Object.defineProperty(navigator, "onLine", { value: false, configurable: true });

      await expect(
        capturedAuth!.login("live.officer@trustgate.internal", "any-wrong-pass", false)
      ).rejects.toThrow(/Network unavailable for live Supabase sign-in/i);
      expect(useAuthStore.getState().isAuthenticated).toBe(false);

      localStorage.setItem("trustgate-sb-auth", "stale-token");
      setAuthPersistencePreference(false);
      expect(sessionStorage.getItem("tg_ephemeral_session")).toBe("1");
      expect(localStorage.getItem("trustgate-sb-auth")).toBeNull();
      clearAdaptiveAuthStorage();
      expect(sessionStorage.getItem("tg_ephemeral_session")).toBeNull();
    });

    it("checkRequestStatus refuses localStorage approval fallback during online sessions", async () => {
      localStorage.setItem(
        "tg_access_req_AUTH-SPOOF-9999",
        JSON.stringify({
          id: "spoof-1",
          process_id: "AUTH-SPOOF-9999",
          status: "approved",
          email: "pending@trustgate.ai",
        })
      );

      const res = await checkRequestStatus("AUTH-SPOOF-9999");
      expect(res).toBeNull();
    });
  });
});
