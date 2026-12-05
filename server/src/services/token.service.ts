import jwt from 'jsonwebtoken';
import { ENV } from '../config/env.js';

export type CallRole = 'visitor' | 'resident';
export type AccountRole = 'ADMIN' | 'OWNER' | 'RESIDENT';

export interface CallTokenPayload {
  tokenType?: 'call';
  callId: string;
  unitId: string;
  role: CallRole;
}

export interface AuthTokenPayload {
  tokenType: 'auth';
  userId: string;
  email: string;
  role: AccountRole;
}

export type ResidentTokenPayload = CallTokenPayload & { role: 'resident' };

/**
 * Generates a signed ephemeral token for a call participant (visitor or resident)
 */
export function generateCallToken(callId: string, unitId: string, role: CallRole): string {
  return jwt.sign(
    {
      tokenType: 'call',
      callId,
      unitId,
      role,
    } satisfies CallTokenPayload,
    ENV.JWT_SECRET,
    {
      expiresIn: ENV.TOKEN_EXPIRES_IN_SECONDS,
      issuer: 'urgrowup-doorbell-backend',
    }
  );
}

/**
 * Validates a call token and optionally enforces an expected role
 */
export function verifyCallToken(token: string, expectedRole?: CallRole): CallTokenPayload | null {
  try {
    const decoded = jwt.verify(token, ENV.JWT_SECRET, {
      issuer: 'urgrowup-doorbell-backend',
    }) as jwt.JwtPayload & CallTokenPayload & { tokenType?: string };

    if (decoded?.tokenType && decoded.tokenType !== 'call') {
      return null;
    }

    if (
      decoded &&
      decoded.callId &&
      decoded.unitId &&
      (decoded.role === 'resident' || decoded.role === 'visitor')
    ) {
      if (expectedRole && decoded.role !== expectedRole) {
        return null;
      }
      return {
        tokenType: 'call',
        callId: decoded.callId,
        unitId: decoded.unitId,
        role: decoded.role,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Generates a signed session JWT for an authenticated Admin or Owner account
 */
export function generateAuthToken(user: { id: string; email: string; role: AccountRole }): string {
  return jwt.sign(
    {
      tokenType: 'auth',
      userId: user.id,
      email: user.email,
      role: user.role,
    } satisfies AuthTokenPayload,
    ENV.JWT_SECRET,
    {
      expiresIn: ENV.AUTH_TOKEN_EXPIRES_IN_SECONDS,
      issuer: 'urgrowup-doorbell-backend',
    }
  );
}

/**
 * Validates a user session JWT and returns its payload if valid
 */
export function verifyAuthToken(token: string): AuthTokenPayload | null {
  try {
    const decoded = jwt.verify(token, ENV.JWT_SECRET, {
      issuer: 'urgrowup-doorbell-backend',
    }) as jwt.JwtPayload & AuthTokenPayload;

    if (
      decoded &&
      decoded.tokenType === 'auth' &&
      decoded.userId &&
      decoded.email &&
      (decoded.role === 'ADMIN' || decoded.role === 'OWNER' || decoded.role === 'RESIDENT')
    ) {
      return {
        tokenType: 'auth',
        userId: decoded.userId,
        email: decoded.email,
        role: decoded.role,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Generates a signed ephemeral token for the resident call URL
 */
export function generateResidentToken(callId: string, unitId: string): string {
  return generateCallToken(callId, unitId, 'resident');
}

/**
 * Validates a resident token and returns payload if valid
 */
export function verifyResidentToken(token: string): ResidentTokenPayload | null {
  const verified = verifyCallToken(token, 'resident');
  if (!verified || verified.role !== 'resident') return null;
  return verified as ResidentTokenPayload;
}
