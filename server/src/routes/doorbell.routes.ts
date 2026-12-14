import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import { prisma } from '../db/prisma.js';
import { DoorbellStatus, UserRole } from '@prisma/client';
import { activateRateLimiter } from '../services/rateLimiter.service.js';
import { getClientIp } from '../utils/network.js';
import { optionalAuth } from '../middleware/auth.middleware.js';
import { hashPassword } from '../services/password.service.js';
import { generateAuthToken } from '../services/token.service.js';
import {
  buildDoorbellTargetUrl,
  generateMetalPlateSvg,
  generateQrPngBuffer,
  generateQrRawSvg,
} from '../services/qr.service.js';

export const doorbellRouter = Router();
export const doorbellSlugRouter = Router();

const unitInputSchema = z.union([
  z.string().trim().min(1).max(60),
  z.object({
    label: z.string().trim().min(1).max(60),
    floor: z.string().trim().max(20).optional(),
  }),
]);

const activateDoorbellSchema = z.object({
  claimCode: z.string().trim().min(4, 'Debes proporcionar el PIN de activación de 4 dígitos.').max(12),
  name: z.string().trim().min(1, 'Debes indicar el nombre de la propiedad o timbre.').max(120),
  address: z.string().trim().max(200).optional(),
  residentName: z.string().trim().max(100).optional(),
  telegramChatId: z.string().trim().regex(/^-?\d+$/, 'El Telegram Chat ID debe ser numérico.').optional(),
  ownerEmail: z.string().trim().email('Ingresa un correo válido para tu cuenta de local.').max(160).optional(),
  ownerPassword: z.string().min(6, 'La contraseña debe tener al menos 6 caracteres.').max(128).optional(),
  units: z.array(unitInputSchema).max(100).optional(),
});

export function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Normalizes input serial or slug
 */
function cleanIdentifier(idParam: string | string[] | undefined): string {
  if (!idParam) return '';
  const raw = Array.isArray(idParam) ? idParam[0] : idParam;
  return raw.trim().toUpperCase();
}

/**
 * GET /api/d/:serial and /d/:serial
 * Hardware serialized QR resolution point
 */
async function handleGetBySerial(req: Request, res: Response): Promise<void> {
  try {
    const rawSerial = req.params.serial;
    const serialUpper = cleanIdentifier(rawSerial);
    const slugLower = (typeof rawSerial === 'string' ? rawSerial : rawSerial[0] || '').trim().toLowerCase();

    // Find by serialNumber or slug
    const doorbell = await prisma.doorbell.findFirst({
      where: {
        OR: [
          { serialNumber: serialUpper },
          { slug: slugLower },
          { slug: serialUpper },
        ],
      },
      include: {
        units: {
          select: {
            id: true,
            label: true,
            floor: true,
          },
          orderBy: { label: 'asc' },
        },
      },
    });

    if (!doorbell) {
      res.status(404).json({
        error: 'Chapa o timbre no encontrado. Verifica el código QR o número de serie.',
      });
      return;
    }

    // 1. Chapa en caja / sin activar
    if (doorbell.status === DoorbellStatus.UNCLAIMED) {
      res.json({
        status: DoorbellStatus.UNCLAIMED,
        serialNumber: doorbell.serialNumber,
        message: 'Este timbre aún no fue activado. Si sos el propietario, ingresá tu código de activación para configurarlo.',
      });
      return;
    }

    // 2. Chapa suspendida
    if (doorbell.status === DoorbellStatus.SUSPENDED) {
      res.status(403).json({
        status: DoorbellStatus.SUSPENDED,
        serialNumber: doorbell.serialNumber,
        name: doorbell.name,
        message: 'Servicio temporalmente no disponible.',
      });
      return;
    }

    // 3. Chapa activa
    res.json({
      status: DoorbellStatus.ACTIVE,
      id: doorbell.id,
      serialNumber: doorbell.serialNumber,
      slug: doorbell.slug,
      name: doorbell.name,
      address: doorbell.address,
      units: doorbell.units,
    });
  } catch (error) {
    console.error('❌ [API] Error resolving hardware serial:', error);
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
}

/**
 * POST /api/d/:serial/activate
 * Client activation endpoint with card PIN / claim code
 */
async function handleActivateDoorbell(req: Request, res: Response): Promise<void> {
  try {
    const rawSerial = req.params.serial;
    const serialUpper = cleanIdentifier(rawSerial);
    const clientIp = getClientIp(req);

    // Anti-brute-force rate limiting on activation PIN attempts
    const rateCheck = activateRateLimiter.check(clientIp, serialUpper);
    if (!rateCheck.allowed) {
      res.status(429).json({
        error: `Demasiados intentos de activación. Por favor espera ${rateCheck.resetInSeconds} segundos antes de reintentar.`,
        retryAfter: rateCheck.resetInSeconds,
      });
      return;
    }

    const parsed = activateDoorbellSchema.safeParse(req.body);
    if (!parsed.success) {
      const firstError = parsed.error.issues[0]?.message || 'Datos de activación inválidos.';
      res.status(400).json({ error: firstError });
      return;
    }

    const { claimCode, name, address, residentName, telegramChatId, ownerEmail, ownerPassword, units } =
      parsed.data;

    if ((ownerEmail && !ownerPassword) || (!ownerEmail && ownerPassword)) {
      res.status(400).json({
        error: 'Para crear tu cuenta de administración del local debes ingresar tanto correo como contraseña.',
      });
      return;
    }

    // Lookup doorbell
    const doorbell = await prisma.doorbell.findUnique({
      where: { serialNumber: serialUpper },
    });

    if (!doorbell) {
      res.status(404).json({ error: 'Número de serie de chapa no encontrado.' });
      return;
    }

    if (doorbell.status === DoorbellStatus.ACTIVE) {
      res.status(400).json({ error: 'Este timbre ya fue activado previamente.' });
      return;
    }

    if (doorbell.status === DoorbellStatus.SUSPENDED) {
      res.status(403).json({ error: 'Esta chapa se encuentra suspendida y no puede activarse.' });
      return;
    }

    // Security check: Constant-time match for PIN code
    if (!timingSafeMatch(doorbell.claimCode.trim(), claimCode.trim())) {
      res.status(401).json({
        error: 'El código PIN de activación es incorrecto. Verifica la tarjeta dentro del sobre.',
      });
      return;
    }

    // Check email availability if registering a new owner account during activation
    let normalizedOwnerEmail: string | null = null;
    if (!req.authUser && ownerEmail) {
      normalizedOwnerEmail = ownerEmail.toLowerCase();
      const existingAccount = await prisma.user.findUnique({
        where: { email: normalizedOwnerEmail },
      });
      if (existingAccount) {
        res.status(409).json({
          error: 'Ya existe una cuenta con ese correo. Inicia sesión primero para vincular la chapa a tu cuenta.',
        });
        return;
      }
    }

    // Parse units (default to single unit "Recepción" or custom units array)
    const unitList: { label: string; floor?: string }[] = [];
    if (units && units.length > 0) {
      for (const u of units) {
        if (typeof u === 'string') {
          unitList.push({ label: u });
        } else {
          unitList.push({ label: u.label, floor: u.floor });
        }
      }
    }

    if (unitList.length === 0) {
      unitList.push({ label: 'Recepción' });
    }

    // Transaction to activate and configure
    const result = await prisma.$transaction(async (tx) => {
      let ownerAccount: {
        id: string;
        name: string;
        email: string | null;
        role: UserRole;
        phone: string | null;
        telegramChatId: string | null;
      } | null = null;

      if (req.authUser) {
        ownerAccount = req.authUser;
      } else if (normalizedOwnerEmail && ownerPassword) {
        ownerAccount = await tx.user.create({
          data: {
            name: residentName ? residentName.trim() : name.trim(),
            email: normalizedOwnerEmail,
            passwordHash: hashPassword(ownerPassword),
            role: UserRole.OWNER,
            telegramChatId: telegramChatId ? telegramChatId.trim() : null,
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
      }

      // 1. Create resident contact for unit alerts
      const residentUser = await tx.user.create({
        data: {
          name: residentName ? residentName.trim() : req.authUser?.name || 'Propietario',
          role: UserRole.RESIDENT,
          telegramChatId: telegramChatId
            ? telegramChatId.trim()
            : req.authUser?.telegramChatId || null,
        },
      });

      // 2. Activate Doorbell and link owner if present
      const activatedDoorbell = await tx.doorbell.update({
        where: { id: doorbell.id },
        data: {
          status: DoorbellStatus.ACTIVE,
          ownerId: ownerAccount?.id || null,
          name: name.trim(),
          address: address ? address.trim() : null,
          activatedAt: new Date(),
        },
      });

      // 3. Create units associated with resident
      for (const unitItem of unitList) {
        await tx.doorbellUnit.create({
          data: {
            doorbellId: activatedDoorbell.id,
            label: unitItem.label,
            floor: unitItem.floor,
            residents: {
              connect: { id: residentUser.id },
            },
          },
        });
      }

      return {
        activatedDoorbell,
        createdOwner: !req.authUser ? ownerAccount : null,
      };
    });

    const authToken =
      result.createdOwner && result.createdOwner.email
        ? generateAuthToken({
            id: result.createdOwner.id,
            email: result.createdOwner.email,
            role: result.createdOwner.role,
          })
        : undefined;

    console.log(`🎉 [Hardware Activation] Chapa ${serialUpper} activada exitosamente para "${name}".`);

    res.json({
      success: true,
      message: '¡Timbre activado exitosamente!',
      serialNumber: result.activatedDoorbell.serialNumber,
      name: result.activatedDoorbell.name,
      ...(authToken ? { authToken, user: result.createdOwner } : {}),
    });
  } catch (error) {
    console.error('❌ [API] Error activating doorbell hardware:', error);
    res.status(500).json({ error: 'Error interno al activar el timbre.' });
  }
}

/**
 * GET /api/v/:slug
 * Backward-compatible endpoint to resolve property & units by slug
 */
async function handleGetBySlug(req: Request, res: Response): Promise<void> {
  try {
    const rawSlug = req.params.slug;
    const slug = (typeof rawSlug === 'string' ? rawSlug : Array.isArray(rawSlug) ? rawSlug[0] : '').trim().toLowerCase();
    const serialUpper = cleanIdentifier(rawSlug);

    const doorbell = await prisma.doorbell.findFirst({
      where: {
        OR: [
          { slug },
          { serialNumber: serialUpper },
        ],
        status: DoorbellStatus.ACTIVE,
      },
      select: {
        id: true,
        slug: true,
        serialNumber: true,
        name: true,
        address: true,
        units: {
          select: {
            id: true,
            label: true,
            floor: true,
          },
          orderBy: { label: 'asc' },
        },
      },
    });

    if (!doorbell) {
      res.status(404).json({
        error: 'Timbre no encontrado o inactivo',
      });
      return;
    }

    res.json(doorbell);
  } catch (error) {
    console.error('❌ [API] Error resolving doorbell slug:', error);
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
}

/**
 * GET /api/d/:serial/qr?format=plate|raw|png&baseUrl=...&download=1
 * Generates the scannable QR code (laser-ready metal plate SVG, raw SVG, or PNG)
 */
async function handleGetDoorbellQr(req: Request, res: Response): Promise<void> {
  try {
    const rawSerial = req.params.serial;
    const serialUpper = cleanIdentifier(rawSerial);
    if (!serialUpper) {
      res.status(400).json({ error: 'Número de serie inválido.' });
      return;
    }

    const doorbell = await prisma.doorbell.findUnique({
      where: { serialNumber: serialUpper },
      select: { serialNumber: true },
    });

    if (!doorbell) {
      res.status(404).json({ error: 'Chapa no encontrada en el inventario.' });
      return;
    }

    const format = typeof req.query.format === 'string' ? req.query.format.toLowerCase() : 'plate';
    const baseUrl = typeof req.query.baseUrl === 'string' ? req.query.baseUrl : undefined;
    const shouldDownload = req.query.download === '1' || req.query.download === 'true';

    const targetUrl = buildDoorbellTargetUrl(doorbell.serialNumber, baseUrl);

    if (format === 'png') {
      const pngBuffer = await generateQrPngBuffer(targetUrl);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store');
      if (shouldDownload) {
        res.setHeader('Content-Disposition', `attachment; filename="${doorbell.serialNumber}-qr.png"`);
      }
      res.send(pngBuffer);
      return;
    }

    const svgContent =
      format === 'raw'
        ? await generateQrRawSvg(targetUrl)
        : await generateMetalPlateSvg(doorbell.serialNumber, targetUrl);

    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (shouldDownload) {
      const suffix = format === 'raw' ? 'qr-raw' : 'chapa-laser';
      res.setHeader('Content-Disposition', `attachment; filename="${doorbell.serialNumber}-${suffix}.svg"`);
    }
    res.send(svgContent);
  } catch (error) {
    console.error('❌ [API] Error generating doorbell QR:', error);
    res.status(500).json({ error: 'Error al generar el código QR de la chapa.' });
  }
}

// Explicit routes mounted under /api (no wildcard /:slug here to prevent route shadowing)
doorbellRouter.get('/d/:serial/qr', handleGetDoorbellQr);
doorbellRouter.get('/d/:serial', handleGetBySerial);
doorbellRouter.post('/d/:serial/activate', optionalAuth, handleActivateDoorbell);
doorbellRouter.get('/v/:slug', handleGetBySlug);

// Dedicated router mounted under /api/doorbells
doorbellSlugRouter.get('/d/:serial/qr', handleGetDoorbellQr);
doorbellSlugRouter.get('/d/:serial', handleGetBySerial);
doorbellSlugRouter.post('/d/:serial/activate', optionalAuth, handleActivateDoorbell);
doorbellSlugRouter.get('/v/:slug', handleGetBySlug);
doorbellSlugRouter.get('/:slug', handleGetBySlug);
