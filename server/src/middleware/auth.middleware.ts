import { Request, Response, NextFunction } from 'express';
import { prisma } from '../db/prisma.js';
import { verifyAuthToken, AccountRole } from '../services/token.service.js';

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: AccountRole;
  phone: string | null;
  telegramChatId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
    }
  }
}

async function resolveAuthUser(req: Request): Promise<AuthenticatedUser | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const payload = verifyAuthToken(token);
  if (!payload) return null;

  const user = await prisma.user.findUnique({
    where: { id: payload.userId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      phone: true,
      telegramChatId: true,
    },
  });

  if (!user || !user.email) return null;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    phone: user.phone,
    telegramChatId: user.telegramChatId,
  };
}

/**
 * Attaches req.authUser if a valid Bearer token is present; does not fail otherwise.
 */
export async function optionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await resolveAuthUser(req);
    if (user) {
      req.authUser = user;
    }
  } catch (err) {
    console.warn('⚠️ [Auth] Error resolving optional auth:', err);
  }
  next();
}

/**
 * Requires a valid authenticated user Bearer token.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await resolveAuthUser(req);
    if (!user) {
      res.status(401).json({ error: 'Sesión inválida o expirada. Inicia sesión nuevamente.' });
      return;
    }
    req.authUser = user;
    next();
  } catch (err) {
    console.error('❌ [Auth] Error verifying authentication:', err);
    res.status(500).json({ error: 'Error interno al verificar autenticación.' });
  }
}

/**
 * Enforces that req.authUser holds one of the allowed roles.
 */
export function requireRole(...allowedRoles: AccountRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'No autenticado.' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({ error: 'No tienes permisos suficientes para realizar esta acción.' });
      return;
    }
    next();
  };
}
