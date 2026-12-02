import { Router } from 'express';
import { authRouter } from './routes/authAndProfile';
import { coursesRouter } from './routes/coursesAndLearning';
import { communityRouter } from './routes/communityAndTools';
import { messagingRouter } from './routes/messaging';
import { governanceRouter } from './routes/adminAndGovernance';
import { superAdminCmsRouter } from './routes/superAdminCms';
import { superAdminEducationRouter } from './routes/superAdminEducation';
import { isSupabaseServerEnabled } from './supabase';

export function createApiRouter(): Router {
  const router = Router();
  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'edu-learn-platform',
      supabaseConnected: isSupabaseServerEnabled(),
    });
  });
  router.use(authRouter);
  router.use(coursesRouter);
  router.use(messagingRouter);
  router.use(communityRouter);
  router.use(governanceRouter);
  router.use(superAdminCmsRouter);
  router.use(superAdminEducationRouter);

  router.use((err: unknown, _req: import('express').Request, res: import('express').Response, _next: import('express').NextFunction) => {
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(400).json({ error: message });
  });

  return router;
}
