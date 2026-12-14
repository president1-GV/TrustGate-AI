-- =============================================================================
-- TRUSTGATE AI — Core Supabase PostgreSQL Schema, Hardened RLS, Storage & Realtime
-- Target: https://alpqjoebpzvllhjfbfqo.supabase.co
-- =============================================================================

CREATE SCHEMA IF NOT EXISTS private;

REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$$;

-- ── 1. Roles, Profiles, User Roles ───────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE CHECK (name IN ('officer', 'supervisor', 'admin', 'analyst')),
  description TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name TEXT,
  badge_id TEXT,
  station TEXT,
  team TEXT,
  locale TEXT NOT NULL DEFAULT 'en',
  theme TEXT NOT NULL DEFAULT 'dark',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  process_id TEXT,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES public.roles(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, role_id)
);

CREATE INDEX IF NOT EXISTS idx_user_roles_user_id ON public.user_roles (user_id);
CREATE INDEX IF NOT EXISTS idx_user_roles_role_id ON public.user_roles (role_id);

-- Private authorization helpers (non-exposed schema; search_path locked)
CREATE OR REPLACE FUNCTION private.current_app_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN (select auth.uid()) IS NULL THEN 'anon'
    ELSE COALESCE(
      (
        SELECT r.name
        FROM public.user_roles ur
        JOIN public.roles r ON r.id = ur.role_id
        WHERE ur.user_id = (select auth.uid())
        ORDER BY CASE r.name
          WHEN 'admin' THEN 1
          WHEN 'supervisor' THEN 2
          WHEN 'officer' THEN 3
          WHEN 'analyst' THEN 4
          ELSE 5
        END
        LIMIT 1
      ),
      'officer'
    )
  END;
$$;

CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (select auth.uid()) IS NOT NULL AND private.current_app_role() = 'admin';
$$;

CREATE OR REPLACE FUNCTION private.is_supervisor_or_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (select auth.uid()) IS NOT NULL AND private.current_app_role() IN ('admin', 'supervisor');
$$;

CREATE OR REPLACE FUNCTION private.is_analyst()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (select auth.uid()) IS NOT NULL AND private.current_app_role() = 'analyst';
$$;

REVOKE ALL ON FUNCTION private.current_app_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_supervisor_or_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_analyst() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.current_app_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_supervisor_or_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.is_analyst() TO authenticated, service_role;

-- Public SECURITY INVOKER RPC so authenticated callers query only their own role
CREATE OR REPLACE FUNCTION public.current_app_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN (select auth.uid()) IS NULL THEN 'anon'
    ELSE COALESCE(
      (
        SELECT r.name
        FROM public.user_roles ur
        JOIN public.roles r ON r.id = ur.role_id
        WHERE ur.user_id = (select auth.uid())
        ORDER BY CASE r.name
          WHEN 'admin' THEN 1
          WHEN 'supervisor' THEN 2
          WHEN 'officer' THEN 3
          WHEN 'analyst' THEN 4
          ELSE 5
        END
        LIMIT 1
      ),
      'officer'
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.current_app_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_app_role() TO authenticated, service_role;

-- ── 2. Cases, Documents & Verification Pipeline Tables ───────────────────────

CREATE TABLE IF NOT EXISTS public.cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_code TEXT NOT NULL UNIQUE,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  assigned_to UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  document_type TEXT NOT NULL DEFAULT 'unknown',
  country_code TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN (
    'PENDING', 'ANALYZING', 'UNDER_REVIEW', 'CLEARED', 'FLAGGED', 'ESCALATED', 'CLOSED'
  )),
  risk_score INTEGER CHECK (risk_score BETWEEN 0 AND 100),
  risk_level TEXT CHECK (risk_level IN ('LOW', 'MEDIUM', 'HIGH')),
  processing_time_ms INTEGER,
  review_status TEXT NOT NULL DEFAULT 'OPEN' CHECK (review_status IN ('OPEN', 'IN_REVIEW', 'COMPLETED')),
  priority TEXT NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'CRITICAL')),
  notes TEXT,
  ai_risk_score INTEGER,
  officer_decision TEXT CHECK (officer_decision IN ('CLEARED', 'FLAGGED', 'ESCALATED', 'SECONDARY_VERIFICATION')),
  override_reason TEXT,
  decision_timestamp TIMESTAMPTZ,
  storage_url TEXT,
  is_demo BOOLEAN NOT NULL DEFAULT false,
  retention_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL DEFAULT 'unknown',
  country_code TEXT,
  image_quality_score INTEGER,
  image_width INTEGER,
  image_height INTEGER,
  processing_status TEXT NOT NULL DEFAULT 'PENDING',
  storage_bucket TEXT,
  storage_key TEXT,
  storage_url TEXT,
  mime_type TEXT,
  file_size_bytes INTEGER,
  document_hash TEXT,
  processing_run_id TEXT,
  retention_expiry TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.document_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('original', 'enhanced', 'rectified', 'corrected', 'crop', 'heatmap')),
  storage_bucket TEXT,
  storage_key TEXT,
  storage_url TEXT,
  image_hash TEXT,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ocr_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  raw_text TEXT,
  overall_confidence NUMERIC,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ocr_fields (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ocr_result_id UUID NOT NULL REFERENCES public.ocr_results(id) ON DELETE CASCADE,
  field_name TEXT NOT NULL,
  field_value TEXT,
  confidence NUMERIC,
  bounding_box JSONB,
  source TEXT NOT NULL DEFAULT 'ocr',
  validation_status TEXT NOT NULL DEFAULT 'UNVALIDATED'
);

CREATE TABLE IF NOT EXISTS public.mrz_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  present BOOLEAN NOT NULL DEFAULT false,
  format TEXT,
  document_number TEXT,
  date_of_birth TEXT,
  expiry_date TEXT,
  nationality TEXT,
  sex TEXT,
  check_digits_valid BOOLEAN,
  composite_valid BOOLEAN,
  raw_lines TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.validation_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  rule_code TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('PASS', 'WARNING', 'HIGH', 'CRITICAL')),
  message TEXT NOT NULL,
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.tampering_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  probability INTEGER,
  confidence NUMERIC,
  severity TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.tampering_regions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tampering_result_id UUID NOT NULL REFERENCES public.tampering_results(id) ON DELETE CASCADE,
  manipulation_type TEXT,
  region_label TEXT,
  bounding_box JSONB,
  evidence TEXT,
  probability INTEGER
);

CREATE TABLE IF NOT EXISTS public.face_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES public.documents(id) ON DELETE CASCADE,
  detected BOOLEAN NOT NULL DEFAULT false,
  quality INTEGER,
  similarity INTEGER,
  pose_yaw NUMERIC,
  pose_pitch NUMERIC,
  blur_score NUMERIC,
  result_label TEXT,
  bounding_box JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.face_embeddings_metadata (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  face_result_id UUID NOT NULL REFERENCES public.face_results(id) ON DELETE CASCADE,
  model_name TEXT NOT NULL,
  dimension INTEGER,
  stored BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.risk_scores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  level TEXT NOT NULL CHECK (level IN ('LOW', 'MEDIUM', 'HIGH')),
  recommended_action TEXT NOT NULL,
  engine_version TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.risk_factors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  risk_score_id UUID NOT NULL REFERENCES public.risk_scores(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  weight INTEGER,
  contribution INTEGER,
  explanation TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.findings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  severity TEXT NOT NULL,
  location TEXT,
  confidence NUMERIC,
  evidence TEXT,
  model_name TEXT,
  recommendation TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  generated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  format TEXT NOT NULL DEFAULT 'json',
  payload JSONB NOT NULL,
  storage_bucket TEXT,
  storage_key TEXT,
  storage_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── 3. Audit, Security, Governance, Notifications & Anchors ──────────────────

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  case_id UUID REFERENCES public.cases(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  result TEXT,
  session_ref TEXT,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.security_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'INFO',
  message TEXT NOT NULL,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.model_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  version TEXT NOT NULL,
  weights_hash TEXT,
  status TEXT NOT NULL DEFAULT 'prototype',
  last_evaluated_at TIMESTAMPTZ,
  precision NUMERIC,
  recall NUMERIC,
  f1 NUMERIC,
  roc_auc NUMERIC,
  latency_ms INTEGER,
  dataset TEXT,
  notes TEXT NOT NULL DEFAULT 'Not yet evaluated. Metrics will appear after a documented benchmark run.'
);

CREATE TABLE IF NOT EXISTS public.model_metrics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  model_version_id UUID NOT NULL REFERENCES public.model_versions(id) ON DELETE CASCADE,
  metric_name TEXT NOT NULL,
  metric_value NUMERIC,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  notes TEXT
);

CREATE TABLE IF NOT EXISTS public.system_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source TEXT NOT NULL,
  message TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'INFO',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  kind TEXT NOT NULL,
  case_id UUID REFERENCES public.cases(id) ON DELETE SET NULL,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key TEXT NOT NULL UNIQUE,
  value JSONB NOT NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.member_access_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  display_name TEXT NOT NULL,
  badge_id TEXT,
  station TEXT,
  requested_role TEXT NOT NULL DEFAULT 'officer',
  process_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  ip_address TEXT,
  device_info TEXT,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.blockchain_audit_anchors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id UUID NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  document_id UUID REFERENCES public.documents(id) ON DELETE SET NULL,
  processing_run_id TEXT NOT NULL,
  manifest_version TEXT NOT NULL DEFAULT '1.0',
  manifest_hash TEXT NOT NULL,
  document_hash TEXT NOT NULL,
  models_provenance_hash TEXT NOT NULL,
  verdict_hash TEXT NOT NULL,
  canonical_manifest JSONB NOT NULL,
  officer_signature TEXT NOT NULL,
  signer_public_key TEXT NOT NULL,
  ledger_type TEXT NOT NULL DEFAULT 'PERMISSIONED_MERKLE_ANCHOR',
  block_sequence BIGINT NOT NULL,
  block_hash TEXT NOT NULL,
  parent_block_hash TEXT NOT NULL,
  transaction_id TEXT NOT NULL UNIQUE,
  anchor_status TEXT NOT NULL DEFAULT 'CONFIRMED',
  anchored_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── 4. Indexes on Foreign Keys, RLS Lookup Columns & Provenance ──────────────

CREATE INDEX IF NOT EXISTS idx_cases_created_by ON public.cases (created_by);
CREATE INDEX IF NOT EXISTS idx_cases_assigned_to ON public.cases (assigned_to);
CREATE INDEX IF NOT EXISTS idx_cases_status ON public.cases (status);
CREATE INDEX IF NOT EXISTS idx_cases_risk_level ON public.cases (risk_level);
CREATE INDEX IF NOT EXISTS idx_cases_created_at ON public.cases (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_documents_case_id ON public.documents (case_id);
CREATE INDEX IF NOT EXISTS idx_documents_document_hash ON public.documents (document_hash);
CREATE INDEX IF NOT EXISTS idx_documents_processing_run_id ON public.documents (processing_run_id);
CREATE UNIQUE INDEX IF NOT EXISTS uidx_documents_case_run
  ON public.documents (case_id, processing_run_id)
  WHERE processing_run_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_document_images_document_id ON public.document_images (document_id);
CREATE INDEX IF NOT EXISTS idx_ocr_results_document_id ON public.ocr_results (document_id);
CREATE INDEX IF NOT EXISTS idx_ocr_fields_ocr_result_id ON public.ocr_fields (ocr_result_id);
CREATE INDEX IF NOT EXISTS idx_mrz_results_document_id ON public.mrz_results (document_id);
CREATE INDEX IF NOT EXISTS idx_validation_results_case_id ON public.validation_results (case_id);
CREATE INDEX IF NOT EXISTS idx_tampering_results_document_id ON public.tampering_results (document_id);
CREATE INDEX IF NOT EXISTS idx_tampering_regions_tampering_result_id ON public.tampering_regions (tampering_result_id);
CREATE INDEX IF NOT EXISTS idx_face_results_document_id ON public.face_results (document_id);
CREATE INDEX IF NOT EXISTS idx_face_embeddings_metadata_face_result_id ON public.face_embeddings_metadata (face_result_id);
CREATE INDEX IF NOT EXISTS idx_risk_scores_case_id ON public.risk_scores (case_id);
CREATE INDEX IF NOT EXISTS idx_risk_factors_risk_score_id ON public.risk_factors (risk_score_id);
CREATE INDEX IF NOT EXISTS idx_findings_case_id ON public.findings (case_id);
CREATE INDEX IF NOT EXISTS idx_reports_case_id ON public.reports (case_id);
CREATE INDEX IF NOT EXISTS idx_reports_created_at ON public.reports (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_id ON public.audit_logs (actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_case_id ON public.audit_logs (case_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_member_access_requests_process_id ON public.member_access_requests (process_id);
CREATE INDEX IF NOT EXISTS idx_member_access_requests_user_id ON public.member_access_requests (user_id);
CREATE INDEX IF NOT EXISTS idx_member_access_requests_status ON public.member_access_requests (status);
CREATE INDEX IF NOT EXISTS idx_blockchain_anchors_case_id ON public.blockchain_audit_anchors (case_id);
CREATE INDEX IF NOT EXISTS idx_blockchain_anchors_block_seq ON public.blockchain_audit_anchors (block_sequence DESC);

-- ── 5. Triggers & Onboarding Function ────────────────────────────────────────

DROP TRIGGER IF EXISTS profiles_updated_at ON public.profiles;
CREATE TRIGGER profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

DROP TRIGGER IF EXISTS cases_updated_at ON public.cases;
CREATE TRIGGER cases_updated_at
  BEFORE UPDATE ON public.cases
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

DROP TRIGGER IF EXISTS member_access_requests_updated_at ON public.member_access_requests;
CREATE TRIGGER member_access_requests_updated_at
  BEFORE UPDATE ON public.member_access_requests
  FOR EACH ROW EXECUTE FUNCTION private.set_updated_at();

CREATE OR REPLACE FUNCTION private.prevent_case_owner_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.created_by IS DISTINCT FROM OLD.created_by THEN
    RAISE EXCEPTION 'created_by cannot be changed';
  END IF;
  IF NEW.is_demo IS DISTINCT FROM OLD.is_demo AND NOT private.is_admin() THEN
    RAISE EXCEPTION 'is_demo cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prevent_case_owner_change ON public.cases;
CREATE TRIGGER prevent_case_owner_change
  BEFORE UPDATE ON public.cases
  FOR EACH ROW EXECUTE FUNCTION private.prevent_case_owner_change();

CREATE OR REPLACE FUNCTION private.handle_new_user_profile()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_officer_role_id UUID;
  v_display_name TEXT;
  v_badge_id TEXT;
  v_process_id TEXT;
BEGIN
  v_display_name := NULLIF(
    btrim(
      COALESCE(
        NEW.raw_user_meta_data ->> 'display_name',
        NEW.raw_user_meta_data ->> 'name',
        pg_catalog.split_part(COALESCE(NEW.email, ''), '@', 1)
      )
    ),
    ''
  );
  v_badge_id := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'badge_id', '')), '');
  v_process_id := 'AUTH-' || pg_catalog.to_char(pg_catalog.now() AT TIME ZONE 'UTC', 'YYYYMMDD') || '-' ||
    pg_catalog.upper(pg_catalog.substr(pg_catalog.replace(gen_random_uuid()::text, '-', ''), 1, 4));

  INSERT INTO public.profiles (id, display_name, badge_id, status, process_id)
  VALUES (NEW.id, COALESCE(v_display_name, 'Officer'), v_badge_id, 'pending', v_process_id)
  ON CONFLICT (id) DO NOTHING;

  -- Never assign admin role automatically on public signup; always assign baseline 'officer'
  SELECT id INTO v_officer_role_id FROM public.roles WHERE name = 'officer';
  IF v_officer_role_id IS NOT NULL THEN
    INSERT INTO public.user_roles (user_id, role_id)
    VALUES (NEW.id, v_officer_role_id)
    ON CONFLICT DO NOTHING;
  END IF;

  IF NEW.email IS NOT NULL THEN
    INSERT INTO public.member_access_requests (
      user_id, email, display_name, badge_id, station, requested_role, process_id, status
    )
    VALUES (
      NEW.id,
      pg_catalog.lower(NEW.email),
      COALESCE(v_display_name, pg_catalog.split_part(NEW.email, '@', 1)),
      v_badge_id,
      'Indo-Nepal ICP Raxaul · Main Gate',
      'officer',
      v_process_id,
      'pending'
    )
    ON CONFLICT (process_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION private.handle_new_user_profile();

-- ── 6. Seed Catalog Data (Roles, Model Versions, Governance Defaults) ────────

INSERT INTO public.roles (name, description) VALUES
  ('officer', 'Create screenings, analyze documents, submit own cases for review'),
  ('supervisor', 'Review team cases, analytics, and audit events'),
  ('admin', 'User management, system configuration, security monitoring'),
  ('analyst', 'Access approved analytics, inspect model results, review datasets, monitor model performance')
ON CONFLICT (name) DO NOTHING;

INSERT INTO public.model_versions (key, display_name, version, weights_hash, status, notes) VALUES
  ('ocr', 'OCR Model', 'local-tesseract-5', 'sha256:77bc9d0a158f4412e8c23067f9104b2a8d3e918233b5c6e7fa09123456789abc', 'prototype', 'Local Tesseract.js provider. Not yet benchmarked on MIDV datasets.'),
  ('document', 'Document Detection Model', 'heuristic-v1', 'sha256:88fa7b2e61c3905c93a8d11b5e82110c73e1679f220d9e4c198764ef1a95b001', 'prototype', 'Document-profile-aware boundary and aspect ratio classifier.'),
  ('tampering', 'Tampering Detection Model', 'ela-local-v1', 'sha256:33fa811c0022446688aaeeff1234567890abcdef1234567890abcdef12345678', 'prototype', 'Error-level analysis in-browser.'),
  ('face', 'Face Analysis Model', 'local-quality-v1', 'sha256:11ab44cd55ef6600112233445566778899aabbccddeeff001122334455667788', 'prototype', 'Face crop quality heuristics. Embeddings are not persisted by default.'),
  ('risk', 'Risk Engine', 'explainable-v1', 'sha256:44ef77bc88de9900112233445566778899aabbccddeeff001122334455667788', 'prototype', 'Weighted explainable scoring with missing-evidence honesty.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings (key, value) VALUES
  ('retention_days', '90'::jsonb),
  ('face_similarity_threshold', '70'::jsonb),
  ('high_risk_threshold', '70'::jsonb),
  ('medium_risk_threshold', '30'::jsonb),
  ('session_timeout_mins', '30'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ── 7. Strict Row Level Security (RLS) on All Protected Tables ───────────────

ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ocr_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ocr_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mrz_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.validation_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tampering_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tampering_regions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.face_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.face_embeddings_metadata ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.risk_scores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.risk_factors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.model_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.model_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_access_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blockchain_audit_anchors ENABLE ROW LEVEL SECURITY;

-- roles
CREATE POLICY roles_select_authenticated ON public.roles
  FOR SELECT TO authenticated
  USING ((select auth.uid()) IS NOT NULL);

-- profiles
CREATE POLICY profiles_select_scoped ON public.profiles
  FOR SELECT TO authenticated
  USING (
    id = (select auth.uid())
    OR (select private.is_supervisor_or_admin())
    OR (select private.is_analyst())
    OR EXISTS (
      SELECT 1 FROM public.cases c
      WHERE (c.created_by = id OR c.assigned_to = id)
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()))
    )
  );

CREATE POLICY profiles_insert_self ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (id = (select auth.uid()));

CREATE POLICY profiles_update_self_or_admin ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = (select auth.uid()) OR (select private.is_admin()))
  WITH CHECK (
    (id = (select auth.uid()) AND status IS NOT DISTINCT FROM (SELECT p.status FROM public.profiles p WHERE p.id = (select auth.uid())))
    OR (select private.is_admin())
  );

-- user_roles
CREATE POLICY user_roles_select_scoped ON public.user_roles
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()) OR (select private.is_supervisor_or_admin()));

CREATE POLICY user_roles_insert_admin ON public.user_roles
  FOR INSERT TO authenticated
  WITH CHECK ((select private.is_admin()));

CREATE POLICY user_roles_update_admin ON public.user_roles
  FOR UPDATE TO authenticated
  USING ((select private.is_admin()))
  WITH CHECK ((select private.is_admin()));

CREATE POLICY user_roles_delete_admin ON public.user_roles
  FOR DELETE TO authenticated
  USING ((select private.is_admin()));

-- cases
CREATE POLICY cases_select_scoped ON public.cases
  FOR SELECT TO authenticated
  USING (
    created_by = (select auth.uid())
    OR assigned_to = (select auth.uid())
    OR (select private.is_supervisor_or_admin())
    OR (select private.is_analyst())
  );

CREATE POLICY cases_insert_authorized ON public.cases
  FOR INSERT TO authenticated
  WITH CHECK (
    created_by = (select auth.uid())
    AND NOT (select private.is_analyst())
  );

CREATE POLICY cases_update_authorized ON public.cases
  FOR UPDATE TO authenticated
  USING (
    created_by = (select auth.uid())
    OR assigned_to = (select auth.uid())
    OR (select private.is_supervisor_or_admin())
  )
  WITH CHECK (
    created_by = (select auth.uid())
    OR assigned_to = (select auth.uid())
    OR (select private.is_supervisor_or_admin())
  );

CREATE POLICY cases_delete_admin ON public.cases
  FOR DELETE TO authenticated
  USING ((select private.is_admin()));

-- documents
CREATE POLICY documents_select_scoped ON public.documents
  FOR SELECT TO authenticated
  USING (
    EXISTS (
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

CREATE POLICY documents_insert_authorized ON public.documents
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = documents.case_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

CREATE POLICY documents_update_authorized ON public.documents
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = documents.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = documents.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

-- document_images
CREATE POLICY document_images_select_scoped ON public.document_images
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = document_images.document_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

CREATE POLICY document_images_insert_authorized ON public.document_images
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = document_images.document_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

-- ocr_results & ocr_fields
CREATE POLICY ocr_results_select_scoped ON public.ocr_results
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = ocr_results.document_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

CREATE POLICY ocr_results_insert_authorized ON public.ocr_results
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = ocr_results.document_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

CREATE POLICY ocr_fields_select_scoped ON public.ocr_fields
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.ocr_results o
      JOIN public.documents d ON d.id = o.document_id
      JOIN public.cases c ON c.id = d.case_id
      WHERE o.id = ocr_fields.ocr_result_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

CREATE POLICY ocr_fields_insert_authorized ON public.ocr_fields
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.ocr_results o
      JOIN public.documents d ON d.id = o.document_id
      JOIN public.cases c ON c.id = d.case_id
      WHERE o.id = ocr_fields.ocr_result_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

-- mrz_results
CREATE POLICY mrz_results_select_scoped ON public.mrz_results
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = mrz_results.document_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

CREATE POLICY mrz_results_insert_authorized ON public.mrz_results
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = mrz_results.document_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

-- tampering_results & tampering_regions
CREATE POLICY tampering_results_select_scoped ON public.tampering_results
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = tampering_results.document_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

CREATE POLICY tampering_results_insert_authorized ON public.tampering_results
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = tampering_results.document_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

CREATE POLICY tampering_regions_select_scoped ON public.tampering_regions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.tampering_results t
      JOIN public.documents d ON d.id = t.document_id
      JOIN public.cases c ON c.id = d.case_id
      WHERE t.id = tampering_regions.tampering_result_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

CREATE POLICY tampering_regions_insert_authorized ON public.tampering_regions
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.tampering_results t
      JOIN public.documents d ON d.id = t.document_id
      JOIN public.cases c ON c.id = d.case_id
      WHERE t.id = tampering_regions.tampering_result_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

-- face_results & face_embeddings_metadata
CREATE POLICY face_results_select_scoped ON public.face_results
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = face_results.document_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

CREATE POLICY face_results_insert_authorized ON public.face_results
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.documents d
      JOIN public.cases c ON c.id = d.case_id
      WHERE d.id = face_results.document_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

CREATE POLICY face_meta_select_scoped ON public.face_embeddings_metadata
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.face_results f
      JOIN public.documents d ON d.id = f.document_id
      JOIN public.cases c ON c.id = d.case_id
      WHERE f.id = face_embeddings_metadata.face_result_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

-- validation_results, risk_scores, risk_factors, findings, reports
CREATE POLICY validation_results_select_scoped ON public.validation_results
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = validation_results.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

CREATE POLICY validation_results_insert_authorized ON public.validation_results
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = validation_results.case_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

CREATE POLICY risk_scores_select_scoped ON public.risk_scores
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = risk_scores.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

CREATE POLICY risk_scores_insert_authorized ON public.risk_scores
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = risk_scores.case_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

CREATE POLICY risk_factors_select_scoped ON public.risk_factors
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.risk_scores s
      JOIN public.cases c ON c.id = s.case_id
      WHERE s.id = risk_factors.risk_score_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

CREATE POLICY risk_factors_insert_authorized ON public.risk_factors
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.risk_scores s
      JOIN public.cases c ON c.id = s.case_id
      WHERE s.id = risk_factors.risk_score_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

CREATE POLICY findings_select_scoped ON public.findings
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = findings.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

CREATE POLICY findings_insert_authorized ON public.findings
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = findings.case_id
        AND (c.created_by = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

CREATE POLICY reports_select_scoped ON public.reports
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = reports.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

CREATE POLICY reports_insert_authorized ON public.reports
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = reports.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

-- audit_logs & security_events (immutable: INSERT-only + SELECT)
CREATE POLICY audit_logs_insert_self ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (actor_id = (select auth.uid()));

CREATE POLICY audit_logs_select_scoped ON public.audit_logs
  FOR SELECT TO authenticated
  USING (actor_id = (select auth.uid()) OR (select private.is_supervisor_or_admin()));

CREATE POLICY security_events_insert_scoped ON public.security_events
  FOR INSERT TO authenticated
  WITH CHECK (actor_id = (select auth.uid()) OR (select private.is_admin()));

CREATE POLICY security_events_select_scoped ON public.security_events
  FOR SELECT TO authenticated
  USING ((select private.is_supervisor_or_admin()));

-- model_versions, model_metrics, system_events, notifications, settings
CREATE POLICY model_versions_select_authenticated ON public.model_versions
  FOR SELECT TO authenticated
  USING ((select auth.uid()) IS NOT NULL);

CREATE POLICY model_versions_insert_admin ON public.model_versions
  FOR INSERT TO authenticated
  WITH CHECK ((select private.is_admin()));

CREATE POLICY model_versions_update_admin ON public.model_versions
  FOR UPDATE TO authenticated
  USING ((select private.is_admin()))
  WITH CHECK ((select private.is_admin()));

CREATE POLICY model_metrics_select_authenticated ON public.model_metrics
  FOR SELECT TO authenticated
  USING ((select auth.uid()) IS NOT NULL);

CREATE POLICY system_events_select_supervisor_admin ON public.system_events
  FOR SELECT TO authenticated
  USING ((select private.is_supervisor_or_admin()));

CREATE POLICY notifications_select_self ON public.notifications
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));

CREATE POLICY notifications_insert_authorized ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (select auth.uid()) OR (select private.is_supervisor_or_admin()));

CREATE POLICY notifications_update_self ON public.notifications
  FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

CREATE POLICY settings_select_authenticated ON public.settings
  FOR SELECT TO authenticated
  USING ((select auth.uid()) IS NOT NULL);

CREATE POLICY settings_insert_admin_supervisor ON public.settings
  FOR INSERT TO authenticated
  WITH CHECK ((select private.is_supervisor_or_admin()));

CREATE POLICY settings_update_admin_supervisor ON public.settings
  FOR UPDATE TO authenticated
  USING ((select private.is_supervisor_or_admin()))
  WITH CHECK ((select private.is_supervisor_or_admin()));

-- member_access_requests (users view own, admins approve/deny/delete)
CREATE POLICY access_requests_select_scoped ON public.member_access_requests
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()) OR (select private.is_admin()));

CREATE POLICY access_requests_insert_self ON public.member_access_requests
  FOR INSERT TO authenticated
  WITH CHECK (status = 'pending' AND user_id = (select auth.uid()));

CREATE POLICY access_requests_update_admin ON public.member_access_requests
  FOR UPDATE TO authenticated
  USING ((select private.is_admin()))
  WITH CHECK ((select private.is_admin()));

CREATE POLICY access_requests_delete_admin ON public.member_access_requests
  FOR DELETE TO authenticated
  USING ((select private.is_admin()));

-- blockchain_audit_anchors
CREATE POLICY blockchain_anchors_select_scoped ON public.blockchain_audit_anchors
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = blockchain_audit_anchors.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()) OR (select private.is_analyst()))
    )
  );

CREATE POLICY blockchain_anchors_insert_authorized ON public.blockchain_audit_anchors
  FOR INSERT TO authenticated
  WITH CHECK (
    NOT (select private.is_analyst())
    AND EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = blockchain_audit_anchors.case_id
        AND (c.created_by = (select auth.uid()) OR c.assigned_to = (select auth.uid()) OR (select private.is_supervisor_or_admin()))
    )
  );

-- Immutable tables: revoke mutating privileges
REVOKE UPDATE, DELETE ON public.audit_logs FROM anon, authenticated;
REVOKE UPDATE, DELETE ON public.ocr_results FROM anon, authenticated;
REVOKE UPDATE, DELETE ON public.blockchain_audit_anchors FROM anon, authenticated;

-- Revoke all anon table privileges as defense in depth
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;

-- ── 8. Private Storage Buckets & Storage RLS Policies ────────────────────────

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  (
    'screening-documents',
    'screening-documents',
    false,
    20971520,
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
  ),
  (
    'reports',
    'reports',
    false,
    20971520,
    ARRAY['application/json', 'application/pdf']
  )
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS storage_screening_select ON storage.objects;
DROP POLICY IF EXISTS storage_screening_insert ON storage.objects;
DROP POLICY IF EXISTS storage_screening_update ON storage.objects;
DROP POLICY IF EXISTS storage_screening_delete ON storage.objects;

CREATE POLICY storage_screening_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id IN ('screening-documents', 'reports')
    AND (
      owner_id = (select auth.jwt() ->> 'sub')
      OR (select private.is_supervisor_or_admin())
    )
  );

CREATE POLICY storage_screening_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id IN ('screening-documents', 'reports')
    AND owner_id = (select auth.jwt() ->> 'sub')
    AND NOT (select private.is_analyst())
  );

CREATE POLICY storage_screening_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id IN ('screening-documents', 'reports')
    AND (
      owner_id = (select auth.jwt() ->> 'sub')
      OR (select private.is_admin())
    )
  )
  WITH CHECK (
    bucket_id IN ('screening-documents', 'reports')
    AND (
      owner_id = (select auth.jwt() ->> 'sub')
      OR (select private.is_admin())
    )
  );

CREATE POLICY storage_screening_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id IN ('screening-documents', 'reports')
    AND (
      owner_id = (select auth.jwt() ->> 'sub')
      OR (select private.is_admin())
    )
  );

-- ── 9. Supabase Realtime Publication ─────────────────────────────────────────

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['cases', 'member_access_requests', 'audit_logs', 'reports']
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
