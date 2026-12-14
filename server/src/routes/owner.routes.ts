import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { DoorbellStatus, UserRole } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import { activateRateLimiter } from '../services/rateLimiter.service.js';
import { callManager } from '../services/callManager.service.js';
import { getClientIp } from '../utils/network.js';
import { timingSafeMatch } from './doorbell.routes.js';

export const ownerRouter = Router();

// All owner endpoints require authentication as OWNER or ADMIN
ownerRouter.use(requireAuth, requireRole(UserRole.OWNER, UserRole.ADMIN));

const claimDoorbellSchema = z.object({
  serialNumber: z.string().trim().min(3).max(40),
  claimCode: z.string().trim().min(4).max(12),
  name: z.string().trim().min(1, 'Debes indicar el nombre del local o propiedad.').max(120),
  address: z.string().trim().max(200).optional(),
  telegramChatId: z
    .string()
    .trim()
    .regex(/^-?\d+$/, 'El Telegram Chat ID debe ser numérico.')
    .optional()
    .or(z.literal('')),
  units: z
    .array(
      z.union([
        z.string().trim().min(1).max(60),
        z.object({
          label: z.string().trim().min(1).max(60),
          floor: z.string().trim().max(20).optional(),
        }),
      ])
    )
    .max(100)
    .optional(),
});

const updateDoorbellSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  address: z.string().trim().max(200).nullable().optional(),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]+$/, 'El slug solo puede contener letras minúsculas, números y guiones.')
    .min(2)
    .max(60)
    .nullable()
    .optional(),
});

const createUnitSchema = z.object({
  label: z.string().trim().min(1, 'La etiqueta de unidad es obligatoria.').max(60),
  floor: z.string().trim().max(20).optional(),
  residentName: z.string().trim().max(100).optional(),
  telegramChatId: z
    .string()
    .trim()
    .regex(/^-?\d+$/, 'El Telegram Chat ID debe ser numérico.')
    .optional()
    .or(z.literal('')),
});

const updateUnitSchema = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  floor: z.string().trim().max(20).nullable().optional(),
  residentName: z.string().trim().min(1).max(100).optional(),
  telegramChatId: z
    .string()
    .trim()
    .regex(/^-?\d+$/, 'El Telegram Chat ID debe ser numérico.')
    .nullable()
    .optional()
    .or(z.literal('')),
});

async function assertOwnsDoorbell(doorbellId: string, userId: string, role: string) {
  const doorbell = await prisma.doorbell.findUnique({
    where: { id: doorbellId },
    include: { units: true },
  });
  if (!doorbell) return { error: 404 as const, doorbell: null };
  if (role !== UserRole.ADMIN && doorbell.ownerId !== userId) {
    return { error: 403 as const, doorbell: null };
  }
  return { error: null, doorbell };
}

/**
 * GET /api/owner/doorbells
 * Lists all doorbells owned by the current authenticated user
 */
ownerRouter.get('/doorbells', async (req: Request, res: Response): Promise<void> => {
  try {
    const doorbells = await prisma.doorbell.findMany({
      where: { ownerId: req.authUser!.id },
      include: {
        units: {
          include: {
            residents: {
              select: { id: true, name: true, telegramChatId: true },
            },
            _count: { select: { callSessions: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json({ success: true, doorbells });
  } catch (error) {
    console.error('❌ [Owner] Error listing doorbells:', error);
    res.status(500).json({ error: 'Error al obtener tus chapas.' });
  }
});

/**
 * POST /api/owner/doorbells/claim
 * Claims and activates an UNCLAIMED plate directly into the owner's account
 */
ownerRouter.post('/doorbells/claim', async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = claimDoorbellSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Datos inválidos.' });
      return;
    }

    const serialUpper = parsed.data.serialNumber.toUpperCase();
    const clientIp = getClientIp(req);
    const rateCheck = activateRateLimiter.check(clientIp, serialUpper);
    if (!rateCheck.allowed) {
      res.status(429).json({
        error: `Demasiados intentos. Espera ${rateCheck.resetInSeconds} segundos.`,
      });
      return;
    }

    const doorbell = await prisma.doorbell.findUnique({ where: { serialNumber: serialUpper } });
    if (!doorbell) {
      res.status(404).json({ error: 'Número de serie no encontrado en el inventario.' });
      return;
    }
    if (doorbell.status !== DoorbellStatus.UNCLAIMED) {
      res.status(400).json({ error: 'Esta chapa ya fue activada o se encuentra suspendida.' });
      return;
    }
    if (!timingSafeMatch(doorbell.claimCode.trim(), parsed.data.claimCode.trim())) {
      res.status(401).json({ error: 'PIN de activación incorrecto.' });
      return;
    }

    const unitList: { label: string; floor?: string }[] = [];
    if (parsed.data.units && parsed.data.units.length > 0) {
      for (const u of parsed.data.units) {
        if (typeof u === 'string') unitList.push({ label: u });
        else unitList.push({ label: u.label, floor: u.floor });
      }
    }
    if (unitList.length === 0) unitList.push({ label: 'Recepción' });

    const owner = req.authUser!;
    const chatId = parsed.data.telegramChatId || owner.telegramChatId || null;

    const updated = await prisma.$transaction(async (tx) => {
      if (parsed.data.telegramChatId && parsed.data.telegramChatId !== owner.telegramChatId) {
        await tx.user.update({
          where: { id: owner.id },
          data: { telegramChatId: parsed.data.telegramChatId },
        });
      }

      const activated = await tx.doorbell.update({
        where: { id: doorbell.id },
        data: {
          status: DoorbellStatus.ACTIVE,
          ownerId: owner.id,
          name: parsed.data.name,
          address: parsed.data.address || null,
          activatedAt: new Date(),
        },
      });

      const resident = await tx.user.create({
        data: {
          name: owner.name,
          role: UserRole.RESIDENT,
          telegramChatId: chatId,
        },
      });

      for (const u of unitList) {
        await tx.doorbellUnit.create({
          data: {
            doorbellId: activated.id,
            label: u.label,
            floor: u.floor,
            residents: { connect: { id: resident.id } },
          },
        });
      }

      return tx.doorbell.findUnique({
        where: { id: activated.id },
        include: {
          units: {
            include: {
              residents: { select: { id: true, name: true, telegramChatId: true } },
            },
          },
        },
      });
    });

    res.status(201).json({ success: true, doorbell: updated });
  } catch (error) {
    console.error('❌ [Owner] Error claiming doorbell:', error);
    res.status(500).json({ error: 'Error al vincular la chapa.' });
  }
});

/**
 * PATCH /api/owner/doorbells/:id
 * Updates property name, address, or custom slug for an owned doorbell
 */
ownerRouter.patch('/doorbells/:id', async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const check = await assertOwnsDoorbell(id, req.authUser!.id, req.authUser!.role);
    if (check.error === 404) {
      res.status(404).json({ error: 'Chapa no encontrada.' });
      return;
    }
    if (check.error === 403) {
      res.status(403).json({ error: 'No tienes permiso para editar esta chapa.' });
      return;
    }

    const parsed = updateDoorbellSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Datos inválidos.' });
      return;
    }

    if (parsed.data.slug) {
      const slugConflict = await prisma.doorbell.findFirst({
        where: {
          slug: parsed.data.slug,
          NOT: { id },
        },
      });
      if (slugConflict) {
        res.status(409).json({ error: 'Ese slug ya está en uso por otra propiedad.' });
        return;
      }
    }

    const updated = await prisma.doorbell.update({
      where: { id },
      data: {
        ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
        ...(parsed.data.address !== undefined ? { address: parsed.data.address || null } : {}),
        ...(parsed.data.slug !== undefined ? { slug: parsed.data.slug || null } : {}),
      },
      include: {
        units: {
          include: { residents: { select: { id: true, name: true, telegramChatId: true } } },
        },
      },
    });

    res.json({ success: true, doorbell: updated });
  } catch (error) {
    console.error('❌ [Owner] Error updating doorbell:', error);
    res.status(500).json({ error: 'Error al actualizar la chapa.' });
  }
});

/**
 * POST /api/owner/doorbells/:id/units
 * Adds a new unit/department to an owned doorbell
 */
ownerRouter.post('/doorbells/:id/units', async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const check = await assertOwnsDoorbell(id, req.authUser!.id, req.authUser!.role);
    if (check.error === 404) {
      res.status(404).json({ error: 'Chapa no encontrada.' });
      return;
    }
    if (check.error === 403) {
      res.status(403).json({ error: 'No tienes permiso sobre esta chapa.' });
      return;
    }

    const parsed = createUnitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Datos de unidad inválidos.' });
      return;
    }

    const unit = await prisma.$transaction(async (tx) => {
      const resident = await tx.user.create({
        data: {
          name: parsed.data.residentName || req.authUser!.name,
          role: UserRole.RESIDENT,
          telegramChatId: parsed.data.telegramChatId || req.authUser!.telegramChatId || null,
        },
      });

      return tx.doorbellUnit.create({
        data: {
          doorbellId: id,
          label: parsed.data.label,
          floor: parsed.data.floor || null,
          residents: { connect: { id: resident.id } },
        },
        include: {
          residents: { select: { id: true, name: true, telegramChatId: true } },
        },
      });
    });

    res.status(201).json({ success: true, unit });
  } catch (error) {
    console.error('❌ [Owner] Error creating unit:', error);
    res.status(500).json({ error: 'Error al agregar unidad.' });
  }
});

/**
 * PATCH /api/owner/units/:unitId
 * Updates a unit label/floor and its primary resident Telegram Chat ID
 */
ownerRouter.patch('/units/:unitId', async (req: Request, res: Response): Promise<void> => {
  try {
    const unitId = String(req.params.unitId);
    const existing = await prisma.doorbellUnit.findUnique({
      where: { id: unitId },
      include: { doorbell: true, residents: true },
    });

    if (!existing) {
      res.status(404).json({ error: 'Unidad no encontrada.' });
      return;
    }
    if (req.authUser!.role !== UserRole.ADMIN && existing.doorbell.ownerId !== req.authUser!.id) {
      res.status(403).json({ error: 'No tienes permiso para editar esta unidad.' });
      return;
    }

    const parsed = updateUnitSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Datos de unidad inválidos.' });
      return;
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (parsed.data.residentName !== undefined || parsed.data.telegramChatId !== undefined) {
        const primaryResident = existing.residents[0];
        if (primaryResident) {
          await tx.user.update({
            where: { id: primaryResident.id },
            data: {
              ...(parsed.data.residentName !== undefined ? { name: parsed.data.residentName } : {}),
              ...(parsed.data.telegramChatId !== undefined
                ? { telegramChatId: parsed.data.telegramChatId || null }
                : {}),
            },
          });
        } else {
          const newResident = await tx.user.create({
            data: {
              name: parsed.data.residentName || req.authUser!.name,
              role: UserRole.RESIDENT,
              telegramChatId: parsed.data.telegramChatId || null,
            },
          });
          await tx.doorbellUnit.update({
            where: { id: unitId },
            data: { residents: { connect: { id: newResident.id } } },
          });
        }
      }

      return tx.doorbellUnit.update({
        where: { id: unitId },
        data: {
          ...(parsed.data.label !== undefined ? { label: parsed.data.label } : {}),
          ...(parsed.data.floor !== undefined ? { floor: parsed.data.floor || null } : {}),
        },
        include: {
          residents: { select: { id: true, name: true, telegramChatId: true } },
        },
      });
    });

    res.json({ success: true, unit: updated });
  } catch (error) {
    console.error('❌ [Owner] Error updating unit:', error);
    res.status(500).json({ error: 'Error al actualizar la unidad.' });
  }
});

/**
 * DELETE /api/owner/units/:unitId
 * Deletes a unit from an owned doorbell (keeps at least 1 unit)
 */
ownerRouter.delete('/units/:unitId', async (req: Request, res: Response): Promise<void> => {
  try {
    const unitId = String(req.params.unitId);
    const existing = await prisma.doorbellUnit.findUnique({
      where: { id: unitId },
      include: { doorbell: { include: { _count: { select: { units: true } } } } },
    });

    if (!existing) {
      res.status(404).json({ error: 'Unidad no encontrada.' });
      return;
    }
    if (req.authUser!.role !== UserRole.ADMIN && existing.doorbell.ownerId !== req.authUser!.id) {
      res.status(403).json({ error: 'No tienes permiso para eliminar esta unidad.' });
      return;
    }
    if (existing.doorbell._count.units <= 1) {
      res.status(400).json({ error: 'La chapa debe conservar al menos una unidad activa.' });
      return;
    }

    await prisma.doorbellUnit.delete({ where: { id: unitId } });
    res.json({ success: true });
  } catch (error) {
    console.error('❌ [Owner] Error deleting unit:', error);
    res.status(500).json({ error: 'Error al eliminar la unidad.' });
  }
});

/**
 * GET /api/owner/calls
 * Lists recent call sessions across all doorbells owned by the user
 */
ownerRouter.get('/calls', async (req: Request, res: Response): Promise<void> => {
  try {
    const calls = await prisma.callSession.findMany({
      where: {
        unit: {
          doorbell: {
            ownerId: req.authUser!.id,
          },
        },
      },
      include: {
        unit: {
          select: {
            label: true,
            doorbell: {
              select: {
                serialNumber: true,
                name: true,
              },
            },
          },
        },
      },
      orderBy: { startedAt: 'desc' },
      take: 50,
    });

    const enriched = calls.map((c) => {
      const active = c.status === 'RINGING' ? callManager.getCall(c.id) : undefined;
      return {
        ...c,
        residentPath: active?.status === 'RINGING' ? active.residentPath || null : null,
      };
    });

    res.json({ success: true, calls: enriched });
  } catch (error) {
    console.error('❌ [Owner] Error fetching call history:', error);
    res.status(500).json({ error: 'Error al obtener historial de llamadas.' });
  }
});
