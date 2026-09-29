import { useEffect, useState, useCallback, useRef } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useCurso, cursoOrFilter } from "@/contexts/CursoContext";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Loader2, RefreshCw, CheckCircle2, Trash2, Eye, Clock, CheckCheck, ShieldCheck, AlertTriangle, Pencil } from "lucide-react";
import { FormattedText } from "@/components/FormattedText";
import { htmlToPlainText } from "@/lib/sanitize-html";
import { QuestionEditDialog } from "./QuestionEditDialog";
import type { Questao } from "./AdminQuestoesTab";

const PAGE_SIZE = 50;
const LETRAS = ["A", "B", "C", "D", "E"];

type PendingQuestao = {
  id: number;
  disciplina: string;
  assunto: string;
  dificuldade: string;
  enunciado: string;
  alt_a: string; alt_b: string; alt_c: string; alt_d: string; alt_e: string;
  gabarito: number;
  comentario: string;
  created_at: string;
};

type AuditInfo = {
  status: string;
  risk_level: string | null;
  ai_summary: string | null;
};

const SELECT_COLS = "id,disciplina,assunto,dificuldade,enunciado,alt_a,alt_b,alt_c,alt_d,alt_e,gabarito,comentario,created_at";

function AuditBadge({ info }: { info?: AuditInfo }) {
  if (!info) return null;
  const s = info.status;
  let label = "Auditada";
  let cls = "border-primary/40 text-primary";
  let Icon = ShieldCheck;
  if (s === "approved") { label = "OK na auditoria"; cls = "border-emerald-500/40 text-emerald-500"; Icon = CheckCircle2; }
  else if (s === "auto_fixed") { label = "Corrigida"; cls = "border-sky-500/40 text-sky-500"; Icon = ShieldCheck; }
  else if (s === "manual_review" || s === "error") { label = "Revisar"; cls = "border-amber-500/50 text-amber-500"; Icon = AlertTriangle; }
  else if (s === "soft_deleted") { label = "Sugerido excluir"; cls = "border-destructive/50 text-destructive"; Icon = Trash2; }
  return (
    <Badge variant="outline" className={`text-[10px] gap-1 ${cls}`} title={info.ai_summary ?? undefined}>
      <Icon className="w-3 h-3" /> {label}
    </Badge>
  );
}


export function PendingPublicationCard() {
  const [rows, setRows] = useState<PendingQuestao[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const [disciplinas, setDisciplinas] = useState<string[]>([]);
  const [filterDisc, setFilterDisc] = useState<string>("all");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<PendingQuestao | null>(null);
  const [editQuestion, setEditQuestion] = useState<Questao | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [rowBusy, setRowBusy] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [auditing, setAuditing] = useState(false);
  const [auditProgress, setAuditProgress] = useState<{ done: number; total: number } | null>(null);
  const [audits, setAudits] = useState<Record<number, AuditInfo>>({});
  const auditStopRef = useRef(false);

  const loadAudits = useCallback(async (ids: number[]) => {
    if (ids.length === 0) { setAudits({}); return; }
    const { data } = await supabase
      .from("question_audits")
      .select("questao_id,status,risk_level,ai_summary,created_at")
      .in("questao_id", ids)
      .order("created_at", { ascending: false });
    const map: Record<number, AuditInfo> = {};
    for (const a of (data as any[]) || []) {
      // mantém apenas a auditoria mais recente por questão (lista já vem desc)
      if (!map[a.questao_id]) {
        map[a.questao_id] = { status: a.status, risk_level: a.risk_level, ai_summary: a.ai_summary };
      }
    }
    setAudits(map);
  }, []);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const { cursoId, cursoSlug } = useCurso();
  const load = useCallback(async (p: number, disc: string) => {
    setLoading(true);
    try {
      const from = p * PAGE_SIZE;
      let q = supabase
        .from("questoes")
        .select(SELECT_COLS, { count: "exact" })
        .eq("audit_status", "pending")
        .order("id", { ascending: false })
        .range(from, from + PAGE_SIZE - 1);
      if (disc !== "all") q = q.eq("disciplina", disc);
      const cf = cursoOrFilter(cursoId, cursoSlug);
      if (cf) q = q.or(cf);
      const { data, error, count } = await q;
      if (error) throw error;
      const list = (data as PendingQuestao[]) || [];
      setRows(list);
      setTotal(count ?? 0);
      setPage(p);
      loadAudits(list.map((r) => r.id));
    } catch (e: any) {
      toast.error("Erro ao carregar pendentes", { description: e.message });
    }
    setLoading(false);
  }, [loadAudits, cursoId, cursoSlug]);

  useEffect(() => {
    load(0, "all");
    supabase.rpc("list_disciplinas", { p_curso_id: cursoId }).then(({ data }) => {
      if (data) {
        const list = (data as { disciplina: string }[]).map((d) => d.disciplina);
        // POP é exclusivo do CHOA PMTO (sigiloso) — o admin precisa filtrá-lo lá.
        if (cursoSlug === "pmto" && !list.includes("POP")) list.push("POP");
        setDisciplinas(list);
      }
    });
  }, [load, cursoId, cursoSlug]);

  const onDiscChange = (v: string) => {
    setFilterDisc(v);
    setSelected(new Set());
    load(0, v);
  };

  const goToPage = (p: number) => {
    const clamped = Math.min(Math.max(0, p), totalPages - 1);
    load(clamped, filterDisc);
  };

  const toggleOne = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const pageAllSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const togglePage = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (pageAllSelected) rows.forEach((r) => next.delete(r.id));
      else rows.forEach((r) => next.add(r.id));
      return next;
    });
  };

  // Seleciona TODAS as pendentes que batem com o filtro atual (só ids — leve)
  const selectAllMatching = async () => {
    setBusy(true);
    try {
      const ids: number[] = [];
      const STEP = 1000;
      for (let offset = 0; ; offset += STEP) {
        let q = supabase
          .from("questoes")
          .select("id")
          .eq("audit_status", "pending")
          .order("id", { ascending: false })
          .range(offset, offset + STEP - 1);
        if (filterDisc !== "all") q = q.eq("disciplina", filterDisc);
        const cf = cursoOrFilter(cursoId, cursoSlug);
        if (cf) q = q.or(cf);
        const { data, error } = await q;
        if (error) throw error;
        if (!data || data.length === 0) break;
        ids.push(...data.map((d: any) => d.id));
        if (data.length < STEP) break;
      }
      setSelected(new Set(ids));
      toast.success(`${ids.length} questão(ões) selecionada(s)`);
    } catch (e: any) {
      toast.error("Erro ao selecionar todas", { description: e.message });
    }
    setBusy(false);
  };

  const clearSelection = () => setSelected(new Set());

  const publishSelected = async () => {
    if (selected.size === 0) return;
    setBusy(true);
    try {
      const ids = Array.from(selected);
      const CHUNK = 200;
      let done = 0;
      for (let i = 0; i < ids.length; i += CHUNK) {
        const slice = ids.slice(i, i + CHUNK);
        const { error } = await supabase
          .from("questoes")
          .update({ audit_status: "approved", audit_status_updated_at: new Date().toISOString() })
          .in("id", slice);
        if (error) throw error;
        done += slice.length;
      }
      toast.success(`${done} questão(ões) publicada(s)`);
      setSelected(new Set());
      load(page, filterDisc);
    } catch (e: any) {
      toast.error("Erro ao publicar", { description: e.message });
    }
    setBusy(false);
  };

  const deleteSelected = async () => {
    if (selected.size === 0) return;
    setBusy(true);
    setConfirmDelete(false);
    try {
      const ids = Array.from(selected);
      const { data, error } = await supabase.rpc("excluir_questoes_por_ids", { p_ids: ids });
      if (error) throw error;
      toast.success(`${data ?? ids.length} questão(ões) excluída(s)`);
      setSelected(new Set());
      load(page, filterDisc);
    } catch (e: any) {
      toast.error("Erro ao excluir", { description: e.message });
    }
    setBusy(false);
  };

  const auditSelected = async () => {
    if (selected.size === 0) return;
    const ids = Array.from(selected);
    auditStopRef.current = false;
    setAuditing(true);
    setAuditProgress({ done: 0, total: ids.length });
    try {
      const { data, error } = await supabase.functions.invoke("audit-questions", {
        body: { action: "start", mode: "selected", question_ids: ids, limit: ids.length, keep_pending: true, curso_id: cursoId, curso_slug: cursoSlug },
      });
      if (error) throw error;
      const job = data?.job;
      if (!job?.id) throw new Error("Não foi possível iniciar a auditoria");
      toast.success(`Auditoria iniciada — ${job.total ?? ids.length} questão(ões)`);

      let consecutiveFailures = 0;
      while (!auditStopRef.current) {
        try {
          const res = await supabase.functions.invoke("audit-questions", {
            body: { action: "run", job_id: job.id },
          });
          if (res.error) throw res.error;
          consecutiveFailures = 0;
          const cj = res.data?.job;
          if (cj) setAuditProgress({ done: cj.processed ?? 0, total: cj.total ?? ids.length });
          if (res.data?.done) {
            toast.success("Auditoria das selecionadas concluída!");
            break;
          }
        } catch (e: any) {
          consecutiveFailures++;
          if (consecutiveFailures >= 3) {
            toast.error(`Auditoria pausada após falhas repetidas: ${e.message}`);
            break;
          }
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
      setSelected(new Set());
      load(page, filterDisc);
    } catch (e: any) {
      toast.error("Erro ao auditar", { description: e.message });
    }
    setAuditing(false);
    setAuditProgress(null);
  };

  const publishOne = async (id: number) => {
    setRowBusy(id);
    try {
      const { error } = await supabase
        .from("questoes")
        .update({ audit_status: "approved", audit_status_updated_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw error;
      toast.success(`Questão #${id} publicada`);
      setView(null);
      load(page, filterDisc);
    } catch (e: any) {
      toast.error("Erro ao publicar", { description: e.message });
    }
    setRowBusy(null);
  };

  const deleteOne = async (id: number) => {
    setRowBusy(id);
    try {
      const { error } = await supabase.rpc("excluir_questoes_por_ids", { p_ids: [id] });
      if (error) throw error;
      toast.success(`Questão #${id} excluída`);
      setView(null);
      load(page, filterDisc);
    } catch (e: any) {
      toast.error("Erro ao excluir", { description: e.message });
    }
    setRowBusy(null);
  };

  const saveEdit = async () => {
    if (!editQuestion) return;
    setSavingEdit(true);
    try {
      const { data, error } = await supabase.functions.invoke("admin-manage-users", {
        body: {
          action: "update_question",
          question_id: editQuestion.id,
          updates: {
            enunciado: editQuestion.enunciado,
            alt_a: editQuestion.alt_a, alt_b: editQuestion.alt_b, alt_c: editQuestion.alt_c,
            alt_d: editQuestion.alt_d, alt_e: editQuestion.alt_e,
            gabarito: editQuestion.gabarito, comentario: editQuestion.comentario,
            disciplina: editQuestion.disciplina, assunto: editQuestion.assunto, dificuldade: editQuestion.dificuldade,
          },
        },
      });
      if (error) throw error;
      if ((data as any)?.error) throw new Error((data as any).error);
      toast.success(`Questão #${editQuestion.id} atualizada`);
      setEditQuestion(null);
      load(page, filterDisc);
    } catch (e: any) {
      toast.error("Erro ao salvar", { description: e.message });
    }
    setSavingEdit(false);
  };

  return (
    <Card className="glass-card border-warning/30">
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2 flex-wrap">
          <span className="flex items-center gap-2">
            <Clock className="w-5 h-5 text-warning" />
            Pendentes de publicação
            <Badge variant="secondary" className="ml-1">{total}</Badge>
          </span>
          <Button variant="outline" size="sm" onClick={() => load(page, filterDisc)} disabled={loading || busy}>
            <RefreshCw className={`w-3.5 h-3.5 mr-1 ${loading ? "animate-spin" : ""}`} /> Atualizar
          </Button>
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          Questões recém-geradas ficam aqui e <strong>não aparecem para os alunos</strong> até você publicá-las.
          Revise, selecione em lote e publique as boas — ou exclua as ruins.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Controles */}
        <div className="flex flex-wrap items-center gap-2">
          <Select value={filterDisc} onValueChange={onDiscChange}>
            <SelectTrigger className="w-56 h-9"><SelectValue placeholder="Disciplina" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas as disciplinas</SelectItem>
              {disciplinas.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button variant="secondary" size="sm" onClick={selectAllMatching} disabled={busy || loading || total === 0}>
            <CheckCheck className="w-3.5 h-3.5 mr-1" /> Selecionar todas ({total})
          </Button>
          {selected.size > 0 && (
            <Button variant="ghost" size="sm" onClick={clearSelection} disabled={busy}>
              Limpar seleção
            </Button>
          )}
          <div className="flex-1" />
          <Button
            size="sm"
            variant="secondary"
            onClick={auditSelected}
            disabled={busy || auditing || selected.size === 0}
          >
            {auditing ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5 mr-1" />}
            {auditing && auditProgress
              ? `Auditando ${auditProgress.done}/${auditProgress.total}`
              : `Auditar selecionadas (${selected.size})`}
          </Button>
          <Button
            size="sm"
            className="gradient-primary text-primary-foreground font-bold"
            onClick={publishSelected}
            disabled={busy || auditing || selected.size === 0}
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5 mr-1" />}
            Publicar selecionadas ({selected.size})
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => setConfirmDelete(true)}
            disabled={busy || selected.size === 0}
          >
            <Trash2 className="w-3.5 h-3.5 mr-1" /> Excluir ({selected.size})
          </Button>
        </div>

        {/* Lista */}
        {loading ? (
          <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
        ) : rows.length === 0 ? (
          <div className="text-center text-sm text-muted-foreground py-10">
            Nenhuma questão pendente de publicação. 🎉
          </div>
        ) : (
          <div className="rounded-lg border border-border/50 overflow-hidden">
            <div className="flex items-center gap-3 px-3 py-2 bg-muted/40 border-b border-border/50">
              <Checkbox checked={pageAllSelected} onCheckedChange={togglePage} />
              <span className="text-xs text-muted-foreground">Selecionar página ({rows.length})</span>
            </div>
            <div className="divide-y divide-border/40 max-h-[480px] overflow-y-auto">
              {rows.map((r) => (
                <div key={r.id} className="flex items-start gap-3 px-3 py-2.5 hover:bg-muted/20">
                  <Checkbox className="mt-1" checked={selected.has(r.id)} onCheckedChange={() => toggleOne(r.id)} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap mb-0.5">
                      <span className="text-[11px] font-mono text-muted-foreground">#{r.id}</span>
                      <Badge variant="outline" className="text-[10px]">{r.disciplina}</Badge>
                      <span className="text-[11px] text-muted-foreground truncate">{r.assunto}</span>
                      <AuditBadge info={audits[r.id]} />
                    </div>
                    <p className="text-sm line-clamp-2">{htmlToPlainText(r.enunciado)}</p>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <Button size="icon" variant="ghost" className="h-7 w-7" title="Visualizar" onClick={() => setView(r)}>
                      <Eye className="w-3.5 h-3.5" />
                    </Button>
                    <Button size="icon" variant="ghost" className="h-7 w-7" title="Editar" onClick={() => setEditQuestion(r as unknown as Questao)}>
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                    <Button size="icon" variant="ghost" className="h-7 w-7 text-emerald-500 hover:text-emerald-500" title="Publicar" disabled={rowBusy === r.id} onClick={() => publishOne(r.id)}>
                      {rowBusy === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                    </Button>
                    <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive hover:text-destructive" title="Excluir" disabled={rowBusy === r.id} onClick={() => deleteOne(r.id)}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Paginação */}
        {!loading && total > 0 && (
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="text-xs text-muted-foreground">
              Página {page + 1} de {totalPages} · {selected.size} selecionada(s)
            </span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={page <= 0 || busy} onClick={() => goToPage(page - 1)}>Anterior</Button>
              <Button variant="outline" size="sm" disabled={page + 1 >= totalPages || busy} onClick={() => goToPage(page + 1)}>Próxima</Button>
            </div>
          </div>
        )}
      </CardContent>

      {/* Visualizar */}
      <Dialog open={!!view} onOpenChange={() => setView(null)}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-sm font-mono text-muted-foreground">Questão #{view?.id}</DialogTitle>
          </DialogHeader>
          {view && (
            <div className="space-y-4">
              <div>
                <p className="text-xs text-muted-foreground mb-1">{view.disciplina} · {view.assunto} · {view.dificuldade}</p>
                <FormattedText text={view.enunciado} className="text-sm" />
              </div>
              <div className="space-y-2">
                {[view.alt_a, view.alt_b, view.alt_c, view.alt_d, view.alt_e].map((alt, i) => (
                  <div key={i} className={`flex items-start gap-2 p-2 rounded-lg text-sm ${i === view.gabarito ? "bg-primary/10 border border-primary/30" : "bg-muted/30"}`}>
                    <span className="font-bold text-xs mt-0.5" translate="no">{LETRAS[i]})</span>
                    <FormattedText text={alt} className="text-sm" />
                    {i === view.gabarito && <CheckCircle2 className="w-4 h-4 text-primary shrink-0 ml-auto" />}
                  </div>
                ))}
              </div>
              <div className="bg-muted/30 rounded-lg p-3">
                <p className="text-xs font-semibold text-muted-foreground mb-1">Comentário:</p>
                <FormattedText text={view.comentario} className="text-sm" />
              </div>
              <div className="flex gap-2 justify-end">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => { setEditQuestion(view as unknown as Questao); setView(null); }}
                >
                  <Pencil className="w-3.5 h-3.5 mr-1" /> Editar
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="text-destructive hover:text-destructive border-destructive/40"
                  disabled={rowBusy === view.id}
                  onClick={() => deleteOne(view.id)}
                >
                  <Trash2 className="w-3.5 h-3.5 mr-1" /> Excluir
                </Button>
                <Button
                  size="sm"
                  className="gradient-primary text-primary-foreground font-bold"
                  disabled={rowBusy === view.id}
                  onClick={() => publishOne(view.id)}
                >
                  <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Publicar
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Confirmar exclusão */}
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir {selected.size} questão(ões)?</AlertDialogTitle>
            <AlertDialogDescription>
              As questões serão removidas (com snapshot reversível) e não serão publicadas. Esta ação pode ser revertida pelo histórico.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={deleteSelected} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Editar questão */}
      <QuestionEditDialog
        question={editQuestion}
        onClose={() => setEditQuestion(null)}
        onSave={saveEdit}
        saving={savingEdit}
        onChange={setEditQuestion}
      />
    </Card>
  );
}
