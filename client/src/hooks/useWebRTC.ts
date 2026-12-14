import { useState, useRef, useCallback, useEffect } from 'react';
import { io, Socket } from 'socket.io-client';
import { CONFIG } from '../config.js';

export interface UseWebRTCOptions {
  callId: string;
  role: 'visitor' | 'resident';
  token?: string;
  iceServers?: RTCIceServer[];
  onCallAccepted?: () => void;
  onCallEnded?: (reason: string, durationSeconds?: number) => void;
  onCallMissed?: (message: string) => void;
  onError?: (error: string) => void;
}

export function useWebRTC(options: UseWebRTCOptions) {
  const { callId, role, token, iceServers, onCallAccepted, onCallEnded, onCallMissed, onError } = options;

  const [connectionState, setConnectionState] = useState<RTCPeerConnectionState>('new');
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isCameraOff, setIsCameraOff] = useState<boolean>(false);
  const [peerMuted, setPeerMuted] = useState<boolean>(false);
  const [hasRemoteVideo, setHasRemoteVideo] = useState<boolean>(false);
  const [hasLocalVideo, setHasLocalVideo] = useState<boolean>(false);
  const [localAudioLevel, setLocalAudioLevel] = useState<number>(0);
  const [remoteAudioLevel, setRemoteAudioLevel] = useState<number>(0);

  const facingModeRef = useRef<'user' | 'environment'>('user');

  const socketRef = useRef<Socket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const iceCandidatesQueueRef = useRef<RTCIceCandidateInit[]>([]);
  const iceRestartAttemptedRef = useRef<boolean>(false);
  const isJoinedRef = useRef<boolean>(false);
  const pendingAcceptRef = useRef<boolean>(false);

  // Refs for latest props to avoid stale closures and spurious unmount cleanups
  const callIdRef = useRef<string>(callId);
  const tokenRef = useRef<string | undefined>(token);
  const iceServersRef = useRef<RTCIceServer[] | undefined>(iceServers);
  callIdRef.current = callId;
  tokenRef.current = token;
  iceServersRef.current = iceServers;

  // Web Audio analysers for real-time speech meter (separate RAF handles for local & remote)
  const audioContextRef = useRef<AudioContext | null>(null);
  const localAnimFrameRef = useRef<number | null>(null);
  const remoteAnimFrameRef = useRef<number | null>(null);

  /**
   * Initializes local media stream (mic + front camera) for classic bidirectional video call,
   * falling back gracefully to audio-only if camera is unavailable or denied.
   */
  const getLocalMediaStream = useCallback(async (): Promise<MediaStream> => {
    if (localStreamRef.current) {
      return localStreamRef.current;
    }

    try {
      let stream: MediaStream;

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: CONFIG.AUDIO_CONSTRAINTS.audio,
          video: {
            facingMode: facingModeRef.current,
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
        });
        setHasLocalVideo(true);
        setIsCameraOff(false);
        console.log(`📹 [WebRTC] ${role} camera and audio acquired successfully.`);
      } catch (videoErr) {
        console.warn(`⚠️ [WebRTC] ${role} camera access failed or denied, falling back to audio only:`, videoErr);
        stream = await navigator.mediaDevices.getUserMedia(CONFIG.AUDIO_CONSTRAINTS);
        setHasLocalVideo(false);
        setIsCameraOff(true);
      }

      localStreamRef.current = stream;

      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
        localVideoRef.current.play().catch(console.warn);
      }

      setupAudioMeters(stream, 'local');
      return stream;
    } catch (err: any) {
      console.error('❌ [WebRTC] Media permission denied:', err);
      const msg = err.name === 'NotAllowedError'
        ? 'Permiso de micrófono o cámara denegado. Habilita los permisos en tu navegador.'
        : 'No se pudo acceder a los dispositivos de audio o video.';
      if (onError) onError(msg);
      throw new Error(msg);
    }
  }, [role, onError]);

  /**
   * Sets up Web Audio AnalyserNode to calculate speech volume levels (0-100)
   */
  const setupAudioMeters = useCallback((stream: MediaStream, type: 'local' | 'remote') => {
    try {
      const audioTracks = stream.getAudioTracks();
      if (!audioTracks || audioTracks.length === 0) return;

      if (!audioContextRef.current) {
        const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
        audioContextRef.current = new AudioCtxClass();
      }

      const ctx = audioContextRef.current;
      if (ctx.state === 'suspended') ctx.resume();

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.5;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      const checkLevel = () => {
        if (!analyser) return;
        analyser.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < dataArray.length; i++) {
          sum += dataArray[i];
        }
        const avg = sum / dataArray.length;
        const normalized = Math.min(100, Math.round((avg / 128) * 100));

        if (type === 'local') {
          setLocalAudioLevel(normalized);
          localAnimFrameRef.current = requestAnimationFrame(checkLevel);
        } else {
          setRemoteAudioLevel(normalized);
          remoteAnimFrameRef.current = requestAnimationFrame(checkLevel);
        }
      };

      if (type === 'local') {
        if (localAnimFrameRef.current) cancelAnimationFrame(localAnimFrameRef.current);
        localAnimFrameRef.current = requestAnimationFrame(checkLevel);
      } else {
        if (remoteAnimFrameRef.current) cancelAnimationFrame(remoteAnimFrameRef.current);
        remoteAnimFrameRef.current = requestAnimationFrame(checkLevel);
      }
    } catch (e) {
      console.warn('Audio metering unavailable:', e);
    }
  }, []);

  /**
   * Creates RTCPeerConnection and binds media & ICE listeners
   */
  const createPeerConnection = useCallback(async () => {
    if (pcRef.current) return pcRef.current;

    console.log('🔧 [WebRTC] Creating RTCPeerConnection...');
    const rtcConfig: RTCConfiguration = {
      ...CONFIG.RTC_CONFIG,
      iceServers:
        iceServersRef.current && iceServersRef.current.length > 0
          ? iceServersRef.current
          : CONFIG.RTC_CONFIG.iceServers,
    };
    const pc = new RTCPeerConnection(rtcConfig);
    pcRef.current = pc;

    // Monitor connection status
    pc.onconnectionstatechange = async () => {
      console.log(`📡 [WebRTC] Connection state changed: ${pc.connectionState}`);
      setConnectionState(pc.connectionState);
      if (pc.connectionState === 'connected') {
        iceRestartAttemptedRef.current = false;
      } else if (pc.connectionState === 'failed' && role === 'visitor' && !iceRestartAttemptedRef.current) {
        iceRestartAttemptedRef.current = true;
        console.warn('⚠️ [WebRTC] Connection failed, renegotiating ICE restart offer...');
        try {
          const offer = await pc.createOffer({ iceRestart: true });
          await pc.setLocalDescription(offer);
          socketRef.current?.emit('webrtc_offer', {
            callId: callIdRef.current,
            sdp: offer,
          });
        } catch (err) {
          console.error('❌ [WebRTC] ICE restart failed:', err);
        }
      }
    };

    pc.oniceconnectionstatechange = () => {
      console.log(`🧊 [WebRTC] ICE state: ${pc.iceConnectionState}`);
    };

    // Forward local ICE candidate to peer via signaling
    pc.onicecandidate = (event) => {
      if (event.candidate && socketRef.current) {
        socketRef.current.emit('ice_candidate', {
          callId: callIdRef.current,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    // Receive remote media track (audio and/or video)
    pc.ontrack = (event) => {
      console.log('🎵 [WebRTC] Remote track received:', event.track.kind);
      const stream = event.streams[0] || new MediaStream([event.track]);
      remoteStreamRef.current = stream;

      if (event.track.kind === 'video') {
        setHasRemoteVideo(true);
        if (remoteVideoRef.current) {
          remoteVideoRef.current.srcObject = stream;
          remoteVideoRef.current.play().catch((err) => {
            console.warn('⚠️ [WebRTC] Remote video play error:', err);
          });
        }
      }

      if (event.track.kind === 'audio') {
        if (remoteAudioRef.current) {
          remoteAudioRef.current.srcObject = stream;
          remoteAudioRef.current.play().catch((err) => {
            console.warn('⚠️ [WebRTC] Remote audio autoplay error:', err);
          });
        }
        setupAudioMeters(stream, 'remote');
      }
    };

    // Attach local media tracks (if available; allow receive-only fallback when testing without devices)
    try {
      const localStream = await getLocalMediaStream();
      localStream.getTracks().forEach((track) => {
        pc.addTrack(track, localStream);
      });
    } catch {
      console.warn('⚠️ [WebRTC] Continuing in receive-only mode without local media tracks.');
    }

    return pc;
  }, [role, getLocalMediaStream, setupAudioMeters]);

  /**
   * Sends WebRTC Offer (Initiated by Visitor when Call is accepted)
   */
  const sendOffer = useCallback(async () => {
    try {
      console.log('📤 [WebRTC] Creating and sending SDP Offer...');
      const pc = await createPeerConnection();
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true,
      });
      await pc.setLocalDescription(offer);

      if (socketRef.current) {
        socketRef.current.emit('webrtc_offer', {
          callId: callIdRef.current,
          sdp: offer,
        });
      }
    } catch (err: any) {
      console.error('❌ [WebRTC] Error sending offer:', err);
      if (onError) onError('Error al generar la señal de comunicación.');
    }
  }, [createPeerConnection, onError]);

  /**
   * Hang up and clean up all media tracks & sockets
   */
  const hangup = useCallback((reason: string = 'hangup') => {
    console.log(`🛑 [WebRTC] Cleaning up call resources (${reason})...`);

    if (socketRef.current) {
      if (socketRef.current.connected && callIdRef.current) {
        socketRef.current.emit('end_call', { callId: callIdRef.current, reason });
      }
      socketRef.current.disconnect();
      socketRef.current = null;
    }

    // Stop all local tracks (both microphone and camera)
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }

    if (remoteStreamRef.current) {
      remoteStreamRef.current.getTracks().forEach((track) => track.stop());
      remoteStreamRef.current = null;
    }

    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    if (localVideoRef.current) localVideoRef.current.srcObject = null;

    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }

    iceCandidatesQueueRef.current = [];
    iceRestartAttemptedRef.current = false;
    isJoinedRef.current = false;
    pendingAcceptRef.current = false;

    if (localAnimFrameRef.current) {
      cancelAnimationFrame(localAnimFrameRef.current);
      localAnimFrameRef.current = null;
    }

    if (remoteAnimFrameRef.current) {
      cancelAnimationFrame(remoteAnimFrameRef.current);
      remoteAnimFrameRef.current = null;
    }

    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }

    setConnectionState('closed');
    setIsMuted(false);
    setIsCameraOff(false);
    setPeerMuted(false);
    setHasRemoteVideo(false);
    setHasLocalVideo(false);
    setLocalAudioLevel(0);
    setRemoteAudioLevel(0);
    facingModeRef.current = 'user';
  }, []);

  const hangupRef = useRef(hangup);
  hangupRef.current = hangup;

  /**
   * Connects to Socket.io and establishes signaling room
   */
  const connectSignaling = useCallback(() => {
    if (socketRef.current || !callIdRef.current) return;

    console.log(`🔌 [Socket.io] Connecting to ${CONFIG.SOCKET_URL}...`);
    const socket = io(CONFIG.SOCKET_URL, {
      transports: ['polling', 'websocket'],
      reconnectionAttempts: 5,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      console.log(`✅ [Socket.io] Connected with socket ID: ${socket.id}`);
      socket.emit('join_room', {
        callId: callIdRef.current,
        role,
        token: tokenRef.current,
      });
    });

    socket.on('joined_room', (data) => {
      console.log(`🚪 [Socket.io] Successfully joined room call:${callIdRef.current}`, data);
      isJoinedRef.current = true;
      if (pendingAcceptRef.current && role === 'resident') {
        pendingAcceptRef.current = false;
        socket.emit('call_accept', { callId: callIdRef.current });
      }
    });

    socket.on('call_accepted', () => {
      console.log('🎉 [Socket.io] Resident accepted the call!');
      if (onCallAccepted) onCallAccepted();

      // Visitor generates offer upon acceptance
      if (role === 'visitor') {
        sendOffer();
      }
    });

    socket.on('webrtc_offer', async ({ sdp }) => {
      console.log('📥 [WebRTC] Received SDP Offer from peer.');
      try {
        const pc = await createPeerConnection();
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));

        // Flush queued ICE candidates
        while (iceCandidatesQueueRef.current.length > 0) {
          const candidate = iceCandidatesQueueRef.current.shift();
          if (candidate) await pc.addIceCandidate(new RTCIceCandidate(candidate));
        }

        // Generate and send Answer
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        socket.emit('webrtc_answer', {
          callId: callIdRef.current,
          sdp: answer,
        });
        console.log('📤 [WebRTC] Answer generated and sent.');
      } catch (err) {
        console.error('❌ [WebRTC] Error handling offer:', err);
      }
    });

    socket.on('webrtc_answer', async ({ sdp }) => {
      console.log('📥 [WebRTC] Received SDP Answer from peer.');
      try {
        if (pcRef.current) {
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(sdp));

          // Flush queued ICE candidates
          while (iceCandidatesQueueRef.current.length > 0) {
            const candidate = iceCandidatesQueueRef.current.shift();
            if (candidate) await pcRef.current.addIceCandidate(new RTCIceCandidate(candidate));
          }
        }
      } catch (err) {
        console.error('❌ [WebRTC] Error handling answer:', err);
      }
    });

    socket.on('ice_candidate', async ({ candidate }) => {
      try {
        if (pcRef.current && pcRef.current.remoteDescription) {
          await pcRef.current.addIceCandidate(new RTCIceCandidate(candidate));
        } else {
          iceCandidatesQueueRef.current.push(candidate);
        }
      } catch (err) {
        console.warn('⚠️ [WebRTC] Error adding ICE candidate:', err);
      }
    });

    socket.on('peer_mute_toggle', ({ isMuted: peerMuteState }) => {
      setPeerMuted(peerMuteState);
    });

    socket.on('call_missed', ({ message }) => {
      console.log('⏱️ [WebRTC] Call missed:', message);
      if (onCallMissed) onCallMissed(message);
      hangupRef.current('missed');
    });

    socket.on('call_ended', ({ reason, durationSeconds }) => {
      console.log(`🛑 [WebRTC] Call ended by peer: reason=${reason}`);
      if (onCallEnded) onCallEnded(reason, durationSeconds);
      hangupRef.current(reason);
    });

    socket.on('error_message', ({ message }) => {
      console.error('❌ [Socket.io] Error:', message);
      if (onError) onError(message);
    });
  }, [role, onCallAccepted, onCallEnded, onCallMissed, onError, sendOffer, createPeerConnection]);

  /**
   * Accepts call (Invoked by resident clicking "Atender")
   */
  const acceptIncomingCall = useCallback(async () => {
    await getLocalMediaStream().catch(() => {});
    if (socketRef.current && isJoinedRef.current) {
      console.log('📞 [WebRTC] Emitting call_accept...');
      socketRef.current.emit('call_accept', { callId: callIdRef.current });
    } else {
      console.log('⏳ [WebRTC] Queueing call_accept until joined_room completes...');
      pendingAcceptRef.current = true;
      if (!socketRef.current && callIdRef.current) {
        connectSignaling();
      }
    }
  }, [getLocalMediaStream, connectSignaling]);

  /**
   * Toggles microphone mute state
   */
  const toggleMute = useCallback(() => {
    if (!localStreamRef.current) return;

    const audioTrack = localStreamRef.current.getAudioTracks()[0];
    if (audioTrack) {
      audioTrack.enabled = !audioTrack.enabled;
      const newMuteState = !audioTrack.enabled;
      setIsMuted(newMuteState);

      if (socketRef.current) {
        socketRef.current.emit('mute_toggle', {
          callId: callIdRef.current,
          isMuted: newMuteState,
        });
      }
    }
  }, []);

  /**
   * Toggles local camera on/off
   */
  const toggleCamera = useCallback(() => {
    if (!localStreamRef.current) return;
    const videoTrack = localStreamRef.current.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.enabled = !videoTrack.enabled;
      setIsCameraOff(!videoTrack.enabled);
    }
  }, []);

  /**
   * Switches between front ('user') and rear ('environment') camera during a call
   */
  const switchCamera = useCallback(async () => {
    if (!localStreamRef.current) return;
    const currentVideoTrack = localStreamRef.current.getVideoTracks()[0];
    if (!currentVideoTrack) return;

    const nextFacingMode: 'user' | 'environment' =
      facingModeRef.current === 'user' ? 'environment' : 'user';

    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: nextFacingMode },
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });

      const newVideoTrack = newStream.getVideoTracks()[0];
      if (!newVideoTrack) return;

      newVideoTrack.enabled = currentVideoTrack.enabled;
      facingModeRef.current = nextFacingMode;

      if (pcRef.current) {
        const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          await sender.replaceTrack(newVideoTrack);
        }
      }

      localStreamRef.current.removeTrack(currentVideoTrack);
      currentVideoTrack.stop();
      localStreamRef.current.addTrack(newVideoTrack);

      if (localVideoRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
        localVideoRef.current.play().catch(() => {});
      }
    } catch (err) {
      console.warn('⚠️ [WebRTC] Could not switch camera:', err);
    }
  }, []);

  useEffect(() => {
    return () => {
      hangupRef.current('unmount');
    };
  }, []);

  return {
    remoteAudioRef,
    remoteVideoRef,
    localVideoRef,
    hasRemoteVideo,
    hasLocalVideo,
    connectionState,
    isMuted,
    isCameraOff,
    peerMuted,
    localAudioLevel,
    remoteAudioLevel,
    prepareMedia: getLocalMediaStream,
    connectSignaling,
    acceptIncomingCall,
    toggleMute,
    toggleCamera,
    switchCamera,
    hangup,
  };
}
