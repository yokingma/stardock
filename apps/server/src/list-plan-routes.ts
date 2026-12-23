import type { Hono } from 'hono';
import {
  applyListManagementPlan,
  canReadListPlan,
  confirmListManagementPlan,
  createListManagementPlan,
  editListManagementPlan,
  ensureListPlanVisible,
  presentListManagementPlan,
  recordInput,
  requireListPlan,
  WorkbenchError,
} from '@gh-stars/core';
import type { AppOptions } from './app.js';

export function registerListPlanRoutes(
  app: Hono,
  options: AppOptions,
  serialize: <T>(work: () => Promise<T>) => Promise<T>,
): void {
  app.post('/api/list-plans', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    const plan = await serialize(async () => createListManagementPlan(options.store, input));
    return c.json(presentListManagementPlan(options.store, plan, input), 201);
  });
  app.get('/api/list-plans', (c) => {
    const scope = {
      includePrivate: c.req.query('includePrivate') === 'true',
      includeNotes: c.req.query('includeNotes') === 'true',
    };
    return c.json({
      items: options.store
        .getListManagementPlans()
        .filter((plan) => canReadListPlan(options.store, plan, scope))
        .map((plan) => presentListManagementPlan(options.store, plan, scope)),
    });
  });
  app.get('/api/list-plans/:id', (c) => {
    const plan = requireListPlan(options.store, c.req.param('id'));
    return c.json(
      presentListManagementPlan(options.store, plan, {
        includePrivate: c.req.query('includePrivate') === 'true',
        includeNotes: c.req.query('includeNotes') === 'true',
      }),
    );
  });
  app.put('/api/list-plans/:id', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    return c.json(
      await serialize(async () =>
        presentListManagementPlan(
          options.store,
          editListManagementPlan(options.store, c.req.param('id'), input),
          input,
        ),
      ),
    );
  });
  app.post('/api/list-plans/:id/confirm', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    return c.json(
      await serialize(async () => {
        const plan = confirmListManagementPlan(options.store, c.req.param('id'), input);
        return {
          plan: presentListManagementPlan(options.store, plan, input),
          confirmationToken: plan.confirmationToken,
        };
      }),
    );
  });
  app.post('/api/list-plans/:id/apply', async (c) => {
    const input = recordInput(await c.req.json<unknown>());
    const remote = options.management;
    if (!remote) throw new WorkbenchError('UNAVAILABLE', 'GitHub management is unavailable.');
    return c.json(
      await serialize(async () => {
        ensureListPlanVisible(options.store, requireListPlan(options.store, c.req.param('id')), input);
        return applyListManagementPlan(options.store, remote, options.materials, c.req.param('id'), input);
      }),
    );
  });
}
