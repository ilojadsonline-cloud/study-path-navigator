import { createContext, useContext, useEffect, useMemo, useState, ReactNode, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { CourseAccess, isCourseAccessValid } from "@/lib/access-validity";

export interface Curso {
  id: string;
  slug: string;
  nome: string;
  sigla: string;
  cor: string;
  ordem: number;
  ativo: boolean;
  visivel: boolean;
}

interface CursoContextType {
  cursos: Curso[];            // cursos que o usuário pode acessar
  todosCursos: Curso[];       // todos os cursos ativos (para a tela de escolha)
  cursoAtivo: Curso | null;
  cursoId: string | null;
  cursoSlug: string;
  setCursoSlug: (slug: string) => void;
  temAcesso: (curso: Curso | null) => boolean;
  loading: boolean;
  refresh: () => Promise<void>;
}


const STORAGE_KEY = "choa.curso.slug";
const DEFAULT_SLUG = "pmto";

const CursoContext = createContext<CursoContextType>({
  cursos: [],
  todosCursos: [],
  cursoAtivo: null,
  cursoId: null,
  cursoSlug: DEFAULT_SLUG,
  setCursoSlug: () => {},
  temAcesso: () => false,
  loading: true,
  refresh: async () => {},
});


export const useCurso = () => useContext(CursoContext);

/**
 * Filtro reutilizável para tabelas de conteúdo com coluna `curso_id`.
 * Registros legados (sem curso definido) pertencem ao CHOA PMTO — por isso só
 * são incluídos quando o curso ativo é o PMTO. Nos demais cursos o conteúdo
 * fica totalmente individualizado.
 */
export const cursoOrFilter = (cursoId: string | null, slug: string = DEFAULT_SLUG) => {
  if (!cursoId) return null;
  return slug === DEFAULT_SLUG
    ? `curso_id.eq.${cursoId},curso_id.is.null`
    : `curso_id.eq.${cursoId}`;
};


export function CursoProvider({ children }: { children: ReactNode }) {
  const { user, isAdmin, subscribed, subscriptionEnd } = useAuth();
  const [todos, setTodos] = useState<Curso[]>([]);
  const [acessos, setAcessos] = useState<CourseAccess[]>([]);
  const [now, setNow] = useState(Date.now);
  // true quando o usuário NÃO possui nenhum registro em acessos_curso.
  // Só nesse caso aplicamos o fallback legado (assinantes antigos do PMTO).
  const [semRegistroAcesso, setSemRegistroAcesso] = useState(false);
  const [loading, setLoading] = useState(true);
  const [slug, setSlug] = useState<string>(() => localStorage.getItem(STORAGE_KEY) || DEFAULT_SLUG);

  const load = useCallback(async () => {
    setLoading(true);
    const { data: cursosData } = await supabase
      .from("cursos")
      .select("id, slug, nome, sigla, cor, ordem, ativo, visivel")
      .order("ordem");
    setTodos(((cursosData as Curso[]) || []).filter((c) => c.ativo));

    if (user) {
      // O pagamento pode acontecer antes do cadastro. Nesse caso o webhook não
      // encontra o usuário; ao primeiro login reconciliamos o plano pago com o
      // curso correto antes de carregar os acessos.
      const { error: reconciliationError } = await supabase.functions.invoke("reconcile-mp-course-access", {
        body: {},
      });
      if (reconciliationError) {
        console.warn("Falha ao reconciliar acesso do Mercado Pago", reconciliationError);
      }
      const { data } = await supabase
        .from("acessos_curso")
        .select("curso_id, ativo, starts_at, expires_at")
        .eq("user_id", user.id);
      const rows: CourseAccess[] = data || [];
      setNow(Date.now());
      setSemRegistroAcesso(rows.length === 0);
      setAcessos(rows);
    } else {
      setAcessos([]);
      setSemRegistroAcesso(false);
    }
    setLoading(false);
  }, [user]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!user) return;
    const updateClock = () => setNow(Date.now());
    const refreshAccess = async () => {
      updateClock();
      const { data, error } = await supabase.from("acessos_curso")
        .select("curso_id, ativo, starts_at, expires_at").eq("user_id", user.id);
      if (!error && data) {
        setAcessos(data);
        setSemRegistroAcesso(data.length === 0);
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshAccess();
    };
    const interval = setInterval(() => void refreshAccess(), 60_000);
    const deadlines = acessos.flatMap(a => [a.starts_at, a.expires_at])
      .filter((value): value is string => Boolean(value))
      .map(value => Date.parse(value)).filter(value => value > Date.now());
    if (subscriptionEnd && Date.parse(subscriptionEnd) > Date.now()) deadlines.push(Date.parse(subscriptionEnd));
    const next = deadlines.length ? Math.min(...deadlines) : null;
    const timer = next === null ? null : setTimeout(updateClock, Math.min(next - Date.now() + 1, 2_147_483_647));
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(interval);
      if (timer !== null) clearTimeout(timer);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [user, acessos, subscriptionEnd, now]);

  const temAcesso = useCallback(
    (curso: Curso | null) => {
      if (!curso) return false;
      if (isAdmin) return true;
      // REGRA: o acesso é SEMPRE individualizado por curso comprado.
      if (acessos.some(a => a.curso_id === curso.id && isCourseAccessValid(a, now))) return true;
      // Legado: assinantes antigos, sem NENHUM registro em acessos_curso,
      // mantêm o CHOA PMTO. Quem já tem registro (ex.: comprou o CBMTO)
      // nunca herda o PMTO por este fallback.
      if (subscribed && subscriptionEnd && Date.parse(subscriptionEnd) > now && semRegistroAcesso && curso.slug === DEFAULT_SLUG) return true;
      return false;
    },
    [acessos, isAdmin, subscribed, subscriptionEnd, semRegistroAcesso, now],
  );

  const cursos = useMemo(() => {
    if (isAdmin) return todos;
    // Somente cursos efetivamente liberados para o usuário.
    return todos.filter((c) => temAcesso(c));
  }, [todos, isAdmin, temAcesso]);

  // Presença online: só conta quem tem acesso válido a algum curso (ou admin).
  // Aluno vencido que apenas abre a tela de escolha/pagamento não é "online".
  const podeRegistrarPresenca = Boolean(user) && !loading && cursos.length > 0;
  useEffect(() => {
    if (!user || !podeRegistrarPresenca) return;
    const updatePresence = () => {
      void supabase.from("profiles")
        .update({ last_seen_at: new Date().toISOString() } as never)
        .eq("user_id", user.id).then(() => {});
    };
    updatePresence();
    const interval = setInterval(updatePresence, 2 * 60_000);
    return () => clearInterval(interval);
  }, [user, podeRegistrarPresenca]);

  const cursoAtivo = useMemo(() => {
    if (cursos.length === 0) return null;
    return cursos.find((c) => c.slug === slug) || cursos.find((c) => c.slug === DEFAULT_SLUG) || cursos[0];
  }, [cursos, slug]);

  const setCursoSlug = useCallback((s: string) => {
    localStorage.setItem(STORAGE_KEY, s);
    setSlug(s);
  }, []);


  return (
    <CursoContext.Provider
      value={{
        cursos,
        todosCursos: todos,
        cursoAtivo,
        cursoId: cursoAtivo?.id ?? null,
        cursoSlug: cursoAtivo?.slug ?? slug,
        setCursoSlug,
        temAcesso,
        loading,
        refresh: load,
      }}
    >

      {children}
    </CursoContext.Provider>
  );
}
