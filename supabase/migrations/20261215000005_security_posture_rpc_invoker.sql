-- Migration 000005: Switch public.get_security_posture_summary() to SECURITY INVOKER
-- delegating metadata inspection to private.security_posture_summary() so public schema
-- exposes zero SECURITY DEFINER functions to PostgREST.

CREATE OR REPLACE FUNCTION private.security_posture_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_total_tables integer := 0;
  v_rls_tables integer := 0;
  v_policy_count integer := 0;
  v_buckets jsonb := '[]'::jsonb;
  v_realtime jsonb := '[]'::jsonb;
BEGIN
  IF NOT ((select private.is_approved_user()) AND (select private.is_admin())) THEN
    RAISE EXCEPTION 'Forbidden: administrator access required';
  END IF;

  SELECT
    pg_catalog.count(*)::int,
    pg_catalog.count(*) FILTER (WHERE c.relrowsecurity)::int
  INTO v_total_tables, v_rls_tables
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relkind IN ('r', 'p');

  SELECT pg_catalog.count(*)::int
  INTO v_policy_count
  FROM pg_catalog.pg_policies p
  WHERE p.schemaname = 'public';

  SELECT pg_catalog.coalesce(
    pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('name', b.name, 'public', b.public) ORDER BY b.name),
    '[]'::jsonb
  )
  INTO v_buckets
  FROM storage.buckets b;

  SELECT pg_catalog.coalesce(
    pg_catalog.jsonb_agg(t.tablename ORDER BY t.tablename),
    '[]'::jsonb
  )
  INTO v_realtime
  FROM pg_catalog.pg_publication_tables t
  WHERE t.pubname = 'supabase_realtime';

  RETURN pg_catalog.jsonb_build_object(
    'total_public_tables', v_total_tables,
    'rls_enabled_tables', v_rls_tables,
    'policy_count', v_policy_count,
    'storage_buckets', v_buckets,
    'realtime_tables', v_realtime,
    'cases_count', (SELECT pg_catalog.count(*)::int FROM public.cases),
    'audit_logs_count', (SELECT pg_catalog.count(*)::int FROM public.audit_logs),
    'security_events_count', (SELECT pg_catalog.count(*)::int FROM public.security_events),
    'anchors_count', (SELECT pg_catalog.count(*)::int FROM public.blockchain_audit_anchors),
    'pending_requests_count', (SELECT pg_catalog.count(*)::int FROM public.member_access_requests WHERE status = 'pending'),
    'approved_profiles_count', (SELECT pg_catalog.count(*)::int FROM public.profiles WHERE status = 'approved'),
    'notifications_count', (SELECT pg_catalog.count(*)::int FROM public.notifications)
  );
END;
$$;

REVOKE ALL ON FUNCTION private.security_posture_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.security_posture_summary() TO authenticated;

DROP FUNCTION IF EXISTS public.get_security_posture_summary();
CREATE FUNCTION public.get_security_posture_summary()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.security_posture_summary();
$$;

REVOKE ALL ON FUNCTION public.get_security_posture_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_security_posture_summary() TO authenticated;
