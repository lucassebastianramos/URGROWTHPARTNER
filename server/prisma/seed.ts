import { PrismaClient, DoorbellStatus, UserRole } from '@prisma/client';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { hashPassword } from '../src/services/password.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const prisma = new PrismaClient();

interface InventoryItem {
  serial?: string;
  serialNumber?: string;
  pin?: string;
  claimCode?: string;
}

function loadInventoryJson(): InventoryItem[] {
  const candidates = [
    path.resolve(__dirname, '../../qrs_para_laser/inventario_inicial.json'),
    path.resolve(process.cwd(), '../qrs_para_laser/inventario_inicial.json'),
    '/app/qrs_para_laser/inventario_inicial.json',
  ];

  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          console.log(`📋 Inventario encontrado en: ${filePath} (${parsed.length} chapas)`);
          return parsed;
        }
      } catch (err) {
        console.warn(`⚠️ No se pudo leer inventario en ${filePath}:`, err);
      }
    }
  }
  return [];
}

async function ensureDemoAccounts() {
  const defaultChatId = process.env.TELEGRAM_CHAT_ID || process.env.TELEGRAM_DEFAULT_CHAT_ID || null;

  // 1. Administrador SaaS
  const adminEmail = process.env.SEED_ADMIN_EMAIL || 'admin@urgrowup.com';
  const adminPassword = process.env.SEED_ADMIN_PASSWORD || 'AdminUrGrowUp2026!';
  let admin = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (!admin) {
    admin = await prisma.user.create({
      data: {
        name: 'Administrador UrGrowUp',
        email: adminEmail,
        passwordHash: hashPassword(adminPassword),
        role: UserRole.ADMIN,
      },
    });
    console.log(`🛡️ Usuario ADMIN creado: ${adminEmail}`);
  }

  // 2. Comprador / Dueño de Local Demo
  const ownerEmail = process.env.SEED_OWNER_EMAIL || 'local@urgrowup.com';
  const ownerPassword = process.env.SEED_OWNER_PASSWORD || 'LocalUrGrowUp2026!';
  let owner = await prisma.user.findUnique({ where: { email: ownerEmail } });
  if (!owner) {
    owner = await prisma.user.create({
      data: {
        name: 'Ariel Vieyra (Local Demo)',
        email: ownerEmail,
        passwordHash: hashPassword(ownerPassword),
        role: UserRole.OWNER,
        telegramChatId: defaultChatId,
      },
    });
    console.log(`🏪 Usuario OWNER (Local) creado: ${ownerEmail}`);
  }

  return { admin, owner, defaultChatId };
}

async function ensureDemoDoorbells(ownerId: string, defaultChatId: string | null) {
  const existingCount = await prisma.doorbell.count();
  if (existingCount > 0 && process.env.FORCE_SEED_DEMO !== 'true') {
    // Si UG-1001 o UG-1002 existen sin dueño asignado, vincularlas al Owner demo
    await prisma.doorbell.updateMany({
      where: {
        serialNumber: { in: ['UG-1001', 'UG-1002'] },
        ownerId: null,
      },
      data: { ownerId },
    });
    console.log(`ℹ️ La base de datos ya contiene ${existingCount} chapas. Se omiten demos para preservar datos existentes.`);
    return;
  }

  let ariel = await prisma.user.findFirst({
    where: { name: 'Ariel Vieyra', role: UserRole.RESIDENT },
  });
  if (!ariel) {
    ariel = await prisma.user.create({
      data: {
        name: 'Ariel Vieyra',
        role: UserRole.RESIDENT,
        telegramChatId: defaultChatId,
      },
    });
  }

  const demoPlates = [
    {
      serialNumber: 'UG-1001',
      claimCode: '1234',
      status: DoorbellStatus.ACTIVE,
      slug: 'oficina',
      name: 'Oficina Central',
      address: 'Av. Corrientes 1500, CABA',
      ownerId,
      activatedAt: new Date(),
      units: [{ label: 'Recepción' }],
    },
    {
      serialNumber: 'UG-1002',
      claimCode: '5678',
      status: DoorbellStatus.ACTIVE,
      slug: 'ph-brown',
      name: 'Complejo Brown 1200',
      address: 'Almirante Brown 1200, Ramos Mejía',
      ownerId,
      activatedAt: new Date(),
      units: [
        { label: 'Casa Frente' },
        { label: 'Casa Fondo' },
        { label: '1° Piso Depto A' },
        { label: '1° Piso Depto B' },
      ],
    },
    {
      serialNumber: 'UG-1003',
      claimCode: '8492',
      status: DoorbellStatus.UNCLAIMED,
      slug: 'ug-1003',
      name: null,
      address: null,
      ownerId: null,
      activatedAt: null,
      units: [],
    },
    {
      serialNumber: 'UG-1004',
      claimCode: '9150',
      status: DoorbellStatus.UNCLAIMED,
      slug: 'ug-1004',
      name: null,
      address: null,
      ownerId: null,
      activatedAt: null,
      units: [],
    },
    {
      serialNumber: 'UG-1005',
      claimCode: '7788',
      status: DoorbellStatus.SUSPENDED,
      slug: 'ug-1005',
      name: 'Residencia Suspendida',
      address: 'Calle Falsa 123',
      ownerId: null,
      activatedAt: null,
      units: [],
    },
  ];

  for (const plate of demoPlates) {
    const existing = await prisma.doorbell.findUnique({
      where: { serialNumber: plate.serialNumber },
    });
    if (existing) continue;

    await prisma.doorbell.create({
      data: {
        serialNumber: plate.serialNumber,
        claimCode: plate.claimCode,
        status: plate.status,
        slug: plate.slug,
        name: plate.name,
        address: plate.address,
        ownerId: plate.ownerId,
        activatedAt: plate.activatedAt,
        units:
          plate.units.length > 0
            ? {
                create: plate.units.map((u) => ({
                  label: u.label,
                  residents: { connect: { id: ariel.id } },
                })),
              }
            : undefined,
      },
    });
  }
}

async function importHardwareInventory() {
  const items = loadInventoryJson();
  if (items.length === 0) return;

  const toInsert = items
    .map((item) => {
      const serialNumber = (item.serialNumber || item.serial || '').trim().toUpperCase();
      const claimCode = (item.claimCode || item.pin || '').trim();
      if (!serialNumber || !claimCode) return null;
      return {
        serialNumber,
        claimCode,
        status: DoorbellStatus.UNCLAIMED,
        slug: serialNumber.toLowerCase(),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (toInsert.length === 0) return;

  const result = await prisma.doorbell.createMany({
    data: toInsert,
    skipDuplicates: true,
  });

  console.log(`📦 Inventario sincronizado: ${result.count} nuevas chapas UNCLAIMED importadas (duplicados omitidos).`);
}

async function main() {
  console.log('🌱 Ejecutando seed idempotente para Hardware Serializado y Cuentas...');
  const { owner, defaultChatId } = await ensureDemoAccounts();
  await ensureDemoDoorbells(owner.id, defaultChatId);
  await importHardwareInventory();
  console.log('✅ Seed finalizado sin sobrescribir datos existentes.');
}

main()
  .catch((e) => {
    console.error('❌ Error durante el seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
