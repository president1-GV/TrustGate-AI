import { describe, it, expect, vi } from "vitest";
import {
  PASSWORD_MIN_LENGTH,
  PASSWORD_REQUIREMENTS_HINT,
  LEAKED_PASSWORD_ERROR,
  validatePasswordPolicy,
  validatePasswordNotLeaked,
  passwordPolicySchema,
} from "@/lib/passwordPolicy";

describe("Password Policy Enforcement (src/lib/passwordPolicy.ts)", () => {
  it("enforces PASSWORD_MIN_LENGTH === 12 and exposes descriptive requirements hint", () => {
    expect(PASSWORD_MIN_LENGTH).toBe(12);
    expect(PASSWORD_REQUIREMENTS_HINT).toContain("12");
    expect(PASSWORD_REQUIREMENTS_HINT.toLowerCase()).toContain("uppercase");
    expect(PASSWORD_REQUIREMENTS_HINT.toLowerCase()).toContain("lowercase");
    expect(PASSWORD_REQUIREMENTS_HINT.toLowerCase()).toContain("number");
    expect(PASSWORD_REQUIREMENTS_HINT.toLowerCase()).toContain("special");
  });

  it("rejects inputs shorter than 12 characters even when all character classes are present", () => {
    const shortCandidate = ["Abc", "123", "!", "xyzw"].join("");
    expect(shortCandidate.length).toBe(11);
    expect(validatePasswordPolicy(shortCandidate)).toBe(
      "Password must be at least 12 characters"
    );
  });

  it("rejects inputs missing an uppercase letter", () => {
    const noUpper = ["border", "guard", "2026", "!"].join("");
    expect(validatePasswordPolicy(noUpper)).toBe(
      "Password must include at least one uppercase letter"
    );
  });

  it("rejects inputs missing a lowercase letter", () => {
    const noLower = ["BORDER", "GUARD", "2026", "!"].join("");
    expect(validatePasswordPolicy(noLower)).toBe(
      "Password must include at least one lowercase letter"
    );
  });

  it("rejects inputs missing a numeric digit", () => {
    const noDigit = ["Border", "Guard", "Secure", "!"].join("");
    expect(validatePasswordPolicy(noDigit)).toBe(
      "Password must include at least one number"
    );
  });

  it("rejects inputs missing a special character", () => {
    const noSpecial = ["Border", "Guard", "2026", "9"].join("");
    expect(validatePasswordPolicy(noSpecial)).toBe(
      "Password must include at least one special character"
    );
  });

  it("accepts valid complex inputs of at least 12 characters", () => {
    const validInput = ["Border", "Guard", "2026", "!#"].join("");
    expect(validInput.length).toBeGreaterThanOrEqual(12);
    expect(validatePasswordPolicy(validInput)).toBeNull();
  });

  it("passwordPolicySchema validates and reports policy errors via Zod", () => {
    const invalidRes = passwordPolicySchema.safeParse("short");
    expect(invalidRes.success).toBe(false);
    if (!invalidRes.success) {
      expect(invalidRes.error.issues[0].message).toContain("12");
    }

    const noSpecRes = passwordPolicySchema.safeParse("BorderGuard2026");
    expect(noSpecRes.success).toBe(false);
    if (!noSpecRes.success) {
      expect(noSpecRes.error.issues[0].message).toMatch(/special character/i);
    }

    const validInput = ["Trust", "Gate", "9021", "$@"].join("");
    const validRes = passwordPolicySchema.safeParse(validInput);
    expect(validRes.success).toBe(true);
  });

  describe("validatePasswordNotLeaked (HIBP k-Anonymity)", () => {
    async function computeSha1HexUpper(input: string): Promise<string> {
      const digest = await globalThis.crypto.subtle.digest(
        "SHA-1",
        new TextEncoder().encode(input)
      );
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
        .toUpperCase();
    }

    it("skips external lookup by default under Vitest test mode", async () => {
      const fetchMock = vi.fn();
      const candidate = ["Border", "Guard", "2026", "!#"].join("");
      const err = await validatePasswordNotLeaked(candidate, {
        fetchImpl: fetchMock as unknown as typeof fetch,
      });
      expect(err).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("transmits only the 5-character uppercase SHA-1 prefix and rejects matching breached suffixes", async () => {
      const candidate = ["Leaked", "Sample", "2026", "!#"].join("");
      const sha1 = await computeSha1HexUpper(candidate);
      const expectedPrefix = sha1.slice(0, 5);
      const expectedSuffix = sha1.slice(5);

      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          `00000000000000000000000000000000000:1\n${expectedSuffix}:42\n`,
          { status: 200 }
        )
      );

      const err = await validatePasswordNotLeaked(candidate, {
        skipExternalInTest: false,
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      expect(err).toBe(LEAKED_PASSWORD_ERROR);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [requestedUrl] = fetchMock.mock.calls[0];
      expect(requestedUrl).toBe(`https://api.pwnedpasswords.com/range/${expectedPrefix}`);
      expect(requestedUrl).not.toContain(expectedSuffix);
      expect(requestedUrl).not.toContain(candidate);
    });

    it("accepts passwords whose SHA-1 suffix is absent or zero-count padded", async () => {
      const candidate = ["Unique", "Station", "2026", "!#"].join("");
      const sha1 = await computeSha1HexUpper(candidate);
      const expectedSuffix = sha1.slice(5);

      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          `${expectedSuffix}:0\nFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:19\n`,
          { status: 200 }
        )
      );

      const err = await validatePasswordNotLeaked(candidate, {
        skipExternalInTest: false,
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      expect(err).toBeNull();
    });

    it("fails open when HIBP API is unreachable, offline, or times out", async () => {
      const candidate = ["Offline", "Station", "2026", "!#"].join("");
      const failingFetch = vi.fn().mockRejectedValue(new Error("Network timeout"));

      const errNetwork = await validatePasswordNotLeaked(candidate, {
        skipExternalInTest: false,
        fetchImpl: failingFetch as unknown as typeof fetch,
      });
      expect(errNetwork).toBeNull();

      const http503Fetch = vi.fn().mockResolvedValue(
        new Response("Service Unavailable", { status: 503 })
      );
      const err503 = await validatePasswordNotLeaked(candidate, {
        skipExternalInTest: false,
        fetchImpl: http503Fetch as unknown as typeof fetch,
      });
      expect(err503).toBeNull();
    });
  });
});
