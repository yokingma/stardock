import type { Hono } from 'hono';
import {
  applyEmptyListCleanupPlan,
  canReadEmptyListCleanupPlan,
  confirmEmptyListCleanupPlan,
  createEmptyListCleanupPlan,
  editEmptyListCleanupPlan,
  ensureEmptyListCleanupVisible,
  getEmptyListCleanupCandidates,
  listEmptyListCleanupPlans,
  presentEmptyListCleanupPlan,
  recordInput,
  requireEmptyListCleanupPlan,
  resumeEmptyListCleanupPlan,
  WorkbenchError,
} from '@gh-stars/core';
import type { AppOptions } from './app.js';

export function registerEmptyListCleanupRoutes(
  app: Hono,
  options: AppOptions,
  serialize: <T>(work: () => Promise<T>) => Promise<T>,
): void {
  const queryScope = (c: { req: { query: (name: string) => string | undefined } }) => ({
    includePrivate: c.req.query('includePrivate') === 'true',
    includeNotes: c.req.query('includeNotes') === 'true',
  });
  app.get('/api/empty-list-cleanup-candidates', (c) =>
    c.json({
      items: getEmptyListCleanupCandidates(options.store, queryScope(c)),
      cachedAt: options.store.getLastCompletedSyncStatus()?.finishedAt ?? null,
      latestSyncState: options.store.getSyncStatus()?.state ?? null,
    }),
  );
  app.post('/api/empty-list-cleanups', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    const plan = await serialize(async () => createEmptyListCleanupPlan(options.store, input));
    return c.json(presentEmptyListCleanupPlan(options.store, plan), 201);
  });
  app.get('/api/empty-list-cleanups', (c) =>
    c.json({ items: listEmptyListCleanupPlans(options.store, queryScope(c)) }),
  );
  app.get('/api/empty-list-cleanups/:id', (c) => {
    const plan = requireEmptyListCleanupPlan(options.store, c.req.param('id'));
    if (!canReadEmptyListCleanupPlan(options.store, plan, queryScope(c)))
      throw new WorkbenchError('MATERIAL_EXCLUDED', 'Plan outside current task scope.');
    return c.json(presentEmptyListCleanupPlan(options.store, plan));
  });
  app.put('/api/empty-list-cleanups/:id', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    return c.json(await serialize(async () => presentEmptyListCleanupPlan(
      options.store,
      editEmptyListCleanupPlan(options.store, c.req.param('id'), input),
    )));
  });
  app.post('/api/empty-list-cleanups/:id/confirm', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    return c.json(await serialize(async () => {
      const plan = confirmEmptyListCleanupPlan(options.store, c.req.param('id'), input);
      return { plan: presentEmptyListCleanupPlan(options.store, plan), confirmationToken: plan.confirmationToken };
    }));
  });
  app.post('/api/empty-list-cleanups/:id/apply', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    const remote = options.management;
    if (!remote) throw new WorkbenchError('UNAVAILABLE', 'GitHub management is unavailable.');
    return c.json(await serialize(async () => {
      ensureEmptyListCleanupVisible(options.store, requireEmptyListCleanupPlan(options.store, c.req.param('id')), input);
      return applyEmptyListCleanupPlan(options.store, remote, options.materials, c.req.param('id'), input);
    }));
  });
  app.post('/api/empty-list-cleanups/:id/resume', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    const remote = options.management;
    if (!remote) throw new WorkbenchError('UNAVAILABLE', 'GitHub management is unavailable.');
    return c.json(await serialize(async () => resumeEmptyListCleanupPlan(
      options.store,
      remote,
      options.materials,
      c.req.param('id'),
      input,
    )));
  });
}
