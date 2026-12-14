import React, { useState, useEffect, useRef } from 'react';
import { PhoneCall, BellRing, X } from 'lucide-react';
import { io } from 'socket.io-client';
import { useAuth, navigateTo } from '../context/AuthContext.js';
import { CONFIG } from '../config.js';
import { useAudioTone } from '../hooks/useAudioTone.js';

interface IncomingCallPayload {
  callId: string;
  doorbellName: string;
  unitLabel: string;
  residentPath: string;
  startedAt: string;
}

interface IncomingCallListenerProps {
  currentPath: string;
}

export const IncomingCallListener: React.FC<IncomingCallListenerProps> = ({ currentPath }) => {
  const { user, token } = useAuth();
  const { playDoorbellChime, startRingingTone, stopRingingTone } = useAudioTone();

  const [incomingCall, setIncomingCall] = useState<IncomingCallPayload | null>(null);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission>(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return Notification.permission;
    }
    return 'denied';
  });

  const currentPathRef = useRef(currentPath);
  currentPathRef.current = currentPath;

  const incomingCallRef = useRef<IncomingCallPayload | null>(null);
  incomingCallRef.current = incomingCall;

  // Clear banner and stop sound if user enters a /call/ screen
  useEffect(() => {
    if (currentPath.startsWith('/call/')) {
      stopRingingTone();
      setIncomingCall(null);
    }
  }, [currentPath, stopRingingTone]);

  useEffect(() => {
    if (!token || !user) return;

    const socket = io(CONFIG.SOCKET_URL, {
      transports: ['polling', 'websocket'],
      reconnection: true,
    });

    const subscribe = () => {
      socket.emit('join_owner_room', { token });
    };

    socket.on('connect', subscribe);

    socket.on('incoming_call', (payload: IncomingCallPayload) => {
      if (currentPathRef.current.startsWith('/call/')) return;

      setIncomingCall(payload);
      playDoorbellChime();
      startRingingTone();

      // Fire native desktop/OS notification if permitted
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        try {
          const notif = new Notification(`🔔 ¡Tocan el timbre! — ${payload.doorbellName}`, {
            body: `Unidad: ${payload.unitLabel}. Haz clic para atender la videollamada.`,
            tag: `call-${payload.callId}`,
            requireInteraction: true,
          });
          notif.onclick = () => {
            window.focus();
            stopRingingTone();
            setIncomingCall(null);
            navigateTo(payload.residentPath);
            notif.close();
          };
        } catch {
          // Ignore Notification API errors on unsupported mobile browsers
        }
      }
    });

    socket.on('incoming_call_ended', ({ callId }: { callId: string }) => {
      if (incomingCallRef.current?.callId === callId) {
        stopRingingTone();
        setIncomingCall(null);
      }
    });

    return () => {
      stopRingingTone();
      socket.disconnect();
    };
  }, [token, user, playDoorbellChime, startRingingTone, stopRingingTone]);

  const handleRequestNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const result = await Notification.requestPermission();
      setNotifPermission(result);
    } catch {
      // ignore
    }
  };

  if (!user) return null;

  return (
    <>
      {/* Floating Incoming Call Notification Modal */}
      {incomingCall && !currentPath.startsWith('/call/') && (
        <div className="fixed top-20 right-4 left-4 sm:left-auto sm:w-96 z-50 p-4 rounded-2xl bg-slate-900/95 backdrop-blur-xl border-2 border-emerald-400 shadow-2xl shadow-emerald-950/80 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-500 text-slate-950 flex items-center justify-center animate-bounce flex-shrink-0">
                <PhoneCall className="w-6 h-6" />
              </div>
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-400">
                  🔔 ¡Están tocando el timbre!
                </p>
                <p className="text-sm font-extrabold text-white leading-tight">
                  {incomingCall.doorbellName}
                </p>
                <p className="text-xs text-slate-300">Unidad: {incomingCall.unitLabel}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                stopRingingTone();
                setIncomingCall(null);
              }}
              aria-label="Descartar aviso"
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                const target = incomingCall.residentPath;
                stopRingingTone();
                setIncomingCall(null);
                navigateTo(target);
              }}
              className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-tr from-emerald-500 to-teal-400 text-slate-950 text-xs font-extrabold hover:brightness-110 transition shadow-lg"
            >
              📹 Atender Videollamada
            </button>
            <button
              type="button"
              onClick={() => {
                stopRingingTone();
                setIncomingCall(null);
              }}
              className="px-3.5 py-2.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold hover:bg-slate-700 transition"
            >
              Ignorar
            </button>
          </div>
        </div>
      )}

      {/* Subtle Desktop Notification Permission Prompt (bottom-right) */}
      {notifPermission === 'default' && !currentPath.startsWith('/call/') && !incomingCall && (
        <div className="fixed bottom-4 right-4 z-40">
          <button
            type="button"
            onClick={handleRequestNotifications}
            className="px-3.5 py-2 rounded-xl bg-slate-900/95 border border-emerald-500/40 text-emerald-300 text-xs font-bold shadow-xl hover:bg-slate-800 transition flex items-center gap-2"
          >
            <BellRing className="w-4 h-4 text-emerald-400" />
            <span>Activar avisos de timbre en esta PC</span>
          </button>
        </div>
      )}
    </>
  );
};
