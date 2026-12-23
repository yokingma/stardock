import type { Hono } from 'hono';
import {
  applyCreateListPlan,
  isCreateListPlanReadable,
  checkCreateListScope,
  confirmCreateListPlan,
  createListPlan,
  presentCreateListPlan,
  recordInput,
  requireCreateListPlan,
  updateCreateListPlan,
  WorkbenchError,
} from '@gh-stars/core';
import type { AppOptions } from './app.js';

export function registerCreateListPlanRoutes(
  app: Hono,
  options: AppOptions,
  serialize: <T>(operation: () => Promise<T>) => Promise<T>,
): void {
  const scope = (includePrivate: string | undefined, includeNotes: string | undefined) => ({
    includePrivate: includePrivate === 'true',
    includeNotes: includeNotes === 'true',
  });
  app.post('/api/list-create-plans', async (c) =>
    c.json(
      await serialize(async () =>
        presentCreateListPlan(options.store, createListPlan(options.store, await c.req.json<unknown>())),
      ),
      201,
    ),
  );
  app.get('/api/list-create-plans', (c) => {
    const selected = scope(c.req.query('includePrivate'), c.req.query('includeNotes'));
    return c.json({
      items: options.store
        .getCreateListPlans()
        .filter((p) => isCreateListPlanReadable(options.store, p, selected))
        .map((p) => presentCreateListPlan(options.store, p)),
    });
  });
  app.get('/api/list-create-plans/:id', (c) => {
    const plan = requireCreateListPlan(options.store, c.req.param('id'));
    const selected = scope(c.req.query('includePrivate'), c.req.query('includeNotes'));
    checkCreateListScope(plan, selected);
    if (!isCreateListPlanReadable(options.store, plan, selected))
      throw new WorkbenchError('MATERIAL_EXCLUDED', 'Plan material is outside the current task scope.');
    return c.json(presentCreateListPlan(options.store, plan));
  });
  app.put('/api/list-create-plans/:id', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    return c.json(
      await serialize(async () =>
        presentCreateListPlan(options.store, updateCreateListPlan(options.store, c.req.param('id'), input)),
      ),
    );
  });
  app.post('/api/list-create-plans/:id/confirm', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    return c.json(
      await serialize(async () => {
        const plan = confirmCreateListPlan(options.store, c.req.param('id'), input);
        return {
          plan: presentCreateListPlan(options.store, plan),
          confirmationToken: plan.confirmationToken,
        };
      }),
    );
  });
  app.post('/api/list-create-plans/:id/apply', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    const remote = options.management;
    if (!remote) throw new WorkbenchError('UNAVAILABLE', 'GitHub management is unavailable.');
    return c.json(
      await serialize(async () => {
        const plan = requireCreateListPlan(options.store, c.req.param('id'));
        checkCreateListScope(plan, input);
        if (
          !isCreateListPlanReadable(options.store, plan, {
            includePrivate: input.includePrivate === true,
            includeNotes: input.includeNotes === true,
          })
        )
          throw new WorkbenchError('MATERIAL_EXCLUDED', 'Plan material is outside the current task scope.');
        return applyCreateListPlan(options.store, remote, options.materials, c.req.param('id'), input);
      }),
    );
  });
}
