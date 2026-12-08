import React, { useState, useEffect } from 'react';
import {
  ShieldCheck,
  Store,
  LogIn,
  UserPlus,
  AlertTriangle,
  KeyRound,
  ArrowLeft,
} from 'lucide-react';
import { useAuth, navigateTo } from '../context/AuthContext.js';

interface LoginPageProps {
  initialMode?: 'login' | 'register';
}

export const LoginPage: React.FC<LoginPageProps> = ({ initialMode = 'login' }) => {
  const { user, login, register } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);

  useEffect(() => {
    setMode(initialMode);
    setErrorMsg(null);
  }, [initialMode]);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      navigateTo(user.role === 'ADMIN' ? '/admin' : '/panel');
    }
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setIsSubmitting(true);

    try {
      if (mode === 'login') {
        const loggedUser = await login(email, password);
        navigateTo(loggedUser.role === 'ADMIN' ? '/admin' : '/panel');
      } else {
        const createdUser = await register({
          name,
          email,
          password,
          phone: phone.trim() || undefined,
          telegramChatId: telegramChatId.trim() || undefined,
        });
        navigateTo(createdUser.role === 'ADMIN' ? '/admin' : '/panel');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'No se pudo completar la operación.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col justify-between max-w-md w-full mx-auto px-5 pt-4 pb-safe">
      <div className="mt-1">
        <button
          type="button"
          onClick={() => navigateTo('/')}
          className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Volver</span>
        </button>
      </div>
      <main className="my-auto py-4">
        <header className="flex flex-col items-center text-center mb-6">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center text-slate-950 shadow-lg shadow-emerald-950/60 mb-3">
            {mode === 'login' ? <KeyRound className="w-7 h-7" /> : <Store className="w-7 h-7" />}
          </div>
          <span className="text-[11px] font-bold uppercase tracking-widest text-emerald-400 mb-1">
            Portal UrGrowUp SaaS
          </span>
          <h1 className="text-2xl font-extrabold text-white tracking-tight">
            {mode === 'login' ? 'Iniciar Sesión' : 'Registrar Mi Local'}
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-xs">
            {mode === 'login'
              ? 'Accede como Administrador o Dueño de Local para gestionar tus chapas y unidades.'
              : 'Crea tu cuenta para vincular y administrar la chapa de tu local o edificio.'}
          </p>
        </header>

        {/* Tabs */}
        <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-slate-900 border border-slate-800 mb-5">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setErrorMsg(null);
            }}
            className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
              mode === 'login'
                ? 'bg-emerald-500 text-slate-950 shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Ingresar</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setErrorMsg(null);
            }}
            className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
              mode === 'register'
                ? 'bg-emerald-500 text-slate-950 shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Crear Cuenta</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {errorMsg && (
            <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {mode === 'register' && (
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Nombre / Razón Social
              </label>
              <input
                type="text"
                required
                placeholder="Ej: Café Central / Ariel"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
              />
            </div>
          )}

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              Correo Electrónico
            </label>
            <input
              type="email"
              required
              placeholder="tu@correo.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              Contraseña
            </label>
            <input
              type="password"
              required
              minLength={6}
              placeholder="Mínimo 6 caracteres"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
            />
          </div>

          {mode === 'register' && (
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  Teléfono (Opcional)
                </label>
                <input
                  type="text"
                  placeholder="+54 11..."
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                  Telegram Chat ID
                </label>
                <input
                  type="text"
                  placeholder="Opcional"
                  value={telegramChatId}
                  onChange={(e) => setTelegramChatId(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3.5 px-6 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-400 text-slate-950 font-bold text-sm hover:brightness-110 active:scale-95 transition shadow-xl shadow-emerald-950/80"
          >
            {isSubmitting
              ? 'Procesando...'
              : mode === 'login'
              ? 'Entrar al Panel'
              : 'Crear Cuenta de Local'}
          </button>
        </form>

        {import.meta.env.DEV && mode === 'login' && (
          <div className="mt-5 p-3.5 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Accesos Demo (Solo Desarrollo)
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setEmail('local@urgrowup.com');
                  setPassword('LocalUrGrowUp2026!');
                }}
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-[11px] text-emerald-400 font-semibold transition text-left"
              >
                🏪 Dueño Local
                <span className="block text-[10px] text-slate-400 font-normal">local@urgrowup.com</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmail('admin@urgrowup.com');
                  setPassword('AdminUrGrowUp2026!');
                }}
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-[11px] text-amber-400 font-semibold transition text-left"
              >
                🛡️ Administrador
                <span className="block text-[10px] text-slate-400 font-normal">admin@urgrowup.com</span>
              </button>
            </div>
          </div>
        )}
      </main>

      <footer className="py-3 border-t border-slate-900 flex items-center justify-center gap-2 text-[11px] text-slate-500">
        <ShieldCheck className="w-4 h-4 text-emerald-500" />
        <span>Acceso Seguro UrGrowUp</span>
      </footer>
    </div>
  );
};
