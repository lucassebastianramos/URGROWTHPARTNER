import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { UserRole } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import { hashPassword, verifyPassword } from '../services/password.service.js';
import { generateAuthToken } from '../services/token.service.js';
import { loginRateLimiter } from '../services/rateLimiter.service.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { getClientIp } from '../utils/network.js';

export const authRouter = Router();

const registerSchema = z.object({
  name: z.string().trim().min(2, 'El nombre debe tener al menos 2 caracteres.').max(100),
  email: z.string().trim().email('Ingresa un correo electrónico válido.').max(160),
  password: z.string().min(6, 'La contraseña debe tener al menos 6 caracteres.').max(128),
  phone: z.string().trim().max(40).optional(),
  telegramChatId: z
    .string()
    .trim()
    .regex(/^-?\d+$/, 'El Telegram Chat ID debe ser numérico.')
    .optional()
    .or(z.literal('')),
});

const loginSchema = z.object({
  email: z.string().trim().email('Ingresa un correo electrónico válido.'),
  password: z.string().min(1, 'Debes ingresar tu contraseña.'),
});

const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  telegramChatId: z
    .string()
    .trim()
    .regex(/^-?\d+$/, 'El Telegram Chat ID debe ser numérico.')
    .nullable()
    .optional()
    .or(z.literal('')),
});

/**
 * POST /api/auth/register
 * Public registration for property/business owners (always role OWNER)
 */
authRouter.post('/register', async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Datos de registro inválidos.' });
      return;
    }

    const emailNormalized = parsed.data.email.toLowerCase();
    const existing = await prisma.user.findUnique({ where: { email: emailNormalized } });
    if (existing) {
      res.status(409).json({ error: 'Ya existe una cuenta registrada con ese correo electrónico.' });
      return;
    }

    const passwordHash = hashPassword(parsed.data.password);
    const user = await prisma.user.create({
      data: {
        name: parsed.data.name,
        email: emailNormalized,
        passwordHash,
        role: UserRole.OWNER,
        phone: parsed.data.phone || null,
        telegramChatId: parsed.data.telegramChatId || null,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        phone: true,
        telegramChatId: true,
        createdAt: true,
      },
    });

    const token = generateAuthToken({
      id: user.id,
      email: user.email!,
      role: user.role,
    });

    res.status(201).json({
      success: true,
      token,
      user,
    });
  } catch (error) {
    console.error('❌ [Auth] Register error:', error);
    res.status(500).json({ error: 'Error interno al registrar la cuenta.' });
  }
});

/**
 * POST /api/auth/login
 * Authenticates Admin or Owner account and returns a session JWT
 */
authRouter.post('/login', async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Credenciales inválidas.' });
      return;
    }

    const emailNormalized = parsed.data.email.toLowerCase();
    const clientIp = getClientIp(req);
    const rateCheck = loginRateLimiter.check(clientIp, emailNormalized);
    if (!rateCheck.allowed) {
      res.status(429).json({
        error: `Demasiados intentos de inicio de sesión. Espera ${rateCheck.resetInSeconds} segundos.`,
      });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { email: emailNormalized },
      select: {
        id: true,
        name: true,
        email: true,
        passwordHash: true,
        role: true,
        phone: true,
        telegramChatId: true,
      },
    });

    if (!user || !user.email || !user.passwordHash || !verifyPassword(parsed.data.password, user.passwordHash)) {
      res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
      return;
    }

    const token = generateAuthToken({
      id: user.id,
      email: user.email,
      role: user.role,
    });

    res.json({
      success: true,
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        phone: user.phone,
        telegramChatId: user.telegramChatId,
      },
    });
  } catch (error) {
    console.error('❌ [Auth] Login error:', error);
    res.status(500).json({ error: 'Error interno al iniciar sesión.' });
  }
});

/**
 * GET /api/auth/me
 * Returns the authenticated user's profile
 */
authRouter.get('/me', requireAuth, (req: Request, res: Response): void => {
  res.json({
    success: true,
    user: req.authUser,
  });
});

/**
 * PATCH /api/auth/me
 * Updates authenticated user's profile info
 */
authRouter.patch('/me', requireAuth, async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Datos de perfil inválidos.' });
      return;
    }

    const updated = await prisma.user.update({
      where: { id: req.authUser!.id },
      data: {
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(parsed.data.phone !== undefined ? { phone: parsed.data.phone || null } : {}),
        ...(parsed.data.telegramChatId !== undefined
          ? { telegramChatId: parsed.data.telegramChatId || null }
          : {}),
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        phone: true,
        telegramChatId: true,
      },
    });

    res.json({ success: true, user: updated });
  } catch (error) {
    console.error('❌ [Auth] Update profile error:', error);
    res.status(500).json({ error: 'Error al actualizar el perfil.' });
  }
});
