import React, { useState, useEffect, useCallback } from 'react';
import {
  Store,
  QrCode,
  Plus,
  Trash2,
  Save,
  LogOut,
  ExternalLink,
  History,
  User as UserIcon,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Shield,
  ArrowLeft,
  PhoneCall,
} from 'lucide-react';
import { io } from 'socket.io-client';
import { useAuth, apiRequest, navigateTo } from '../context/AuthContext.js';
import { CONFIG } from '../config.js';
import { useAudioTone } from '../hooks/useAudioTone.js';

interface ResidentInfo {
  id: string;
  name: string;
  telegramChatId: string | null;
}

interface DoorbellUnitItem {
  id: string;
  label: string;
  floor: string | null;
  residents: ResidentInfo[];
  _count?: { callSessions: number };
}

interface OwnerDoorbell {
  id: string;
  serialNumber: string;
  status: 'UNCLAIMED' | 'ACTIVE' | 'SUSPENDED';
  slug: string | null;
  name: string | null;
  address: string | null;
  units: DoorbellUnitItem[];
}

interface CallHistoryItem {
  id: string;
  status: string;
  visitorIp: string | null;
  startedAt: string;
  connectedAt: string | null;
  endedAt: string | null;
  unit: {
    label: string;
    doorbell: { serialNumber: string; name: string | null };
  };
}

export const OwnerDashboardPage: React.FC = () => {
  const { user, token, isLoading: authLoading, logout, refreshUser } = useAuth();
  const { playDoorbellChime } = useAudioTone();
  const [activeTab, setActiveTab] = useState<'plates' | 'calls' | 'profile'>('plates');
  const [incomingCall, setIncomingCall] = useState<{
    callId: string;
    doorbellName: string;
    unitLabel: string;
    residentPath: string;
  } | null>(null);

  const [doorbells, setDoorbells] = useState<OwnerDoorbell[]>([]);
  const [calls, setCalls] = useState<CallHistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Claim new plate state
  const [showClaimForm, setShowClaimForm] = useState(false);
  const [claimSerial, setClaimSerial] = useState('');
  const [claimPin, setClaimPin] = useState('');
  const [claimName, setClaimName] = useState('');
  const [claimAddress, setClaimAddress] = useState('');
  const [claimUnitLabel, setClaimUnitLabel] = useState('Recepción / Caja');

  // Edit doorbell metadata state (keyed by doorbellId)
  const [editForms, setEditForms] = useState<Record<string, { name: string; address: string; slug: string }>>({});
  // Add unit state (keyed by doorbellId)
  const [newUnits, setNewUnits] = useState<Record<string, { label: string; residentName: string; telegramChatId: string }>>({});
  // Edit unit state (keyed by unitId)
  const [unitEdits, setUnitEdits] = useState<Record<string, { label: string; residentName: string; telegramChatId: string }>>({});

  // Profile state
  const [profileName, setProfileName] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const [profileTelegram, setProfileTelegram] = useState('');

  const loadData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [dbRes, callsRes] = await Promise.all([
        apiRequest<{ success: boolean; doorbells: OwnerDoorbell[] }>('/owner/doorbells'),
        apiRequest<{ success: boolean; calls: CallHistoryItem[] }>('/owner/calls'),
      ]);

      setDoorbells(dbRes.doorbells);
      setCalls(callsRes.calls);

      const forms: Record<string, { name: string; address: string; slug: string }> = {};
      const uEdits: Record<string, { label: string; residentName: string; telegramChatId: string }> = {};
      for (const db of dbRes.doorbells) {
        forms[db.id] = {
          name: db.name || '',
          address: db.address || '',
          slug: db.slug || '',
        };
        for (const u of db.units) {
          uEdits[u.id] = {
            label: u.label,
            residentName: u.residents[0]?.name || '',
            telegramChatId: u.residents[0]?.telegramChatId || '',
          };
        }
      }
      setEditForms(forms);
      setUnitEdits(uEdits);
    } catch (err: any) {
      setFeedback({ type: 'err', msg: err.message || 'Error al cargar datos del panel.' });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authLoading && !user) {
      navigateTo('/login');
      return;
    }
    if (user) {
      setProfileName(user.name);
      setProfilePhone(user.phone || '');
      setProfileTelegram(user.telegramChatId || '');
      loadData();
    }
  }, [authLoading, user, loadData]);

  // Listen for live incoming doorbell calls in real time while on /panel
  useEffect(() => {
    if (!token || !user) return;
    const socket = io(CONFIG.SOCKET_URL, {
      transports: ['websocket', 'polling'],
    });
    socket.on('connect', () => {
      socket.emit('join_owner_room', { token });
    });
    socket.on('incoming_call', (payload) => {
      setIncomingCall(payload);
      playDoorbellChime();
    });
    return () => {
      socket.disconnect();
    };
  }, [token, user, playDoorbellChime]);

  const notify = (type: 'ok' | 'err', msg: string) => {
    setFeedback({ type, msg });
    setTimeout(() => setFeedback(null), 4500);
  };

  const handleClaimPlate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/owner/doorbells/claim', {
        method: 'POST',
        body: JSON.stringify({
          serialNumber: claimSerial.trim().toUpperCase(),
          claimCode: claimPin.trim(),
          name: claimName.trim(),
          address: claimAddress.trim() || undefined,
          units: [claimUnitLabel.trim() || 'Recepción'],
        }),
      });
      setClaimSerial('');
      setClaimPin('');
      setClaimName('');
      setClaimAddress('');
      setShowClaimForm(false);
      notify('ok', '¡Chapa vinculada y activada en tu cuenta!');
      loadData();
    } catch (err: any) {
      notify('err', err.message);
    }
  };

  const handleSaveDoorbell = async (doorbellId: string) => {
    const form = editForms[doorbellId];
    if (!form) return;
    try {
      await apiRequest(`/owner/doorbells/${doorbellId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: form.name.trim(),
          address: form.address.trim() || null,
          slug: form.slug.trim() ? form.slug.trim().toLowerCase() : null,
        }),
      });
      notify('ok', 'Datos del local actualizados.');
      loadData();
    } catch (err: any) {
      notify('err', err.message);
    }
  };

  const handleAddUnit = async (doorbellId: string) => {
    const draft = newUnits[doorbellId];
    if (!draft?.label?.trim()) return;
    try {
      await apiRequest(`/owner/doorbells/${doorbellId}/units`, {
        method: 'POST',
        body: JSON.stringify({
          label: draft.label.trim(),
          residentName: draft.residentName.trim() || undefined,
          telegramChatId: draft.telegramChatId.trim() || undefined,
        }),
      });
      setNewUnits((prev) => ({ ...prev, [doorbellId]: { label: '', residentName: '', telegramChatId: '' } }));
      notify('ok', 'Unidad agregada.');
      loadData();
    } catch (err: any) {
      notify('err', err.message);
    }
  };

  const handleSaveUnit = async (unitId: string) => {
    const draft = unitEdits[unitId];
    if (!draft) return;
    try {
      await apiRequest(`/owner/units/${unitId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          label: draft.label.trim(),
          residentName: draft.residentName.trim() || undefined,
          telegramChatId: draft.telegramChatId.trim() || null,
        }),
      });
      notify('ok', 'Unidad actualizada.');
      loadData();
    } catch (err: any) {
      notify('err', err.message);
    }
  };

  const handleDeleteUnit = async (unitId: string) => {
    try {
      await apiRequest(`/owner/units/${unitId}`, { method: 'DELETE' });
      notify('ok', 'Unidad eliminada.');
      loadData();
    } catch (err: any) {
      notify('err', err.message);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({
          name: profileName.trim(),
          phone: profilePhone.trim() || null,
          telegramChatId: profileTelegram.trim() || null,
        }),
      });
      await refreshUser();
      notify('ok', 'Perfil actualizado correctamente.');
    } catch (err: any) {
      notify('err', err.message);
    }
  };

  if (authLoading || !user) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <RefreshCw className="w-8 h-8 text-emerald-400 animate-spin" />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col max-w-5xl w-full mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 text-slate-950 flex items-center justify-center">
            <Store className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-white leading-tight">Panel de Mi Local</h1>
            <p className="text-xs text-slate-400">
              {user.name} &bull; <span className="text-emerald-400 font-mono">{user.email}</span>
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

      {incomingCall && (
        <div className="p-4 rounded-2xl bg-emerald-500/15 border border-emerald-400/50 flex flex-wrap items-center justify-between gap-3 shadow-lg shadow-emerald-950/50 animate-pulse">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center">
              <PhoneCall className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-extrabold uppercase tracking-wider text-emerald-300">
                🔔 ¡Están tocando el timbre!
              </p>
              <p className="text-sm font-bold text-white">
                {incomingCall.doorbellName} &bull; {incomingCall.unitLabel}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigateTo(incomingCall.residentPath)}
              className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-extrabold hover:bg-emerald-400 transition"
            >
              Atender Videollamada
            </button>
            <button
              type="button"
              onClick={() => setIncomingCall(null)}
              className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-300 text-xs font-semibold hover:bg-slate-800 transition"
            >
              Descartar
            </button>
          </div>
        </div>
      )}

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

      {/* Navigation Tabs */}
      <div className="flex gap-2 border-b border-slate-800 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('plates')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
            activeTab === 'plates' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white bg-slate-900'
          }`}
        >
          <QrCode className="w-4 h-4" />
          <span>Mis Chapas ({doorbells.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('calls')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
            activeTab === 'calls' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white bg-slate-900'
          }`}
        >
          <History className="w-4 h-4" />
          <span>Historial ({calls.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('profile')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition ${
            activeTab === 'profile' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white bg-slate-900'
          }`}
        >
          <UserIcon className="w-4 h-4" />
          <span>Mi Cuenta</span>
        </button>
      </div>

      {/* TAB 1: PLATES */}
      {activeTab === 'plates' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-200">Chapas QR de tu Local o Propiedad</h2>
            <button
              type="button"
              onClick={() => setShowClaimForm(!showClaimForm)}
              className="px-3.5 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-bold flex items-center gap-1.5 hover:bg-emerald-400 transition"
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>{showClaimForm ? 'Cerrar' : 'Vincular Nueva Chapa'}</span>
            </button>
          </div>

          {showClaimForm && (
            <form
              onSubmit={handleClaimPlate}
              className="p-4 rounded-2xl bg-slate-900 border border-emerald-500/30 space-y-3"
            >
              <p className="text-xs font-bold text-emerald-400">Activar Chapa Nueva con PIN del Sobre</p>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  placeholder="Serial (ej: UG-1006)"
                  value={claimSerial}
                  onChange={(e) => setClaimSerial(e.target.value)}
                  className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-emerald-400 font-mono uppercase"
                />
                <input
                  type="text"
                  required
                  maxLength={4}
                  placeholder="PIN (4 dígitos)"
                  value={claimPin}
                  onChange={(e) => setClaimPin(e.target.value)}
                  className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white font-mono"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  required
                  placeholder="Nombre del Local"
                  value={claimName}
                  onChange={(e) => setClaimName(e.target.value)}
                  className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                />
                <input
                  type="text"
                  placeholder="Dirección (Opcional)"
                  value={claimAddress}
                  onChange={(e) => setClaimAddress(e.target.value)}
                  className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                />
                <input
                  type="text"
                  placeholder="Unidad inicial (ej: Caja)"
                  value={claimUnitLabel}
                  onChange={(e) => setClaimUnitLabel(e.target.value)}
                  className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-bold hover:bg-emerald-400 transition"
              >
                Activar y Vincular
              </button>
            </form>
          )}

          {isLoading ? (
            <div className="py-12 flex justify-center">
              <RefreshCw className="w-6 h-6 text-emerald-400 animate-spin" />
            </div>
          ) : doorbells.length === 0 ? (
            <div className="p-8 rounded-2xl bg-slate-900/60 border border-slate-800 text-center space-y-2">
              <p className="text-sm font-bold text-white">Aún no tienes chapas vinculadas</p>
              <p className="text-xs text-slate-400">
                Usa &ldquo;Vincular Nueva Chapa&rdquo; con el número de serie y el PIN de tu tarjeta.
              </p>
            </div>
          ) : (
            doorbells.map((db) => {
              const form = editForms[db.id] || { name: '', address: '', slug: '' };
              const draftUnit = newUnits[db.id] || { label: '', residentName: '', telegramChatId: '' };

              return (
                <div key={db.id} className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-4">
                  {/* Plate header */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 font-mono text-xs font-bold text-emerald-400">
                        {db.serialNumber}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          db.status === 'ACTIVE'
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : 'bg-amber-500/15 text-amber-400'
                        }`}
                      >
                        {db.status}
                      </span>
                    </div>

                    <a
                      href={`/d/${db.serialNumber}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:underline font-semibold"
                    >
                      <span>Abrir Timbre /d/{db.serialNumber}</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>

                  {/* Property metadata form */}
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <input
                      type="text"
                      placeholder="Nombre"
                      value={form.name}
                      onChange={(e) =>
                        setEditForms((p) => ({ ...p, [db.id]: { ...form, name: e.target.value } }))
                      }
                      className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="text"
                      placeholder="Dirección"
                      value={form.address}
                      onChange={(e) =>
                        setEditForms((p) => ({ ...p, [db.id]: { ...form, address: e.target.value } }))
                      }
                      className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="text"
                      placeholder="Slug (ej: mi-local)"
                      value={form.slug}
                      onChange={(e) =>
                        setEditForms((p) => ({ ...p, [db.id]: { ...form, slug: e.target.value } }))
                      }
                      className="bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-300 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveDoorbell(db.id)}
                      className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white flex items-center justify-center gap-1.5 transition"
                    >
                      <Save className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Guardar Local</span>
                    </button>
                  </div>

                  {/* Units section */}
                  <div className="pt-2 border-t border-slate-800/80 space-y-2">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                      Unidades / Sectores y Alertas Telegram
                    </p>
                    <div className="space-y-2">
                      {db.units.map((u) => {
                        const uForm = unitEdits[u.id] || { label: u.label, residentName: '', telegramChatId: '' };
                        return (
                          <div key={u.id} className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-center bg-slate-950/60 p-2 rounded-xl border border-slate-800/60">
                            <input
                              type="text"
                              value={uForm.label}
                              onChange={(e) =>
                                setUnitEdits((p) => ({ ...p, [u.id]: { ...uForm, label: e.target.value } }))
                              }
                              placeholder="Unidad / Sector"
                              className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white"
                            />
                            <input
                              type="text"
                              value={uForm.residentName}
                              onChange={(e) =>
                                setUnitEdits((p) => ({ ...p, [u.id]: { ...uForm, residentName: e.target.value } }))
                              }
                              placeholder="Responsable"
                              className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-300"
                            />
                            <input
                              type="text"
                              value={uForm.telegramChatId}
                              onChange={(e) =>
                                setUnitEdits((p) => ({ ...p, [u.id]: { ...uForm, telegramChatId: e.target.value } }))
                              }
                              placeholder="Telegram Chat ID"
                              className="bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-sky-300 font-mono"
                            />
                            <div className="flex items-center gap-1.5 justify-end">
                              <button
                                type="button"
                                onClick={() => handleSaveUnit(u.id)}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 text-xs font-bold transition"
                              >
                                Guardar
                              </button>
                              {db.units.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteUnit(u.id)}
                                  aria-label="Eliminar unidad"
                                  className="p-1.5 rounded-lg bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 transition"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Add new unit */}
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
                      <input
                        type="text"
                        placeholder="+ Nueva unidad (ej: Depósito)"
                        value={draftUnit.label}
                        onChange={(e) =>
                          setNewUnits((p) => ({ ...p, [db.id]: { ...draftUnit, label: e.target.value } }))
                        }
                        className="bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-white"
                      />
                      <input
                        type="text"
                        placeholder="Responsable (opcional)"
                        value={draftUnit.residentName}
                        onChange={(e) =>
                          setNewUnits((p) => ({ ...p, [db.id]: { ...draftUnit, residentName: e.target.value } }))
                        }
                        className="bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-300"
                      />
                      <input
                        type="text"
                        placeholder="Telegram Chat ID"
                        value={draftUnit.telegramChatId}
                        onChange={(e) =>
                          setNewUnits((p) => ({ ...p, [db.id]: { ...draftUnit, telegramChatId: e.target.value } }))
                        }
                        className="bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-300 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => handleAddUnit(db.id)}
                        className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-emerald-400 flex items-center justify-center gap-1 transition"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Agregar Unidad</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: CALL HISTORY */}
      {activeTab === 'calls' && (
        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
          <h2 className="text-sm font-bold text-white">Últimas 50 Llamadas Recibidas</h2>
          {calls.length === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No hay llamadas registradas todavía.</p>
          ) : (
            <div className="space-y-2">
              {calls.map((c) => (
                <div
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-950 border border-slate-800/80 text-xs"
                >
                  <div>
                    <p className="font-bold text-white">
                      {c.unit.doorbell.name || c.unit.doorbell.serialNumber} &bull;{' '}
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
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: PROFILE */}
      {activeTab === 'profile' && (
        <form onSubmit={handleSaveProfile} className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-3 max-w-md">
          <h2 className="text-sm font-bold text-white">Datos de tu Cuenta</h2>
          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Nombre</label>
            <input
              type="text"
              required
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">Teléfono</label>
            <input
              type="text"
              value={profilePhone}
              onChange={(e) => setProfilePhone(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
              Telegram Chat ID por defecto
            </label>
            <input
              type="text"
              value={profileTelegram}
              onChange={(e) => setProfileTelegram(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-sky-300 font-mono"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2.5 rounded-xl bg-emerald-500 text-slate-950 text-xs font-bold hover:bg-emerald-400 transition"
          >
            Guardar Cambios
          </button>
        </form>
      )}
    </div>
  );
};
