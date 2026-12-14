import React, { useState } from 'react';
import { Download, Copy, Check, QrCode, Globe, Wifi } from 'lucide-react';
import { CONFIG } from '../config.js';

interface QrPlateCardProps {
  serialNumber: string;
  propertyName?: string | null;
}

const PROD_BASE_URL = 'https://urgrowup.com';

export const QrPlateCard: React.FC<QrPlateCardProps> = ({ serialNumber, propertyName }) => {
  const cleanSerial = serialNumber.trim().toUpperCase();
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : PROD_BASE_URL;
  const isLocalEnv = currentOrigin !== PROD_BASE_URL;

  // In local dev/Wi-Fi, default to current origin so scanning with a phone works right away;
  // user can switch to "Producción (Láser)" to download the immutable urgrowup.com plate.
  const [urlMode, setUrlMode] = useState<'current' | 'prod'>(isLocalEnv ? 'current' : 'prod');
  const [copied, setCopied] = useState(false);

  const activeBaseUrl = urlMode === 'prod' ? PROD_BASE_URL : currentOrigin;
  const targetUrl = `${activeBaseUrl}/d/${cleanSerial}`;
  const encodedBase = encodeURIComponent(activeBaseUrl);

  const previewUrl = `${CONFIG.API_BASE_URL}/d/${cleanSerial}/qr?format=plate&baseUrl=${encodedBase}`;
  const downloadPlateSvgUrl = `${CONFIG.API_BASE_URL}/d/${cleanSerial}/qr?format=plate&download=1&baseUrl=${encodedBase}`;
  const downloadRawSvgUrl = `${CONFIG.API_BASE_URL}/d/${cleanSerial}/qr?format=raw&download=1&baseUrl=${encodedBase}`;
  const downloadPngUrl = `${CONFIG.API_BASE_URL}/d/${cleanSerial}/qr?format=png&download=1&baseUrl=${encodedBase}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard errors in restricted contexts
    }
  };

  return (
    <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <QrCode className="w-4 h-4 text-emerald-400" />
          <span className="text-xs font-bold text-white">
            Chapa QR para Grabado Láser {propertyName ? `• ${propertyName}` : ''}
          </span>
        </div>

        {isLocalEnv && (
          <div className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setUrlMode('current')}
              className={`px-2.5 py-1 rounded-lg font-semibold flex items-center gap-1 transition ${
                urlMode === 'current'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Wifi className="w-3 h-3" />
              <span>Wi-Fi Local</span>
            </button>
            <button
              type="button"
              onClick={() => setUrlMode('prod')}
              className={`px-2.5 py-1 rounded-lg font-semibold flex items-center gap-1 transition ${
                urlMode === 'prod'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Globe className="w-3 h-3" />
              <span>Producción</span>
            </button>
          </div>
        )}
      </div>

      {/* Live Scannable Metal Plate Preview */}
      <div className="flex flex-col sm:flex-row items-center gap-4">
        <div className="bg-white p-2 rounded-2xl shadow-xl border border-slate-700 w-44 flex-shrink-0">
          <img
            src={previewUrl}
            alt={`Chapa QR ${cleanSerial}`}
            className="w-full h-auto rounded-xl block"
          />
        </div>

        <div className="flex-1 w-full space-y-2.5 text-left">
          <div>
            <p className="text-[11px] uppercase tracking-wider font-bold text-slate-400 mb-1">
              Enlace codificado en el QR
            </p>
            <div className="flex items-center gap-2 bg-slate-900 border border-slate-800 rounded-xl px-3 py-2">
              <span className="text-xs font-mono text-emerald-400 truncate flex-1">{targetUrl}</span>
              <button
                type="button"
                onClick={handleCopy}
                className="text-slate-400 hover:text-white transition flex-shrink-0"
                title="Copiar enlace"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Escaneá este QR con cualquier celular para probar el timbre, o descargá el archivo vectorial{' '}
            <strong className="text-slate-200">SVG (nivel H — 30% redundancia)</strong> listo para el taller de corte y grabado láser.
          </p>

          <div className="flex flex-wrap gap-2 pt-1">
            <a
              href={downloadPlateSvgUrl}
              download={`${cleanSerial}-chapa-laser.svg`}
              className="px-3 py-2 rounded-xl bg-emerald-500 text-slate-950 text-xs font-bold hover:bg-emerald-400 transition inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>SVG Chapa Láser</span>
            </a>

            <a
              href={downloadRawSvgUrl}
              download={`${cleanSerial}-qr-raw.svg`}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>SVG Solo QR</span>
            </a>

            <a
              href={downloadPngUrl}
              download={`${cleanSerial}-qr.png`}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>PNG</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
