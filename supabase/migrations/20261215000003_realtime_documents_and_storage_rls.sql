-- Add documents & document_images to supabase_realtime publication so newly
-- scanned/uploaded images synchronize immediately across open sessions, and allow
-- authorized case owners/analysts/supervisors to download linked storage evidence.

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.documents;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.document_images;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DROP POLICY IF EXISTS storage_screening_select ON storage.objects;
CREATE POLICY storage_screening_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = ANY (ARRAY['screening-documents'::text, 'reports'::text])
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
