-- Migration 000006: Remove recursive self-SELECT from profiles_update_self_or_admin
-- Security invariants (status, approved_by, approved_at, approved process_id immutability)
-- are enforced cleanly by BEFORE UPDATE trigger private.enforce_profile_security_invariants().

DROP POLICY IF EXISTS profiles_update_self_or_admin ON public.profiles;
CREATE POLICY profiles_update_self_or_admin ON public.profiles
  FOR UPDATE TO authenticated
  USING (
    id = (select auth.uid())
    OR (select private.is_admin())
  )
  WITH CHECK (
    id = (select auth.uid())
    OR (select private.is_admin())
  );
