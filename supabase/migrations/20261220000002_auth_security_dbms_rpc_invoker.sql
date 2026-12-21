-- =============================================================================
-- Migration 000002 (2026-12-20): Move SECURITY DEFINER auth DBMS helpers into
-- private schema and expose SECURITY INVOKER wrappers on public schema so zero
-- SECURITY DEFINER functions are exposed directly to PostgREST.
-- =============================================================================

CREATE OR REPLACE FUNCTION private.sync_my_station_login(p_origin_host TEXT DEFAULT NULL)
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

REVOKE ALL ON FUNCTION private.sync_my_station_login(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.sync_my_station_login(TEXT) TO authenticated;

DROP FUNCTION IF EXISTS public.sync_my_station_login(TEXT);
CREATE FUNCTION public.sync_my_station_login(p_origin_host TEXT DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.sync_my_station_login(p_origin_host);
$$;

REVOKE ALL ON FUNCTION public.sync_my_station_login(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_my_station_login(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION private.get_auth_security_dashboard()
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

  SELECT pg_catalog.coalesce(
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

  SELECT pg_catalog.coalesce(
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
    'policy', pg_catalog.coalesce(v_policy, '{}'::jsonb),
    'station_accounts', pg_catalog.coalesce(v_stations, '[]'::jsonb),
    'recent_verifications', pg_catalog.coalesce(v_runs, '[]'::jsonb),
    'metrics', pg_catalog.coalesce(v_hibp, '{}'::jsonb),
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

REVOKE ALL ON FUNCTION private.get_auth_security_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_auth_security_dashboard() TO authenticated;

DROP FUNCTION IF EXISTS public.get_auth_security_dashboard();
CREATE FUNCTION public.get_auth_security_dashboard()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.get_auth_security_dashboard();
$$;

REVOKE ALL ON FUNCTION public.get_auth_security_dashboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_auth_security_dashboard() TO authenticated;
