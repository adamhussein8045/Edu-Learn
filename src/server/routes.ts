import { Router } from 'express';
import { authRouter } from './routes/authAndProfile';
import { coursesRouter } from './routes/coursesAndLearning';
import { communityRouter } from './routes/communityAndTools';
import { messagingRouter } from './routes/messaging';
import { governanceRouter } from './routes/adminAndGovernance';
import { superAdminCmsRouter } from './routes/superAdminCms';
import { superAdminEducationRouter } from './routes/superAdminEducation';
import { isSupabaseServerEnabled } from './supabase';
import { globalErrorMiddleware, sendSmartError } from './errorHandler';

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

  router.use((_req, res) => {
    sendSmartError(res, 404, 'NOT_FOUND');
  });

  router.use(globalErrorMiddleware);

  return router;
}
