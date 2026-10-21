import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
    status,
  });
}

interface Tentativa {
  id: string;
  simulado_id: string;
  user_id: string;
  started_at: string;
  finished_at: string | null;
  respostas: Record<string, number>;
  acertos: number;
  pontuacao: number;
  status: string;
}

function computeScore(
  respostas: Record<string, number>,
  questoes: { id: string; gabarito: number; anulada?: boolean }[],
  valorQuestao: number,
) {
  let acertos = 0;
  for (const q of questoes) {
    // Questão anulada: todos pontuam nela, independentemente da resposta.
    if (q.anulada) { acertos++; continue; }
    const r = respostas?.[q.id];
    if (typeof r === "number" && r === q.gabarito) acertos++;
  }
  return { acertos, pontuacao: Number((acertos * valorQuestao).toFixed(2)) };
}

function remainingSeconds(t: Tentativa, durMin: number, endsAt: string): number {
  const now = Date.now();
  const started = new Date(t.started_at).getTime();
  const byDuration = durMin * 60 * 1000 - (now - started);
  const byWindow = new Date(endsAt).getTime() - now;
  return Math.floor(Math.min(byDuration, byWindow) / 1000);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData } = await userClient.auth.getUser();
    const user = userData?.user;
    if (!user) return json({ error: "unauthorized" }, 401);

    const admin = createClient(SUPABASE_URL, SERVICE_KEY);
    const body = await req.json().catch(() => ({}));
    const action = body.action as string;

    // ── localizar simulado(s) ativo(s) ──
    let cursoId = (body.curso_id as string | undefined) ?? null;
    let cursoSlug = ((body.curso_slug as string | undefined) ?? "pmto").toLowerCase();
    const { data: adminRole, error: roleError } = await admin.rpc("has_role", { _user_id: user.id, _role: "admin" });
    if (roleError) return json({ error: "Não foi possível verificar seu acesso." }, 503);
    if (!adminRole) {
      // Resolve the actual exam/course server-side, never trust a caller's slug.
      if (body.simulado_id) {
        const { data: exam } = await admin.from("simulados_semanais").select("curso_id")
          .eq("id", body.simulado_id).maybeSingle();
        if (!exam) return json({ error: "Simulado indisponível." }, 404);
        cursoId = exam.curso_id;
        if (!cursoId) cursoSlug = "pmto";
      }
      let courseQuery = admin.from("cursos").select("id, slug");
      courseQuery = cursoId ? courseQuery.eq("id", cursoId) : courseQuery.eq("slug", cursoSlug);
      const { data: course } = await courseQuery.maybeSingle();
      if (!course) return json({ error: "Curso indisponível." }, 403);
      cursoId = course.id;
      cursoSlug = course.slug;
      const { data: allowed, error: accessError } = await admin.rpc("has_curso_access", {
        _curso_slug: course.slug, _user_id: user.id,
      });
      if (accessError || !allowed) return json({ error: "Acesso ao curso expirado ou não autorizado. Renove sua assinatura." }, 403);
    }
    // Conteúdo legado (curso_id nulo) pertence apenas ao CHOA PMTO.
    const cursoFilter = cursoId
      ? (cursoSlug === "" || cursoSlug === "pmto" ? `curso_id.eq.${cursoId},curso_id.is.null` : `curso_id.eq.${cursoId}`)
      : null;

    const loadSimuladosAtivos = async () => {
      const nowIso = new Date().toISOString();
      let query = admin
        .from("simulados_semanais")
        .select("*")
        .eq("ativo", true)
        .lte("starts_at", nowIso)
        .gte("ends_at", nowIso)
        .order("starts_at", { ascending: false });
      if (cursoFilter) query = query.or(cursoFilter);
      const { data } = await query;
      return (data as any[]) || [];
    };

    const loadSimulado = async (simuladoId?: string) => {
      if (simuladoId) {
        const { data } = await admin.from("simulados_semanais").select("*").eq("id", simuladoId).maybeSingle();
        return data as any;
      }
      const ativos = await loadSimuladosAtivos();
      return ativos[0] ?? null;
    };

    const loadTentativa = async (simuladoId: string): Promise<Tentativa | null> => {
      const { data } = await admin
        .from("simulado_semanal_tentativas")
        .select("*")
        .eq("simulado_id", simuladoId)
        .eq("user_id", user.id)
        .maybeSingle();
      return (data as Tentativa) ?? null;
    };

    const finalizar = async (t: Tentativa, sim: any, respostasOverride?: Record<string, number>) => {
      const { data: qs } = await admin
        .from("simulado_semanal_questoes")
        .select("id, gabarito, anulada")
        .eq("simulado_id", sim.id);
      const respostas = respostasOverride ?? t.respostas ?? {};
      const { acertos, pontuacao } = computeScore(respostas, (qs as any[]) || [], Number(sim.valor_questao));
      const { data: updated } = await admin
        .from("simulado_semanal_tentativas")
        .update({
          status: "finished",
          finished_at: new Date().toISOString(),
          respostas,
          acertos,
          pontuacao,
        })
        .eq("id", t.id)
        .select("*")
        .single();
      return updated as Tentativa;
    };

    // ───────────────── ANNUL / UNANNUL (admin) ─────────────────
    // Marca/desmarca uma questão como anulada e RECALCULA todas as tentativas
    // finalizadas: em questão anulada, todos os alunos pontuam.
    if (action === "annul" || action === "unannul") {
      const { data: isAdmin } = await admin.rpc("has_role", { _user_id: user.id, _role: "admin" });
      if (!isAdmin) return json({ error: "forbidden" }, 403);

      const questaoId = body.questao_id as string;
      const simuladoId = body.simulado_id as string;
      if (!questaoId || !simuladoId) return json({ error: "Parâmetros inválidos." }, 400);

      const anular = action === "annul";
      const { error: upErr } = await admin
        .from("simulado_semanal_questoes")
        .update({ anulada: anular })
        .eq("id", questaoId)
        .eq("simulado_id", simuladoId);
      if (upErr) return json({ error: upErr.message }, 500);

      const sim = await loadSimulado(simuladoId);
      if (!sim) return json({ error: "Simulado indisponível." }, 404);

      // Recalcula todas as tentativas finalizadas
      const { data: qs } = await admin
        .from("simulado_semanal_questoes")
        .select("id, gabarito, anulada")
        .eq("simulado_id", simuladoId);
      const { data: tentativas } = await admin
        .from("simulado_semanal_tentativas")
        .select("*")
        .eq("simulado_id", simuladoId)
        .eq("status", "finished");

      let recalculadas = 0;
      for (const t of (tentativas as Tentativa[]) || []) {
        const { acertos, pontuacao } = computeScore(t.respostas ?? {}, (qs as any[]) || [], Number(sim.valor_questao));
        await admin
          .from("simulado_semanal_tentativas")
          .update({ acertos, pontuacao })
          .eq("id", t.id);
        recalculadas++;
      }

      return json({ ok: true, anulada: anular, recalculadas });
    }

    // ───────────────── REOPEN (admin) ─────────────────
    // Estende ends_at (e reativa) para permitir novas respostas de quem ainda não fez.
    // A unicidade da tentativa por usuário garante que quem já respondeu não repita.
    if (action === "reopen") {
      const { data: isAdmin } = await admin.rpc("has_role", { _user_id: user.id, _role: "admin" });
      if (!isAdmin) return json({ error: "forbidden" }, 403);
      const simuladoId = body.simulado_id as string;
      const newEndsAt = body.ends_at as string;
      if (!simuladoId || !newEndsAt) return json({ error: "Parâmetros inválidos." }, 400);
      const when = new Date(newEndsAt);
      if (isNaN(when.getTime()) || when.getTime() <= Date.now()) {
        return json({ error: "Nova data de encerramento precisa ser futura." }, 400);
      }
      const { error: upErr } = await admin
        .from("simulados_semanais")
        .update({ ends_at: when.toISOString(), ativo: true })
        .eq("id", simuladoId);
      if (upErr) return json({ error: upErr.message }, 500);
      return json({ ok: true, ends_at: when.toISOString() });
    }


    // ───────────────── STATUS ─────────────────

    if (action === "status") {
      const ativos = await loadSimuladosAtivos();
      if (ativos.length === 0) return json({ simulado: null, tentativa: null, disponiveis: [] });

      // Busca tentativas do usuário em todos os ativos, escolhendo como
      // "primário" o simulado mais recente que ainda NÃO foi finalizado.
      const ids = ativos.map((s) => s.id);
      const { data: tents } = await admin
        .from("simulado_semanal_tentativas")
        .select("*")
        .eq("user_id", user.id)
        .in("simulado_id", ids);
      const tMap = new Map<string, Tentativa>();
      for (const t of (tents as Tentativa[]) || []) tMap.set(t.simulado_id, t);

      const naoFinalizado = ativos.find((s) => (tMap.get(s.id)?.status ?? null) !== "finished");
      const sim = naoFinalizado ?? ativos[0];
      let tentativa = tMap.get(sim.id) ?? null;

      // auto-finaliza se expirou
      if (tentativa && tentativa.status === "in_progress" && remainingSeconds(tentativa, sim.duracao_minutos, sim.ends_at) <= 0) {
        tentativa = await finalizar(tentativa, sim);
      }

      const disponiveis = ativos
        .filter((s) => (tMap.get(s.id)?.status ?? null) !== "finished")
        .map((s) => ({
          id: s.id, titulo: s.titulo, descricao: s.descricao,
          starts_at: s.starts_at, ends_at: s.ends_at,
          total_questoes: s.total_questoes, duracao_minutos: s.duracao_minutos,
          em_andamento: tMap.get(s.id)?.status === "in_progress",
        }));

      return json({
        simulado: sim,
        tentativa: tentativa
          ? {
              status: tentativa.status,
              started_at: tentativa.started_at,
              finished_at: tentativa.finished_at,
              acertos: tentativa.acertos,
              pontuacao: tentativa.pontuacao,
              remaining_seconds: tentativa.status === "in_progress" ? remainingSeconds(tentativa, sim.duracao_minutos, sim.ends_at) : 0,
            }
          : null,
        disponiveis,
      });
    }

    // ───────────────── START / RESUME ─────────────────
    if (action === "start") {
      const sim = await loadSimulado(body.simulado_id);
      if (!sim) return json({ error: "Simulado indisponível." }, 404);
      const nowMs = Date.now();
      if (sim.ativo === false || nowMs < new Date(sim.starts_at).getTime() || nowMs > new Date(sim.ends_at).getTime()) {
        return json({ error: "Este simulado não está aberto no momento." }, 403);
      }

      let tentativa = await loadTentativa(sim.id);

      if (tentativa && tentativa.status === "finished") {
        return json({ error: "already_done", message: "Você já utilizou sua única tentativa." }, 409);
      }

      if (tentativa && tentativa.status === "in_progress" && remainingSeconds(tentativa, sim.duracao_minutos, sim.ends_at) <= 0) {
        await finalizar(tentativa, sim);
        return json({ error: "expired", message: "O tempo da sua tentativa expirou." }, 409);
      }

      if (!tentativa) {
        const { data: created, error } = await admin
          .from("simulado_semanal_tentativas")
          .insert({ simulado_id: sim.id, user_id: user.id, status: "in_progress", started_at: new Date().toISOString() })
          .select("*")
          .single();
        if (error) {
          // corrida: tenta carregar de novo
          tentativa = await loadTentativa(sim.id);
          if (!tentativa) return json({ error: "Não foi possível iniciar o simulado." }, 500);
        } else {
          tentativa = created as Tentativa;
        }
      }

      const { data: qs } = await admin
        .from("simulado_semanal_questoes")
        .select("id, ordem, disciplina, assunto, dificuldade, enunciado, alt_a, alt_b, alt_c, alt_d, alt_e")
        .eq("simulado_id", sim.id)
        .order("ordem", { ascending: true });

      return json({
        simulado: sim,
        tentativa: { id: tentativa.id, started_at: tentativa.started_at, respostas: tentativa.respostas ?? {} },
        questoes: qs ?? [],
        remaining_seconds: remainingSeconds(tentativa, sim.duracao_minutos, sim.ends_at),
      });
    }

    // ───────────────── SAVE (autosave) ─────────────────
    if (action === "save") {
      const sim = await loadSimulado(body.simulado_id);
      if (!sim) return json({ error: "Simulado indisponível." }, 404);
      const tentativa = await loadTentativa(sim.id);
      if (!tentativa || tentativa.status !== "in_progress") return json({ error: "Sem tentativa ativa." }, 409);
      const rem = remainingSeconds(tentativa, sim.duracao_minutos, sim.ends_at);
      if (rem <= 0) {
        const fin = await finalizar(tentativa, sim, body.respostas ?? tentativa.respostas);
        return json({ finished: true, acertos: fin.acertos, pontuacao: fin.pontuacao });
      }
      await admin
        .from("simulado_semanal_tentativas")
        .update({ respostas: body.respostas ?? {} })
        .eq("id", tentativa.id);
      return json({ ok: true, remaining_seconds: rem });
    }

    // ───────────────── SUBMIT ─────────────────
    if (action === "submit") {
      const sim = await loadSimulado(body.simulado_id);
      if (!sim) return json({ error: "Simulado indisponível." }, 404);
      let tentativa = await loadTentativa(sim.id);
      if (!tentativa) return json({ error: "Nenhuma tentativa encontrada." }, 404);
      if (tentativa.status === "finished") {
        return json({ ok: true, acertos: tentativa.acertos, pontuacao: tentativa.pontuacao, already: true });
      }
      tentativa = await finalizar(tentativa, sim, body.respostas ?? tentativa.respostas);
      return json({ ok: true, acertos: tentativa.acertos, pontuacao: tentativa.pontuacao });
    }

    // ───────────────── HISTORY (simulados anteriores liberados p/ revisão) ─────────────────
    if (action === "history") {
      // Lista TODOS os simulados finalizados pelo usuário (encerrados),
      // independentemente da flag 'revisao_liberada', para que ele possa
      // ao menos visualizar seu desempenho passado.
      const { data: tents } = await admin
        .from("simulado_semanal_tentativas")
        .select("simulado_id, acertos, pontuacao, finished_at")
        .eq("user_id", user.id)
        .eq("status", "finished")
        .order("finished_at", { ascending: false });
      const ids = ((tents as any[]) || []).map((t) => t.simulado_id);
      if (ids.length === 0) return json({ historico: [] });
      let simsQuery = admin
        .from("simulados_semanais")
        .select("id, titulo, descricao, starts_at, ends_at, total_questoes, revisao_liberada")
        .in("id", ids);
      if (cursoFilter) simsQuery = simsQuery.or(cursoFilter);
      const { data: sims } = await simsQuery;
      const sMap = new Map(((sims as any[]) || []).map((s) => [s.id, s]));
      const historico = ((tents as any[]) || [])
        .filter((t) => sMap.has(t.simulado_id))
        .map((t) => {
          const s = sMap.get(t.simulado_id);
          return {
            id: s.id,
            titulo: s.titulo,
            descricao: s.descricao,
            starts_at: s.starts_at,
            ends_at: s.ends_at,
            total_questoes: s.total_questoes,
            acertos: t.acertos,
            pontuacao: t.pontuacao,
            finished_at: t.finished_at,
            revisao_liberada: !!s.revisao_liberada,
          };
        });
      return json({ historico });
    }

    // ───────────────── RESULTS (review + ranking) ─────────────────
    if (action === "results") {
      const sim = await loadSimulado(body.simulado_id);
      if (!sim) return json({ error: "Simulado indisponível." }, 404);
      const tentativa = await loadTentativa(sim.id);
      if (!tentativa || tentativa.status !== "finished") {
        return json({ error: "Tentativa não finalizada." }, 403);
      }
      // O usuário sempre pode revisar a PRÓPRIA tentativa (desempenho, gabarito e comentários).
      // A flag 'revisao_liberada' controla apenas exposições públicas/agregadas.
      const { data: qs } = await admin
        .from("simulado_semanal_questoes")
        .select("*")
        .eq("simulado_id", sim.id)
        .order("ordem", { ascending: true });
      const { data: ranking } = await admin.rpc("get_simulado_semanal_ranking", { p_simulado_id: sim.id });
      return json({
        simulado: sim,
        tentativa,
        questoes: qs ?? [],
        ranking: ranking ?? [],
      });
    }

    return json({ error: "Ação inválida." }, 400);
  } catch (err) {
    return json({ error: String((err as Error)?.message || err) }, 500);
  }
});
