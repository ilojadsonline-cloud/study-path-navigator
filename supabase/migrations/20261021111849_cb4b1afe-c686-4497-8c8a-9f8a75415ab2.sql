UPDATE public.acessos_curso ac
SET expires_at = GREATEST(
  ac.starts_at + interval '90 days',
  NULLIF(u.raw_app_meta_data->>'access_expires_at', '')::timestamptz,
  (SELECT max(t.trial_ends_at) FROM public.trial_usage t WHERE t.user_id = ac.user_id AND t.converted_to_paid = true)
), updated_at = now()
FROM auth.users u
WHERE ac.user_id = u.id AND ac.origem = 'migracao' AND ac.plano_slug = 'pmto-trimestral' AND ac.expires_at IS NULL;

CREATE OR REPLACE FUNCTION public.has_curso_access(_curso_slug text, _user_id uuid DEFAULT auth.uid())
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
SELECT public.has_role(_user_id, 'admin') OR EXISTS (
 SELECT 1 FROM public.acessos_curso ac JOIN public.cursos c ON c.id = ac.curso_id
 WHERE ac.user_id = _user_id AND c.slug = _curso_slug AND ac.ativo = true
 AND ac.starts_at <= now() AND (ac.expires_at IS NULL OR ac.expires_at > now())
);
$$;

CREATE POLICY course_access_required_questions ON public.questoes AS RESTRICTIVE FOR SELECT TO authenticated
USING (public.has_curso_access(COALESCE((SELECT slug FROM public.cursos WHERE id = curso_id), 'pmto')));
CREATE POLICY course_access_required_videos ON public.bizuaulas_videos AS RESTRICTIVE FOR SELECT TO authenticated
USING (public.has_curso_access(COALESCE((SELECT slug FROM public.cursos WHERE id = curso_id), 'pmto')));
CREATE POLICY course_access_required_maps ON public.mapas_mentais AS RESTRICTIVE FOR SELECT TO authenticated
USING (public.has_curso_access(COALESCE((SELECT slug FROM public.cursos WHERE id = curso_id), 'pmto')));
CREATE POLICY course_access_required_legal_texts ON public.discipline_legal_texts AS RESTRICTIVE FOR SELECT TO public
USING (public.has_curso_access(COALESCE((SELECT slug FROM public.cursos WHERE id = curso_id), 'pmto')));
CREATE POLICY course_access_required_weekly_exams ON public.simulados_semanais AS RESTRICTIVE FOR SELECT TO authenticated
USING (public.has_curso_access(COALESCE((SELECT slug FROM public.cursos WHERE id = curso_id), 'pmto')));

DO $$
BEGIN
 IF EXISTS (
  SELECT 1 FROM public.acessos_curso ac JOIN public.cursos c ON c.id=ac.curso_id
  WHERE ac.expires_at <= now() AND NOT public.has_role(ac.user_id, 'admin')
  AND public.has_curso_access(c.slug, ac.user_id)
 ) THEN RAISE EXCEPTION 'Expired access must not authorize course content'; END IF;
 IF EXISTS (SELECT 1 FROM public.acessos_curso WHERE origem='migracao' AND plano_slug='pmto-trimestral' AND expires_at IS NULL)
 THEN RAISE EXCEPTION 'Legacy quarterly access must have a finite expiration'; END IF;
END $$;