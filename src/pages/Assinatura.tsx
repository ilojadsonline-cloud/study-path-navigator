import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { CreditCard, Check, Shield, Star, Clock, Loader2, Mail, AlertTriangle, LogOut, QrCode, Barcode } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { useToast } from "@/hooks/use-toast";
import { Link, useSearchParams, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";

type Plano = {
  slug: string;
  nome: string;
  descricao: string | null;
  preco_centavos: number;
  dias_acesso: number;
  cursos_slugs: string[];
  destaque: boolean;
};

const formatPreco = (centavos: number) =>
  (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Mostra o motivo real informado pelo servidor, e não a mensagem genérica de falha.
const readInvokeError = async (error: unknown): Promise<string> => {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = await error.context.json();
      if (body?.error) return String(body.error);
    } catch {
      // resposta sem corpo legível
    }
  }
  return "Não foi possível abrir o pagamento agora. Tente novamente em instantes.";
};

// O Mercado Pago não abre dentro de uma janela embutida: nesse caso abre em nova aba.
const openCheckout = (url: string) => {
  let framed = false;
  try { framed = window.self !== window.top; } catch { framed = true; }
  if (framed) {
    const opened = window.open(url, "_blank", "noopener,noreferrer");
    if (opened) return;
  }
  window.location.href = url;
};

const Assinatura = () => {
  const [planos, setPlanos] = useState<Plano[]>([]);
  const [planoSlug, setPlanoSlug] = useState<string>("pmto-mensal");
  const [loadingCard, setLoadingCard] = useState(false);
  const [loadingPix, setLoadingPix] = useState(false);
  const [mpEmail, setMpEmail] = useState("");
  const [showMpEmail, setShowMpEmail] = useState(false);
  const [reactEmail, setReactEmail] = useState("");
  const [reactLoading, setReactLoading] = useState(false);
  const { toast } = useToast();
  const { user, subscribed, checkSubscription, signOut } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const paymentStatus = searchParams.get("payment");
  const expiredParam = searchParams.get("expired") === "1" || searchParams.get("trial_expired") === "1";

  const handleReactivate = async () => {
    const email = reactEmail.trim().toLowerCase();
    const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!re.test(email)) {
      toast({ title: "Email inválido", description: "Informe o mesmo email usado no pagamento.", variant: "destructive" });
      return;
    }
    setReactLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("reactivate-access", { body: { email } });
      if (error) throw error;
      if (data?.reactivated) {
        toast({ title: "Acesso reativado!", description: data.message || "Pagamento confirmado. Faça login normalmente." });
        navigate("/login", { replace: true });
      } else {
        toast({ title: "Pagamento não localizado", description: data?.message || "Não encontramos pagamento ativo neste email.", variant: "destructive" });
      }
    } catch (err: any) {
      toast({ title: "Erro ao reativar", description: err.message, variant: "destructive" });
    }
    setReactLoading(false);
  };

  const cursoParam = searchParams.get("curso");

  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from("planos")
        .select("slug, nome, descricao, preco_centavos, dias_acesso, cursos_slugs, destaque")
        .eq("ativo", true)
        .order("ordem");
      let lista = (data || []) as Plano[];
      if (cursoParam) {
        const doCurso = lista.filter((p) => (p.cursos_slugs || []).includes(cursoParam));
        if (doCurso.length) lista = doCurso;
      }
      setPlanos(lista);
      if (lista.length) {
        setPlanoSlug(lista.find((p) => p.destaque)?.slug ?? lista[0].slug);
      }
    })();
  }, [cursoParam]);


  const planoAtual = planos.find((p) => p.slug === planoSlug) || null;

  useEffect(() => {
    if (paymentStatus === "success" && user) checkSubscription();
    if (paymentStatus === "canceled") {
      toast({ title: "Pagamento cancelado", description: "O pagamento não foi concluído.", variant: "destructive" });
    }
  }, [paymentStatus, user, checkSubscription, toast]);

  const isExpired = expiredParam || (user && !subscribed);

  const ensureEmail = (): string | null => {
    const emailToUse = (user?.email || mpEmail).trim().toLowerCase();
    if (!emailToUse) {
      setShowMpEmail(true);
      toast({ title: "Informe seu email", description: "Digite o email para iniciar o pagamento.", variant: "destructive" });
      return null;
    }
    const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!re.test(emailToUse)) {
      toast({ title: "Email inválido", variant: "destructive" });
      return null;
    }
    return emailToUse;
  };

  const handleCheckoutCard = async () => {
    const email = ensureEmail();
    if (!email) return;
    setLoadingCard(true);
    try {
      const { data, error } = await supabase.functions.invoke("create-mp-checkout", {
        body: { email, userId: user?.id ?? null, planoSlug },
      });
      if (error) { toast({ title: "Erro ao iniciar pagamento", description: await readInvokeError(error), variant: "destructive" }); return; }
      if (data?.error) { toast({ title: "Erro", description: data.error, variant: "destructive" }); return; }
      if (data?.url) openCheckout(data.url);
      else toast({ title: "Erro ao iniciar pagamento", description: "O Mercado Pago não devolveu o link. Tente novamente.", variant: "destructive" });
    } catch (err: any) {
      toast({ title: "Erro ao iniciar pagamento", description: err.message, variant: "destructive" });
    } finally { setLoadingCard(false); }
  };

  const handleCheckoutPix = async () => {
    const email = ensureEmail();
    if (!email) return;
    setLoadingPix(true);
    try {
      const { data, error } = await supabase.functions.invoke("create-mp-pix-boleto", {
        body: { email, userId: user?.id ?? null, planoSlug },
      });
      if (error) { toast({ title: "Erro ao iniciar pagamento", description: await readInvokeError(error), variant: "destructive" }); return; }
      if (data?.error) { toast({ title: "Erro", description: data.error, variant: "destructive" }); return; }
      if (data?.checkoutUrl) openCheckout(data.checkoutUrl);
    } catch (err: any) {
      toast({ title: "Erro ao iniciar pagamento", description: err.message, variant: "destructive" });
    } finally { setLoadingPix(false); }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 relative overflow-hidden">
      <div className="absolute inset-0 bg-gradient-to-br from-background via-background to-primary/5" />
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-gold/5 rounded-full blur-3xl animate-float" />

      <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="relative w-full max-w-3xl">
        <div className="text-center mb-6">
          <div className="w-14 h-14 rounded-2xl gradient-gold glow-gold flex items-center justify-center mx-auto mb-3">
            <Shield className="w-7 h-7 text-gold-foreground" />
          </div>
          <h1 className="text-2xl md:text-3xl font-bold">
            <span className="text-gradient-gold">
              {planoAtual ? `${planoAtual.nome} — ${formatPreco(planoAtual.preco_centavos)}` : "Planos Método CHOA"}
            </span>
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {planoAtual?.descricao || `Acesso completo à plataforma por ${planoAtual?.dias_acesso ?? 30} dias`}

          </p>
          {isExpired && (
            <div className="mt-3 flex items-center justify-center gap-2 text-warning text-xs font-medium">
              <AlertTriangle className="w-4 h-4" /> Sua assinatura expirou. Renove para continuar acessando.
            </div>
          )}
        </div>

        {isExpired && (
          <div className="glass-card rounded-2xl p-5 mb-4 border-primary/30">
            <div className="flex items-start gap-3 mb-3">
              <Check className="w-5 h-5 text-success shrink-0 mt-0.5" />
              <div>
                <h3 className="font-semibold text-sm">Já paguei — reativar acesso</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Se você já assinou (Stripe ou Mercado Pago), informe o email do pagamento.
                </p>
              </div>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input type="email" placeholder="email@usado.no.pagamento" value={reactEmail}
                onChange={(e) => setReactEmail(e.target.value)} disabled={reactLoading}
                className="flex-1 px-3 py-2 rounded-lg bg-background border border-border text-sm focus:outline-none focus:ring-2 focus:ring-primary/40" />
              <button onClick={handleReactivate} disabled={reactLoading}
                className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90 disabled:opacity-50 flex items-center justify-center gap-2">
                {reactLoading && <Loader2 className="w-4 h-4 animate-spin" />} Reativar acesso
              </button>
            </div>
          </div>
        )}

        {!user && (
          <div className="glass-card rounded-2xl p-4 mb-4">
            <label className="text-xs font-semibold text-muted-foreground mb-1.5 block">Seu email para o pagamento</label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <input type="email" value={mpEmail} onChange={e => setMpEmail(e.target.value)}
                placeholder="seu@email.com"
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-secondary border border-border/50 text-sm focus:outline-none focus:ring-2 focus:ring-primary/50" />
            </div>
          </div>
        )}

        {planos.length > 1 && (
          <div className="glass-card rounded-2xl p-4 mb-4">
            <label className="text-xs font-semibold text-muted-foreground mb-2 block">Escolha seu plano</label>
            <div className="grid sm:grid-cols-3 gap-2">
              {planos.map((p) => {
                const ativo = p.slug === planoSlug;
                return (
                  <button
                    key={p.slug}
                    onClick={() => setPlanoSlug(p.slug)}
                    className={`text-left p-3 rounded-xl border transition-colors ${
                      ativo ? "border-gold bg-gold/10" : "border-border/60 hover:border-primary/40"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className="text-sm font-bold">{p.nome}</span>
                      {p.destaque && (
                        <span className="px-1.5 py-0.5 rounded-full bg-primary/15 text-primary text-[9px] font-bold">
                          MELHOR VALOR
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {formatPreco(p.preco_centavos)} · {p.dias_acesso} dias
                    </div>
                    <div className="text-[10px] text-muted-foreground mt-1 uppercase tracking-wide">
                      {p.cursos_slugs.join(" + ")}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-4">
          {/* Cartão — pagamento único (Checkout Pro) */}
          <div className="glass-card rounded-2xl p-6 border-gold/20 glow-gold flex flex-col">
            <div className="flex items-center gap-2 mb-3">
              <div className="w-10 h-10 rounded-xl gradient-gold flex items-center justify-center">
                <CreditCard className="w-5 h-5 text-gold-foreground" />
              </div>
              <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/10 text-primary text-[10px] font-bold">
                <Star className="w-3 h-3" /> {(planoAtual?.dias_acesso ?? 30) >= 360 ? "ATÉ 12X NO CARTÃO" : "CRÉDITO OU DÉBITO"}
              </div>
            </div>
            <h2 className="text-lg font-bold mb-1">Cartão de Crédito</h2>
            <p className="text-xs text-muted-foreground mb-3">Pagamento único</p>
            <p className="text-sm text-foreground mb-4">
              Pague <strong>{formatPreco(planoAtual?.preco_centavos ?? 3999)}</strong>{(planoAtual?.dias_acesso ?? 30) >= 360 ? " (em até 12x)" : ""} e tenha acesso por
              <strong> {planoAtual?.dias_acesso ?? 30} dias</strong>. Sem renovação automática.
            </p>
            <ul className="space-y-2 text-xs text-foreground/80 mb-5">
              <li className="flex gap-2"><Check className="w-3.5 h-3.5 text-success" /> Cartão de crédito ou débito</li>
              <li className="flex gap-2"><Check className="w-3.5 h-3.5 text-success" /> Acesso imediato após confirmação</li>
              <li className="flex gap-2"><Check className="w-3.5 h-3.5 text-success" /> Sem cobranças futuras</li>
            </ul>
            <button
              onClick={handleCheckoutCard}
              disabled={loadingCard || loadingPix}
              className="mt-auto w-full py-3.5 rounded-xl gradient-gold text-gold-foreground font-bold text-sm flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50"
            >
              {loadingCard ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />}
              Pagar com Cartão
            </button>
          </div>

          {/* Pix / Boleto avulso */}
          <div className="glass-card rounded-2xl p-6 border-primary/20 flex flex-col">
            <div className="flex items-center gap-2 mb-3">
              <div className="w-10 h-10 rounded-xl bg-primary/15 flex items-center justify-center">
                <QrCode className="w-5 h-5 text-primary" />
              </div>
              <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-success/10 text-success text-[10px] font-bold">
                <Star className="w-3 h-3" /> SEM RECORRÊNCIA
              </div>
            </div>
            <h2 className="text-lg font-bold mb-1">Pix ou Boleto</h2>
            <p className="text-xs text-muted-foreground mb-3 flex items-center gap-2">
              Pagamento único <Barcode className="w-3.5 h-3.5" />
            </p>
            <p className="text-sm text-foreground mb-4">
              Pague <strong>{formatPreco(planoAtual?.preco_centavos ?? 3999)} uma única vez</strong> e tenha acesso por
              <strong> {planoAtual?.dias_acesso ?? 30} dias</strong>. Sem renovação automática.

            </p>
            <ul className="space-y-2 text-xs text-foreground/80 mb-5">
              <li className="flex gap-2"><Check className="w-3.5 h-3.5 text-success" /> Pix com confirmação em minutos</li>
              <li className="flex gap-2"><Check className="w-3.5 h-3.5 text-success" /> Boleto bancário (até 3 dias úteis)</li>
              <li className="flex gap-2"><Check className="w-3.5 h-3.5 text-success" /> Você decide quando renovar</li>
            </ul>
            <button
              onClick={handleCheckoutPix}
              disabled={loadingCard || loadingPix}
              className="mt-auto w-full py-3.5 rounded-xl bg-primary text-primary-foreground font-bold text-sm flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50"
            >
              {loadingPix ? <Loader2 className="w-4 h-4 animate-spin" /> : <QrCode className="w-4 h-4" />}
              Pagar com Pix ou Boleto
            </button>
          </div>
        </div>

        <div className="text-center mt-6 space-y-2">
          <div className="flex items-center justify-center gap-4 text-[10px] text-muted-foreground">
            <span className="flex items-center gap-1"><Shield className="w-3 h-3" /> Pagamento seguro</span>
            <span className="flex items-center gap-1"><Clock className="w-3 h-3" /> Acesso imediato</span>
          </div>
          <p className="text-xs text-muted-foreground">
            <Mail className="inline w-3 h-3 mr-1" />
            Contato: <a href="mailto:contato@metodochoa.com.br" className="text-primary hover:underline">contato@metodochoa.com.br</a>
          </p>
          {user && (
            <button onClick={async () => { await signOut(); navigate("/login", { replace: true }); }}
              className="flex items-center justify-center gap-2 mx-auto text-sm text-destructive hover:underline font-medium">
              <LogOut className="w-4 h-4" /> Sair da conta
            </button>
          )}
          <p className="text-xs text-muted-foreground">
            {user ? (
              <Link to="/login" className="text-primary font-medium hover:underline">Entrar com outro usuário</Link>
            ) : (
              <>Já tem conta? <Link to="/login" className="text-primary font-medium hover:underline">Entrar</Link></>
            )}
          </p>
        </div>
      </motion.div>
    </div>
  );
};

export default Assinatura;
