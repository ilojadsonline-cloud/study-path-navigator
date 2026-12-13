REVOKE ALL ON FUNCTION public.keep_presence_for_expired_access() FROM PUBLIC, anon, authenticated;

DROP POLICY IF EXISTS "valid_access_required_study_sessions" ON public.study_sessions;
CREATE POLICY "valid_access_required_study_sessions" ON public.study_sessions
AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (public.has_any_valid_access((select auth.uid())));