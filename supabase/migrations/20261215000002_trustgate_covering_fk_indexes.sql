-- Covering indexes for remaining foreign keys reported by Supabase performance advisor
CREATE INDEX IF NOT EXISTS idx_blockchain_audit_anchors_document_id ON public.blockchain_audit_anchors (document_id);
CREATE INDEX IF NOT EXISTS idx_member_access_requests_approved_by ON public.member_access_requests (approved_by);
CREATE INDEX IF NOT EXISTS idx_model_metrics_model_version_id ON public.model_metrics (model_version_id);
CREATE INDEX IF NOT EXISTS idx_notifications_case_id ON public.notifications (case_id);
CREATE INDEX IF NOT EXISTS idx_profiles_approved_by ON public.profiles (approved_by);
CREATE INDEX IF NOT EXISTS idx_reports_generated_by ON public.reports (generated_by);
CREATE INDEX IF NOT EXISTS idx_security_events_actor_id ON public.security_events (actor_id);
CREATE INDEX IF NOT EXISTS idx_settings_updated_by ON public.settings (updated_by);
CREATE INDEX IF NOT EXISTS idx_user_roles_assigned_by ON public.user_roles (assigned_by);
