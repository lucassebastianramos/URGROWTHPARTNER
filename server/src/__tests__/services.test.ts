import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCallToken, verifyCallToken, generateResidentToken, verifyResidentToken } from '../services/token.service.js';
import { SlidingWindowRateLimiter } from '../services/rateLimiter.service.js';
import { escapeHtml } from '../services/telegram.service.js';
import { getIceServers } from '../config/env.js';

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
