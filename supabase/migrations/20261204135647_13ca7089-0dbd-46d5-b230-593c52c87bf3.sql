CREATE TABLE public.pagamentos_aplicados (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id text NOT NULL,
  curso_id uuid NOT NULL REFERENCES public.cursos(id),
  user_id uuid,
  plano_slug text,
  dias integer NOT NULL DEFAULT 0,
  paid_at timestamptz NOT NULL,
  expires_at_resultante timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payment_id, curso_id)
);
CREATE INDEX pagamentos_aplicados_user_id_idx ON public.pagamentos_aplicados (user_id);
CREATE INDEX pagamentos_aplicados_curso_id_idx ON public.pagamentos_aplicados (curso_id);

GRANT SELECT ON public.pagamentos_aplicados TO authenticated;
GRANT ALL ON public.pagamentos_aplicados TO service_role;

ALTER TABLE public.pagamentos_aplicados ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owner or admin can read applied payments"
ON public.pagamentos_aplicados FOR SELECT TO authenticated
USING ((select auth.uid()) = user_id OR (select public.has_role((select auth.uid()), 'admin')));

-- Pagamentos aprovados até aqui já foram contados no acesso atual.
INSERT INTO public.pagamentos_aplicados (payment_id, curso_id, user_id, plano_slug, dias, paid_at)
SELECT DISTINCT ON (pe.payment_id, c.id)
  pe.payment_id, c.id, pe.user_id, 'historico', 0,
  COALESCE((pe.raw_payload->>'date_approved')::timestamptz, pe.processed_at)
FROM public.payment_events pe CROSS JOIN public.cursos c
WHERE pe.status = 'approved' AND pe.payment_id IS NOT NULL
ORDER BY pe.payment_id, c.id, pe.processed_at
ON CONFLICT (payment_id, curso_id) DO NOTHING;