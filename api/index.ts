import type { IncomingMessage, ServerResponse } from 'node:http';
import { createExpressApp } from '../src/server/app';

const app = createExpressApp();

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  app(req as unknown as Parameters<typeof app>[0], res as unknown as Parameters<typeof app>[1]);
}
