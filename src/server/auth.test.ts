import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edulearn-auth-test-'));
process.env.DATABASE_PATH = path.join(tempDir, 'test.db');
process.env.SESSION_SECRET = 'edulearn-test-secret-key-32-characters-long';
// Ensure isolated deterministic SQLite mode inside unit test process regardless of shell env
delete process.env.SUPABASE_URL;
delete process.env.VITE_SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.SUPABASE_ANON_KEY;
delete process.env.VITE_SUPABASE_ANON_KEY;
delete process.env.ADMIN_BOOTSTRAP_PASSCODE;

const { createExpressApp } = await import('./app');
const { signAuthToken, verifyAuthTokenDetailed } = await import('./auth');
const { apiFetch, configureApiAuthHandlers, setAuthToken } = await import('../lib/api');

function startTestServer() {
  const app = createExpressApp();
  const server = http.createServer(app);
  return new Promise<{ server: http.Server; baseUrl: string }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

test('Full auth, Super Admin authorization, RBAC blocking, and token lifecycle suite', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    // 1. Unauthenticated access to protected Super Admin endpoint returns 401 AUTH_REQUIRED (not SESSION_EXPIRED)
    const unauthRes = await fetch(`${baseUrl}/api/super-admin/analytics`);
    assert.equal(unauthRes.status, 401);
    const unauthBody = (await unauthRes.json()) as { code: string };
    assert.equal(unauthBody.code, 'AUTH_REQUIRED');

    // 2. Bootstrap Super Admin succeeds & immediately returns valid token + role
    const bootRes = await fetch(`${baseUrl}/api/bootstrap/super-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Primary Super Admin',
        email: 'super@edulearn.test',
        password: 'SuperPassword123!',
      }),
    });
    assert.equal(bootRes.status, 201);
    const bootJson = (await bootRes.json()) as {
      token: string;
      user: { id: string; role: string; email: string };
    };
    assert.ok(bootJson.token);
    assert.equal(bootJson.user.role, 'super_admin');

    // 3. Super Admin immediately accesses /api/auth/me and /api/super-admin/analytics
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${bootJson.token}` },
    });
    assert.equal(meRes.status, 200);
    const meJson = (await meRes.json()) as { user: { role: string } };
    assert.equal(meJson.user.role, 'super_admin');

    const analyticsRes = await fetch(`${baseUrl}/api/super-admin/analytics`, {
      headers: { Authorization: `Bearer ${bootJson.token}` },
    });
    assert.equal(analyticsRes.status, 200);
    const analyticsJson = (await analyticsRes.json()) as { metrics: { totalUsers: number } };
    assert.ok(analyticsJson.metrics.totalUsers >= 1);

    // 4. Super Admin login with real credentials works and grants /api/super-admin/users access
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'super@edulearn.test', password: 'SuperPassword123!' }),
    });
    assert.equal(loginRes.status, 200);
    const loginJson = (await loginRes.json()) as { token: string; user: { role: string } };
    assert.equal(loginJson.user.role, 'super_admin');

    const usersRes = await fetch(`${baseUrl}/api/super-admin/users`, {
      headers: { Authorization: `Bearer ${loginJson.token}` },
    });
    assert.equal(usersRes.status, 200);

    // 5. Invalid/expired tokens are rejected with 401 SESSION_EXPIRED
    const expiredToken = signAuthToken(bootJson.user.id, 'super_admin', -60);
    assert.equal(verifyAuthTokenDetailed(expiredToken).status, 'expired');
    assert.equal(verifyAuthTokenDetailed('malformed.token').status, 'invalid');

    const expiredRes = await fetch(`${baseUrl}/api/super-admin/analytics`, {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(expiredRes.status, 401);
    const expiredBody = (await expiredRes.json()) as { code: string };
    assert.equal(expiredBody.code, 'SESSION_EXPIRED');

    // 6. Student and Teacher accounts are strictly blocked from /api/super-admin/* with 403 PERMISSION_DENIED
    const stuReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Student User',
        email: 'student@edulearn.test',
        password: 'StudentPassword123!',
        role: 'student',
        accountTypeLabel: 'student',
      }),
    });
    assert.equal(stuReg.status, 201);
    const stuJson = (await stuReg.json()) as { token: string; user: { role: string } };
    assert.equal(stuJson.user.role, 'student');

    const stuBlocked = await fetch(`${baseUrl}/api/super-admin/analytics`, {
      headers: { Authorization: `Bearer ${stuJson.token}` },
    });
    assert.equal(stuBlocked.status, 403);
    const stuBlockedBody = (await stuBlocked.json()) as { code: string };
    assert.equal(stuBlockedBody.code, 'PERMISSION_DENIED');

    const teaReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Teacher User',
        email: 'teacher@edulearn.test',
        password: 'TeacherPassword123!',
        role: 'teacher',
        accountTypeLabel: 'teacher',
      }),
    });
    assert.equal(teaReg.status, 201);
    const teaJson = (await teaReg.json()) as { token: string };
    const teaBlocked = await fetch(`${baseUrl}/api/super-admin/users`, {
      headers: { Authorization: `Bearer ${teaJson.token}` },
    });
    assert.equal(teaBlocked.status, 403);

    // 7. apiFetch automatically refreshes an expired access token and retries once cleanly
    let refreshCount = 0;
    let expiredCallbackFired = false;
    setAuthToken(expiredToken);
    configureApiAuthHandlers({
      ensureValidToken: async () => expiredToken,
      refreshAccessToken: async () => {
        refreshCount += 1;
        setAuthToken(loginJson.token);
        return { token: loginJson.token };
      },
      onSessionExpired: () => {
        expiredCallbackFired = true;
      },
    });

    const refreshedAnalytics = await apiFetch<{ metrics: { totalUsers: number } }>(
      `${baseUrl}/api/super-admin/analytics`
    );
    assert.equal(refreshCount, 1);
    assert.equal(expiredCallbackFired, false);
    assert.ok(refreshedAnalytics.metrics.totalUsers >= 3);

    // 8. apiFetch triggers onSessionExpired ONLY when refresh fails due to expired/invalid refresh token
    let expiredCount2 = 0;
    configureApiAuthHandlers({
      ensureValidToken: async () => expiredToken,
      refreshAccessToken: async () => ({ token: null, reason: 'expired' }),
      onSessionExpired: () => {
        expiredCount2 += 1;
      },
    });
    await assert.rejects(
      () => apiFetch(`${baseUrl}/api/super-admin/analytics`),
      (err: { status?: number; code?: string }) => err.status === 401 && err.code === 'SESSION_EXPIRED'
    );
    assert.equal(expiredCount2, 1);

    // 9. Student 403 does NOT trigger session refresh or onSessionExpired
    let refreshOnForbidden = 0;
    let expiredOnForbidden = 0;
    configureApiAuthHandlers({
      ensureValidToken: async () => stuJson.token,
      refreshAccessToken: async () => {
        refreshOnForbidden += 1;
        return { token: null, reason: 'expired' };
      },
      onSessionExpired: () => {
        expiredOnForbidden += 1;
      },
    });
    await assert.rejects(
      () => apiFetch(`${baseUrl}/api/super-admin/analytics`),
      (err: { status?: number; code?: string }) => err.status === 403 && err.code === 'PERMISSION_DENIED'
    );
    assert.equal(refreshOnForbidden, 0);
    assert.equal(expiredOnForbidden, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
