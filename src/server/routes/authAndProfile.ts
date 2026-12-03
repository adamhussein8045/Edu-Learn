import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { z } from 'zod';
import { db } from '../db';
import {
  getSupabaseAdmin,
  getSupabaseAnon,
  isSupabaseServerEnabled,
  uploadMediaBuffer,
} from '../supabase';
import {
  hashPassword,
  verifyPassword,
  signAuthToken,
  requireAuth,
  optionalAuth,
  checkRateLimit,
  recordAuditLog,
  type AuthedRequest,
} from '../auth';
import {
  classifySupabaseGetUserError,
  isMissingColumnPostgrestError,
  isMissingTablePostgrestError,
  normalizeRole,
} from '../../shared/authHelpers';
import { generateFriendshipCode, hashFriendshipCode } from '../../shared/friendshipCode';
import { getDefaultPrivacySettings, resolvePublicProfileView } from '../../shared/privacy';
import { UPLOAD_POLICIES } from '../../shared/errorCatalog';
import {
  handleRouteError,
  sendSmartError,
  sendZodValidationError,
  UnsupportedUploadTypeError,
  wrapMulterUpload,
} from '../errorHandler';
import { asyncHandler } from '../asyncHandler';
import { sanitizeUserContent } from '../moderation';
import { broadcastServerEvent } from '../ws';
import type { AccountTypeLabel, PrivacySettings, UserProfile, UserRole } from '../../shared/types';

export const authRouter = Router();

const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: UPLOAD_POLICIES.AVATAR.maxBytes },
  fileFilter: (_req, file, cb) => {
    if (UPLOAD_POLICIES.AVATAR.acceptedMimeTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new UnsupportedUploadTypeError(UPLOAD_POLICIES.AVATAR));
    }
  },
});

function createUniqueFriendshipCodeSqlite(userId: string, now: string): string {
  for (let i = 0; i < 10; i++) {
    const code = generateFriendshipCode();
    const hash = hashFriendshipCode(code);
    const exists = db.prepare('SELECT 1 FROM friendship_codes WHERE code_hash = ?').get(hash);
    if (!exists) {
      db.prepare('INSERT INTO friendship_codes (user_id, code, code_hash, rotated_at) VALUES (?, ?, ?, ?)').run(
        userId,
        code,
        hash,
        now
      );
      return code;
    }
  }
  throw new Error('Could not allocate unique friendship code');
}

async function createUniqueFriendshipCodeSupabase(userId: string, now: string): Promise<string> {
  const admin = getSupabaseAdmin()!;
  for (let i = 0; i < 10; i++) {
    const code = generateFriendshipCode();
    const hash = hashFriendshipCode(code);
    const { data: exists, error: selErr } = await admin
      .from('friendship_codes')
      .select('user_id')
      .eq('code_hash', hash)
      .maybeSingle();
    if (selErr) throw selErr;
    if (!exists) {
      const { error: insErr } = await admin.from('friendship_codes').insert({
        user_id: userId,
        code_encrypted_or_owner_only: code,
        code_hash: hash,
        rotated_at: now,
      });
      if (!insErr) return code;
      if (String((insErr as { code?: string }).code || '') !== '23505') {
        throw insErr;
      }
    }
  }
  throw new Error('Could not allocate unique friendship code');
}

async function checkSupabaseBootstrapState(
  admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>
): Promise<{ schemaReady: boolean; superAdminCount: number }> {
  // Probe with GET (limit 1) rather than HEAD so PostgREST returns full PGRST205/42P01 JSON errors
  const { error: probeErr } = await admin.from('profiles').select('id').limit(1);
  if (probeErr) {
    if (isMissingTablePostgrestError(probeErr)) {
      return { schemaReady: false, superAdminCount: 0 };
    }
    throw probeErr;
  }

  let { count, error } = await admin
    .from('profiles')
    .select('id', { count: 'exact', head: true })
    .eq('role', 'super_admin')
    .is('deleted_at', null);

  if (error && isMissingColumnPostgrestError(error)) {
    const fallback = await admin
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'super_admin');
    count = fallback.count;
    error = fallback.error;
  }

  if (error) {
    if (isMissingTablePostgrestError(error)) {
      return { schemaReady: false, superAdminCount: 0 };
    }
    throw error;
  }
  return { schemaReady: true, superAdminCount: count || 0 };
}

// First-run Super Admin status (never exposes credentials)
authRouter.get('/bootstrap/status', async (_req, res) => {
  try {
    const admin = getSupabaseAdmin();
    if (admin) {
      const state = await checkSupabaseBootstrapState(admin);
      res.json({
        hasSuperAdmin: state.superAdminCount > 0,
        schemaReady: state.schemaReady,
        passcodeConfigured: Boolean(process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim()),
        supabaseConnected: true,
      });
      return;
    }
    const row = db
      .prepare("SELECT COUNT(*) as c FROM users WHERE role = 'super_admin' AND deleted_at IS NULL")
      .get() as { c: number };
    res.json({
      hasSuperAdmin: row.c > 0,
      schemaReady: true,
      passcodeConfigured: Boolean(process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim()),
      supabaseConnected: false,
    });
  } catch (err) {
    handleRouteError(res, 'bootstrap:status', err, 'DB_READ_FAILED');
  }
});

// Public idempotent schema setup SQL (zero secrets) for first-time Supabase initialization
authRouter.get('/bootstrap/setup-sql', (_req, res) => {
  try {
    const sqlPath = path.resolve(process.cwd(), 'supabase', 'setup_all.sql');
    if (!fs.existsSync(sqlPath)) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    const sql = fs.readFileSync(sqlPath, 'utf8');
    res.json({ sql });
  } catch (err) {
    handleRouteError(res, 'bootstrap:setupSql', err, 'DB_READ_FAILED');
  }
});

// First-run Super Admin claim (locks once claimed, verifies ADMIN_BOOTSTRAP_PASSCODE if set)
authRouter.post('/bootstrap/super-admin', asyncHandler(async (req, res) => {
  const ip = req.ip || 'local';
  if (!checkRateLimit(`bootstrap:${ip}`, 10, 60_000)) {
    sendSmartError(res, 429, 'RATE_LIMITED');
    return;
  }

  const schema = z.object({
    fullName: z.string().min(2).max(100),
    email: z.string().email(),
    password: z.string().min(8).max(128),
    passcode: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    sendZodValidationError(res, parsed.error);
    return;
  }

  const envPasscode = process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim();
  if (envPasscode && parsed.data.passcode !== envPasscode) {
    sendSmartError(res, 403, 'INVALID_BOOTSTRAP_PASSCODE');
    return;
  }

  const emailLower = parsed.data.email.trim().toLowerCase();
  const fullNameTrimmed = (await sanitizeUserContent(parsed.data.fullName.trim())).cleanedText;
  const now = new Date().toISOString();

  // Supabase Cloud Mode
  const admin = getSupabaseAdmin();
  const anon = getSupabaseAnon();
  if (admin && anon) {
    const bootstrapState = await checkSupabaseBootstrapState(admin);
    if (!bootstrapState.schemaReady) {
      sendSmartError(res, 503, 'DB_SCHEMA_NOT_READY');
      return;
    }
    if (bootstrapState.superAdminCount > 0) {
      sendSmartError(res, 409, 'BOOTSTRAP_LOCKED');
      return;
    }

    let userId: string | null = null;
    let createdNewAuthUser = false;
    let initialSession: { access_token: string; refresh_token: string; expires_at?: number } | null = null;

    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: emailLower,
      password: parsed.data.password,
      email_confirm: true,
      user_metadata: { full_name: fullNameTrimmed },
    });

    if (!createErr && created.user) {
      userId = created.user.id;
      createdNewAuthUser = true;
    } else {
      const errMsg = String(createErr?.message || '').toLowerCase();
      const isAlreadyRegistered =
        errMsg.includes('already been registered') || errMsg.includes('user already registered');

      if (!isAlreadyRegistered) {
        handleRouteError(res, 'bootstrap:createUser', createErr || new Error('Create user failed'), 'DB_WRITE_FAILED');
        return;
      }

      // If zero Super Admins exist and the auth user already exists without a conflicting profile,
      // verify exact credential ownership via signInWithPassword before completing initial setup.
      const { data: verifiedAuth, error: verifyErr } = await anon.auth.signInWithPassword({
        email: emailLower,
        password: parsed.data.password,
      });

      if (verifyErr || !verifiedAuth.user || !verifiedAuth.session) {
        sendSmartError(res, 409, 'EMAIL_ALREADY_EXISTS', {
          overrideAr: 'هذا البريد مسجّل مسبقاً في نظام المصادقة. استخدم كلمة المرور الصحيحة لهذا الحساب أو سجّل ببريد آخر.',
          overrideEn: 'This email is already registered in Auth. Enter its matching password to complete setup, or use another email.',
        });
        return;
      }

      const { data: existingProfile, error: existingProfileErr } = await admin
        .from('profiles')
        .select('id, role')
        .eq('id', verifiedAuth.user.id)
        .maybeSingle();

      if (existingProfileErr) {
        handleRouteError(res, 'bootstrap:checkExistingProfile', existingProfileErr, 'DB_READ_FAILED');
        return;
      }

      if (existingProfile) {
        sendSmartError(res, 409, 'EMAIL_ALREADY_EXISTS');
        return;
      }

      userId = verifiedAuth.user.id;
      initialSession = verifiedAuth.session;
    }

    const priv = getDefaultPrivacySettings(userId, 'other_professional');
    const { error: profInsertErr } = await admin.from('profiles').insert({
      id: userId,
      email: emailLower,
      full_name: fullNameTrimmed,
      role: 'super_admin',
      account_type_label: 'other_professional',
      bio: '',
      teacher_status: 'none',
      account_status: 'active',
      email_verified: true,
      xp_total: 0,
      is_online: true,
      last_seen_at: now,
      last_sign_in_at: now,
      created_at: now,
      updated_at: now,
    });
    if (profInsertErr) {
      if (createdNewAuthUser) {
        await admin.auth.admin.deleteUser(userId).catch(() => {});
      }
      handleRouteError(res, 'bootstrap:insertProfile', profInsertErr, 'DB_WRITE_FAILED');
      return;
    }
    const { error: roleErr } = await admin.from('user_roles').upsert(
      { user_id: userId, role: 'super_admin', assigned_by: userId },
      { onConflict: 'user_id,role' }
    );
    if (roleErr) {
      if (createdNewAuthUser) {
        await admin.auth.admin.deleteUser(userId).catch(() => {});
      }
      handleRouteError(res, 'bootstrap:insertUserRole', roleErr, 'DB_WRITE_FAILED');
      return;
    }
    const { error: privErr } = await admin.from('privacy_settings').upsert({
      user_id: userId,
      profile_photo_visibility: priv.profilePhotoVisibility,
      biography_visibility: priv.biographyVisibility,
      friends_list_visibility: priv.friendsListVisibility,
      account_type_visibility: priv.accountTypeVisibility,
      online_status_visibility: priv.onlineStatusVisibility,
      last_seen_visibility: priv.lastSeenVisibility,
      discoverability: priv.discoverability,
      friend_request_policy: priv.friendRequestPolicy,
      updated_at: now,
    });
    if (privErr) {
      if (createdNewAuthUser) {
        await admin.auth.admin.deleteUser(userId).catch(() => {});
      }
      handleRouteError(res, 'bootstrap:insertPrivacy', privErr, 'DB_WRITE_FAILED');
      return;
    }
    try {
      await createUniqueFriendshipCodeSupabase(userId, now);
    } catch (codeErr) {
      if (createdNewAuthUser) {
        await admin.auth.admin.deleteUser(userId).catch(() => {});
      }
      handleRouteError(res, 'bootstrap:insertFriendshipCode', codeErr, 'DB_WRITE_FAILED');
      return;
    }

    if (!initialSession) {
      const signInClient = getSupabaseAnon();
      const { data: signedIn } = signInClient
        ? await signInClient.auth.signInWithPassword({
            email: emailLower,
            password: parsed.data.password,
          })
        : { data: { session: null } };
      initialSession = signedIn.session;
    }

    recordAuditLog(userId, 'bootstrap_super_admin', 'user', userId, { email: emailLower });
    res.status(201).json({
      token: initialSession?.access_token || null,
      refreshToken: initialSession?.refresh_token || null,
      expiresAt: initialSession?.expires_at || null,
      user: {
        id: userId,
        email: emailLower,
        fullName: fullNameTrimmed,
        role: 'super_admin',
        accountTypeLabel: 'other_professional',
        teacherStatus: 'none',
        accountStatus: 'active',
        xpTotal: 0,
        avatarUrl: null,
        bio: '',
        createdAt: now,
      },
    });
    return;
  }

  // Local SQLite fallback mode
  const existingSuper = db.prepare("SELECT id FROM users WHERE role = 'super_admin' AND deleted_at IS NULL").get();
  if (existingSuper) {
    sendSmartError(res, 409, 'BOOTSTRAP_LOCKED');
    return;
  }

  if (db.prepare('SELECT id FROM users WHERE email = ?').get(emailLower)) {
    sendSmartError(res, 409, 'EMAIL_ALREADY_EXISTS');
    return;
  }

  const userId = randomUUID();
  const priv = getDefaultPrivacySettings(userId, 'other_professional');

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO users (id, email, password_hash, full_name, role, account_type_label, bio, teacher_status, account_status, email_verified, xp_total, is_online, last_seen_at, last_sign_in_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'super_admin', 'other_professional', '', 'none', 'active', 1, 0, 1, ?, ?, ?, ?)
    `).run(userId, emailLower, hashPassword(parsed.data.password), fullNameTrimmed, now, now, now, now);

    db.prepare('INSERT OR IGNORE INTO user_roles (id, user_id, role, assigned_by, created_at) VALUES (?, ?, ?, ?, ?)').run(
      randomUUID(),
      userId,
      'super_admin',
      userId,
      now
    );

    db.prepare(`
      INSERT INTO privacy_settings (user_id, profile_photo_visibility, biography_visibility, friends_list_visibility, account_type_visibility, online_status_visibility, last_seen_visibility, discoverability, friend_request_policy, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      priv.profilePhotoVisibility,
      priv.biographyVisibility,
      priv.friendsListVisibility,
      priv.accountTypeVisibility,
      priv.onlineStatusVisibility,
      priv.lastSeenVisibility,
      priv.discoverability,
      priv.friendRequestPolicy,
      now
    );

    createUniqueFriendshipCodeSqlite(userId, now);
  });
  tx();

  recordAuditLog(userId, 'bootstrap_super_admin', 'user', userId, { email: emailLower });
  const token = signAuthToken(userId, 'super_admin');
  res.status(201).json({
    token,
    user: {
      id: userId,
      email: emailLower,
      fullName: fullNameTrimmed,
      role: 'super_admin',
      accountTypeLabel: 'other_professional',
      teacherStatus: 'none',
      accountStatus: 'active',
      xpTotal: 0,
      avatarUrl: null,
      bio: '',
      createdAt: now,
    },
  });
}));

// Public registration — NEVER allows admin or super_admin!
authRouter.post('/auth/register', asyncHandler(async (req, res) => {
  const ip = req.ip || 'local';
  if (!checkRateLimit(`register:${ip}`, 15, 60_000)) {
    sendSmartError(res, 429, 'RATE_LIMITED');
    return;
  }

  const schema = z.object({
    fullName: z.string().min(2).max(100),
    email: z.string().email(),
    password: z.string().min(8).max(128),
    role: z.enum(['student', 'teacher', 'parent', 'teaching_assistant']),
    accountTypeLabel: z.enum(['child', 'student', 'teacher', 'engineer', 'other_professional']),
    bio: z.string().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    sendZodValidationError(res, parsed.error);
    return;
  }

  const emailLower = parsed.data.email.trim().toLowerCase();
  const fullNameTrimmed = (await sanitizeUserContent(parsed.data.fullName.trim())).cleanedText;
  const bioTrimmed = (await sanitizeUserContent((parsed.data.bio || '').trim())).cleanedText;
  const teacherStatus = parsed.data.role === 'teacher' ? 'pending' : 'none';
  const now = new Date().toISOString();

  // Supabase Cloud Mode
  const admin = getSupabaseAdmin();
  const anon = getSupabaseAnon();
  if (admin && anon) {
    const { data: settingsRow, error: settingsErr } = await admin
      .from('site_settings')
      .select('registration_enabled')
      .eq('id', 'default')
      .maybeSingle();
    if (settingsErr && isMissingTablePostgrestError(settingsErr)) {
      handleRouteError(res, 'auth:register:checkSchema', settingsErr, 'DB_SCHEMA_NOT_READY');
      return;
    }
    if (settingsRow && settingsRow.registration_enabled === false) {
      sendSmartError(res, 403, 'REGISTRATION_DISABLED');
      return;
    }

    const { data: existingProfile, error: existingProfileErr } = await admin
      .from('profiles')
      .select('id')
      .eq('email', emailLower)
      .maybeSingle();
    if (existingProfileErr) {
      handleRouteError(res, 'auth:register:checkProfile', existingProfileErr, 'DB_READ_FAILED');
      return;
    }
    if (existingProfile) {
      sendSmartError(res, 409, 'EMAIL_ALREADY_EXISTS');
      return;
    }

    const redirectOrigin = (process.env.APP_URL || req.headers.origin || '').replace(/\/$/, '');
    const { data: signUpData, error: signUpErr } = await anon.auth.signUp({
      email: emailLower,
      password: parsed.data.password,
      options: {
        data: {
          full_name: fullNameTrimmed,
          requested_role: parsed.data.role,
        },
        emailRedirectTo: redirectOrigin ? `${redirectOrigin}/login` : undefined,
      },
    });

    if (signUpErr) {
      handleRouteError(res, 'auth:register:supabaseSignUp', signUpErr, 'DB_WRITE_FAILED');
      return;
    }

    const authUser = signUpData.user;
    if (!authUser) {
      sendSmartError(res, 400, 'DB_WRITE_FAILED');
      return;
    }

    const userId = authUser.id;
    const priv = getDefaultPrivacySettings(userId, parsed.data.accountTypeLabel);
    const { error: profileErr } = await admin.from('profiles').insert({
      id: userId,
      email: emailLower,
      full_name: fullNameTrimmed,
      role: parsed.data.role,
      account_type_label: parsed.data.accountTypeLabel,
      bio: bioTrimmed,
      teacher_status: teacherStatus,
      account_status: 'active',
      email_verified: Boolean(authUser.email_confirmed_at),
      xp_total: 0,
      is_online: Boolean(signUpData.session),
      last_seen_at: now,
      last_sign_in_at: signUpData.session ? now : null,
      created_at: now,
      updated_at: now,
    });
    if (profileErr) {
      await admin.auth.admin.deleteUser(userId).catch(() => {});
      handleRouteError(res, 'auth:register:createProfile', profileErr, 'DB_WRITE_FAILED');
      return;
    }

    const { error: regRoleErr } = await admin
      .from('user_roles')
      .upsert({ user_id: userId, role: parsed.data.role }, { onConflict: 'user_id,role' });
    if (regRoleErr) {
      await admin.auth.admin.deleteUser(userId).catch(() => {});
      handleRouteError(res, 'auth:register:createRole', regRoleErr, 'DB_WRITE_FAILED');
      return;
    }
    const { error: regPrivErr } = await admin.from('privacy_settings').upsert({
      user_id: userId,
      profile_photo_visibility: priv.profilePhotoVisibility,
      biography_visibility: priv.biographyVisibility,
      friends_list_visibility: priv.friendsListVisibility,
      account_type_visibility: priv.accountTypeVisibility,
      online_status_visibility: priv.onlineStatusVisibility,
      last_seen_visibility: priv.lastSeenVisibility,
      discoverability: priv.discoverability,
      friend_request_policy: priv.friendRequestPolicy,
      updated_at: now,
    });
    if (regPrivErr) {
      await admin.auth.admin.deleteUser(userId).catch(() => {});
      handleRouteError(res, 'auth:register:createPrivacy', regPrivErr, 'DB_WRITE_FAILED');
      return;
    }
    if (parsed.data.role === 'teaching_assistant') {
      const { error: taErr } = await admin.from('role_permissions').upsert({
        user_id: userId,
        assigned_by: userId,
        manage_lessons: false,
        grade_assignments: false,
        moderate_comments: false,
        manage_live_attendance: false,
      }, { onConflict: 'user_id' });
      if (taErr) {
        await admin.auth.admin.deleteUser(userId).catch(() => {});
        handleRouteError(res, 'auth:register:createTaPermissions', taErr, 'DB_WRITE_FAILED');
        return;
      }
    }
    try {
      await createUniqueFriendshipCodeSupabase(userId, now);
    } catch (codeErr) {
      await admin.auth.admin.deleteUser(userId).catch(() => {});
      handleRouteError(res, 'auth:register:createFriendshipCode', codeErr, 'DB_WRITE_FAILED');
      return;
    }

    recordAuditLog(userId, 'user_registered', 'user', userId, {
      role: parsed.data.role,
      accountTypeLabel: parsed.data.accountTypeLabel,
      provider: 'supabase_auth',
    });
    broadcastServerEvent('admin:refresh', { type: 'user_registered', userId }, ['admin', 'super_admin']);

    res.status(201).json({
      token: signUpData.session?.access_token || null,
      refreshToken: signUpData.session?.refresh_token || null,
      emailConfirmationRequired: !signUpData.session,
      user: {
        id: userId,
        email: emailLower,
        fullName: fullNameTrimmed,
        role: parsed.data.role,
        accountTypeLabel: parsed.data.accountTypeLabel,
        teacherStatus,
        accountStatus: 'active',
        xpTotal: 0,
        avatarUrl: null,
        bio: bioTrimmed,
        createdAt: now,
      },
    });
    return;
  }

  // Local SQLite fallback mode
  const regSetting = db.prepare('SELECT registration_enabled FROM site_settings WHERE id = ?').get('default') as
    | { registration_enabled: number }
    | undefined;
  if (regSetting && regSetting.registration_enabled === 0) {
    sendSmartError(res, 403, 'REGISTRATION_DISABLED');
    return;
  }

  if (db.prepare('SELECT id FROM users WHERE email = ?').get(emailLower)) {
    sendSmartError(res, 409, 'EMAIL_ALREADY_EXISTS');
    return;
  }

  const userId = randomUUID();
  const priv = getDefaultPrivacySettings(userId, parsed.data.accountTypeLabel);

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO users (id, email, password_hash, full_name, role, account_type_label, bio, teacher_status, account_status, email_verified, xp_total, is_online, last_seen_at, last_sign_in_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, 0, 1, ?, ?, ?, ?)
    `).run(
      userId,
      emailLower,
      hashPassword(parsed.data.password),
      fullNameTrimmed,
      parsed.data.role,
      parsed.data.accountTypeLabel,
      bioTrimmed,
      teacherStatus,
      now,
      now,
      now,
      now
    );

    db.prepare('INSERT OR IGNORE INTO user_roles (id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(
      randomUUID(),
      userId,
      parsed.data.role,
      now
    );

    db.prepare(`
      INSERT INTO privacy_settings (user_id, profile_photo_visibility, biography_visibility, friends_list_visibility, account_type_visibility, online_status_visibility, last_seen_visibility, discoverability, friend_request_policy, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      priv.profilePhotoVisibility,
      priv.biographyVisibility,
      priv.friendsListVisibility,
      priv.accountTypeVisibility,
      priv.onlineStatusVisibility,
      priv.lastSeenVisibility,
      priv.discoverability,
      priv.friendRequestPolicy,
      now
    );

    if (parsed.data.role === 'teaching_assistant') {
      db.prepare(`
        INSERT INTO ta_permissions (user_id, assigned_by, manage_lessons, grade_assignments, moderate_comments, manage_live_attendance, updated_at)
        VALUES (?, ?, 0, 0, 0, 0, ?)
      `).run(userId, userId, now);
    }

    createUniqueFriendshipCodeSqlite(userId, now);
  });
  tx();

  recordAuditLog(userId, 'user_registered', 'user', userId, {
    role: parsed.data.role,
    accountTypeLabel: parsed.data.accountTypeLabel,
  });
  broadcastServerEvent('admin:refresh', { type: 'user_registered', userId }, ['admin', 'super_admin']);

  const token = signAuthToken(userId, parsed.data.role);
  res.status(201).json({
    token,
    emailConfirmationRequired: false,
    user: {
      id: userId,
      email: emailLower,
      fullName: fullNameTrimmed,
      role: parsed.data.role,
      accountTypeLabel: parsed.data.accountTypeLabel,
      teacherStatus,
      accountStatus: 'active',
      xpTotal: 0,
      avatarUrl: null,
      bio: bioTrimmed,
      createdAt: now,
    },
  });
}));

authRouter.post('/auth/login', asyncHandler(async (req, res) => {
  const ip = req.ip || 'local';
  if (!checkRateLimit(`login:${ip}`, 25, 60_000)) {
    sendSmartError(res, 429, 'RATE_LIMITED');
    return;
  }

  const schema = z.object({
    email: z.string().email(),
    password: z.string().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    sendZodValidationError(res, parsed.error);
    return;
  }

  const emailLower = parsed.data.email.trim().toLowerCase();
  const now = new Date().toISOString();

  // Supabase Cloud Mode
  const admin = getSupabaseAdmin();
  const anon = getSupabaseAnon();
  if (admin && anon) {
    const { data, error } = await anon.auth.signInWithPassword({
      email: emailLower,
      password: parsed.data.password,
    });
    if (error || !data.session || !data.user) {
      handleRouteError(res, 'auth:login:supabase', error || new Error('Invalid login credentials'), 'INVALID_CREDENTIALS');
      return;
    }

    let { data: profile, error: profErr } = await admin
      .from('profiles')
      .select('id, email, full_name, role, account_type_label, teacher_status, account_status, xp_total, avatar_url, bio, created_at, deleted_at')
      .eq('id', data.user.id)
      .maybeSingle();

    if (profErr && isMissingColumnPostgrestError(profErr)) {
      const fallback = await admin
        .from('profiles')
        .select('id, email, full_name, role, account_type_label, teacher_status, xp_total, avatar_url, bio, created_at')
        .eq('id', data.user.id)
        .maybeSingle();
      profile = fallback.data as typeof profile;
      profErr = fallback.error;
    }

    if (profErr) {
      handleRouteError(res, 'auth:login:profileRead', profErr, 'SERVICE_UNAVAILABLE');
      return;
    }

    if (!profile || profile.deleted_at) {
      sendSmartError(res, 403, 'ACCOUNT_INACTIVE');
      return;
    }
    if (profile.account_status === 'suspended') {
      sendSmartError(res, 403, 'ACCOUNT_SUSPENDED');
      return;
    }
    if (profile.account_status === 'inactive') {
      sendSmartError(res, 403, 'ACCOUNT_INACTIVE');
      return;
    }

    const resolvedRole = normalizeRole(profile.role) || 'student';

    void Promise.resolve(
      admin
        .from('profiles')
        .update({
          is_online: true,
          last_seen_at: now,
          last_sign_in_at: now,
          email_verified: Boolean(data.user.email_confirmed_at),
        })
        .eq('id', profile.id)
    ).catch(() => {});

    res.json({
      token: data.session.access_token,
      refreshToken: data.session.refresh_token,
      expiresAt: data.session.expires_at,
      user: {
        id: profile.id,
        email: profile.email,
        fullName: profile.full_name,
        role: resolvedRole,
        accountTypeLabel: profile.account_type_label || 'student',
        teacherStatus: profile.teacher_status || 'none',
        accountStatus: (profile.account_status as 'active' | 'inactive' | 'suspended') || 'active',
        xpTotal: profile.xp_total || 0,
        avatarUrl: profile.avatar_url || null,
        bio: profile.bio || '',
        createdAt: profile.created_at,
        lastSignInAt: now,
      },
    });
    return;
  }

  // Local SQLite fallback mode
  const row = db
    .prepare(
      'SELECT id, email, password_hash, full_name, role, account_type_label, teacher_status, account_status, xp_total, avatar_url, bio, created_at, deleted_at FROM users WHERE email = ?'
    )
    .get(emailLower) as
    | {
        id: string;
        email: string;
        password_hash: string;
        full_name: string;
        role: UserRole;
        account_type_label: AccountTypeLabel;
        teacher_status: string;
        account_status?: 'active' | 'inactive' | 'suspended';
        xp_total: number;
        avatar_url: string | null;
        bio: string;
        created_at: string;
        deleted_at?: string | null;
      }
    | undefined;

  if (!row || row.deleted_at || !verifyPassword(parsed.data.password, row.password_hash)) {
    sendSmartError(res, 401, 'INVALID_CREDENTIALS');
    return;
  }
  if (row.account_status === 'suspended') {
    sendSmartError(res, 403, 'ACCOUNT_SUSPENDED');
    return;
  }
  if (row.account_status === 'inactive') {
    sendSmartError(res, 403, 'ACCOUNT_INACTIVE');
    return;
  }

  db.prepare('UPDATE users SET is_online = 1, last_seen_at = ?, last_sign_in_at = ? WHERE id = ?').run(now, now, row.id);

  const token = signAuthToken(row.id, row.role);
  res.json({
    token,
    user: {
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      accountTypeLabel: row.account_type_label,
      teacherStatus: row.teacher_status,
      accountStatus: row.account_status || 'active',
      xpTotal: row.xp_total,
      avatarUrl: row.avatar_url,
      bio: row.bio,
      createdAt: row.created_at,
      lastSignInAt: now,
    },
  });
}));

authRouter.post('/auth/refresh', asyncHandler(async (req, res) => {
  const schema = z.object({ refreshToken: z.string().min(10) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    sendSmartError(res, 401, 'SESSION_EXPIRED');
    return;
  }

  const admin = getSupabaseAdmin();
  const anon = getSupabaseAnon();
  if (!admin || !anon) {
    sendSmartError(res, 401, 'SESSION_EXPIRED');
    return;
  }

  const { data, error } = await anon.auth.refreshSession({
    refresh_token: parsed.data.refreshToken,
  });

  if (error || !data?.session || !data?.user) {
    const kind = classifySupabaseGetUserError(error);
    if (kind === 'service_error') {
      sendSmartError(res, 503, 'SERVICE_UNAVAILABLE');
      return;
    }
    sendSmartError(res, 401, 'SESSION_EXPIRED');
    return;
  }

  let { data: profile, error: profErr } = await admin
    .from('profiles')
    .select('id, email, full_name, role, account_type_label, teacher_status, account_status, xp_total, avatar_url, bio, created_at, deleted_at')
    .eq('id', data.user.id)
    .maybeSingle();

  if (profErr && isMissingColumnPostgrestError(profErr)) {
    const fallback = await admin
      .from('profiles')
      .select('id, email, full_name, role, account_type_label, teacher_status, xp_total, avatar_url, bio, created_at')
      .eq('id', data.user.id)
      .maybeSingle();
    profile = fallback.data as typeof profile;
    profErr = fallback.error;
  }

  if (profErr) {
    sendSmartError(res, 503, 'SERVICE_UNAVAILABLE');
    return;
  }
  if (!profile || profile.deleted_at) {
    sendSmartError(res, 403, 'ACCOUNT_INACTIVE');
    return;
  }
  if (profile.account_status === 'suspended') {
    sendSmartError(res, 403, 'ACCOUNT_SUSPENDED');
    return;
  }
  if (profile.account_status === 'inactive') {
    sendSmartError(res, 403, 'ACCOUNT_INACTIVE');
    return;
  }

  res.json({
    token: data.session.access_token,
    refreshToken: data.session.refresh_token,
    expiresAt: data.session.expires_at,
    user: {
      id: profile.id,
      email: profile.email,
      fullName: profile.full_name,
      role: normalizeRole(profile.role) || 'student',
      accountTypeLabel: profile.account_type_label || 'student',
      teacherStatus: profile.teacher_status || 'none',
      accountStatus: (profile.account_status as 'active' | 'inactive' | 'suspended') || 'active',
      xpTotal: profile.xp_total || 0,
      avatarUrl: profile.avatar_url || null,
      bio: profile.bio || '',
      createdAt: profile.created_at,
    },
  });
}));

authRouter.post('/auth/logout', requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const now = new Date().toISOString();
  if (req.user) {
    const admin = getSupabaseAdmin();
    if (admin) {
      await Promise.resolve(
        admin.from('profiles').update({ is_online: false, last_seen_at: now }).eq('id', req.user.id)
      ).catch(() => {});
    } else {
      db.prepare('UPDATE users SET is_online = 0, last_seen_at = ? WHERE id = ?').run(now, req.user.id);
    }
  }
  res.json({ ok: true });
}));

authRouter.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

// Password reset request (Supabase email reset when configured, local token fallback otherwise)
authRouter.post('/auth/reset-password/request', asyncHandler(async (req, res) => {
  const schema = z.object({ email: z.string().email() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    sendZodValidationError(res, parsed.error, 'INVALID_EMAIL');
    return;
  }
  const emailLower = parsed.data.email.trim().toLowerCase();

  const anon = getSupabaseAnon();
  if (anon && isSupabaseServerEnabled()) {
    const redirectOrigin = (process.env.APP_URL || req.headers.origin || '').replace(/\/$/, '');
    const { error } = await anon.auth.resetPasswordForEmail(emailLower, {
      redirectTo: redirectOrigin ? `${redirectOrigin}/reset-password` : undefined,
    });
    if (error) {
      handleRouteError(res, 'auth:resetPasswordRequest', error, 'UNKNOWN_ERROR');
      return;
    }
    res.json({
      message: 'Password reset instructions sent via Supabase Auth if this email exists.',
      supabaseSent: true,
    });
    return;
  }

  const user = db.prepare('SELECT id FROM users WHERE email = ? AND deleted_at IS NULL').get(emailLower) as
    | { id: string }
    | undefined;

  if (!user) {
    res.json({
      message: 'If the account exists, a local reset code has been generated.',
    });
    return;
  }

  const token = randomUUID().slice(0, 8).toUpperCase();
  const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString();
  db.prepare('INSERT INTO password_reset_tokens (token, user_id, expires_at, used) VALUES (?, ?, ?, 0)').run(
    token,
    user.id,
    expiresAt
  );

  res.json({
    message: 'Local development password reset token generated.',
    devResetToken: process.env.NODE_ENV !== 'production' ? token : undefined,
    expiresAt,
  });
}));

authRouter.post('/auth/reset-password/confirm', (req, res) => {
  if (isSupabaseServerEnabled()) {
    sendSmartError(res, 400, 'RESET_TOKEN_INVALID', {
      overrideAr: 'استخدم رابط استعادة كلمة المرور المرسل إلى بريدك الإلكتروني.',
      overrideEn: 'Please open the password reset link sent to your email address.',
    });
    return;
  }
  const schema = z.object({
    token: z.string().min(4),
    newPassword: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    sendZodValidationError(res, parsed.error);
    return;
  }
  const row = db
    .prepare('SELECT token, user_id, expires_at, used FROM password_reset_tokens WHERE token = ?')
    .get(parsed.data.token.trim().toUpperCase()) as
    | { token: string; user_id: string; expires_at: string; used: number }
    | undefined;

  if (!row || row.used || new Date(row.expires_at).getTime() < Date.now()) {
    sendSmartError(res, 400, 'RESET_TOKEN_INVALID');
    return;
  }

  const tx = db.transaction(() => {
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(parsed.data.newPassword),
      new Date().toISOString(),
      row.user_id
    );
    db.prepare('UPDATE password_reset_tokens SET used = 1 WHERE token = ?').run(row.token);
  });
  tx();

  recordAuditLog(row.user_id, 'password_reset', 'user', row.user_id);
  res.json({ ok: true });
});

// Profile management
authRouter.patch('/profile', requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const schema = z.object({
    fullName: z.string().min(2).max(100),
    bio: z.string().max(500).default(''),
    accountTypeLabel: z.enum(['child', 'student', 'teacher', 'engineer', 'other_professional']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    sendZodValidationError(res, parsed.error);
    return;
  }

  const cleanFullName = (await sanitizeUserContent(parsed.data.fullName.trim())).cleanedText;
  const cleanBio = (await sanitizeUserContent(parsed.data.bio.trim())).cleanedText;

  const now = new Date().toISOString();
  const admin = getSupabaseAdmin();
  if (admin) {
    const updatePayload: Record<string, unknown> = {
      full_name: cleanFullName,
      bio: cleanBio,
      updated_at: now,
    };
    if (parsed.data.accountTypeLabel) updatePayload.account_type_label = parsed.data.accountTypeLabel;
    const { error: updErr } = await admin.from('profiles').update(updatePayload).eq('id', req.user!.id);
    if (updErr) {
      handleRouteError(res, 'profile:update:supabase', updErr, 'DB_WRITE_FAILED');
      return;
    }
    res.json({ ok: true });
    return;
  }

  db.prepare(
    'UPDATE users SET full_name = ?, bio = ?, account_type_label = COALESCE(?, account_type_label), updated_at = ? WHERE id = ?'
  ).run(
    cleanFullName,
    cleanBio,
    parsed.data.accountTypeLabel || null,
    now,
    req.user!.id
  );

  res.json({ ok: true });
}));

authRouter.post(
  '/profile/avatar',
  requireAuth,
  wrapMulterUpload(avatarUpload.single('avatar'), UPLOAD_POLICIES.AVATAR),
  asyncHandler(async (req: AuthedRequest, res) => {
    const avatarMeta = {
      maxSizeMb: UPLOAD_POLICIES.AVATAR.maxSizeMb,
      acceptedFormatsAr: UPLOAD_POLICIES.AVATAR.acceptedFormatsAr,
      acceptedFormatsEn: UPLOAD_POLICIES.AVATAR.acceptedFormatsEn,
      isImageOnly: UPLOAD_POLICIES.AVATAR.isImageOnly,
    };
    if (!req.file) {
      sendSmartError(res, 400, 'NO_FILE_SELECTED', { meta: avatarMeta });
      return;
    }
    try {
      const uploaded = await uploadMediaBuffer({
        buffer: req.file.buffer,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        folder: 'avatars',
      });
      const now = new Date().toISOString();
      const admin = getSupabaseAdmin();
      if (admin) {
        const { error: updErr } = await admin
          .from('profiles')
          .update({ avatar_url: uploaded.fileUrl, updated_at: now })
          .eq('id', req.user!.id);
        if (updErr) {
          handleRouteError(res, 'profile:avatar:supabaseUpdate', updErr, 'DB_WRITE_FAILED');
          return;
        }
      } else {
        db.prepare('UPDATE users SET avatar_url = ?, updated_at = ? WHERE id = ?').run(
          uploaded.fileUrl,
          now,
          req.user!.id
        );
      }
      res.json({ avatarUrl: uploaded.fileUrl });
    } catch (err) {
      handleRouteError(res, 'profile:avatar', err, 'UPLOAD_FAILED', avatarMeta);
    }
  })
);

// Privacy settings
authRouter.get('/profile/privacy', requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const admin = getSupabaseAdmin();
  if (admin) {
    const { data: row } = await admin
      .from('privacy_settings')
      .select('*')
      .eq('user_id', req.user!.id)
      .maybeSingle();
    if (!row) {
      res.json({
        settings: getDefaultPrivacySettings(req.user!.id, req.user!.accountTypeLabel as AccountTypeLabel),
      });
      return;
    }
    res.json({
      settings: {
        userId: row.user_id,
        profilePhotoVisibility: row.profile_photo_visibility,
        biographyVisibility: row.biography_visibility,
        friendsListVisibility: row.friends_list_visibility,
        accountTypeVisibility: row.account_type_visibility,
        onlineStatusVisibility: row.online_status_visibility,
        lastSeenVisibility: row.last_seen_visibility,
        discoverability: row.discoverability,
        friendRequestPolicy: row.friend_request_policy,
      },
    });
    return;
  }

  const row = db.prepare('SELECT * FROM privacy_settings WHERE user_id = ?').get(req.user!.id) as
    | {
        user_id: string;
        profile_photo_visibility: PrivacySettings['profilePhotoVisibility'];
        biography_visibility: PrivacySettings['biographyVisibility'];
        friends_list_visibility: PrivacySettings['friendsListVisibility'];
        account_type_visibility: PrivacySettings['accountTypeVisibility'];
        online_status_visibility: PrivacySettings['onlineStatusVisibility'];
        last_seen_visibility: PrivacySettings['lastSeenVisibility'];
        discoverability: PrivacySettings['discoverability'];
        friend_request_policy: PrivacySettings['friendRequestPolicy'];
      }
    | undefined;

  if (!row) {
    res.json({
      settings: getDefaultPrivacySettings(req.user!.id, req.user!.accountTypeLabel as AccountTypeLabel),
    });
    return;
  }

  res.json({
    settings: {
      userId: row.user_id,
      profilePhotoVisibility: row.profile_photo_visibility,
      biographyVisibility: row.biography_visibility,
      friendsListVisibility: row.friends_list_visibility,
      accountTypeVisibility: row.account_type_visibility,
      onlineStatusVisibility: row.online_status_visibility,
      lastSeenVisibility: row.last_seen_visibility,
      discoverability: row.discoverability,
      friendRequestPolicy: row.friend_request_policy,
    },
  });
}));

authRouter.put('/profile/privacy', requireAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const schema = z.object({
    profilePhotoVisibility: z.enum(['everyone', 'friends', 'only_me']),
    biographyVisibility: z.enum(['everyone', 'friends', 'only_me']),
    friendsListVisibility: z.enum(['everyone', 'friends', 'only_me']),
    accountTypeVisibility: z.enum(['everyone', 'friends']),
    onlineStatusVisibility: z.enum(['everyone', 'friends', 'nobody']),
    lastSeenVisibility: z.enum(['everyone', 'friends', 'nobody']),
    discoverability: z.enum(['discoverable', 'hidden']),
    friendRequestPolicy: z.enum(['everyone', 'friends_of_friends', 'nobody']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    sendZodValidationError(res, parsed.error);
    return;
  }

  const now = new Date().toISOString();
  const admin = getSupabaseAdmin();
  if (admin) {
    const { error: privUpdErr } = await admin.from('privacy_settings').upsert(
      {
        user_id: req.user!.id,
        profile_photo_visibility: parsed.data.profilePhotoVisibility,
        biography_visibility: parsed.data.biographyVisibility,
        friends_list_visibility: parsed.data.friendsListVisibility,
        account_type_visibility: parsed.data.accountTypeVisibility,
        online_status_visibility: parsed.data.onlineStatusVisibility,
        last_seen_visibility: parsed.data.lastSeenVisibility,
        discoverability: parsed.data.discoverability,
        friend_request_policy: parsed.data.friendRequestPolicy,
        updated_at: now,
      },
      { onConflict: 'user_id' }
    );
    if (privUpdErr) {
      handleRouteError(res, 'profile:privacy:supabase', privUpdErr, 'DB_WRITE_FAILED');
      return;
    }
    recordAuditLog(req.user!.id, 'privacy_updated', 'user', req.user!.id);
    res.json({ ok: true });
    return;
  }

  db.prepare(`
    UPDATE privacy_settings SET
      profile_photo_visibility = ?,
      biography_visibility = ?,
      friends_list_visibility = ?,
      account_type_visibility = ?,
      online_status_visibility = ?,
      last_seen_visibility = ?,
      discoverability = ?,
      friend_request_policy = ?,
      updated_at = ?
    WHERE user_id = ?
  `).run(
    parsed.data.profilePhotoVisibility,
    parsed.data.biographyVisibility,
    parsed.data.friendsListVisibility,
    parsed.data.accountTypeVisibility,
    parsed.data.onlineStatusVisibility,
    parsed.data.lastSeenVisibility,
    parsed.data.discoverability,
    parsed.data.friendRequestPolicy,
    now,
    req.user!.id
  );

  recordAuditLog(req.user!.id, 'privacy_updated', 'user', req.user!.id);
  res.json({ ok: true });
}));

// Public / privacy-filtered profile lookup (never exposes email or friendship code!)
authRouter.get('/users/:id/public', optionalAuth, asyncHandler(async (req: AuthedRequest, res) => {
  const targetId = req.params.id;
  if (isSupabaseServerEnabled()) {
    const admin = getSupabaseAdmin()!;
    const { data: row } = await admin
      .from('profiles')
      .select('id, full_name, role, account_type_label, avatar_url, bio, teacher_status, xp_total, is_online, last_seen_at, created_at')
      .eq('id', targetId)
      .is('deleted_at', null)
      .maybeSingle();
    if (!row) {
      sendSmartError(res, 404, 'NOT_FOUND');
      return;
    }
    const { data: privRow } = await admin.from('privacy_settings').select('*').eq('user_id', targetId).maybeSingle();
    const settings: PrivacySettings = privRow
      ? {
          userId: privRow.user_id,
          profilePhotoVisibility: privRow.profile_photo_visibility,
          biographyVisibility: privRow.biography_visibility,
          friendsListVisibility: privRow.friends_list_visibility,
          accountTypeVisibility: privRow.account_type_visibility,
          onlineStatusVisibility: privRow.online_status_visibility,
          lastSeenVisibility: privRow.last_seen_visibility,
          discoverability: privRow.discoverability,
          friendRequestPolicy: privRow.friend_request_policy,
        }
      : getDefaultPrivacySettings(targetId, row.account_type_label as AccountTypeLabel);

    const targetProfile: UserProfile = {
      id: row.id,
      email: '',
      fullName: row.full_name,
      role: row.role as UserRole,
      accountTypeLabel: row.account_type_label as AccountTypeLabel,
      avatarUrl: row.avatar_url,
      bio: row.bio || '',
      teacherStatus: row.teacher_status as UserProfile['teacherStatus'],
      xpTotal: row.xp_total || 0,
      isOnline: Boolean(row.is_online),
      lastSeenAt: row.last_seen_at,
      createdAt: row.created_at,
    };
    const viewerId = req.user?.id;
    const isSelf = viewerId === targetId;
    const isAdmin = req.user?.role === 'admin' || req.user?.role === 'super_admin';
    const previewAs = req.query.previewAs as string | undefined;
    if (isSelf && previewAs === 'stranger') {
      res.json({ profile: resolvePublicProfileView(targetProfile, settings, 0, { isSelf: false, isAdmin: false, isFriend: false, isFriendOfFriend: false, isBlocked: false }) });
      return;
    }
    if (isSelf && previewAs === 'friend') {
      res.json({ profile: resolvePublicProfileView(targetProfile, settings, 0, { isSelf: false, isAdmin: false, isFriend: true, isFriendOfFriend: false, isBlocked: false }) });
      return;
    }
    res.json({ profile: resolvePublicProfileView(targetProfile, settings, 0, { isSelf, isAdmin, isFriend: false, isFriendOfFriend: false, isBlocked: false }) });
    return;
  }

  const row = db
    .prepare(
      'SELECT id, email, full_name, role, account_type_label, avatar_url, bio, teacher_status, xp_total, is_online, last_seen_at, created_at FROM users WHERE id = ? AND deleted_at IS NULL'
    )
    .get(targetId) as
    | {
        id: string;
        email: string;
        full_name: string;
        role: UserRole;
        account_type_label: AccountTypeLabel;
        avatar_url: string | null;
        bio: string;
        teacher_status: 'none' | 'pending' | 'approved' | 'rejected';
        xp_total: number;
        is_online: number;
        last_seen_at: string;
        created_at: string;
      }
    | undefined;

  if (!row) {
    sendSmartError(res, 404, 'NOT_FOUND');
    return;
  }

  const privRow = db.prepare('SELECT * FROM privacy_settings WHERE user_id = ?').get(targetId) as
    | {
        user_id: string;
        profile_photo_visibility: PrivacySettings['profilePhotoVisibility'];
        biography_visibility: PrivacySettings['biographyVisibility'];
        friends_list_visibility: PrivacySettings['friendsListVisibility'];
        account_type_visibility: PrivacySettings['accountTypeVisibility'];
        online_status_visibility: PrivacySettings['onlineStatusVisibility'];
        last_seen_visibility: PrivacySettings['lastSeenVisibility'];
        discoverability: PrivacySettings['discoverability'];
        friend_request_policy: PrivacySettings['friendRequestPolicy'];
      }
    | undefined;

  const settings: PrivacySettings = privRow
    ? {
        userId: privRow.user_id,
        profilePhotoVisibility: privRow.profile_photo_visibility,
        biographyVisibility: privRow.biography_visibility,
        friendsListVisibility: privRow.friends_list_visibility,
        accountTypeVisibility: privRow.account_type_visibility,
        onlineStatusVisibility: privRow.online_status_visibility,
        lastSeenVisibility: privRow.last_seen_visibility,
        discoverability: privRow.discoverability,
        friendRequestPolicy: privRow.friend_request_policy,
      }
    : getDefaultPrivacySettings(targetId, row.account_type_label);

  const viewerId = req.user?.id;
  const isSelf = viewerId === targetId;
  const isAdmin = req.user?.role === 'admin' || req.user?.role === 'super_admin';

  let isFriend = false;
  let isFriendOfFriend = false;
  let isBlocked = false;

  if (viewerId && !isSelf) {
    const [a, b] = viewerId < targetId ? [viewerId, targetId] : [targetId, viewerId];
    isFriend = Boolean(db.prepare('SELECT 1 FROM friendships WHERE user_a = ? AND user_b = ?').get(a, b));
    isBlocked = Boolean(
      db
        .prepare(
          'SELECT 1 FROM blocked_users WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)'
        )
        .get(viewerId, targetId, targetId, viewerId)
    );
    if (!isFriend && !isBlocked) {
      const fof = db
        .prepare(
          `SELECT 1 FROM friendships f1
           JOIN friendships f2 ON (
             (f1.user_a = ? AND (f2.user_a = f1.user_b AND f2.user_b = ? OR f2.user_b = f1.user_b AND f2.user_a = ?))
             OR
             (f1.user_b = ? AND (f2.user_a = f1.user_a AND f2.user_b = ? OR f2.user_b = f1.user_a AND f2.user_a = ?))
           ) LIMIT 1`
        )
        .get(viewerId, targetId, targetId, viewerId, targetId, targetId);
      isFriendOfFriend = Boolean(fof);
    }
  }

  const friendsCount = (
    db.prepare('SELECT COUNT(*) as c FROM friendships WHERE user_a = ? OR user_b = ?').get(targetId, targetId) as {
      c: number;
    }
  ).c;

  const targetProfile: UserProfile = {
    id: row.id,
    email: '',
    fullName: row.full_name,
    role: row.role,
    accountTypeLabel: row.account_type_label,
    avatarUrl: row.avatar_url,
    bio: row.bio,
    teacherStatus: row.teacher_status,
    xpTotal: row.xp_total,
    isOnline: Boolean(row.is_online),
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
  };

  const previewAs = req.query.previewAs as string | undefined;
  if (isSelf && previewAs === 'stranger') {
    res.json({
      profile: resolvePublicProfileView(targetProfile, settings, friendsCount, {
        isSelf: false,
        isAdmin: false,
        isFriend: false,
        isFriendOfFriend: false,
        isBlocked: false,
      }),
    });
    return;
  }
  if (isSelf && previewAs === 'friend') {
    res.json({
      profile: resolvePublicProfileView(targetProfile, settings, friendsCount, {
        isSelf: false,
        isAdmin: false,
        isFriend: true,
        isFriendOfFriend: false,
        isBlocked: false,
      }),
    });
    return;
  }

  res.json({
    profile: resolvePublicProfileView(targetProfile, settings, friendsCount, {
      isSelf,
      isAdmin,
      isFriend,
      isFriendOfFriend,
      isBlocked,
    }),
  });
}));
