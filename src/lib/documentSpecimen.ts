/**
 * TRUSTGATE AI — Document Specimen & Asset Resolution Engine
 * 
 * Provides fail-safe URL normalization, active session blob resolution,
 * and direct storage endpoint routing.
 * 
 * STRICT COMPLIANCE POLICY:
 * NO synthetic / Canva / mock SVG graphics are generated or rendered.
 * ONLY authentic uploaded travel documents and live physical camera
 * frames are accepted.
 */

/**
 * Resolves a safe, non-public URL or storage reference for an authentic document or biometric record.
 * Private Supabase Storage keys should be resolved via `fetchSecureBlobUrl(bucket, key)` (signed/authenticated download).
 */
export function resolveCleanDocumentUrl(
  storageUrl?: string | null,
  storageKey?: string | null
): string | null {
  if (storageUrl && storageUrl.trim().length > 0) {
    const trimmed = storageUrl.trim();

    if (trimmed.startsWith("data:image/")) {
      return trimmed;
    }

    if (trimmed.startsWith("blob:")) {
      if (
        typeof window !== "undefined" &&
        !trimmed.startsWith(`blob:${window.location.origin}`)
      ) {
        return null;
      }
      return trimmed;
    }

    if (trimmed.startsWith("/specimens/")) {
      return trimmed;
    }

    // Legacy decommissioned InsForge URLs cannot be fetched anonymously; caller uses storageKey via fetchSecureBlobUrl
    if (trimmed.includes(".insforge.app/api/storage/buckets/")) {
      return null;
    }

    if (trimmed.startsWith("https://") || trimmed.startsWith("http://") || trimmed.startsWith("supabase://storage/")) {
      return trimmed;
    }
  }

  if (storageKey && storageKey.trim().length > 0) {
    const cleanKey = storageKey.trim().replace(/^\/+/, "");
    return `supabase://storage/screening-documents/${cleanKey}`;
  }

  return null;
}

/**
 * Permanently disabled: Zero simulated / Canva SVG images allowed.
 * Returns empty string to guarantee authentic document presentation only.
 */
export function getPassportSpecimenSvg(
  _caseCode?: string,
  _name?: string,
  _docNum?: string,
  _country?: string,
  _isTampered?: boolean
): string {
  return "";
}

/**
 * Permanently disabled: Zero simulated / Canva SVG images allowed.
 * Returns empty string to guarantee authentic document presentation only.
 */
export function getVisaSpecimenSvg(
  _caseCode?: string,
  _name?: string,
  _visaNum?: string
): string {
  return "";
}

/**
 * Permanently disabled: Zero simulated / Canva SVG images allowed.
 * Returns empty string to guarantee authentic traveler biometric presentation only.
 */
export function getBiometricPortraitSpecimenSvg(
  _name?: string,
  _similarity?: number,
  _isMatch?: boolean
): string {
  return "";
}
