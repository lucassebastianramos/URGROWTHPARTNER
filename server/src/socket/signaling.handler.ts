import { Server as SocketIOServer, Socket } from 'socket.io';
import {
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData,
} from './signaling.types.js';
import { callManager } from '../services/callManager.service.js';
import { verifyCallToken, verifyAuthToken } from '../services/token.service.js';
import { ENV } from '../config/env.js';

type TypedSocket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;

function isAuthorizedForCall(socket: TypedSocket, callId: string, requiredRole?: 'visitor' | 'resident'): boolean {
  if (!callId || socket.data.callId !== callId) {
    socket.emit('error_message', {
      code: 'UNAUTHORIZED_ROOM',
      message: 'No estás autorizado para operar sobre esta llamada.',
    });
    return false;
  }
  if (requiredRole && socket.data.role !== requiredRole) {
    socket.emit('error_message', {
      code: 'FORBIDDEN_ROLE',
      message: 'Tu rol en esta llamada no permite realizar esta acción.',
    });
    return false;
  }
  return true;
}

export function setupSignalingHandlers(
  io: SocketIOServer<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>
) {
  callManager.setSocketServer(io);

  io.on('connection', (socket: TypedSocket) => {
    console.log(`🔌 [Socket.io] Client connected: ${socket.id}`);

    // Authenticated owner (or admin in dev) joins their notification room for live incoming call alerts
    socket.on('join_owner_room', async ({ token }) => {
      if (!token) return;
      const verified = verifyAuthToken(token);
      if (!verified) return;
      await socket.join(`owner:${verified.userId}`);
      const isDevAdmin = verified.role === 'ADMIN' && ENV.NODE_ENV !== 'production';
      if (isDevAdmin) {
        await socket.join('admin:dev_monitor');
      }
      console.log(`🔔 [Socket.io] User ${verified.email} (${verified.role}) subscribed to incoming call alerts.`);

      // Immediately deliver any call that is already RINGING when the owner opens or refreshes the page
      const ringingCalls = callManager.getRingingCallsForOwner(verified.userId, isDevAdmin);
      for (const active of ringingCalls) {
        if (active.residentPath) {
          socket.emit('incoming_call', {
            callId: active.callId,
            doorbellName: active.doorbellName,
            unitLabel: active.unitLabel,
            residentPath: active.residentPath,
            startedAt: active.startedAt.toISOString(),
          });
        }
      }
    });

    // Join room event (requires signed ephemeral JWT matching callId and role)
    socket.on('join_room', async ({ callId, role, token }) => {
      console.log(`📡 [Socket.io] join_room request: callId=${callId}, role=${role}`);

      if (role !== 'visitor' && role !== 'resident') {
        socket.emit('error_message', {
          code: 'INVALID_ROLE',
          message: 'Rol de llamada inválido.',
        });
        return;
      }

      if (!token) {
        socket.emit('error_message', {
          code: 'AUTH_REQUIRED',
          message: 'Se requiere un token de acceso válido para unirse a la llamada.',
        });
        return;
      }

      const verified = verifyCallToken(token, role);
      if (!verified || verified.callId !== callId) {
        socket.emit('error_message', {
          code: 'INVALID_TOKEN',
          message: 'El token de autorización es inválido o ha expirado.',
        });
        return;
      }

      const activeCall = callManager.getCall(callId);
      if (!activeCall) {
        socket.emit('error_message', {
          code: 'CALL_NOT_FOUND',
          message: 'La sesión de llamada ya no se encuentra activa.',
        });
        return;
      }

      // Prevent role hijacking if another connected socket already holds this role
      const existingRoleSocketId =
        role === 'visitor' ? activeCall.visitorSocketId : activeCall.residentSocketId;
      if (
        existingRoleSocketId &&
        existingRoleSocketId !== socket.id &&
        io.sockets.sockets.get(existingRoleSocketId)?.connected
      ) {
        socket.emit('error_message', {
          code: 'ROLE_OCCUPIED',
          message: 'Ya existe una conexión activa para este participante en la llamada.',
        });
        return;
      }

      // Associate socket data
      socket.data.callId = callId;
      socket.data.role = role;

      const roomName = `call:${callId}`;
      await socket.join(roomName);
      callManager.registerSocket(callId, role, socket.id);

      // Check if peer is already in room
      const room = io.sockets.adapter.rooms.get(roomName);
      const peerPresent = room ? room.size > 1 : false;

      socket.emit('joined_room', {
        role,
        callId,
        peerPresent,
        status: activeCall.status,
      });

      // Notify other peer in the room
      socket.to(roomName).emit('peer_joined', { role });
      console.log(`✅ [Socket.io] ${role} joined ${roomName} (peers in room: ${room?.size || 1})`);
    });

    // Resident clicks "Answer" (only resident authorized in this room)
    socket.on('call_accept', async ({ callId }) => {
      if (!isAuthorizedForCall(socket, callId, 'resident')) return;

      console.log(`📞 [Socket.io] call_accept received for call ${callId}`);
      const activeCall = callManager.getCall(callId);
      if (!activeCall) return;

      const accepted = await callManager.acceptCall(callId);
      if (accepted) {
        const roomName = `call:${callId}`;
        io.to(roomName).emit('call_accepted', { callId });
        console.log(`🎉 [Socket.io] Call ${callId} accepted. Broadcasted to room.`);
      }
    });

    // WebRTC Offer
    socket.on('webrtc_offer', ({ callId, sdp }) => {
      if (!isAuthorizedForCall(socket, callId)) return;
      socket.to(`call:${callId}`).emit('webrtc_offer', { sdp });
    });

    // WebRTC Answer
    socket.on('webrtc_answer', ({ callId, sdp }) => {
      if (!isAuthorizedForCall(socket, callId)) return;
      socket.to(`call:${callId}`).emit('webrtc_answer', { sdp });
    });

    // ICE Candidate exchange
    socket.on('ice_candidate', ({ callId, candidate }) => {
      if (!isAuthorizedForCall(socket, callId)) return;
      socket.to(`call:${callId}`).emit('ice_candidate', { candidate });
    });

    // Microphone Mute toggle indication
    socket.on('mute_toggle', ({ callId, isMuted }) => {
      if (!isAuthorizedForCall(socket, callId)) return;
      socket.to(`call:${callId}`).emit('peer_mute_toggle', { isMuted });
    });

    // Explicit end call
    socket.on('end_call', async ({ callId, reason }) => {
      if (!isAuthorizedForCall(socket, callId)) return;
      console.log(`🛑 [Socket.io] end_call received for ${callId}: reason=${reason || 'hangup'}`);
      await callManager.endCall(callId, reason || 'hangup');
    });

    // Sudden disconnection (close tab, network drop)
    socket.on('disconnect', async () => {
      console.log(`🔌 [Socket.io] Client disconnected: ${socket.id}`);
      const info = callManager.findCallBySocketId(socket.id);
      if (info) {
        console.log(`⚠️ [Socket.io] Active call party ${info.role} disconnected for call ${info.call.callId}`);
        await callManager.endCall(info.call.callId, `${info.role}_disconnected`);
      }
    });
  });
}
