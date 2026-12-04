import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loader2, GraduationCap } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import { isCourseAccessValid, stackAccessDays } from "@/lib/access-validity";

interface CursoRow { id: string; slug: string; sigla: string; nome: string; visivel: boolean }

interface PlanoRow { slug: string; dias_acesso: number; cursos_slugs: string[] }
interface AcessoRow { curso_id: string; ativo: boolean; starts_at: string | null; expires_at: string | null }

let cursosCache: CursoRow[] | null = null;
let planosCache: PlanoRow[] | null = null;

// Toda liberação manual exige um pacote de dias: não existe acesso sem prazo.
const pacotesDoCurso = (slug: string): number[] => {
  const dias = (planosCache || [])
    .filter((p) => p.cursos_slugs?.includes(slug) && p.dias_acesso > 0)
    .map((p) => p.dias_acesso);
  const unicos = Array.from(new Set(dias)).sort((a, b) => a - b);
  return unicos.length ? unicos : [30, 365];
};

export function UserCursosCell({ userId }: { userId: string }) {
  const { toast } = useToast();
  const [cursos, setCursos] = useState<CursoRow[]>(cursosCache || []);
  const [rows, setRows] = useState<AcessoRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);

  const load = async () => {
    if (!cursosCache) {
      const { data } = await supabase
        .from("cursos")
        .select("id, slug, sigla, nome, visivel")
        .eq("ativo", true)
        .order("ordem");
      cursosCache = (data as CursoRow[]) || [];
    }
    if (!planosCache) {
      const { data } = await supabase
        .from("planos")
        .select("slug, dias_acesso, cursos_slugs")
        .eq("ativo", true);
      planosCache = (data as PlanoRow[]) || [];
    }
    setCursos(cursosCache);
    const { data: acc } = await supabase
      .from("acessos_curso")
      .select("curso_id, ativo, starts_at, expires_at")
      .eq("user_id", userId);
    setRows((acc as AcessoRow[]) || []);
    setLoading(false);
  };

  const now = Date.now();
  const rowOf = (cursoId: string) => rows.find((r) => r.curso_id === cursoId) || null;
  const acessos = rows.filter((r) => isCourseAccessValid(r, now)).map((r) => r.curso_id);

  useEffect(() => { void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [userId]);

  const remover = async (curso: CursoRow) => {
    setSaving(curso.id);
    const { error } = await supabase
      .from("acessos_curso")
      .update({ ativo: false })
      .eq("user_id", userId)
      .eq("curso_id", curso.id);
    if (error) toast({ title: "Erro ao remover acesso", description: error.message, variant: "destructive" });
    else await load();
    setSaving(null);
  };

  const conceder = async (curso: CursoRow, dias: number) => {
    setSaving(curso.id);
    const agora = Date.now();
    const atual = rowOf(curso.id);
    const valido = !!atual && isCourseAccessValid(atual, agora) && !!atual.expires_at;
    const expiresAt = stackAccessDays(atual, agora, dias);
    const { error } = await supabase
      .from("acessos_curso")
      .upsert(
        {
          user_id: userId, curso_id: curso.id, origem: "manual_admin", ativo: true,
          starts_at: valido && atual?.starts_at ? atual.starts_at : new Date(agora).toISOString(),
          expires_at: expiresAt,
        },
        { onConflict: "user_id,curso_id" },
      );
    if (error) toast({ title: "Erro ao conceder acesso", description: error.message, variant: "destructive" });
    else {
      toast({ title: `Acesso liberado até ${new Date(expiresAt).toLocaleDateString("pt-BR")}` });
      await load();
    }
    setSaving(null);
  };

  if (loading) return <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />;

  const ativos = cursos.filter((c) => acessos.includes(c.id));

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 px-1.5 gap-1">
          {ativos.length === 0 ? (
            <span className="text-xs text-muted-foreground">—</span>
          ) : (
            ativos.map((c) => (
              <Badge key={c.id} variant="secondary" className="text-[10px] px-1.5">{c.sigla}</Badge>
            ))
          )}
          <GraduationCap className="w-3.5 h-3.5 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 bg-popover z-50 space-y-2">
        <p className="text-xs font-semibold">Acesso por curso</p>
        {cursos.map((c) => {
          const tem = acessos.includes(c.id);
          const row = rowOf(c.id);
          return (
            <div key={c.id} className="space-y-1 border-b border-border/50 pb-2 last:border-0 last:pb-0">
              <p className="text-xs font-medium truncate">{c.nome}</p>
              <p className={`text-[10px] ${tem ? "text-success" : "text-muted-foreground"}`}>
                {tem
                  ? row?.expires_at
                    ? `Vence em ${new Date(row.expires_at).toLocaleDateString("pt-BR")}`
                    : "Sem vencimento definido — escolha um pacote"
                  : row?.expires_at && row.ativo
                    ? `Venceu em ${new Date(row.expires_at).toLocaleDateString("pt-BR")}`
                    : "Sem acesso válido"}
              </p>
              <div className="flex flex-wrap gap-1">
                {pacotesDoCurso(c.slug).map((dias) => (
                  <Button
                    key={dias}
                    size="sm"
                    variant="default"
                    className="h-7 text-[11px] px-2"
                    disabled={saving === c.id}
                    title={tem ? "Soma ao prazo que ainda resta" : "Conta a partir de hoje"}
                    onClick={() => conceder(c, dias)}
                  >
                    {saving === c.id ? <Loader2 className="w-3 h-3 animate-spin" /> : `+${dias} dias`}
                  </Button>
                ))}
                {tem && (
                  <Button size="sm" variant="outline" className="h-7 text-[11px] px-2" disabled={saving === c.id} onClick={() => remover(c)}>
                    Remover
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
