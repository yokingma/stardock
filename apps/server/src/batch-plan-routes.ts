import { dirname } from 'node:path';
import type { Hono } from 'hono';
import {
  appendBatchItems,
  applyBatchPlan,
  confirmBatchPlan,
  confirmBatchStructure,
  createBatchPlanOffline,
  createBatchPlanWithRemote,
  editBatchStructureOffline,
  editBatchStructureWithRemote,
  isBatchReadable,
  presentBatchPlan,
  refreshBatchPlanMemberships,
  recordInput,
  requireBatchPlan,
  WorkbenchError,
} from '@gh-stars/core';
import type { AppOptions } from './app.js';
export function registerBatchPlanRoutes(
  app: Hono,
  options: AppOptions,
  serialize: <T>(work: () => Promise<T>) => Promise<T>,
): void {
  const directory = dirname(options.materials);
  const queryScope = (c: { req: { query: (name: string) => string | undefined } }) => ({
    includePrivate: c.req.query('includePrivate') === 'true',
    includeNotes: c.req.query('includeNotes') === 'true',
  });
  app.post('/api/batch-plans', async (c) => {
    const input = await c.req.json<unknown>();
    const remote = options.management;
    return c.json(
      await serialize(async () => {
        if (remote)
          return presentBatchPlan(options.store, await createBatchPlanWithRemote(options.store, remote, input, directory));
        return presentBatchPlan(options.store, createBatchPlanOffline(options.store, input, directory));
      }),
      201,
    );
  });
  app.get('/api/batch-plans', (c) =>
    c.json({
      items: options.store
        .getBatchPlans()
        .filter((p) => isBatchReadable(options.store, p, queryScope(c)))
        .map((p) => presentBatchPlan(options.store, p)),
    }),
  );
  app.get('/api/batch-plans/:id', (c) => {
    const plan = requireBatchPlan(options.store, c.req.param('id'));
    if (!isBatchReadable(options.store, plan, queryScope(c)))
      throw new WorkbenchError('MATERIAL_EXCLUDED', 'Plan outside current task scope.');
    return c.json(presentBatchPlan(options.store, plan));
  });
  app.put('/api/batch-plans/:id', async (c) => {
    const input = await c.req.json<unknown>();
    return c.json(
      await serialize(async () =>
        presentBatchPlan(options.store, options.management
          ? await editBatchStructureWithRemote(options.store, options.management, c.req.param('id'), input, directory)
          : editBatchStructureOffline(options.store, c.req.param('id'), input, directory)),
      ),
    );
  });
  app.post('/api/batch-plans/:id/structure-confirm', async (c) => {
    const input = await c.req.json<unknown>();
    return c.json(
      await serialize(async () =>
        presentBatchPlan(
          options.store,
          confirmBatchStructure(options.store, c.req.param('id'), input, directory),
        ),
      ),
    );
  });
  app.post('/api/batch-plans/:id/items', async (c) => {
    const input = await c.req.json<unknown>();
    return c.json(
      await serialize(async () =>
        presentBatchPlan(options.store, appendBatchItems(options.store, c.req.param('id'), input, directory)),
      ),
    );
  });
  app.post('/api/batch-plans/:id/refresh', async (c) => {
    const input = await c.req.json<unknown>();
    const remote = options.management;
    if (!remote) throw new WorkbenchError('UNAVAILABLE', 'GitHub management unavailable.');
    return c.json(await serialize(async () => presentBatchPlan(
      options.store,
      await refreshBatchPlanMemberships(options.store, remote, c.req.param('id'), input, directory),
    )));
  });
  app.post('/api/batch-plans/:id/confirm', async (c) => {
    const input = await c.req.json<unknown>();
    return c.json(
      await serialize(async () => {
        const plan = confirmBatchPlan(options.store, c.req.param('id'), input, directory);
        return { plan: presentBatchPlan(options.store, plan), confirmationToken: plan.confirmationToken };
      }),
    );
  });
  app.post('/api/batch-plans/:id/apply', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    const remote = options.management;
    if (!remote) throw new WorkbenchError('UNAVAILABLE', 'GitHub management unavailable.');
    return c.json(
      await serialize(async () => {
        if (!isBatchReadable(options.store, requireBatchPlan(options.store, c.req.param('id')), input))
          throw new WorkbenchError('MATERIAL_EXCLUDED', 'Plan outside current task scope.');
        return applyBatchPlan(options.store, remote, options.materials, c.req.param('id'), input, directory);
      }),
    );
  });
}
