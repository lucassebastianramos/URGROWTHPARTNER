import dotenv from 'dotenv';
import path from 'path';

// Load .env from workspace root or current directory
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

const DEFAULT_DEV_JWT_SECRET = 'dev_secret_urgrowup_doorbell_webrtc_token_key_2026';

export const ENV = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: parseInt(process.env.PORT || '3000', 10),
  APP_URL: (process.env.APP_URL || 'https://urgrowup.com').replace(/\/$/, ''),
  DATABASE_URL: process.env.DATABASE_URL || 'postgresql://doorbell_user:doorbell_secure_pass_2026@localhost:5432/doorbell_db?schema=public',
  JWT_SECRET: process.env.JWT_SECRET || DEFAULT_DEV_JWT_SECRET,
  TOKEN_EXPIRES_IN_SECONDS: parseInt(process.env.TOKEN_EXPIRES_IN_SECONDS || '600', 10), // 10 minutes
  AUTH_TOKEN_EXPIRES_IN_SECONDS: parseInt(process.env.AUTH_TOKEN_EXPIRES_IN_SECONDS || '604800', 10), // 7 days
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN || '',
  TELEGRAM_DEFAULT_CHAT_ID: process.env.TELEGRAM_DEFAULT_CHAT_ID || '',
  CALL_TIMEOUT_SECONDS: parseInt(process.env.CALL_TIMEOUT_SECONDS || '45', 10),
  RATE_LIMIT_MAX_CALLS: parseInt(process.env.RATE_LIMIT_MAX_CALLS || '2', 10),
  RATE_LIMIT_WINDOW_SECONDS: parseInt(process.env.RATE_LIMIT_WINDOW_SECONDS || '60', 10),
  ACTIVATE_RATE_LIMIT_MAX: parseInt(process.env.ACTIVATE_RATE_LIMIT_MAX || '5', 10),
  ACTIVATE_RATE_LIMIT_WINDOW_SECONDS: parseInt(process.env.ACTIVATE_RATE_LIMIT_WINDOW_SECONDS || '900', 10),
  LOGIN_RATE_LIMIT_MAX: parseInt(process.env.LOGIN_RATE_LIMIT_MAX || '10', 10),
  LOGIN_RATE_LIMIT_WINDOW_SECONDS: parseInt(process.env.LOGIN_RATE_LIMIT_WINDOW_SECONDS || '900', 10),
  TRUST_PROXY: process.env.TRUST_PROXY ? process.env.TRUST_PROXY === 'true' : process.env.NODE_ENV === 'production',
  STUN_SERVER_URL: process.env.STUN_SERVER_URL || 'stun:stun.l.google.com:19302',
  TURN_SERVER_URL: process.env.TURN_SERVER_URL || '',
  TURN_USERNAME: process.env.TURN_USERNAME || '',
  TURN_CREDENTIAL: process.env.TURN_CREDENTIAL || '',
};

if (
  ENV.NODE_ENV === 'production' &&
  (ENV.JWT_SECRET === DEFAULT_DEV_JWT_SECRET ||
    ENV.JWT_SECRET.includes('change_this') ||
    ENV.JWT_SECRET.includes('super_secret_jwt_key_urgrowup_2026_change_in_production') ||
    ENV.JWT_SECRET.length < 32)
) {
  console.warn('⚠️ [SECURITY WARNING] JWT_SECRET is using a weak/default value in production. Set a high-entropy JWT_SECRET (>=32 chars) in .env.');
}

export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/**
 * Builds WebRTC ICE servers list (STUN + optional TURN from environment)
 */
export function getIceServers(): IceServerConfig[] {
  const servers: IceServerConfig[] = [
    { urls: ENV.STUN_SERVER_URL },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  if (ENV.TURN_SERVER_URL) {
    const turnUrls = ENV.TURN_SERVER_URL.split(',')
      .map((u) => u.trim())
      .filter(Boolean);

    if (turnUrls.length > 0) {
      servers.push({
        urls: turnUrls.length === 1 ? turnUrls[0] : turnUrls,
        ...(ENV.TURN_USERNAME ? { username: ENV.TURN_USERNAME } : {}),
        ...(ENV.TURN_CREDENTIAL ? { credential: ENV.TURN_CREDENTIAL } : {}),
      });
    }
  }

  return servers;
}

// Allowed CORS origins
export const ALLOWED_ORIGINS = [
  ENV.APP_URL,
  'https://urgrowup.com',
  'http://localhost:3000',
  'https://localhost:5173',
  'http://localhost:5173',
  'http://127.0.0.1:3000',
  'https://127.0.0.1:5173',
  'http://127.0.0.1:5173',
];

const DEV_LAN_ORIGIN_REGEX = /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/;

export function isOriginAllowed(origin?: string): boolean {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (ENV.NODE_ENV !== 'production' && DEV_LAN_ORIGIN_REGEX.test(origin)) return true;
  return false;
}
