# EDU LEARN

**Learn. Build. Grow. Shape Your Future.**  
**تعلّم. ابنِ. تطوّر. اصنع مستقبلك.**

EDU LEARN is a production-ready bilingual (Arabic RTL / English LTR) educational platform powered by React 19, Express, Supabase Auth, Supabase PostgreSQL, Supabase Storage, and Vercel compatibility.

---

## 1. Architecture

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, React Router, Motion (`motion/react`), Lucide React.
- **API & Server (`server.ts` / `api/index.ts` / `src/server/app.ts`)**: Express backend serving `/api/*` endpoints, compatible with both Node (`npm run dev` / `npm start`) and Vercel Serverless Functions (`vercel.json`).
- **Database & Auth (`src/server/supabase.ts`, `src/lib/supabaseClient.ts`)**:
  - Uses **Supabase Auth + PostgreSQL + Storage (`edulearn-media`)** when `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, and `SUPABASE_SERVICE_ROLE_KEY` are configured.
  - Includes a clean local SQLite (`better-sqlite3`) fallback when cloud env vars are omitted during offline local preview.

---

## 2. Supabase Cloud Setup

1. Run both migrations in order inside your Supabase SQL Editor (or via `supabase db push`):
   - `supabase/migrations/0001_initial_schema.sql`
   - `supabase/migrations/0002_cms_and_platform_upgrade.sql`
2. Optionally run `supabase/seed.sql` for structural default categories, CMS branding defaults, and initial learning path definitions (zero fake users or fake courses).
3. Verify the `edulearn-media` public Storage bucket exists (automatically created by `0002_cms_and_platform_upgrade.sql`).
4. Set environment variables (never expose `SUPABASE_SERVICE_ROLE_KEY` in `VITE_*`):

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
ADMIN_BOOTSTRAP_PASSCODE=your-strong-bootstrap-passcode
SESSION_SECRET=your-long-random-session-secret
APP_URL=https://your-domain.vercel.app
```

---

## 3. Initial Super Admin Bootstrap & Security

- Public registration (`/register`) strictly **blocks** `admin` and `super_admin` roles.
- When no `super_admin` exists yet, `/login` provides the **First-Run Super Admin Setup** form backed by `POST /api/bootstrap/super-admin` and `ADMIN_BOOTSTRAP_PASSCODE`.
- Once the initial Super Admin is created, the bootstrap endpoint permanently locks (`409 Conflict`).
- From `/super-admin`, the Super Admin can manage all users, assign roles, customize website branding/logo/colors/pages/sections/navigation/announcements, manage courses/lessons/paths/reviews, upload permanent media to Supabase Storage, and review audit logs.

---

## 4. Quick Local Start & Vercel Deployment

```bash
npm install
npm run dev
```

For production verification:
```bash
npm run lint
npm run build
```

Deploy directly to Vercel using the included `vercel.json` and `api/index.ts` entry point with all environment variables configured in Vercel Project Settings.

