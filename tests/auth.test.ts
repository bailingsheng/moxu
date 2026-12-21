import test from 'node:test';
import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { createWebAuthManager, parseCookieHeader, SESSION_COOKIE_NAME } from '../server/auth';

function fakeReq(headers: Record<string, string> = {}, encrypted = false): IncomingMessage {
  return {
    headers,
    socket: { encrypted },
  } as unknown as IncomingMessage;
}

test('web auth manager allows all requests when no access token is configured', () => {
  const auth = createWebAuthManager('');
  assert.equal(auth.enabled, false);
  assert.equal(auth.isRequestAuthenticated(fakeReq()), true);
});

test('web auth manager signs, verifies, expires cookies, accepts Bearer token, and rate-limits failures', () => {
  const auth = createWebAuthManager('my-super-secret-2026', { ttlSeconds: 3600 });
  assert.equal(auth.enabled, true);
  assert.equal(auth.verifySecret('wrong'), false);
  assert.equal(auth.verifySecret('my-super-secret-2026'), true);

  // Unauthenticated by default
  assert.equal(auth.isRequestAuthenticated(fakeReq()), false);

  // Valid signed cookie authenticates
  const now = 1_700_000_000;
  const cookieVal = auth.createSessionValue(now);
  assert.equal(auth.verifySessionValue(cookieVal, now + 100), true);
  assert.equal(auth.verifySessionValue(cookieVal, now + 4000), false); // expired
  assert.equal(auth.verifySessionValue(`${cookieVal.slice(0, -2)}ff`, now + 100), false); // tampered

  const liveCookie = auth.createSessionValue();
  const reqWithCookie = fakeReq({ cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(liveCookie)}` });
  assert.equal(auth.isRequestAuthenticated(reqWithCookie), true);

  // Bearer header also works for API clients
  assert.equal(
    auth.isRequestAuthenticated(fakeReq({ authorization: 'Bearer my-super-secret-2026' })),
    true
  );
  assert.equal(
    auth.isRequestAuthenticated(fakeReq({ authorization: 'Bearer wrong-token' })),
    false
  );

  // Auto Secure cookie flag behind HTTPS reverse proxy
  const httpHeader = auth.buildSetCookieHeader(fakeReq({}), liveCookie);
  const httpsHeader = auth.buildSetCookieHeader(fakeReq({ 'x-forwarded-proto': 'https' }), liveCookie);
  assert.ok(httpHeader.includes('HttpOnly'));
  assert.ok(!httpHeader.includes('Secure'));
  assert.ok(httpsHeader.includes('Secure'));

  // Cookie parser handles multiple cookies
  const parsed = parseCookieHeader(`foo=bar; ${SESSION_COOKIE_NAME}=abc.123; theme=dark`);
  assert.equal(parsed[SESSION_COOKIE_NAME], 'abc.123');

  // Rate limit kicks in after repeated failures
  for (let i = 0; i < 12; i++) auth.recordFailedAttempt('1.2.3.4');
  assert.equal(auth.checkRateLimit('1.2.3.4').allowed, false);
  auth.clearFailedAttempts('1.2.3.4');
  assert.equal(auth.checkRateLimit('1.2.3.4').allowed, true);
});
