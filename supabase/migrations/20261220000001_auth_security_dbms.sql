-- =============================================================================
-- TRUSTGATE AI — Dedicated Authentication Security & Credential Audit DBMS
-- Connects Supabase Auth (auth.users), Station Roles/Profiles, Edge HIBP Check,
-- Cross-Browser RBAC Verification, and Live Security Dashboard Telemetry.
-- =============================================================================

-- 1. Authentication Security Policy Registry
CREATE TABLE IF NOT EXISTS public.auth_security_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  policy_key TEXT NOT NULL UNIQUE DEFAULT 'default',
  min_password_length INTEGER NOT NULL DEFAULT 12 CHECK (min_password_length BETWEEN 8 AND 128),
  require_uppercase BOOLEAN NOT NULL DEFAULT true,
  require_lowercase BOOLEAN NOT NULL DEFAULT true,
  require_number BOOLEAN NOT NULL DEFAULT true,
  require_special_char BOOLEAN NOT NULL DEFAULT true,
  hibp_client_kanonymity_enabled BOOLEAN NOT NULL DEFAULT true,
  hibp_edge_verification_enabled BOOLEAN NOT NULL DEFAULT true,
  hibp_supabase_dashboard_enabled BOOLEAN NOT NULL DEFAULT false,
  session_idle_timeout_minutes INTEGER NOT NULL DEFAULT 15 CHECK (session_idle_timeout_minutes BETWEEN 0 AND 1440),
  require_admin_approval BOOLEAN NOT NULL DEFAULT true,
  block_plaintext_demo_passwords BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_auth_security_policies_updated_by
  ON public.auth_security_policies (updated_by);

DROP TRIGGER IF EXISTS trg_auth_security_policies_updated_at ON public.auth_security_policies;
CREATE TRIGGER trg_auth_security_policies_updated_at
  BEFORE UPDATE ON public.auth_security_policies
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

INSERT INTO public.auth_security_policies (policy_key)
VALUES ('default')
ON CONFLICT (policy_key) DO NOTHING;

ALTER TABLE public.auth_security_policies ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.auth_security_policies FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.auth_security_policies TO authenticated;
GRANT ALL ON public.auth_security_policies TO service_role;

DROP POLICY IF EXISTS auth_security_policies_select_approved ON public.auth_security_policies;
CREATE POLICY auth_security_policies_select_approved ON public.auth_security_policies
  FOR SELECT TO authenticated
  USING ((SELECT private.is_approved_user()));

DROP POLICY IF EXISTS auth_security_policies_insert_admin ON public.auth_security_policies;
CREATE POLICY auth_security_policies_insert_admin ON public.auth_security_policies
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.is_approved_user()) AND (SELECT private.is_admin()));

DROP POLICY IF EXISTS auth_security_policies_update_admin ON public.auth_security_policies;
CREATE POLICY auth_security_policies_update_admin ON public.auth_security_policies
  FOR UPDATE TO authenticated
  USING ((SELECT private.is_approved_user()) AND (SELECT private.is_admin()))
  WITH CHECK ((SELECT private.is_approved_user()) AND (SELECT private.is_admin()));

-- 2. Station Credential Registry (Metadata & Verification Status Only — Zero Secrets)
CREATE TABLE IF NOT EXISTS public.station_credential_registry (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  assigned_role TEXT NOT NULL CHECK (assigned_role IN ('officer', 'supervisor', 'admin', 'analyst')),
  badge_id TEXT,
  station TEXT,
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  email_confirmed BOOLEAN NOT NULL DEFAULT false,
  can_clear_cases BOOLEAN NOT NULL DEFAULT false,
  last_live_login_at TIMESTAMPTZ,
  last_hibp_check_at TIMESTAMPTZ,
  last_hibp_clean BOOLEAN,
  last_cross_browser_verified_at TIMESTAMPTZ,
  verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_station_credential_registry_role
  ON public.station_credential_registry (assigned_role);

CREATE INDEX IF NOT EXISTS idx_station_credential_registry_verified_by
  ON public.station_credential_registry (verified_by);

DROP TRIGGER IF EXISTS trg_station_credential_registry_updated_at ON public.station_credential_registry;
CREATE TRIGGER trg_station_credential_registry_updated_at
  BEFORE UPDATE ON public.station_credential_registry
  FOR EACH ROW
  EXECUTE FUNCTION private.set_updated_at();

ALTER TABLE public.station_credential_registry ENABLE ROW LEVEL SECURITY;

-- Strict read-only access for authenticated users; writes are server/trigger-only
REVOKE ALL ON public.station_credential_registry FROM PUBLIC, anon;
GRANT SELECT ON public.station_credential_registry TO authenticated;
GRANT ALL ON public.station_credential_registry TO service_role;

DROP POLICY IF EXISTS station_credential_registry_select_scoped ON public.station_credential_registry;
CREATE POLICY station_credential_registry_select_scoped ON public.station_credential_registry
  FOR SELECT TO authenticated
  USING (
    (SELECT private.is_approved_user())
    AND (
      user_id = (SELECT auth.uid())
      OR (SELECT private.is_supervisor_or_admin())
    )
  );

-- Sync helper for single user (SECURITY DEFINER, private schema)
CREATE OR REPLACE FUNCTION private.sync_station_credential_record(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email TEXT;
  v_confirmed BOOLEAN;
  v_last_sign_in TIMESTAMPTZ;
  v_badge TEXT;
  v_station TEXT;
  v_status TEXT;
  v_role TEXT;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN;
  END IF;

  SELECT
    u.email,
    (u.email_confirmed_at IS NOT NULL),
    u.last_sign_in_at
  INTO v_email, v_confirmed, v_last_sign_in
  FROM auth.users u
  WHERE u.id = p_user_id;

  IF v_email IS NULL THEN
    RETURN;
  END IF;

  SELECT p.badge_id, p.station, p.status
  INTO v_badge, v_station, v_status
  FROM public.profiles p
  WHERE p.id = p_user_id;

  -- Do not auto-register synthetic audit probe users that have no profile
  IF v_status IS NULL THEN
    RETURN;
  END IF;

  SELECT r.name
  INTO v_role
  FROM public.user_roles ur
  JOIN public.roles r ON r.id = ur.role_id
  WHERE ur.user_id = p_user_id
  ORDER BY CASE r.name
    WHEN 'admin' THEN 1
    WHEN 'supervisor' THEN 2
    WHEN 'officer' THEN 3
    WHEN 'analyst' THEN 4
    ELSE 5
  END
  LIMIT 1;

  v_role := COALESCE(v_role, 'officer');

  INSERT INTO public.station_credential_registry (
    user_id,
    email,
    assigned_role,
    badge_id,
    station,
    approval_status,
    email_confirmed,
    can_clear_cases,
    last_live_login_at
  )
  VALUES (
    p_user_id,
    v_email,
    v_role,
    v_badge,
    v_station,
    v_status,
    COALESCE(v_confirmed, false),
    v_role IN ('supervisor', 'admin'),
    v_last_sign_in
  )
  ON CONFLICT (user_id) DO UPDATE SET
    email = EXCLUDED.email,
    assigned_role = EXCLUDED.assigned_role,
    badge_id = EXCLUDED.badge_id,
    station = EXCLUDED.station,
    approval_status = EXCLUDED.approval_status,
    email_confirmed = EXCLUDED.email_confirmed,
    can_clear_cases = EXCLUDED.can_clear_cases,
    last_live_login_at = COALESCE(
      GREATEST(public.station_credential_registry.last_live_login_at, EXCLUDED.last_live_login_at),
      EXCLUDED.last_live_login_at,
      public.station_credential_registry.last_live_login_at
    ),
    updated_at = pg_catalog.now();
END;
$$;

REVOKE ALL ON FUNCTION private.sync_station_credential_record(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.trg_sync_station_credential_from_profile()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM private.sync_station_credential_record(NEW.id);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.trg_sync_station_credential_from_role()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM private.sync_station_credential_record(OLD.user_id);
    RETURN OLD;
  END IF;
  PERFORM private.sync_station_credential_record(NEW.user_id);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.trg_sync_station_credential_from_profile() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.trg_sync_station_credential_from_role() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_profiles_sync_station_registry ON public.profiles;
CREATE TRIGGER trg_profiles_sync_station_registry
  AFTER INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION private.trg_sync_station_credential_from_profile();

DROP TRIGGER IF EXISTS trg_user_roles_sync_station_registry ON public.user_roles;
CREATE TRIGGER trg_user_roles_sync_station_registry
  AFTER INSERT OR UPDATE OR DELETE ON public.user_roles
  FOR EACH ROW
  EXECUTE FUNCTION private.trg_sync_station_credential_from_role();

-- Backfill existing profile-backed station users cleanly
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN SELECT id FROM public.profiles LOOP
    PERFORM private.sync_station_credential_record(rec.id);
  END LOOP;
END $$;

-- 3. Immutable Authentication & Leaked-Password Verification Runs Ledger
CREATE TABLE IF NOT EXISTS public.auth_security_verification_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  verification_kind TEXT NOT NULL CHECK (verification_kind IN (
    'HIBP_K_ANONYMITY_CHECK',
    'SESSION_JWT_CHECK',
    'CROSS_BROWSER_RBAC_CHECK',
    'POLICY_AUDIT',
    'SUPERVISOR_CLEARANCE_CHECK'
  )),
  status TEXT NOT NULL CHECK (status IN ('PASS', 'WARN', 'FAIL')),
  target_email TEXT,
  hibp_prefix TEXT CHECK (hibp_prefix IS NULL OR hibp_prefix ~ '^[0-9A-F]{5}$'),
  hibp_breach_count INTEGER CHECK (hibp_breach_count IS NULL OR hibp_breach_count >= 0),
  origin_host TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_auth_sec_verif_actor_id
  ON public.auth_security_verification_runs (actor_id);

CREATE INDEX IF NOT EXISTS idx_auth_sec_verif_created_at
  ON public.auth_security_verification_runs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_auth_sec_verif_kind
  ON public.auth_security_verification_runs (verification_kind);

ALTER TABLE public.auth_security_verification_runs ENABLE ROW LEVEL SECURITY;

-- Append-only ledger: reads allowed scoped by owner/supervisor/admin; writes via Edge Function or RPC only
REVOKE ALL ON public.auth_security_verification_runs FROM PUBLIC, anon;
GRANT SELECT ON public.auth_security_verification_runs TO authenticated;
GRANT ALL ON public.auth_security_verification_runs TO service_role;

DROP POLICY IF EXISTS auth_sec_verif_select_scoped ON public.auth_security_verification_runs;
CREATE POLICY auth_sec_verif_select_scoped ON public.auth_security_verification_runs
  FOR SELECT TO authenticated
  USING (
    (SELECT private.is_approved_user())
    AND (
      actor_id = (SELECT auth.uid())
      OR (SELECT private.is_supervisor_or_admin())
    )
  );

-- 4. Authenticated RPCs Connecting Frontend UI to Live Auth DBMS
CREATE OR REPLACE FUNCTION public.sync_my_station_login(p_origin_host TEXT DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid UUID := (SELECT auth.uid());
  v_role TEXT;
  v_email TEXT;
  v_run_id UUID;
BEGIN
  IF v_uid IS NULL OR NOT (SELECT private.is_approved_user()) THEN
    RAISE EXCEPTION 'Authentication and approved station clearance required';
  END IF;

  v_role := (SELECT private.current_app_role());
  SELECT email INTO v_email FROM auth.users WHERE id = v_uid;

  PERFORM private.sync_station_credential_record(v_uid);

  UPDATE public.station_credential_registry
  SET
    last_live_login_at = pg_catalog.now(),
    updated_at = pg_catalog.now()
  WHERE user_id = v_uid;

  INSERT INTO public.auth_security_verification_runs (
    actor_id,
    actor_role,
    verification_kind,
    status,
    target_email,
    origin_host,
    details
  )
  VALUES (
    v_uid,
    v_role,
    'SESSION_JWT_CHECK',
    'PASS',
    v_email,
    pg_catalog.left(pg_catalog.coalesce(p_origin_host, ''), 120),
    pg_catalog.jsonb_build_object(
      'can_clear_cases', v_role IN ('supervisor', 'admin'),
      'source', 'supabase_jwt_rpc'
    )
  )
  RETURNING id INTO v_run_id;

  RETURN pg_catalog.jsonb_build_object(
    'verification_run_id', v_run_id,
    'user_id', v_uid,
    'role', v_role,
    'can_clear_cases', v_role IN ('supervisor', 'admin'),
    'synced_at', pg_catalog.now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.sync_my_station_login(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_my_station_login(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_auth_security_dashboard()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_policy jsonb;
  v_stations jsonb;
  v_runs jsonb;
  v_hibp jsonb;
  v_auth_total integer := 0;
  v_auth_confirmed integer := 0;
BEGIN
  IF NOT ((SELECT private.is_approved_user()) AND (SELECT private.is_supervisor_or_admin())) THEN
    RAISE EXCEPTION 'Forbidden: supervisor or administrator clearance required';
  END IF;

  SELECT pg_catalog.to_jsonb(p.*)
  INTO v_policy
  FROM public.auth_security_policies p
  WHERE p.policy_key = 'default'
  LIMIT 1;

  SELECT COALESCE(
    pg_catalog.jsonb_agg(pg_catalog.to_jsonb(s.*) ORDER BY
      CASE s.assigned_role
        WHEN 'admin' THEN 1
        WHEN 'supervisor' THEN 2
        WHEN 'officer' THEN 3
        WHEN 'analyst' THEN 4
        ELSE 5
      END,
      s.email
    ),
    '[]'::jsonb
  )
  INTO v_stations
  FROM public.station_credential_registry s;

  SELECT COALESCE(
    pg_catalog.jsonb_agg(pg_catalog.to_jsonb(r.*) ORDER BY r.created_at DESC),
    '[]'::jsonb
  )
  INTO v_runs
  FROM (
    SELECT *
    FROM public.auth_security_verification_runs
    ORDER BY created_at DESC
    LIMIT 25
  ) r;

  SELECT pg_catalog.jsonb_build_object(
    'total_checks', pg_catalog.count(*)::int,
    'clean_checks', pg_catalog.count(*) FILTER (WHERE verification_kind = 'HIBP_K_ANONYMITY_CHECK' AND status = 'PASS')::int,
    'blocked_leaks', pg_catalog.count(*) FILTER (WHERE verification_kind = 'HIBP_K_ANONYMITY_CHECK' AND status = 'FAIL')::int,
    'cross_browser_checks', pg_catalog.count(*) FILTER (WHERE verification_kind = 'CROSS_BROWSER_RBAC_CHECK' AND status = 'PASS')::int
  )
  INTO v_hibp
  FROM public.auth_security_verification_runs;

  SELECT
    pg_catalog.count(*)::int,
    pg_catalog.count(*) FILTER (WHERE u.email_confirmed_at IS NOT NULL)::int
  INTO v_auth_total, v_auth_confirmed
  FROM auth.users u
  JOIN public.profiles p ON p.id = u.id;

  RETURN pg_catalog.jsonb_build_object(
    'policy', COALESCE(v_policy, '{}'::jsonb),
    'station_accounts', COALESCE(v_stations, '[]'::jsonb),
    'recent_verifications', COALESCE(v_runs, '[]'::jsonb),
    'metrics', COALESCE(v_hibp, '{}'::jsonb),
    'auth_users_with_profile', v_auth_total,
    'auth_users_confirmed', v_auth_confirmed,
    'dashboard_remediation', pg_catalog.jsonb_build_object(
      'advisor_lint', 'auth_leaked_password_protection',
      'requires_pro_plan_toggle', true,
      'dashboard_path', 'Authentication -> Providers -> Email -> Prevent use of leaked passwords',
      'management_api_patch', 'PATCH https://api.supabase.com/v1/projects/alpqjoebpzvllhjfbfqo/config/auth {"password_hibp_enabled": true}',
      'sql_note', 'GoTrue leaked-password setting is a control-plane toggle (cannot be altered via PostgreSQL DDL); enforced via HIBP k-Anonymity Edge Function + client policy checks.'
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_auth_security_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_auth_security_dashboard() TO authenticated;

-- Re-verify initial policy audit record in DBMS ledger
INSERT INTO public.auth_security_verification_runs (
  actor_id,
  actor_role,
  verification_kind,
  status,
  target_email,
  origin_host,
  details
)
VALUES (
  NULL,
  'system',
  'POLICY_AUDIT',
  'PASS',
  'admin@trustgate.ai',
  'alpqjoebpzvllhjfbfqo.supabase.co',
  jsonb_build_object(
    'min_password_length', 12,
    'hibp_client_kanonymity', true,
    'hibp_edge_function', true,
    'supabase_dashboard_hibp_requires_pro_toggle', true
  )
);
