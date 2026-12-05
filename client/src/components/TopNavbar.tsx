import React, { useState, useEffect } from 'react';
import {
  Bell,
  Menu,
  X,
  LogIn,
  UserPlus,
  Store,
  Shield,
  LogOut,
  KeyRound,
  Home,
} from 'lucide-react';
import { useAuth, navigateTo } from '../context/AuthContext.js';

interface TopNavbarProps {
  currentPath: string;
}

export const TopNavbar: React.FC<TopNavbarProps> = ({ currentPath }) => {
  const { user, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  // Close mobile drawer automatically on route change
  useEffect(() => {
    setMobileOpen(false);
  }, [currentPath]);

  const handleNav = (path: string) => {
    setMobileOpen(false);
    navigateTo(path);
  };

  const isActive = (path: string) => currentPath === path;

  return (
    <header className="sticky top-0 z-40 w-full bg-slate-950/85 backdrop-blur-md border-b border-slate-800/80">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        {/* Brand */}
        <button
          type="button"
          onClick={() => handleNav('/')}
          className="flex items-center gap-2.5 text-left group focus:outline-none"
        >
          <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center text-slate-950 shadow-md shadow-emerald-950/50 group-hover:brightness-110 transition">
            <Bell className="w-5 h-5 stroke-[2.5]" />
          </div>
          <div>
            <span className="block text-sm font-extrabold text-white tracking-tight leading-none">
              UrGrowUp
            </span>
            <span className="block text-[10px] font-semibold text-emerald-400 uppercase tracking-wider mt-0.5">
              Smart Doorbell
            </span>
          </div>
        </button>

        {/* Desktop Navigation */}
        <nav className="hidden md:flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleNav('/')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
              isActive('/')
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-white hover:bg-slate-900'
            }`}
          >
            <Home className="w-3.5 h-3.5" />
            <span>Inicio</span>
          </button>

          <button
            type="button"
            onClick={() => handleNav('/activar')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
              currentPath.startsWith('/activar')
                ? 'bg-slate-800 text-emerald-400'
                : 'text-slate-400 hover:text-white hover:bg-slate-900'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>Activar Chapa</span>
          </button>

          {user && (
            <button
              type="button"
              onClick={() => handleNav('/panel')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
                isActive('/panel')
                  ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                  : 'text-slate-300 hover:text-white hover:bg-slate-900'
              }`}
            >
              <Store className="w-3.5 h-3.5" />
              <span>Mi Local</span>
            </button>
          )}

          {user?.role === 'ADMIN' && (
            <button
              type="button"
              onClick={() => handleNav('/admin')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition ${
                isActive('/admin')
                  ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                  : 'text-amber-300/90 hover:text-amber-300 hover:bg-slate-900'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              <span>Admin SaaS</span>
            </button>
          )}
        </nav>

        {/* Desktop Auth Actions */}
        <div className="hidden md:flex items-center gap-2">
          {user ? (
            <div className="flex items-center gap-2">
              <div className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-200 max-w-[140px] truncate">
                  {user.name}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                    user.role === 'ADMIN'
                      ? 'bg-amber-500/15 text-amber-400'
                      : 'bg-emerald-500/15 text-emerald-400'
                  }`}
                >
                  {user.role === 'ADMIN' ? 'Admin' : 'Local'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  logout();
                  handleNav('/');
                }}
                className="px-3 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs font-semibold flex items-center gap-1.5 hover:bg-rose-500/20 transition"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Salir</span>
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => handleNav('/login')}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition ${
                  isActive('/login')
                    ? 'bg-slate-800 border-slate-600 text-white'
                    : 'bg-slate-900 border-slate-800 text-slate-200 hover:bg-slate-800'
                }`}
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Iniciar Sesión</span>
              </button>
              <button
                type="button"
                onClick={() => handleNav('/registro')}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition shadow-md ${
                  isActive('/registro')
                    ? 'bg-emerald-400 text-slate-950'
                    : 'bg-gradient-to-tr from-emerald-500 to-teal-400 text-slate-950 hover:brightness-110'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Registrarse</span>
              </button>
            </>
          )}
        </div>

        {/* Mobile Right Controls (Compact CTA + Hamburger) */}
        <div className="flex md:hidden items-center gap-2">
          {!user && !isActive('/login') && (
            <button
              type="button"
              onClick={() => handleNav('/login')}
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-200 text-xs font-bold flex items-center gap-1"
            >
              <LogIn className="w-3.5 h-3.5 text-emerald-400" />
              <span>Ingresar</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            aria-label={mobileOpen ? 'Cerrar menú' : 'Abrir menú'}
            aria-expanded={mobileOpen}
            className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-200 hover:bg-slate-800 transition"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Responsive Mobile Menu Drawer */}
      {mobileOpen && (
        <div className="md:hidden border-t border-slate-800/80 bg-slate-950/95 backdrop-blur-lg px-4 py-4 space-y-3 shadow-2xl">
          {user && (
            <div className="p-3 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-white">{user.name}</p>
                <p className="text-[11px] text-slate-400 font-mono">{user.email}</p>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                  user.role === 'ADMIN'
                    ? 'bg-amber-500/15 text-amber-400'
                    : 'bg-emerald-500/15 text-emerald-400'
                }`}
              >
                {user.role === 'ADMIN' ? 'Admin' : 'Local'}
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-1.5">
            <button
              type="button"
              onClick={() => handleNav('/')}
              className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2.5 transition ${
                isActive('/') ? 'bg-slate-800 text-white' : 'text-slate-300 hover:bg-slate-900'
              }`}
            >
              <Home className="w-4 h-4 text-emerald-400" />
              <span>Inicio</span>
            </button>

            <button
              type="button"
              onClick={() => handleNav('/activar')}
              className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2.5 transition ${
                currentPath.startsWith('/activar')
                  ? 'bg-slate-800 text-emerald-400'
                  : 'text-slate-300 hover:bg-slate-900'
              }`}
            >
              <KeyRound className="w-4 h-4 text-emerald-400" />
              <span>Activar Chapa</span>
            </button>

            {user && (
              <button
                type="button"
                onClick={() => handleNav('/panel')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2.5 transition ${
                  isActive('/panel')
                    ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                    : 'text-slate-200 hover:bg-slate-900'
                }`}
              >
                <Store className="w-4 h-4 text-emerald-400" />
                <span>Mi Local (Panel)</span>
              </button>
            )}

            {user?.role === 'ADMIN' && (
              <button
                type="button"
                onClick={() => handleNav('/admin')}
                className={`w-full px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2.5 transition ${
                  isActive('/admin')
                    ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                    : 'text-amber-300 hover:bg-slate-900'
                }`}
              >
                <Shield className="w-4 h-4 text-amber-400" />
                <span>Panel Administrador</span>
              </button>
            )}
          </div>

          <div className="pt-2 border-t border-slate-800/80">
            {user ? (
              <button
                type="button"
                onClick={() => {
                  logout();
                  handleNav('/');
                }}
                className="w-full py-2.5 px-4 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-400 text-xs font-bold flex items-center justify-center gap-2 hover:bg-rose-500/20 transition"
              >
                <LogOut className="w-4 h-4" />
                <span>Cerrar Sesión</span>
              </button>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => handleNav('/login')}
                  className="py-2.5 px-3 rounded-xl bg-slate-900 border border-slate-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 hover:bg-slate-800 transition"
                >
                  <LogIn className="w-4 h-4 text-emerald-400" />
                  <span>Iniciar Sesión</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleNav('/registro')}
                  className="py-2.5 px-3 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-400 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 hover:brightness-110 transition"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Registrarse</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  );
};
