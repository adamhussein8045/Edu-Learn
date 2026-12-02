import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export const MEDIA_BUCKET = 'edulearn-media';

let adminClient: SupabaseClient | null = null;
let anonClient: SupabaseClient | null = null;

export function getSupabaseUrl(): string {
  return (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
}

export function getSupabaseAnonKey(): string {
  return (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
}

export function getSupabaseServiceRoleKey(): string {
  return (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
}

export function isSupabaseServerEnabled(): boolean {
  return Boolean(getSupabaseUrl() && getSupabaseServiceRoleKey() && getSupabaseAnonKey());
}

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseServerEnabled()) return null;
  if (!adminClient) {
    adminClient = createClient(getSupabaseUrl(), getSupabaseServiceRoleKey(), {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return adminClient;
}

export function getSupabaseAnon(): SupabaseClient | null {
  if (!getSupabaseUrl() || !getSupabaseAnonKey()) return null;
  if (!anonClient) {
    anonClient = createClient(getSupabaseUrl(), getSupabaseAnonKey(), {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return anonClient;
}

let bucketChecked = false;
export async function ensureMediaBucket(): Promise<void> {
  const admin = getSupabaseAdmin();
  if (!admin || bucketChecked) return;
  try {
    const { data: buckets } = await admin.storage.listBuckets();
    const exists = buckets?.some((b) => b.id === MEDIA_BUCKET || b.name === MEDIA_BUCKET);
    if (!exists) {
      await admin.storage.createBucket(MEDIA_BUCKET, {
        public: true,
        fileSizeLimit: 10 * 1024 * 1024,
      });
    }
    bucketChecked = true;
  } catch {
    // Non-fatal if bucket already exists or restricted
  }
}

export async function uploadMediaBuffer(opts: {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
  folder: string;
}): Promise<{ fileUrl: string; storagePath: string }> {
  const ext = path.extname(opts.originalName).toLowerCase() || '.png';
  const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.svg', '.ico', '.pdf'].includes(ext) ? ext : '.bin';
  const safeFolder = opts.folder.replace(/[^a-z0-9_-]/gi, '') || 'general';
  const objectName = `${safeFolder}/${Date.now()}-${randomUUID().slice(0, 8)}${safeExt}`;

  const admin = getSupabaseAdmin();
  if (admin) {
    await ensureMediaBucket();
    const { error } = await admin.storage.from(MEDIA_BUCKET).upload(objectName, opts.buffer, {
      contentType: opts.mimeType,
      upsert: false,
    });
    if (error) {
      throw new Error(`Supabase Storage upload failed: ${error.message}`);
    }
    const { data: pub } = admin.storage.from(MEDIA_BUCKET).getPublicUrl(objectName);
    return {
      fileUrl: pub.publicUrl,
      storagePath: objectName,
    };
  }

  // Local preview fallback (confined inside ./uploads)
  const uploadDir = path.resolve(process.cwd(), process.env.STORAGE_UPLOAD_DIR || './uploads');
  fs.mkdirSync(uploadDir, { recursive: true });
  const localFileName = `${safeFolder}-${Date.now()}-${randomUUID().slice(0, 8)}${safeExt}`;
  const resolved = path.resolve(uploadDir, localFileName);
  if (!resolved.startsWith(uploadDir + path.sep)) {
    throw new Error('Invalid upload target path');
  }
  fs.writeFileSync(resolved, opts.buffer);
  return {
    fileUrl: `/uploads/${localFileName}`,
    storagePath: localFileName,
  };
}

export async function removeMediaFromStorage(storagePath: string): Promise<void> {
  const admin = getSupabaseAdmin();
  if (admin) {
    await admin.storage.from(MEDIA_BUCKET).remove([storagePath]).catch(() => {});
    return;
  }
  const uploadDir = path.resolve(process.cwd(), process.env.STORAGE_UPLOAD_DIR || './uploads');
  const safeName = path.basename(storagePath);
  const resolved = path.resolve(uploadDir, safeName);
  if (resolved.startsWith(uploadDir + path.sep) && fs.existsSync(resolved)) {
    fs.unlinkSync(resolved);
  }
}
