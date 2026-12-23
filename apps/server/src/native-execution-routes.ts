import { dirname } from 'node:path';
import type { Hono } from 'hono';
import { getNativeBatchExecutionGuide, reconcileNativeBatchReceipt, WorkbenchError } from '@gh-stars/core';
import type { AppOptions } from './app.js';

export function registerNativeExecutionRoutes(
  app: Hono,
  options: AppOptions,
  serialize: <T>(work: () => Promise<T>) => Promise<T>,
): void {
  app.get('/api/batch-plans/:id/native-guide', async (c) => {
    const remote = options.management;
    if (!remote) throw new WorkbenchError('UNAVAILABLE', 'GitHub management unavailable.');
    const requestedActionId = c.req.query('actionId');
    const scope = { includePrivate: c.req.query('includePrivate') === 'true', includeNotes: c.req.query('includeNotes') === 'true',
      ...(requestedActionId ? { actionId: requestedActionId } : {}) };
    return c.json(await serialize(() => getNativeBatchExecutionGuide(options.store, remote, c.req.param('id'), scope)));
  });
  app.post('/api/batch-plans/:id/native-reconcile', async (c) => {
    const remote = options.management;
    if (!remote) throw new WorkbenchError('UNAVAILABLE', 'GitHub management unavailable.');
    const input = await c.req.json<unknown>();
    return c.json(await serialize(() => reconcileNativeBatchReceipt(
      options.store, remote, options.materials, c.req.param('id'), input, dirname(options.materials),
    )));
  });
}
