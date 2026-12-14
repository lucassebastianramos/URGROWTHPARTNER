import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateCallToken,
  verifyCallToken,
  generateResidentToken,
  verifyResidentToken,
  generateAuthToken,
  verifyAuthToken,
} from '../services/token.service.js';
import { hashPassword, verifyPassword } from '../services/password.service.js';
import { SlidingWindowRateLimiter } from '../services/rateLimiter.service.js';
import { escapeHtml } from '../services/telegram.service.js';
import { getIceServers } from '../config/env.js';
import { buildDoorbellTargetUrl, generateMetalPlateSvg } from '../services/qr.service.js';

test('token.service: generates and verifies visitor and resident call tokens with role enforcement', () => {
  const callId = '11111111-1111-4111-8111-111111111111';
  const unitId = '22222222-2222-4222-8222-222222222222';

  const residentToken = generateResidentToken(callId, unitId);
  const visitorToken = generateCallToken(callId, unitId, 'visitor');

  const verifiedRes = verifyResidentToken(residentToken);
  assert.ok(verifiedRes);
  assert.equal(verifiedRes.callId, callId);
  assert.equal(verifiedRes.unitId, unitId);
  assert.equal(verifiedRes.role, 'resident');

  // Visitor token must NOT pass resident verification
  assert.equal(verifyResidentToken(visitorToken), null);

  // Role enforcement on verifyCallToken
  const verifiedVis = verifyCallToken(visitorToken, 'visitor');
  assert.ok(verifiedVis);
  assert.equal(verifiedVis.role, 'visitor');
  assert.equal(verifyCallToken(residentToken, 'visitor'), null);
});

test('rateLimiter.service: enforces sliding window limit per key and allows independent keys', () => {
  const limiter = new SlidingWindowRateLimiter(2, 60);

  assert.equal(limiter.check('1.2.3.4', 'UG-1001').allowed, true);
  assert.equal(limiter.check('1.2.3.4', 'UG-1001').allowed, true);

  const blocked = limiter.check('1.2.3.4', 'UG-1001');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.resetInSeconds >= 1);

  // Different serial or different IP should still be allowed
  assert.equal(limiter.check('1.2.3.4', 'UG-1002').allowed, true);
  assert.equal(limiter.check('5.6.7.8', 'UG-1001').allowed, true);
});

test('telegram.service: escapeHtml safely escapes HTML special characters without mangling punctuation', () => {
  const raw = 'PH Brown - 1° A (Frente) <script> & "test"!';
  const escaped = escapeHtml(raw);
  assert.equal(escaped, 'PH Brown - 1° A (Frente) &lt;script&gt; &amp; "test"!');
});

test('env.getIceServers: returns default Google STUN servers', () => {
  const servers = getIceServers();
  assert.ok(servers.length >= 2);
  assert.ok(JSON.stringify(servers).includes('stun:'));
});

test('password.service: hashes with random salt and verifies passwords securely', () => {
  const h1 = hashPassword('SuperSecret123!');
  const h2 = hashPassword('SuperSecret123!');
  assert.notEqual(h1, h2);
  assert.equal(verifyPassword('SuperSecret123!', h1), true);
  assert.equal(verifyPassword('WrongPassword', h1), false);
  assert.equal(verifyPassword('SuperSecret123!', 'malformed'), false);
});

test('token.service: auth tokens and call tokens are isolated by tokenType', () => {
  const authToken = generateAuthToken({
    id: '33333333-3333-4333-8333-333333333333',
    email: 'owner@example.com',
    role: 'OWNER',
  });

  const verifiedAuth = verifyAuthToken(authToken);
  assert.ok(verifiedAuth);
  assert.equal(verifiedAuth.role, 'OWNER');
  assert.equal(verifiedAuth.email, 'owner@example.com');

  // Auth token must NOT be accepted as a call token, and vice versa
  assert.equal(verifyCallToken(authToken), null);
  const callToken = generateResidentToken('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222');
  assert.equal(verifyAuthToken(callToken), null);
});

test('qr.service: builds sanitized target URLs and generates laser-ready metal plate SVG', async () => {
  const url = buildDoorbellTargetUrl('ug-1001', 'https://192.168.1.39:5173/');
  assert.equal(url, 'https://192.168.1.39:5173/d/UG-1001');

  const fallback = buildDoorbellTargetUrl('ug-1002', 'javascript:alert(1)');
  assert.ok(fallback.endsWith('/d/UG-1002'));
  assert.ok(!fallback.startsWith('javascript:'));

  const svg = await generateMetalPlateSvg('ug-1001', url);
  assert.ok(svg.includes('<svg'));
  assert.ok(svg.includes('UrGrowUp'));
  assert.ok(svg.includes('ID: UG-1001'));
});
