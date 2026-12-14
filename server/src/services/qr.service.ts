import QRCode from 'qrcode';
import { ENV } from '../config/env.js';

/**
 * Resolves the target URL encoded in a doorbell QR plate.
 * Accepts an optional baseUrl (e.g., local Wi-Fi origin in dev or custom domain) validated as http/https.
 */
export function buildDoorbellTargetUrl(serialNumber: string, customBaseUrl?: string): string {
  const cleanSerial = serialNumber.trim().toUpperCase();
  let base = ENV.APP_URL;

  if (customBaseUrl && typeof customBaseUrl === 'string') {
    try {
      const parsed = new URL(customBaseUrl.trim());
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        base = parsed.origin;
      }
    } catch {
      // Fall back to ENV.APP_URL on malformed baseUrl
    }
  }

  return `${base.replace(/\/$/, '')}/d/${cleanSerial}`;
}

/**
 * Generates a raw vector SVG QR code with level H (30%) error correction.
 */
export async function generateQrRawSvg(targetUrl: string): Promise<string> {
  return QRCode.toString(targetUrl, {
    type: 'svg',
    errorCorrectionLevel: 'H',
    margin: 1,
    width: 400,
  });
}

/**
 * Generates a laser-ready vector SVG for the physical metal plate:
 * UrGrowUp brand + "ESCANEÁ PARA TOCAR TIMBRE" + Level-H QR + "ID: UG-XXXX".
 */
export async function generateMetalPlateSvg(serialNumber: string, targetUrl: string): Promise<string> {
  const cleanSerial = serialNumber.trim().toUpperCase();
  const rawQrSvg = await QRCode.toString(targetUrl, {
    type: 'svg',
    errorCorrectionLevel: 'H',
    margin: 1,
  });

  // Extract viewBox and inner SVG paths from qrcode output
  const viewBoxMatch = rawQrSvg.match(/viewBox="([^"]+)"/);
  const qrViewBox = viewBoxMatch ? viewBoxMatch[1] : '0 0 41 41';
  const innerContent = rawQrSvg
    .replace(/^[\s\S]*?<svg[^>]*>/i, '')
    .replace(/<\/svg>\s*$/i, '')
    .trim();

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 520" width="400" height="520">
  <rect x="8" y="8" width="384" height="504" rx="28" fill="#FFFFFF" stroke="#111827" stroke-width="6"/>
  <rect x="20" y="20" width="360" height="480" rx="20" fill="none" stroke="#111827" stroke-width="2" stroke-dasharray="6 4"/>

  <!-- Brand Header -->
  <text x="200" y="68" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="30" font-weight="800" fill="#111827" letter-spacing="1">UrGrowUp</text>
  <text x="200" y="96" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="13" font-weight="700" fill="#374151" letter-spacing="2">ESCANEÁ PARA TOCAR TIMBRE</text>

  <!-- Vector QR Matrix (Error Correction H - 30%) -->
  <g transform="translate(50, 118)">
    <svg x="0" y="0" width="300" height="300" viewBox="${qrViewBox}">
      ${innerContent}
    </svg>
  </g>

  <!-- Immutable Hardware Serial Footer -->
  <line x1="60" y1="440" x2="340" y2="440" stroke="#111827" stroke-width="2"/>
  <text x="200" y="476" text-anchor="middle" font-family="Courier New, monospace" font-size="22" font-weight="700" fill="#111827">ID: ${cleanSerial}</text>
</svg>`;
}

/**
 * Generates a high-resolution PNG Buffer for printing or sharing.
 */
export async function generateQrPngBuffer(targetUrl: string): Promise<Buffer> {
  return QRCode.toBuffer(targetUrl, {
    type: 'png',
    errorCorrectionLevel: 'H',
    margin: 2,
    width: 600,
    color: {
      dark: '#111827',
      light: '#FFFFFF',
    },
  });
}
