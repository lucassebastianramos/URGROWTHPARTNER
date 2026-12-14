import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import { DoorbellStatus, UserRole } from '@prisma/client';
import { prisma } from '../db/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import { hashPassword } from '../services/password.service.js';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireRole(UserRole.ADMIN));

const createBatchSchema = z.object({
  count: z.number().int().min(1).max(100).default(10),
  prefix: z.string().trim().toUpperCase().regex(/^[A-Z]{2,6}$/).default('UG'),
});

const updateStatusSchema = z.object({
  status: z.enum([DoorbellStatus.ACTIVE, DoorbellStatus.SUSPENDED, DoorbellStatus.UNCLAIMED]),
  ownerId: z.string().uuid().nullable().optional(),
});

const createUserSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(160),
  password: z.string().min(6).max(128),
  role: z.enum([UserRole.ADMIN, UserRole.OWNER]),
  phone: z.string().trim().max(40).optional(),
  telegramChatId: z
    .string()
    .trim()
    .regex(/^-?\d+$/)
    .optional()
    .or(z.literal('')),
});

const provisionClientPlateSchema = z.object({
  // Option A: assign to an existing OWNER account
  existingOwnerId: z.string().uuid().optional(),
  // Option B: create a brand-new OWNER account
  ownerName: z.string().trim().min(2).max(100).optional(),
  ownerEmail: z.string().trim().email().max(160).optional(),
  ownerPassword: z.string().min(6).max(128).optional(),
  ownerPhone: z.string().trim().max(40).optional(),
  telegramChatId: z
    .string()
    .trim()
    .regex(/^-?\d+$/, 'El Telegram Chat ID debe ser numérico.')
    .optional()
    .or(z.literal('')),
  // Hardware plate: optional existing UNCLAIMED serial, otherwise auto-generates next UG-XXXX
  serialNumber: z.string().trim().toUpperCase().max(40).optional().or(z.literal('')),
  prefix: z.string().trim().toUpperCase().regex(/^[A-Z]{2,6}$/).default('UG'),
  businessName: z.string().trim().min(1, 'Debes indicar el nombre del local o negocio.').max(120),
  address: z.string().trim().max(200).optional(),
  units: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
});

async function getMaxSerialNumber(prefix: string): Promise<number> {
  const existing = await prisma.doorbell.findMany({
    where: { serialNumber: { startsWith: `${prefix}-` } },
    select: { serialNumber: true },
  });

  let maxNum = 1000;
  const regex = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  for (const d of existing) {
    const m = regex.exec(d.serialNumber);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return maxNum;
}

/**
 * GET /api/admin/stats
 * Global SaaS dashboard counters
 */
adminRouter.get('/stats', async (_req: Request, res: Response): Promise<void> => {
  try {
    const [totalDoorbells, activeDoorbells, unclaimedDoorbells, suspendedDoorbells, totalOwners, totalCalls] =
      await Promise.all([
        prisma.doorbell.count(),
        prisma.doorbell.count({ where: { status: DoorbellStatus.ACTIVE } }),
        prisma.doorbell.count({ where: { status: DoorbellStatus.UNCLAIMED } }),
        prisma.doorbell.count({ where: { status: DoorbellStatus.SUSPENDED } }),
        prisma.user.count({ where: { role: UserRole.OWNER } }),
        prisma.callSession.count(),
      ]);

    res.json({
      success: true,
      stats: {
        totalDoorbells,
        activeDoorbells,
        unclaimedDoorbells,
        suspendedDoorbells,
        totalOwners,
        totalCalls,
      },
    });
  } catch (error) {
    console.error('❌ [Admin] Error loading stats:', error);
    res.status(500).json({ error: 'Error al obtener métricas globales.' });
  }
});

/**
 * GET /api/admin/doorbells?status=&search=
 * Lists all hardware plates in the inventory
 */
adminRouter.get('/doorbells', async (req: Request, res: Response): Promise<void> => {
  try {
    const statusParam = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : '';
    const searchParam = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const where: any = {};
    if (statusParam && ['UNCLAIMED', 'ACTIVE', 'SUSPENDED'].includes(statusParam)) {
      where.status = statusParam as DoorbellStatus;
    }
    if (searchParam) {
      where.OR = [
        { serialNumber: { contains: searchParam, mode: 'insensitive' } },
        { name: { contains: searchParam, mode: 'insensitive' } },
        { slug: { contains: searchParam, mode: 'insensitive' } },
      ];
    }

    const doorbells = await prisma.doorbell.findMany({
      where,
      include: {
        owner: {
          select: { id: true, name: true, email: true },
        },
        _count: {
          select: { units: true },
        },
      },
      orderBy: { serialNumber: 'asc' },
    });

    res.json({ success: true, doorbells });
  } catch (error) {
    console.error('❌ [Admin] Error listing doorbells:', error);
    res.status(500).json({ error: 'Error al listar chapas del inventario.' });
  }
});

/**
 * POST /api/admin/doorbells
 * Generates new UNCLAIMED hardware plates in stock with random 4-digit PINs
 */
adminRouter.post('/doorbells', async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = createBatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Parámetros inválidos.' });
      return;
    }

    const { count, prefix } = parsed.data;
    const maxNum = await getMaxSerialNumber(prefix);

    const createdItems = [];
    for (let i = 1; i <= count; i++) {
      const serialNumber = `${prefix}-${maxNum + i}`;
      const claimCode = crypto.randomInt(1000, 10000).toString();
      createdItems.push({
        serialNumber,
        claimCode,
        status: DoorbellStatus.UNCLAIMED,
        slug: serialNumber.toLowerCase(),
      });
    }

    await prisma.doorbell.createMany({
      data: createdItems,
      skipDuplicates: true,
    });

    res.status(201).json({
      success: true,
      created: createdItems,
    });
  } catch (error) {
    console.error('❌ [Admin] Error creating doorbell batch:', error);
    res.status(500).json({ error: 'Error al generar nuevas chapas.' });
  }
});

/**
 * PATCH /api/admin/doorbells/:id/status
 * Suspends, reactivates, or reassigns a plate
 */
adminRouter.patch('/doorbells/:id/status', async (req: Request, res: Response): Promise<void> => {
  try {
    const id = String(req.params.id);
    const parsed = updateStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Estado inválido.' });
      return;
    }

    const existing = await prisma.doorbell.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ error: 'Chapa no encontrada.' });
      return;
    }

    const updated = await prisma.doorbell.update({
      where: { id },
      data: {
        status: parsed.data.status,
        ...(parsed.data.ownerId !== undefined ? { ownerId: parsed.data.ownerId } : {}),
      },
      include: {
        owner: { select: { id: true, name: true, email: true } },
        _count: { select: { units: true } },
      },
    });

    res.json({ success: true, doorbell: updated });
  } catch (error) {
    console.error('❌ [Admin] Error updating doorbell status:', error);
    res.status(500).json({ error: 'Error al actualizar el estado de la chapa.' });
  }
});

/**
 * GET /api/admin/users
 * Lists Admin and Owner accounts
 */
adminRouter.get('/users', async (_req: Request, res: Response): Promise<void> => {
  try {
    const users = await prisma.user.findMany({
      where: {
        role: { in: [UserRole.ADMIN, UserRole.OWNER] },
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        phone: true,
        telegramChatId: true,
        createdAt: true,
        _count: {
          select: { ownedDoorbells: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json({ success: true, users });
  } catch (error) {
    console.error('❌ [Admin] Error listing users:', error);
    res.status(500).json({ error: 'Error al listar usuarios.' });
  }
});

/**
 * POST /api/admin/users
 * Creates a new Owner or Admin user from the Admin dashboard
 */
adminRouter.post('/users', async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Datos de usuario inválidos.' });
      return;
    }

    const emailNormalized = parsed.data.email.toLowerCase();
    const conflict = await prisma.user.findUnique({ where: { email: emailNormalized } });
    if (conflict) {
      res.status(409).json({ error: 'El correo ya se encuentra registrado.' });
      return;
    }

    const user = await prisma.user.create({
      data: {
        name: parsed.data.name,
        email: emailNormalized,
        passwordHash: hashPassword(parsed.data.password),
        role: parsed.data.role,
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
        _count: { select: { ownedDoorbells: true } },
      },
    });

    res.status(201).json({ success: true, user });
  } catch (error) {
    console.error('❌ [Admin] Error creating user:', error);
    res.status(500).json({ error: 'Error al crear usuario.' });
  }
});

/**
 * POST /api/admin/provision
 * Pre-registers and activates a hardware plate + creates (or links) the business OWNER account
 * so the Admin can engrave & ship the QR metal plate with ready-to-use credentials.
 */
adminRouter.post('/provision', async (req: Request, res: Response): Promise<void> => {
  try {
    const parsed = provisionClientPlateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Datos de alta inválidos.' });
      return;
    }

    const data = parsed.data;

    if (!data.existingOwnerId && (!data.ownerName || !data.ownerEmail || !data.ownerPassword)) {
      res.status(400).json({
        error: 'Debes seleccionar un cliente existente o completar nombre, correo y contraseña del nuevo local.',
      });
      return;
    }

    // Validate existing owner or email uniqueness before transaction
    if (data.existingOwnerId) {
      const foundOwner = await prisma.user.findUnique({ where: { id: data.existingOwnerId } });
      if (!foundOwner) {
        res.status(404).json({ error: 'Cliente seleccionado no encontrado.' });
        return;
      }
    } else if (data.ownerEmail) {
      const conflict = await prisma.user.findUnique({
        where: { email: data.ownerEmail.toLowerCase() },
      });
      if (conflict) {
        res.status(409).json({
          error: 'Ya existe una cuenta registrada con ese correo. Selecciónala como "Cliente existente".',
        });
        return;
      }
    }

    // Validate existing plate if a serialNumber was explicitly selected
    let existingPlate: { id: string; serialNumber: string; claimCode: string; status: DoorbellStatus } | null = null;
    if (data.serialNumber) {
      existingPlate = await prisma.doorbell.findUnique({
        where: { serialNumber: data.serialNumber },
        select: { id: true, serialNumber: true, claimCode: true, status: true },
      });
      if (!existingPlate) {
        res.status(404).json({ error: `La chapa ${data.serialNumber} no existe en el inventario.` });
        return;
      }
      if (existingPlate.status !== DoorbellStatus.UNCLAIMED) {
        res.status(400).json({
          error: `La chapa ${data.serialNumber} ya está en estado ${existingPlate.status} y no puede re-asignarse desde aquí.`,
        });
        return;
      }
    }

    const nextNumber = existingPlate ? null : (await getMaxSerialNumber(data.prefix)) + 1;
    const unitLabels =
      data.units && data.units.length > 0 ? data.units : ['Recepción'];

    const result = await prisma.$transaction(async (tx) => {
      // 1. Resolve or create OWNER account
      const owner = data.existingOwnerId
        ? await tx.user.findUniqueOrThrow({
            where: { id: data.existingOwnerId },
            select: { id: true, name: true, email: true, role: true, phone: true, telegramChatId: true },
          })
        : await tx.user.create({
            data: {
              name: data.ownerName!,
              email: data.ownerEmail!.toLowerCase(),
              passwordHash: hashPassword(data.ownerPassword!),
              role: UserRole.OWNER,
              phone: data.ownerPhone || null,
              telegramChatId: data.telegramChatId || null,
            },
            select: { id: true, name: true, email: true, role: true, phone: true, telegramChatId: true },
          });

      // 2. Create resident contact for unit alerts
      const resident = await tx.user.create({
        data: {
          name: owner.name,
          role: UserRole.RESIDENT,
          telegramChatId: data.telegramChatId || owner.telegramChatId || null,
        },
      });

      // 3. Activate existing UNCLAIMED plate or create a new ACTIVE plate
      const doorbell = existingPlate
        ? await tx.doorbell.update({
            where: { id: existingPlate.id },
            data: {
              status: DoorbellStatus.ACTIVE,
              ownerId: owner.id,
              name: data.businessName,
              address: data.address || null,
              activatedAt: new Date(),
            },
          })
        : await tx.doorbell.create({
            data: {
              serialNumber: `${data.prefix}-${nextNumber}`,
              claimCode: crypto.randomInt(1000, 10000).toString(),
              status: DoorbellStatus.ACTIVE,
              slug: `${data.prefix}-${nextNumber}`.toLowerCase(),
              ownerId: owner.id,
              name: data.businessName,
              address: data.address || null,
              activatedAt: new Date(),
            },
          });

      // 4. Create units linked to the resident contact
      for (const label of unitLabels) {
        await tx.doorbellUnit.create({
          data: {
            doorbellId: doorbell.id,
            label,
            residents: { connect: { id: resident.id } },
          },
        });
      }

      const fullDoorbell = await tx.doorbell.findUniqueOrThrow({
        where: { id: doorbell.id },
        include: {
          owner: { select: { id: true, name: true, email: true } },
          units: { select: { id: true, label: true } },
        },
      });

      return { owner, doorbell: fullDoorbell };
    });

    console.log(
      `🏭 [Admin Provision] Chapa ${result.doorbell.serialNumber} registrada y activada para "${data.businessName}" (${result.owner.email}).`
    );

    res.status(201).json({
      success: true,
      owner: result.owner,
      doorbell: result.doorbell,
    });
  } catch (error) {
    console.error('❌ [Admin] Error provisioning client & doorbell:', error);
    res.status(500).json({ error: 'Error interno al registrar el local y su chapa.' });
  }
});

/**
 * GET /api/admin/calls
 * Global recent call history
 */
adminRouter.get('/calls', async (_req: Request, res: Response): Promise<void> => {
  try {
    const calls = await prisma.callSession.findMany({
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

    res.json({ success: true, calls });
  } catch (error) {
    console.error('❌ [Admin] Error listing global calls:', error);
    res.status(500).json({ error: 'Error al obtener historial global de llamadas.' });
  }
});
