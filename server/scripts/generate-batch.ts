import QRCode from 'qrcode';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_BATCH_SIZE = 50;
const DOMAIN = 'https://urgrowup.com/d';
const OUTPUT_DIR = path.resolve(__dirname, '../../qrs_para_laser');

export interface HardwarePlateItem {
  serialNumber: string;
  claimCode: string;
  url: string;
  svgFile: string;
}

function getNextStartNumber(existing: HardwarePlateItem[]): number {
  let maxNum = 1000;
  for (const item of existing) {
    const raw = item.serialNumber || (item as any).serial || '';
    const match = /^UG-(\d+)$/i.exec(raw);
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return maxNum + 1;
}

export async function generateBatch(
  count: number = DEFAULT_BATCH_SIZE,
  options: { startAt?: number; append?: boolean } = {}
): Promise<HardwarePlateItem[]> {
  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  const jsonPath = path.join(OUTPUT_DIR, 'inventario_inicial.json');
  let existingInventory: HardwarePlateItem[] = [];
  if (options.append && fs.existsSync(jsonPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      if (Array.isArray(parsed)) {
        existingInventory = parsed;
      }
    } catch {
      existingInventory = [];
    }
  }

  const startAt = options.startAt ?? (options.append ? getNextStartNumber(existingInventory) : 1001);
  const newItems: HardwarePlateItem[] = [];

  console.log(`🏭 Iniciando generación de lote láser: ${count} chapas desde UG-${startAt}...`);
  console.log(`📂 Directorio de salida vectorial SVG: ${OUTPUT_DIR}`);

  for (let i = 0; i < count; i++) {
    const serialNumber = `UG-${startAt + i}`;
    const claimCode = crypto.randomInt(1000, 10000).toString();
    const targetUrl = `${DOMAIN}/${serialNumber}`;
    const svgFileName = `${serialNumber}.svg`;
    const svgPath = path.join(OUTPUT_DIR, svgFileName);

    await QRCode.toFile(svgPath, targetUrl, {
      type: 'svg',
      errorCorrectionLevel: 'H',
      margin: 1,
      width: 400,
    });

    newItems.push({
      serialNumber,
      claimCode,
      url: targetUrl,
      svgFile: svgFileName,
    });
  }

  const merged = options.append ? [...existingInventory, ...newItems] : newItems;
  fs.writeFileSync(jsonPath, JSON.stringify(merged, null, 2), 'utf8');

  console.log(`✅ Listo: ${count} archivos SVG vectoriales generados exitosamente.`);
  console.log(`📋 Archivo de inventario exportado en: ${jsonPath}`);

  return newItems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const countArg = parseInt(process.argv[2] || String(DEFAULT_BATCH_SIZE), 10);
  const append = process.argv.includes('--append');
  generateBatch(Number.isFinite(countArg) && countArg > 0 ? countArg : DEFAULT_BATCH_SIZE, { append }).catch(
    console.error
  );
}
