import React, { useState, useEffect, useCallback } from 'react';
import {
  Shield,
  PackagePlus,
  Users,
  QrCode,
  LogOut,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Search,
  ExternalLink,
  History,
  Store,
  ArrowLeft,
} from 'lucide-react';
import { useAuth, apiRequest, navigateTo } from '../context/AuthContext.js';

interface AdminStats {
  totalDoorbells: number;
  activeDoorbells: number;
  unclaimedDoorbells: number;
  suspendedDoorbells: number;
  totalOwners: number;
  totalCalls: number;
}

interface AdminDoorbell {
  id: string;
  serialNumber: string;
  claimCode: string;
  status: 'UNCLAIMED' | 'ACTIVE' | 'SUSPENDED';
  slug: string | null;
  name: string | null;
  owner: { id: string; name: string; email: string | null } | null;
  _count: { units: number };
}

interface AdminUser {
  id: string;
  name: string;
  email: string | null;
  role: 'ADMIN' | 'OWNER' | 'RESIDENT';
  telegramChatId: string | null;
  _count: { ownedDoorbells: number };
}

interface AdminCall {
  id: string;
  status: string;
  visitorIp: string | null;
  startedAt: string;
  unit: {
    label: string;
    doorbell: { serialNumber: string; name: string | null };
  };
}

export const AdminDashboardPage: React.FC = () => {
  const { user, isLoading: authLoading, logout } = useAuth();
  const [activeTab, setActiveTab] = useState<'doorbells' | 'users' | 'calls'>('doorbells');

  const [stats, setStats] = useState<AdminStats | null>(null);
  const [doorbells, setDoorbells] = useState<AdminDoorbell[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [calls, setCalls] = useState<AdminCall[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const [statusFilter, setStatusFilter] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [batchCount, setBatchCount] = useState<number>(10);

  // Create user state
  const [newUserName, setNewUserName] = useState('');
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserRole, setNewUserRole] = useState<'OWNER' | 'ADMIN'>('OWNER');

  const notify = (type: 'ok' | 'err', msg: string) => {
    setFeedback({ type, msg });
    setTimeout(() => setFeedback(null), 5000);
  };

  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set('status', statusFilter);
      if (searchTerm.trim()) qs.set('search', searchTerm.trim());

      const [statsRes, dbRes, usersRes, callsRes] = await Promise.all([
        apiRequest<{ success: boolean; stats: AdminStats }>('/admin/stats'),
        apiRequest<{ success: boolean; doorbells: AdminDoorbell[] }>(`/admin/doorbells?${qs.toString()}`),
        apiRequest<{ success: boolean; users: AdminUser[] }>('/admin/users'),
        apiRequest<{ success: boolean; calls: AdminCall[] }>('/admin/calls'),
      ]);

      setStats(statsRes.stats);
      setDoorbells(dbRes.doorbells);
      setUsers(usersRes.users);
      setCalls(callsRes.calls);
    } catch (err: any) {
      notify('err', err.message || 'Error al cargar panel administrador.');
    } finally {
      setIsLoading(false);
    }
  }, [statusFilter, searchTerm]);

  useEffect(() => {
    if (!authLoading && !user) {
      navigateTo('/login');
      return;
    }
    if (user && user.role === 'ADMIN') {
      loadData();
    }
  }, [authLoading, user, loadData]);

  const handleCreateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ success: boolean; created: { serialNumber: string; claimCode: string }[] }>(
        '/admin/doorbells',
        {
          method: 'POST',
          body: JSON.stringify({ count: batchCount, prefix: 'UG' }),
        }
      );
      notify(
        'ok',
        `Se generaron ${res.created.length} chapas nuevas (${res.created[0]?.serialNumber} .. ${res.created[res.created.length - 1]?.serialNumber}).`
      );
      loadData();
    } catch (err: any) {
      notify('err', err.message);
    }
  };

  const handleToggleStatus = async (db: AdminDoorbell) => {
    const nextStatus = db.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    try {
      await apiRequest(`/admin/doorbells/${db.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      notify('ok', `Chapa ${db.serialNumber} actualizada a ${nextStatus}.`);
      loadData();
    } catch (err: any) {
      notify('err', err.message);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: newUserName.trim(),
          email: newUserEmail.trim(),
          password: newUserPassword,
          role: newUserRole,
        }),
      });
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPassword('');
      notify('ok', 'Usuario creado correctamente.');
      loadData();
    } catch (err: any) {
      notify('err', err.message);
    }
  };

  if (authLoading || !user) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <RefreshCw className="w-8 h-8 text-amber-400 animate-spin" />
      </div>
    );
  }

  if (user.role !== 'ADMIN') {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-6 text-center max-w-sm mx-auto space-y-4">
        <AlertTriangle className="w-12 h-12 text-rose-400" />
        <h2 className="text-xl font-bold text-white">Acceso restringido</h2>
        <p className="text-xs text-slate-400">
          Esta sección es exclusiva para administradores de UrGrowUp SaaS.
        </p>
        <button
          type="button"
          onClick={() => navigateTo('/panel')}
          className="px-5 py-2.5 rounded-xl bg-emerald-500 text-slate-950 text-xs font-bold"
        >
          Ir a Mi Panel de Local
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col max-w-5xl w-full mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-amber-500 to-orange-400 text-slate-950 flex items-center justify-center">
            <Shield className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-white leading-tight">Administración SaaS</h1>
            <p className="text-xs text-slate-400">
              {user.name} &bull; <span className="text-amber-400 font-mono">{user.email}</span>
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigateTo('/')}
          className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Volver</span>
        </button>
      </header>

      {feedback && (
        <div
          className={`p-3.5 rounded-2xl border text-xs flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
              : 'bg-rose-500/10 border-rose-500/20 text-rose-400'
          }`}
        >
          {feedback.type === 'ok' ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
          <span>{feedback.msg}</span>
        </div>
      )}

      {/* KPIs */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
          {[
            { label: 'Chapas Totales', value: stats.totalDoorbells, color: 'text-white' },
            { label: 'Activas', value: stats.activeDoorbells, color: 'text-emerald-400' },
            { label: 'En Stock', value: stats.unclaimedDoorbells, color: 'text-amber-400' },
            { label: 'Suspendidas', value: stats.suspendedDoorbells, color: 'text-rose-400' },
            { label: 'Dueños / Locales', value: stats.totalOwners, color: 'text-sky-400' },
            { label: 'Llamadas', value: stats.totalCalls, color: 'text-teal-400' },
          ].map((k) => (
            <div key={k.label} className="p-3 rounded-2xl bg-slate-900 border border-slate-800 text-center">
              <p className={`text-xl font-extrabold font-mono ${k.color}`}>{k.value}</p>
              <p className="text-[10px] uppercase tracking-wider text-slate-400 mt-0.5">{k.label}</p>
            </div>
          ))}
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-2 border-b border-slate-800 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('doorbells')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
            activeTab === 'doorbells' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white bg-slate-900'
          }`}
        >
          <QrCode className="w-4 h-4" />
          <span>Inventario Hardware</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('users')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
            activeTab === 'users' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white bg-slate-900'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Usuarios ({users.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('calls')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
            activeTab === 'calls' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white bg-slate-900'
          }`}
        >
          <History className="w-4 h-4" />
          <span>Llamadas Globales</span>
        </button>
      </div>

      {/* TAB 1: DOORBELLS */}
      {activeTab === 'doorbells' && (
        <div className="space-y-4">
          {/* Batch generator + Filters */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <form
              onSubmit={handleCreateBatch}
              className="p-3.5 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2">
                <PackagePlus className="w-4 h-4 text-amber-400 flex-shrink-0" />
                <span className="text-xs font-bold text-white">Generar Stock:</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={batchCount}
                  onChange={(e) => setBatchCount(parseInt(e.target.value, 10) || 1)}
                  className="w-16 bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-xs text-white font-mono text-center"
                />
              </div>
              <button
                type="submit"
                className="px-3 py-1.5 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold hover:bg-amber-400 transition"
              >
                Crear Chapas
              </button>
            </form>

            <div className="p-3.5 rounded-2xl bg-slate-900 border border-slate-800 flex items-center gap-2">
              <Search className="w-4 h-4 text-slate-400" />
              <input
                type="text"
                placeholder="Buscar serial o local..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="flex-1 bg-transparent text-xs text-white focus:outline-none"
              />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-xs text-slate-300"
              >
                <option value="">Todos</option>
                <option value="ACTIVE">ACTIVE</option>
                <option value="UNCLAIMED">UNCLAIMED</option>
                <option value="SUSPENDED">SUSPENDED</option>
              </select>
            </div>
          </div>

          {/* Inventory list */}
          {isLoading ? (
            <div className="py-10 flex justify-center">
              <RefreshCw className="w-6 h-6 text-amber-400 animate-spin" />
            </div>
          ) : (
            <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-1">
              {doorbells.map((db) => (
                <div
                  key={db.id}
                  className="p-3 rounded-2xl bg-slate-900 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-3">
                    <span className="px-2 py-1 rounded-lg bg-slate-950 border border-slate-800 font-mono font-bold text-emerald-400">
                      {db.serialNumber}
                    </span>
                    <div>
                      <p className="font-bold text-white">
                        {db.name || 'Sin asignar'}{' '}
                        <span className="text-slate-500 font-mono font-normal">
                          (PIN: {db.claimCode})
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-400">
                        {db.owner ? `Dueño: ${db.owner.name} (${db.owner.email})` : 'Sin cuenta vinculada'} &bull;{' '}
                        {db._count.units} unidad(es)
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        db.status === 'ACTIVE'
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : db.status === 'UNCLAIMED'
                          ? 'bg-amber-500/15 text-amber-400'
                          : 'bg-rose-500/15 text-rose-400'
                      }`}
                    >
                      {db.status}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleToggleStatus(db)}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200 transition"
                    >
                      {db.status === 'SUSPENDED' ? 'Reactivar' : 'Suspender'}
                    </button>
                    <a
                      href={`/d/${db.serialNumber}`}
                      target="_blank"
                      rel="noreferrer"
                      className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-emerald-400 transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: USERS */}
      {activeTab === 'users' && (
        <div className="space-y-4">
          <form
            onSubmit={handleCreateUser}
            className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-3"
          >
            <p className="text-xs font-bold text-amber-400">Alta Manual de Cliente (Local) o Administrador</p>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <input
                type="text"
                required
                placeholder="Nombre / Local"
                value={newUserName}
                onChange={(e) => setNewUserName(e.target.value)}
                className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
              />
              <input
                type="email"
                required
                placeholder="Correo"
                value={newUserEmail}
                onChange={(e) => setNewUserEmail(e.target.value)}
                className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
              />
              <input
                type="password"
                required
                minLength={6}
                placeholder="Contraseña"
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
                className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
              />
              <div className="flex gap-2">
                <select
                  value={newUserRole}
                  onChange={(e) => setNewUserRole(e.target.value as 'OWNER' | 'ADMIN')}
                  className="bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs text-white"
                >
                  <option value="OWNER">OWNER (Local)</option>
                  <option value="ADMIN">ADMIN</option>
                </select>
                <button
                  type="submit"
                  className="flex-1 px-3 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-bold hover:bg-amber-400 transition"
                >
                  Crear
                </button>
              </div>
            </div>
          </form>

          <div className="space-y-2">
            {users.map((u) => (
              <div
                key={u.id}
                className="p-3 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-between text-xs"
              >
                <div>
                  <p className="font-bold text-white">{u.name}</p>
                  <p className="text-[11px] text-slate-400 font-mono">{u.email}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-slate-400">{u._count.ownedDoorbells} chapa(s)</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      u.role === 'ADMIN' ? 'bg-amber-500/15 text-amber-400' : 'bg-emerald-500/15 text-emerald-400'
                    }`}
                  >
                    {u.role}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: GLOBAL CALLS */}
      {activeTab === 'calls' && (
        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-2">
          {calls.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-6">Sin llamadas registradas.</p>
          ) : (
            calls.map((c) => (
              <div
                key={c.id}
                className="p-3 rounded-xl bg-slate-950 border border-slate-800/80 flex items-center justify-between text-xs"
              >
                <div>
                  <p className="font-bold text-white">
                    {c.unit.doorbell.serialNumber} ({c.unit.doorbell.name || 'Sin nombre'}) &bull;{' '}
                    <span className="text-emerald-400">{c.unit.label}</span>
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {new Date(c.startedAt).toLocaleString('es-AR')}
                    {c.visitorIp ? ` • IP ${c.visitorIp}` : ''}
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-slate-800 font-mono text-[11px] font-bold text-slate-200">
                  {c.status}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
