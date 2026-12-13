CREATE OR REPLACE FUNCTION public.has_any_valid_access(_user_id uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
SELECT public.has_role(_user_id, 'admin') OR EXISTS (
  SELECT 1 FROM public.acessos_curso ac
  WHERE ac.user_id = _user_id AND ac.ativo = true
    AND ac.starts_at <= now() AND ac.expires_at IS NOT NULL AND ac.expires_at > now()
);
$$;

REVOKE ALL ON FUNCTION public.has_any_valid_access(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_any_valid_access(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "valid_access_required_study_sessions" ON public.study_sessions;
CREATE POLICY "valid_access_required_study_sessions" ON public.study_sessions
AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (public.has_any_valid_access(auth.uid()));

CREATE OR REPLACE FUNCTION public.keep_presence_for_expired_access()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF NEW.last_seen_at IS DISTINCT FROM OLD.last_seen_at
     AND NOT public.has_any_valid_access(NEW.user_id) THEN
    NEW.last_seen_at := OLD.last_seen_at;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_keep_presence_for_expired ON public.profiles;
CREATE TRIGGER profiles_keep_presence_for_expired
BEFORE UPDATE OF last_seen_at ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.keep_presence_for_expired_access();