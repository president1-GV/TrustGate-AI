-- Migration 000004: Full Security & RLS Hardening
-- 1. Move rls_auto_enable() out of public API schema into private schema and revoke direct execute grants.
-- 2. Enforce approved clearance (profiles.status = 'approved') via private.is_approved_user() across operational RLS policies & private storage buckets.
-- 3. Fix profiles_select_scoped join bug (c.created_by = profiles.id / c.assigned_to = profiles.id).
-- 4. Enforce DB-level separation of duties on cases (officers cannot self-clear or alter AI risk scores/overrides) and provenance immutability on documents.
-- 5. Least-privilege table grants + notifications realtime + admin-only live security posture RPC.

-- 1. Move event trigger function to private schema
DROP EVENT TRIGGER IF EXISTS ensure_rls;
DROP FUNCTION IF EXISTS public.rls_auto_enable();

CREATE OR REPLACE FUNCTION private.rls_auto_enable()
RETURNS event_trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_catalog.pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table', 'partitioned table')
  LOOP
    IF cmd.schema_name IS NOT NULL
       AND cmd.schema_name IN ('public')
       AND cmd.schema_name NOT IN ('pg_catalog', 'information_schema')
       AND cmd.schema_name NOT LIKE 'pg_toast%'
       AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE pg_catalog.format('ALTER TABLE IF EXISTS %I.%I ENABLE ROW LEVEL SECURITY', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION private.rls_auto_enable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.handle_new_user_profile() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.prevent_case_owner_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.set_updated_at() FROM PUBLIC, anon, authenticated;

CREATE EVENT TRIGGER ensure_rls
  ON ddl_command_end
  EXECUTE FUNCTION private.rls_auto_enable();

-- 2. Approval helper function
CREATE OR REPLACE FUNCTION private.is_approved_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (select auth.uid()) IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = (select auth.uid())
        AND p.status = 'approved'
    );
$$;

REVOKE ALL ON FUNCTION private.is_approved_user() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_approved_user() TO authenticated;

-- 3. Case & Document & Profile Integrity Triggers
CREATE OR REPLACE FUNCTION private.prevent_case_owner_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (select auth.uid()) IS NOT NULL THEN
      IF NEW.is_demo IS TRUE AND NOT (select private.is_admin()) THEN
        RAISE EXCEPTION 'Creating demo cases requires Administrator role';
      END IF;
      IF NOT (select private.is_supervisor_or_admin()) AND (
        NEW.status = 'CLEARED'
        OR NEW.officer_decision = 'CLEARED'
        OR NEW.override_reason IS NOT NULL
      ) THEN
        RAISE EXCEPTION 'Direct case clearance or risk override requires Supervisor or Administrator role';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE invariants
  IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'created_by cannot be changed';
  END IF;
  IF NEW.case_code IS DISTINCT FROM OLD.case_code THEN
    RAISE EXCEPTION 'case_code cannot be changed';
  END IF;

  IF (select auth.uid()) IS NOT NULL THEN
    IF NEW.is_demo IS DISTINCT FROM OLD.is_demo AND NOT (select private.is_admin()) THEN
      RAISE EXCEPTION 'is_demo cannot be changed';
    END IF;

    IF NOT (select private.is_supervisor_or_admin()) THEN
      IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'CLEARED' THEN
        RAISE EXCEPTION 'Case clearance requires Supervisor or Administrator role';
      END IF;
      IF NEW.officer_decision IS DISTINCT FROM OLD.officer_decision AND NEW.officer_decision = 'CLEARED' THEN
        RAISE EXCEPTION 'Case clearance decision requires Supervisor or Administrator role';
      END IF;
      IF NEW.override_reason IS DISTINCT FROM OLD.override_reason THEN
        RAISE EXCEPTION 'Risk override requires Supervisor or Administrator role';
      END IF;
      IF NEW.risk_score IS DISTINCT FROM OLD.risk_score
         OR NEW.risk_level IS DISTINCT FROM OLD.risk_level
         OR NEW.ai_risk_score IS DISTINCT FROM OLD.ai_risk_score THEN
        RAISE EXCEPTION 'Risk scores cannot be altered directly by non-supervisory operators';
      END IF;
      IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
        RAISE EXCEPTION 'Case reassignment requires Supervisor or Administrator role';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prevent_case_owner_change ON public.cases;
CREATE TRIGGER prevent_case_owner_change
  BEFORE INSERT OR UPDATE ON public.cases
  FOR EACH ROW EXECUTE FUNCTION private.prevent_case_owner_change();

REVOKE ALL ON FUNCTION private.prevent_case_owner_change() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.enforce_document_provenance_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF (select auth.uid()) IS NOT NULL AND NOT (select private.is_admin()) THEN
    IF NEW.case_id IS DISTINCT FROM OLD.case_id
       OR NEW.document_hash IS DISTINCT FROM OLD.document_hash
       OR NEW.processing_run_id IS DISTINCT FROM OLD.processing_run_id
       OR NEW.storage_bucket IS DISTINCT FROM OLD.storage_bucket
       OR NEW.storage_key IS DISTINCT FROM OLD.storage_key
       OR NEW.storage_url IS DISTINCT FROM OLD.storage_url
       OR NEW.mime_type IS DISTINCT FROM OLD.mime_type
       OR NEW.file_size_bytes IS DISTINCT FROM OLD.file_size_bytes THEN
      RAISE EXCEPTION 'Document provenance fields are immutable after ingestion';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_document_provenance_immutable ON public.documents;
CREATE TRIGGER enforce_document_provenance_immutable
  BEFORE UPDATE ON public.documents
  FOR EACH ROW EXECUTE FUNCTION private.enforce_document_provenance_immutable();

REVOKE ALL ON FUNCTION private.enforce_document_provenance_immutable() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.enforce_profile_security_invariants()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF (select auth.uid()) IS NOT NULL AND NOT (select private.is_admin()) THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
       OR NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
      RAISE EXCEPTION 'Profile authorization status can only be modified by an Administrator';
    END IF;
    IF OLD.status = 'approved' AND NEW.process_id IS DISTINCT FROM OLD.process_id THEN
      RAISE EXCEPTION 'Approved process_id cannot be altered by non-administrators';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_profile_security_invariants ON public.profiles;
CREATE TRIGGER enforce_profile_security_invariants
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.enforce_profile_security_invariants();

REVOKE ALL ON FUNCTION private.enforce_profile_security_invariants() FROM PUBLIC, anon, authenticated;

-- 4. Fix profiles_select_scoped typo & require is_approved_user() across operational RLS policies
DROP POLICY IF EXISTS profiles_select_scoped ON public.profiles;
CREATE POLICY profiles_select_scoped ON public.profiles
  FOR SELECT TO authenticated
  USING (
    id = (select auth.uid())
    OR (
      (select private.is_approved_user())
      AND (
        (select private.is_supervisor_or_admin())
        OR (select private.is_analyst())
        OR EXISTS (
          SELECT 1
          FROM public.cases c
          WHERE (c.created_by = profiles.id OR c.assigned_to = profiles.id)
            AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()))
        )
      )
    )
  );

-- cases
DROP POLICY IF EXISTS cases_select_scoped ON public.cases;
CREATE POLICY cases_select_scoped ON public.cases
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND (
      created_by = (select auth.uid())
      OR assigned_to = (select auth.uid())
      OR (select private.is_supervisor_or_admin())
      OR (select private.is_analyst())
    )
  );

DROP POLICY IF EXISTS cases_insert_authorized ON public.cases;
CREATE POLICY cases_insert_authorized ON public.cases
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND created_by = (select auth.uid())
    AND NOT (select private.is_analyst())
  );

DROP POLICY IF EXISTS cases_update_authorized ON public.cases;
CREATE POLICY cases_update_authorized ON public.cases
  FOR UPDATE TO authenticated
  USING (
    (select private.is_approved_user())
    AND (
      created_by = (select auth.uid())
      OR assigned_to = (select auth.uid())
      OR (select private.is_supervisor_or_admin())
    )
  )
  WITH CHECK (
    (select private.is_approved_user())
    AND (
      created_by = (select auth.uid())
      OR assigned_to = (select auth.uid())
      OR (select private.is_supervisor_or_admin())
    )
  );

DROP POLICY IF EXISTS cases_delete_admin ON public.cases;
CREATE POLICY cases_delete_admin ON public.cases
  FOR DELETE TO authenticated
  USING ((select private.is_approved_user()) AND (select private.is_admin()));

-- documents
DROP POLICY IF EXISTS documents_select_scoped ON public.documents;
CREATE POLICY documents_select_scoped ON public.documents
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = documents.case_id
        AND (
          c.created_by = (select auth.uid())
          OR c.assigned_to = (select auth.uid())
          OR (select private.is_supervisor_or_admin())
          OR (select private.is_analyst())
        )
    )
  );

DROP POLICY IF EXISTS documents_insert_authorized ON public.documents;
CREATE POLICY documents_insert_authorized ON public.documents
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = documents.case_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

DROP POLICY IF EXISTS documents_update_authorized ON public.documents;
CREATE POLICY documents_update_authorized ON public.documents
  FOR UPDATE TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = documents.case_id
        AND (
          c.created_by = (select auth.uid())
          OR c.assigned_to = (select auth.uid())
          OR (select private.is_supervisor_or_admin())
        )
    )
  )
  WITH CHECK (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = documents.case_id
        AND (
          c.created_by = (select auth.uid())
          OR c.assigned_to = (select auth.uid())
          OR (select private.is_supervisor_or_admin())
        )
    )
  );

-- document_images, ocr_results, mrz_results, tampering_results, face_results
DROP POLICY IF EXISTS document_images_select_scoped ON public.document_images;
CREATE POLICY document_images_select_scoped ON public.document_images
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = document_images.document_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

DROP POLICY IF EXISTS document_images_insert_authorized ON public.document_images;
CREATE POLICY document_images_insert_authorized ON public.document_images
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = document_images.document_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

DROP POLICY IF EXISTS ocr_results_select_scoped ON public.ocr_results;
CREATE POLICY ocr_results_select_scoped ON public.ocr_results
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = ocr_results.document_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

DROP POLICY IF EXISTS ocr_results_insert_authorized ON public.ocr_results;
CREATE POLICY ocr_results_insert_authorized ON public.ocr_results
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = ocr_results.document_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

DROP POLICY IF EXISTS ocr_fields_select_scoped ON public.ocr_fields;
CREATE POLICY ocr_fields_select_scoped ON public.ocr_fields
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.ocr_results o
      JOIN public.documents d ON d.id = o.document_id
      JOIN public.cases c ON c.id = d.case_id
      WHERE o.id = ocr_fields.ocr_result_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

DROP POLICY IF EXISTS ocr_fields_insert_authorized ON public.ocr_fields;
CREATE POLICY ocr_fields_insert_authorized ON public.ocr_fields
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.ocr_results o
      JOIN public.documents d ON d.id = o.document_id
      JOIN public.cases c ON c.id = d.case_id
      WHERE o.id = ocr_fields.ocr_result_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

DROP POLICY IF EXISTS mrz_results_select_scoped ON public.mrz_results;
CREATE POLICY mrz_results_select_scoped ON public.mrz_results
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = mrz_results.document_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

DROP POLICY IF EXISTS mrz_results_insert_authorized ON public.mrz_results;
CREATE POLICY mrz_results_insert_authorized ON public.mrz_results
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = mrz_results.document_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

DROP POLICY IF EXISTS tampering_results_select_scoped ON public.tampering_results;
CREATE POLICY tampering_results_select_scoped ON public.tampering_results
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = tampering_results.document_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

DROP POLICY IF EXISTS tampering_results_insert_authorized ON public.tampering_results;
CREATE POLICY tampering_results_insert_authorized ON public.tampering_results
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = tampering_results.document_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

DROP POLICY IF EXISTS tampering_regions_select_scoped ON public.tampering_regions;
CREATE POLICY tampering_regions_select_scoped ON public.tampering_regions
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.tampering_results t
      JOIN public.documents d ON d.id = t.document_id
      JOIN public.cases c ON c.id = d.case_id
      WHERE t.id = tampering_regions.tampering_result_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

DROP POLICY IF EXISTS tampering_regions_insert_authorized ON public.tampering_regions;
CREATE POLICY tampering_regions_insert_authorized ON public.tampering_regions
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.tampering_results t
      JOIN public.documents d ON d.id = t.document_id
      JOIN public.cases c ON c.id = d.case_id
      WHERE t.id = tampering_regions.tampering_result_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

DROP POLICY IF EXISTS face_results_select_scoped ON public.face_results;
CREATE POLICY face_results_select_scoped ON public.face_results
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = face_results.document_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

DROP POLICY IF EXISTS face_results_insert_authorized ON public.face_results;
CREATE POLICY face_results_insert_authorized ON public.face_results
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = face_results.document_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

DROP POLICY IF EXISTS face_meta_select_scoped ON public.face_embeddings_metadata;
CREATE POLICY face_meta_select_scoped ON public.face_embeddings_metadata
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.face_results f
      JOIN public.documents d ON d.id = f.document_id
      JOIN public.cases c ON c.id = d.case_id
      WHERE f.id = face_embeddings_metadata.face_result_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

-- validation_results, findings, risk_scores, risk_factors, reports, blockchain_audit_anchors
DROP POLICY IF EXISTS validation_results_select_scoped ON public.validation_results;
CREATE POLICY validation_results_select_scoped ON public.validation_results
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = validation_results.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

DROP POLICY IF EXISTS validation_results_insert_authorized ON public.validation_results;
CREATE POLICY validation_results_insert_authorized ON public.validation_results
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = validation_results.case_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

DROP POLICY IF EXISTS findings_select_scoped ON public.findings;
CREATE POLICY findings_select_scoped ON public.findings
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = findings.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

DROP POLICY IF EXISTS findings_insert_authorized ON public.findings;
CREATE POLICY findings_insert_authorized ON public.findings
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = findings.case_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

DROP POLICY IF EXISTS risk_scores_select_scoped ON public.risk_scores;
CREATE POLICY risk_scores_select_scoped ON public.risk_scores
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = risk_scores.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

DROP POLICY IF EXISTS risk_scores_insert_authorized ON public.risk_scores;
CREATE POLICY risk_scores_insert_authorized ON public.risk_scores
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = risk_scores.case_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

DROP POLICY IF EXISTS risk_factors_select_scoped ON public.risk_factors;
CREATE POLICY risk_factors_select_scoped ON public.risk_factors
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.risk_scores s
      JOIN public.cases c ON c.id = s.case_id
      WHERE s.id = risk_factors.risk_score_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

DROP POLICY IF EXISTS risk_factors_insert_authorized ON public.risk_factors;
CREATE POLICY risk_factors_insert_authorized ON public.risk_factors
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.risk_scores s
      JOIN public.cases c ON c.id = s.case_id
      WHERE s.id = risk_factors.risk_score_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

DROP POLICY IF EXISTS reports_select_scoped ON public.reports;
CREATE POLICY reports_select_scoped ON public.reports
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = reports.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

DROP POLICY IF EXISTS reports_insert_authorized ON public.reports;
CREATE POLICY reports_insert_authorized ON public.reports
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = reports.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

DROP POLICY IF EXISTS blockchain_anchors_select_scoped ON public.blockchain_audit_anchors;
CREATE POLICY blockchain_anchors_select_scoped ON public.blockchain_audit_anchors
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = blockchain_audit_anchors.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

DROP POLICY IF EXISTS blockchain_anchors_insert_authorized ON public.blockchain_audit_anchors;
CREATE POLICY blockchain_anchors_insert_authorized ON public.blockchain_audit_anchors
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = blockchain_audit_anchors.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

-- audit_logs, security_events, model_versions, model_metrics, system_events, notifications, settings
DROP POLICY IF EXISTS audit_logs_insert_self ON public.audit_logs;
CREATE POLICY audit_logs_insert_self ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK ((select private.is_approved_user()) AND actor_id = (select auth.uid()));

DROP POLICY IF EXISTS audit_logs_select_scoped ON public.audit_logs;
CREATE POLICY audit_logs_select_scoped ON public.audit_logs
  FOR SELECT TO authenticated
  USING ((select private.is_approved_user()) AND (actor_id = (select auth.uid()) OR (select private.is_supervisor_or_admin())));

DROP POLICY IF EXISTS security_events_insert_scoped ON public.security_events;
CREATE POLICY security_events_insert_scoped ON public.security_events
  FOR INSERT TO authenticated
  WITH CHECK ((select private.is_approved_user()) AND (actor_id = (select auth.uid()) OR (select private.is_admin())));

DROP POLICY IF EXISTS security_events_select_scoped ON public.security_events;
CREATE POLICY security_events_select_scoped ON public.security_events
  FOR SELECT TO authenticated
  USING ((select private.is_approved_user()) AND (select private.is_supervisor_or_admin()));

DROP POLICY IF EXISTS model_versions_select_authenticated ON public.model_versions;
CREATE POLICY model_versions_select_authenticated ON public.model_versions
  FOR SELECT TO authenticated
  USING ((select private.is_approved_user()));

DROP POLICY IF EXISTS model_versions_insert_admin ON public.model_versions;
CREATE POLICY model_versions_insert_admin ON public.model_versions
  FOR INSERT TO authenticated
  WITH CHECK ((select private.is_approved_user()) AND (select private.is_admin()));

DROP POLICY IF EXISTS model_versions_update_admin ON public.model_versions;
CREATE POLICY model_versions_update_admin ON public.model_versions
  FOR UPDATE TO authenticated
  USING ((select private.is_approved_user()) AND (select private.is_admin()))
  WITH CHECK ((select private.is_approved_user()) AND (select private.is_admin()));

DROP POLICY IF EXISTS model_metrics_select_authenticated ON public.model_metrics;
CREATE POLICY model_metrics_select_authenticated ON public.model_metrics
  FOR SELECT TO authenticated
  USING ((select private.is_approved_user()));

DROP POLICY IF EXISTS system_events_select_supervisor_admin ON public.system_events;
CREATE POLICY system_events_select_supervisor_admin ON public.system_events
  FOR SELECT TO authenticated
  USING ((select private.is_approved_user()) AND (select private.is_supervisor_or_admin()));

DROP POLICY IF EXISTS notifications_select_self ON public.notifications;
CREATE POLICY notifications_select_self ON public.notifications
  FOR SELECT TO authenticated
  USING ((select private.is_approved_user()) AND user_id = (select auth.uid()));

DROP POLICY IF EXISTS notifications_insert_authorized ON public.notifications;
CREATE POLICY notifications_insert_authorized ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK ((select private.is_approved_user()) AND (user_id = (select auth.uid()) OR (select private.is_supervisor_or_admin())));

DROP POLICY IF EXISTS notifications_update_self ON public.notifications;
CREATE POLICY notifications_update_self ON public.notifications
  FOR UPDATE TO authenticated
  USING ((select private.is_approved_user()) AND user_id = (select auth.uid()))
  WITH CHECK ((select private.is_approved_user()) AND user_id = (select auth.uid()));

DROP POLICY IF EXISTS notifications_delete_self ON public.notifications;
CREATE POLICY notifications_delete_self ON public.notifications
  FOR DELETE TO authenticated
  USING ((select private.is_approved_user()) AND user_id = (select auth.uid()));

DROP POLICY IF EXISTS settings_select_authenticated ON public.settings;
CREATE POLICY settings_select_authenticated ON public.settings
  FOR SELECT TO authenticated
  USING ((select private.is_approved_user()));

DROP POLICY IF EXISTS settings_insert_admin_supervisor ON public.settings;
CREATE POLICY settings_insert_admin_supervisor ON public.settings
  FOR INSERT TO authenticated
  WITH CHECK ((select private.is_approved_user()) AND (select private.is_supervisor_or_admin()));

DROP POLICY IF EXISTS settings_update_admin_supervisor ON public.settings;
CREATE POLICY settings_update_admin_supervisor ON public.settings
  FOR UPDATE TO authenticated
  USING ((select private.is_approved_user()) AND (select private.is_supervisor_or_admin()))
  WITH CHECK ((select private.is_approved_user()) AND (select private.is_supervisor_or_admin()));

-- storage.objects policies (require approved user for all operations)
DROP POLICY IF EXISTS storage_screening_select ON storage.objects;
CREATE POLICY storage_screening_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    (select private.is_approved_user())
    AND bucket_id = ANY (ARRAY['screening-documents'::text, 'reports'::text])
    AND (
      owner_id = (SELECT (auth.jwt() ->> 'sub'::text))
      OR (SELECT private.is_supervisor_or_admin())
      OR (SELECT private.is_analyst())
      OR EXISTS (
        SELECT 1
        FROM public.documents d
        JOIN public.cases c ON c.id = d.case_id
        WHERE (
          d.storage_key = storage.objects.name
          OR d.storage_key = ('screening-documents/' || storage.objects.name)
        )
        AND (
          c.created_by = (SELECT auth.uid())
          OR c.assigned_to = (SELECT auth.uid())
        )
      )
    )
  );

DROP POLICY IF EXISTS storage_screening_insert ON storage.objects;
CREATE POLICY storage_screening_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    (select private.is_approved_user())
    AND bucket_id = ANY (ARRAY['screening-documents'::text, 'reports'::text])
    AND owner_id = (SELECT (auth.jwt() ->> 'sub'::text))
    AND NOT (SELECT private.is_analyst())
  );

DROP POLICY IF EXISTS storage_screening_update ON storage.objects;
CREATE POLICY storage_screening_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    (select private.is_approved_user())
    AND bucket_id = ANY (ARRAY['screening-documents'::text, 'reports'::text])
    AND (owner_id = (SELECT (auth.jwt() ->> 'sub'::text)) OR (SELECT private.is_admin()))
  )
  WITH CHECK (
    (select private.is_approved_user())
    AND bucket_id = ANY (ARRAY['screening-documents'::text, 'reports'::text])
    AND (owner_id = (SELECT (auth.jwt() ->> 'sub'::text)) OR (SELECT private.is_admin()))
  );

DROP POLICY IF EXISTS storage_screening_delete ON storage.objects;
CREATE POLICY storage_screening_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    (select private.is_approved_user())
    AND bucket_id = ANY (ARRAY['screening-documents'::text, 'reports'::text])
    AND (owner_id = (SELECT (auth.jwt() ->> 'sub'::text)) OR (SELECT private.is_admin()))
  );

-- 5. Least-privilege table & publication hardening
REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE UPDATE, DELETE ON public.security_events, public.blockchain_audit_anchors, public.reports FROM anon, authenticated;
REVOKE UPDATE, DELETE ON public.risk_scores, public.risk_factors, public.tampering_results, public.tampering_regions, public.face_results, public.face_embeddings_metadata, public.mrz_results, public.ocr_results, public.ocr_fields, public.validation_results, public.findings FROM anon, authenticated;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 6. Admin-only live PostgreSQL security posture summary RPC (no secrets/PII exposed)
CREATE OR REPLACE FUNCTION public.get_security_posture_summary()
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

REVOKE ALL ON FUNCTION public.get_security_posture_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_security_posture_summary() TO authenticated;
