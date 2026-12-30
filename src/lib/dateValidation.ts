export type DateValidationStatus = "VALID" | "INVALID" | "MISSING" | "AMBIGUOUS";
export type DateFieldKind = "DATE_OF_BIRTH" | "EXPIRY_DATE" | "ISSUE_DATE" | "GENERIC";

export interface ValidatedDateResult {
  rawValue: string | null;
  normalizedValue: string | null;
  status: DateValidationStatus;
  reason: string | null;
  displayValue: string;
}

const MONTHS: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  if (year < 1900 || year > 2150) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function formatIso(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function checkPlausibility(
  year: number,
  month: number,
  day: number,
  field: DateFieldKind,
  rawValue: string
): ValidatedDateResult {
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const iso = formatIso(year, month, day);
  const dt = Date.UTC(year, month - 1, day);
  const todayUtc = Date.UTC(currentYear, now.getUTCMonth(), now.getUTCDate());

  if (!isValidCalendarDate(year, month, day)) {
    return {
      rawValue,
      normalizedValue: null,
      status: "INVALID",
      reason: "Invalid calendar date (day, month, or year out of valid range).",
      displayValue: "Unable to validate",
    };
  }

  if (field === "DATE_OF_BIRTH") {
    if (dt > todayUtc) {
      return {
        rawValue,
        normalizedValue: null,
        status: "INVALID",
        reason: "Date of birth cannot be in the future.",
        displayValue: "Unable to validate",
      };
    }
    if (year < currentYear - 130) {
      return {
        rawValue,
        normalizedValue: null,
        status: "INVALID",
        reason: "Date of birth exceeds plausible human lifespan range.",
        displayValue: "Unable to validate",
      };
    }
  } else if (field === "ISSUE_DATE") {
    if (dt > todayUtc + 86_400_000) {
      return {
        rawValue,
        normalizedValue: null,
        status: "INVALID",
        reason: "Issue date cannot be in the future.",
        displayValue: "Unable to validate",
      };
    }
    if (year < 1940) {
      return {
        rawValue,
        normalizedValue: null,
        status: "INVALID",
        reason: "Issue date is outside plausible modern document range.",
        displayValue: "Unable to validate",
      };
    }
  } else if (field === "EXPIRY_DATE") {
    if (year < 1950 || year > currentYear + 50) {
      return {
        rawValue,
        normalizedValue: null,
        status: "INVALID",
        reason: "Expiry date is outside plausible validity range.",
        displayValue: "Unable to validate",
      };
    }
  }

  return {
    rawValue,
    normalizedValue: iso,
    status: "VALID",
    reason: null,
    displayValue: iso,
  };
}

/**
 * Validates and normalizes an already-extracted date string without inventing or correcting digits.
 * Rejects impossible calendar dates (e.g. "8102-90-02", "2026-02-30") and marks them INVALID.
 */
export function validateDocumentDate(
  input: string | null | undefined,
  field: DateFieldKind = "GENERIC"
): ValidatedDateResult {
  const raw = typeof input === "string" ? input.trim() : "";
  if (!raw || raw === "—") {
    return {
      rawValue: null,
      normalizedValue: null,
      status: "MISSING",
      reason: "Date not extracted.",
      displayValue: "—",
    };
  }

  // Exact ISO YYYY-MM-DD or YYYY/MM/DD
  const iso = raw.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    return checkPlausibility(y, m, d, field, raw);
  }

  // DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY (standard ICAO / Indian documents)
  const dmy = raw.match(/^(\d{1,2})[\/\-\.\s](\d{1,2})[\/\-\.\s](\d{4})$/);
  if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    const y = Number(dmy[3]);
    return checkPlausibility(y, m, d, field, raw);
  }

  // Year-only values (e.g. Aadhaar Year of Birth: 1994)
  if (field === "DATE_OF_BIRTH" && /^\d{4}$/.test(raw)) {
    const y = Number(raw);
    const currentYear = new Date().getUTCFullYear();
    if (y >= 1900 && y <= currentYear && y >= currentYear - 130) {
      return {
        rawValue: raw,
        normalizedValue: String(y),
        status: "VALID",
        reason: "Year of birth only (day and month not printed on credential).",
        displayValue: `${y} (Year only)`,
      };
    }
    return {
      rawValue: raw,
      normalizedValue: null,
      status: "INVALID",
      reason: "Year of birth outside plausible range.",
      displayValue: "Unable to validate",
    };
  }

  // MMM DD, YYYY
  const mdy = raw.match(
    /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})[,\s]+(\d{4})$/i
  );
  if (mdy) {
    const m = MONTHS[mdy[1].toUpperCase().slice(0, 3)];
    const d = Number(mdy[2]);
    const y = Number(mdy[3]);
    if (m) return checkPlausibility(y, m, d, field, raw);
  }

  // DD MMM YYYY
  const ddmmmyyyy = raw.match(
    /^(\d{1,2})\s*(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s*(\d{4})$/i
  );
  if (ddmmmyyyy) {
    const d = Number(ddmmmyyyy[1]);
    const m = MONTHS[ddmmmyyyy[2].toUpperCase().slice(0, 3)];
    const y = Number(ddmmmyyyy[3]);
    if (m) return checkPlausibility(y, m, d, field, raw);
  }

  return {
    rawValue: raw,
    normalizedValue: null,
    status: "INVALID",
    reason: "Invalid or ambiguous OCR date format.",
    displayValue: "Unable to validate",
  };
}

/**
 * Extracts and strictly validates a calendar date from an OCR text line.
 * Never returns impossible or corrupted dates such as "8102-90-02".
 */
export function parseStrictDate(
  text: string,
  field: DateFieldKind = "GENERIC"
): string | null {
  if (!text) return null;

  const iso = text.match(/(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
  if (iso) {
    const v = checkPlausibility(Number(iso[1]), Number(iso[2]), Number(iso[3]), field, iso[0]);
    if (v.status === "VALID") return v.normalizedValue;
  }

  const dmy = text.match(/(\d{1,2})[\/\-\.\s](\d{1,2})[\/\-\.\s](\d{4})/);
  if (dmy) {
    const v = checkPlausibility(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]), field, dmy[0]);
    if (v.status === "VALID") return v.normalizedValue;
  }

  // OCR noise where slash is misread as a digit near DOB label (still strictly validated!)
  const dobNoise = text.match(
    /(?:DOB|Birth|Date\s+of\s+Birth)[:\s]*(\d{2})[0-9/\-\.]?(\d{2})[0-9/\-\.]?(\d{4})/i
  );
  if (dobNoise) {
    const v = checkPlausibility(
      Number(dobNoise[3]),
      Number(dobNoise[2]),
      Number(dobNoise[1]),
      field,
      dobNoise[0]
    );
    if (v.status === "VALID") return v.normalizedValue;
  }

  if (/DOB|Birth/i.test(text)) {
    const eight = text.match(/\b(\d{2})(\d{2})(\d{4})\b/);
    if (eight) {
      const v = checkPlausibility(
        Number(eight[3]),
        Number(eight[2]),
        Number(eight[1]),
        field,
        eight[0]
      );
      if (v.status === "VALID") return v.normalizedValue;
    }
    const yob = text.match(/(?:Year\s+of\s+Birth|Birth\s*Year)[:\s]*(\d{4})/i);
    if (yob) {
      const v = validateDocumentDate(yob[1], "DATE_OF_BIRTH");
      if (v.status === "VALID") return v.normalizedValue;
    }
  }

  const mdy = text.match(
    /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})[,\s]+(\d{4})/i
  );
  if (mdy) {
    const m = MONTHS[mdy[1].toUpperCase().slice(0, 3)];
    if (m) {
      const v = checkPlausibility(Number(mdy[3]), m, Number(mdy[2]), field, mdy[0]);
      if (v.status === "VALID") return v.normalizedValue;
    }
  }

  const ddmmmyyyy = text.match(
    /(\d{1,2})\s*(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s*(\d{4})/i
  );
  if (ddmmmyyyy) {
    const m = MONTHS[ddmmmyyyy[2].toUpperCase().slice(0, 3)];
    if (m) {
      const v = checkPlausibility(
        Number(ddmmmyyyy[3]),
        m,
        Number(ddmmmyyyy[1]),
        field,
        ddmmmyyyy[0]
      );
      if (v.status === "VALID") return v.normalizedValue;
    }
  }

  return null;
}
