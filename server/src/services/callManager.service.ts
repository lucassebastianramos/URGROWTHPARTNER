import { Server as SocketIOServer } from 'socket.io';
import { prisma } from '../db/prisma.js';
import { ENV } from '../config/env.js';

export interface ActiveCallState {
  callId: string;
  unitId: string;
  unitLabel: string;
  doorbellSlug: string;
  doorbellName: string;
  ownerId?: string | null;
  residentPath?: string;
  visitorSocketId?: string;
  residentSocketId?: string;
  status: 'RINGING' | 'CONNECTED' | 'COMPLETED' | 'MISSED' | 'BUSY' | 'REJECTED';
  startedAt: Date;
  connectedAt?: Date;
  timeoutTimer?: NodeJS.Timeout;
}

class CallManager {
  private activeCalls: Map<string, ActiveCallState> = new Map();
  private io?: SocketIOServer;

  public setSocketServer(io: SocketIOServer) {
    this.io = io;
  }

  /**
   * Notifies an authenticated owner's browser (and admin monitor in dev) about an incoming call
   */
  public notifyOwnerIncomingCall(
    ownerId: string | null | undefined,
    payload: {
      callId: string;
      doorbellName: string;
      unitLabel: string;
      residentPath: string;
      startedAt: string;
    }
  ) {
    if (!this.io) return;
    if (ownerId) {
      this.io.to(`owner:${ownerId}`).emit('incoming_call', payload);
    }
    if (ENV.NODE_ENV !== 'production') {
      this.io.to('admin:dev_monitor').emit('incoming_call', payload);
    }
  }

  /**
   * Dismisses incoming call alert on connected owner/admin browsers once accepted, missed, or ended
   */
  public notifyOwnerCallEnded(ownerId: string | null | undefined, callId: string, reason: string) {
    if (!this.io) return;
    if (ownerId) {
      this.io.to(`owner:${ownerId}`).emit('incoming_call_ended', { callId, reason });
    }
    if (ENV.NODE_ENV !== 'production') {
      this.io.to('admin:dev_monitor').emit('incoming_call_ended', { callId, reason });
    }
  }

  /**
   * Reconciles orphaned RINGING or CONNECTED sessions left in DB after a server restart
   */
  public async reconcileStaleCalls(): Promise<void> {
    const now = new Date();
    try {
      const [missedRes, completedRes] = await Promise.all([
        prisma.callSession.updateMany({
          where: { status: 'RINGING' },
          data: { status: 'MISSED', endedAt: now },
        }),
        prisma.callSession.updateMany({
          where: { status: 'CONNECTED' },
          data: { status: 'COMPLETED', endedAt: now },
        }),
      ]);

      const total = missedRes.count + completedRes.count;
      if (total > 0) {
        console.log(`🧹 [CallManager] Reconciled ${total} stale call session(s) from previous run.`);
      }
    } catch (error) {
      console.error('❌ [CallManager] Failed to reconcile stale call sessions:', error);
    }
  }

  /**
   * Check if a unit currently has an ongoing or ringing call
   */
  public hasActiveCallForUnit(unitId: string): boolean {
    for (const call of this.activeCalls.values()) {
      if (call.unitId === unitId && (call.status === 'RINGING' || call.status === 'CONNECTED')) {
        return true;
      }
    }
    return false;
  }

  /**
   * Register a new ringing call session
   */
  public registerCall(call: {
    callId: string;
    unitId: string;
    unitLabel: string;
    doorbellSlug: string;
    doorbellName: string;
    ownerId?: string | null;
    residentPath?: string;
  }): ActiveCallState {
    const state: ActiveCallState = {
      callId: call.callId,
      unitId: call.unitId,
      unitLabel: call.unitLabel,
      doorbellSlug: call.doorbellSlug,
      doorbellName: call.doorbellName,
      ownerId: call.ownerId,
      residentPath: call.residentPath,
      status: 'RINGING',
      startedAt: new Date(),
    };

    // Set 45-second timeout for unattended call
    state.timeoutTimer = setTimeout(() => {
      this.handleCallTimeout(call.callId);
    }, ENV.CALL_TIMEOUT_SECONDS * 1000);

    this.activeCalls.set(call.callId, state);
    return state;
  }

  /**
   * Returns active RINGING calls belonging to an owner (or all ringing calls for dev admin monitor)
   */
  public getRingingCallsForOwner(ownerId: string, includeAllForDevAdmin: boolean = false): ActiveCallState[] {
    const matches: ActiveCallState[] = [];
    for (const call of this.activeCalls.values()) {
      if (call.status !== 'RINGING' || !call.residentPath) continue;
      if (call.ownerId === ownerId || includeAllForDevAdmin) {
        matches.push(call);
      }
    }
    return matches;
  }

  /**
   * Get an active call state
   */
  public getCall(callId: string): ActiveCallState | undefined {
    return this.activeCalls.get(callId);
  }

  /**
   * Associate socket ID with a role in the call
   */
  public registerSocket(callId: string, role: 'visitor' | 'resident', socketId: string) {
    const call = this.activeCalls.get(callId);
    if (!call) return;

    if (role === 'visitor') {
      call.visitorSocketId = socketId;
    } else {
      call.residentSocketId = socketId;
    }
  }

  /**
   * Resident accepted the call
   */
  public async acceptCall(callId: string): Promise<boolean> {
    const call = this.activeCalls.get(callId);
    if (!call || call.status !== 'RINGING') {
      return false;
    }

    // Cancel 45-second timeout
    if (call.timeoutTimer) {
      clearTimeout(call.timeoutTimer);
      call.timeoutTimer = undefined;
    }

    call.status = 'CONNECTED';
    call.connectedAt = new Date();
    this.notifyOwnerCallEnded(call.ownerId, callId, 'accepted');

    try {
      await prisma.callSession.update({
        where: { id: callId },
        data: {
          status: 'CONNECTED',
          connectedAt: call.connectedAt,
        },
      });
      return true;
    } catch (error) {
      console.error(`❌ [CallManager] Error updating call session ${callId} to CONNECTED:`, error);
      return false;
    }
  }

  /**
   * Handle 45-second timeout when resident does not answer
   */
  public async handleCallTimeout(callId: string) {
    const call = this.activeCalls.get(callId);
    if (!call || call.status !== 'RINGING') {
      return;
    }

    console.log(`⏱️ [CallManager] Call ${callId} timed out after ${ENV.CALL_TIMEOUT_SECONDS}s. Emitting call_missed.`);

    call.status = 'MISSED';
    if (call.timeoutTimer) {
      clearTimeout(call.timeoutTimer);
      call.timeoutTimer = undefined;
    }

    // Notify room in Socket.io
    if (this.io) {
      this.io.to(`call:${callId}`).emit('call_missed', {
        callId,
        reason: 'timeout_no_answer',
        message: 'El residente no se encuentra disponible en este momento.',
      });
    }
    this.notifyOwnerCallEnded(call.ownerId, callId, 'missed');

    try {
      await prisma.callSession.update({
        where: { id: callId },
        data: {
          status: 'MISSED',
          endedAt: new Date(),
        },
      });
    } catch (error) {
      console.error(`❌ [CallManager] Error updating call session ${callId} to MISSED:`, error);
    } finally {
      // Clean up after 15 seconds to allow clients to receive final event
      setTimeout(() => {
        this.activeCalls.delete(callId);
      }, 15000);
    }
  }

  /**
   * End or hang up a call
   */
  public async endCall(callId: string, reason: string = 'hangup'): Promise<void> {
    const call = this.activeCalls.get(callId);
    if (!call) return;

    if (call.timeoutTimer) {
      clearTimeout(call.timeoutTimer);
      call.timeoutTimer = undefined;
    }

    const endedAt = new Date();
    let durationSeconds = 0;
    if (call.connectedAt) {
      durationSeconds = Math.max(0, Math.floor((endedAt.getTime() - call.connectedAt.getTime()) / 1000));
    }

    const finalStatus = call.status === 'RINGING' ? 'REJECTED' : 'COMPLETED';
    call.status = finalStatus;

    if (this.io) {
      this.io.to(`call:${callId}`).emit('call_ended', {
        callId,
        reason,
        durationSeconds,
      });
    }
    this.notifyOwnerCallEnded(call.ownerId, callId, reason);

    try {
      await prisma.callSession.update({
        where: { id: callId },
        data: {
          status: finalStatus,
          endedAt,
        },
      });
    } catch (error) {
      console.error(`❌ [CallManager] Error updating call session ${callId} to ${finalStatus}:`, error);
    } finally {
      this.activeCalls.delete(callId);
    }
  }

  /**
   * Find call associated with a socket ID (for disconnection handling)
   */
  public findCallBySocketId(socketId: string): { call: ActiveCallState; role: 'visitor' | 'resident' } | null {
    for (const call of this.activeCalls.values()) {
      if (call.visitorSocketId === socketId) {
        return { call, role: 'visitor' };
      }
      if (call.residentSocketId === socketId) {
        return { call, role: 'resident' };
      }
    }
    return null;
  }
}

export const callManager = new CallManager();
