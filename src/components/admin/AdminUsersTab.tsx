import { useState, useEffect, useRef, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { UserCursosCell } from "@/components/admin/UserCursosCell";
import { formatCPF, cleanCPF, validateCPF } from "@/lib/cpf";
import {
  Users, Trash2, Search, Loader2, ShieldAlert, UserPlus, UserMinus, Ban, Pencil, Save, Clock, Crown, RefreshCw, KeyRound,
} from "lucide-react";

interface EnrichedUser {
  user_id: string; nome: string; cpf: string; email: string | null; telefone: string | null; created_at: string;
  is_admin: boolean; is_blocked: boolean; subscribed: boolean; subscription_end: string | null;
  subscription_start?: string | null;
  trial_expired?: boolean; provider?: "stripe" | "mercadopago"; is_trial?: boolean;
  unlimited?: boolean; access_expired?: boolean; expired_at?: string | null; payment_pending?: boolean;
  _sub_loading?: boolean;
}

interface EditUserData { user_id: string; nome: string; email: string; cpf: string; }

const PAGE_SIZE = 50;

export function AdminUsersTab() {
  const { toast } = useToast();
  const [users, setUsers] = useState<EnrichedUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [showAddUser, setShowAddUser] = useState(false);
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserNome, setNewUserNome] = useState("");
  const [newUserCpf, setNewUserCpf] = useState("");
  const [addingUser, setAddingUser] = useState(false);
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<EnrichedUser | null>(null);
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);
  const [editUser, setEditUser] = useState<EditUserData | null>(null);
  const [savingUser, setSavingUser] = useState(false);
  const [resetPasswordUser, setResetPasswordUser] = useState<{ user_id: string; nome: string } | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [resettingPassword, setResettingPassword] = useState(false);
  const [enrichingCount, setEnrichingCount] = useState(0);

  const enrichAbort = useRef<AbortController | null>(null);

  useEffect(() => { loadUsers(0); return () => { enrichAbort.current?.abort(); }; }, []);

  const enrichSubscriptions = useCallback(async (usersList: EnrichedUser[]) => {
    enrichAbort.current?.abort();
    const controller = new AbortController();
    enrichAbort.current = controller;

    // Process in batches of 15
    const BATCH = 15;
    const nonAdmins = usersList.filter(u => !u.is_admin);
    
    for (let i = 0; i < nonAdmins.length; i += BATCH) {
      if (controller.signal.aborted) return;
      const batch = nonAdmins.slice(i, i + BATCH);
      const ids = batch.map(u => u.user_id);
      setEnrichingCount(nonAdmins.length - i);

      try {
        const { data, error } = await supabase.functions.invoke("admin-manage-users", {
          body: { action: "enrich_subscriptions", user_ids: ids },
        });
        if (controller.signal.aborted) return;
        if (error || data?.error) continue;

        const subs = data?.subscriptions || {};
        setUsers(prev => prev.map(u => {
          const sub = subs[u.user_id];
          if (!sub) return u;
          return {
            ...u, subscribed: sub.subscribed, subscription_end: sub.subscription_end, subscription_start: sub.subscription_start ?? null,
            provider: sub.provider, is_trial: sub.is_trial, trial_expired: sub.trial_expired,
            unlimited: !!sub.unlimited, access_expired: !!sub.access_expired, expired_at: sub.expired_at ?? null, payment_pending: !!sub.payment_pending,
            is_blocked: typeof sub.is_blocked === "boolean" ? sub.is_blocked : u.is_blocked,
            _sub_loading: false,
          };
        }));
      } catch { /* ignore */ }
    }
    setEnrichingCount(0);
  }, []);

  const loadUsers = async (pageArg?: number) => {
    const targetPage = typeof pageArg === "number" ? pageArg : page;
    setLoading(true);
    enrichAbort.current?.abort();
    try {
      const { data, error } = await supabase.functions.invoke("admin-manage-users", {
        body: { action: "list_users", search: search || undefined, page: targetPage, page_size: PAGE_SIZE },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      const list: EnrichedUser[] = (data?.users || []).map((u: any) => ({ ...u, _sub_loading: !u.is_admin }));
      setUsers(list);
      setTotal(typeof data?.total === "number" ? data.total : list.length);
      setPage(targetPage);
      setLoading(false);
      // Enrich subscriptions in background
      enrichSubscriptions(list);
    } catch (err: any) {
      toast({ title: "Erro ao carregar usuários", description: err.message, variant: "destructive" });
      setLoading(false);
    }
  };

  const goToPage = (p: number) => {
    const maxPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);
    const clamped = Math.min(Math.max(0, p), maxPage);
    loadUsers(clamped);
  };

  const handleAddUser = async () => {
    if (!newUserEmail || !newUserPassword || !newUserNome || !newUserCpf) {
      toast({ title: "Preencha todos os campos", variant: "destructive" }); return;
    }
    if (!validateCPF(newUserCpf)) { toast({ title: "CPF inválido", variant: "destructive" }); return; }
    if (newUserPassword.length < 6) { toast({ title: "Senha deve ter no mínimo 6 caracteres", variant: "destructive" }); return; }
    setAddingUser(true);
    try {
      const { data, error } = await supabase.functions.invoke("admin-manage-users", {
        body: { action: "create", email: newUserEmail, password: newUserPassword, nome: newUserNome, cpf: cleanCPF(newUserCpf) },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({ title: "Usuário criado com sucesso!" });
      setShowAddUser(false);
      setNewUserEmail(""); setNewUserPassword(""); setNewUserNome(""); setNewUserCpf("");
      loadUsers();
    } catch (err: any) {
      toast({ title: "Erro ao criar usuário", description: err.message, variant: "destructive" });
    }
    setAddingUser(false);
  };

  const handleDeleteUser = async (userId: string) => {
    setDeletingUserId(userId);
    try {
      const { data, error } = await supabase.functions.invoke("admin-manage-users", {
        body: { action: "delete", user_id: userId },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({ title: "Usuário excluído com sucesso!" });
      setConfirmDeleteUser(null);
      loadUsers();
    } catch (err: any) {
      toast({ title: "Erro ao excluir", description: err.message, variant: "destructive" });
    }
    setDeletingUserId(null);
  };

  const handleToggleAdmin = async (userId: string) => {
    setActionLoading(userId + "_admin");
    try {
      const { data, error } = await supabase.functions.invoke("admin-manage-users", {
        body: { action: "toggle_admin", user_id: userId },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({ title: data.is_admin ? "Usuário promovido a admin" : "Admin removido do usuário" });
      loadUsers();
    } catch (err: any) {
      toast({ title: "Erro", description: err.message, variant: "destructive" });
    }
    setActionLoading(null);
  };

  const handleToggleBlock = async (userId: string, block: boolean) => {
    setActionLoading(userId + "_block");
    try {
      const { data, error } = await supabase.functions.invoke("admin-manage-users", {
        body: { action: "toggle_block", user_id: userId, block },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({ title: block ? "Usuário bloqueado" : "Usuário desbloqueado" });
      loadUsers();
    } catch (err: any) {
      toast({ title: "Erro", description: err.message, variant: "destructive" });
    }
    setActionLoading(null);
  };

  const handleEditUser = async () => {
    if (!editUser) return;
    setSavingUser(true);
    try {
      const { data, error } = await supabase.functions.invoke("admin-manage-users", {
        body: { action: "update_user", user_id: editUser.user_id, nome: editUser.nome, email: editUser.email, cpf: cleanCPF(editUser.cpf) },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({ title: "Usuário atualizado!" });
      setEditUser(null);
      loadUsers();
    } catch (err: any) {
      toast({ title: "Erro ao atualizar", description: err.message, variant: "destructive" });
    }
    setSavingUser(false);
  };

  const handleResetPassword = async () => {
    if (!resetPasswordUser || !newPassword) return;
    if (newPassword.length < 6) {
      toast({ title: "Senha deve ter no mínimo 6 caracteres", variant: "destructive" }); return;
    }
    setResettingPassword(true);
    try {
      const { data, error } = await supabase.functions.invoke("admin-manage-users", {
        body: { action: "reset_password", user_id: resetPasswordUser.user_id, new_password: newPassword },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast({ title: "Senha alterada com sucesso!" });
      setResetPasswordUser(null);
      setNewPassword("");
    } catch (err: any) {
      toast({ title: "Erro ao alterar senha", description: err.message, variant: "destructive" });
    }
    setResettingPassword(false);
  };

  const getDaysRemaining = (endDate: string | null) => {
    if (!endDate) return null;
    const diff = new Date(endDate).getTime() - Date.now();
    return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
  };

  // Acesso só é válido com assinatura vigente: vencimento no passado nunca conta.
  const hasValidAccess = (u: EnrichedUser) => {
    if (!u.subscribed) return false;
    if (u.unlimited) return true;
    return !!u.subscription_end && new Date(u.subscription_end).getTime() > Date.now();
  };

  const renderSubscriptionCell = (u: EnrichedUser) => {
    if (u.is_admin) return <Badge variant="secondary" className="text-[10px]">Admin</Badge>;
    if (u._sub_loading) return <Skeleton className="h-4 w-20" />;

    const daysLeft = getDaysRemaining(u.subscription_end);
    if (hasValidAccess(u) && u.unlimited) {
      return <Badge variant="outline" className="text-[10px] border-warning text-warning">Sem vencimento — definir pacote</Badge>;
    }
    if (hasValidAccess(u) && daysLeft !== null) {
      return (
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="flex items-center gap-1">
            <Clock className="w-3 h-3 text-primary" />
            <span className={`text-xs font-medium ${daysLeft <= 7 ? "text-destructive" : daysLeft <= 30 ? "text-warning" : "text-success"}`}>
              {daysLeft}d restantes
            </span>
          </div>
          {u.provider === "mercadopago" ? (
            <Badge variant="secondary" className="text-[10px] bg-success/10 text-success">MP pago</Badge>
          ) : u.provider === "stripe" ? (
            <Badge variant="secondary" className="text-[10px]">Stripe</Badge>
          ) : null}
        </div>
      );
    }
    if (u.access_expired || u.trial_expired || u.subscribed) {
      return (
        <div className="flex items-center gap-1.5 flex-wrap">
          <Badge variant="destructive" className="text-[10px]">Acesso expirado</Badge>
          {u.payment_pending && <Badge variant="outline" className="text-[10px]">Pagamento a conferir</Badge>}
        </div>
      );
    }
    return <span className="text-xs text-muted-foreground">Sem assinatura</span>;
  };

  return (
    <div className="space-y-4">
      <div className="flex gap-3 flex-wrap items-center">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input placeholder="Buscar por nome, CPF ou email..." value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => e.key === "Enter" && loadUsers(0)} className="pl-9" />
        </div>
        <Button onClick={() => loadUsers(0)} variant="secondary" size="sm"><RefreshCw className="w-3.5 h-3.5 mr-1" />Buscar</Button>
        <Button onClick={() => setShowAddUser(true)} size="sm" className="gradient-primary text-primary-foreground font-bold">
          <UserPlus className="w-4 h-4 mr-1" /> Cadastrar
        </Button>
        {enrichingCount > 0 && (
          <span className="text-xs text-muted-foreground flex items-center gap-1">
            <Loader2 className="w-3 h-3 animate-spin" />
            Verificando assinaturas... ({enrichingCount})
          </span>
        )}
      </div>

      {loading ? (
        <div className="flex justify-center py-8"><Loader2 className="w-6 h-6 animate-spin text-primary" /></div>
      ) : (
        <div className="glass-card rounded-xl overflow-hidden">
          <div className="max-h-[65vh] overflow-y-auto overflow-x-auto">
          <Table className="min-w-[1200px]">
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>CPF</TableHead>
                <TableHead>Telefone</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Assinatura</TableHead>
                <TableHead>Vigência</TableHead>
                <TableHead>Cursos</TableHead>
                <TableHead>Cadastro</TableHead>
                <TableHead className="w-40">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.length === 0 ? (
                <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground py-8">Nenhum usuário encontrado</TableCell></TableRow>
              ) : users.map((u) => (
                <TableRow key={u.user_id} className={u.is_blocked ? "opacity-60" : ""}>
                  <TableCell className="font-medium">
                    <div className="flex items-center gap-1.5">
                      {u.nome}
                      {u.is_admin && <Crown className="w-3.5 h-3.5 text-yellow-500" />}
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs">{u.email || "—"}</TableCell>
                  <TableCell className="text-muted-foreground text-xs font-mono">{u.cpf}</TableCell>
                  <TableCell className="text-muted-foreground text-xs">{u.telefone || "—"}</TableCell>
                  <TableCell>
                    {u.is_blocked ? (
                      <Badge variant="destructive" className="text-[10px]">Bloqueado</Badge>
                    ) : u._sub_loading && !u.is_admin ? (
                      <Skeleton className="h-4 w-14" />
                    ) : u.is_admin || hasValidAccess(u) ? (
                      <Badge variant="secondary" className="text-[10px] bg-success/10 text-success">Ativo</Badge>
                    ) : (
                      <Badge variant="destructive" className="text-[10px]">{u.access_expired ? "Vencido" : "Sem acesso"}</Badge>
                    )}
                  </TableCell>
                  <TableCell>{renderSubscriptionCell(u)}</TableCell>
                  <TableCell className="text-xs">
                    {u.is_admin ? (
                      <span className="text-muted-foreground">—</span>
                    ) : u._sub_loading ? (
                      <Skeleton className="h-4 w-24" />
                    ) : u.access_expired && u.expired_at ? (
                      <span className="text-muted-foreground">
                        Venceu: <span className="text-destructive font-medium">{new Date(u.expired_at).toLocaleDateString("pt-BR")}</span>
                      </span>
                    ) : hasValidAccess(u) ? (
                      <div className="flex flex-col leading-tight">
                        <span className="text-muted-foreground">
                          Pgto: <span className="text-foreground font-medium">{u.subscription_start ? new Date(u.subscription_start).toLocaleDateString("pt-BR") : "—"}</span>
                        </span>
                        <span className="text-muted-foreground">
                          Vence: <span className="text-foreground font-medium">{u.subscription_end ? new Date(u.subscription_end).toLocaleDateString("pt-BR") : u.unlimited ? "sem prazo" : "—"}</span>
                        </span>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell><UserCursosCell userId={u.user_id} /></TableCell>
                  <TableCell className="text-muted-foreground text-xs">{new Date(u.created_at).toLocaleDateString("pt-BR")}</TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button size="icon" variant="ghost" className="h-7 w-7" title={u.is_admin ? "Remover admin" : "Tornar admin"}
                        onClick={() => handleToggleAdmin(u.user_id)} disabled={actionLoading === u.user_id + "_admin"}>
                        {actionLoading === u.user_id + "_admin" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> :
                          <ShieldAlert className={`w-3.5 h-3.5 ${u.is_admin ? "text-warning" : "text-muted-foreground"}`} />}
                      </Button>
                      <Button size="icon" variant="ghost" className="h-7 w-7" title={u.is_blocked ? "Desbloquear" : "Bloquear"}
                        onClick={() => handleToggleBlock(u.user_id, !u.is_blocked)} disabled={actionLoading === u.user_id + "_block"}>
                        {actionLoading === u.user_id + "_block" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> :
                          <Ban className={`w-3.5 h-3.5 ${u.is_blocked ? "text-destructive" : "text-muted-foreground"}`} />}
                      </Button>
                      <Button size="icon" variant="ghost" className="h-7 w-7" title="Alterar senha"
                        onClick={() => setResetPasswordUser({ user_id: u.user_id, nome: u.nome })}>
                        <KeyRound className="w-3.5 h-3.5 text-muted-foreground" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-7 w-7" title="Editar cadastro"
                        onClick={() => setEditUser({ user_id: u.user_id, nome: u.nome, email: u.email || "", cpf: u.cpf })}>
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                      <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive hover:text-destructive" title="Excluir"
                        onClick={() => setConfirmDeleteUser(u)}>
                        <UserMinus className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </div>
        </div>
      )}

      {/* Paginação */}
      {!loading && total > 0 && (
        <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
          <span className="text-xs text-muted-foreground">
            Mostrando {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} de {total} usuários
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={page <= 0} onClick={() => goToPage(page - 1)}>
              Anterior
            </Button>
            <span className="text-xs text-muted-foreground">
              Página {page + 1} de {Math.max(1, Math.ceil(total / PAGE_SIZE))}
            </span>
            <Button variant="outline" size="sm" disabled={(page + 1) * PAGE_SIZE >= total} onClick={() => goToPage(page + 1)}>
              Próxima
            </Button>
          </div>
        </div>
      )}

      {/* Add User Dialog */}
      <Dialog open={showAddUser} onOpenChange={setShowAddUser}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Cadastrar Novo Usuário</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <Input placeholder="Nome completo" value={newUserNome} onChange={(e) => setNewUserNome(e.target.value)} />
            <Input placeholder="Email" type="email" value={newUserEmail} onChange={(e) => setNewUserEmail(e.target.value)} />
            <Input placeholder="CPF" value={newUserCpf} onChange={(e) => setNewUserCpf(formatCPF(e.target.value))} maxLength={14} />
            <Input placeholder="Senha (mín. 6 caracteres)" type="password" value={newUserPassword} onChange={(e) => setNewUserPassword(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowAddUser(false)}>Cancelar</Button>
            <Button onClick={handleAddUser} disabled={addingUser} className="gradient-primary text-primary-foreground font-bold">
              {addingUser ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <UserPlus className="w-4 h-4 mr-1" />}
              {addingUser ? "Criando..." : "Criar Usuário"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm Delete User Dialog */}
      <Dialog open={!!confirmDeleteUser} onOpenChange={() => setConfirmDeleteUser(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Excluir Usuário</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">
            Tem certeza que deseja excluir <strong>{confirmDeleteUser?.nome}</strong>? Todos os dados serão removidos permanentemente.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDeleteUser(null)}>Cancelar</Button>
            <Button variant="destructive" onClick={() => confirmDeleteUser && handleDeleteUser(confirmDeleteUser.user_id)} disabled={!!deletingUserId}>
              {deletingUserId ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Trash2 className="w-4 h-4 mr-1" />}
              {deletingUserId ? "Excluindo..." : "Excluir"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit User Dialog */}
      <Dialog open={!!editUser} onOpenChange={() => setEditUser(null)}>
        <DialogContent className="max-w-md">
          {editUser && (
            <>
              <DialogHeader><DialogTitle>Editar Cadastro</DialogTitle></DialogHeader>
              <div className="space-y-3">
                <div>
                  <label className="text-xs text-muted-foreground">Nome</label>
                  <Input value={editUser.nome} onChange={(e) => setEditUser({ ...editUser, nome: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground">Email</label>
                  <Input type="email" value={editUser.email} onChange={(e) => setEditUser({ ...editUser, email: e.target.value })} />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground">CPF</label>
                  <Input value={formatCPF(editUser.cpf)} onChange={(e) => setEditUser({ ...editUser, cpf: e.target.value })} maxLength={14} />
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditUser(null)}>Cancelar</Button>
                <Button onClick={handleEditUser} disabled={savingUser} className="gradient-primary text-primary-foreground font-bold">
                  {savingUser ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Save className="w-4 h-4 mr-1" />}
                  {savingUser ? "Salvando..." : "Salvar"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Reset Password Dialog */}
      <Dialog open={!!resetPasswordUser} onOpenChange={() => { setResetPasswordUser(null); setNewPassword(""); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Alterar Senha</DialogTitle></DialogHeader>
          <p className="text-sm text-muted-foreground">Nova senha para <strong>{resetPasswordUser?.nome}</strong>:</p>
          <Input type="password" placeholder="Nova senha (mín. 6 caracteres)" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          <DialogFooter>
            <Button variant="outline" onClick={() => { setResetPasswordUser(null); setNewPassword(""); }}>Cancelar</Button>
            <Button onClick={handleResetPassword} disabled={resettingPassword}>
              {resettingPassword ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <KeyRound className="w-4 h-4 mr-1" />}
              {resettingPassword ? "Alterando..." : "Alterar Senha"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
