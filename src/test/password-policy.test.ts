import { describe, it, expect } from "vitest";
import {
  PASSWORD_MIN_LENGTH,
  PASSWORD_REQUIREMENTS_HINT,
  validatePasswordPolicy,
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
});
