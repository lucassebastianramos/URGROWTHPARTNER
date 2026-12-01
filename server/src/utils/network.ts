import { Request } from 'express';
import { ENV } from '../config/env.js';

/**
 * Extracts client IP safely, trusting proxy headers only when TRUST_PROXY is enabled.
 */
export function getClientIp(req: Request): string {
  if (ENV.TRUST_PROXY) {
    const cfConnectingIp = req.headers['cf-connecting-ip'];
    if (typeof cfConnectingIp === 'string' && cfConnectingIp.trim()) {
      return cfConnectingIp.trim();
    }

    const forwardedFor = req.headers['x-forwarded-for'];
    if (typeof forwardedFor === 'string' && forwardedFor.trim()) {
      const firstIp = forwardedFor.split(',')[0].trim();
      if (firstIp) return firstIp;
    }
  }

  return req.ip || req.socket.remoteAddress || '127.0.0.1';
}
